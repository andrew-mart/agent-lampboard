import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { pageAround } from '../test-support/around-view.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document });
const around = pageAround(window);
const { createFindBar } = await import('../public/view/find-bar.js');

beforeEach(() => window.document.body.replaceChildren());

/** Lets the document answer. */
const answered = () => new Promise((done) => setTimeout(done, 0));

/**
 * A document of lines, six of them in view: a match is brought to the middle of these, as file-views does it.
 * @param {readonly string[]} lines
 * @param {{ selected?: string }} [how]
 */
function documentOf(lines, { selected = '' } = {}) {
  let top = 0;
  /** @type {number[]} */
  let matches = [];
  /** @type {number | undefined} */
  let current;
  /** @type {import('../public/view/find-bar.js').Searched} */
  const searched = {
    search: async (query) => {
      current = undefined;
      matches = query === '' ? [] : lines.flatMap((line, at) => (line.includes(query) ? [at] : []));
      return matches.length;
    },
    firstInView: () => Math.max(0, matches.findIndex((line) => line >= top)),
    show: async (index) => {
      current = matches[index];
      top = Math.max(0, (current ?? 0) - 3);
    },
    clear: () => {
      current = undefined;
      matches = [];
    },
    scroll: { get: () => top, set: (to) => (top = to) },
    selected: () => selected,
    isLong: false,
  };
  return {
    searched,
    /** The line of the match that is the current one. */
    current: () => current,
    /** How many lines are lit. */
    lit: () => matches.length,
    /** Its reader scrolls it. @param {number} to */
    scrollTo: (to) => void (top = to),
    top: () => top,
  };
}

/** A find bar in the page, with what its reader does to it. @param {{ onOpen?: () => void, onDone?: () => void }} [told] */
function findBar({ onOpen = () => undefined, onDone = () => undefined } = {}) {
  const bar = createFindBar({ onOpen, onDone }, around.overlays);
  window.document.body.append(bar.button, bar.element);
  const field = bar.element.querySelector('input');
  assert.ok(field instanceof window.HTMLInputElement);
  return {
    bar,
    field,
    says: () => bar.element.querySelector('[role="status"]')?.textContent,
    /** The query as it is once one more letter is typed, or taken away. @param {string} query */
    async type(query) {
      field.value = query;
      field.dispatchEvent(new window.Event('input', { bubbles: true }));
      await answered();
    },
    /** @param {string} key @param {KeyboardEventInit} [held] */
    async key(key, held = {}) {
      field.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...held }));
      await answered();
    },
    /** @param {string} title */
    async press(title) {
      around.press([...bar.element.querySelectorAll('button')].find((button) => button.title.startsWith(title)));
      await answered();
    },
  };
}

/** Twenty lines: one in five is about a cat, and the eighth about a castle. */
const lines = Array.from({ length: 20 }, (_, at) => (at === 8 ? 'the castle' : at % 5 === 1 ? 'a cat' : 'a dog'));

test('Words are looked for as they are typed: the first of them from where the document is read is come to, and told which of how many it is', async () => {
  const shown = documentOf(lines);
  const { bar, type, says } = findBar();
  bar.over(shown.searched);
  shown.scrollTo(5);
  bar.open();

  await type('cat');

  assert.deepEqual([shown.current(), shown.lit(), says()], [6, 4, '2 of 4']);
});

test('One more letter is looked for from where the first one was: each match is brought to the middle, and the one before would be taken for the first in view', async () => {
  const shown = documentOf(lines);
  const { bar, type } = findBar();
  bar.over(shown.searched);
  shown.scrollTo(7);
  bar.open();

  // the castle; then the cats, of which the one over the castle came into view with it
  await type('ca');
  const first = shown.current();
  await type('cat');

  assert.deepEqual([first, shown.current()], [8, 11]);
});

test('Scrolled by its reader since, the document is looked through from where it is now', async () => {
  const shown = documentOf(lines);
  const { bar, type } = findBar();
  bar.over(shown.searched);
  bar.open();
  await type('ca');

  shown.scrollTo(12);
  await type('cat');

  assert.equal(shown.current(), 16);
});

