// The list of a branch's changes in the side panel (public/view/changes-view.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage });
window.HTMLElement.prototype.scrollIntoView = () => undefined;
const { createChangesView } = await import('../public/view/changes-view.js');

/**
 * @typedef {import('../public/model/branch-changes.js').BranchChanges} BranchChanges
 * @typedef {Extract<BranchChanges, { ok: true }>} Changes
 * @typedef {import('../public/model/branch-changes.js').ChangedFile} ChangedFile
 * @typedef {import('../public/view/changes-view.js').ChangesAsked} ChangesAsked
 */

const [start, first, second] = ['a', 'b', 'c'].map((digit) => digit.repeat(40));

/** @param {string} path @param {Partial<ChangedFile>} [how] @returns {ChangedFile} */
function changed(path, how = {}) {
  const edit = { commit: first, path, oldPath: path, from: start ?? '', to: second ?? '', isSubmodule: false };
  return { path, oldPath: undefined, status: 'modified', added: 1, removed: 0, edits: [edit], mark: `mark of ${path}`, ...how };
}

/** @type {Changes} */
const changes = {
  ok: true,
  root: 'D:/dev/shop',
  branch: 'feat',
  isCheckedOut: true,
  mode: 'own',
  starts: [
    { branch: 'feat', parent: 'epic', sha: start ?? '', how: 'made-from' },
    { branch: 'epic', parent: 'main', sha: start ?? '', how: 'guessed' },
  ],
  since: 'feat',
  after: undefined,
  base: { name: 'epic', sha: start ?? '', how: 'made-from' },
  commits: [
    { sha: second ?? '', day: '2026-02-28', subject: 'feat: limits' },
    { sha: first ?? '', day: '2026-02-27', subject: 'feat: start' },
  ],
  files: [
    changed('src/api/limits.ts', { added: 12, removed: 3, edits: [...changed('src/api/limits.ts').edits, ...changed('src/api/limits.ts').edits] }),
    changed('src/api/rate.ts', { status: 'added', added: 7 }),
    changed('src/old.ts', { status: 'deleted', added: 0, removed: 4 }),
    changed('logo.png', { added: undefined, removed: undefined }),
  ],
  branches: ['feat', 'epic', 'main', 'origin/main'],
  viewed: ['mark of src/old.ts'],
};

/**
 * The list over a viewer that answers with these changes. What the viewer was asked and told is recorded.
 * @param {(asked: ChangesAsked) => BranchChanges | undefined | Promise<BranchChanges | undefined>} answer
 * @param {{ keeps?: boolean }} [viewer] - keeps: whether it keeps the marks it is told
 */
function viewOf(answer, { keeps = true } = {}) {
  /** @type {ChangesAsked[]} */
  const asked = [];
  /** @type {unknown[][]} */
  const told = [];
  /** @type {string[]} */
  const opened = [];
  const view = createChangesView({
    source: {
      key: 'session:s1',
      load: async (how) => {
        asked.push(how);
        return answer(how);
      },
      loadVersions: async () => undefined,
      mark: async (marks, viewed) => (told.push(['mark', marks, viewed]), keeps),
      chooseParent: async (branch, parent) => (told.push(['parent', branch, parent]), true),
    },
    openChange: ({ path }) => opened.push(path),
    iconOf: () => window.document.createElement('i'),
  });
  window.document.body.replaceChildren(view.element);
  return { view, asked, told, opened, element: view.element };
}
/** The list read, as the panel has it read. @param {Parameters<typeof viewOf>[0]} [answer] @param {Parameters<typeof viewOf>[1]} [viewer] */
async function read(answer = () => changes, viewer = {}) {
  const shown = viewOf(answer, viewer);
  await shown.view.reload();
  return shown;
}
const settled = () => new Promise((done) => setTimeout(done, 0));

