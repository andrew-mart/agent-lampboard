// Two versions of a file compared in CodeMirror (public/view/diff-editor.js). jsdom has no layout: where things stand is seen in a
// browser alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
Object.assign(globalThis, {
  window,
  document: window.document,
  MutationObserver: window.MutationObserver,
  Window: window.Window,
  ResizeObserver: class {
    /** @param {() => void} resized */
    constructor(resized) {
      sizes.add(resized);
    }
    observe() {}
    disconnect() {}
  },
  requestAnimationFrame: (/** @type {() => void} */ draw) => setTimeout(draw, 0),
  getComputedStyle: window.getComputedStyle,
});
/** Told that something was made wider or narrower. @type {Set<() => void>} */
const sizes = new Set();
Object.assign(window.Range.prototype, { getClientRects: () => [], getBoundingClientRect: () => new window.DOMRect() });
const { BlockType, EditorView } = await import('@codemirror/view');
const { createDiffEditor } = await import('../public/view/diff-editor.js');

/** @typedef {import('../public/view/diff-editor.js').DiffLook} DiffLook */

const before = ['import { a } from "./a.js";', '', 'export function rate(limit) {', '  return limit * 60;', '}', '', 'rate(1);', ''].join('\n');
const after = ['import { a } from "./a.js";', '', '/** Per hour. */', 'export function rate(limit) {', '  return limit * 3600;', '}', '', 'rate(1);', ''].join('\n');

/**
 * @param {{ before?: string, after?: string, only?: 'before' | 'after', look?: Partial<DiffLook> }} [of]
 */
async function compared({ before: old = before, after: now = after, only, look = {} } = {}) {
  const host = window.document.createElement('div');
  window.document.body.replaceChildren(host);
  /** @type {unknown[][]} */
  const named = [];
  /** What is told of the folds, each time that one is opened. @type {string[]} */
  const opened = [];
  const shown = await createDiffEditor(host, {
    before: old,
    after: now,
    path: 'src/rate.js',
    only,
    look: { layout: 'columns', isFolded: false, ignoresBlanks: false, ...look },
    onName: (intent, side, { name, line, column }) => named.push([intent, side, name, line, column]),
    onMenu: () => undefined,
    onMoved: () => undefined,
    onUnfolded: () => opened.push(shown.alike()),
  });
  /** The lines of one side, those that differ marked. @param {string} side */
  const lines = (side) => [...host.querySelectorAll(`${side} .cm-line`)].map((line) => `${line.classList.contains('cm-changedLine') ? '*' : ' '}${line.textContent}`);
  /** The words marked in the lines that differ. @param {string} side */
  const words = (side) => [...host.querySelectorAll(`${side} .cm-changedText`)].map((part) => part.textContent);
  /** The row that a line stands in, by how far down it is. @param {string} side @param {string} text */
  const rowOf = (side, text) => {
    const view = EditorView.findFromDOM(/** @type {HTMLElement} */ (host.querySelector(side)));
    assert.ok(view);
    const at = `\n${view.state.doc.toString()}\n`.indexOf(`\n${text}\n`);
    assert.ok(at >= 0, text);
    const block = view.lineBlockAt(at);
    // with a blank before or after it, the line is one of the parts
    const line = Array.isArray(block.type) ? block.type.find(({ type }) => type === BlockType.Text) : block;
    assert.ok(line);
    return Math.round(line.bottom / view.defaultLineHeight);
  };
  return { host, shown, named, opened, lines, words, rowOf };
}

test('Both versions stand side by side, whole, the lines that differ marked, and in them the words', async () => {
  const { shown, lines, words } = await compared();

  assert.deepEqual(
    { before: lines('.cm-before'), after: lines('.cm-after'), words: [words('.cm-before'), words('.cm-after')], differences: shown.differences },
    {
      before: [' import { a } from "./a.js";', ' ', ' export function rate(limit) {', '*  return limit * 60;', ' }', ' ', ' rate(1);', ' '],
      after: [' import { a } from "./a.js";', ' ', '*/** Per hour. */', ' export function rate(limit) {', '*  return limit * 3600;', ' }', ' ', ' rate(1);', ' '],
      words: [['60'], ['3600']],
      differences: 2,
    },
  );
});

