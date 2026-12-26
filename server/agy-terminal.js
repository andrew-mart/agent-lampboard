// @ts-check
// Antigravity CLI (agy) in a herdr pane, as the page drives it.
import { paneTerminal, settleOn, withoutStyles } from './agent-terminal.js';
import { driveAgyBtw, hasAgyBtwPanel, readAgyBtw, withAgyBtwClosed } from './agy-btw.js';
import { driveAgyRewind } from './agy-rewind.js';
import { agyDialog, agyInputBox, agyQueued } from './agy-screen.js';
import { answerWhileShown, clearDraft, pressUntilTaken, sendTyped, takeQueueOut, typeAnswer, typeIntoBox, warnOfScreen } from './prompt-box.js';
import { stopByEsc } from './stop.js';

/**
 * @typedef {ReturnType<typeof agyTerminal>} AgyTerminal
 * @typedef {import('./prompt-box.js').Sent} Sent
 * @typedef {'queue' | 'send-immediately'} QueuedMode — agy's `queuedMessages` setting: what Enter does while agy works — "queue"
 *   by default — alt+m doing the opposite
 */

/**
 * @typedef {object} AgyPanesDeps
 * @property {import('./composer.js').RunHerdr} herdr
 * @property {(sessionId: string) => Promise<import('./herdr-view.js').AgentPlace>} placeOf — where agy runs a conversation
 * @property {(() => Promise<QueuedMode>) | undefined} [queuedMode] - agy's own default, unless told
 */

/**
 * @param {AgyPanesDeps} deps
 * @returns {import('./composer.js').ComposedAgent}
 */
export function agyInPanes({ herdr, placeOf, queuedMode = async () => 'queue' }) {
  return {
    async find(sessionId, herdrAnswers) {
      const place = await placeOf(sessionId);
      if (place.found === 'pane') return { kind: 'live', session: agySession(agyTerminal(paneTerminal(herdr, place.pane)), place.working, queuedMode) };
      if (place.found === 'none') return undefined;
      return { kind: herdrAnswers ? 'outside-herdr' : 'no-herdr', status: 'idle' };
    },
  };
}

/**
 * agy's screen is read as its last lines, as herdr reads them to tell agents apart: with the pane scrolled up in herdr what
 * is in view leaves its box out. A text is pasted: typed, agy takes it a few characters at a time.
 * @param {import('./agent-terminal.js').PaneTerminal} pane
 */
function agyTerminal(pane) {
  return {
    ...pane,
    async read() {
      const screen = await pane.lastLines();
      return screen === undefined ? undefined : withoutStyles(screen);
    },
    text: pane.paste,
  };
}

/**
 * @param {AgyTerminal} terminal
 * @param {boolean} working
 * @param {() => Promise<QueuedMode>} queuedMode
 * @returns {import('./composer.js').PaneSession}
 */
function agySession(terminal, working, queuedMode) {
  /**
   * The key that submits the box: Enter at rest; while agy works, the one its setting has for it.
   * @param {QueuedMode} byEnter — the setting with which Enter does it
   * @returns {Promise<'enter' | 'alt+m'>}
   */
  const submitKey = async (byEnter) => (!working || (await queuedMode()) === byEnter ? 'enter' : 'alt+m');
  return {
    pane: terminal.pane,
    async look() {
      const screen = await terminal.read();
      const status = working ? 'busy' : 'idle';
      return screen === undefined ? { status, dialog: undefined, queued: [] } : { status, dialog: agyDialog(screen), queued: agyQueued(screen) };
    },
    send: async (prompt) => sendPrompt(terminal, prompt, await submitKey('queue')),
    sendNow: async (prompt) => (prompt === '' ? sendQueueNow(terminal) : sendPrompt(terminal, prompt, await submitKey('send-immediately'))),
    takeBackQueue: ({ sent }) => takeBackQueue(terminal, sent),
    clearInput: () => clearDraft(terminal, { boxOf: agyInputBox, draftOf }),
    btw: (question) => driveAgyBtw(terminal, question),
    resumeBtw: (question) => readAgyBtw(terminal, question),
    answer: ({ steps, shown }) => answerWhileShown(terminal, agyDialog, shown, () => typeAnswer(terminal, steps)),
    interrupt: () => stopByEsc(terminal),
    async rewind({ action, stepsUp, prompt }) {
      // agy rewinds its conversation only with the files changed since
      if (action !== 'both') return { ok: false, error: 'option-not-found' };
      // the keys would go into the turn under way
      if (working) return { ok: false, error: 'busy' };
      // agy's own command goes in typed
      return driveAgyRewind({ ...terminal, text: terminal.type }, { stepsUp, prompt });
    },
  };
}

