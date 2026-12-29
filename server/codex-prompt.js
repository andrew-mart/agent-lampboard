// @ts-check
// A prompt from the page into Codex's box, and in with the key that sends it. Codex may have a part of a paste alone, take
// an early Enter for a line break, or a key for a list it opened over the box: the draft is checked whole before the key,
// and looked for after it — one Codex did not take is taken back out, not left there to be joined by the next one.
import { hasDrawn, settleOn, startsDrawn } from './agent-terminal.js';
import { draftIn, shows, takeOut } from './codex-box.js';
import { codexDraft, codexInputBox, isCodexPlaceholder, showsCodexStartup } from './codex-screen.js';
import { boxHolds, isSameWords, pasteMark, typeIntoBox } from './prompt-box.js';

/**
 * @typedef {import('./codex-terminal.js').CodexTerminal} CodexTerminal
 * @typedef {import('./prompt-box.js').Sent} Sent
 * @typedef {import('./composer.js').HowToSend} HowToSend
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
   * What a paste of a draft brought into this box before it stopped; none: it did not stop here, or too long ago. It is told once.
   * @param {string} session
   * @param {CodexTerminal} terminal
   * @param {string} draft
   */
  function begunOf(session, terminal, draft) {
    const previous = interrupted.get(session);
    interrupted.delete(session);
    const isHere = previous?.pane === terminal.pane && previous.column === terminal.column && Date.now() < previous.until;
    return isHere && previous.draft === draft ? previous.prefix : undefined;
  }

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
    const begun = begunOf(session, terminal, draft);
    if (held === '') return draft;
    if (wasLeft ? shows(held, draft) : isSameWords(held, draft)) return '';
    if (held === begun) return draft.slice(held.length);
    // Older failed sends could leave the first letter in the terminal.
    return /^\p{L}$/u.test(held) && draft.startsWith(held) ? draft.slice(held.length) : undefined;
  }

  /**
   * What is still to be typed of a prompt put into the box, and a look whether it stands there whole: the key that sends it is for nothing
   * else.
   * @param {string} session
   * @param {CodexTerminal} terminal
   * @param {{ prompt: string, draft: string, rest: string, isBehindDraft: boolean }} what — draft: the prompt as it goes there;
   *   isBehindDraft: somebody's stands before it, and goes along
   * @returns {Promise<Sent>}
   */
  async function typeWhole(session, terminal, { prompt, draft, rest, isBehindDraft }) {
    const isTyped = true;
    if (rest !== '') {
      const typed = await typeIntoBox(terminal, rest);
      // a paste may stop on the way: what came of it is looked at below
      if (!typed.ok && typed.error !== 'not-typed') return typed;
      await terminal.wait(pasteRestMs);
    }
    const visible = await drawnDraft(terminal, draft);
    if (visible === undefined || visible === '') return { ok: false, error: 'not-typed', isTyped };
    if (rest !== '' && prompt.startsWith(visible) && visible.length < prompt.length) {
      interrupted.set(session, { pane: terminal.pane, column: terminal.column, draft, prefix: visible, until: Date.now() + retryMs });
      return { ok: false, error: 'partial-draft', isTyped };
    }
    return shows(visible, draft) || (isBehindDraft && isAmong(visible, draft)) ? { ok: true } : { ok: false, error: 'box-not-empty', isTyped };
  }

  return {
    /** A draft cleared from the box: the same words typed there later are the terminal's own. @param {string} session */
    forget(session) {
      interrupted.delete(session);
    },
    /**
     * A prompt taken out of the box, where it was left: whole, or as much of it as a paste brought there.
     * @param {string} session
     * @param {CodexTerminal} terminal — the keys going to the session's box
     * @param {string} prompt
     * @returns {Promise<boolean>} — whether it is out; false: it stands there still, or may, among somebody's words
     */
    async takeOut(session, terminal, prompt) {
      const draft = asDraft(prompt);
      return (await takeOut(terminal, begunOf(session, terminal, draft) ?? draft)) || !mayHold(draftIn(await terminal.read(), terminal.column), prompt);
    },
    /**
     * @param {string} session
     * @param {CodexTerminal} terminal — the keys going to the session's box
     * @param {string} prompt
     * @param {HowToSend & { key: 'enter' | 'tab' }} how — key: Enter sends the prompt, or puts it into the turn under way; Tab queues it
     * @returns {Promise<Sent>}
     */
    async send(session, terminal, prompt, { wasLeft, isOldThere, key }) {
      // a screen Codex is drawing anew shows no box for a moment
      const screen = (await settleOn(terminal, (now) => codexInputBox(now) !== undefined && !showsCodexStartup(now))) ?? (await terminal.read());
      const held = draftIn(screen, terminal.column);
      if (!held.ok) return held;
      const draft = asDraft(prompt);
      const left = remainder(session, terminal, held.text, draft, wasLeft);
      const isBehindDraft = left === undefined && !(await terminal.stash.makeRoom({ seen: screen }));
      const refusal = isBehindDraft ? await whyNotBehind(terminal, { prompt, wasLeft, isOldThere }) : undefined;
      if (refusal !== undefined) return refusal;
      const typed = await typeWhole(session, terminal, { prompt, draft, rest: left ?? draft, isBehindDraft });
      if (!typed.ok) return typed;
      if (!(await terminal.keys(key))) return { ok: false, error: 'send-failed', isTyped: true };
      if (await tookPrompt(terminal, prompt)) return { ok: true };
      return (await takeOut(terminal, draft)) ? { ok: false, error: 'not-taken' } : { ok: false, error: 'not-sent', isTyped: true };
    },
  };
}

/**
 * Why a prompt does not go behind the draft that Codex does not keep, both as one message.
 * @param {CodexTerminal} terminal
 * @param {{ prompt: string } & HowToSend} what
 * @returns {Promise<Sent & { ok: false } | undefined>} — none: it may; box-not-empty: another prompt of the page's would go along, or
 *   the same once more, or it would run behind the ! of a command for the shell
 */
async function whyNotBehind(terminal, { prompt, wasLeft, isOldThere }) {
  const screen = (await terminal.read()) ?? '';
  const held = draftIn(screen, terminal.column);
  if (!held.ok) return held;
  const isPagesThere = isOldThere || (wasLeft && mayHold(held, prompt));
  return isPagesThere || terminal.box.isForShell(screen) ? { ok: false, error: 'box-not-empty' } : undefined;
}

/** Whether a text stands there among somebody's words, all of it, or the mark of a paste as long. @param {string} shown @param {string} text */
function isAmong(shown, text) {
  return hasDrawn(shown, text) || [...shown.matchAll(new RegExp(pasteMark, 'g'))].some(([, count]) => Number(count) === [...text].length);
}

/**
 * Whether a prompt may stand in the box among other words: a part of them may be out of view, or behind the mark of a paste.
 * @param {import('./prompt-box.js').Draft} held
 * @param {string} prompt
 */
function mayHold(held, prompt) {
  return !held.ok || held.isCut === true || pasteMark.test(held.text) || hasDrawn(held.text, prompt);
}

/**
 * A prompt as it goes into the box. A trailing skill, or file, opens the suggestion list, which takes Enter or Tab for insertion.
 * End the token before pressing the submit key. Only the terminal needs this space.
 * @param {string} prompt
 */
function asDraft(prompt) {
  return /(?:^|\s)(?:\$[a-z0-9_-]+(?::[a-z0-9_-]+)*|@\S*)$/i.test(prompt) ? `${prompt} ` : prompt;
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
    return shows(current, draft) || !startsDrawn(draft, current);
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
