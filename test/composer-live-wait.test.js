import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage, sessionStorage: window.sessionStorage, HTMLElement: window.HTMLElement, File: window.File, matchMedia: () => ({ matches: false }) });
const { openComposer } = await import('../test-support/composer.js');

const sessionId = '3f2c9a50-1111-4222-8333-944455556666';

/** The page's promises settled — setImmediate, not the timers a test may have taken over. */
const flush = async () => {
  for (let turn = 0; turn < 5; turn++) await new Promise((done) => setImmediate(done));
};

/**
 * The box of a session whose state the viewer does not tell: its answer to /api/live never comes — a link lost under a
 * phone's app put away and brought back — unless the page gives the request up; the others answer.
 * @param {Parameters<typeof openComposer>[1]} [how]
 */
async function boxNotTold(how) {
  Object.assign(globalThis, {
    fetch: (/** @type {string} */ path, /** @type {RequestInit | undefined} */ init) => {
      if (path.startsWith('/api/live')) {
        return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new window.DOMException('The request was given up', 'AbortError'))));
      }
      return Promise.resolve(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    },
  });
  localStorage.clear();
  const composer = openComposer(sessionId, how);
  window.document.body.replaceChildren(composer.element);
  await flush();
  const box = composer.element.querySelector('.composer-input');
  const send = composer.element.querySelector('.composer-send');
  assert.ok(box instanceof window.HTMLTextAreaElement && send instanceof window.HTMLButtonElement);
  /** @param {string} text */
  const type = (text) => {
    box.value = text;
    box.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  const state = () => ({ typing: !box.disabled, sending: !send.disabled, placeholder: box.placeholder });
  return { composer, type, state };
}

// Before the viewer tells the session's state the box takes typing — what is typed is the reader's own — sending alone
// waits for that word: the session may be asking something, or closed
test('composer_Should_TakeTyping_BeforeViewerTellsSessionsState_SendingWaitingForIt', async () => {
  const { composer, type, state } = await boxNotTold();

  type('Run the tests');
  const told = state();
  composer.dispose();
  composer.element.remove();

  assert.deepEqual(told, { typing: true, sending: false, placeholder: 'Message Claude…' });
});

test('Before the viewer tells the state of a session its box offers nothing that is done with an agent at work, and says nothing of the agent', async () => {
  /** @type {boolean[]} */
  const said = [];
  const { composer } = await boxNotTold({ agent: 'agy', onAtPrompt: (isAt) => said.push(isAt) });

  const offered = ['.composer-stop', '.composer-send-now', '.composer-resume', '.dialog-card'].filter((part) => composer.element.querySelector(part)?.closest('[hidden]') === null);
  composer.dispose();
  composer.element.remove();

  assert.deepEqual({ offered, said }, { offered: [], said: [] });
});

// The viewer telling nothing for ten seconds is out of reach for the box: it takes a prompt all the same, to wait in the
// browser and go once the viewer answers — the request given up, not waited for while the box stays shut
test('composer_Should_TakePromptsToSendLater_When_ViewerDoesNotTellStateInTenSeconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { composer, type, state } = await boxNotTold();
  type('Run the tests');

  t.mock.timers.tick(9_000);
  await flush();
  const before = state();
  t.mock.timers.tick(1_000);
  await flush();
  const after = state();
  composer.dispose();
  composer.element.remove();

  assert.deepEqual(
    { before, after },
    {
      before: { typing: true, sending: false, placeholder: 'Message Claude…' },
      after: { typing: true, sending: true, placeholder: 'The viewer is out of reach — what you send waits here and goes once it is back' },
    },
  );
});
