import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, Event: window.Event, CustomEvent: window.CustomEvent });
const { createNotices } = await import('../public/view/notices.js');
const { unsavedEvent } = await import('../public/view/viewer-store.js');

/**
 * What came of it, the page to be loaded anew: the questions of the page, how often the browser asked, and how often it was.
 * @type {{ pageAsked: string[], asked: number, loadedAnew: number }}
 */
const browser = { pageAsked: [], asked: 0, loadedAnew: 0 };
/** What the user answers to the page. */
const user = { goesOn: false };
Object.assign(window, {
  confirm: (/** @type {string} */ question) => {
    browser.pageAsked.push(question);
    return user.goesOn;
  },
});
/** Whether a browser on a computer asks its user first, the page being closed now, or loaded anew. */
const isAskedBeforeClosing = () => !window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }));
Object.assign(globalThis, {
  location: {
    reload() {
      if (isAskedBeforeClosing()) browser.asked += 1;
      browser.loadedAnew += 1;
    },
  },
});
beforeEach(() => {
  window.document.body.replaceChildren();
  Object.assign(browser, { pageAsked: [], asked: 0, loadedAnew: 0 });
});

/** @param {import('../public/view/viewer-store.js').Unsaved} told */
const tell = (told) => void window.dispatchEvent(new window.CustomEvent(unsavedEvent, { detail: told }));

/** The notices over a page, its viewer in reach and updated since; and its button to load it anew. */
function shownNotices() {
  createNotices({ watch: () => () => undefined });
  const reload = window.document.querySelector('.update-reload');
  assert.ok(reload instanceof window.HTMLButtonElement);
  const close = window.document.querySelector('.unsaved-notice button');
  assert.ok(close instanceof window.HTMLButtonElement);
  return { reload, pressClose: () => close.click(), says: () => [...window.document.querySelectorAll('.unsaved-notice:not([hidden])')].map(({ textContent }) => textContent) };
}

test('With all of it saved, the page is loaded anew at once by its button', () => {
  const { reload } = shownNotices();

  reload.click();

  assert.deepEqual(browser, { pageAsked: [], asked: 0, loadedAnew: 1 });
});

// An iPhone's browser asks nothing as a page goes
for (const { answer, goesOn } of [{ answer: 'no', goesOn: false }, { answer: 'yes', goesOn: true }]) {
  test(`With something not saved, the page asks before it is loaded anew by its button; at ${answer} it ${goesOn ? 'is, and the browser does not ask again' : 'stays, and says what is not saved'}`, (t) => {
    const { reload, pressClose, says } = shownNotices();
    const holds = (/** @type {Event} */ event) => {
      event.preventDefault();
      tell({ of: 'files', state: 'left', what: 'limits.ts' });
    };
    window.addEventListener('beforeunload', holds);
    t.after(() => window.removeEventListener('beforeunload', holds));
    user.goesOn = goesOn;
    // refused, it is not on the page any more: there is nothing of it to lose
    tell({ of: 'notes', state: 'refused', why: 'Too long.' });

    reload.click();

    const question = 'Not saved yet: limits.ts.\n\nWhat is not saved is lost when the page is loaded anew. Reload it all the same?';
    assert.deepEqual(browser, { pageAsked: [question], asked: 0, loadedAnew: goesOn ? 1 : 0 });
    // its user may have stopped it then
    assert.equal(isAskedBeforeClosing(), true);
    pressClose();
    assert.deepEqual(says(), ['Not saved yet: limits.ts']);
  });
}

test('What the viewer cannot write is said before what it has not answered, and that before what is left unsaved in files', () => {
  const { says } = shownNotices();
  /** @type {string[][]} */
  const said = [];

  tell({ of: 'files', state: 'left', what: 'limits.ts' });
  tell({ of: 'notes', state: 'waits' });
  tell({ of: 'pins', state: 'fails' });
  for (const of of ['pins', 'notes', 'files']) {
    said.push(says());
    tell({ of, state: 'saved' });
  }

  assert.deepEqual([said, says()], [[['Not saved yet: the viewer cannot write it, its log says why'], ['Not saved yet: the viewer does not answer'], ['Not saved yet: limits.ts']], []]);
});