test('A word that differs at both its ends is marked as one, and nothing past it', async () => {
  const { lines, words } = await compared({ before: 'send(orderId);\nstop();\nend();\n', after: 'send(myorder);\nstop();\nend();\n' });

  assert.deepEqual(
    { before: lines('.cm-before'), after: lines('.cm-after'), words: [words('.cm-before'), words('.cm-after')] },
    { before: ['*send(orderId);', ' stop();', ' end();', ' '], after: ['*send(myorder);', ' stop();', ' end();', ' '], words: [['orderId'], ['myorder']] },
  );
});

test('A line that is new as a whole is told from one in which some words are, though the two stand together', async () => {
  const { host } = await compared({ before: 'total(100);\nend();\n', after: 'total(200);\n  rate();\n\n  store();\nend();\n' });

  assert.deepEqual([...host.querySelectorAll('.cm-after .cm-changedLine')].map((line) => [line.textContent, line.classList.contains('cm-wholeLine')]), [['total(200);', false], ['  rate();', true], ['', true], ['  store();', true]]);
});

test('A version by itself, that of a new file or of a deleted one, is shown alone: every line of it marked, and no difference to go to', async () => {
  /** @type {readonly { before: string, after: string, only: 'before' | 'after' }[]} */
  const files = [{ before: '', after: 'a\nb', only: 'after' }, { before: '', after: 'a\nb\n', only: 'after' }, { before: 'a\nb', after: '', only: 'before' }, { before: 'a\nb\n', after: '', only: 'before' }];
  const seen = [];
  for (const file of files) {
    const { host, shown, lines } = await compared({ ...file, look: { layout: 'column' } });
    shown.step(1);
    const besideText = host.querySelectorAll('.cm-deletedChunk, .cm-blank, .diff-map').length;
    seen.push({ lines: [lines('.cm-before'), lines('.cm-after')], besideText, differences: [shown.differences, shown.at()] });
  }

  const nothingElse = { besideText: 0, differences: [0, 0] };
  assert.deepEqual(seen, [
    { lines: [[], ['*a', '*b']], ...nothingElse },
    { lines: [[], ['*a', '*b', ' ']], ...nothingElse },
    { lines: [['*a', '*b'], []], ...nothingElse },
    { lines: [['*a', '*b', ' '], []], ...nothingElse },
  ]);
});

test('What is alike stands in one row on both sides, whatever was put in, taken out or changed into more lines before it', async () => {
  const { rowOf } = await compared({ before: 'a\nb\nold\nc\ngone 1\ngone 2\nd', after: 'first\na\nb\nx\ny\nz\nc\nd\nlast 1\nlast 2' });

  assert.deepEqual(['a', 'b', 'c', 'd'].map((line) => [rowOf('.cm-before', line), rowOf('.cm-after', line)]), [[2, 2], [3, 3], [7, 7], [10, 10]]);
});

test('Lines moved to the right stand by what they were, where blanks are left out of account', async () => {
  const { rowOf, shown } = await compared({ before: 'one();\ntwo();\nend();', after: 'if (open) {\n  one();\n  two();\n}\nend();', look: { ignoresBlanks: true } });

  assert.deepEqual({ rows: [rowOf('.cm-before', 'two();'), rowOf('.cm-after', '  two();'), rowOf('.cm-before', 'end();'), rowOf('.cm-after', 'end();')], differences: shown.differences }, { rows: [3, 3, 5, 5], differences: 2 });
});

test('In one column what was taken out stands over what came in its place, and long lines are wrapped when asked', async () => {
  const { host, lines, shown } = await compared({ look: { layout: 'column' } });
  const wrapped = await compared({ look: { layout: 'wrapped' } });

  assert.deepEqual(
    { lines: lines('.cm-editor').length, out: [...host.querySelectorAll('.cm-deletedChunk')].map((chunk) => chunk.textContent).filter((text) => text !== ''), differences: shown.differences, wraps: [host, wrapped.host].map((one) => one.querySelector('.cm-lineWrapping') !== null) },
    { lines: 9, out: ['  return limit * 60;'], differences: 2, wraps: [false, true] },
  );
});

