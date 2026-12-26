// @ts-check
// Codex in a herdr pane, as the page drives it. A side conversation — its /btw — is drawn beside the thread it forks, in
// the same terminal: two sessions, each with its column of the screen and its box, the keys going to one of them at a
// time. So a command reads its session's column, and first moves the keys to its box.
import { briefLooks, paneTerminal, settleOn, stepMs, withoutStyles } from './agent-terminal.js';
import { clearCodexDraft } from './codex-box.js';
import { driveCodexBtw } from './codex-btw.js';
import { createCodexPrompts } from './codex-prompt.js';
import { sendLastNow, takeBackLast } from './codex-queue.js';
import { driveCodexRewind } from './codex-rewind.js';
import { codexColumns, codexDialog, codexQueued, showsQueuedQuestion, showsSideConversation, showsSubagent, showsWorking } from './codex-screen.js';
import { answerWhileShown, typeAnswer } from './prompt-box.js';
import { stopByEsc } from './stop.js';

/**
 * @typedef {ReturnType<typeof columnTerminal>} CodexTerminal
 * @typedef {'keys' | 'win32'} SideToggle — how Codex's Ctrl+/ reaches it, moving its keys between the thread and a side
 *   conversation: a key herdr names, or — on Windows, where the key herdr sends does not come through — as Windows Terminal
 *   hands it on, win32-input-mode
 * @typedef {import('./herdr-view.js').AgentPlace} AgentPlace
 */

/**
 * @typedef {object} CodexPanesDeps
 * @property {import('./composer.js').RunHerdr} herdr
 * @property {(sessionId: string) => Promise<AgentPlace>} placeOf — where a Codex session runs
 * @property {((sessionId: string) => Promise<string | undefined>) | undefined} [sideOf] - the side conversation open beside
 *   a thread; without this Codex is taken to open none
 * @property {SideToggle | undefined} [sideToggle] - this computer's own, unless told
 */

/** Ctrl+/ — down, then up — as Windows Terminal hands it to ConPTY: win32-input-mode records of the / key with Ctrl. */
const win32CtrlSlash = '\u001b[191;53;47;1;8;1_\u001b[191;53;47;0;8;1_';

/**
 * @param {CodexPanesDeps} deps
 * @returns {import('./composer.js').ComposedAgent}
 */
export function codexInPanes({ herdr, placeOf, sideOf = async () => undefined, sideToggle = process.platform === 'win32' ? 'win32' : 'keys' }) {
  const prompts = createCodexPrompts();

  /**
   * @param {string} sessionId
   * @param {Extract<AgentPlace, { found: 'pane' }>} place
   * @returns {import('./composer.js').PaneSession}
   */
  function sessionIn(sessionId, { pane, working, column: asSide }) {
    const column = asSide ?? 'main';
    const terminal = columnTerminal(paneTerminal(herdr, pane), column, sideToggle);
    return {
      pane,
      look: async () => seenOn(terminal, await terminal.read(), working),
      // while Codex works Tab queues a prompt: its Enter would put it into the turn under way
      send: (prompt) => focused(terminal, 'asking', () => prompts.send(sessionId, terminal, prompt, working ? 'tab' : 'enter')),
      sendNow: (prompt) => focused(terminal, 'asking', () => (prompt === '' ? sendLastNow(terminal) : prompts.send(sessionId, terminal, prompt, 'enter'))),
      takeBackQueue: (asked) => focused(terminal, 'asking', () => takeBackLast(terminal, asked)),
      clearInput() {
        prompts.forget(sessionId);
        return clearCodexDraft(terminal);
      },
      async btw(question) {
        // one side conversation at a time, and none in another
        if (column === 'side' || (await terminal.columns())?.side !== undefined) return { ok: false, error: 'side-open' };
        return focused(terminal, 'screen-unreadable', () => driveCodexBtw(terminal, { question, beside: () => sideOf(sessionId) }));
      },
      answer: ({ steps, shown }) => focused(terminal, 'no-dialog', () => answerWhileShown(terminal, codexDialog, shown, () => typeAnswer(terminal, steps))),
      ...(column === 'side' ? { archiveSide: () => focused(terminal, 'asking', () => archive(terminal)) } : {}),
      interrupt: () => focused(terminal, 'send-failed', () => stopByEsc(terminal)),
      async rewind({ action, stepsUp, prompt }) {
        // Codex rewinds the conversation alone, its files staying as they are; a side conversation keeps no earlier
        // prompts to go back to
        if (action !== 'conversation' || column === 'side') return { ok: false, error: 'option-not-found' };
        // the keys would interrupt a turn under way
        if (working) return { ok: false, error: 'busy' };
        return focused(terminal, 'busy', () => rewindThread(terminal, { stepsUp, prompt }));
      },
    };
  }

  return {
    async find(sessionId, herdrAnswers) {
      const place = await placeOf(sessionId);
      if (place.found === 'pane') return { kind: 'live', session: sessionIn(sessionId, place) };
      if (place.found === 'none') return undefined;
      return { kind: herdrAnswers ? 'outside-herdr' : 'no-herdr', status: 'idle' };
    },
  };
}

