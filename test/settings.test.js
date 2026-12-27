import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { document } = window;
// DOMPurify and the icons look for the DOM as their modules load: it is set up first
Object.assign(globalThis, { window, document, localStorage: window.localStorage, NodeFilter: window.NodeFilter, Text: window.Text, Event: window.Event, HTMLElement: window.HTMLElement, HTMLButtonElement: window.HTMLButtonElement });
const { createSettings } = await import('../public/view/settings.js');
const { activityModeEvent } = await import('../public/view/session-view.js');
const root = document.documentElement;
/** The width of the tables as the styles give it, by the root of the page (style.css). */
const styled = () => ({ getPropertyValue: () => (root.dataset.tables === 'wide' ? 'max-content' : '100%') });
Object.assign(globalThis, { getComputedStyle: styled });

/** The settings of a page just opened, in a browser that keeps nothing of them yet; what resizes the feed is counted. */
function settingsOf() {
  window.localStorage.clear();
  for (const name of root.getAttributeNames()) root.removeAttribute(name);
  let resized = 0;
  const settings = createSettings((change) => {
    resized += 1;
    change();
  });
  settings.applyAll();
  document.body.replaceChildren(...settings.controls(), ...settings.rareControls());
  return { settings, resized: () => resized };
}
/** @param {string} title */
const button = (title) => {
  const found = [...document.querySelectorAll('button')].find((one) => one.title === title);
  assert.ok(found !== undefined, `no button "${title}"`);
  return found;
};

for (const { key, usual, chosen } of /** @type {const} */ ([
  { key: 'service', usual: 'hidden', chosen: 'shown' },
  { key: 'outline', usual: 'shown', chosen: 'hidden' },
  { key: 'tables', usual: 'fit', chosen: 'wide' },
  { key: 'width', usual: 'column', chosen: 'full' },
  { key: 'lamps', usual: 'lamps', chosen: 'robots' },
  { key: 'meters', usual: 'full', chosen: 'compact' },
  { key: 'activity', usual: 'compact', chosen: 'detailed' },
  { key: 'edits', usual: 'folded', chosen: 'shown' },
  { key: 'theme', usual: undefined, chosen: 'dark' },
])) {
  test(`The root of the page has the ${key} chosen, for the styles to go by`, () => {
    const { settings } = settingsOf();
    const before = root.dataset[key];

    settings.set(key, chosen);

    assert.deepEqual([before, root.dataset[key]], [usual, chosen]);
  });
}

test('The theme of the system is no theme of the page: its root names none', () => {
  const { settings } = settingsOf();
  settings.set('theme', 'dark');

  settings.set('theme', 'auto');

  assert.equal(root.hasAttribute('data-theme'), false);
});

test('The sizes of the text are chosen a step at a time, that of the session and that of the notes apart', () => {
  settingsOf();
  const sizes = () => ['--text-size', '--note-text-size'].map((name) => root.style.getPropertyValue(name));
  const usual = sizes();

  document.querySelector('[aria-label="Text size"] [title="Larger text"]')?.dispatchEvent(new window.Event('click'));
  document.querySelector('[aria-label="Note text size"] [title="Smaller text"]')?.dispatchEvent(new window.Event('click'));

  assert.deepEqual([usual, sizes()], [['1', '1'], ['1.1', '0.9']]);
});

test('A size of the text stands between its buttons, and past the largest there is no larger', () => {
  const { settings } = settingsOf();
  settings.set('noteSize', '135');
  document.body.replaceChildren(...settings.rareControls());
  const control = document.querySelector('[aria-label="Note text size"]');
  const now = () => [control?.querySelector('.text-size-value')?.textContent, control?.querySelector('[title="Larger text"]')?.hasAttribute('disabled')];
  const before = now();

  control?.querySelector('[title="Larger text"]')?.dispatchEvent(new window.Event('click'));

  assert.deepEqual([before, now()], [['135%', false], ['150%', true]]);
});

test('Who asks to hear of a setting is told as another is chosen for it, until they hear no more', () => {
  const { settings } = settingsOf();
  let heard = 0;
  const stop = settings.onChange('notes', () => void (heard += 1));

  settings.set('theme', 'dark');
  const ofOthers = heard;
  settings.set('notes', 'blocks');
  const ofItsOwn = heard;
  stop();
  settings.set('notes', 'live');

  assert.deepEqual([ofOthers, ofItsOwn, heard], [0, 1, 1]);
});

test('The feeds are told as more or less is to show of what an agent did, or of its edits alone', () => {
  const { settings } = settingsOf();
  let told = 0;
  document.addEventListener(activityModeEvent, () => void (told += 1));

  settings.set('width', 'full');
  settings.set('activity', 'detailed');
  settings.set('edits', 'shown');

  assert.equal(told, 2);
});

test('A press chooses the next option, its reader kept in place, and every button of the setting says what the next press does', () => {
  const { settings, resized } = settingsOf();
  document.body.append(...settings.controls());
  const says = () => [...document.querySelectorAll('[data-setting="activity"]')].map((one) => one.getAttribute('aria-label'));

  button('Show in detail').click();

  assert.deepEqual([says(), settings.get('activity'), resized()], [['Show briefly', 'Show briefly'], 'detailed', 1]);
});

test('A table in the page says what a press on it does by the width chosen for tables', () => {
  const { settings } = settingsOf();
  document.body.innerHTML = '<div class="table-frame"><button class="table-width"></button></div>';
  const says = () => document.querySelector('.table-width')?.getAttribute('title');
  settings.set('tables', 'fit');
  const fitted = says();

  settings.set('tables', 'wide');

  assert.deepEqual([fitted, says()], ['Widen this table, scrolling sideways', 'Fit this table to the width']);
});

test('What was chosen in another window of the browser shows here with the next choice', () => {
  const { settings } = settingsOf();
  window.localStorage.setItem('viewer.width', 'full');

  settings.set('theme', 'dark');

  assert.equal(root.dataset.width, 'full');
});

test('An option the page does not know, kept by the browser from another build, is the usual one', () => {
  const { settings } = settingsOf();
  window.localStorage.setItem('viewer.theme', 'sepia');

  assert.equal(settings.get('theme'), 'auto');
});

test('In a browser that keeps nothing for the page a setting chosen holds as long as the page', (t) => {
  const { settings } = settingsOf();
  const refuse = () => {
    throw new window.DOMException('Access is denied for this document.', 'SecurityError');
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: refuse });
  t.after(() => Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: window.localStorage }));

  button('Light theme').click();
  button('Dark theme').click();

  assert.deepEqual([root.dataset.theme, settings.get('theme'), button('System theme').title], ['dark', 'dark', 'System theme']);
});

test('A setting the browser had no room for once is the one chosen last as soon as it has room again', (t) => {
  const { settings } = settingsOf();
  const { setItem } = window.Storage.prototype;
  t.after(() => void Object.assign(window.Storage.prototype, { setItem }));
  window.Storage.prototype.setItem = () => {
    throw new window.DOMException('The quota has been exceeded.', 'QuotaExceededError');
  };
  settings.set('theme', 'light');
  const withoutRoom = settings.get('theme');

  Object.assign(window.Storage.prototype, { setItem });
  settings.set('theme', 'dark');

  assert.deepEqual([withoutRoom, settings.get('theme')], ['light', 'dark']);
});
