// @ts-check
// Stopping a turn from the page, as Esc in the terminal does. If Claude had not started on the prompt yet, Claude Code
// takes it back into its prompt box; the page takes it over from there and the box is emptied (the text stays in the
// terminal's history). What Claude Code has open of its own — its help, a list, a search — takes an Esc for itself, and the
// turn goes on: its screen does not always tell so, its record of the session does.
import { briefLooks, settleLooks, settleOn, squash, stepMs } from './agent-terminal.js';
import { isBoxCovered, withBoxUncovered } from './btw.js';
import { inputBox } from './claude-screen.js';

/**
 * @typedef {{ ok: true, prompt: string | undefined } | { ok: false, error: 'asking' | 'send-failed' | 'box-not-cleared' }} StopOutcome
 *   asking: something else would take the Esc, or took it
 */

/** How many times Esc is pressed at most for the turn. */
const stopTries = 3;

/**
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @param {readonly string[]} sent — prompts the page typed into this terminal lately: the box shows a prompt wrapped at
 *   the terminal's width, where a wrap and a new line look the same, so the exact text comes from here
 * @returns {Promise<StopOutcome>}
 */
export async function driveStop(terminal, sent) {
  let before = await terminal.read();
  // what lies over the box takes an Esc of its own, and the turn goes on: it is closed first. What Claude Code may ask by then
  // is left to be answered
  if (before !== undefined && isBoxCovered(before)) {
    before = await withBoxUncovered(terminal);
    if (before === undefined || isBoxCovered(before) || terminal.box.asks(before)) return { ok: false, error: 'asking' };
  }
  for (let tries = 0; tries < stopTries; tries++) {
    if (!(await terminal.keys('esc'))) return { ok: false, error: 'send-failed' };
    const { goesOn, back } = await afterEsc(terminal, before ?? '');
    if (back !== undefined) return takeOver(terminal, exactText(back, sent));
    if (!goesOn) return { ok: true, prompt: undefined };
    before = await terminal.read();
    if (before === undefined || terminal.box.asks(before)) break;
  }
  return { ok: false, error: 'asking' };
}

/**
 * What an Esc came to: whether the turn goes on all the same, and the prompt Claude Code took back into its box.
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @param {string} before — the screen it was pressed on
 * @returns {Promise<{ goesOn: boolean, back?: string }>}
 */
async function afterEsc(terminal, before) {
  const box = inputBox(before);
  const marks = interruptMarks(before);
  for (let look = 0; look < settleLooks; look++) {
    const screen = (await terminal.read()) ?? '';
    const back = box === undefined ? undefined : takenBack(screen, box);
    if (back !== undefined) return { goesOn: false, back };
    // a turn Claude had started on gets one more mark on the screen and gives nothing back: no need to wait
    if (interruptMarks(screen) > marks) return { goesOn: false };
    const status = await terminal.status();
    // waiting: for an answer to what it asks
    const goesOn = status === 'busy' || status === 'waiting';
    if (goesOn && look >= briefLooks) return { goesOn };
    // a question was in the box's place: Esc declined it, nothing comes back
    if (!goesOn && box === undefined) return { goesOn };
    await terminal.wait(stepMs);
  }
  return { goesOn: false };
}

/**
 * The prompt Claude Code took back, out of its box for the page's.
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @param {string} prompt
 * @returns {Promise<StopOutcome>}
 */
async function takeOver(terminal, prompt) {
  await terminal.keys('esc', 'esc');
  const emptied = await settleOn(terminal, (screen) => inputBox(screen) === '');
  return emptied === undefined ? { ok: false, error: 'box-not-cleared' } : { ok: true, prompt };
}

/**
 * Esc alone: agents but Claude Code stop their turn and give no prompt back.
 * @param {import('./agent-terminal.js').Terminal} terminal
 * @returns {Promise<StopOutcome>}
 */
export async function stopByEsc(terminal) {
  return (await terminal.keys('esc')) ? { ok: true, prompt: undefined } : { ok: false, error: 'send-failed' };
}

/**
 * The prompt as it was sent, if the page sent it; a prompt typed in the terminal comes as the box shows it.
 * @param {string} box
 * @param {readonly string[]} sent
 * @returns {string}
 */
function exactText(box, sent) {
  const original = sent.findLast((text) => squash(text) === squash(box));
  return original === undefined ? box : original;
}

/**
 * "⎿  Interrupted · What should Claude do instead?", "⎿  Interrupted by user" — under a stopped answer or tool call; under a
 * prompt with no answer yet that is not given back, a message being in the queue, "∷ Interrupted · …".
 * @param {string} screen
 */
function interruptMarks(screen) {
  return screen.match(/^\s*\S\s+Interrupted\b/gm)?.length ?? 0;
}

/**
 * The prompt Claude Code took back: text the box holds now and did not hold before Esc.
 * @param {string} screen
 * @param {string} before — the box before Esc
 * @returns {string | undefined}
 */
function takenBack(screen, before) {
  const now = inputBox(screen);
  return now === '' || now === before ? undefined : now;
}
