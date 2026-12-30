// What a branch changed in a file, as the side panel shows it (public/view/shown-change.js), over the list it was picked in. The
// comparison itself is in diff-editor.test.js: here one that keeps what it was given stands for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
Object.assign(globalThis, {
  window,
  document: window.document,
  localStorage: window.localStorage,
  ResizeObserver: class {
    /** @param {() => void} resized */
    constructor(resized) {
      sizes.add(resized);
    }
    observe() {}
    disconnect() {}
  },
});
/** Told that something was made wider or narrower. @type {Set<() => void>} */
const sizes = new Set();
window.HTMLElement.prototype.scrollIntoView = () => undefined;
const { createChangesView } = await import('../public/view/changes-view.js');
const { createShownChange } = await import('../public/view/shown-change.js');
const { pageAround } = await import('../test-support/around-view.js');

/**
 * @typedef {import('../public/model/branch-changes.js').ChangedFile} ChangedFile
 * @typedef {import('../public/model/branch-changes.js').FileVersions} FileVersions
 * @typedef {Extract<import('../public/model/branch-changes.js').BranchChanges, { ok: true }>} Changes
 * @typedef {Parameters<typeof import('../public/view/diff-editor.js').createDiffEditor>[1]} Compared
 */

const none = '0'.repeat(40);
/** @param {string | undefined} commit @param {string} from @param {string} to @param {string} [path] */
const edit = (commit, from, to, path = 'src/rate.js') => ({ commit, path, oldPath: path, from, to, isSubmodule: false });
/** @param {string} path @param {ChangedFile['edits']} edits @param {Partial<ChangedFile>} [how] @returns {ChangedFile} */
const changed = (path, edits, how = {}) => ({ path, oldPath: undefined, status: 'modified', added: 1, removed: 1, edits, mark: `${path}:${edits.at(-1)?.to}`, ...how });

/** @type {Changes} */
const changes = {
  ok: true,
  root: '/home/ann/shop',
  branch: 'feat',
  isCheckedOut: true,
  mode: 'own',
  starts: [{ branch: 'feat', parent: 'main', sha: 'f'.repeat(40), how: 'made-from' }],
  since: 'feat',
  after: undefined,
  base: { name: 'main', sha: 'f'.repeat(40), how: 'made-from' },
  commits: [{ sha: 'c1'.repeat(20), day: '2026-02-27', subject: 'feat: rate' }],
  files: [changed('src/rate.js', [edit('c1'.repeat(20), 'A', 'B'), edit(undefined, 'B', 'C')]), changed('src/shop.js', [edit('c1'.repeat(20), 'S', 'T', 'src/shop.js')]), changed('z.png', [edit('c1'.repeat(20), 'P', 'Q', 'z.png')])],
  branches: ['feat', 'main'],
  viewed: [],
};
/** The texts by git's hashes of them. @type {Record<string, string>} */
const texts = { [none]: '', A: 'one\nlimit\n', B: 'one\nrate\n', C: 'zero\none\nrates\n', S: 's\n', T: 't\n' };

/** The leaf of the test before: it lets go of the page's keys. @type {ReturnType<typeof createShownChange> | undefined} */
let former;
/**
 * The panel's leaf with a change on it, over the list that it is of.
 * @param {{ answer?: () => Changes, versions?: (from: string, to: string) => FileVersions | undefined | Promise<FileVersions | undefined>, width?: number, short?: readonly string[] }} [viewer] -
 *   short: the files with too little alike for a fold
 */
