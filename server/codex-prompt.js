// @ts-check
// A prompt from the page into Codex's box, and in with the key that sends it. Codex may have a part of a paste alone, take
// an early Enter for a line break, or a key for a list it opened over the box: the draft is checked whole before the key,
// and looked for after it — one Codex did not take is taken back out, not left there to be joined by the next one.
import { briefLooks, settleOn, settleWhileChanging, squash } from './agent-terminal.js';
import { codexDraft, codexInputBox, isCodexPlaceholder, showsCodexStartup, showsQueuedQuestion, showsSideConversation, showsSubagent } from './codex-screen.js';
import { boxHolds, erase, typeIntoBox } from './prompt-box.js';

/**
 * @typedef {import('./codex-terminal.js').CodexTerminal} CodexTerminal
 * @typedef {import('./prompt-box.js').Sent} Sent
 * @typedef {{ pane: string, column: string, draft: string, prefix: string, until: number }} InterruptedPaste — a paste
 *   seen to stop in a box: the whole draft, what the box had of it, and until when, ms, the page may go on with it
 */

/** Codex briefly treats Enter as a newline even after a pasted draft has appeared on screen. */
const pasteRestMs = 220;
/** How long the page can resume a paste that stopped before the submit key. */
const retryMs = 120_000;
/** The looks in all at a box Codex takes a refused draft out of: a busy terminal takes backspaces in batches. */
const removedMost = 1200;

/** The prompts typed into Codex sessions, the pastes that stopped on the way kept for the page to send again. */
export function createCodexPrompts() {
  /** By session. @type {Map<string, InterruptedPaste>} */
  const interrupted = new Map();

  /**
   * What is still to be typed of a draft: all of it into an empty box, nothing when the box has it whole. An interrupted
   * paste is gone on with once: a matching prefix alone might be someone typing in the terminal, so only one seen to stop
   * here, before a submit key was pressed.
   * @param {string} session
   * @param {CodexTerminal} terminal
   * @param {string} held — what the box has
   * @param {string} draft
   * @returns {string | undefined} — none: the box has something else
   */
  function remainder(session, terminal, held, draft) {
    const previous = interrupted.get(session);
    interrupted.delete(session);
    if (held === '') return draft;
    if (squash(held) !== '' && squash(held) === squash(draft)) return '';
    const stoppedHere = previous !== undefined && previous.pane === terminal.pane && previous.column === terminal.column && Date.now() < previous.until;
    if (stoppedHere && previous.draft === draft && previous.prefix === held) return draft.slice(held.length);
    // Older failed sends could leave the first letter in the terminal.
    return /^\p{L}$/u.test(held) && draft.startsWith(held) ? draft.slice(held.length) : undefined;
  }

  return {
    /** A draft cleared from the box: the same words typed there later are the terminal's own. @param {string} session */
    forget(session) {
      interrupted.delete(session);
    },
    /**
     * @param {string} session
     * @param {CodexTerminal} terminal — the keys going to the session's box
     * @param {string} prompt
     * @param {'enter' | 'tab'} key — Enter sends the prompt, or puts it into the turn under way; Tab queues it
     * @returns {Promise<Sent>}
     */
    async send(session, terminal, prompt, key) {
      // a screen Codex is drawing anew shows no box for a moment
      const screen = (await settleOn(terminal, (now) => codexInputBox(now) !== undefined && !showsCodexStartup(now))) ?? (await terminal.read());
      const held = draftIn(screen, terminal.column);
      if (!held.ok) return held;
      // A trailing skill opens the suggestion list, which takes Enter or Tab for insertion.
      // End the token before pressing the submit key. Only the terminal needs this space.
      const draft = /(?:^|\s)\$[a-z0-9_-]+(?::[a-z0-9_-]+)*$/i.test(prompt) ? `${prompt} ` : prompt;
      const rest = remainder(session, terminal, held.text, draft);
      if (rest === undefined) return { ok: false, error: 'box-not-empty' };
      if (rest !== '') {
        const typed = await typeIntoBox(terminal, rest, { boxOf: codexInputBox, mustShow: false, shown: (now) => holds(now, rest) });
        if (!typed.ok) return typed;
        await terminal.wait(pasteRestMs);
      }
      const visible = await drawnDraft(terminal, draft);
      if (visible === undefined || visible === '') return { ok: false, error: 'not-typed' };
      if (rest !== '' && prompt.startsWith(visible) && visible.length < prompt.length) {
        interrupted.set(session, { pane: terminal.pane, column: terminal.column, draft, prefix: visible, until: Date.now() + retryMs });
        return { ok: false, error: 'partial-draft' };
      }
      if (!isDraft(visible, draft)) return { ok: false, error: 'box-not-empty' };
      if (!(await terminal.keys(key))) return { ok: false, error: 'send-failed' };
      return (await tookPrompt(terminal, prompt)) ? { ok: true } : removeRefused(terminal, draft);
    },
  };
}

/**
 * The draft in the box of a column of Codex's screen; or why no key may go there: something takes the box's place, a
 * sub-agent's thread shows, whose input its parent controls, or a side conversation in the thread's place, which would take
 * a prompt for a follow-up question.
 * @param {string | undefined} screen
 * @param {'main' | 'side'} column
 * @returns {import('./prompt-box.js').Draft}
 */