/**
 * The terminal of a Codex pane as one of its two sessions has it: its column of the screen alone, and the keys brought
 * over to its box. A text of several lines is pasted, for its line breaks to arrive as text together.
 * @param {import('./agent-terminal.js').PaneTerminal} pane
 * @param {'main' | 'side'} column — the thread's, or the side conversation's beside it
 * @param {SideToggle} toggle
 */
function columnTerminal(pane, column, toggle) {
  const columns = async () => {
    const styled = await pane.styled();
    return styled === undefined ? undefined : codexColumns(withoutStyles(styled));
  };
  /** @param {string} key — the one Codex names for it */
  const switchKeys = (key) => (key === 'ctrl+/' && toggle === 'win32' ? pane.type(win32CtrlSlash) : pane.keys(key));
  return {
    ...pane,
    column,
    columns,
    read: async () => (await columns())?.[column],
    /** @param {string} text */
    text: (text) => (text.includes('\n') ? pane.paste(text) : pane.type(text)),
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
      const named = /(\S+) to switch|(\S+) for side/.exec(`${now.side}\n${now.main}`)?.slice(1).find((name) => name !== undefined);
      if (!(await switchKeys(named ?? 'ctrl+/'))) return undefined;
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
 * Shift+Left has opened it — where the keys go to this column. They are not brought over for that: the page looks every few
 * seconds, and someone may be typing in the other one.
 * @param {CodexTerminal} terminal
 * @param {string | undefined} screen
 * @param {boolean} working — as herdr tells of the pane
 * @returns {import('./composer.js').Look}
 */
function seenOn(terminal, screen, working) {
  if (screen === undefined) return { status: working ? 'busy' : 'idle', dialog: undefined, queued: [] };
  const seen = { status: statusOn(screen, terminal.column, working), dialog: codexDialog(screen), queued: codexQueued(screen) };
  if (!showsQueuedQuestion(screen)) return seen;
  return {
    ...seen,
    async openQuestion() {
      // looked at afresh: a command may have gone before
      const now = await terminal.columns();
      if (now?.focus !== terminal.column || !showsQueuedQuestion(now[terminal.column] ?? '')) return seen;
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
 * The thread rewound through Codex's backtrack; a sub-agent's thread, in its place, is not.
 * @param {CodexTerminal} terminal
 * @param {{ stepsUp: number, prompt: string }} to
 * @returns {Promise<import('./composer.js').RewindReply>}
 */
async function rewindThread(terminal, to) {
  const screen = await terminal.read();
  if (screen !== undefined && showsSubagent(screen)) return { ok: false, error: 'subagent' };
  return driveCodexRewind(terminal, to);
}

/**
 * The side conversation archived, as Codex archives it: Ctrl+C in it, and Archive answered to what Codex asks then; its
 * pane shows the thread alone once it is done.
 * @param {CodexTerminal} terminal
 * @returns {Promise<import('../public/model/composer.js').ArchiveReply>}
 */
async function archive(terminal) {
  if (!(await terminal.keys('ctrl+c'))) return { ok: false, error: 'send-failed' };
  if ((await settleOn(terminal, (side) => /Archive “.*”\?/.test(side))) === undefined) return { ok: false, error: 'not-taken' };
  if (!(await terminal.keys('right')) || !(await terminal.keys('enter'))) return { ok: false, error: 'send-failed' };
  for (let look = 0; look < briefLooks; look++) {
    const shown = await terminal.columns();
    if (shown !== undefined && shown.side === undefined) return { ok: true };
    await terminal.wait(stepMs);
  }
  return { ok: false, error: 'not-taken' };
}
