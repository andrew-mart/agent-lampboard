// @ts-check
// The rewind dialog: the same choices as Esc Esc in the terminal, for one of the user's messages — Claude Code's all of
// them, Codex's its one: the conversation, its files staying as they are; agy's its one: the conversation and the files
// changed since, together.
import { parseRewindReply, rewindMessage } from '../model/rewind.js';
import { tellViewer } from './ask-viewer.js';
import { h } from './dom.js';

/**
 * @typedef {import('../model/bookmarks.js').Bookmark} Anchor
 * @typedef {import('../model/rewind.js').RewindReply} RewindReply
 */

/** The actions in the order the terminal lists them. */
const actions = /** @type {const} */ ([
  ['both', 'Restore code and conversation', 'Undo the file edits made since, and the conversation'],
  ['conversation', 'Restore conversation', 'Go back to before this message, keep the code as it is'],
  ['code', 'Restore code', 'Undo the file edits made since, keep the conversation'],
  ['summarize-from', 'Summarize from here', 'Compress this message and everything after it into a summary'],
  ['summarize-up-to', 'Summarize up to here', 'Compress everything before this message into a summary'],
]);

/** What the note under the choices says, by whose session it is. */
const notes = /** @type {const} */ ({ claude: 'Edits made by shell commands are not restored.', codex: 'Codex rewinds the conversation alone: files stay as they are.', agy: 'agy rewinds the conversation and undoes the file edits made since, together.' });
/** The one choice of each agent that has one, by whose session it is. */
const onlyChoice = /** @type {const} */ ({ codex: 'conversation', agy: 'both' });

/**
 * @param {{ onDone: (session: string, rewound: { says: string, prompt: string | undefined }) => void }} hooks — a session was
 *   rewound: the page may show another one by then; says: what its reader is told of it; prompt: the message, back for editing
 */
export function createRewindDialog({ onDone }) {
  const quote = h('blockquote', { className: 'rewind-quote' });
  const status = h('div', { className: 'rewind-status', attrs: { role: 'status' } });
  // The dialog opens with the harmless choice focused: a stray Enter must not restore anything.
  const cancel = h('button', { className: 'rewind-cancel', text: 'Never mind', attrs: { type: 'button', autofocus: '' } });
  const note = h('span', { className: 'rewind-note' });
  const choices = actions.map(([action, label, detail]) => {
    const button = h('button', { className: 'rewind-choice', attrs: { type: 'button' } }, [h('span', { className: 'rewind-label', text: label }), h('span', { className: 'rewind-detail', text: detail })]);
    button.dataset.action = action;
    return button;
  });
  const dialog = h('dialog', { className: 'rewind-dialog', attrs: { 'aria-label': 'Rewind' } }, [
    h('h2', { text: 'Rewind to before this message' }),
    quote,
    h('div', { className: 'rewind-choices' }, choices),
    status,
    h('div', { className: 'rewind-foot' }, [note, cancel]),
  ]);
  document.body.append(dialog);
  /** @type {{ sessionId: string, prompt: Anchor, agent: import('../model/composer.js').Agent } | undefined} */
  let target;
  let busy = false;

  const setBusy = (/** @type {boolean} */ next) => {
    busy = next;
    for (const button of [...choices, cancel]) button.disabled = next;
  };
  cancel.addEventListener('click', () => dialog.close());
  for (const button of choices) {
    button.addEventListener('click', () => {
      const action = button.dataset.action;
      if (target === undefined || action === undefined || busy) return;
      const { sessionId, prompt, agent } = target;
      setBusy(true);
      status.textContent = 'Rewinding in the terminal…';
      status.dataset.tone = 'ok';
      void post(sessionId, prompt.id, action).then((reply) => {
        setBusy(false);
        if (reply?.ok === true) {
          dialog.close();
          onDone(sessionId, { says: rewindMessage(reply, agent), prompt: reply.prompt });
          return;
        }
        status.textContent = reply === undefined ? 'The viewer server did not answer.' : rewindMessage(reply, agent);
        status.dataset.tone = 'error';
      });
    });
  }

  return {
    /**
     * @param {string} sessionId
     * @param {Anchor} prompt
     * @param {import('../model/composer.js').Agent} agent — whose session: Codex rewinds its conversation alone; agy its
     *   conversation with the files changed since
     */
    open(sessionId, prompt, agent) {
      target = { sessionId, prompt, agent };
      quote.textContent = prompt.label;
      note.textContent = notes[agent];
      for (const button of choices) button.hidden = agent !== 'claude' && button.dataset.action !== onlyChoice[agent];
      status.textContent = '';
      setBusy(false);
      dialog.showModal();
    },
  };
}

/**
 * @param {string} sessionId
 * @param {string} prompt — the message's id (its transcript uuid)
 * @param {string} action
 * @returns {Promise<RewindReply | undefined>}
 */
async function post(sessionId, prompt, action) {
  return parseRewindReply(await tellViewer('/api/rewind', { session: sessionId, prompt, action }));
}
