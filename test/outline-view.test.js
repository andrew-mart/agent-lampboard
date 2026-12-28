import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
/** What is to be done with the next frame. jsdom draws none. @type {Map<number, () => void>} */
const frames = new Map();
Object.assign(globalThis, {
  window,
  document: window.document,
  localStorage: window.localStorage,
  requestAnimationFrame: (/** @type {() => void} */ then) => (frames.set(frames.size + 1, then), frames.size),
  cancelAnimationFrame: (/** @type {number} */ id) => void frames.delete(id),
});
const nextFrame = () => {
  const due = [...frames.values()];
  frames.clear();
  for (const draw of due) draw();
};
// jsdom lays nothing out: the prompt marked is scrolled into view in the list
window.HTMLElement.prototype.scrollIntoView = () => undefined;
const { createOutlines } = await import('../public/view/outline-view.js');

/** @param {string} id @param {string} [label] @returns {import('../public/model/bookmarks.js').Bookmark} */
const prompt = (id, label = `Prompt ${id}`) => ({ id, kind: 'prompt', label, at: '2026-11-27T09:00:00.000Z' });

/**
 * The outline beside a feed of prompts, each a screen under the one before it.
 * @param {object} [session]
 * @param {readonly string[]} [session.prompts] of the part loaded
 * @param {readonly (readonly string[])[]} [session.before] the parts before that, the one next to it last
 * @param {readonly import('../public/model/bookmarks.js').Bookmark[]} [session.flagged]
 */
function outlineBeside({ prompts = [], before = [], flagged = [] } = {}) {
  /** What happened, in order. @type {string[]} */
  const told = [];
  const scroller = window.document.createElement('div');
  let loaded = [...prompts];
  const parts = [...before];
  let scrolled = 0;
  let flags = [...flagged];
  /** @type {Set<() => void>} */
  const listeners = new Set();
  const flagsAre = (/** @type {readonly import('../public/model/bookmarks.js').Bookmark[]} */ next) => {
    flags = [...next];
    for (const listener of listeners) listener();
  };
  const view = {
    promptElements: () => loaded.map((id, index) => {
      const element = window.document.createElement('div');
      element.dataset.anchor = id;
      element.getBoundingClientRect = () => new window.DOMRect(0, index * 1000 - scrolled);
      return element;
    }),
    scrollToAnchor: (/** @type {string} */ id) => {
      if (!loaded.includes(id)) return false;
      told.push(`at ${id}`);
      return true;
    },
    hasEarlier: () => parts.length > 0,
    loadEarlier: async () => {
      told.push('more loaded');
      loaded = [...(parts.pop() ?? []), ...loaded];
    },
  };
  const bookmarks = {
    list: () => flags,
    toggle: (/** @type {{ id: string }} */ { id }) => flagsAre(flags.filter((flag) => flag.id !== id)),
    onChange: (/** @type {() => void} */ listener) => (listeners.add(listener), () => void listeners.delete(listener)),
  };
  const layout = window.document.createElement('div');
  const outline = createOutlines({ layout, onJump: () => void told.push('going') }).beside({ scroller, view, bookmarks }, []);
  const element = window.document.createElement('div');
  element.append(...outline.elements);
  /** @param {string} selector */
  const texts = (selector) => [...element.querySelectorAll(selector)].map((one) => one.textContent);
  return {
    outline,
    told,
    flagsAre,
    texts,
    /** How wide the page has it. */
    width: () => layout.style.getPropertyValue('--outline-width'),
    handle: element.querySelector('[role="separator"]'),
    /** The label of what is marked as being read. */
    marked: () => texts('.prompt.current .outline-label'),
    /** @param {string} label */
    row: (label) => [...element.querySelectorAll('.outline-item')].find((row) => row.querySelector('.outline-label')?.textContent === label),
    /** @param {number} to px */
    scroll: (to) => {
      scrolled = to;
      scroller.dispatchEvent(new window.Event('scroll'));
      nextFrame();
    },
  };
}