async function leaf({ answer = () => changes, versions = (from, to) => ({ ok: true, before: texts[from] ?? '', after: texts[to] ?? '', isNow: to === 'C' || to === 'T' }), width = 1200, short = [] } = {}) {
  /** @type {Compared[]} */
  const compared = [];
  /** @type {unknown[][]} */
  const told = [];
  const place = { top: 1, at: 0 };
  /** @type {'folded' | 'shown' | 'none'} */
  let alike = 'none';
  /** A fold of what is alike opened, as by a press on it. */
  const openFold = () => {
    alike = 'shown';
    compared.at(-1)?.onUnfolded();
  };
  const list = createChangesView({
    source: {
      key: 'session:s1',
      trees: async () => [],
      load: async () => answer(),
      loadVersions: async (_asked, { from, to }) => versions(from, to),
      mark: async () => true,
      chooseParent: async () => true,
    },
    openChange: () => undefined,
    openTree: () => undefined,
    iconOf: () => window.document.createElement('i'),
  });
  await list.reload();
  const shown = createShownChange({
    onName: (intent, { path, line, column, name, text }) => told.push([intent, name, path, line, column, text]),
    onGo: (path) => told.push(['go', path]),
    onFile: ({ path, line }) => told.push(['file', path, line]),
    loadDiff: async () => ({
      createDiffEditor: async (_host, given) => {
        compared.push(given);
        alike = short.includes(given.path) ? 'none' : given.look.isFolded ? 'folded' : 'shown';
        return {
          differences: 2,
          at: () => place.at,
          step: (way) => void (place.at += way),
          goTo: (line, side) => told.push(['line', line, side]),
          showFrom: (line) => told.push(['from', line]),
          lineAtTop: () => place.top,
          alike: () => alike,
          focus: () => undefined,
          find: () => told.push(['find']),
          dispose: () => undefined,
        };
      },
    }),
  }, pageAround(window).overlays);
  former?.leave();
  former = shown;
  Object.defineProperty(shown.element, 'clientWidth', { get: () => width, configurable: true });
  const panel = window.document.createElement('aside');
  panel.className = 'file-panel';
  panel.append(shown.tools, shown.element);
  const aside = window.document.createElement('button');
  window.document.body.replaceChildren(aside, panel);
  /** @param {string} path @param {{ line?: number, place?: import('../public/view/panel-trail.js').ReadingPlace }} [how] */
  const show = async (path, { line, place: left } = {}) => {
    shown.show({ of: list, path, line }, left);
    await settled();
  };
  return { shown, show, list, compared, told, place, aside, openFold };
}
const settled = async () => {
  for (let turn = 0; turn < 6; turn++) await new Promise((done) => setTimeout(done, 0));
};

/** @param {string} selector */
const textOf = (selector) => window.document.querySelector(selector)?.textContent ?? '';
/** @param {string} name */
function button(name) {
  const found = [...window.document.querySelectorAll('button')].find((one) => (one.getAttribute('aria-label') ?? one.title) === name);
  assert.ok(found, `no button “${name}” among: ${[...window.document.querySelectorAll('button')].map((one) => one.getAttribute('aria-label') ?? one.title).join(', ')}`);
  return found;
}
/** The button for what is alike in the two: its words tell what a press does. */
function folds() {
  const found = window.document.querySelector('.change-folds');
  assert.ok(found instanceof window.HTMLButtonElement);
  return found;
}
/** @param {readonly Compared[]} compared */
const last = (compared) => {
  const one = compared.at(-1);
  return one === undefined ? undefined : [one.before, one.after];
};

test('A file shows all its edits as one, the two sides named; one edit alone shows once it is chosen', async () => {
  const { show, compared } = await leaf();
  await show('src/rate.js');
  const whole = { texts: last(compared), sides: [textOf('.change-side-before'), textOf('.change-side-after')] };
  const choice = window.document.querySelector('select.change-choice');
  assert.ok(choice instanceof window.HTMLSelectElement);
  const choices = [...choice.options].map((option) => option.textContent);
  choice.value = choice.options[2]?.value ?? '';
  choice.dispatchEvent(new window.Event('change'));
  await settled();

  assert.deepEqual(
    { whole, choices, one: { texts: last(compared), sides: [textOf('.change-side-before'), textOf('.change-side-after')] } },
    {
      whole: { texts: ['one\nlimit\n', 'zero\none\nrates\n'], sides: ['Before c1c1c1c1c', 'The file now, not committed yet'] },
      choices: ['All 2 edits', '2 of 2 · Not committed yet', '1 of 2 · c1c1c1c1c 2026-02-27 feat: rate'],
      one: { texts: ['one\nlimit\n', 'one\nrate\n'], sides: ['Before c1c1c1c1c', 'After c1c1c1c1c'] },
    },
  );
});