test('What is alike is folded but for a few lines around each difference, when asked; opened on one side, it is on the other', async () => {
  const many = Array.from({ length: 40 }, (_, at) => `line ${at + 1}`);
  const { host, lines, shown } = await compared({ before: many.join('\n'), after: many.with(19, 'line twenty').join('\n'), look: { isFolded: true } });
  const folds = () => ['.cm-before', '.cm-after'].map((side) => [...host.querySelectorAll(`${side} .cm-fold`)].map((fold) => fold.textContent));
  const all = folds();
  const first = host.querySelector('.cm-before .cm-fold');
  assert.ok(first instanceof window.HTMLElement);
  first.click();
  const opened = { folds: folds(), lines: ['.cm-before', '.cm-after'].map((side) => lines(side).length) };
  shown.goTo(35, 'after');

  assert.deepEqual({ all, opened, atLine: folds() }, { all: [['16 unchanged lines', '17 unchanged lines'], ['16 unchanged lines', '17 unchanged lines']], opened: { folds: [['17 unchanged lines'], ['17 unchanged lines']], lines: [23, 23] }, atLine: [[], []] });
});

test('What is alike is told as folded until a fold of it is opened, by a press or by the cursor; where it is but a few lines, there is nothing to fold', async () => {
  const many = Array.from({ length: 40 }, (_, at) => `line ${at + 1}`);
  const long = { before: many.join('\n'), after: many.with(19, 'twenty').join('\n') };
  const whole = (await compared(long)).shown.alike();
  const short = (await compared({ look: { isFolded: true } })).shown.alike();
  const pressed = await compared({ ...long, look: { isFolded: true } });
  const folded = pressed.shown.alike();
  const fold = pressed.host.querySelector('.cm-after .cm-fold');
  assert.ok(fold instanceof window.HTMLElement);
  fold.click();
  const gone = await compared({ ...long, look: { isFolded: true } });
  gone.shown.goTo(35, 'after');

  assert.deepEqual({ whole, short, folded, pressed: pressed.opened, gone: gone.opened }, { whole: 'shown', short: 'none', folded: 'folded', pressed: ['shown'], gone: ['shown'] });
});

test('What differs in blanks alone is no difference when these are left out of account, and in a line that differs in a word they are not marked', async () => {
  const texts = { before: 'if (a) {\n  b();\n}\nend();\nrun(60);\n', after: 'if (a)  {\n    b();\n}\nend();\n    run(90);\n' };
  const exact = (await compared(texts)).shown.differences;
  const { shown, words } = await compared({ ...texts, look: { ignoresBlanks: true } });

  assert.deepEqual({ exact, left: shown.differences, words: words('.cm-after') }, { exact: 2, left: 1, words: ['90'] });
});

test('The differences are gone through one by one, as far as the first and the last', async () => {
  const { shown } = await compared();
  const places = [shown.at()];
  for (const way of /** @type {const} */ ([1, 1, 1, -1, -1])) {
    shown.step(way);
    places.push(shown.at());
  }

  assert.deepEqual(places, [0, 1, 2, 2, 1, 1]);
});

/** jsdom has no layout: an element told how it is laid out. @param {Element | null | undefined} element @param {Record<string, PropertyDescriptor>} how @returns {Element} */
function laidOut(element, how) {
  assert.ok(element);
  return Object.defineProperties(element, Object.fromEntries(Object.entries(how).map(([name, one]) => [name, { configurable: true, ...one }])));
}

test('The difference told is the last one that has come in sight, as the reader scrolls by themselves', async () => {
  const lines = Array.from({ length: 60 }, (_, at) => `line ${at + 1}`);
  const { host, shown } = await compared({ before: lines.join('\n'), after: lines.with(19, 'twenty').with(39, 'forty').join('\n') });
  let top = 0;
  const view = laidOut(host.querySelector('.diff-columns'), { clientHeight: { value: 140 }, getBoundingClientRect: { value: () => new window.DOMRect(0, top, 800, 140) } });
  /** With ten rows in sight, this one at the top. @param {number} row */
  const at = (row) => {
    view.scrollTop = top = (row - 1) * 14;
    return shown.at();
  };

  assert.deepEqual([at(1), at(17), at(18), at(37), at(38), at(60)], [0, 0, 1, 1, 2, 2]);
});

