// @ts-check
// Claude Code in a herdr pane, as the page drives it.
//
//   ~/.claude/sessions/<pid>.json  → pid of the process that has the session open (written by Claude Code itself)
//   herdr pane list + process-info → the pane where that process is in the foreground
import { paneTerminal, settleOn } from './agent-terminal.js';
import { driveBtw, hasBtwPanel, readBtw, withPanelClosed } from './btw.js';
import { answerModelPicker, openModelPicker, showsModelPicker } from './claude-model-picker.js';
import { holdsQueued, inputBox, plainScreen, shownInBox } from './claude-screen.js';
import { choiceDialog, claudeBox } from './dialog.js';
import { answerWhileShown, typeAnswer } from './dialog-answer.js';
import { foregroundPids, panesRunning, succeeded } from './herdr.js';
import { boxHolds, clearDraft, putIntoBox, sendTyped, takeQueueOut, typeIntoBox } from './prompt-box.js';
import { latestRecords, processKey } from './registry.js';
import { confirmShows, driveRewind, messagePutBackBy, takeBackPrompt } from './rewind.js';
import { driveStop } from './stop.js';

/**
 * @typedef {ReturnType<typeof claudeTerminal>} ClaudeTerminal
 * @typedef {import('./prompt-box.js').Sent} Sent
 */

/**
 * @param {{ herdr: import('./composer.js').RunHerdr, readRecords: () => Promise<readonly unknown[]> }} deps — readRecords:
 *   contents of ~/.claude/sessions/*.json
 * @returns {import('./composer.js').ComposedAgent}
 */
export function claudeInPanes({ herdr, readRecords }) {
  /**
   * A process's pane does not change while the process is alive: the search across all panes runs only the first time.
   * By its process's key (registry.js): the number goes to another process once it is gone.
   * @type {Map<string, string>}
   */
  const paneByProcess = new Map();

  /**
   * @param {import('./registry.js').LiveRecord} record — the session's process
   * @returns {Promise<{ kind: 'pane', pane: string } | { kind: 'no-herdr' | 'outside-herdr' }>}
   */
  async function placeOf(record) {
    const known = paneByProcess.get(processKey(record));
    if (known !== undefined) return { kind: 'pane', pane: known };
    const list = await herdr(['pane', 'list']);
    if (!succeeded(list)) return { kind: 'no-herdr' };
    for (const pane of panesRunning(list.json, 'claude')) {
      const info = await herdr(['pane', 'process-info', '--pane', pane]);
      if (!succeeded(info) || !foregroundPids(info.json).includes(record.pid)) continue;
      paneByProcess.set(processKey(record), pane);
      return { kind: 'pane', pane };
    }
    return { kind: 'outside-herdr' };
  }

  return {
    async find(sessionId, herdrAnswers) {
      const record = latestRecords(await readRecords()).get(sessionId);
      if (record === undefined) return undefined;
      const { status } = record;
      if (!herdrAnswers) return { kind: 'no-herdr', status };
      const place = await placeOf(record);
      if (place.kind !== 'pane') return { kind: place.kind, status };
      // a pane out of reach may have closed, or moved: its process is looked for anew the next time
      const pane = paneTerminal(herdr, place.pane, () => paneByProcess.delete(processKey(record)));
      return { kind: 'live', session: claudeSession(claudeTerminal(pane), status) };
    },
  };
}

/**
 * Claude Code's screen is read with its styles: a reply it suggests in its empty box is drawn as typed text is, only dim.
 * With its pane scrolled up in herdr what is in view leaves out its box, and what it asks there: its last lines tell then.
 * @param {import('./agent-terminal.js').PaneTerminal} pane
 */
function claudeTerminal(pane) {
  return {
    ...pane,
    async read() {
      const styled = await pane.styled();
      if (styled === undefined) return undefined;
      const inView = plainScreen(styled);
      return takesKeysOn(inView) ? inView : (await pane.lastLines()) ?? inView;
    },
    text: pane.type,
    box: claudeBox,
  };
}