test('A file opens at its first difference, at the line it is come to by, or where it was left', async () => {
  const { show, shown, told, place } = await leaf();
  await show('src/rate.js');
  const first = [place.at, textOf('.change-at')];
  await show('src/rate.js', { line: 3 });
  await show('src/rate.js', { place: { view: 'document', scrollTop: 7 } });
  // come to by a line once, and read on from there since
  await show('src/rate.js', { line: 3, place: { view: 'document', scrollTop: 9 } });
  place.top = 12;

  assert.deepEqual({ first, told, left: shown.reader().place }, { first: [1, '1 of 2'], told: [['line', 3, 'after'], ['from', 7], ['from', 9]], left: { view: 'document', scrollTop: 12 } });
});

test('The next file and the one before are gone to, and one ticked as viewed gives way to the next while only the rest is listed', async () => {
  const { show, list, told } = await leaf();
  await show('src/shop.js');
  const place = textOf('.change-place');
  button('Next file').click();
  button('Previous file').click();
  button('Viewed').click();
  await settled();
  const ticked = [button('Viewed').getAttribute('aria-pressed'), list.element.querySelector('.changes-progress')?.textContent];
  const left = list.element.querySelector('.changes-left');
  assert.ok(left instanceof window.HTMLElement);
  left.click();
  await show('src/rate.js');
  button('Viewed').click();
  await settled();

  assert.deepEqual({ place, ticked, told }, { place: '2 of 3', ticked: ['true', 'Viewed 1 of 3'], told: [['go', 'z.png'], ['go', 'src/rate.js'], ['go', 'z.png']] });
});

test('What has no lines to compare is said in words', async () => {
  /** @param {FileVersions | undefined} versions @param {Partial<ChangedFile>} [how] */
  const said = async (versions, how) => {
    const file = changed('src/rate.js', [edit(undefined, 'A', 'B')], how);
    const { show } = await leaf({ versions: () => versions, answer: () => ({ ...changes, files: [file] }) });
    await show('src/rate.js');
    return textOf('.change-said');
  };
  /** @param {string} from @param {string} to */
  const module = (from, to) => ({ edits: [{ ...edit(undefined, from, to), isSubmodule: true }] });
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];

  assert.deepEqual(
    [await said({ ok: false, error: 'binary' }), await said({ ok: false, error: 'too-large' }), await said(undefined), await said({ ok: true, before: 'a\n', after: 'a\n', isNow: true }), await said(undefined, module(a, b)), await said(undefined, module(none, b)), await said(undefined, module(a, none))],
    [
      'A binary file: there are no lines to compare.',
      'The file is too large to be compared here.',
      'Could not get the file from the viewer.',
      'No line differs: the file was renamed, or the ends of its lines or its mode were changed.',
      'A repository of its own in this one: it went from aaaaaaaaa to bbbbbbbbb.',
      'A repository of its own in this one: it was put in at bbbbbbbbb.',
      'A repository of its own in this one: it was taken out, and was at aaaaaaaaa.',
    ],
  );
});

test('Of two files asked for the one shown last stays, though the other comes later', async () => {
  /** @type {(() => void)[]} */
  const answers = [];
  const { show, compared } = await leaf({ versions: (from, to) => new Promise((done) => answers.push(() => done({ ok: true, before: texts[from] ?? '', after: texts[to] ?? '', isNow: false }))) });
  await show('src/rate.js');
  await show('src/shop.js');
  answers[1]?.();
  await settled();
  answers[0]?.();
  await settled();

  assert.deepEqual(compared.map(({ before }) => before), ['s\n']);
});