function draftIn(screen, column) {
  const text = screen === undefined ? undefined : codexDraft(screen);
  if (screen === undefined || text === undefined) return { ok: false, error: 'asking' };
  if (showsSubagent(screen)) return { ok: false, error: 'subagent' };
  if (column === 'main' && showsSideConversation(screen)) return { ok: false, error: 'side' };
  return { ok: true, text };
}

/**
 * The draft in the box, to be changed there: a question waiting in the queue owns the keys that would do it.
 * @param {string | undefined} screen
 * @param {'main' | 'side'} column
 * @returns {import('./prompt-box.js').Draft}
 */
export function editableDraft(screen, column) {
  return screen !== undefined && showsQueuedQuestion(screen) ? { ok: false, error: 'asking' } : draftIn(screen, column);
}

/**
 * Whether Codex's box holds the text typed into it, not its hint alone.
 * @param {string} screen
 * @param {string} text
 */
export function holds(screen, text) {
  const draft = codexDraft(screen);
  return draft !== '' && boxHolds(draft, text);
}

/**
 * Codex can redraw just the beginning even after showing the whole paste. Give it time to
 * finish drawing. Stop at once if the box shows text outside the draft.
 * @param {CodexTerminal} terminal
 * @param {string} draft
 * @returns {Promise<string | undefined>}
 */
async function drawnDraft(terminal, draft) {
  const drawn = await settleOn(terminal, (now) => {
    const current = codexDraft(now);
    if (current === undefined || current === '') return false;
    return isDraft(current, draft) || !squash(draft).startsWith(squash(current));
  });
  const screen = drawn ?? (await terminal.read());
  return screen === undefined ? undefined : codexDraft(screen);
}

/**
 * Before submitting or erasing, check the whole visible draft. Long drafts can scroll off the top
 * or collapse to a paste marker. A short fragment alone cannot identify a longer prompt.
 * @param {string} box
 * @param {string} draft
 */
function isDraft(box, draft) {
  if (/^\[Pasted (?:text|Content) \d+ chars\]$/.test(box.trimEnd())) return true;
  const seen = squash(box);
  const wanted = squash(draft);
  return seen === wanted || (seen.length >= 24 && wanted.endsWith(seen));
}

/**
 * Whether Codex took the prompt from its box. The box's hint back in it is conclusive. A redraw can briefly show only the
 * first line of a draft that Codex still holds, so otherwise the text must be gone on two looks running.
 * @param {CodexTerminal} terminal
 * @param {string} prompt
 */
async function tookPrompt(terminal, prompt) {
  let gone = false;
  const taken = await settleOn(terminal, (now) => {
    if (isCodexPlaceholder(codexInputBox(now))) return true;
    const goneBefore = gone;
    gone = !holds(now, prompt);
    return goneBefore && gone;
  });
  return taken !== undefined;
}

/**
 * @param {CodexTerminal} terminal
 * @param {string} draft
 * @returns {Promise<Sent>} — not-sent: the terminal has the draft still; not-taken: it is out of the box
 */
async function removeRefused(terminal, draft) {
  await takeOut(terminal, codexDraft((await terminal.read()) ?? ''), draft);
  const empty = await settleWhileChanging(terminal, (now) => codexDraft(now) === '', codexInputBox, { still: briefLooks, most: removedMost });
  return { ok: false, error: empty === undefined ? 'not-sent' : 'not-taken' };
}

/**
 * A prompt Codex did not take, taken back out of its box: a long paste's mark — whole at one key, or the rest of it
 * key by key — or the prompt as typed, its end at the box's end — a long one scrolls the box, its start out of sight.
 * @param {CodexTerminal} terminal
 * @param {string | undefined} box — what Codex's box shows
 * @param {string} draft
 */
export async function takeOut(terminal, box, draft) {
  if (box === undefined || box === '' || !isDraft(box, draft)) return;
  // Enter can become a newline during paste. Remove that extra character first, including after a paste marker.
  if (box.endsWith('\n') && !(await terminal.keys('backspace'))) return;
  const paste = /\[Pasted Content \d+ chars\]$/.exec(box.replace(/\n$/, ''));
  if (paste === null) {
    await erase(terminal, [...draft].length);
    return;
  }
  await terminal.keys('backspace');
  const left = codexDraft((await terminal.read()) ?? '');
  if (left !== undefined && /\[Pasted Content \d+ chars$/.test(left)) await erase(terminal, [...paste[0]].length - 1);
}

/**
 * The keys that erase a box by its lines: one stroke per nonempty line and one per line break — Ctrl+U removes the text
 * before the cursor on its line, or the line break at its start, Ctrl+K what is after it.
 * @param {string} box
 * @param {'ctrl+u' | 'ctrl+k'} key
 * @returns {string[]}
 */
export function lineEraseKeys(box, key) {
  const lines = box.split('\n');
  const strokes = lines.length - 1 + lines.filter((line) => line.length > 0).length;
  return Array.from({ length: strokes }, () => key);
}
