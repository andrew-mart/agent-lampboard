// @ts-check
// Prompts from the web page into a live session — Claude Code's, Codex's or Antigravity CLI's (agy) — and the page's other
// commands in its terminal. Here the session is found in its herdr pane, by the agent it is of, its terminal is given one
// command at a time, and the prompts the page sent are remembered. How a command is carried out is each agent's own:
// Claude Code's in claude-terminal.js, Codex's and agy's here.
import { setTimeout as delay } from 'node:timers/promises';
import { paneTerminal, settleOn, settleWhileChanging, squash, stepMs, withoutStyles } from './agent-terminal.js';
import { driveAgyBtw, hasAgyBtwPanel, readAgyBtw, withAgyBtwClosed } from './agy-btw.js';
import { driveAgyRewind } from './agy-rewind.js';
import { agyDialog, agyInputBox, agyQueued } from './agy-screen.js';
import { claudeInPanes } from './claude-terminal.js';
import { driveCodexBtw } from './codex-btw.js';
import { driveCodexRewind } from './codex-rewind.js';
import { codexColumns, codexDialog, codexInputBox, codexQueued, isCodexPlaceholder, showsCodexStartup, showsQueuedQuestion, showsSideConversation, showsSubagent, showsWorking } from './codex-screen.js';
import { succeeded, toTerminalInput } from './herdr.js';
import { answerWhileShown, takeQueueOut, typeAnswer } from './prompt-box.js';
import { stopByEsc } from './stop.js';

/**
 * @typedef {{ ok: true, json: unknown, text: string } | { ok: false, error: string, missing: boolean }} HerdrReply — text:
 *   what herdr printed; missing: herdr is not installed (no such program)
 * @typedef {(args: readonly string[]) => Promise<HerdrReply>} RunHerdr
 * @typedef {import('../public/model/composer.js').LiveState} LiveState — the /api/live contract, shared with the page
 * @typedef {import('../public/model/composer.js').SendOutcome} SendOutcome
 * @typedef {import('../public/model/composer.js').TakeBackOutcome} TakeBackOutcome
 * @typedef {import('../public/model/composer.js').ClearInputOutcome} ClearInputOutcome
 * @typedef {import('../public/model/composer.js').ArchiveReply} ArchiveReply
 * @typedef {import('../public/model/composer.js').StopOutcome} StopReply
 * @typedef {import('../public/model/composer.js').BtwReply} BtwReply
 * @typedef {import('../public/model/dialog.js').Dialog} Dialog
 * @typedef {import('../public/model/dialog.js').DialogReply} DialogReply
 * @typedef {'present' | 'missing' | 'unreachable'} Presence — herdr's: missing — not installed
 * @typedef {'herdr-missing' | 'offline' | 'no-herdr' | 'outside-herdr'} NoPane — why a session has no pane to type into
 * @typedef {{ stepsUp: number, prompt: string, sentAt: number | undefined, action: import('./rewind.js').RewindAction }} RewindRequest
 *   sentAt — when the message was sent, ms: told apart from others of the same words by its age
 * @typedef {import('./rewind.js').RewindOutcome | { ok: false, error: NoPane | 'busy' | 'subagent' }} RewindReply
 * @typedef {{ pane: string, agent: 'codex' | 'agy', status: string, column?: 'side' }} Place — the pane a Codex session runs
 *   in, an agy conversation, busy or not; column — side: a Codex side conversation (/btw), drawn right of its thread in the
 *   thread's pane
 */

/**
 * An agent as the composer reaches its sessions. There is one adapter for each agent, and all that is that agent's own is
 * in it.
 * @typedef {object} ComposedAgent
 * @property {(sessionId: string, herdrAnswers: boolean) => Promise<Found | undefined>} find — where the session runs; none:
 *   it is not this agent's, or it is closed
 */

/**
 * @typedef {{ kind: 'live', session: PaneSession } | { kind: 'no-herdr' | 'outside-herdr', status: string }} Found
 */

/**
 * A session in its herdr pane: the page's commands, as its agent carries them out. The composer sees to their order; a
 * command the session has not is left out, and the composer refuses it.
 * @typedef {object} PaneSession
 * @property {string} pane
 * @property {() => Promise<Look>} look
 * @property {(prompt: string) => Promise<import('./prompt-box.js').Sent & { picker?: true }>} send — queued by the agent
 *   while it works; picker: the text opened a picker of the agent's, it was no prompt
 * @property {(prompt: string) => Promise<import('./prompt-box.js').Sent>} sendNow — into the turn under way; an empty one:
 *   what waits in the agent's queue goes there
 * @property {(asked: QueueAsked) => Promise<TakeBackOutcome>} takeBackQueue
 * @property {() => Promise<ClearInputOutcome>} clearInput
 * @property {(question: string) => Promise<BtwReply>} btw
 * @property {(question: string) => Promise<BtwReply>} [resumeBtw] - the answer read off the panel open for the question
 * @property {(answer: DialogAnswer) => Promise<DialogReply>} answer
 * @property {() => Promise<ArchiveReply>} [archiveSide]
 * @property {(sent: readonly string[]) => Promise<import('./stop.js').StopOutcome>} interrupt — sent: the prompts the page
 *   sent the session, the latest last
 * @property {(request: RewindRequest) => Promise<RewindReply>} rewind
 */

/**
 * @typedef {object} Look — what a session's terminal shows
 * @property {string} status — busy, idle; or why no prompt goes there now: subagent, side
 * @property {Dialog | undefined} dialog — what the agent asks
 * @property {readonly string[]} queued — what waits in its queue, when nothing but its screen tells it
 * @property {() => Promise<Look>} [openQuestion] - a question the agent keeps out of sight until it is opened with keys:
 *   opens it
 *
 * @typedef {{ sent: readonly string[], offered: string | undefined }} QueueAsked — sent: the prompts the page sent the
 *   session, the latest last; offered: the message the page offered to edit, where it is one
 * @typedef {{ steps: readonly import('../public/model/dialog.js').DialogStep[], shown: string, messages: () => Promise<readonly string[]> }} DialogAnswer
 *   — shown: the options the page showed (dialogPrint): the keys go only while the terminal shows them; messages: those the
 *   rewind menu lists, whole, as the transcript has them — read only when an answer puts one back
 */