test('How the two are shown is chosen by buttons and remembered; long lines are wrapped in one column, and a narrow panel has no other', async () => {
  const { show, compared } = await leaf();
  await show('src/rate.js');
  folds().click();
  await settled();
  button('Show the two in one column').click();
  await settled();
  button('Wrap long lines').click();
  await settled();
  const later = await leaf();
  await later.show('src/rate.js');
  const pressed = ['Show the two in one column', 'Wrap long lines'].map((name) => button(name).getAttribute('aria-pressed'));
  button('Show the two in one column').click();
  await settled();
  window.localStorage.clear();
  const narrow = await leaf({ width: 500 });
  await narrow.show('src/rate.js');
  const looks = [...compared, ...later.compared, ...narrow.compared].map(({ look }) => `${look.layout} ${look.isFolded ? 'folded' : 'whole'}`);

  assert.deepEqual(
    { looks, pressed, button: button('Show the two in one column').hidden },
    { looks: ['columns whole', 'columns folded', 'column folded', 'wrapped folded', 'wrapped folded', 'columns folded', 'column whole'], pressed: ['true', 'true'], button: true },
  );
});

test('What is alike in the two is folded by a button that says so, and by the same one shown again; a fold opened by hand is folded back by it', async () => {
  const { show, compared, openFold } = await leaf();
  await show('src/rate.js');
  const seen = () => [folds().textContent, compared.at(-1)?.look.isFolded === true ? 'folded' : 'whole', compared.length];
  const press = async () => {
    folds().click();
    await settled();
    return seen();
  };
  const [whole, folded] = [seen(), await press()];
  openFold();

  assert.deepEqual({ whole, folded, opened: seen(), foldedBack: await press(), shownAgain: await press() }, {
    whole: ['Fold unchanged', 'whole', 1],
    folded: ['Unfold unchanged', 'folded', 2],
    opened: ['Fold unchanged', 'folded', 2],
    foldedBack: ['Unfold unchanged', 'folded', 3],
    shownAgain: ['Fold unchanged', 'whole', 4],
  });
});

test('Of a file with too little alike for a fold there is nothing to press, and in the next one there is', async () => {
  const { show } = await leaf({ short: ['src/shop.js'] });
  const seen = [];
  for (const path of ['src/shop.js', 'src/rate.js']) {
    await show(path);
    seen.push([folds().textContent, folds().disabled]);
  }

  assert.deepEqual(seen, [['Fold unchanged', true], ['Fold unchanged', false]]);
});

test('Of a new file, and of a deleted one, the only version is shown, in one column however wide the panel is, and no button that is for two', async () => {
  const c1 = 'c1'.repeat(20);
  const files = [changed('new.js', [edit(c1, none, 'T', 'new.js')], { status: 'added' }), changed('gone.js', [edit(c1, 'S', none, 'gone.js')], { status: 'deleted' }), changed('src/rate.js', [edit(c1, 'A', 'B')])];
  const { show, compared } = await leaf({ answer: () => ({ ...changes, files }) });
  await show('src/rate.js');
  folds().click();
  await settled();
  /** @type {Record<string, unknown>} */
  const seen = {};
  for (const { path } of files) {
    await show(path);
    const ways = [...window.document.querySelectorAll('.change-bar-ways > *')].filter((one) => one instanceof window.HTMLElement && !one.hidden);
    const { only, look } = compared.at(-1) ?? {};
    seen[path] = { only, look: `${look?.layout} ${look?.isFolded ? 'folded' : 'whole'}`, ways: ways.length, isWrapOffered: ways.includes(button('Wrap long lines')), sides: [textOf('.change-side-before'), textOf('.change-side-after')] };
  }
  window.localStorage.clear();

  assert.deepEqual(seen, {
    'new.js': { only: 'after', look: 'column whole', ways: 2, isWrapOffered: true, sides: ['No file before', 'After c1c1c1c1c, as the file is now'] },
    'gone.js': { only: 'before', look: 'column whole', ways: 2, isWrapOffered: true, sides: ['Before c1c1c1c1c', 'Deleted'] },
    'src/rate.js': { only: undefined, look: 'columns folded', ways: 8, isWrapOffered: true, sides: ['Before c1c1c1c1c', 'After c1c1c1c1c'] },
  });
});

