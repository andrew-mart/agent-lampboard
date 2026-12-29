// @ts-check
// The follow-ups Codex queued while it works — Tab in its box — reached one at a time, the last first: Shift+Left takes it
// out of the queue into the empty box. From there it goes back to the page, or into the turn under way.
import { settleOn } from './agent-terminal.js';
import { draftIn, takeOut } from './codex-box.js';
import { codexDraft, codexQueued, showsQueuedQuestion } from './codex-screen.js';
import { boxHolds, pasteMark } from './prompt-box.js';

/**
 * @typedef {import('./codex-terminal.js').CodexTerminal} CodexTerminal
 */

/**
 * What Shift+Left would take into the box; or why it may not be pressed: there is nothing, it opens a question that waits there first,
 * and it puts the follow-up in the place of a draft.
 * @param {string | undefined} screen
 * @param {'main' | 'side'} column
 * @returns {{ ok: true, last: string, others: number } | { ok: false, error: 'asking' | 'subagent' | 'side' | 'box-not-empty' | 'empty' }}
 *   last: as the queue shows it; others: how many stay in it
 */
function lastQueued(screen, column) {
  if (screen === undefined || showsQueuedQuestion(screen)) return { ok: false, error: 'asking' };
  const draft = draftIn(screen, column);
  if (!draft.ok) return draft;
  const queue = codexQueued(screen);
  const last = queue.at(-1);
  if (last === undefined) return { ok: false, error: 'empty' };
  return draft.text === '' ? { ok: true, last, others: queue.length - 1 } : { ok: false, error: 'box-not-empty' };
}

/**
 * The same, once a draft that is in the way is put by.
 * @param {CodexTerminal} terminal
 */
async function lastQueuedNow(terminal) {
  const screen = await terminal.read();
  const queued = lastQueued(screen, terminal.column);
  const isInTheWay = !queued.ok && queued.error === 'box-not-empty';
  return isInTheWay && (await terminal.stash.makeRoom({ seen: screen })) ? lastQueued(await terminal.read(), terminal.column) : queued;
}

/**
 * Shift+Left returns only the last follow-up. Wait for it to leave the queue and appear in the
 * empty prompt before moving it to the page. No submit key belongs to this operation.
 * @param {CodexTerminal} terminal — the keys going to the session's box
 * @param {import('./composer.js').QueueAsked} asked
 * @returns {Promise<import('../public/model/composer.js').TakeBackOutcome>}
 */
export async function takeBackLast(terminal, { offered, sent }) {
  const queued = await lastQueuedNow(terminal);
  if (!queued.ok) return queued;
  if (offered !== undefined && queued.last !== offered) return { ok: false, error: 'queue-changed' };
  // a paste shows by its mark alone: what it holds could not be told from the box
  if (pasteMark.test(queued.last)) return { ok: false, error: 'not-taken' };
  if (!(await terminal.keys('shift+left'))) return { ok: false, error: 'send-failed' };
  const recalled = await recalledPrompt(terminal, queued);
  if (recalled === undefined || !recalled.isWhole) return { ok: false, error: 'not-taken' };
  // Undo soft wraps only when the whole recalled prompt agrees with one the page actually sent.
  const text = sent.findLast((prompt) => words(prompt) === words(recalled.shown)) ?? recalled.shown;
  return (await takeOut(terminal, text)) ? { ok: true, text } : { ok: false, error: 'box-not-cleared' };
}

/**
 * The message Codex queued last put into its turn under way, not left for the turn's end: Codex takes it back into its
 * box — Shift+Left — and Enter puts it in. Nothing queued — nothing to send.
 * @param {CodexTerminal} terminal — the keys going to the session's box
 * @returns {Promise<import('./prompt-box.js').Sent>}
 */
export async function sendLastNow(terminal) {
  const queued = await lastQueuedNow(terminal);
  if (!queued.ok) return queued;
  if (!(await terminal.keys('shift+left'))) return { ok: false, error: 'send-failed' };
  const recalled = await recalledPrompt(terminal, queued);
  if (recalled === undefined) return { ok: false, error: 'not-typed' };
  if (!(await terminal.keys('enter'))) return { ok: false, error: 'send-failed' };
  return (await settleOn(terminal, (now) => !boxHolds(terminal.box, now, recalled.shown))) === undefined ? { ok: false, error: 'not-taken' } : { ok: true };
}

/**
 * The follow-up in the box, once it has left the queue. Reading the same prompt twice keeps a partial redraw or a terminal edit
 * out of the page's box, and out of the turn under way.
 * @param {CodexTerminal} terminal
 * @param {{ last: string, others: number }} queued
 * @returns {Promise<{ shown: string, isWhole: boolean } | undefined>} — isWhole: false of one taller than the box, whose end
 *   shows alone
 */
async function recalledPrompt(terminal, { last, others }) {
  /** @type {string | undefined} */
  let shown;
  const back = await settleOn(terminal, (now) => {
    const before = shown;
    shown = codexDraft(now);
    if (shown === undefined || shown !== before || codexQueued(now).length !== others) return false;
    return matchesPreview(shown, last) || terminal.box.isCutAbove(now);
  });
  return back === undefined || shown === undefined ? undefined : { shown, isWhole: !terminal.box.isCutAbove(back) };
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