test('Enter goes to the next match, Shift+Enter to the one before, and so do the buttons; past the last one comes the first', async () => {
  const shown = documentOf(lines);
  const { bar, type, key, press, says } = findBar();
  bar.over(shown.searched);
  bar.open();
  await type('cat');

  const gone = [];
  for (const go of [() => key('Enter'), () => press('Next'), () => key('Enter'), () => key('Enter'), () => key('Enter', { shiftKey: true }), () => press('Previous')]) {
    await go();
    gone.push(`${shown.current()}: ${says()}`);
  }

  assert.deepEqual(gone, ['6: 2 of 4', '11: 3 of 4', '16: 4 of 4', '1: 1 of 4', '16: 4 of 4', '11: 3 of 4']);
});

test('Words that are nowhere in the document are told to be nowhere, and there is no way to a next one; with no words nothing is told', async () => {
  const shown = documentOf(lines);
  const { bar, type, says } = findBar();
  const ways = () => [...bar.element.querySelectorAll('button')].filter((button) => button.disabled).map((button) => button.title.split(' ')[0]);
  bar.over(shown.searched);
  bar.open();
  const told = [[says(), ways()]];

  for (const query of ['cat', 'cats', '']) {
    await type(query);
    told.push([says(), ways()]);
  }

  const nowhere = ['Previous', 'Next'];
  assert.deepEqual(told, [['', nowhere], ['1 of 4', []], ['Not found', nowhere], ['', nowhere]]);
});

test('A match of words typed before that comes late, as out of a long PDF, is not come to', async () => {
  const shown = documentOf(lines);
  /** @type {(() => void)[]} */
  const slow = [];
  const { search } = shown.searched;
  const searched = { ...shown.searched, search: async (/** @type {string} */ query) => {
    if (query === 'dog') await new Promise((done) => slow.push(() => done(undefined)));
    return query === 'dog' ? 15 : search(query);
  } };
  const { bar, type, says } = findBar();
  bar.over(searched);
  bar.open();
  await type('dog');
  await type('castle');

  slow[0]?.();
  await answered();

  assert.deepEqual([shown.current(), says()], [8, '1 of 1']);
});

test('A document drawn anew, as its source or read again, is looked through again; until then there is no match of it', async () => {
  const [drawn, source] = [documentOf(lines), documentOf(['# cats', '', 'the cat', 'the dog'])];
  const { bar, type, says, key } = findBar();
  bar.over(drawn.searched);
  bar.open();
  await type('cat');

  bar.over(undefined);
  await key('Enter');
  const meanwhile = [drawn.lit(), says()];
  bar.over(source.searched);
  await answered();

  assert.deepEqual(meanwhile, [0, '']);
  assert.deepEqual([source.current(), says()], [0, '1 of 2']);
});

test('Closed, it lights nothing, and the cursor goes to the document; what is drawn then is not looked through', async () => {
  for (const close of ['Escape', 'its cross', 'its button']) {
    let done = 0;
    const [shown, other] = [documentOf(lines), documentOf(lines)];
    const { bar, type, press } = findBar({ onDone: () => (done += 1) });
    bar.over(shown.searched);
    bar.open();
    await type('cat');

    if (close === 'Escape') around.escape();
    else if (close === 'its cross') await press('Close');
    else around.press(bar.button);
    bar.over(other.searched);
    await answered();

    assert.deepEqual([bar.element.hidden, shown.lit(), other.lit()], [true, 0, 0], close);
    // pressed, the button has the cursor by then
    if (close !== 'its button') assert.equal(done, 1, close);
  }
});

test('Closed while a long document is being looked through, it leaves the document where it is read', async () => {
  const shown = documentOf(lines);
  /** @type {((count: number) => void)[]} */
  const slow = [];
  const { bar, type, says } = findBar();
  bar.over({ ...shown.searched, search: () => new Promise((answer) => slow.push(answer)) });
  shown.scrollTo(5);
  bar.open();
  await type('cat');

  around.escape();
  shown.scrollTo(9);
  slow.forEach((answer) => answer(4));
  await answered();

  assert.deepEqual([shown.top(), says()], [9, '']);
});

