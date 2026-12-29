// @ts-check
// Codex in a herdr pane, as the page drives it. A side conversation — its /btw — is drawn beside the thread it forks, in
// the same terminal: two sessions, each with its column of the screen and its box, the keys going to one of them at a
// time. So a command reads its session's column, and first moves the keys to its box.
import { briefLooks, settleOn, withoutStyles } from './agent-terminal.js';
import { archiveSide } from './codex-archive.js';
import { clearCodexDraft, codexBox } from './codex-box.js';
import { driveCodexBtw } from './codex-btw.js';
import { createCodexPrompts } from './codex-prompt.js';
import { sendLastNow, takeBackLast } from './codex-queue.js';
import { driveCodexRewind } from './codex-rewind.js';
import { codexKeeper } from './codex-stash.js';
import { asksForSubagent, codexColumns, codexDialog, codexDraft, codexQueued, codexSwitchKey, interruptedTurns, showsQueuedQuestion, showsSideConversation, showsSubagent, showsWorking } from './codex-screen.js';
import { answerDialog, toldOf } from './dialog-answer.js';
import { asPaste } from './herdr.js';
import { createStashes, questionBehindDraft, showQuestion } from './stash.js';
import { stopByEsc } from './stop.js';

/**
 * @typedef {ReturnType<typeof columnTerminal>} BareTerminal
 * @typedef {BareTerminal & { stash: import('./stash.js').Stash }} CodexTerminal
 * @typedef {'keys' | 'win32'} CtrlKeys — how Ctrl+/ and Ctrl+J reach Codex: as herdr sends keys, or — on Windows, where those do not come
 *   through — as Windows Terminal hands them on, win32-input-mode
 */

/** Keys — down, then up — as Windows Terminal hands them to ConPTY: win32-input-mode records of a key with Ctrl. */
const win32Keys = {
  /** Moves Codex's keys between the thread and a side conversation. */
  'ctrl+/': '\u001b[191;53;47;1;8;1_\u001b[191;53;47;0;8;1_',
  /** Codex's key for a line break. */
  'ctrl+j': '\u001b[74;36;10;1;8;1_\u001b[74;36;10;0;8;1_',
};
// Keys as a terminal sends them, to go in one write with others
/** Ctrl+E: to the end of the line, and from there to that of the next one. */
const toLineEnd = '\u0005';
/** Ctrl+U: what stands before the cursor on its line taken out. */
const eraseBefore = '\u0015';
const [ctrlC, backspace] = ['\u0003', '\u007f'];
const [up, left, home, end] = ['\u001b[A', '\u001b[D', '\u001b[H', '\u001b[F'];
/** Out of vim's normal mode, to the end of the line. */
const appending = 'A';

/** How many times Esc is pressed at most for a turn to stop. */
const stopTries = 3;

/**
 * @param {object} codex
 * @param {(session: string) => Promise<number | undefined>} codex.lengthOf — of a session's file, in bytes, with all that it has written by now
 * @param {CtrlKeys | undefined} [codex.ctrlKeys] - this computer's own, unless told
 * @returns {import('./composer.js').ComposedAgent}
 */