/** @param {Element} element @param {string} selector */
const all = (element, selector) => [...element.querySelectorAll(selector)].filter((one) => one instanceof window.HTMLElement);
/** What a reader sees of the tree: each row at its depth, a viewed one ticked. @param {Element} element */
const rows = (element) =>
  all(element, '.change-row').map((row) => {
    const depth = Number(row.style.getPropertyValue('--depth'));
    const words = [...row.querySelectorAll('.change-status, .change-name, .change-edits, .change-lines, .change-count')].map((part) => part.textContent).filter((text) => text !== '');
    return `${'  '.repeat(depth)}${words.join(' ')}${row.classList.contains('viewed') ? ' ✓' : ''}`;
  });
/** Presses the button of this name. @param {Element} element @param {string} name */
function press(element, name) {
  const button = all(element, 'button').find((one) => (one.getAttribute('aria-label') ?? one.title) === name || one.textContent === name);
  assert.ok(button, `no button “${name}” among: ${all(element, 'button').map((one) => one.getAttribute('aria-label') ?? one.textContent).join(', ')}`);
  button.click();
}
/** Chooses or types in the field of this name. @param {Element} element @param {string} name @param {string} value */
async function fill(element, name, value) {
  const field = [...element.querySelectorAll('input, select')].find((one) => one.getAttribute('aria-label') === name);
  assert.ok(field instanceof window.HTMLInputElement || field instanceof window.HTMLSelectElement, `no field “${name}”`);
  field.value = value;
  field.dispatchEvent(new window.Event(field instanceof window.HTMLInputElement && field.type === 'search' ? 'input' : 'change', { bubbles: true }));
  await settled();
}

test('The files that the branch changed stand in a tree: how each changed, by how many edits if by several, its lines, and whether it was viewed', async () => {
  const { element, view } = await read();

  assert.deepEqual(rows(element), ['src/ 3', '  api/ 2', '    M limits.ts 2 +12 −3', '    A rate.ts +7 −0', '  D old.ts +0 −4 ✓', 'M logo.png']);
  assert.deepEqual([view.summary(), element.querySelector('.changes-facts')?.textContent, element.querySelector('.changes-progress')?.textContent], ['feat since epic', '2 commits · 4 files · +19 −7', 'Viewed 1 of 4']);
});

test('A file pressed is opened, the one open is marked in the tree, and the next and the one before are those the tree has', async () => {
  const { element, view, opened } = await read();
  press(element, 'src/api/rate.ts');
  view.select('src/api/rate.ts');

  assert.deepEqual(
    { opened, marked: all(element, '.change-row.selected').map((row) => row.querySelector('.change-name')?.textContent), around: [view.neighbour('src/api/rate.ts', -1), view.neighbour('src/api/rate.ts', 1), view.neighbour('logo.png', 1)], place: view.placeOf('src/api/rate.ts') },
    { opened: ['src/api/rate.ts'], marked: ['rate.ts'], around: ['src/api/limits.ts', 'src/old.ts', undefined], place: { at: 2, of: 4 } },
  );
});

test('The tree has the files whose path has what is typed, or those alone that are left to view', async () => {
  const { element } = await read();
  await fill(element, 'Filter by path', 'API/r');
  const byPath = rows(element);
  await fill(element, 'Filter by path', '');
  press(element, 'Show only what is left to view');
  const leftAlone = rows(element);
  await fill(element, 'Filter by path', 'old.ts');
  const none = [rows(element), element.querySelector('.changes-none')?.textContent];

  assert.deepEqual({ byPath, none, left: leftAlone, button: element.querySelector('.changes-left')?.textContent }, {
    byPath: ['src/api/ 1', '  A rate.ts +7 −0'],
    none: [[], 'No changed file has this in its path.'],
    left: ['src/api/ 2', '  M limits.ts 2 +12 −3', '  A rate.ts +7 −0', 'M logo.png'],
    button: 'Left 3',
  });
});

test('The folders fold and unfold, one by one and all at once', async () => {
  const { element } = await read();
  press(element, 'src/api');
  const one = rows(element);
  press(element, 'Fold all folders');
  const folded = rows(element);
  press(element, 'Unfold all folders');

  assert.deepEqual({ one, folded, unfolded: rows(element).length }, { one: ['src/ 3', '  api/ 2', '  D old.ts +0 −4 ✓', 'M logo.png'], folded: ['src/ 3', 'M logo.png'], unfolded: 6 });
});