test('Gone on with from a line that is folded, the lines are seen from their beginning, however long the longest is', async () => {
  const lines = Array.from({ length: 40 }, (_, at) => `line ${at + 1}`);
  const { host, shown } = await compared({ before: lines.join('\n'), after: lines.with(29, 'thirty').join('\n'), look: { isFolded: true } });
  /** @param {number} top @param {number} width @param {number} height */
  const standing = (top, width, height) => ({ clientWidth: { value: width }, clientHeight: { value: height }, getBoundingClientRect: { value: () => new window.DOMRect(0, top, width, height) } });
  laidOut(host.querySelector('.diff-columns'), standing(0, 500, 140));
  const text = laidOut(host.querySelector('.cm-after .cm-scroller'), { ...standing(0, 500, 140), scrollWidth: { value: 2000 } });
  laidOut(host.querySelector('.cm-after .cm-fold'), standing(300, 2000, 26));
  shown.showFrom(12);
  // CodeMirror scrolls as it draws next
  await new Promise((done) => window.requestAnimationFrame(done));

  assert.deepEqual({ down: text.scrollTop, sideways: text.scrollLeft }, { down: 300, sideways: 0 });
});

test('Long lines go sideways on both sides as one, by a bar under each; a side that cannot go as far does not hold the other back', async () => {
  const { host } = await compared();
  let shorter = 0;
  const old = laidOut(host.querySelector('.cm-before .cm-scroller'), { clientWidth: { value: 500 }, scrollWidth: { value: 530 }, scrollLeft: { get: () => shorter, set: (to) => (shorter = Math.min(30, to)) } });
  const now = laidOut(host.querySelector('.cm-after .cm-scroller'), { clientWidth: { value: 500 }, scrollWidth: { value: 900 } });
  for (const resized of sizes) resized();
  const bars = [...host.querySelectorAll('.diff-sideways-bar')];
  const places = () => [old, now, ...bars].map(({ scrollLeft }) => scrollLeft);
  /** @param {Element | undefined} one @param {number} to */
  const scrolled = (one, to) => {
    assert.ok(one);
    one.scrollLeft = to;
    for (const each of [one, ...[old, now, ...bars].filter((other) => other !== one)]) each.dispatchEvent(new window.Event('scroll'));
    return places();
  };

  assert.deepEqual({ byLines: scrolled(now, 200), byBar: scrolled(bars[1], 300), back: scrolled(old, 10) }, { byLines: [30, 200, 200, 200], byBar: [30, 300, 300, 300], back: [10, 10, 10, 10] });
});

/** Runs of lines one after another: how many, and whose they are. @param {readonly (readonly [count: number, commit: string])[]} runs */
const runsOf = (runs) => runs.map(([count, commit], at) => ({ line: 1 + runs.slice(0, at).reduce((sum, [lines]) => sum + lines, 0), count, commit }));
/** @param {import('../public/model/blame.js').BlamedRun} run */
const named = (run) => Object.assign(window.document.createElement('button'), { textContent: run.commit });
/**
 * Whose lines stand beside each editor: from which row on, and in how many. jsdom measures nothing: a row is as tall as CodeMirror takes it to
 * be, and there are 4 px over the first.
 * @param {HTMLElement} host
 */
async function besideCode(host) {
  await new Promise((done) => window.requestAnimationFrame(done));
  return [...host.querySelectorAll('.blame')].map((column) => [...column.querySelectorAll('button')].map(({ textContent, style: { top, height } }) => `${textContent} ${(parseFloat(top) - 4) / 14 + 1}+${parseFloat(height) / 14}`));
}

test('The bars that long lines go sideways by are each as wide as its side, what stands beside the lines included, and go as far as the lines do', async () => {
  const { host } = await compared();
  for (const [side, width] of /** @type {const} */ ([['.cm-before', 500], ['.cm-after', 480]])) {
    const lines = laidOut(host.querySelector(`${side} .cm-scroller`), { clientWidth: { value: width }, scrollWidth: { value: 900 } });
    laidOut(lines.closest('.diff-column'), { clientWidth: { value: 600 } });
  }
  for (const resized of sizes) resized();

  assert.deepEqual([...host.querySelectorAll('.diff-sideways-bar')].map((bar) => bar instanceof window.HTMLElement && [bar.style.paddingLeft, bar.style.width]), [['100px', '500px'], ['120px', '480px']]);
});