export function codexSessions({ lengthOf, ctrlKeys = process.platform === 'win32' ? 'win32' : 'keys' }) {
  const prompts = createCodexPrompts();
  const stashes = createStashes();

  return (pane, { session, status, column: ofSide }, find) => {
    /** The side conversation open beside the thread by now. */
    const sideNow = async () => {
      const place = await find(session);
      return place.kind === 'pane' ? place.side : undefined;
    };
    const column = ofSide ?? 'main';
    const working = status === 'busy';
    const bare = columnTerminal(pane, { column, ctrlKeys, lengthNow: () => lengthOf(session) });
    const stash = stashes.of(session, bare, codexKeeper(bare));
    const terminal = { ...bare, stash };
    /**
     * A command carried out once the keys go to the session's box; a draft of somebody's that it put by is back there after it.
     * @template T
     * @template {string} E
     * @param {E} refusal
     * @param {() => Promise<T>} command
     * @param {{ sendsPrompt: boolean }} [how]
     */
    const inBox = (refusal, command, how) => stash.around(() => focused(terminal, refusal, command), how);
    return {
      pane: pane.pane,
      async look() {
        const screen = await terminal.read();
        if (screen !== undefined) stash.look(screen);
        return { ...seenOn(terminal, screen, working), draftKey: stash.keyBack(), waitsForTyping: stash.isWaiting() };
      },
      // while Codex works Tab queues a prompt: its Enter would put it into the turn under way
      send: (prompt, how) => inBox('asking', () => prompts.send(session, terminal, prompt, { ...how, key: working ? 'tab' : 'enter' }), { sendsPrompt: true }),
      sendNow: (prompt, how) => inBox('asking', () => (prompt === '' ? sendLastNow(terminal) : prompts.send(session, terminal, prompt, { ...how, key: 'enter' })), { sendsPrompt: true }),
      takeOut: async (prompt) => (await terminal.focus()) !== undefined && prompts.takeOut(session, terminal, prompt),
      takeBackQueue: (asked) => inBox('asking', () => takeBackLast(terminal, asked)),
      clearInput() {
        prompts.forget(session);
        return clearCodexDraft(terminal);
      },
      async btw(question) {
        // one side conversation at a time, and none in another
        if (column === 'side' || (await terminal.columns())?.side !== undefined) return { ok: false, error: 'side-open' };
        return inBox('screen-unreadable', () => driveCodexBtw(terminal, { question, beside: sideNow }), { sendsPrompt: true });
      },
      answer: (answer) => inBox('no-dialog', () => answerCodex(terminal, answer)),
      ...(column === 'side' ? { archiveSide: () => inBox('asking', () => archiveSide(terminal)) } : {}),
      interrupt: () => inBox('send-failed', () => stopTurn(terminal)),
      async rewind({ action, stepsUp, prompt }) {
        // Codex rewinds the conversation alone, its files staying as they are; a side conversation keeps no earlier
        // prompts to go back to
        if (action !== 'conversation' || column === 'side') return { ok: false, error: 'option-not-found' };
        // the keys would interrupt a turn under way
        if (working) return { ok: false, error: 'busy' };
        return inBox('busy', () => rewindThread(terminal, { stepsUp, prompt }));
      },
    };
  };
}

/**
 * The terminal of a Codex pane as one of its two sessions has it: its column of the screen alone, and the keys brought
 * over to its box. Someone in the terminal may move them to the other one at any moment, and that one may ask something: what is
 * for this column goes in only if it had the keys as the terminal was looked at last. A text is pasted: of one typed Codex takes
 * each letter for a key — should it ask about a command by then, any y allows it, any p for good.
 * @param {import('./agent-terminal.js').PaneTerminal} pane
 * @param {object} session
 * @param {'main' | 'side'} session.column — the thread's, or the side conversation's beside it
 * @param {CtrlKeys} session.ctrlKeys
 * @param {() => Promise<number | undefined>} session.lengthNow — of its file
 */