test('Opened again, it has the words of before, looked for from where the document is read now', async () => {
  const shown = documentOf(lines);
  const { bar, field, type } = findBar();
  bar.over(shown.searched);
  bar.open();
  await type('cat');
  around.escape();

  shown.scrollTo(10);
  bar.open();
  await answered();

  assert.deepEqual([field.value, shown.current()], ['cat', 11]);
  assert.deepEqual([field.selectionStart, field.selectionEnd], [0, 3]);
});

test('Asked for while it is open it stays at the match it is at, its words there to be typed over', async () => {
  const shown = documentOf(lines);
  const { bar, field, type, key } = findBar();
  bar.over(shown.searched);
  bar.open();
  await type('cat');
  await key('Enter');
  await key('Enter');
  field.setSelectionRange(3, 3);

  bar.open();
  await answered();

  assert.deepEqual([shown.current(), field.selectionStart, field.selectionEnd], [11, 0, 3]);
});

test('What is selected in the document is looked for, unless it is more than a line', async () => {
  for (const [selected, looked] of /** @type {const} */ ([[' dog ', 'dog'], ['a dog\na cat', 'cat'], ['', 'cat']])) {
    const shown = documentOf(lines, { selected });
    const { bar, field, type } = findBar();
    bar.over(shown.searched);
    bar.open();
    await type('cat');
    around.escape();

    bar.open();

    assert.equal(field.value, looked, selected);
  }
});

test('Over what cannot be looked through there is no button, and no search open', async () => {
  const { bar } = findBar();
  const stands = () => ({ button: !bar.button.hidden, open: !bar.element.hidden });
  const seen = [stands()];
  bar.offer(true);
  bar.open();
  seen.push(stands());
  bar.offer(false);
  seen.push(stands());

  assert.deepEqual(seen, [{ button: false, open: false }, { button: true, open: true }, { button: false, open: false }]);
});

// A letter is in a log of some megabytes hundreds of thousands of times, and to light them all takes a browser a second
test('A long document is looked through once the typing pauses, or at Enter, which then comes to the first match and not to the next', async () => {
  const shown = documentOf(lines);
  /** @type {string[]} */
  const looked = [];
  const { bar, type, key, says } = findBar();
  bar.over({ ...shown.searched, isLong: true, search: (query) => (looked.push(query), shown.searched.search(query)) });
  bar.open();
  looked.length = 0;

  for (const query of ['d', 'do', 'dog']) await type(query);
  const typing = [...looked];
  await new Promise((done) => setTimeout(done, 400));
  const paused = [...looked];
  await type('cat');
  await key('Enter');

  assert.deepEqual([typing, paused, looked], [[], ['dog'], ['dog', 'cat']]);
  assert.equal(says(), '1 of 4');
});

test('A document that cannot be looked through, as a PDF whose words do not come, is told of, and may be tried again', async (t) => {
  const warned = t.mock.method(console, 'warn', () => undefined);
  const shown = documentOf(lines);
  const { bar, type, says } = findBar();
  let isBroken = true;
  bar.over({ ...shown.searched, search: async (query) => {
    if (isBroken) throw new Error('no words of page 3');
    return shown.searched.search(query);
  } });
  bar.open();
  await type('cat');
  const broken = says();
  isBroken = false;
  await type('dog');

  assert.deepEqual([broken, says(), warned.mock.callCount() > 0], ['Could not look', '1 of 15', true]);
});

test('Asked for from its own field it keeps the words there, though others are still selected in the document', async () => {
  const shown = documentOf(lines, { selected: 'dog' });
  const { bar, field, type } = findBar();
  bar.over(shown.searched);
  bar.open();
  await type('cat');

  bar.open();

  assert.equal(field.value, 'cat');
});