test('Whose the lines are stands beside both versions: what one of them changed last is one piece as tall as its lines, the blank between them too', async () => {
  const { host, shown } = await compared();
  shown.showBlame({ before: runsOf([[3, 'Ben'], [4, 'Ann']]), after: runsOf([[2, 'Ben'], [1, 'Eve'], [1, 'Ben'], [4, 'Ann']]), draw: named });
  const both = await besideCode(host);
  shown.showBlame(undefined);

  assert.deepEqual({ both, gone: await besideCode(host) }, { both: [['Ben 1+4', 'Ann 5+4'], ['Ben 1+2', 'Eve 3+1', 'Ben 4+1', 'Ann 5+4']], gone: [] });
});

test('A version by itself has whose its lines are beside it, that of a deleted file too', async () => {
  const seen = [];
  for (const only of /** @type {const} */ (['before', 'after'])) {
    const { host, shown } = await compared({ before: only === 'before' ? 'a\nb\n' : '', after: only === 'after' ? 'a\nb\n' : '', only, look: { layout: 'column' } });
    shown.showBlame({ before: runsOf([[2, 'Ben']]), after: runsOf([[1, 'Ann'], [1, 'Eve']]), draw: named });
    seen.push(await besideCode(host));
  }

  assert.deepEqual(seen, [[['Ben 1+2']], [['Ann 1+1', 'Eve 2+1']]]);
});

test('A side with nothing known of its lines has no column', async () => {
  const { host, shown } = await compared();
  shown.showBlame('waiting');
  shown.showBlame({ before: [], after: runsOf([[8, 'Ben']]), draw: named });

  assert.deepEqual([await besideCode(host), host.querySelector('.blame')?.nextElementSibling?.classList.contains('cm-after')], [[['Ben 1+8']], true]);
});

test('As long as git is at work the column is there and says so, for the lines to be moved aside once', async () => {
  const { host, shown } = await compared();
  shown.showBlame('waiting');
  const columns = () => [...host.querySelectorAll('.blame')].map(({ textContent }) => textContent);
  const meanwhile = columns();
  shown.showBlame({ before: runsOf([[7, 'Ben']]), after: runsOf([[8, 'Ben']]), draw: named });
  await besideCode(host);

  assert.deepEqual({ meanwhile, then: columns() }, { meanwhile: ['Reading…', 'Reading…'], then: ['Ben', 'Ben'] });
});

test('In one column the lines taken out are told whose they were, between the pieces of those that stand about them', async () => {
  const { host, shown } = await compared({ before: 'a\nb\ngone\nc\nd', after: 'a\nb\nc\nd', look: { layout: 'column' } });
  laidOut(host.querySelector('.cm-deletedLine'), { getBoundingClientRect: { value: () => new window.DOMRect(0, 4 + 2 * 14, 500, 14) } });
  shown.showBlame({ before: runsOf([[2, 'Ben'], [1, 'Ann'], [2, 'Ben']]), after: runsOf([[4, 'Ben']]), draw: named });

  assert.deepEqual(await besideCode(host), [['Ben 1+2', 'Ann 3+1', 'Ben 4+2']]);
});

test('A key asks for the name at the cursor, and tells which of the two versions it is in', async () => {
  const { host, shown, named } = await compared();
  shown.goTo(4, 'after');
  const key = (/** @type {string} */ side, /** @type {KeyboardEventInit} */ init) => host.querySelector(`${side} .cm-content`)?.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  key('.cm-after', { key: 'F12', code: 'F12', keyCode: 123 });
  shown.goTo(3, 'before');
  key('.cm-before', { key: 'F12', code: 'F12', keyCode: 123, shiftKey: true });

  assert.deepEqual(named, [
    ['definition', 'after', 'export', 4, 1],
    ['uses', 'before', 'export', 3, 1],
  ]);
});