function columnTerminal(pane, { column, ctrlKeys, lengthNow }) {
  /** What puts a line break into the box. On Windows a paste comes to Codex as the keys that it is made of, and one alone is none that it knows. */
  const lineBreak = ctrlKeys === 'win32' ? win32Keys['ctrl+j'] : asPaste('\n');
  /** As the terminal was looked at last. */
  let hasKeys = false;
  /** How long the file was then, where Codex asks something it shows a part of; none: it grew meanwhile. @type {number | undefined} */
  let length;
  const look = async () => {
    const styled = await pane.styled();
    const columns = styled === undefined ? undefined : codexColumns(withoutStyles(styled));
    hasKeys = columns?.focus === column;
    return { styled, columns };
  };
  const columns = async () => (await look()).columns;
  /**
   * The keys moved to a column's box where they go to the other — by Ctrl+/, or the key Codex names for it — and a wait for Codex to draw
   * its rules about that box. With no side conversation the thread has the keys as it is.
   * @param {'main' | 'side'} to
   * @returns {Promise<string | undefined>} — the column that will receive the keys; none: they did not come over
   */
  const moveKeys = async (to) => {
    const now = await columns();
    if (now === undefined) return undefined;
    if (now.side === undefined) return to === 'main' ? now.main : undefined;
    if (now.focus === to) return now[to];
    const key = codexSwitchKey(`${now.side}\n${now.main}`) ?? 'ctrl+/';
    if (!(await (key === 'ctrl+/' && ctrlKeys === 'win32' ? pane.type(win32Keys[key]) : pane.keys(key)))) return undefined;
    const after = await settleOn({ read: columns, wait: pane.wait }, ({ focus }) => focus === to);
    return after?.[to];
  };
  return {
    ...pane,
    column,
    columns,
    /** Its screen, not parted into columns: what Codex draws over both. */
    async whole() {
      const styled = await pane.styled();
      return styled === undefined ? undefined : withoutStyles(styled);
    },
    styled: async () => (await look()).styled,
    /**
     * Its column of the screen. Of a long command Codex shows the beginning, and the next one may look the same. How long the file is tells
     * the two apart, where it is the same before the screen is read and after: Codex writes nothing there while it waits for an answer, and
     * what came of a command before it asks about the next. Nothing is written between two it asks about at once: they are not told apart.
     */
    async read() {
      const screen = (await columns())?.[column];
      if (screen === undefined || codexDialog(screen)?.isPart !== true) return screen;
      const before = await lengthNow();
      const now = (await columns())?.[column];
      length = (await lengthNow()) === before ? before : undefined;
      return now;
    },
    /** @param {string[]} keys */
    keys: async (...keys) => hasKeys && pane.keys(...keys),
    /** @param {string} text */
    text: async (text) => hasKeys && pane.paste(text),
    /** Out of vim's normal mode, where letters are keys, and Ctrl+E is none. To what Codex asks this one is none of its keys. */
    append: async () => hasKeys && pane.type(appending),
    /** So many lines down in what the box holds, or to its end. @param {number} lines */
    goDown: async (lines) => hasKeys && pane.type(toLineEnd.repeat(lines)),
    /**
     * A line break at the end of what the box holds, the cursor before it, in one write with the keys that lead there. To what Codex asks
     * none of them is an answer: Ctrl+J, which is the line break on Windows, goes a line down there.
     * @param {number} lines — to the end at most
     */
    breakBehind: async (lines) => hasKeys && pane.type(toLineEnd.repeat(lines) + lineBreak + left),
    /**
     * The box cleared by Ctrl+C, in one write with a line break before it: whoever sent the draft in the terminal since the last look, or
     * moved the keys to the other box, the key finds something to clear.
     * @param {number} lines — to the end at most
     */
    clearBehindBreak: async (lines) => hasKeys && pane.type(toLineEnd.repeat(lines) + lineBreak + ctrlC),
    /**
     * ↑ so many times from the empty box. A line that somebody typed there since the last look goes out first, in the same write, and the !
     * of a command for the shell: with either ↑ leads nowhere.
     * @param {number} steps
     */
    goBack: async (steps) => hasKeys && pane.type(eraseBefore + backspace + up.repeat(steps)),
    /** The line breaks at the end of what the box holds taken out: before the last line, on which somebody may type by then. @param {number} breaks */
    takeOutBreaks: async (breaks) => hasKeys && pane.type(home + backspace.repeat(breaks) + end),
    box: {
      ...codexBox,
      /** @param {string} screen — as it was read last */
      dialogOf(screen) {
        const asked = codexDialog(screen);
        if (asked?.isPart !== true) return asked;
        // what comes of a sub-agent's command is written into a file of its own
        return length === undefined || asksForSubagent(asked) ? undefined : { ...asked, since: length };
      },
    },
    /** The keys moved to the column's box: the screen of it, or none where they did not come over. */
    focus: () => moveKeys(column),
    /** The keys moved to the other column's. */
    leave: () => moveKeys(column === 'main' ? 'side' : 'main'),
  };
}

/**
 * A command carried out once the keys go to its session's box.
 * @template T
 * @template {string} E
 * @param {CodexTerminal} terminal
 * @param {E} refusal — what the page is told when they do not come over
 * @param {() => Promise<T>} command
 * @returns {Promise<T | { ok: false, error: E }>}
 */
async function focused(terminal, refusal, command) {
  return (await terminal.focus()) === undefined ? { ok: false, error: refusal } : command();
}

const behindDraft = questionBehindDraft('Codex');