test('A file is marked as viewed, and a folder with all in it; the viewer is told, and a mark that it did not keep is taken back', async () => {
  const kept = await read();
  press(kept.element, 'Viewed: logo.png');
  press(kept.element, 'Viewed: all in src/api');
  await settled();
  const lost = await read(() => changes, { keeps: false });
  press(lost.element, 'Viewed: logo.png');
  const atOnce = lost.element.querySelector('.changes-progress')?.textContent;
  await settled();

  assert.deepEqual(
    { progress: kept.element.querySelector('.changes-progress')?.textContent, told: kept.told, atOnce, lost: [lost.element.querySelector('.changes-progress')?.textContent, lost.element.querySelector('.changes-said')?.textContent] },
    {
      progress: 'Viewed 4 of 4',
      told: [
        ['mark', ['mark of logo.png'], true],
        ['mark', ['mark of src/api/limits.ts', 'mark of src/api/rate.ts'], true],
      ],
      atOnce: 'Viewed 2 of 4',
      lost: ['Viewed 1 of 4', 'The viewer did not keep the mark.'],
    },
  );
});

test('The changes are counted anew as chosen: another way, another start, after a commit, of another branch', async () => {
  const { element, asked } = await read();
  press(element, 'What is compared');
  await fill(element, 'Changes to show', 'net');
  await fill(element, 'Count from the start of', 'epic');
  await fill(element, 'After commit', first ?? '');
  await fill(element, 'Branch', 'main');
  await fill(element, 'After commit', 'not a commit');
  const later = viewOf(() => changes);
  await later.view.reload();

  // of another branch neither the start nor the commit holds; the way of counting is remembered
  const plain = { mode: 'net', branch: undefined, since: undefined, after: undefined };
  assert.deepEqual([...asked, ...later.asked], [{ ...plain, mode: 'own' }, plain, { ...plain, since: 'epic' }, { ...plain, since: 'epic', after: first }, { ...plain, branch: 'main' }, plain]);
  window.localStorage.clear();
});

/** What the list says over its files. @param {Element} element */
const saidOver = (element) => {
  const said = element.querySelector('.changes-said');
  return said instanceof window.HTMLElement && !said.hidden ? said.textContent : undefined;
};

test('Of two choices made one after the other, before the viewer has answered, the second keeps the first, though it is refused itself', async () => {
  /** @param {[field: string, value: string]} second */
  const chosenAfterNet = async (...second) => {
    /** @type {(() => void)[]} */
    const answers = [];
    const { view, element, asked } = viewOf(({ mode, after }) => new Promise((answer) => answers.push(() => answer(after === undefined ? { ...changes, mode } : { ok: false, error: 'no-commit' }))));
    const read = view.reload();
    answers.at(-1)?.();
    await read;
    await fill(element, 'Changes to show', 'net');
    await fill(element, ...second);
    // each answered only now, and what is asked for after that at once
    for (let at = 0; at < answers.length; at++) {
      answers[at]?.();
      await settled();
    }
    window.localStorage.clear();
    return { asked: asked.at(-1), facts: element.querySelector('.changes-facts')?.textContent, said: saidOver(element) };
  };

  const net = { mode: 'net', branch: undefined, since: undefined, after: undefined };
  const facts = 'all that differs · 2 commits · 4 files · +19 −7';
  assert.deepEqual([await chosenAfterNet('Count from the start of', 'epic'), await chosenAfterNet('After commit', 'abcd')], [
    { asked: { ...net, since: 'epic' }, facts, said: undefined },
    { asked: net, facts, said: 'There is no such commit in the repository.' },
  ]);
});

