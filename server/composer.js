// @ts-check
// Prompts from the web page into a live Claude Code, Codex or Antigravity CLI (agy) session: find its terminal in herdr
// and type the text there.
//
//   ~/.claude/sessions/<pid>.json  → pid of the process that has the session open (written by Claude Code itself)
//   herdr pane list + process-info → the pane where that process is in the foreground
//   the herdr view                 → the pane a Codex session or an agy conversation runs in (herdr-view.js: codexPlace,
//                                    agyPlace)
//   herdr pane send-text / send-keys → the text and Enter, as if the user typed them
import { setTimeout as delay } from 'node:timers/promises';
import { agyDialog, agyInputBox, agyQueued } from './agy-screen.js';
import { driveAgyBtw, hasAgyBtwPanel, readAgyBtw, withAgyBtwClosed } from './agy-btw.js';
import { driveAgyRewind } from './agy-rewind.js';
import { driveBtw, hasBtwPanel, readBtw, withPanelClosed } from './btw.js';
import { holdsQueued, inputBox, plainScreen, settleOn, settleWhileChanging, settleWithin, squash, stepMs } from './claude-screen.js';
import { driveCodexBtw } from './codex-btw.js';
import { driveCodexRewind } from './codex-rewind.js';
import { codexColumns, codexDialog, codexInputBox, codexQueued, isCodexPlaceholder, showsCodexStartup, showsQueuedQuestion, showsSideConversation, showsSubagent, showsWorking } from './codex-screen.js';
import { choiceDialog } from './dialog.js';
import { claudePaneIds, foregroundPids, succeeded, toTerminalInput } from './herdr.js';
import { latestRecords, processKey } from './registry.js';
import { confirmedMessage, driveRewind, messagePutBackBy, takeBackPrompt } from './rewind.js';
import { dialogPrint } from '../public/model/dialog.js';
import { driveStop } from './stop.js';

/**
 * @typedef {{ ok: true, json: unknown, text: string } | { ok: false, error: string, missing: boolean }} HerdrReply — text: what herdr printed; missing: herdr is not installed (no such program)
 * @typedef {(args: readonly string[]) => Promise<HerdrReply>} RunHerdr
 * @typedef {import('./registry.js').LiveRecord} LiveRecord
 * @typedef {import('../public/model/composer.js').LiveState} LiveState — the /api/live contract, shared with the page
 * @typedef {import('../public/model/composer.js').SendOutcome} SendOutcome
 * @typedef {import('../public/model/composer.js').TakeBackOutcome} TakeBackOutcome
 * @typedef {{ stepsUp: number, prompt: string, sentAt: number | undefined, action: import('./rewind.js').RewindAction }} RewindRequest
 *   sentAt — when the message was sent, ms: told apart from others of the same words by its age
 * @typedef {import('./rewind.js').RewindOutcome | { ok: false, error: 'herdr-missing' | 'offline' | 'no-herdr' | 'outside-herdr' | 'busy' | 'subagent' }} RewindReply
 * @typedef {import('../public/model/composer.js').StopOutcome} StopReply
 * @typedef {import('../public/model/composer.js').BtwReply} BtwReply
 * @typedef {import('../public/model/dialog.js').DialogReply & { rewind?: import('./branch.js').Rewind }} AnswerOutcome The
 *   reply to the page. If the answer rewound the session, `rewind` is what the viewer has to note of it.
 * @typedef {'claude' | 'codex' | 'agy'} PaneAgent — whose session runs in the pane: Claude Code's, Codex's, agy's
 * @typedef {{ pane: string, agent: PaneAgent, status: string, forget: () => void, column?: 'side' }} Place — the pane a session
 *   runs in, whose agent, busy or not; forget: the pane may have closed — look for it again next time; column — side:
 *   a Codex side conversation (/btw), drawn right of its thread in the thread's pane
 * @typedef {{ kind: 'herdr-missing' | 'offline' } | { kind: 'no-herdr' | 'outside-herdr', status: string } | { kind: 'live', place: Place }} Location
 */

const presenceTtlMs = 30_000;
/** Backspaces sent to herdr at once, taking back a prompt Codex did not take. */
const eraseChunk = 100;
/** Backspaces more than the box shows, for the breaks it draws in a long line. */
const eraseMore = 10;
/** How many times a box is erased before it is let be. */
const clearTries = 3;
/** How much of what a terminal showed lately is read for an answer taller than its screen. */
const recentLines = 400;
/** A pause between the keys of an answer to a dialog. */
const answerStepMs = 150;
/** How many of the latest prompts sent from the page are kept per session: Esc gives back the one Claude had not started on. */
const keptPrompts = 5;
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

/**
 * @param {{ readRecords: () => Promise<readonly unknown[]>, herdr: RunHerdr, codexPlace: (sessionId: string) => Promise<import('./herdr-view.js').AgentPlace>, agyPlace?: (sessionId: string) => Promise<import('./herdr-view.js').AgentPlace>, agyQueuedMode?: () => Promise<'queue' | 'send-immediately'>, codexSideToggle?: 'keys' | 'win32', codexSideOf?: (sessionId: string) => Promise<string | undefined> }} deps
 *   readRecords — contents of ~/.claude/sessions/*.json; herdr — runs the herdr CLI with arguments; codexPlace, agyPlace
 *   — where a Codex session runs, an agy conversation; none told — no agy here; agyQueuedMode — agy's `queuedMessages`
 *   setting ("queue" by default, or "send-immediately" where Enter sends immediately and alt+m queues); codexSideToggle
 *   — how Codex's Ctrl+/ reaches it, moving its keys between the thread and a side conversation: a key herdr names, or —
 *   on Windows, where the key herdr sends does not come through — as Windows Terminal hands it on, win32-input-mode;
 *   codexSideOf — the side conversation open beside a Codex thread (herdr-view.js), none told: none
 */
