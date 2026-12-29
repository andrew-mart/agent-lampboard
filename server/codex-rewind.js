// @ts-check
// Rewinding a live Codex session from the page: its backtrack, driven with keys in its terminal. Esc, Esc browses its
// prompts, the newest first; ← and → step between them; Enter reverts the conversation to before the one browsed and
// puts it back into the box. The one browsed — drawn in reverse video — is checked by its text before Enter: on any
// surprise Esc leaves, and nothing is reverted. Codex reverts the conversation alone: files stay as they are.
import { endsDrawn, isSameDrawn, settleOn, startsDrawn, withoutStyles } from './agent-terminal.js';
import { takeOut } from './codex-box.js';
import { codexBrowsedPrompt, codexDraft, codexInputBox } from './codex-screen.js';

/** What Codex says after one Esc with an empty box, while it waits for a prompt. */
const primedMarker = 'esc again to edit previous message';
/** Its footer while it browses its prompts. */
const browsingMarker = /Browsing\b.*\brewind\b/;
const revertedMarker = 'Conversation reverted';
/** How far from the counted prompt to look for it: Codex may list a prompt or two the count did not. */
const searchSteps = [0, 1, -1, 2, -2, 3, -3];
/** Codex draws the prompt browsed within a second or so after the keys. */
const browseStepMs = 150;
const browseLooks = 10;

/**
 * @param {import('./stash.js').StashingTerminal & import('./agent-terminal.js').StyledTerminal} terminal
 * @param {{ stepsUp: number, prompt: string }} options — stepsUp: how far from the newest prompt the one to rewind to is,
 *   the newest one 1
 * @returns {Promise<import('./rewind.js').RewindOutcome>}
 */
export async function driveCodexRewind(terminal, { stepsUp, prompt }) {
  const screen = await terminal.read();
  if (screen === undefined || codexInputBox(screen) === undefined) return { ok: false, error: 'screen-unreadable' };
  // its backtrack starts from an empty box
  if (codexDraft(screen) !== '' && !(await terminal.stash.makeRoom({ seen: screen }))) return { ok: false, error: 'box-not-cleared' };
  await terminal.keys('esc');
  if ((await settleOn(terminal, (next) => next.includes(primedMarker))) === undefined) return { ok: false, error: 'menu-not-shown' };
  await terminal.keys('esc');
  if ((await settleOn(terminal, (next) => browsingMarker.test(next))) === undefined) return { ok: false, error: 'menu-not-shown' };
  if (!(await browseTo(terminal, { stepsUp, prompt }))) {
    await leaveBrowsing(terminal);
    return { ok: false, error: 'message-not-found' };
  }
  await terminal.keys('enter');
  const after = await settleOn(terminal, (next) => next.includes(revertedMarker) && !browsingMarker.test(next));
  if (after === undefined) return { ok: false, error: 'not-finished' };
  // the prompt Codex put back into its box goes to the page's: it is taken out of Codex's box
  return { ok: true, restoredPrompt: (codexDraft(after) ?? '') !== '' && (await takeOut(terminal, prompt)) };
}

/**
 * Leaves browsing with Esc, nothing reverted — only while Codex browses: anywhere else Esc would do something else.
 * @param {import('./agent-terminal.js').Terminal} terminal
 */
async function leaveBrowsing(terminal) {
  if (!browsingMarker.test((await terminal.read()) ?? '')) return;
  await terminal.keys('esc');
  await settleOn(terminal, (next) => !browsingMarker.test(next));
}

/**
 * Browses to the counted prompt, checked by its text; else to its neighbours.
 * @param {import('./agent-terminal.js').StyledTerminal} terminal
 * @param {{ stepsUp: number, prompt: string }} options
 * @returns {Promise<boolean>} — whether Codex browses it now
 */
async function browseTo(terminal, { stepsUp, prompt }) {
  const furthest = stepsUp + Math.max(...searchSteps);
  for (const step of searchSteps) {
    const target = stepsUp + step;
    if (target < 1) continue;
    // → past the newest prompt stays on it, whatever their number
    await terminal.keys(...repeat('right', furthest), ...repeat('left', target - 1));
    const browsed = await browsedOnceDrawn(terminal);
    if (browsed === undefined) return false;
    if (isPrompt(browsed, prompt)) return true;
  }
  return false;
}

/** @typedef {NonNullable<ReturnType<typeof codexBrowsedPrompt>>} BrowsedPrompt */

/**
 * The prompt Codex shows browsed once it has drawn the keys: the same on two looks running; none: it browses no more.
 * @param {import('./agent-terminal.js').StyledTerminal} terminal
 * @returns {Promise<BrowsedPrompt | undefined>}
 */
async function browsedOnceDrawn(terminal) {
  /** @type {BrowsedPrompt | undefined} */
  let last;
  for (let look = 0; look < browseLooks; look++) {
    await terminal.wait(browseStepMs);
    const styled = await terminal.styled();
    const browsed = styled === undefined || !browsingMarker.test(withoutStyles(styled)) ? undefined : codexBrowsedPrompt(styled);
    if (browsed !== undefined && browsed.text === last?.text) return browsed;
    last = browsed;
  }
  return last;
}

/**
 * Whether the prompt browsed is this one, spaces aside: all of it; or, of one taller than the room for it, its beginning or its
 * end. A shorter prompt this one begins with is another.
 * @param {BrowsedPrompt} browsed
 * @param {string} prompt
 */
function isPrompt({ text, isWhole }, prompt) {
  return isWhole ? isSameDrawn(prompt, text) : text.trim() !== '' && (startsDrawn(prompt, text) || endsDrawn(prompt, text));
}

/**
 * @param {string} key
 * @param {number} times
 * @returns {string[]}
 */
function repeat(key, times) {
  return Array.from({ length: Math.max(0, times) }, () => key);
}