/**
 * Whether the screen shows what takes Claude Code's keys: its box, something it asks, a side question's panel.
 * @param {string} screen
 */
function takesKeysOn(screen) {
  return shownInBox(screen) !== undefined || choiceDialog(screen) !== undefined || hasBtwPanel(screen);
}

/**
 * @param {ClaudeTerminal} terminal
 * @param {string} status — as Claude Code's record tells it
 * @returns {import('./composer.js').PaneSession}
 */
function claudeSession(terminal, status) {
  return {
    pane: terminal.pane,
    async look() {
      const screen = await terminal.read();
      // its queue is in its transcript, and shows in the page's feed
      return { status, dialog: screen === undefined ? undefined : choiceDialog(screen), queued: [] };
    },
    send: (prompt) => (prompt === '/model' ? openPicker(terminal) : sendPrompt(terminal, prompt)),
    sendNow: (prompt) => sendNow(terminal, prompt),
    takeBackQueue: ({ sent }) => takeBackQueue(terminal, sent),
    clearInput: () => clearDraft({ ...terminal, read: terminal.styled }, draftOf),
    btw: (question) => driveBtw(terminal, question),
    resumeBtw: (question) => readBtw(terminal, question),
    answer: (answer) => answerClaude(terminal, answer),
    interrupt: (sent) => driveStop(terminal, sent),
    async rewind(request) {
      // the keys would interrupt a turn under way
      if (status === 'busy') return { ok: false, error: 'busy' };
      return driveRewind(terminal, { ...request, now: Date.now() });
    },
  };
}

/**
 * A prompt into the box, then Enter: Claude Code queues it itself while it works.
 * @param {ClaudeTerminal} terminal
 * @param {string} prompt
 * @returns {Promise<Sent>}
 */
async function sendPrompt(terminal, prompt) {
  const typed = await typePrompt(terminal, prompt);
  return typed.ok ? sendTyped(terminal, prompt, 'enter') : typed;
}

/**
 * What waits in Claude Code's queue, sent at once with the box's text: its send-now key — Ctrl+Enter, which a terminal
 * may pass on as plain Enter; Ctrl+X Ctrl+S reaches it from any. Claude's work that can go to the background goes there and
 * Claude reads the messages in the same turn; otherwise the turn is stopped and they go next.
 * @param {ClaudeTerminal} terminal
 * @param {string} prompt — none: the queue goes alone
 * @returns {Promise<Sent>}
 */
async function sendNow(terminal, prompt) {
  // into the box without Enter: Enter would only queue it as well
  const ready = prompt === '' ? await freeBox(terminal) : await typePrompt(terminal, prompt);
  if (!ready.ok) return ready;
  return (await terminal.keys('ctrl+x')) && (await terminal.keys('ctrl+s')) ? { ok: true } : { ok: false, error: 'send-failed' };
}

/**
 * A prompt typed into the box, not while Claude Code asks something: its keys would answer it. A screen with no box made
 * out on it is typed into as it is.
 * @param {ClaudeTerminal} terminal
 * @param {string} prompt
 * @returns {Promise<Sent>}
 */
async function typePrompt(terminal, prompt) {
  const free = await freeBox(terminal);
  if (!free.ok) return free;
  const held = shownInBox(free.screen);
  if (held !== undefined) return putIntoBox(terminal, prompt, held);
  return typeIntoBox(terminal, prompt, (screen) => shownInBox(screen) === undefined || boxHolds(shownInBox(screen), prompt));
}

/**
 * Closes the side panel left open over the box, for the box to take the keys; asking: something else takes them.
 * @param {ClaudeTerminal} terminal
 * @returns {Promise<{ ok: true, screen: string } | { ok: false, error: 'asking' | 'send-failed' }>}
 */
