import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement });
// jsdom draws no modal dialogs: opened is enough here
window.HTMLDialogElement.prototype.showModal ??= function showModal() {
  this.open = true;
};
window.HTMLDialogElement.prototype.close ??= function close() {
  this.open = false;
};
const { createRewindDialog } = await import('../public/view/rewind-dialog.js');

const prompt = { kind: /** @type {const} */ ('prompt'), id: 'codex-1', label: 'Redraw the old map', at: 'codex-1' };

// Codex rewinds the conversation alone — its files stay as they are: for its session the dialog offers that alone; for
// Claude Code's, all its choices
test('rewindDialog_Should_OfferCodexItsConversationAlone', () => {
  const dialog = createRewindDialog({ onDone: () => undefined });
  const offered = () => [...window.document.querySelectorAll('.rewind-choice')].filter((button) => button instanceof window.HTMLElement && !button.hidden).map((button) => button.getAttribute('data-action'));

  dialog.open('s1', prompt, 'codex');
  const codex = { offered: offered(), note: window.document.querySelector('.rewind-note')?.textContent };
  dialog.open('s2', prompt, 'claude');

  assert.deepEqual(
    { codex, claude: offered() },
    { codex: { offered: ['conversation'], note: 'Codex rewinds the conversation alone: files stay as they are.' }, claude: ['both', 'conversation', 'code', 'summarize-from', 'summarize-up-to'] },
  );
});

// agy rewinds its conversation and the files changed since together, with one choice: the dialog offers that alone, and
// says so
test('rewindDialog_Should_OfferAgyItsConversationWithItsFiles', () => {
  const dialog = createRewindDialog({ onDone: () => undefined });
  // the latest dialog made: an earlier test's stays in the document
  const own = [...window.document.querySelectorAll('.rewind-dialog')].at(-1);
  const offered = () => [...(own?.querySelectorAll('.rewind-choice') ?? [])].filter((button) => button instanceof window.HTMLElement && !button.hidden).map((button) => button.getAttribute('data-action'));

  dialog.open('s3', prompt, 'agy');

  assert.deepEqual(
    { offered: offered(), note: own?.querySelector('.rewind-note')?.textContent },
    { offered: ['both'], note: 'agy rewinds the conversation and undoes the file edits made since, together.' },
  );
});

test('Why there was no rewind is told in the dialog, in the name of the agent whose session it is', async () => {
  const viewer = createViewerByHand();
  const dialog = createRewindDialog({ onDone: () => undefined });
  const own = [...window.document.querySelectorAll('.rewind-dialog')].at(-1);
  dialog.open('s1', prompt, 'codex');
  const choice = own?.querySelector('[data-action="conversation"]');
  assert.ok(choice instanceof window.HTMLButtonElement);

  choice.click();
  await viewer.next('POST /api/rewind').answer({ ok: false, error: 'busy' });

  assert.deepEqual([own?.hasAttribute('open'), own?.querySelector('.rewind-status')?.textContent], [true, 'Codex is working — press Stop or wait, then rewind.']);
});

test('The rewind chosen is told to the viewer with its session and message; the dialog stays, saying so, when it does not answer', async () => {
  const viewer = createViewerByHand();
  /** @type {unknown[]} */
  const done = [];
  const dialog = createRewindDialog({ onDone: (session, { says, prompt: back }) => done.push([session, says, back]) });
  const own = [...window.document.querySelectorAll('.rewind-dialog')].at(-1);
  dialog.open('s1', prompt, 'claude');
  const choose = () => {
    const button = own?.querySelector('[data-action="conversation"]');
    assert.ok(button instanceof window.HTMLButtonElement);
    button.click();
    return viewer.next('POST /api/rewind');
  };

  const { body, fail } = choose();
  await fail();
  const unanswered = [own?.querySelector('.rewind-status')?.textContent, own?.hasAttribute('open'), [...done]];
  await choose().answer({ ok: true, prompt: 'Redraw the old map' });

  assert.deepEqual(body, { session: 's1', prompt: 'codex-1', action: 'conversation' });
  assert.deepEqual(unanswered, ['The viewer server did not answer.', true, []]);
  assert.deepEqual([own?.hasAttribute('open'), done], [false, [['s1', 'Rewound. The message is back in the box — edit it and send.', 'Redraw the old map']]]);
});