test('What cannot be counted as asked is said in words, and the changes stay as they were, to be asked for otherwise', async () => {
  const { element, view, asked } = await read(({ mode, after }) => (after !== undefined ? { ok: false, error: 'no-commit' } : mode === 'merges' ? { ok: false, error: 'refused' } : mode === 'net' ? undefined : changes));
  const all = rows(element);
  /** @type {unknown[]} */
  const seen = [];
  for (const [field, value] of /** @type {const} */ ([['After commit', 'abcd'], ['Changes to show', 'merges'], ['Changes to show', 'net']])) {
    await fill(element, field, value);
    const mode = element.querySelector('select[aria-label="Changes to show"]');
    seen.push([saidOver(element), rows(element).length === all.length, mode instanceof window.HTMLSelectElement && mode.value]);
  }
  await view.reload();
  const later = viewOf(() => changes);
  await later.view.reload();

  assert.deepEqual(
    { seen, again: [asked.at(-1), saidOver(element)], later: later.asked.map(({ mode }) => mode) },
    {
      seen: [
        ['There is no such commit in the repository.', true, 'own'],
        ["git could not count the changes: the viewer's git may be too old for this way of counting.", true, 'own'],
        ["Could not get the branch's changes from the viewer.", true, 'own'],
      ],
      again: [{ mode: 'own', branch: undefined, since: undefined, after: undefined }, undefined],
      later: ['own'],
    },
  );
});

test('A branch gone since it was chosen, or a way of counting that git does not do any more, gives way to the plain one', async () => {
  let isThere = true;
  const { element, view, asked } = await read(({ branch }) => (branch === undefined ? changes : isThere ? { ...changes, branch, files: changes.files.slice(3) } : { ok: false, error: 'no-branch' }));
  await fill(element, 'Branch', 'epic');
  const chosen = rows(element);
  isThere = false;
  await view.reload();
  window.localStorage.setItem('viewer.changesMode', 'merges');
  const older = await read(({ mode }) => (mode === 'merges' ? { ok: false, error: 'refused' } : changes));
  const kept = window.localStorage.getItem('viewer.changesMode');
  window.localStorage.clear();

  assert.deepEqual(
    { chosen, after: [rows(element).length, saidOver(element), asked.map(({ branch }) => branch)], older: [rows(older.element).length, saidOver(older.element), older.asked.map(({ mode }) => mode), kept] },
    {
      chosen: ['M logo.png'],
      after: [6, 'There is no such branch any more.', [undefined, 'epic', 'epic', undefined]],
      older: [6, "git could not count the changes: the viewer's git may be too old for this way of counting.", ['merges', 'own'], 'own'],
    },
  );
});

test('Counted after a commit, the changes are told to be of the commits past it alone', async () => {
  const { element, view } = await read(() => ({ ...changes, after: first }));

  assert.deepEqual([view.summary(), element.querySelector('.changes-facts')?.textContent], ['feat after bbbbbbbbb', '1 commit · 4 files · +19 −7']);
});

test('Another parent is chosen for the branch, and it is left to find its own again', async () => {
  const { element, asked, told } = await read();
  press(element, 'What is compared');
  await fill(element, 'Parent', 'main');
  await fill(element, 'Parent', 'nobody');
  press(element, 'Parent: as the branch finds it by itself');
  await settled();

  assert.deepEqual({ told, asked: asked.length }, { told: [['parent', 'feat', 'main'], ['parent', 'feat', undefined]], asked: 3 });
});

test('Of two answers the one asked for last is shown, whichever comes first', async () => {
  /** @type {((changes: Changes) => void)[]} */
  const answers = [];
  const { view, element } = viewOf(() => new Promise((answer) => answers.push(answer)));
  const slow = view.reload();
  const quick = view.reload();
  answers[1]?.({ ...changes, files: changes.files.slice(3) });
  await quick;
  answers[0]?.(changes);
  await slow;

  assert.deepEqual(rows(element), ['M logo.png']);
});

test('Why there are no changes to show is said in words', async () => {
  /** @param {BranchChanges | undefined} reply */
  const said = async (reply) => (await read(() => reply)).element.querySelector('.changes-none')?.textContent;

  assert.deepEqual(
    [await said({ ok: false, error: 'not-a-repository' }), await said({ ok: false, error: 'no-branch' }), await said(undefined), await said({ ...changes, files: [] })],
    ["The session's folder is not in a git repository.", 'There is no such branch any more.', "Could not get the branch's changes from the viewer.", 'The branch changed nothing since its start.'],
  );
});
