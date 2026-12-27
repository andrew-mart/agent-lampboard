// @ts-check
// A prompt from the page into Codex's box, and in with the key that sends it. Codex may have a part of a paste alone, take
// an early Enter for a line break, or a key for a list it opened over the box: the draft is checked whole before the key,
// and looked for after it — one Codex did not take is taken back out, not left there to be joined by the next one.
import { settleOn, squash } from './agent-terminal.js';
import { draftIn, shows, takeOut } from './codex-box.js';
import { codexDraft, codexInputBox, isCodexPlaceholder, showsCodexStartup } from './codex-screen.js';
import { boxHolds, isSameWords, typeIntoBox } from './prompt-box.js';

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
   * @param {boolean} wasLeft
   * @returns {string | undefined} — none: the box has something else
   */
  function remainder(session, terminal, held, draft, wasLeft) {
    const previous = interrupted.get(session);
    interrupted.delete(session);
    if (held === '') return draft;
    if (wasLeft ? shows(held, draft) : isSameWords(held, draft)) return '';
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
     * @param {{ wasLeft: boolean, key: 'enter' | 'tab' }} how — key: Enter sends the prompt, or puts it into the turn under way;
     *   Tab queues it
     * @returns {Promise<Sent>}
     */
    async send(session, terminal, prompt, { wasLeft, key }) {
      // a screen Codex is drawing anew shows no box for a moment
      const screen = (await settleOn(terminal, (now) => codexInputBox(now) !== undefined && !showsCodexStartup(now))) ?? (await terminal.read());
      const held = draftIn(screen, terminal.column);
      if (!held.ok) return held;
      // A trailing skill, or file, opens the suggestion list, which takes Enter or Tab for insertion.
      // End the token before pressing the submit key. Only the terminal needs this space.
      const draft = /(?:^|\s)(?:\$[a-z0-9_-]+(?::[a-z0-9_-]+)*|@\S*)$/i.test(prompt) ? `${prompt} ` : prompt;
      const rest = remainder(session, terminal, held.text, draft, wasLeft);
      if (rest === undefined) return { ok: false, error: 'box-not-empty' };
      if (rest !== '') {
        const typed = await typeIntoBox(terminal, rest);
        // a paste may stop on the way: what came of it is looked at below
        if (!typed.ok && typed.error !== 'not-typed') return typed;
        await terminal.wait(pasteRestMs);
      }
      const isTyped = true;
      const visible = await drawnDraft(terminal, draft);
      if (visible === undefined || visible === '') return { ok: false, error: 'not-typed', isTyped };
      if (rest !== '' && prompt.startsWith(visible) && visible.length < prompt.length) {
        interrupted.set(session, { pane: terminal.pane, column: terminal.column, draft, prefix: visible, until: Date.now() + retryMs });
        return { ok: false, error: 'partial-draft', isTyped };
      }
      if (!shows(visible, draft)) return { ok: false, error: 'box-not-empty', isTyped };
      if (!(await terminal.keys(key))) return { ok: false, error: 'send-failed', isTyped };
      if (await tookPrompt(terminal, prompt)) return { ok: true };
      return (await takeOut(terminal, draft)) ? { ok: false, error: 'not-taken' } : { ok: false, error: 'not-sent', isTyped };
    },
  };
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
    return shows(current, draft) || !squash(draft).startsWith(squash(current));
  });
  const screen = drawn ?? (await terminal.read());
  return screen === undefined ? undefined : codexDraft(screen);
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
    gone = !boxHolds(terminal.box, now, prompt);
    return goneBefore && gone;
  });
  return taken !== undefined;
}