/** Lets what was started on its own come to its end. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('The prompts of the part of a session not loaded are listed over those loaded, all numbered from the first of the session', () => {
  const { outline, texts, marked, scroll } = outlineBeside({ prompts: ['p3', 'p4'] });
  outline.onPrompt(prompt('p3', 'Third question'));
  outline.onPrompt(prompt('p4', 'Fourth question'));

  outline.onEarlierPrompts([prompt('p1', 'First question'), prompt('p2', '')]);
  scroll(0);

  assert.deepEqual([texts('.prompt .outline-number'), texts('.prompt .outline-label')], [['1', '2', '3', '4'], ['First question', 'Image only', 'Third question', 'Fourth question']]);
  assert.deepEqual([texts('.outline-count'), marked()], [['', '4'], ['Third question']]);
});

test('A prompt pressed that is not loaded has the parts before loaded, one after another, until it is in', async () => {
  const { outline, told, row } = outlineBeside({ prompts: ['p4'], before: [['p1'], ['p2'], ['p3']] });
  outline.onEarlierPrompts(['p1', 'p2', 'p3'].map((id) => prompt(id)));

  row('Prompt p2')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await settled();

  assert.deepEqual(told, ['going', 'more loaded', 'more loaded', 'at p2']);
});

test('A message flagged that is not in the session any more is gone to nowhere', async () => {
  const { told, row } = outlineBeside({ prompts: ['p2'], before: [['p1']], flagged: [prompt('rewound')] });

  row('Prompt rewound')?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await settled();

  assert.deepEqual(told, ['going', 'more loaded']);
});

test('The messages flagged are listed from the start, and as they change until the outline is let go of', () => {
  const { outline, texts, flagsAre } = outlineBeside({ flagged: [prompt('p1')] });
  /** How many there are, and which. */
  const listed = () => [texts('.outline-count')[0], ...texts('.bookmark .outline-label')];
  const seen = [listed()];

  flagsAre([prompt('p1'), prompt('p2')]);
  seen.push(listed());
  outline.dispose();
  flagsAre([]);
  seen.push(listed());

  assert.deepEqual(seen, [['1', 'Prompt p1'], ['2', 'Prompt p1', 'Prompt p2'], ['2', 'Prompt p1', 'Prompt p2']]);
});

test('A flag taken off by its cross leaves the feed where it is', () => {
  const { told, texts, row } = outlineBeside({ prompts: ['p1'], flagged: [prompt('p1')] });

  row('Prompt p1')?.querySelector('button')?.click();

  assert.deepEqual([texts('.bookmark'), texts('.outline-count')[0], told], [[], '', []]);
});

test('The prompt being read is not looked for while the feed loads, but as soon as it has, and with each prompt from then on', () => {
  const { outline } = outlineBeside({ prompts: ['p1', 'p2'] });
  /** Whether it is looked for with the next frame. */
  const looks = () => {
    const asked = frames.size > 0;
    nextFrame();
    return asked;
  };
  const seen = [];

  outline.onStatus('connecting');
  outline.onPrompt(prompt('p1'));
  seen.push(looks());
  outline.onStatus('idle');
  seen.push(looks());
  outline.onStatus('working');
  seen.push(looks());
  outline.onPrompt(prompt('p2'));
  seen.push(looks());

  assert.deepEqual(seen, [false, true, false, true]);
});

test('The prompt whose beginning is near the top of the feed is the one being read', () => {
  const { outline, marked, scroll } = outlineBeside({ prompts: ['p1', 'p2'] });
  for (const id of ['p1', 'p2']) outline.onPrompt(prompt(id));

  const read = [900, 950].map((to) => (scroll(to), marked()));

  assert.deepEqual(read, [['Prompt p1'], ['Prompt p2']]);
});

test('The prompt being read is marked anew once the session has started over', () => {
  const { outline, marked, scroll } = outlineBeside({ prompts: ['p1'] });
  outline.onPrompt(prompt('p1'));
  scroll(0);

  outline.onReset();
  outline.onPrompt(prompt('p1'));
  scroll(10);

  assert.deepEqual(marked(), ['Prompt p1']);
});

test('An outline let go of looks for nothing in the feed, which goes on', () => {
  const [looking, still] = [outlineBeside({ prompts: ['p1'] }), outlineBeside({ prompts: ['p1'] })];
  for (const { outline } of [looking, still]) outline.onPrompt(prompt('p1'));
  // about to look for the prompt being read, with the next frame
  looking.outline.onStatus('idle');

  for (const { outline } of [looking, still]) outline.dispose();
  nextFrame();
  still.scroll(0);

  assert.deepEqual([looking.marked(), still.marked()], [[], []]);
});

test('The outline is as wide as its user made it by the handle beside it, the page opened anew too', () => {
  const { handle, width } = outlineBeside();

  handle?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft' }));

  assert.deepEqual([width(), outlineBeside().width()], ['180px', '180px']);
});