test('Keys go through the differences and find in the file from anywhere in the panel but its fields, and from nowhere beside it; a button finds, too', async () => {
  const { show, told, place, aside } = await leaf();
  await show('src/rate.js');
  /** @param {HTMLElement} from @param {KeyboardEventInit} init */
  const press = (from, init) => {
    from.focus();
    return !from.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  };
  const choice = window.document.querySelector('select.change-choice');
  assert.ok(choice instanceof window.HTMLSelectElement);
  const find = { key: 'а', code: 'KeyF', ctrlKey: true };
  button('Find in the file (Ctrl+F)').click();
  const taken = [press(button('Viewed'), find), press(aside, find), press(choice, find), press(aside, { key: 'F7', code: 'F7' }), press(choice, { key: 'F7', code: 'F7' })];

  assert.deepEqual({ taken, told, at: place.at }, { taken: [true, false, false, true, false], told: [['find'], ['find']], at: 2 });
});

test('A name is looked up where it stands in the file now, though it was gone from in the version before', async () => {
  const { show, compared, told } = await leaf();
  await show('src/rate.js');
  /** @param {'before' | 'after'} side @param {string} name @param {number} line */
  const from = (side, name, line) => compared.at(-1)?.onName('definition', side, { name, line, column: 1, start: 0, end: 3, owner: 'own', role: 'any' }, side === 'before' ? 'one\nlimit\n' : 'zero\none\nrates\n');
  from('after', 'rates', 3);
  from('before', 'one', 1);
  from('before', 'limit', 2);
  button('Open the file').click();

  const [path, now] = ['/home/ann/shop/src/rate.js', 'zero\none\nrates\n'];
  assert.deepEqual(told, [
    ['definition', 'rates', path, 3, 1, now],
    ['definition', 'one', path, 2, 1, now],
    ['definition', 'limit', path, 2, 1, 'one\nlimit\n'],
    ['file', path, 1],
  ]);
});

test('One edit chosen is the one shown still once the branch has a later one', async () => {
  let answer = changes;
  const { show, list, compared } = await leaf({ answer: () => answer });
  await show('src/rate.js');
  const choice = window.document.querySelector('select.change-choice');
  assert.ok(choice instanceof window.HTMLSelectElement);
  choice.value = choice.options[2]?.value ?? '';
  choice.dispatchEvent(new window.Event('change'));
  await settled();
  answer = { ...changes, files: [changed('src/rate.js', [edit('c1'.repeat(20), 'A', 'B'), edit('c2'.repeat(20), 'B', 'C'), edit(undefined, 'C', 'S')])] };
  await list.reload();
  await settled();

  assert.deepEqual({ texts: last(compared), chosen: choice.selectedOptions[0]?.textContent, all: choice.options.length }, { texts: ['one\nlimit\n', 'one\nrate\n'], chosen: '1 of 3 · c1c1c1c1c 2026-02-27 feat: rate', all: 4 });
});

test('Counted another way, a file whose texts are the same says what they are by the new one', async () => {
  let answer = changes;
  const { show, list } = await leaf({ answer: () => answer });
  await show('src/rate.js');
  const said = () => [textOf('.change-side-before'), textOf('.change-side-after'), textOf('.change-only')];
  const byCommits = said();
  answer = { ...changes, mode: 'net', files: changes.files.map((file) => (file.path === 'src/rate.js' ? { ...file, edits: [edit(undefined, 'A', 'C')] } : file)) };
  await list.reload();
  await settled();

  assert.deepEqual({ byCommits, asWhole: said() }, { byCommits: ['Before c1c1c1c1c', 'The file now, not committed yet', ''], asWhole: ['At fffffffff', 'The file now', 'The whole difference'] });
});

test('Read again, the list has the file shown anew if it changed since, and says so if the branch changes it no more', async () => {
  let files = changes.files;
  const { show, list, compared } = await leaf({ answer: () => ({ ...changes, files }) });
  await show('src/shop.js');
  await list.reload();
  await settled();
  const same = compared.length;
  files = files.map((file) => (file.path === 'src/shop.js' ? changed('src/shop.js', [edit(undefined, 'S', 'C', 'src/shop.js')]) : file));
  await list.reload();
  await settled();
  const anew = last(compared);
  files = [];
  await list.reload();
  await settled();

  assert.deepEqual({ same, anew, said: textOf('.change-said') }, { same: 1, anew: ['s\n', 'zero\none\nrates\n'], said: 'The branch does not change this file any more.' });
});