export function createComposer({ readRecords, herdr, codexPlace, agyPlace = async () => ({ found: 'none' }), agyQueuedMode = async () => 'queue', codexSideToggle = process.platform === 'win32' ? 'win32' : 'keys', codexSideOf = async () => undefined }) {
  /**
   * A process's pane does not change while the process is alive: the search across all panes runs only the first time.
   * By its process's key (registry.js): the number goes to another process once it is gone.
   * @type {Map<string, string>}
   */
  const paneByProcess = new Map();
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

  /**
   * @param {LiveRecord} record — the session's process
   * @returns {Promise<{ found: true, pane: string } | { found: false, reason: 'no-herdr' | 'outside-herdr' }>}
   */
  async function paneOf(record) {
    const cached = paneByProcess.get(processKey(record));
    if (cached !== undefined) return { found: true, pane: cached };
    const list = await herdr(['pane', 'list']);
    if (!succeeded(list)) return { found: false, reason: 'no-herdr' };
    for (const pane of claudePaneIds(list.json)) {
      const info = await herdr(['pane', 'process-info', '--pane', pane]);
      if (succeeded(info) && foregroundPids(info.json).includes(record.pid)) {
        paneByProcess.set(processKey(record), pane);
        return { found: true, pane };
      }
    }
    return { found: false, reason: 'outside-herdr' };
  }

  /** Whether herdr is installed is cached briefly: the page asks about the session every few seconds. */
  /** @type {{ at: number, presence: 'present' | 'missing' | 'unreachable' } | undefined} */
  let presenceCache;

  /** @returns {Promise<'present' | 'missing' | 'unreachable'>} */
  async function herdrPresence() {
    if (presenceCache !== undefined && Date.now() - presenceCache.at < presenceTtlMs) return presenceCache.presence;
    const reply = await herdr(['pane', 'list']);
    const presence = succeeded(reply) ? 'present' : !reply.ok && reply.missing ? 'missing' : 'unreachable';
    presenceCache = { at: Date.now(), presence };
    return presence;
  }

  /**
   * Where the session is: without herdr it cannot be written to at all (and no input box is needed); without a process it
   * is not running. A session Claude Code has no record of may be agy's, or Codex's.
   * @param {string} sessionId
   * @returns {Promise<Location>}
   */
  async function locate(sessionId) {
    const presence = await herdrPresence();
    if (presence === 'missing') return { kind: 'herdr-missing' };
    const record = latestRecords(await readRecords()).get(sessionId);
    if (record === undefined) {
      const agy = await agyPlace(sessionId);
      return agy.found === 'none' ? locatedAt(await codexPlace(sessionId), 'codex', presence) : locatedAt(agy, 'agy', presence);
    }
    if (presence === 'unreachable') return { kind: 'no-herdr', status: record.status };
    const place = await paneOf(record);
    if (!place.found) return { kind: place.reason, status: record.status };
    return { kind: 'live', place: { pane: place.pane, agent: 'claude', status: record.status, forget: () => paneByProcess.delete(processKey(record)) } };
  }

  /**
   * A Codex session, an agy conversation: in a herdr pane, busy while herdr sees its agent at work; open outside herdr;
   * or closed.
   * @param {import('./herdr-view.js').AgentPlace} place
   * @param {'codex' | 'agy'} agent
   * @param {'present' | 'unreachable'} presence
   * @returns {Location}
   */
  function locatedAt(place, agent, presence) {
    switch (place.found) {
      case 'pane':
        return { kind: 'live', place: { pane: place.pane, agent, status: place.working ? 'busy' : 'idle', forget: () => undefined, ...(place.column === undefined ? {} : { column: place.column }) } };
      case 'elsewhere':
        return { kind: presence === 'unreachable' ? 'no-herdr' : 'outside-herdr', status: 'idle' };
      case 'none':
        return { kind: 'offline' };
      default:
        throw new Error(`No such place of a ${agent} session: ${JSON.stringify(place)}`);
    }
  }

  /**
   * @param {string} sessionId
   * @returns {Promise<{ ok: true, place: Place } | { ok: false, error: 'herdr-missing' | 'offline' | 'no-herdr' | 'outside-herdr' }>}
   */
  async function target(sessionId) {
    const where = await locate(sessionId);
    return where.kind === 'live' ? { ok: true, place: where.place } : { ok: false, error: where.kind };
  }

  /**
   * Keystrokes in order; if herdr refuses, the pane may have closed — forget it and report an error.
   * @param {Place} place
   * @param {readonly (readonly [string, string])[]} strokes — [herdr pane command, argument]
   * @returns {Promise<SendOutcome>}
   */
  async function press(place, strokes) {
    for (const [command, argument] of strokes) {
      if (!succeeded(await herdr(['pane', command, place.pane, argument]))) {
        place.forget();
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
      (ms) => delay(ms),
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
   * How a prompt for Claude Code is to land in its box: with the box in view, its text must show there — what does not
   * was taken by something over the box, a dialog; a screen with no box made out is typed into as it is.
   * @param {Place} place
   * @returns {Promise<'required' | 'hoped'>} — the side panel left open over the box closed first
   */
  async function claudeLanding(place) {
    const screen = await withPanelClosed(terminalOf(place), (ms) => delay(ms));
    return screen !== undefined && inputBox(screen) !== undefined ? 'required' : 'hoped';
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
    const screen = (await settleOn(terminal, (ms) => delay(ms), (now) => codexInputBox(now) !== undefined && !showsCodexStartup(now))) ?? (await terminal.read());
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
   * @param {import('./claude-screen.js').Terminal} terminal
   * @param {string} draft
   */
  async function readCodexDraft(terminal, draft) {
    const screen = await settleOn(terminal, (ms) => delay(ms), (now) => {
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
    const reply = await herdr(['pane', 'read', pane, '--source', 'visible', '--format', 'ansi']);
    return reply.ok ? codexColumns(plainScreen(reply.text)) : undefined;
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
   * @param {import('./claude-screen.js').Terminal} terminal
   * @param {string} input
   */
  async function codexTook(terminal, input) {
    // A redraw can briefly show only the first line of a draft that Codex still holds.
    // Its empty prompt is conclusive. Otherwise require a second reading after the text disappears.
    let absent = false;
    const taken = await settleOn(terminal, (ms) => delay(ms), (now) => {
      const left = codexInputBox(now);
      if (isCodexPlaceholder(left)) return true;
      const before = absent;
      absent = !holdsTyped(left, input);
      return before && absent;
    });
    return taken !== undefined;
  }

  /**
   * @param {import('./claude-screen.js').Terminal} terminal
   * @param {string} draft
   * @returns {Promise<SendOutcome>}
   */
  async function removeRefusedCodexDraft(terminal, draft) {
    await takeOut(terminal, codexInputBox((await terminal.read()) ?? ''), draft);
    // Backspaces reach a busy terminal in batches. Keep waiting while the box is still changing.
    const empty = await settleWhileChanging(
      terminal,
      (ms) => delay(ms),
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
   * @param {import('./claude-screen.js').Terminal} terminal
   * @param {string} preview
   * @param {number} remaining
   */
  async function readRecalledCodexPrompt(terminal, preview, remaining) {
    /** @type {string | undefined} */
    let previous;
    const back = await settleOn(terminal, (ms) => delay(ms), (now) => {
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
   * @param {import('./claude-screen.js').Terminal} terminal
   * @param {string} recalled
   * @param {string} text
   */
  async function clearRecalledCodexPrompt(terminal, recalled, text) {
    if (recalled.length > eraseChunk) {
      await terminal.keys(...lineEraseKeys(recalled, 'ctrl+u'));
    } else await takeOut(terminal, recalled, text);
    const empty = await settleOn(terminal, (ms) => delay(ms), (now) => {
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
    const back = await settleOn(terminal, (ms) => delay(ms), (now) => holdsTyped(codexInputBox(now), last));
    if (back === undefined) return { ok: false, error: 'not-typed' };
    const sent = await press(place, [['send-keys', 'enter']]);
    if (!sent.ok) return sent;
    const letGo = await settleOn(terminal, (ms) => delay(ms), (now) => !holdsTyped(codexInputBox(now), last));
    return letGo === undefined ? { ok: false, error: 'not-taken' } : sent;
  }

  /**
   * A prompt Codex did not take, taken back out of its box: a long paste's mark — whole at one key, or the rest of it
   * key by key — or the prompt as typed, its end at the box's end — a long one scrolls the box, its start out of sight.
   * @param {import('./claude-screen.js').Terminal} terminal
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
   * @param {import('./claude-screen.js').Terminal} terminal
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
   * @param {PaneAgent} agent
   * @param {import('./claude-screen.js').Terminal} terminal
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
    const screen = place.agent === 'claude' ? { ...terminal, read: () => styledScreenOf(place.pane) } : terminal;
    const read = () => place.agent === 'codex' ? focusCodexScreen(place) : screen.read();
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
      const empty = await settleWhileChanging(screen, (ms) => delay(ms), (now) => {
        const left = editableInput(place, now);
        return left.ok && left.box === '';
      }, (now) => boxOf(place.agent, now), { still: scrolled ? 4 : enterLooks, most: 40 });
      if (empty !== undefined) return { ok: true, cleared: true };
      if (!scrolled) break;
    }
    return { ok: false, error: 'box-not-cleared' };
  }

  /**
   * The agent's box emptied of what it shows: backspaces for each character of it and a few more — the box draws a long
   * line wrapped, a break more for each — until it shows nothing; a few tries.
   * @param {Place} place
   * @param {string} shown — what the box shows now
   * @returns {Promise<boolean>} — whether it is empty
   */
  async function cleared(place, shown) {
    const terminal = terminalOf(place);
    let left = shown;
    for (let tries = 0; tries < clearTries && left !== ''; tries++) {
      await erase(terminal, [...left].length + eraseMore);
      const now = await settleOn(terminal, (ms) => delay(ms), (screen) => boxOf(place.agent, screen) === '');
      const box = now === undefined ? boxOf(place.agent, (await terminal.read()) ?? '') : '';
      if (box === undefined) return false;
      left = box;
    }
    return left === '';
  }

  /**
   * What the agent's box shows once ↑ put its queue there; undefined if it does not. Claude Code's read off its screen
   * with styles: until then its box shows the hint, the first letter under the cursor in reverse video — the plain
   * screen keeps that letter as one typed.
   * @param {Place} place
   * @returns {Promise<string | undefined>}
   */
  async function queueShown(place) {
    const wait = (/** @type {number} */ ms) => delay(ms);
    if (place.agent === 'claude') {
      const styled = { ...terminalOf(place), read: () => styledScreenOf(place.pane) };
      const taken = await settleOn(styled, wait, (screen) => !holdsQueued(screen) && (boxOf('claude', plainScreen(screen)) ?? '') !== '');
      return taken === undefined ? undefined : boxOf('claude', plainScreen(taken));
    }
    const taken = await settleOn(terminalOf(place), wait, (screen) => (boxOf(place.agent, screen) ?? '') !== '');
    return taken === undefined ? undefined : boxOf(place.agent, taken);
  }

  /**
   * A prompt into Claude Code's box, then Enter.
   * @param {Place} place
   * @param {string} input
   * @returns {Promise<SendOutcome>}
   */
  async function sendToClaude(place, input) {
    const typed = await typeIn(place, input, await claudeLanding(place));
    return typed.ok ? enterUntilTaken(place, input) : typed;
  }

  /**
   * Open the running CLI's picker with a single Enter, only after seeing the exact command.
   * A second Enter in the picker would save the selected model as a default.
   * @param {Place} place
   * @returns {Promise<SendOutcome>}
   */
  async function openClaudeModels(place) {
    const styled = await styledScreenOf(place.pane);
    if (styled === undefined) return { ok: false, error: 'no-herdr' };
    const screen = plainScreen(styled);
    if (choiceDialog(screen)?.sessionOnly) return { ok: true, pane: place.pane };
    const draft = editableInput(place, styled);
    if (!draft.ok) return draft;
    if (draft.box !== '' || holdsQueued(styled)) return { ok: false, error: 'box-not-empty' };
    const terminal = terminalOf(place);
    const typed = await press(place, [['send-text', '/model']]);
    if (!typed.ok) return typed;
    const ready = await settleOn(terminal, (ms) => delay(ms), (now) => inputBox(now) === '/model');
    if (ready === undefined) return { ok: false, error: 'not-typed' };
    const sent = await press(place, [['send-keys', 'enter']]);
    if (!sent.ok) return sent;
    const opened = await settleOn(terminal, (ms) => delay(ms), (now) => choiceDialog(now)?.sessionOnly === true);
    return opened === undefined ? { ok: false, error: 'model-unavailable' } : sent;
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
    await withAgyBtwClosed(terminal, (ms) => delay(ms));
    // a screen agy is drawing anew shows no box for a moment
    const screen = await settleOn(terminal, (ms) => delay(ms), (now) => agyInputBox(now) !== undefined);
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
      const flushed = await settleWithin(terminal, (ms) => delay(ms), (now) => agyQueued(now).length === 0, enterLooks);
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
      const letGo = await settleWithin(terminal, (ms) => delay(ms), (screen) => !holdsTyped(boxOf(place.agent, screen), input), enterLooks);
      if (letGo !== undefined) return sent;
    }
    return { ok: false, error: 'not-sent' };
  }

  /**
   * A prompt into Claude Code's box, and what waits in its queue sent at once with it.
   * @param {Place} place
   * @param {string} input — none: the queue goes alone
   * @returns {Promise<SendOutcome>}
   */
  async function sendNowToClaude(place, input) {
    // into the box without Enter: Enter would only queue it as well
    /** @type {SendOutcome} */
    const typed = input === '' ? { ok: true, pane: place.pane } : await typeIn(place, input, await claudeLanding(place));
    return typed.ok
      ? press(place, [
          ['send-keys', 'ctrl+x'],
          ['send-keys', 'ctrl+s'],
        ])
      : typed;
  }

  /**
   * What the pane's terminal showed lately, lines scrolled off its screen included.
   * @param {string} pane
   * @returns {Promise<string | undefined>}
   */
  async function recentOf(pane) {
    const reply = await herdr(['pane', 'read', pane, '--source', 'recent', '--lines', String(recentLines), '--format', 'text']);
    return reply.ok ? reply.text : undefined;
  }

  /**
   * The screen with its styles — what the plain text loses, such as the prompt Codex shows browsed.
   * @param {string} pane
   * @returns {Promise<string | undefined>}
   */
  async function styledScreenOf(pane) {
    const reply = await herdr(['pane', 'read', pane, '--source', 'visible', '--format', 'ansi']);
    return reply.ok ? reply.text : undefined;
  }

  /**
   * The session's terminal: what its screen shows, keys and text typed into it. The screen is read with its styles: a
   * reply Claude Code suggests in its empty prompt box is drawn as typed text is, only dim.
   * @param {{ pane: string, agent: PaneAgent, column?: 'side' }} place — its pane, whose terminal it is, and in Codex's the column read
   * @returns {import('./claude-screen.js').Terminal}
   */
  function terminalOf({ pane, agent, column }) {
    // agy's screen read as its last lines, as herdr reads them to tell agents apart: with its pane scrolled up in herdr
    // what is in view leaves its box out. Claude Code's and Codex's as in view, in colour: their placeholders are dim.
    const reading = agent === 'agy' ? ['--source', 'detection', '--format', 'text'] : ['--source', 'visible', '--format', 'ansi'];
    return {
      read: async () => {
        const reply = await herdr(['pane', 'read', pane, ...reading]);
        if (!reply.ok) return undefined;
        const screen = plainScreen(reply.text);
        // Codex's side conversation is drawn right of its thread: each reads its own column
        if (agent !== 'codex') return screen;
        const columns = codexColumns(screen);
        return column === 'side' ? columns.side : columns.main;
      },
      keys: async (...keys) => succeeded(await herdr(['pane', 'send-keys', pane, ...keys])),
      text: async (text) => succeeded(await herdr(['pane', 'send-text', pane, text])),
    };
  }

  /**
   * Open a queued question with Shift+Left only when Codex offers it and no other operation drives the pane.
   * @param {string} sessionId
   * @param {Place} place
   * @param {string | undefined} screen
   * @returns {Promise<string | undefined>}
   */
  async function withCodexQuestionOpen(sessionId, place, screen) {
    if (place.agent !== 'codex' || screen === undefined || !showsQueuedQuestion(screen) || turns.has(sessionId)) return screen;
    return inTurn(sessionId, async () => {
      const terminal = terminalOf(place);
      if (!(await terminal.keys('shift+left'))) return screen;
      return (await settleWithin(terminal, (ms) => delay(ms), (after) => codexDialog(after) !== undefined, enterLooks)) ?? (await terminal.read()) ?? screen;
    });
  }

  return {
    /**
     * @param {string} sessionId
     * @returns {Promise<LiveState>}
     */
    async liveState(sessionId) {
      const where = await locate(sessionId);
      switch (where.kind) {
        case 'herdr-missing':
        case 'offline':
          return { state: where.kind };
        case 'live': {
          const { place } = where;
          const drivingBefore = turns.has(sessionId);
          const turnBefore = turnSeq.get(sessionId) ?? 0;
          const rawScreen = await terminalOf(place).read();
          // While the viewer itself drives the terminal (rewind, /btw, typing, answering), transient panels on screen
          // (such as agy's "Rewind Conversation") belong to that operation — never surface them as a dialog card.
          const driving = drivingBefore || turns.has(sessionId) || (turnSeq.get(sessionId) ?? 0) !== turnBefore;
          const screen = driving ? rawScreen : await withCodexQuestionOpen(sessionId, place, rawScreen);
          // Codex's terminal showing a sub-agent's thread, or a side conversation, is not where a prompt goes: the page
          // waits for the main thread
          const status = place.agent !== 'codex' || screen === undefined ? place.status : codexStatus(place, screen);
          // Claude Code's queue is in its transcript; Codex's and agy's are on their screens alone
          const queued = place.agent === 'codex' && screen !== undefined ? codexQueued(screen) : place.agent === 'agy' && screen !== undefined ? agyQueued(screen) : [];
          return { state: 'live', status, pane: place.pane, dialog: driving || screen === undefined ? undefined : dialogOf(place.agent, screen), queued };
        }
        default:
          return { state: where.kind, status: where.status };
      }
    },
    /**
     * A prompt into the session: the text into its input box, then Enter. If Claude is busy, Claude Code queues it
     * itself; while Codex works, Tab queues it — its Enter would put it into the turn under way.
     * @param {string} sessionId
     * @param {string} text
     * @returns {Promise<SendOutcome>}
     */
    async send(sessionId, text) {
      const input = toTerminalInput(text);
      if (input === '') return { ok: false, error: 'empty' };
      return inTurn(sessionId, async () => {
        const found = await target(sessionId);
        if (!found.ok) return found;
        const { place } = found;
        if (place.agent === 'claude' && input === '/model') return openClaudeModels(place);
        const outcome = place.agent === 'codex' ? await sendToCodex(sessionId, place, input, place.status === 'busy' ? 'tab' : 'enter') : place.agent === 'agy' ? await sendToAgy(place, input, await agySubmitKey(place, 'queued')) : await sendToClaude(place, input);
        if (outcome.ok) sentPrompts.set(sessionId, [...(sentPrompts.get(sessionId) ?? []), input].slice(-keptPrompts));
        return outcome;
      });
    },
    /**
     * Clear the unsent draft in the session's terminal without submitting or interrupting a turn.
     * @param {string} sessionId
     * @returns {Promise<import('../public/model/composer.js').ClearInputOutcome>}
     */
    async clearInput(sessionId) {
      return inTurn(sessionId, async () => {
        interruptedPastes.delete(sessionId);
        const found = await target(sessionId);
        if (!found.ok) return found;
        return clearTerminalInput(found.place);
      });
    },
    /**
     * What waits in the agent's queue taken back out of its terminal for the page's box — to be changed there, or dropped:
     * Claude Code's and agy's ↑ on an empty box puts every queued message into it, a line each — the turn under way goes
     * on — and backspaces clear it. The messages as the page sent them when the box holds the last it sent — the box
     * wraps a long line — else as the box shows them. Nothing queued, or a draft in the box: nothing is pressed — ↑ would
     * bring back an old prompt, or move in the draft. Codex takes back only its last follow-up with Shift+Left.
     * @param {string} sessionId
     * @param {string} [preview] The Codex follow-up the page offered to edit.
     * @returns {Promise<TakeBackOutcome>}
     */
    async takeBackQueue(sessionId, preview) {
      return inTurn(sessionId, async () => {
        const found = await target(sessionId);
        if (!found.ok) return found;
        const { place } = found;
        if (place.agent === 'codex') return takeBackCodexQueue(place, preview, sentPrompts.get(sessionId) ?? []);
        const terminal = terminalOf(place);
        const screen = await terminal.read();
        const box = screen === undefined ? undefined : boxOf(place.agent, screen);
        if (screen === undefined || box === undefined) return { ok: false, error: 'asking' };
        const waits = place.agent === 'agy' ? agyQueued(screen).length > 0 : holdsQueued((await styledScreenOf(place.pane)) ?? '');
        // Claude Code's hint shows in its empty box alone; its first letter under the cursor reads as one typed
        if (box !== '' && !(place.agent === 'claude' && waits)) return { ok: false, error: 'box-not-empty' };
        if (!waits) return { ok: false, error: 'empty' };
        const pressed = await press(place, [['send-keys', 'up']]);
        if (!pressed.ok) return pressed;
        const shown = await queueShown(place);
        if (shown === undefined || shown === '') return { ok: false, error: 'not-taken' };
        if (!(await cleared(place, shown))) return { ok: false, error: 'box-not-cleared' };
        return { ok: true, text: queuedAsSent(shown, sentPrompts.get(sessionId) ?? []) };
      });
    },
    /**
     * What waits in Claude Code's queue, sent at once with the box's text: its send-now key — Ctrl+Enter, which a terminal
     * may pass on as plain Enter; Ctrl+X Ctrl+S reaches it from any. Claude's work that can go to the background goes
     * there and Claude reads the messages in the same turn; otherwise the turn is stopped and they go next.
     * Codex's Enter puts a prompt into its turn under way; with nothing in the box, the message it queued last goes there
     * instead. agy's alt+m (or Enter when settings.json has queuedMessages="send-immediately") sends a prompt
     * immediately into its active turn; with nothing in the box, alt+m flushes its queued messages immediately.
     * @param {string} sessionId
     * @param {string} text — none: the queue goes alone
     * @returns {Promise<SendOutcome>}
     */
    async sendNow(sessionId, text) {
      const input = toTerminalInput(text);
      return inTurn(sessionId, async () => {
        const found = await target(sessionId);
        if (!found.ok) return found;
        const { place } = found;
        if (place.agent === 'codex' && input === '') return sendQueuedToCodexNow(place);
        if (place.agent === 'agy' && input === '') return sendQueuedToAgyNow(place);
        const outcome = place.agent === 'codex' ? await sendToCodex(sessionId, place, input, 'enter') : place.agent === 'agy' ? await sendToAgy(place, input, await agySubmitKey(place, 'now')) : await sendNowToClaude(place, input);
        if (outcome.ok && input !== '') sentPrompts.set(sessionId, [...(sentPrompts.get(sessionId) ?? []), input].slice(-keptPrompts));
        return outcome;
      });
    },
    /**
     * A side question, as /btw in the session's terminal: the agent answers from the conversation without adding to it.
     * @param {string} sessionId
     * @param {string} question
     * @returns {Promise<BtwReply>}
     */
    async btw(sessionId, question) {
      if (question.trim() === '') return { ok: false, error: 'empty' };
      const reply = inTurn(sessionId, /** @returns {Promise<BtwReply>} */ async () => {
        const where = await locate(sessionId);
        if (where.kind !== 'live') return { ok: false, error: where.kind };
        const terminal = terminalOf(where.place);
        if (where.place.agent === 'agy') {
          /** @type {import('./claude-screen.js').Terminal} */
          const agyTerminal = { ...terminal, text: async (text) => (await press(where.place, [[textCommand('agy', text), text]])).ok };
          return driveAgyBtw(agyTerminal, { question, wait: (ms) => delay(ms), styled: () => styledScreenOf(where.place.pane) });
        }
        if (where.place.agent !== 'codex') return driveBtw(terminal, { question, wait: (ms) => delay(ms) });
        // Codex answers it in a side conversation of its own (codex-btw.js) — one at a time, none in another
        if (where.place.column === 'side' || (await columnsOf(where.place.pane))?.side !== undefined) return { ok: false, error: 'side-open' };
        if (!(await focusColumn(where.place))) return { ok: false, error: 'screen-unreadable' };
        return driveCodexBtw(terminal, { question, wait: (ms) => delay(ms), recent: () => recentOf(where.place.pane), beside: () => codexSideOf(sessionId) });
      });
      asidesAnswered.set(sessionId, { question, reply });
      try {
        return await reply;
      } finally {
        if (asidesAnswered.get(sessionId)?.reply === reply) asidesAnswered.delete(sessionId);
      }
    },
    /**
     * The answer of a side question asked before, the page's request for it lost — the viewer restarted, the network
     * dropped: the question still answered here is joined; else its answer is read off the panel still open for it in
     * Claude Code's or agy's terminal, nothing asked again. Codex's side conversation is not read again.
     * @param {string} sessionId
     * @param {string} question
     * @returns {Promise<BtwReply>}
     */
    resumeBtw(sessionId, question) {
      const answering = asidesAnswered.get(sessionId);
      if (answering !== undefined && answering.question === question) return answering.reply;
      return inTurn(sessionId, async () => {
        const where = await locate(sessionId);
        if (where.kind !== 'live') return { ok: false, error: where.kind };
        if (where.place.agent === 'agy') return readAgyBtw(terminalOf(where.place), { question, wait: (ms) => delay(ms), styled: () => styledScreenOf(where.place.pane) });
        if (where.place.agent !== 'claude') return { ok: false, error: 'panel-closed' };
        return readBtw(terminalOf(where.place), { question, wait: (ms) => delay(ms) });
      });
    },
    /**
     * An answer to the choice the agent waits for — Claude Code's AskUserQuestion dialog, what Codex asks — typed as the
     * terminal would get it. Only while the dialog is on the screen: in the prompt box its keys would be typed as text.
     * The rewind's confirmation answered so — /rewind typed in the page's box — the message Claude Code puts back into
     * its box goes to the page's, taken out of the terminal's, as a rewind from the page gives it.
     * @param {string} sessionId
     * @param {readonly import('../public/model/dialog.js').DialogStep[]} steps
     * @param {string} shown — the options the page showed (dialogPrint): the keys go only while the terminal shows them
     * @param {() => Promise<readonly import('./rewind.js').MenuMessage[]>} menu It gives the messages that the rewind menu
     *   lists. It is asked only when the answer puts one of them back.
     * @returns {Promise<AnswerOutcome>}
     */
    async answer(sessionId, steps, shown, menu) {
      return inTurn(sessionId, async () => {
        const where = await locate(sessionId);
        if (where.kind !== 'live') return { ok: false, error: where.kind };
        // Codex's keys to the box of the thread — or the side conversation — that asks
        if (where.place.agent === 'codex' && !(await focusColumn(where.place))) return { ok: false, error: 'no-dialog' };
        const terminal = terminalOf(where.place);
        const screen = await terminal.read();
        const dialog = screen === undefined ? undefined : dialogOf(where.place.agent, screen);
        // a card clicked again once its keys opened the next screen — /rewind's confirmation — answers nothing there
        if (screen === undefined || dialog === undefined || dialogPrint(dialog) !== shown) return { ok: false, error: 'no-dialog' };
        if (dialog.sessionOnly) return answerClaudeModels(terminal, dialog, steps);
        const putBackBy = where.place.agent === 'claude' ? messagePutBackBy(screen, steps) : undefined;
        // the message is looked up before the keys go: a fork that is rewound gets a transcript of its own without it
        const message = putBackBy === undefined ? undefined : confirmedMessage(screen, await menu(), Date.now());
        for (const step of steps) {
          const done = 'key' in step ? await terminal.keys(step.key) : (await press(where.place, [[textCommand(where.place.agent, step.text), step.text]])).ok;
          if (!done) return { ok: false, error: 'send-failed' };
          // a digit opens "Type something" for the words that follow: the dialog redraws first
          await delay(answerStepMs);
        }
        if (putBackBy === undefined || message === undefined) return { ok: true };
        if (!(await takeBackPrompt(terminal, message.prompt, { action: putBackBy, wait: (ms) => delay(ms) }))) return { ok: true };
        // Claude Code writes a summary into the transcript, so there is no rewind to note
        return { ok: true, prompt: message.prompt, ...(putBackBy === 'summarize-from' ? {} : { rewind: message.rewind }) };
      });
    },
    /**
     * A Codex side conversation archived, as Codex archives it: Ctrl+C in it — its keys moved there — and Archive answered
     * to what Codex asks then; its pane shows the thread alone once it is done.
     * @param {string} sessionId — the side conversation's
     * @returns {Promise<import('../public/model/composer.js').ArchiveReply>}
     */
    async archiveSide(sessionId) {
      return inTurn(sessionId, async () => {
        const found = await target(sessionId);
        if (!found.ok) return found;
        const { place } = found;
        if (place.agent !== 'codex' || place.column !== 'side') return { ok: false, error: 'offline' };
        if (!(await focusColumn(place))) return { ok: false, error: 'asking' };
        const asked = await press(place, [['send-keys', 'ctrl+c']]);
        if (!asked.ok) return asked;
        const asking = await settleOn(terminalOf(place), (ms) => delay(ms), (side) => /Archive “.*”\?/.test(side));
        if (asking === undefined) return { ok: false, error: 'not-taken' };
        const archived = await press(place, [['send-keys', 'right'], ['send-keys', 'enter']]);
        if (!archived.ok) return archived;
        for (let look = 0; look < enterLooks; look++) {
          if ((await columnsOf(place.pane))?.side === undefined) return { ok: true };
          await delay(stepMs);
        }
        return { ok: false, error: 'not-taken' };
      });
    },
    /**
     * Interrupt the current turn — Esc in the session's terminal. A prompt Claude had not started on comes back, as
     * the page sent it, and leaves the terminal's box; Codex's Esc — and agy's — stops its turn, and that is all.
     * @param {string} sessionId
     * @returns {Promise<StopReply>}
     */
    async interrupt(sessionId) {
      return inTurn(sessionId, async () => {
        const found = await target(sessionId);
        if (!found.ok) return found;
        const { place } = found;
        if (place.agent !== 'claude') {
          if (place.agent === 'codex' && !(await focusColumn(place))) return { ok: false, error: 'send-failed' };
          const stopped = await press(place, [['send-keys', 'esc']]);
          return stopped.ok ? { ok: true, pane: place.pane, prompt: undefined } : stopped;
        }
        const outcome = await driveStop(terminalOf(place), { sent: sentPrompts.get(sessionId) ?? [], wait: (ms) => delay(ms) });
        if (outcome.ok) return { ok: true, pane: place.pane, prompt: outcome.prompt };
        if (outcome.error === 'box-not-cleared') return { ok: false, error: 'box-not-cleared' };
        place.forget();
        return { ok: false, error: 'send-failed' };
      });
    },
    /**
     * Rewind the session to before a message, through Claude Code's /rewind menu in its terminal, or Codex's backtrack.
     * Only while the agent waits for input: the keys would interrupt a turn in progress. Codex rewinds the conversation
     * alone — its files stay as they are — and not from a sub-agent's thread. agy's is not rewound from here.
     * @param {string} sessionId
     * @param {RewindRequest} request
     * @returns {Promise<RewindReply>}
     */
    async rewind(sessionId, request) {
      return inTurn(sessionId, async () => {
        const where = await locate(sessionId);
        if (where.kind !== 'live') return { ok: false, error: where.kind };
        const { place } = where;
        if (place.agent === 'claude') {
          if (place.status === 'busy') return { ok: false, error: 'busy' };
          return driveRewind(terminalOf(place), { ...request, now: Date.now(), wait: (ms) => delay(ms) });
        }
        // agy rewinds its conversation only with the files changed since: through its /rewind, at rest
        if (place.agent === 'agy') {
          if (request.action !== 'both') return { ok: false, error: 'option-not-found' };
          if (place.status === 'busy') return { ok: false, error: 'busy' };
          return driveAgyRewind(terminalOf(place), { stepsUp: request.stepsUp, prompt: request.prompt, wait: (ms) => delay(ms) });
        }
        // a side conversation keeps no earlier prompts to go back to: Codex rewinds the thread alone
        if (request.action !== 'conversation' || place.column === 'side') return { ok: false, error: 'option-not-found' };
        if (place.status === 'busy') return { ok: false, error: 'busy' };
        if (!(await focusColumn(place))) return { ok: false, error: 'busy' };
        const terminal = terminalOf(place);
        const screen = await terminal.read();
        if (screen !== undefined && showsSubagent(screen)) return { ok: false, error: 'subagent' };
        return driveCodexRewind({ ...terminal, styled: () => styledScreenOf(place.pane) }, { stepsUp: request.stepsUp, prompt: request.prompt, wait: (ms) => delay(ms) });
      });
    },
  };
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
 * @param {PaneAgent} agent
 * @param {string} text
 * @returns {'send-text' | 'paste-text'}
 */
function textCommand(agent, text) {
  switch (agent) {
    case 'claude':
      return 'send-text';
    case 'codex':
      return text.includes('\n') ? 'paste-text' : 'send-text';
    case 'agy':
      return 'paste-text';
    default:
      throw new Error(`No such agent in a pane: ${JSON.stringify(agent)}`);
  }
}

/**
 * Claude's Enter saves a new default. Only navigate — the models with ↑ and ↓, the effort with ← and → — cancel, or
 * select with the session key, which applies both to the session alone.
 * The viewport may scroll while moving, so match the destination by number and label.
 * @param {import('./claude-screen.js').Terminal} terminal
 * @param {import('../public/model/dialog.js').Dialog} dialog
 * @param {readonly import('../public/model/dialog.js').DialogStep[]} steps
 * @returns {Promise<import('../public/model/dialog.js').DialogReply>}
 */
async function answerClaudeModels(terminal, dialog, steps) {
  const last = steps.at(-1);
  if (!last || !('key' in last)) return { ok: false, error: 'no-dialog' };
  if (steps.length === 1 && (last.key === 'esc' || last.key === 'up' || last.key === 'down')) {
    return await terminal.keys(last.key) ? { ok: true } : { ok: false, error: 'send-failed' };
  }
  if (last.key !== 's') return { ok: false, error: 'no-dialog' };
  /** @type {{ option: import('../public/model/dialog.js').DialogOption | undefined, level: number | undefined }} */
  let at = { option: dialog.options.find((option) => option.current), level: dialog.picker?.chosen };
  for (const move of steps.slice(0, -1)) {
    const goal = 'key' in move ? pickerAfter(dialog, at, move.key) : undefined;
    if (goal === undefined || !('key' in move)) return { ok: false, error: 'no-dialog' };
    if (!(await terminal.keys(move.key))) return { ok: false, error: 'send-failed' };
    const moved = await settleWithin(terminal, (ms) => delay(ms), (screen) => {
      const current = choiceDialog(screen);
      return current?.sessionOnly === true && current.picker?.chosen === goal.level && current.options.some((option) => option.current && option.key === goal.option.key && option.label === goal.option.label);
    }, enterLooks);
    if (moved === undefined) return { ok: false, error: 'no-dialog' };
    at = goal;
  }
  return await terminal.keys('s') ? { ok: true } : { ok: false, error: 'send-failed' };
}

/**
 * Where an arrow takes Claude's picker: ↑ and ↓ to the model beside, the effort staying; ← and → to the effort beside.
 * @param {import('../public/model/dialog.js').Dialog} dialog
 * @param {{ option: import('../public/model/dialog.js').DialogOption | undefined, level: number | undefined }} at
 * @param {import('../public/model/dialog.js').DialogKey} key
 * @returns {{ option: import('../public/model/dialog.js').DialogOption, level: number | undefined } | undefined} — none:
 *   another key, or nothing further that way
 */
function pickerAfter(dialog, { option, level }, key) {
  if (option === undefined) return undefined;
  if (key === 'up' || key === 'down') {
    const next = dialog.options[dialog.options.indexOf(option) + (key === 'down' ? 1 : -1)];
    return next === undefined ? undefined : { option: next, level };
  }
  if ((key !== 'left' && key !== 'right') || level === undefined) return undefined;
  const next = level + (key === 'right' ? 1 : -1);
  return dialog.picker?.levels[next] === undefined ? undefined : { option, level: next };
}

/**
 * @param {Place} place
 * @param {string | undefined} screen
 * @returns {{ ok: true, box: string } | { ok: false, error: 'asking' | 'subagent' | 'side' }}
 */
function editableInput(place, screen) {
  if (screen === undefined) return { ok: false, error: 'asking' };
  const visible = place.agent === 'claude' ? plainScreen(screen) : screen;
  if (dialogOf(place.agent, visible) !== undefined) return { ok: false, error: 'asking' };
  if (place.agent === 'claude' && hasBtwPanel(visible)) return { ok: false, error: 'asking' };
  if (place.agent === 'agy' && hasAgyBtwPanel(visible)) return { ok: false, error: 'asking' };
  if (place.agent === 'claude' && holdsQueued(screen)) return { ok: true, box: '' };
  if (place.agent === 'codex') {
    if (showsQueuedQuestion(screen)) return { ok: false, error: 'asking' };
    if (showsSubagent(screen)) return { ok: false, error: 'subagent' };
    if (place.column !== 'side' && showsSideConversation(screen)) return { ok: false, error: 'side' };
  }
  const box = boxOf(place.agent, visible);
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
 * @param {PaneAgent} agent
 * @param {string} screen
 * @returns {import('../public/model/dialog.js').Dialog | undefined}
 */
function dialogOf(agent, screen) {
  switch (agent) {
    case 'claude':
      return choiceDialog(screen);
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
 * @param {PaneAgent} agent
 * @param {string} screen
 * @returns {string | undefined}
 */
function boxOf(agent, screen) {
  switch (agent) {
    case 'claude':
      return inputBox(screen);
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

/**
 * The messages a box took back out of the agent's queue, as the page sent them: the last of the prompts sent whose words,
 * run together, are the box's — the box puts them a line each and wraps a long one — joined as messages are; none of
 * them — queued in the terminal itself — the box's words as it shows them.
 * @param {string} shown — what the box shows
 * @param {readonly string[]} sent — the prompts the page sent the session, the latest last
 * @returns {string}
 */
export function queuedAsSent(shown, sent) {
  const words = squash(shown);
  for (let from = sent.length - 1; from >= 0; from--) {
    const run = sent.slice(from);
    if (squash(run.join('')) === words) return run.join('\n\n');
  }
  return shown;
}
