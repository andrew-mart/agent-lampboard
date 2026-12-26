// @ts-check
// The follow-ups Codex queued while it works — Tab in its box — reached one at a time, the last first: Shift+Left takes it
// out of the queue into the empty box. From there it goes back to the page, or into the turn under way.
import { settleOn } from './agent-terminal.js';
import { editableDraft, holds, lineEraseKeys, takeOut } from './codex-prompt.js';
import { codexDraft, codexQueued } from './codex-screen.js';

/**
 * @typedef {import('./codex-terminal.js').CodexTerminal} CodexTerminal
 */

/** A prompt longer than this is erased by its lines: hundreds of backspaces take several seconds. */
const backspacedAtMost = 100;

/**
 * Shift+Left returns only the last follow-up. Wait for it to leave the queue and appear in the
 * empty prompt before moving it to the page. No submit key belongs to this operation.
 * @param {CodexTerminal} terminal — the keys going to the session's box
 * @param {import('./composer.js').QueueAsked} asked
 * @returns {Promise<import('../public/model/composer.js').TakeBackOutcome>}
 */
export async function takeBackLast(terminal, { offered, sent }) {
  const screen = await terminal.read();
  if (screen === undefined) return { ok: false, error: 'asking' };
  const draft = editableDraft(screen, terminal.column);
  if (!draft.ok) return draft;
  if (draft.text !== '') return { ok: false, error: 'box-not-empty' };
  const queue = codexQueued(screen);
  const last = queue.at(-1);
  if (last === undefined) return { ok: false, error: 'empty' };
  if (offered !== undefined && last !== offered) return { ok: false, error: 'queue-changed' };
  // a paste shows by its mark alone: what it holds could not be told from the box
  if (/\[Pasted (?:text|Content) \d+ chars\]/.test(last)) return { ok: false, error: 'not-taken' };
  if (!(await terminal.keys('shift+left'))) return { ok: false, error: 'send-failed' };
  const recalled = await recalledPrompt(terminal, last, queue.length - 1);
  if (recalled === undefined) return { ok: false, error: 'not-taken' };
  // Undo soft wraps only when the whole recalled prompt agrees with one the page actually sent.
  const text = sent.findLast((prompt) => words(prompt) === words(recalled)) ?? recalled;
  return (await clearRecalled(terminal, recalled, text)) ? { ok: true, text } : { ok: false, error: 'box-not-cleared' };
}

/**
 * The message Codex queued last put into its turn under way, not left for the turn's end: Codex takes it back into its
 * box — Shift+Left — and Enter puts it in. Nothing queued — nothing to send.
 * @param {CodexTerminal} terminal — the keys going to the session's box
 * @returns {Promise<import('./prompt-box.js').Sent>}
 */
export async function sendLastNow(terminal) {
  const last = codexQueued((await terminal.read()) ?? '').at(-1);
  if (last === undefined) return { ok: false, error: 'empty' };
  if (!(await terminal.keys('shift+left'))) return { ok: false, error: 'send-failed' };
  if ((await settleOn(terminal, (now) => holds(now, last))) === undefined) return { ok: false, error: 'not-typed' };
  if (!(await terminal.keys('enter'))) return { ok: false, error: 'send-failed' };
  return (await settleOn(terminal, (now) => !holds(now, last))) === undefined ? { ok: false, error: 'not-taken' } : { ok: true };
}

/**
 * Reading the same prompt twice keeps a partial redraw or a terminal edit out of the page's box.
 * @param {CodexTerminal} terminal
 * @param {string} preview
 * @param {number} remaining
 * @returns {Promise<string | undefined>}
 */
async function recalledPrompt(terminal, preview, remaining) {
  /** @type {string | undefined} */
  let previous;
  const back = await settleOn(terminal, (now) => {
    const current = codexDraft(now);
    const stable = current === previous;
    previous = current;
    return stable && current !== undefined && matchesPreview(current, preview) && codexQueued(now).length === remaining;
  });
  return back === undefined ? undefined : codexDraft(back);
}

/**
 * Backspacing a long prompt can take several seconds. Ctrl+U removes the preceding text on
 * this line or the line break at its start. Soft wraps can only overestimate the key count.
 * @param {CodexTerminal} terminal
 * @param {string} recalled
 * @param {string} text
 */
async function clearRecalled(terminal, recalled, text) {
  if (recalled.length > backspacedAtMost) await terminal.keys(...lineEraseKeys(recalled, 'ctrl+u'));
  else await takeOut(terminal, recalled, text);
  return (await settleOn(terminal, (now) => codexDraft(now) === '')) !== undefined;
}

/** Keep literal punctuation, including ellipses, across soft wraps. @param {string} text */
function words(text) {
  return text.replace(/\s/g, '');
}

/**
 * Codex shortens long follow-ups in the queue, then restores the full text in the prompt.
 * @param {string} box
 * @param {string} preview
 */
function matchesPreview(box, preview) {
  const expected = words(preview);
  if (expected === '') return false;
  const actual = words(box);
  if (actual === expected) return true;
  return expected.endsWith('…') && expected.length > 1 && actual.length >= expected.length && actual.startsWith(expected.slice(0, -1));
}