/**
 * A prompt into agy's box, then the key that submits it. Not while agy asks something in the box's place: the keys would
 * answer it.
 * @param {AgyTerminal} terminal
 * @param {string} prompt
 * @param {'enter' | 'alt+m'} key
 * @returns {Promise<Sent>}
 */
async function sendPrompt(terminal, prompt, key) {
  await withAgyBtwClosed(terminal);
  // a screen agy is drawing anew shows no box for a moment
  if ((await settleOn(terminal, (screen) => agyInputBox(screen) !== undefined)) === undefined) {
    // what stood in the box's place: a dialog of agy's, or a screen the viewer reads amiss
    await warnOfScreen(terminal, `agy's box not found in pane ${terminal.pane}`);
    return { ok: false, error: 'asking' };
  }
  const typed = await typeIntoBox(terminal, prompt, { boxOf: agyInputBox, mustShow: true });
  return typed.ok ? sendTyped(terminal, prompt, { boxOf: agyInputBox, key }) : typed;
}

/**
 * Messages waiting in agy's queue flushed immediately into its active turn: alt+m on an empty box sends all queued
 * messages in order (`⎿  Sending to agent...`). Nothing queued — nothing to send.
 * @param {AgyTerminal} terminal
 * @returns {Promise<Sent>}
 */
async function sendQueueNow(terminal) {
  const screen = await terminal.read();
  if (screen === undefined || agyInputBox(screen) === undefined) return { ok: false, error: 'asking' };
  if (agyQueued(screen).length === 0) return { ok: false, error: 'empty' };
  return pressUntilTaken(terminal, 'alt+m', (now) => agyQueued(now).length === 0);
}

/**
 * The draft in the box; or that something else has the keys — a dialog in its place, a panel under it, a side answer over it.
 * @param {string | undefined} screen
 * @returns {import('./prompt-box.js').Draft}
 */
function draftOf(screen) {
  if (screen === undefined || agyDialog(screen) !== undefined || hasAgyBtwPanel(screen)) return { ok: false, error: 'asking' };
  const box = agyInputBox(screen);
  return box === undefined ? { ok: false, error: 'asking' } : { ok: true, text: box };
}

/**
 * What waits in agy's queue taken back out of its terminal: ↑ on the empty box puts every queued message into it, a line
 * each, the turn under way going on. Nothing queued, or a draft in the box, and nothing is pressed: ↑ would bring back an
 * old prompt, or move in the draft.
 * @param {AgyTerminal} terminal
 * @param {readonly string[]} sent
 * @returns {Promise<import('../public/model/composer.js').TakeBackOutcome>}
 */
async function takeBackQueue(terminal, sent) {
  const screen = await terminal.read();
  const box = screen === undefined ? undefined : agyInputBox(screen);
  if (screen === undefined || box === undefined) return { ok: false, error: 'asking' };
  if (box !== '') return { ok: false, error: 'box-not-empty' };
  if (agyQueued(screen).length === 0) return { ok: false, error: 'empty' };
  if (!(await terminal.keys('up'))) return { ok: false, error: 'send-failed' };
  const back = await settleOn(terminal, (now) => (agyInputBox(now) ?? '') !== '');
  return takeQueueOut(terminal, agyInputBox, { shown: back === undefined ? undefined : agyInputBox(back), sent });
}