async function freeBox(terminal) {
  const screen = await withPanelClosed(terminal);
  if (screen === undefined) return { ok: false, error: 'send-failed' };
  return terminal.box.asks(screen) || hasBtwPanel(screen) ? { ok: false, error: 'asking' } : { ok: true, screen };
}

/**
 * The /model picker, for the page to answer (claude-model-picker.js): one open already is left as it is, and a draft or a
 * queue in the box keeps it closed — its command would run into them.
 * @param {ClaudeTerminal} terminal
 * @returns {Promise<Sent & { picker?: true }>}
 */
async function openPicker(terminal) {
  const styled = await terminal.styled();
  if (styled === undefined) return { ok: false, error: 'no-herdr' };
  if (showsModelPicker(plainScreen(styled))) return { ok: true, picker: true };
  const draft = draftOf(styled);
  if (!draft.ok) return draft;
  if (draft.text !== '' || holdsQueued(styled)) return { ok: false, error: 'box-not-empty' };
  const opened = await openModelPicker(terminal);
  return opened.ok ? { ok: true, picker: true } : opened;
}

/**
 * The draft in the box, off the screen with its styles: with messages in the queue the empty box shows a hint about them,
 * the first letter under the cursor in reverse video — as text that letter reads as one typed.
 * @param {string | undefined} styled
 * @returns {import('./prompt-box.js').Draft}
 */
function draftOf(styled) {
  if (styled === undefined) return { ok: false, error: 'asking' };
  const screen = plainScreen(styled);
  if (hasBtwPanel(screen)) return { ok: false, error: 'asking' };
  if (holdsQueued(styled)) return { ok: true, text: '' };
  const box = inputBox(screen);
  return box === undefined ? { ok: false, error: 'asking' } : { ok: true, text: box };
}

/**
 * What waits in the queue taken back out of the terminal: ↑ on the empty box puts every queued message into it, the turn
 * under way going on. Nothing queued, or a draft in the box, and nothing is pressed: ↑ would bring back an old prompt, or
 * move in the draft.
 * @param {ClaudeTerminal} terminal
 * @param {readonly string[]} sent
 * @returns {Promise<import('../public/model/composer.js').TakeBackOutcome>}
 */
async function takeBackQueue(terminal, sent) {
  const screen = await terminal.read();
  const box = screen === undefined ? undefined : inputBox(screen);
  if (box === undefined) return { ok: false, error: 'asking' };
  // the hint shows in the empty box alone, though its first letter may read as one typed
  if (!holdsQueued((await terminal.styled()) ?? '')) return { ok: false, error: box === '' ? 'empty' : 'box-not-empty' };
  if (!(await terminal.keys('up'))) return { ok: false, error: 'send-failed' };
  const back = await settleOn({ ...terminal, read: terminal.styled }, (styled) => !holdsQueued(styled) && (inputBox(plainScreen(styled)) ?? '') !== '');
  return takeQueueOut(terminal, { shown: back === undefined ? undefined : inputBox(plainScreen(back)), sent });
}

/**
 * An answer to what Claude Code asks. The rewind's confirmation answered so — /rewind typed in the page's box — the
 * message Claude Code puts back into its box goes to the page's, taken out of the terminal's, as a rewind from the page
 * gives it.
 * @param {ClaudeTerminal} terminal
 * @param {import('./composer.js').DialogAnswer} answer
 * @returns {Promise<import('../public/model/dialog.js').DialogReply>}
 */
function answerClaude(terminal, { steps, shown, messages }) {
  return answerWhileShown(terminal, shown, async (dialog, screen) => {
    if (dialog.sessionOnly) return answerModelPicker(terminal, dialog, steps);
    const putBackBy = messagePutBackBy(screen, steps);
    const typed = await typeAnswer(terminal, dialog, steps);
    if (!typed.ok || putBackBy === undefined) return typed;
    const prompt = (await messages()).findLast((message) => confirmShows(screen, message));
    return prompt !== undefined && (await takeBackPrompt(terminal, prompt, putBackBy)) ? { ok: true, prompt } : { ok: true };
  });
}
