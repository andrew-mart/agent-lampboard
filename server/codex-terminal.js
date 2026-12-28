// @ts-check
// Codex in a herdr pane, as the page drives it. A side conversation — its /btw — is drawn beside the thread it forks, in
// the same terminal: two sessions, each with its column of the screen and its box, the keys going to one of them at a
// time. So a command reads its session's column, and first moves the keys to its box.
import { briefLooks, settleOn, withoutStyles } from './agent-terminal.js';
import { archiveSide } from './codex-archive.js';
import { clearCodexDraft, codexBox, takeOut } from './codex-box.js';
import { driveCodexBtw } from './codex-btw.js';
import { createCodexPrompts } from './codex-prompt.js';
import { sendLastNow, takeBackLast } from './codex-queue.js';
import { driveCodexRewind } from './codex-rewind.js';
import { asksForSubagent, codexColumns, codexDialog, codexDraft, codexQueued, codexSwitchKey, interruptedTurns, showsQueuedQuestion, showsSideConversation, showsSubagent, showsWorking } from './codex-screen.js';
import { answerDialog } from './dialog-answer.js';
import { stopByEsc } from './stop.js';

/**
 * @typedef {ReturnType<typeof columnTerminal>} CodexTerminal
 * @typedef {'keys' | 'win32'} SideToggle — how Codex's Ctrl+/ reaches it, moving its keys between the thread and a side
 *   conversation: a key herdr names, or — on Windows, where the key herdr sends does not come through — as Windows Terminal
 *   hands it on, win32-input-mode
 */

/** Ctrl+/ — down, then up — as Windows Terminal hands it to ConPTY: win32-input-mode records of the / key with Ctrl. */
const win32CtrlSlash = '\u001b[191;53;47;1;8;1_\u001b[191;53;47;0;8;1_';

/** How many times Esc is pressed at most for a turn to stop. */
const stopTries = 3;

/**
 * @param {object} codex
 * @param {(session: string) => Promise<number | undefined>} codex.lengthOf — of a session's file, in bytes, with all that it has written by now
 * @param {SideToggle | undefined} [codex.sideToggle] - this computer's own, unless told
 * @returns {import('./composer.js').ComposedAgent}
 */
export function codexSessions({ lengthOf, sideToggle = process.platform === 'win32' ? 'win32' : 'keys' }) {
  const prompts = createCodexPrompts();

  return (pane, { session, status, column: ofSide }, find) => {
    /** The side conversation open beside the thread by now. */
    const sideNow = async () => {
      const place = await find(session);
      return place.kind === 'pane' ? place.side : undefined;
    };
    const column = ofSide ?? 'main';
    const working = status === 'busy';
    const terminal = columnTerminal(pane, { column, toggle: sideToggle, lengthNow: () => lengthOf(session) });
    return {
      pane: pane.pane,
      look: async () => seenOn(terminal, await terminal.read(), working),
      // while Codex works Tab queues a prompt: its Enter would put it into the turn under way
      send: (prompt, how) => focused(terminal, 'asking', () => prompts.send(session, terminal, prompt, { ...how, key: working ? 'tab' : 'enter' })),
      sendNow: (prompt, how) => focused(terminal, 'asking', () => (prompt === '' ? sendLastNow(terminal) : prompts.send(session, terminal, prompt, { ...how, key: 'enter' }))),
      async takeOut(text) {
        if ((await terminal.focus()) !== undefined) await takeOut(terminal, text);
        // one that stays there is in the way of the next, which goes into an empty box alone
        return true;
      },
      takeBackQueue: (asked) => focused(terminal, 'asking', () => takeBackLast(terminal, asked)),
      clearInput() {
        prompts.forget(session);
        return clearCodexDraft(terminal);
      },
      async btw(question) {
        // one side conversation at a time, and none in another
        if (column === 'side' || (await terminal.columns())?.side !== undefined) return { ok: false, error: 'side-open' };
        return focused(terminal, 'screen-unreadable', () => driveCodexBtw(terminal, { question, beside: sideNow }));
      },
      answer: (answer) => focused(terminal, 'no-dialog', () => answerDialog(terminal, answer)),
      ...(column === 'side' ? { archiveSide: () => focused(terminal, 'asking', () => archiveSide(terminal)) } : {}),
      interrupt: () => focused(terminal, 'send-failed', () => stopTurn(terminal)),
      async rewind({ action, stepsUp, prompt }) {
        // Codex rewinds the conversation alone, its files staying as they are; a side conversation keeps no earlier
        // prompts to go back to
        if (action !== 'conversation' || column === 'side') return { ok: false, error: 'option-not-found' };
        // the keys would interrupt a turn under way
        if (working) return { ok: false, error: 'busy' };
        return focused(terminal, 'busy', () => rewindThread(terminal, { stepsUp, prompt }));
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
 * @param {SideToggle} session.toggle
 * @param {() => Promise<number | undefined>} session.lengthNow — of its file
 */
function columnTerminal(pane, { column, toggle, lengthNow }) {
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
  /** @param {string} key — the one Codex names for it */
  const switchKeys = (key) => (key === 'ctrl+/' && toggle === 'win32' ? pane.type(win32CtrlSlash) : pane.keys(key));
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
    /**
     * The keys moved to the column's box where they go to the other: Ctrl+/ — or the key Codex names for it — and a wait
     * for Codex to draw its rules about that box. With no side conversation the thread has the keys as it is.
     * @returns {Promise<string | undefined>} — the column that will receive the keys; none: they did not come over
     */
    async focus() {
      const now = await columns();
      if (now === undefined) return undefined;
      if (now.side === undefined) return column === 'main' ? now.main : undefined;
      if (now.focus === column) return now[column];
      if (!(await switchKeys(codexSwitchKey(`${now.side}\n${now.main}`) ?? 'ctrl+/'))) return undefined;
      const after = await settleOn({ read: columns, wait: pane.wait }, ({ focus }) => focus === column, briefLooks);
      return after?.[column];
    },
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