/**
 * An answer to what Codex asks, or to that one of its waits in the queue behind a draft.
 * @param {CodexTerminal} terminal
 * @param {import('../public/model/dialog.js').DialogAnswer} answer
 */
function answerCodex(terminal, answer) {
  if (answer.dialog !== toldOf(behindDraft).id) return answerDialog(terminal, answer);
  const open = async () => showsQueuedQuestion((await terminal.read()) ?? '') && terminal.keys('shift+left');
  return showQuestion(terminal, { isWaiting: showsQueuedQuestion, open });
}

/**
 * What the session's column shows. A question Codex asked while it works waits in its queue: the page gets it once
 * Shift+Left has opened it — where the keys go to this column, its box empty. They are not brought over for that: the page
 * looks every few seconds, and someone may be typing in the other one — or in this, whose next words would be the answer.
 * @param {CodexTerminal} terminal
 * @param {string | undefined} screen
 * @param {boolean} working — as herdr tells of the pane
 * @returns {import('./composer.js').Look}
 */
function seenOn(terminal, screen, working) {
  if (screen === undefined) return { status: working ? 'busy' : 'idle', dialog: undefined, queued: [] };
  const seen = { status: statusOn(screen, terminal.column, working), dialog: terminal.box.dialogOf(screen), queued: codexQueued(screen) };
  if (!showsQueuedQuestion(screen)) return seen;
  if (codexDraft(screen) !== '') return { ...seen, dialog: behindDraft };
  return {
    ...seen,
    async openQuestion() {
      // looked at afresh: a command may have gone before
      const now = await terminal.columns();
      const column = now?.[terminal.column] ?? '';
      if (now?.focus !== terminal.column || !showsQueuedQuestion(column) || codexDraft(column) !== '') return seen;
      if (!(await terminal.keys('shift+left'))) return seen;
      const opened = (await settleOn(terminal, (after) => codexDialog(after) !== undefined, briefLooks)) ?? (await terminal.read());
      return opened === undefined ? seen : seenOn(terminal, opened, working);
    },
  };
}

/**
 * What a Codex session does, as its column of the screen tells: a sub-agent's thread shown, no prompt goes there; the
 * whole screen a side conversation — Codex before it drew one beside the thread — the thread's box waits; a side
 * conversation drawn beside the thread at work while Codex works on its answer there; the thread as herdr tells it.
 * @param {string} screen — its column
 * @param {'main' | 'side'} column
 * @param {boolean} working
 */
function statusOn(screen, column, working) {
  if (showsSubagent(screen)) return 'subagent';
  if (column === 'side') return showsWorking(screen) ? 'busy' : 'idle';
  if (showsSideConversation(screen)) return 'side';
  return working ? 'busy' : 'idle';
}

/**
 * Codex's turn stopped. What Codex has open of its own — a list under its box, its shortcuts, a picker — takes an Esc for itself,
 * and the turn goes on: Esc goes again once the box is back with Codex at work over it, and nowhere else.
 * @param {CodexTerminal} terminal
 * @returns {Promise<import('./stop.js').StopOutcome>}
 */
async function stopTurn(terminal) {
  const before = interruptedTurns((await terminal.read()) ?? '');
  for (let tries = 0; tries < stopTries; tries++) {
    const pressed = await stopByEsc(terminal);
    if (!pressed.ok) return pressed;
    // told by its words, not by its working line gone: that is drawn a moment after the box
    const stopped = await settleOn(terminal, (screen) => interruptedTurns(screen) > before, briefLooks);
    const now = stopped ?? (await terminal.read()) ?? '';
    if (stopped !== undefined || codexDraft(now) === undefined || !showsWorking(now)) break;
  }
  return { ok: true, prompt: undefined };
}

/**
 * The thread rewound through Codex's backtrack; a sub-agent's thread, in its place, is not.
 * @param {CodexTerminal} terminal
 * @param {{ stepsUp: number, prompt: string }} to
 * @returns {Promise<import('./rewind.js').RewindOutcome>}
 */
async function rewindThread(terminal, to) {
  const screen = await terminal.read();
  if (screen !== undefined && showsSubagent(screen)) return { ok: false, error: 'subagent' };
  return driveCodexRewind(terminal, to);
}
