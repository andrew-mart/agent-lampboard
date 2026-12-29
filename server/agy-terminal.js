// @ts-check
// Antigravity CLI (agy) in a herdr pane, as the page drives it.
import { isSameDrawn, settleOn, withoutStyles } from './agent-terminal.js';
import { driveAgyBtw, hasAgyBtwPanel, readAgyBtw, withAgyBtwClosed } from './agy-btw.js';
import { driveAgyRewind } from './agy-rewind.js';
import { agyBox, agyDialog, agyInputBox, agyQueued } from './agy-screen.js';
import { answerDialog } from './dialog-answer.js';
import { byLetters, clearDraft, emptyBox, isInBox, lastOnesOf, pressUntilTaken, sendTyped, takeOut, typeIntoBox, warnOfScreen } from './prompt-box.js';
import { stopByEsc } from './stop.js';

/**
 * @typedef {ReturnType<typeof agyTerminal>} AgyTerminal
 * @typedef {import('./prompt-box.js').Sent} Sent
 * @typedef {'queue' | 'send-immediately'} QueuedMode — agy's `queuedMessages` setting: what Enter does while agy works — "queue"
 *   by default — alt+m doing the opposite
 */

/**
 * @param {() => Promise<QueuedMode>} queuedMode
 * @returns {import('./composer.js').ComposedAgent}
 */
export function agySessions(queuedMode) {
  return (pane, { status }) => agySession(agyTerminal(pane), status, queuedMode);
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
    box: agyBox,
  };
}

/**
 * @param {AgyTerminal} terminal
 * @param {string} status
 * @param {() => Promise<QueuedMode>} queuedMode
 * @returns {import('./composer.js').PaneSession}
 */
function agySession(terminal, status, queuedMode) {
  const working = status === 'busy';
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
      return screen === undefined ? { status, dialog: undefined, queued: [] } : { status, dialog: agyDialog(screen), queued: agyQueued(screen) };
    },
    send: async (prompt, how) => sendPrompt(terminal, prompt, { ...how, key: await submitKey('queue') }),
    sendNow: async (prompt, how) => (prompt === '' && !how.isOldThere ? sendQueueNow(terminal) : sendPrompt(terminal, prompt, { ...how, key: await submitKey('send-immediately') })),
    takeOut: (text) => takeOut(terminal, text),
    takeBackQueue: ({ sent }) => takeBackQueue(terminal, sent),
    clearInput: () => clearDraft(terminal, { draftOf, eraseAround: byLetters(terminal) }),
    btw: (question) => driveAgyBtw(terminal, question),
    resumeBtw: (question) => readAgyBtw(terminal, question),
    answer: (answer) => answerDialog(terminal, answer),
    async interrupt(_, unanswered) {
      // agy puts nothing back into its box: the prompt it had done nothing for yet is told by its conversation. Once the turn is over
      // another may be the last one there, out of agy's queue. A conversation that cannot be read stops nobody from stopping it
      const last = () => unanswered().catch(() => undefined);
      const asked = await last();
      const stopped = await stopTurn(terminal);
      if (!stopped.ok || asked === undefined || (await last())?.uuid !== asked.uuid) return stopped;
      return { ...stopped, prompt: asked.text };
    },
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
 * @param {import('./composer.js').HowToSend & { key: 'enter' | 'alt+m' }} how
 * @returns {Promise<Sent>}
 */
async function sendPrompt(terminal, prompt, { wasLeft, isOldThere, key }) {
  // both would go as one
  if (isOldThere) return { ok: false, error: 'box-not-empty' };
  await withAgyBtwClosed(terminal);
  // a screen agy is drawing anew shows no box for a moment
  const screen = await settleOn(terminal, (now) => agyInputBox(now) !== undefined);
  if (screen === undefined) {
    // what stood in the box's place: a dialog of agy's, or a screen the viewer reads amiss
    await warnOfScreen(terminal, `agy's box not found in pane ${terminal.pane}`);
    return { ok: false, error: 'asking' };
  }
  const typed = isInBox(terminal.box, screen, prompt, { wasLeft }) ? { ok: /** @type {const} */ (true) } : await typeIntoBox(terminal, prompt);
  return typed.ok ? sendTyped(terminal, prompt, key) : typed;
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
 * agy's turn stopped. A side answer open over the box takes an Esc for itself, and the turn goes on: it is closed first. What agy
 * may ask by then is left to be answered.
 * @param {AgyTerminal} terminal
 * @returns {Promise<import('./stop.js').StopOutcome>}
 */
async function stopTurn(terminal) {
  const screen = await terminal.read();
  if (screen !== undefined && hasAgyBtwPanel(screen)) {
    const closed = await withAgyBtwClosed(terminal);
    if (closed === undefined || terminal.box.asks(closed)) return { ok: false, error: 'asking' };
  }
  return stopByEsc(terminal);
}

/**
 * The draft in the box; or that something else has the keys — a dialog in its place, a panel under it, a side answer over it.
 * @param {string | undefined} screen
 * @returns {import('./prompt-box.js').Draft}
 */
function draftOf(screen) {
  if (screen === undefined || hasAgyBtwPanel(screen)) return { ok: false, error: 'asking' };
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
  const shown = back === undefined ? undefined : agyInputBox(back);
  if (shown === undefined) return { ok: false, error: 'not-taken' };
  // one queued in the terminal is known as the box shows it alone
  const messages = lastOnesOf(sent).findLast((text) => isSameDrawn(text, shown)) ?? shown;
  return (await emptyBox(terminal, messages)) ? { ok: true, text: messages } : { ok: false, error: 'box-not-cleared' };
}
