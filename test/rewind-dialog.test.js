import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { giveDialogs } from '../test-support/browser-dialogs.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement });
giveDialogs(window);
const { createRewindDialog } = await import('../public/view/rewind-dialog.js');
const { pageAround } = await import('../test-support/around-view.js');

const prompt = { kind: /** @type {const} */ ('prompt'), id: 'codex-1', label: 'Redraw the old map', at: 'codex-1' };

/** The dialogs of a page, one at a time, and what is told of the sessions rewound. */
function rewinding() {
  window.document.body.replaceChildren();
  /** @type {unknown[]} */
  const done = [];
  const { overlays } = pageAround(window);
  const { open } = createRewindDialog({ onDone: (session, { says, prompt: back }) => done.push([session, says, back]) }, overlays);
  const find = (/** @type {string} */ selector) => {
    const [found, ...others] = window.document.querySelectorAll(`.rewind-dialog[open] ${selector}`);
    assert.ok(found instanceof window.HTMLElement && others.length === 0, `${others.length + 1} of ${selector}`);
    return found;
  };
  return {
    open,
    done,
    isOpen: () => window.document.querySelector('.rewind-dialog[open]') !== null,
    /** What is offered to rewind. */
    offered: () => [...window.document.querySelectorAll('.rewind-dialog[open] .rewind-choice')].map((button) => button.getAttribute('data-action')),
    /** @param {'note' | 'status' | 'quote'} part */
    says: (part) => find(`.rewind-${part}`).textContent,
    tone: () => find('.rewind-status').dataset.tone,
    chooseConversation: () => find('[data-action="conversation"]').click(),
    neverMind: () => find('.rewind-cancel').click(),
    /** Escape, as the browser takes it. */
    leave: () => [...window.document.querySelectorAll('dialog')].find((one) => one.open)?.close(),
  };
}

// Codex rewinds the conversation alone — its files stay as they are; agy its conversation and the files changed since together: for the
// session of either the dialog offers that alone, and says so; for Claude Code's, all its choices
test('Each agent is offered the ways it has to rewind a session', () => {
  const dialog = rewinding();
  const offers = (/** @type {import('../public/model/composer.js').Agent} */ agent) => {
    dialog.open('s1', prompt, agent);
    const seen = [dialog.offered(), dialog.says('note')];
    dialog.leave();
    return seen;
  };

  assert.deepEqual(
    { codex: offers('codex'), agy: offers('agy'), claude: offers('claude') },
    {
      codex: [['conversation'], 'Codex rewinds the conversation alone: files stay as they are.'],
      agy: [['both'], 'agy rewinds the conversation and undoes the file edits made since, together.'],
      claude: [['both', 'conversation', 'code', 'summarize-from', 'summarize-up-to'], 'Edits made by shell commands are not restored.'],
    },
  );
});

test('The dialog tells that the terminal is at it, and why there was no rewind, in the name of the agent whose session it is', async () => {
  const viewer = createViewerByHand();
  const dialog = rewinding();
  const told = () => [dialog.says('status'), dialog.tone()];
  dialog.open('s1', prompt, 'codex');

  dialog.chooseConversation();
  const meanwhile = told();
  await viewer.next('POST /api/rewind').answer({ ok: false, error: 'busy' });

  assert.deepEqual([meanwhile, told()], [['Rewinding in the terminal…', 'ok'], ['Codex is working — press Stop or wait, then rewind.', 'error']]);
});

test('Never mind closes the dialog, nothing rewound', () => {
  const viewer = createViewerByHand();
  const dialog = rewinding();
  dialog.open('s1', prompt, 'claude');

  dialog.neverMind();

  assert.deepEqual([dialog.isOpen(), viewer.waiting()], [false, []]);
});

test('The rewind chosen is told to the viewer with its session and message; the dialog stays, saying so, when it does not answer', async () => {
  const viewer = createViewerByHand();
  const dialog = rewinding();
  dialog.open('s1', prompt, 'claude');

  dialog.chooseConversation();
  // pressed twice, it rewinds once
  dialog.chooseConversation();
  const { body, fail } = viewer.next('POST /api/rewind');
  await fail();
  const unanswered = [dialog.says('status'), [...dialog.done], viewer.waiting()];
  dialog.chooseConversation();
  await viewer.next('POST /api/rewind').answer({ ok: true, prompt: 'Redraw the old map' });

  assert.deepEqual(body, { session: 's1', prompt: 'codex-1', action: 'conversation' });
  assert.deepEqual(unanswered, ['The viewer did not answer: the session may be rewound all the same. Look at its terminal before you try again.', [], []]);
  assert.deepEqual([dialog.isOpen(), dialog.done], [false, [['s1', 'Rewound. The message is back in the box — edit it and send.', 'Redraw the old map']]]);
});

// Left by Escape while the terminal is at it: by the time that is done, another message is asked about
for (const { how, reply, done } of [
  { how: 'done', reply: { ok: true, prompt: 'Redraw the old map' }, done: [['s1', 'Rewound. The message is back in the box — edit it and send.', 'Redraw the old map']] },
  { how: 'refused', reply: { ok: false, error: 'busy' }, done: [] },
]) {
  test(`A rewind ${how} late leaves the dialog opened since as it is`, async () => {
    const viewer = createViewerByHand();
    const dialog = rewinding();
    dialog.open('s1', prompt, 'claude');
    dialog.chooseConversation();
    dialog.leave();
    dialog.open('s2', { ...prompt, label: 'Colour the new one' }, 'claude');

    await viewer.next('POST /api/rewind').answer(reply);

    assert.deepEqual([dialog.says('quote'), dialog.says('status'), dialog.done], ['Colour the new one', '', done]);
  });
}
