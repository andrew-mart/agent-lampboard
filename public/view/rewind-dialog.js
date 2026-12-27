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
/**
 * The one choice there is, by whose session it is; none: there are all of them.
 * @type {Readonly<Record<import('../model/composer.js').Agent, typeof actions[number][0] | undefined>>}
 */
const onlyChoice = { claude: undefined, codex: 'conversation', agy: 'both' };

const unheard = 'The viewer did not answer: the session may be rewound all the same. Look at its terminal before you try again.';

/**
 * @param {{ onDone: (session: string, rewound: { says: string, prompt: string | undefined }) => void }} hooks — a session was
 *   rewound: the page may show another one by then; says: what its reader is told of it; prompt: the message, back for editing
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createRewindDialog({ onDone }, overlays) {
  return {
    /**
     * @param {string} sessionId
     * @param {Anchor} prompt
     * @param {import('../model/composer.js').Agent} agent — whose session: Codex rewinds its conversation alone; agy its
     *   conversation with the files changed since
     */
    open(sessionId, prompt, agent) {
      const status = h('div', { className: 'rewind-status', attrs: { role: 'status' } });
      // The dialog opens with the harmless choice focused: a stray Enter must not restore anything.
      const cancel = h('button', { className: 'rewind-cancel', text: 'Never mind', attrs: { type: 'button', autofocus: '' } });
      const only = onlyChoice[agent];
      const offered = actions.filter(([action]) => only === undefined || action === only);
      const choices = offered.map((choice) => choiceButton(choice, (action) => void rewind(action)));
      const dialog = h('dialog', { className: 'rewind-dialog', attrs: { 'aria-label': 'Rewind' } }, [
        h('h2', { text: 'Rewind to before this message' }),
        h('blockquote', { className: 'rewind-quote', text: prompt.label }),
        h('div', { className: 'rewind-choices' }, choices),
        status,
        h('div', { className: 'rewind-foot' }, [h('span', { className: 'rewind-note', text: notes[agent] }), cancel]),
      ]);
      /** @param {'ok' | 'error'} tone @param {string} words */
      const tell = (tone, words) => {
        status.textContent = words;
        status.dataset.tone = tone;
      };
      /** @param {boolean} isBusy */
      const showBusy = (isBusy) => {
        for (const button of [...choices, cancel]) button.disabled = isBusy;
      };
      /** @param {string} action */
      const rewind = async (action) => {
        showBusy(true);
        tell('ok', 'Rewinding in the terminal…');
        const reply = await post(sessionId, prompt.id, action);
        showBusy(false);
        if (reply?.ok !== true) return tell('error', reply === undefined ? unheard : rewindMessage(reply, agent));
        within.close();
        onDone(sessionId, { says: rewindMessage(reply, agent), prompt: reply.prompt });
      };
      const within = overlays.open(dialog, { of: sessionId, closesOn: 'escape' });
      cancel.addEventListener('click', within.close);
    },
  };
}

/**
 * What can be rewound, and under it what that does.
 * @param {typeof actions[number]} choice
 * @param {(action: string) => void} onChoose
 */
function choiceButton([action, label, detail], onChoose) {
  const button = h('button', { className: 'rewind-choice', attrs: { type: 'button', 'data-action': action } }, [h('span', { className: 'rewind-label', text: label }), h('span', { className: 'rewind-detail', text: detail })]);
  button.addEventListener('click', () => onChoose(action));
  return button;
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