const presenceTtlMs = 30_000;
/** Backspaces sent to herdr at once, taking back a prompt Codex did not take. */
const eraseChunk = 100;
/** How many times a box is erased before it is let be. */
const clearTries = 3;
/** How many Enters a prompt is sent with at most, and the looks at the box after each for it to let the prompt go. */
const enterTries = 3;
const enterLooks = 8;
/** Ctrl+/ — down, then up — as Windows Terminal hands it to ConPTY: win32-input-mode records of the / key with Ctrl. */
const win32CtrlSlash = '\u001b[191;53;47;1;8;1_\u001b[191;53;47;0;8;1_';
/** Codex briefly treats Enter as a newline even after a pasted draft has appeared on screen. */
const codexPasteRestMs = 220;
/** How long the page can resume a paste that stopped before the submit key. */
const codexRetryMs = 120_000;
/**
 * The looks at the box for a prompt typed to show there: while the box keeps changing the prompt is still coming — agy
 * takes a long one a few characters at a time, tens of seconds on Windows — and the wait goes on, at most some minutes;
 * the box standing still this many looks — some seconds: an agent short of memory draws what it was typed that late —
 * the prompt went elsewhere.
 */
const typedLooks = { still: 60, most: 1200 };
/** How many of the latest prompts sent from the page are kept per session: Esc gives back the one Claude had not started on. */
const keptPrompts = 5;

/**
 * @typedef {object} ComposerDeps
 * @property {() => Promise<readonly unknown[]>} readRecords — contents of ~/.claude/sessions/*.json
 * @property {RunHerdr} herdr — runs the herdr CLI with arguments
 * @property {(sessionId: string) => Promise<import('./herdr-view.js').AgentPlace>} codexPlace — where a Codex session runs
 * @property {(sessionId: string) => Promise<string | undefined>} [codexSideOf] - the side conversation open beside a Codex
 *   thread
 * @property {'keys' | 'win32'} [codexSideToggle] - how Codex's Ctrl+/ reaches it, moving its keys between the thread and a
 *   side conversation: a key herdr names, or — on Windows, where the key herdr sends does not come through — as Windows
 *   Terminal hands it on, win32-input-mode
 * @property {(sessionId: string) => Promise<import('./herdr-view.js').AgentPlace>} [agyPlace] - where agy runs a
 *   conversation; none told: no agy here
 * @property {() => Promise<'queue' | 'send-immediately'>} [agyQueuedMode] - agy's `queuedMessages` setting: what Enter does
 *   while agy works, alt+m doing the opposite
 */

/** @param {ComposerDeps} deps */
export function createComposer({ readRecords, herdr, codexPlace, codexSideOf = async () => undefined, codexSideToggle = process.platform === 'win32' ? 'win32' : 'keys', agyPlace = async () => ({ found: 'none' }), agyQueuedMode = async () => 'queue' }) {
  /** In the order they are asked whose a session is. @type {readonly ComposedAgent[]} */
  const agents = [claudeInPanes({ herdr, readRecords }), { find: findOther }];
  /** Prompts the page typed into each session, newest last. */
  /** @type {Map<string, readonly string[]>} */
  const sentPrompts = new Map();
  /** @type {Map<string, { pane: string, column: 'side' | undefined, draft: string, prefix: string }>} */
  const interruptedPastes = new Map();
  /** The side questions being answered, by session: the page asking again — its request lost — joins the one asked. */
  /** @type {Map<string, { question: string, reply: Promise<BtwReply> }>} */
  const asidesAnswered = new Map();
  /**
   * What the page does in a session's terminal goes one thing at a time: the keys of a prompt typed while a side
   * panel or the /rewind menu is open would be the panel's or the menu's.
   * @type {Map<string, Promise<unknown>>}
   */
  const turns = new Map();
  /** Incremented each time a viewer-driven turn starts for a session, so liveState detects turns overlapping a screen read. @type {Map<string, number>} */
  const turnSeq = new Map();

  /**
   * The action once the session's terminal is done with the ones before it.
   * @template T
   * @param {string} sessionId
   * @param {() => Promise<T>} action
   * @returns {Promise<T>}
   */
  function inTurn(sessionId, action) {
    turnSeq.set(sessionId, (turnSeq.get(sessionId) ?? 0) + 1);
    const done = (turns.get(sessionId) ?? Promise.resolve()).then(action);
    const settled = done.catch(() => undefined);
    turns.set(sessionId, settled);
    void settled.then(() => {
      if (turns.get(sessionId) === settled) turns.delete(sessionId);
    });
    return done;
  }

  /** Whether herdr is installed is cached briefly: the page asks about the session every few seconds. */
  /** @type {{ at: number, presence: Presence } | undefined} */
  let presenceCache;

  /** @returns {Promise<Presence>} */
  async function herdrPresence() {
    if (presenceCache !== undefined && Date.now() - presenceCache.at < presenceTtlMs) return presenceCache.presence;
    const presence = presenceIn(await herdr(['pane', 'list']));
    presenceCache = { at: Date.now(), presence };
    return presence;
  }

  /**
   * Where the session is: without herdr it cannot be written to at all (and no input box is needed); one no agent has open
   * is not running.
   * @param {string} sessionId
   * @returns {Promise<Found | { kind: 'herdr-missing' | 'offline' }>}
   */
  async function locate(sessionId) {
    const presence = await herdrPresence();
    if (presence === 'missing') return { kind: 'herdr-missing' };
    for (const agent of agents) {
      const found = await agent.find(sessionId, presence === 'present');
      if (found !== undefined) return found;
    }
    return { kind: 'offline' };
  }

  /**
   * A command in the session's terminal, in its turn; refused when the session has no pane to carry it out in.
   * @template T
   * @param {string} sessionId
   * @param {(session: PaneSession) => Promise<T>} command
   * @returns {Promise<T | { ok: false, error: NoPane }>}
   */
  function drive(sessionId, command) {
    return inTurn(sessionId, async () => {
      const where = await locate(sessionId);
      return where.kind === 'live' ? command(where.session) : { ok: false, error: where.kind };
    });
  }

  /** @param {string} sessionId */
  const sentTo = (sessionId) => sentPrompts.get(sessionId) ?? [];
  /** @param {string} sessionId @param {string} prompt */
  const remember = (sessionId, prompt) => sentPrompts.set(sessionId, [...sentTo(sessionId), prompt].slice(-keptPrompts));

  /**
   * Keystrokes in order; if herdr refuses, the pane may have closed — forget it and report an error.
   * @param {Place} place
   * @param {readonly (readonly [string, string])[]} strokes — [herdr pane command, argument]
   * @returns {Promise<SendOutcome>}
   */
  async function press(place, strokes) {
    for (const [command, argument] of strokes) {
      if (!succeeded(await herdr(['pane', command, place.pane, argument]))) {
        return { ok: false, error: 'send-failed' };
      }
    }
    return { ok: true, pane: place.pane };
  }

  /**
   * The text typed into the session's prompt box, and a wait until the box shows it. A long text comes into Claude Code
   * — and Codex — as a paste, and a key that comes while it is still being pasted joins it — Enter as a line break, and
   * nothing is sent; agy takes it a few characters at a time. The wait goes on while the box keeps changing; once it
   * has stood still a few seconds the next key goes anyway — unless the text was to land in a box in view and never
   * showed there: it went to something over the box, and the prompt is not typed.
   * @param {Place} place
   * @param {string} input
   * @param {'required' | 'hoped'} landing — required: the box was in view before the text was typed
   * @returns {Promise<SendOutcome>}
   */
  async function typeIn(place, input, landing) {
    const typed = await press(place, [[textCommand(place.agent, input), input]]);
    if (!typed.ok) return typed;
    const landed = await settleWhileChanging(
      terminalOf(place),
      (screen) => place.agent === 'codex' ? holdsTyped(codexInputBox(screen), input) : showsTyped(boxOf(place.agent, screen), input),
      (screen) => boxOf(place.agent, screen),
      typedLooks,
    );
    if (landed !== undefined || landing === 'hoped') return typed;
    // what the box showed instead, for the server's log: a dialog over it, or an agent slower still
    const seen = await terminalOf(place).read();
    console.warn(`text typed into pane ${place.pane} never showed in its box; its screen ends with:\n${(seen ?? '').split('\n').slice(-12).join('\n')}`);
    return { ok: false, error: 'not-typed' };
  }

  /**
   * A prompt into Codex's box and in with the key — Enter, or Tab to queue it — once Codex can take it: not while it asks
   * something — a picker's chosen option would take the Enter — nor while its terminal shows a sub-agent's thread, whose
   * input its parent controls, or a side conversation, which would take the prompt for a follow-up question. The prompt is looked for in the box after: one Codex did not take is taken back out, not
   * left there to be joined by the next one.
   * @param {string} sessionId
   * @param {Place} place
   * @param {string} input
   * @param {'enter' | 'tab'} key
   * @returns {Promise<SendOutcome>}
   */
  async function sendToCodex(sessionId, place, input, key) {
    if (!(await focusColumn(place))) return { ok: false, error: 'asking' };
    const terminal = terminalOf(place);
    // a screen Codex is drawing anew shows no box for a moment
    const screen = (await settleOn(terminal, (now) => codexInputBox(now) !== undefined && !showsCodexStartup(now))) ?? (await terminal.read());
    const box = screen === undefined ? undefined : codexInputBox(screen);
    if (screen === undefined || box === undefined) return { ok: false, error: 'asking' };
    if (showsSubagent(screen)) return { ok: false, error: 'subagent' };
    if (place.column !== 'side' && showsSideConversation(screen)) return { ok: false, error: 'side' };
    // A trailing skill opens the suggestion list, which takes Enter or Tab for insertion.
    // End the token before pressing the submit key. Only the terminal needs this space.
    const draft = /(?:^|\s)\$[a-z0-9_-]+(?::[a-z0-9_-]+)*$/i.test(input) ? input + ' ' : input;
    const rest = takeCodexRemainder(sessionId, place, box, draft);
    if (rest === undefined) return { ok: false, error: 'box-not-empty' };
    if (rest !== '') {
      const typed = await typeIn(place, rest, 'hoped');
      if (!typed.ok) return typed;
      await delay(codexPasteRestMs);
    }
    const visible = await readCodexDraft(terminal, draft);
    if (visible === undefined || isCodexPlaceholder(visible) || visible === '') return { ok: false, error: 'not-typed' };
    if (rest !== '' && input.startsWith(visible) && visible.length < input.length) {
      rememberInterruptedPaste(sessionId, place, draft, visible);
      return { ok: false, error: 'partial-draft' };
    }
    if (!matchesCodexDraft(visible, draft)) return { ok: false, error: 'box-not-empty' };
    const sent = await press(place, [['send-keys', key]]);
    if (!sent.ok) return sent;
    if (await codexTook(terminal, input)) return sent;
    return removeRefusedCodexDraft(terminal, draft);
  }

  /**
   * Consume the previous attempt once. A matching prefix alone might be someone typing in
   * the terminal. Resume only a paste we saw stop here, before we pressed a submit key.
   * @param {string} sessionId
   * @param {Place} place
   * @param {string} box
   * @param {string} draft
   * @returns {string | undefined} Empty for a complete draft, undefined for a conflict.
   */
  function takeCodexRemainder(sessionId, place, box, draft) {
    const previous = interruptedPastes.get(sessionId);
    interruptedPastes.delete(sessionId);
    if (box === '' || isCodexPlaceholder(box)) return draft;
    if (squash(box) !== '' && squash(box) === squash(draft)) return '';
    if (previous?.pane === place.pane && previous.column === place.column && previous.draft === draft && previous.prefix === box) return draft.slice(box.length);
    // Older failed sends could leave the first letter in the terminal.
    if (/^\p{L}$/u.test(box) && draft.startsWith(box)) return draft.slice(box.length);
    return undefined;
  }

  /**
   * @param {string} sessionId
   * @param {Place} place
   * @param {string} draft
   * @param {string} prefix
   */
  function rememberInterruptedPaste(sessionId, place, draft, prefix) {
    const partial = { pane: place.pane, column: place.column, draft, prefix };
    interruptedPastes.set(sessionId, partial);
    setTimeout(() => {
      if (interruptedPastes.get(sessionId) === partial) interruptedPastes.delete(sessionId);
    }, codexRetryMs).unref();
  }

  /**
   * Codex can redraw just the beginning even after showing the whole paste. Give it time to
   * finish drawing. Stop at once if the box shows text outside the draft.
   * @param {import('./agent-terminal.js').Terminal} terminal
   * @param {string} draft
   */
  async function readCodexDraft(terminal, draft) {
    const screen = await settleOn(terminal, (now) => {
      const current = codexInputBox(now);
      if (current === undefined || isCodexPlaceholder(current) || current === '') return false;
      return matchesCodexDraft(current, draft) || !squash(draft).startsWith(squash(current));
    });
    const ready = screen ?? (await terminal.read());
    return ready === undefined ? undefined : codexInputBox(ready);
  }

  /**
   * A Codex pane's screen as the thread and the side conversation drawn beside it (codex-screen.js); none unread.
   * @param {string} pane
   */
  async function columnsOf(pane) {
    const styled = await paneTerminal(herdr, pane).styled();
    return styled === undefined ? undefined : codexColumns(withoutStyles(styled));
  }

  /**
   * Codex's keys moved to the box of the place's thread — or of its side conversation — where Codex draws a side
   * conversation beside the thread and the keys go to the other: Ctrl+/ — or the key Codex names for it — and a wait for
   * Codex to draw its rules about that box. A screen with no side conversation takes the thread's keys as it is.
   * @param {Place} place
   * @returns {Promise<string | undefined>} — the column that will receive the keys
   */
  async function focusCodexScreen(place) {
    const read = () => columnsOf(place.pane);
    const wanted = place.column ?? 'main';
    const now = await read();
    if (now === undefined) return undefined;
    if (now.side === undefined) return wanted === 'main' ? now.main : undefined;
    if (now.focus === wanted) return now[wanted];
    const key = /(\S+) to switch|(\S+) for side/.exec(`${now.side}\n${now.main}`)?.slice(1).find((name) => name !== undefined) ?? 'ctrl+/';
    const pressed = key === 'ctrl+/' && codexSideToggle === 'win32' ? await herdr(['pane', 'send-text', place.pane, win32CtrlSlash]) : await herdr(['pane', 'send-keys', place.pane, key]);
    if (!succeeded(pressed)) return undefined;
    for (let look = 0; look < enterLooks; look++) {
      const after = await read();
      if (after?.focus === wanted) return after[wanted];
      await delay(stepMs);
    }
    return undefined;
  }

  /** @param {Place} place */
  async function focusColumn(place) {
    return (await focusCodexScreen(place)) !== undefined;
  }

  /**
   * @param {import('./agent-terminal.js').Terminal} terminal
   * @param {string} input
   */
  async function codexTook(terminal, input) {
    // A redraw can briefly show only the first line of a draft that Codex still holds.
    // Its empty prompt is conclusive. Otherwise require a second reading after the text disappears.
    let absent = false;
    const taken = await settleOn(terminal, (now) => {
      const left = codexInputBox(now);
      if (isCodexPlaceholder(left)) return true;
      const before = absent;
      absent = !holdsTyped(left, input);
      return before && absent;
    });
    return taken !== undefined;
  }

  /**
   * @param {import('./agent-terminal.js').Terminal} terminal
   * @param {string} draft
   * @returns {Promise<SendOutcome>}
   */
  async function removeRefusedCodexDraft(terminal, draft) {
    await takeOut(terminal, codexInputBox((await terminal.read()) ?? ''), draft);
    // Backspaces reach a busy terminal in batches. Keep waiting while the box is still changing.
    const empty = await settleWhileChanging(
      terminal,
      (now) => {
        const left = codexInputBox(now);
        return isCodexPlaceholder(left) || left === '';
      },
      codexInputBox,
      { still: enterLooks, most: typedLooks.most },
    );
    return { ok: false, error: empty === undefined ? 'not-sent' : 'not-taken' };
  }

  /**
   * Shift+Left returns only the last follow-up. Wait for it to leave the queue and appear in the
   * empty prompt before moving it to the page. No submit key belongs to this operation.
   * @param {Place} place
   * @param {string | undefined} shown
   * @param {readonly string[]} sent
   * @returns {Promise<TakeBackOutcome>}
   */
  async function takeBackCodexQueue(place, shown, sent) {
    if (!(await focusColumn(place))) return { ok: false, error: 'asking' };
    const terminal = terminalOf(place);
    const screen = await terminal.read();
    const box = screen === undefined ? undefined : codexInputBox(screen);
    if (screen === undefined || box === undefined || showsQueuedQuestion(screen)) return { ok: false, error: 'asking' };
    if (showsSubagent(screen)) return { ok: false, error: 'subagent' };
    if (place.column !== 'side' && showsSideConversation(screen)) return { ok: false, error: 'side' };
    if (box !== '' && !isCodexPlaceholder(box)) return { ok: false, error: 'box-not-empty' };
    const queue = codexQueued(screen);
    const last = queue.at(-1);
    if (last === undefined) return { ok: false, error: 'empty' };
    if (shown !== undefined && last !== shown) return { ok: false, error: 'queue-changed' };
    if (/\[Pasted (?:text|Content) \d+ chars\]/.test(last)) return { ok: false, error: 'not-taken' };
    const taken = await press(place, [['send-keys', 'shift+left']]);
    if (!taken.ok) return taken;
    const recalled = await readRecalledCodexPrompt(terminal, last, queue.length - 1);
    if (recalled === undefined) return { ok: false, error: 'not-taken' };
    // Undo soft wraps only when the whole recalled prompt agrees with one the page actually sent.
    const words = codexQueueWords(recalled);
    const text = sent.findLast((prompt) => codexQueueWords(prompt) === words) ?? recalled;
    const cleared = await clearRecalledCodexPrompt(terminal, recalled, text);
    return cleared ? { ok: true, text } : { ok: false, error: 'box-not-cleared' };
  }

  /**
   * Reading the same prompt twice keeps a partial redraw or a terminal edit out of the page's box.
   * @param {import('./agent-terminal.js').Terminal} terminal
   * @param {string} preview
   * @param {number} remaining
   */
  async function readRecalledCodexPrompt(terminal, preview, remaining) {
    /** @type {string | undefined} */
    let previous;
    const back = await settleOn(terminal, (now) => {
      const current = codexInputBox(now);
      const stable = current === previous;
      previous = current;
      return stable && current !== undefined && matchesCodexPreview(current, preview) && codexQueued(now).length === remaining;
    });
    return back === undefined ? undefined : codexInputBox(back);
  }

  /**
   * Backspacing a long prompt can take several seconds. Ctrl+U removes the preceding text on
   * this line or the line break at its start. Soft wraps can only overestimate the key count.
   * @param {import('./agent-terminal.js').Terminal} terminal
   * @param {string} recalled
   * @param {string} text
   */
  async function clearRecalledCodexPrompt(terminal, recalled, text) {
    if (recalled.length > eraseChunk) {
      await terminal.keys(...lineEraseKeys(recalled, 'ctrl+u'));
    } else await takeOut(terminal, recalled, text);
    const empty = await settleOn(terminal, (now) => {
      const left = codexInputBox(now);
      return isCodexPlaceholder(left) || left === '';
    });
    return empty !== undefined;
  }

  /**
   * The message Codex queued last put into its turn under way, not left for the turn's end: Codex takes it back into its
   * box — shift+← — and Enter puts it in. Nothing queued — nothing to send.
   * @param {Place} place
   * @returns {Promise<SendOutcome>}
   */
  async function sendQueuedToCodexNow(place) {
    if (!(await focusColumn(place))) return { ok: false, error: 'asking' };
    const terminal = terminalOf(place);
    const screen = await terminal.read();
    const last = screen === undefined ? undefined : codexQueued(screen).at(-1);
    if (last === undefined) return { ok: false, error: 'empty' };
    const taken = await press(place, [['send-keys', 'shift+left']]);
    if (!taken.ok) return taken;
    const back = await settleOn(terminal, (now) => holdsTyped(codexInputBox(now), last));
    if (back === undefined) return { ok: false, error: 'not-typed' };
    const sent = await press(place, [['send-keys', 'enter']]);
    if (!sent.ok) return sent;
    const letGo = await settleOn(terminal, (now) => !holdsTyped(codexInputBox(now), last));
    return letGo === undefined ? { ok: false, error: 'not-taken' } : sent;
  }

  /**
   * A prompt Codex did not take, taken back out of its box: a long paste's mark — whole at one key, or the rest of it
   * key by key — or the prompt as typed, its end at the box's end — a long one scrolls the box, its start out of sight.
   * @param {import('./agent-terminal.js').Terminal} terminal
   * @param {string | undefined} box — what Codex's box shows
   * @param {string} input
   */
  async function takeOut(terminal, box, input) {
    if (box === undefined || !matchesCodexDraft(box, input)) return;
    // Enter can become a newline during paste. Remove that extra character first, including after a paste marker.
    if (box.endsWith('\n')) {
      if (!(await terminal.keys('backspace'))) return;
      box = box.slice(0, -1);
    }
    const paste = /\[Pasted Content \d+ chars\]$/.exec(box);
    if (paste !== null) {
      await terminal.keys('backspace');
      const left = codexInputBox((await terminal.read()) ?? '');
      if (left !== undefined && /\[Pasted Content \d+ chars$/.test(left)) await erase(terminal, [...paste[0]].length - 1);
      return;
    }
    await erase(terminal, [...input].length);
  }

  /**
   * Erase characters in bounded batches.
   * @param {import('./agent-terminal.js').Terminal} terminal
   * @param {number} count
   * @param {'backspace' | 'delete'} [key]
   */
  async function erase(terminal, count, key = 'backspace') {
    const keys = Array.from({ length: count }, () => key);
    for (let at = 0; at < keys.length; at += eraseChunk) {
      if (!(await terminal.keys(...keys.slice(at, at + eraseChunk)))) return false;
    }
    return true;
  }

  /**
   * The terminal cursor may be in the middle of the draft. Never press a submit or cancel key.
   * @param {'codex' | 'agy'} agent
   * @param {import('./agent-terminal.js').Terminal} terminal
   * @param {string} box
   */
  async function eraseInput(agent, terminal, box) {
    if (agent === 'codex') return terminal.keys(...lineEraseKeys(box, 'ctrl+u'), ...lineEraseKeys(box, 'ctrl+k'));
    const length = [...box].length;
    return (await erase(terminal, length)) && erase(terminal, length, 'delete');
  }

  /**
   * Only a scroll marker permits another pass over newly exposed lines. On each pass check
   * the focused prompt twice, and stop if a dialog or a new edit takes its place.
   * @param {Place} place
   * @returns {Promise<import('../public/model/composer.js').ClearInputOutcome>}
   */
  async function clearTerminalInput(place) {
    const terminal = terminalOf(place);
    const read = () => place.agent === 'codex' ? focusCodexScreen(place) : terminal.read();
    for (let pass = 0; pass < clearTries; pass++) {
      const draft = editableInput(place, await read());
      if (!draft.ok) return draft;
      if (draft.box === '') return { ok: true, cleared: pass > 0 };
      await delay(stepMs);
      const check = editableInput(place, await read());
      if (!check.ok) return check;
      if (check.box !== draft.box) return { ok: false, error: 'input-changed' };
      if (!(await eraseInput(place.agent, terminal, draft.box))) return { ok: false, error: 'send-failed' };
      const scrolled = place.agent === 'codex' && / {2,}[↑↓]$/m.test(draft.box);
      const empty = await settleWhileChanging(terminal, (now) => {
        const left = editableInput(place, now);
        return left.ok && left.box === '';
      }, (now) => boxOf(place.agent, now), { still: scrolled ? 4 : enterLooks, most: 40 });
      if (empty !== undefined) return { ok: true, cleared: true };
      if (!scrolled) break;
    }
    return { ok: false, error: 'box-not-cleared' };
  }

  /**
   * Which key submits agy's prompt box: Enter when idle; while agy works, Enter follows agy's `queuedMessages` setting
   * ("queue" by default) and alt+m does the opposite — sending immediately in queue mode, or queueing in
   * send-immediately mode.
   * @param {Place} place
   * @param {'queued' | 'now'} when
   * @returns {Promise<'enter' | 'alt+m'>}
   */
  async function agySubmitKey(place, when) {
    if (place.status !== 'busy') return 'enter';
    const mode = await agyQueuedMode().catch(() => /** @type {const} */ ('queue'));
    return (mode === 'send-immediately') === (when === 'now') ? 'enter' : 'alt+m';
  }

  /**
   * A prompt into agy's box, then Enter (or alt+m for agy's opposite queued-messages mode) — while agy works, Enter
   * queues by default and alt+m sends immediately into the active turn. Not while agy asks something in the box's
   * place: the keys would answer it.
   * @param {Place} place
   * @param {string} input
   * @param {'enter' | 'alt+m'} key
   * @returns {Promise<SendOutcome>}
   */
  async function sendToAgy(place, input, key = 'enter') {
    const terminal = terminalOf(place);
    await withAgyBtwClosed(terminal);
    // a screen agy is drawing anew shows no box for a moment
    const screen = await settleOn(terminal, (now) => agyInputBox(now) !== undefined);
    if (screen === undefined) {
      // what stood in the box's place, for the server's log: a dialog of agy's, or a screen the viewer reads amiss
      const seen = await terminal.read();
      console.warn(`agy's box not found in pane ${place.pane}; its screen ends with:\n${(seen ?? '').split('\n').slice(-12).join('\n')}`);
      return { ok: false, error: 'asking' };
    }
    const typed = await typeIn(place, input, 'required');
    return typed.ok ? enterUntilTaken(place, input, key) : typed;
  }

  /**
   * Messages waiting in agy's queue flushed immediately into its active turn: alt+m on an empty box sends all queued
   * messages in order (`⎿  Sending to agent...`). Nothing queued — nothing to send.
   * @param {Place} place
   * @returns {Promise<SendOutcome>}
   */
  async function sendQueuedToAgyNow(place) {
    const terminal = terminalOf(place);
    const screen = await terminal.read();
    if (screen === undefined || agyInputBox(screen) === undefined) return { ok: false, error: 'asking' };
    if (agyQueued(screen).length === 0) return { ok: false, error: 'empty' };
    for (let tries = 0; tries < enterTries; tries++) {
      const sent = await press(place, [['send-keys', 'alt+m']]);
      if (!sent.ok) return sent;
      const flushed = await settleOn(terminal, (now) => agyQueued(now).length === 0, enterLooks);
      if (flushed !== undefined) return sent;
    }
    return { ok: false, error: 'not-sent' };
  }

  /**
   * Submit key for the prompt in the box — Claude Code's, agy's — again while the box holds it: an Enter right after a
   * long paste Claude Code may take for none. The box letting the prompt go — sent, or queued — is the prompt sent;
   * still holding it after a few, it is not, and the page is told: the terminal has it.
   * @param {Place} place
   * @param {string} input
   * @param {'enter' | 'alt+m'} [key]
   * @returns {Promise<SendOutcome>}
   */
  async function enterUntilTaken(place, input, key = 'enter') {
    const terminal = terminalOf(place);
    for (let tries = 0; tries < enterTries; tries++) {
      const sent = await press(place, [['send-keys', key]]);
      if (!sent.ok) return sent;
      const letGo = await settleOn(terminal, (screen) => !holdsTyped(boxOf(place.agent, screen), input), enterLooks);
      if (letGo !== undefined) return sent;
    }
    return { ok: false, error: 'not-sent' };
  }

  /**
   * The session's terminal: what its screen shows, keys and text typed into it.
   * @param {{ pane: string, agent: 'codex' | 'agy', column?: 'side' }} place — its pane, whose terminal it is, and in Codex's the column read
   * @returns {import('./agent-terminal.js').PaneTerminal & import('./agent-terminal.js').Terminal}
   */
  function terminalOf({ pane, agent, column }) {
    const terminal = paneTerminal(herdr, pane);
    return {
      ...terminal,
      read: async () => {
        // agy's screen read as its last lines, as herdr reads them to tell agents apart: with its pane scrolled up in
        // herdr what is in view leaves its box out
        const screen = agent === 'agy' ? await terminal.lastLines() : await terminal.styled();
        if (screen === undefined) return undefined;
        if (agent !== 'codex') return withoutStyles(screen);
        // Codex's side conversation is drawn right of its thread: each reads its own column
        const columns = codexColumns(withoutStyles(screen));
        return column === 'side' ? columns.side : columns.main;
      },
      text: terminal.type,
    };
  }

  /**
   * What a Codex session's screen shows, an agy conversation's; a question Codex keeps in its queue is opened with
   * Shift+Left.
   * @param {Place} place
   * @param {string | undefined} screen
   * @returns {Look}
   */
  function lookOf(place, screen) {
    if (screen === undefined) return { status: place.status, dialog: undefined, queued: [] };
    if (place.agent === 'agy') return { status: place.status, dialog: agyDialog(screen), queued: agyQueued(screen) };
    const look = { status: codexStatus(place, screen), dialog: codexDialog(screen), queued: codexQueued(screen) };
    if (!showsQueuedQuestion(screen)) return look;
    return {
      ...look,
      async openQuestion() {
        const terminal = terminalOf(place);
        if (!(await terminal.keys('shift+left'))) return look;
        return lookOf(place, (await settleOn(terminal, (after) => codexDialog(after) !== undefined, enterLooks)) ?? (await terminal.read()) ?? screen);
      },
    };
  }

  /**
   * What waits in agy's queue taken back out of its terminal: ↑ on an empty box puts every queued message into it, a line
   * each. Nothing queued, or a draft in the box: nothing is pressed — ↑ would bring back an old prompt, or move in the
   * draft.
   * @param {Place} place
   * @param {readonly string[]} sent
   * @returns {Promise<TakeBackOutcome>}
   */
  async function takeBackAgyQueue(place, sent) {
    const terminal = terminalOf(place);
    const screen = await terminal.read();
    const box = screen === undefined ? undefined : agyInputBox(screen);
    if (screen === undefined || box === undefined) return { ok: false, error: 'asking' };
    if (box !== '') return { ok: false, error: 'box-not-empty' };
    if (agyQueued(screen).length === 0) return { ok: false, error: 'empty' };
    const pressed = await press(place, [['send-keys', 'up']]);
    if (!pressed.ok) return pressed;
    const back = await settleOn(terminal, (now) => (agyInputBox(now) ?? '') !== '');
    return takeQueueOut(terminal, agyInputBox, { shown: back === undefined ? undefined : agyInputBox(back), sent });
  }

  /**
   * A side conversation of Codex's archived, as Codex archives it: Ctrl+C in it — its keys moved there — and Archive
   * answered to what Codex asks then; its pane shows the thread alone once it is done.
   * @param {Place} place
   * @returns {Promise<ArchiveReply>}
   */
  async function archiveSide(place) {
    if (!(await focusColumn(place))) return { ok: false, error: 'asking' };
    const asked = await press(place, [['send-keys', 'ctrl+c']]);
    if (!asked.ok) return asked;
    const asking = await settleOn(terminalOf(place), (side) => /Archive “.*”\?/.test(side));
    if (asking === undefined) return { ok: false, error: 'not-taken' };
    const archived = await press(place, [['send-keys', 'right'], ['send-keys', 'enter']]);
    if (!archived.ok) return archived;
    for (let look = 0; look < enterLooks; look++) {
      if ((await columnsOf(place.pane))?.side === undefined) return { ok: true };
      await delay(stepMs);
    }
    return { ok: false, error: 'not-taken' };
  }

  /**
   * agy rewound, or Codex: agy with the files changed since, Codex its conversation alone, not from a sub-agent's thread.
   * @param {Place} place
   * @param {RewindRequest} request
   * @returns {Promise<RewindReply>}
   */
  async function rewindIn(place, request) {
    // a side conversation keeps no earlier prompts to go back to: Codex rewinds the thread alone
    if (request.action !== (place.agent === 'agy' ? 'both' : 'conversation') || place.column === 'side') return { ok: false, error: 'option-not-found' };
    if (place.status === 'busy') return { ok: false, error: 'busy' };
    const terminal = terminalOf(place);
    const to = { stepsUp: request.stepsUp, prompt: request.prompt };
    if (place.agent === 'agy') return driveAgyRewind(terminal, to);
    if (!(await focusColumn(place))) return { ok: false, error: 'busy' };
    const screen = await terminal.read();
    if (screen !== undefined && showsSubagent(screen)) return { ok: false, error: 'subagent' };
    return driveCodexRewind(terminal, to);
  }

  /**
   * A Codex session in its pane, an agy conversation.
   * @param {string} sessionId
   * @param {Place} place
   * @returns {PaneSession}
   */
  function sessionOf(sessionId, place) {
    const terminal = terminalOf(place);
    const codex = place.agent === 'codex';
    return {
      pane: place.pane,
      look: async () => lookOf(place, await terminal.read()),
      send: async (input) => (codex ? sendToCodex(sessionId, place, input, place.status === 'busy' ? 'tab' : 'enter') : sendToAgy(place, input, await agySubmitKey(place, 'queued'))),
      async sendNow(input) {
        if (input === '') return codex ? sendQueuedToCodexNow(place) : sendQueuedToAgyNow(place);
        return codex ? sendToCodex(sessionId, place, input, 'enter') : sendToAgy(place, input, await agySubmitKey(place, 'now'));
      },
      takeBackQueue: ({ sent, offered }) => (codex ? takeBackCodexQueue(place, offered, sent) : takeBackAgyQueue(place, sent)),
      clearInput() {
        interruptedPastes.delete(sessionId);
        return clearTerminalInput(place);
      },
      async btw(question) {
        if (!codex) return driveAgyBtw({ ...terminal, text: terminal.paste }, question);
        // Codex answers it in a side conversation of its own (codex-btw.js) — one at a time, none in another
        if (place.column === 'side' || (await columnsOf(place.pane))?.side !== undefined) return { ok: false, error: 'side-open' };
        if (!(await focusColumn(place))) return { ok: false, error: 'screen-unreadable' };
        return driveCodexBtw(terminal, { question, beside: () => codexSideOf(sessionId) });
      },
      ...(codex ? {} : { resumeBtw: (/** @type {string} */ question) => readAgyBtw(terminal, question) }),
      async answer({ steps, shown }) {
        // Codex's keys to the box of the thread — or the side conversation — that asks
        if (codex && !(await focusColumn(place))) return { ok: false, error: 'no-dialog' };
        const typing = { ...terminal, text: (/** @type {string} */ text) => (textCommand(place.agent, text) === 'paste-text' ? terminal.paste(text) : terminal.type(text)) };
        return answerWhileShown(terminal, codex ? codexDialog : agyDialog, shown, () => typeAnswer(typing, steps));
      },
      ...(place.column === 'side' ? { archiveSide: () => archiveSide(place) } : {}),
      async interrupt() {
        if (codex && !(await focusColumn(place))) return { ok: false, error: 'send-failed' };
        return stopByEsc(terminal);
      },
      rewind: (request) => rewindIn(place, request),
    };
  }

  /**
   * Where Codex runs a session, or agy: in a herdr pane, busy while herdr sees its agent at work; open outside herdr.
   * @param {string} sessionId
   * @param {boolean} herdrAnswers
   * @returns {Promise<Found | undefined>}
   */
  async function findOther(sessionId, herdrAnswers) {
    const inAgy = await agyPlace(sessionId);
    const place = inAgy.found === 'none' ? await codexPlace(sessionId) : inAgy;
    if (place.found === 'none') return undefined;
    if (place.found !== 'pane') return { kind: herdrAnswers ? 'outside-herdr' : 'no-herdr', status: 'idle' };
    const agent = place === inAgy ? 'agy' : 'codex';
    return { kind: 'live', session: sessionOf(sessionId, { pane: place.pane, agent, status: place.working ? 'busy' : 'idle', ...(place.column === undefined ? {} : { column: place.column }) }) };
  }

  return {
    /**
     * @param {string} sessionId
     * @returns {Promise<LiveState>}
     */
    async liveState(sessionId) {
      const where = await locate(sessionId);
      if (where.kind !== 'live') return 'status' in where ? { state: where.kind, status: where.status } : { state: where.kind };
      const { session } = where;
      const drivingBefore = turns.has(sessionId);
      const turnBefore = turnSeq.get(sessionId) ?? 0;
      const look = await session.look();
      // While the viewer itself drives the terminal (rewind, /btw, typing, answering), transient panels on screen
      // (such as agy's "Rewind Conversation") belong to that operation — never surface them as a dialog card.
      const driving = drivingBefore || turns.has(sessionId) || (turnSeq.get(sessionId) ?? 0) !== turnBefore;
      const { status, dialog, queued } = driving || look.openQuestion === undefined ? look : await inTurn(sessionId, look.openQuestion);
      return { state: 'live', status, pane: session.pane, dialog: driving ? undefined : dialog, queued };
    },
    /**
     * A prompt into the session: the text into its input box, and in with the key that sends it; an agent at work queues it.
     * @param {string} sessionId
     * @param {string} text
     * @returns {Promise<SendOutcome>}
     */
    async send(sessionId, text) {
      const prompt = toTerminalInput(text);
      if (prompt === '') return { ok: false, error: 'empty' };
      return drive(sessionId, async (session) => {
        const sent = await session.send(prompt);
        if (!sent.ok) return sent;
        if (sent.picker === undefined) remember(sessionId, prompt);
        return { ok: true, pane: session.pane };
      });
    },
    /**
     * A prompt into the session's turn under way, not left in the agent's queue for its end; with none, what waits in the
     * queue goes there instead.
     * @param {string} sessionId
     * @param {string} text — none: the queue goes alone
     * @returns {Promise<SendOutcome>}
     */
    async sendNow(sessionId, text) {
      const prompt = toTerminalInput(text);
      return drive(sessionId, async (session) => {
        const sent = await session.sendNow(prompt);
        if (!sent.ok) return sent;
        if (prompt !== '') remember(sessionId, prompt);
        return { ok: true, pane: session.pane };
      });
    },
    /**
     * Clear the unsent draft in the session's terminal without submitting or interrupting a turn.
     * @param {string} sessionId
     * @returns {Promise<ClearInputOutcome>}
     */
    clearInput: (sessionId) => drive(sessionId, (session) => session.clearInput()),
    /**
     * What waits in the agent's queue taken back out of its terminal for the page's box — to be changed there, or dropped:
     * all of it from Claude Code and agy, the last message alone from Codex; as the page sent the messages, or as the
     * terminal shows them when they were queued there. The turn under way goes on.
     * @param {string} sessionId
     * @param {string} [offered] The Codex follow-up the page offered to edit.
     * @returns {Promise<TakeBackOutcome>}
     */
    takeBackQueue: (sessionId, offered) => drive(sessionId, (session) => session.takeBackQueue({ sent: sentTo(sessionId), offered })),
    /**
     * A side question, as /btw in the session's terminal: the agent answers from the conversation without adding to it.
     * @param {string} sessionId
     * @param {string} question
     * @returns {Promise<BtwReply>}
     */
    async btw(sessionId, question) {
      if (question.trim() === '') return { ok: false, error: 'empty' };
      const reply = drive(sessionId, (session) => session.btw(question));
      asidesAnswered.set(sessionId, { question, reply });
      try {
        return await reply;
      } finally {
        if (asidesAnswered.get(sessionId)?.reply === reply) asidesAnswered.delete(sessionId);
      }
    },
    /**
     * The answer of a side question asked before, the page's request for it lost — the viewer restarted, the network
     * dropped: the question still answered here is joined; else its answer is read off the panel still open for it in the
     * terminal, nothing asked again.
     * @param {string} sessionId
     * @param {string} question
     * @returns {Promise<BtwReply>}
     */
    resumeBtw(sessionId, question) {
      const answering = asidesAnswered.get(sessionId);
      if (answering !== undefined && answering.question === question) return answering.reply;
      return drive(sessionId, async (session) => session.resumeBtw?.(question) ?? { ok: false, error: 'panel-closed' });
    },
    /**
     * An answer to the choice the agent waits for — Claude Code's AskUserQuestion dialog, what Codex asks — typed as the
     * terminal would get it.
     * @param {string} sessionId
     * @param {DialogAnswer['steps']} steps
     * @param {string} shown
     * @param {DialogAnswer['messages']} messages
     * @returns {Promise<DialogReply>}
     */
    answer: (sessionId, steps, shown, messages) => drive(sessionId, (session) => session.answer({ steps, shown, messages })),
    /**
     * A side conversation archived in its terminal.
     * @param {string} sessionId — the side conversation's
     * @returns {Promise<ArchiveReply>}
     */
    archiveSide: (sessionId) => drive(sessionId, async (session) => session.archiveSide?.() ?? { ok: false, error: 'offline' }),
    /**
     * Interrupt the current turn — Esc in the session's terminal. A prompt Claude had not started on comes back, as
     * the page sent it, and leaves the terminal's box.
     * @param {string} sessionId
     * @returns {Promise<StopReply>}
     */
    interrupt: (sessionId) =>
      drive(sessionId, async (session) => {
        const stopped = await session.interrupt(sentTo(sessionId));
        return stopped.ok ? { ok: true, pane: session.pane, prompt: stopped.prompt } : stopped;
      }),
    /**
     * Rewind the session to before a message, by the keys its agent has for it in the terminal; only while it waits for
     * input: they would interrupt a turn in progress.
     * @param {string} sessionId
     * @param {RewindRequest} request
     * @returns {Promise<RewindReply>}
     */
    rewind: (sessionId, request) => drive(sessionId, (session) => session.rewind(request)),
  };
}

/**
 * @param {HerdrReply} reply
 * @returns {Presence}
 */
function presenceIn(reply) {
  if (succeeded(reply)) return 'present';
  return !reply.ok && reply.missing ? 'missing' : 'unreachable';
}

/**
 * Whether the prompt box shows the text typed into it: its end, or the mark Claude Code — or Codex — puts for a paste.
 * No box on the screen — a menu or a dialog is open — there is nothing to wait for.
 * @param {string | undefined} box
 * @param {string} text
 */
function showsTyped(box, text) {
  return box === undefined || /\[Pasted (text|Content)/.test(box) || squash(box).includes(squash(text).slice(-24));
}

/**
 * Use a terminal paste for Codex multiline prompts so the embedded newlines arrive as text together.
 * agy needs a paste even for single lines. Without a socket herdr falls back to typing (herdr.js).
 * @param {'codex' | 'agy'} agent
 * @param {string} text
 * @returns {'send-text' | 'paste-text'}
 */
function textCommand(agent, text) {
  switch (agent) {
    case 'codex':
      return text.includes('\n') ? 'paste-text' : 'send-text';
    case 'agy':
      return 'paste-text';
    default:
      throw new Error(`No such agent in a pane: ${JSON.stringify(agent)}`);
  }
}

/**
 * @param {Place} place
 * @param {string | undefined} screen
 * @returns {{ ok: true, box: string } | { ok: false, error: 'asking' | 'subagent' | 'side' }}
 */
function editableInput(place, screen) {
  if (screen === undefined) return { ok: false, error: 'asking' };
  if (dialogOf(place.agent, screen) !== undefined) return { ok: false, error: 'asking' };
  if (place.agent === 'agy' && hasAgyBtwPanel(screen)) return { ok: false, error: 'asking' };
  if (place.agent === 'codex') {
    if (showsQueuedQuestion(screen)) return { ok: false, error: 'asking' };
    if (showsSubagent(screen)) return { ok: false, error: 'subagent' };
    if (place.column !== 'side' && showsSideConversation(screen)) return { ok: false, error: 'side' };
  }
  const box = boxOf(place.agent, screen);
  if (box === undefined) return { ok: false, error: 'asking' };
  return { ok: true, box: place.agent === 'codex' && isCodexPlaceholder(box) ? '' : box };
}

/**
 * One stroke per nonempty line and one per line break.
 * @param {string} box
 * @param {'ctrl+u' | 'ctrl+k'} key
 */
function lineEraseKeys(box, key) {
  const lines = box.split('\n');
  const strokes = lines.length - 1 + lines.filter((line) => line.length > 0).length;
  return Array.from({ length: strokes }, () => key);
}

/**
 * What the agent asks in its terminal, as its screen shows it.
 * @param {'codex' | 'agy'} agent
 * @param {string} screen
 * @returns {import('../public/model/dialog.js').Dialog | undefined}
 */
function dialogOf(agent, screen) {
  switch (agent) {
    case 'codex':
      return codexDialog(screen);
    case 'agy':
      return agyDialog(screen);
    default:
      throw new Error(`No such agent in a pane: ${JSON.stringify(agent)}`);
  }
}

/**
 * The text in the agent's prompt box, as its screen shows it; none while something takes the box's place.
 * @param {'codex' | 'agy'} agent
 * @param {string} screen
 * @returns {string | undefined}
 */
function boxOf(agent, screen) {
  switch (agent) {
    case 'codex':
      return codexInputBox(screen);
    case 'agy':
      return agyInputBox(screen);
    default:
      throw new Error(`No such agent in a pane: ${JSON.stringify(agent)}`);
  }
}

/**
 * What a Codex session does, as its column of the screen tells: a sub-agent's thread shown, no prompt goes there; the
 * whole screen a side conversation — Codex before it drew one beside the thread — the thread's box waits; a side
 * conversation drawn beside the thread at work while Codex works on its answer there; the thread as herdr tells it.
 * @param {Place} place
 * @param {string} screen — its column
 * @returns {string}
 */
function codexStatus(place, screen) {
  if (showsSubagent(screen)) return 'subagent';
  if (place.column === 'side') return showsWorking(screen) ? 'busy' : 'idle';
  return showsSideConversation(screen) ? 'side' : place.status;
}

/** Keep literal punctuation, including ellipses, across soft wraps. @param {string} text */
function codexQueueWords(text) {
  return text.replace(/\s/g, '');
}

/**
 * Codex shortens long follow-ups in the queue, then restores the full text in the prompt.
 * @param {string} box
 * @param {string} preview
 */
function matchesCodexPreview(box, preview) {
  const expected = codexQueueWords(preview);
  if (expected === '' || isCodexPlaceholder(box)) return false;
  const actual = codexQueueWords(box);
  if (actual === expected) return true;
  return expected.endsWith('…') && expected.length > 1 && actual.length >= expected.length && actual.startsWith(expected.slice(0, -1));
}

/**
 * Before submitting or erasing, check the whole visible draft. Long drafts can scroll off the top
 * or collapse to a paste marker. A short fragment alone cannot identify a longer prompt.
 * @param {string} box
 * @param {string} input
 */
function matchesCodexDraft(box, input) {
  if (/^\[Pasted (?:text|Content) \d+ chars\]$/.test(box.trimEnd())) return true;
  const seen = squash(box);
  const wanted = squash(input);
  return seen === wanted || (seen.length >= 24 && wanted.endsWith(seen));
}

/**
 * Whether Codex's box still holds the prompt typed into it: its end, or the mark Codex puts for a long paste. No box —
 * a dialog over it — it is not there to hold it.
 * @param {string | undefined} box
 * @param {string} text
 */
function holdsTyped(box, text) {
  return box !== undefined && !isCodexPlaceholder(box) && (/\[Pasted (text|Content)/.test(box) || squash(box).includes(squash(text).slice(-24)));
}
