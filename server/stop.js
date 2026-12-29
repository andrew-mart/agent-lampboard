// @ts-check
// Stopping a turn from the page, as Esc in the terminal does. If Claude had not started on the prompt yet, Claude Code
// takes it back into its prompt box; the page takes it over from there and the box is emptied (the text stays in the
// terminal's history). What Claude Code has open of its own — its help, a list, a search — takes an Esc for itself, and the
// turn goes on: its screen does not always tell so, its record of the session does.
import { briefLooks, settleLooks, stepMs } from './agent-terminal.js';
import { isBoxCovered, withBoxUncovered } from './btw.js';
import { inputBox, shownInBox, textInBox } from './claude-screen.js';
import { clearBox } from './rewind.js';

/**
 * @typedef {{ ok: true, prompt: string | undefined } | import('../public/model/refusals.js').Refused<'interrupt'>} StopOutcome
 *   asking: something else would take the Esc, or took it
 */

/** How many times Esc is pressed at most for the turn. */
const stopTries = 3;

/**
 * @param {import('./stash.js').StashingTerminal} terminal
 * @param {object} prompts
 * @param {readonly string[]} prompts.sent — those the page typed into this terminal lately, the latest last
 * @param {import('./composer.js').Unanswered} prompts.unanswered
 * @returns {Promise<StopOutcome>}
 */
export async function driveStop(terminal, { sent, unanswered }) {
  let before = await terminal.read();
  // what lies over the box takes an Esc of its own, and the turn goes on: it is closed first. What Claude Code may ask by then
  // is left to be answered
  if (before !== undefined && isBoxCovered(before)) {
    before = await withBoxUncovered(terminal);
    if (before === undefined || isBoxCovered(before) || terminal.box.asks(before)) return { ok: false, error: 'asking' };
  }
  // the prompt goes back into an empty box alone
  if (before !== undefined && (shownInBox(before) ?? '') !== '') {
    await terminal.stash.makeRoom({ seen: before, isUrgent: true });
    before = await terminal.read();
    if (before === undefined || terminal.box.asks(before)) return { ok: false, error: 'asking' };
  }
  for (let tries = 0; tries < stopTries; tries++) {
    if (!(await terminal.keys('esc'))) return { ok: false, error: 'send-failed' };
    const { goesOn, back } = await afterEsc(terminal, before ?? '');
    if (back !== undefined) {
      // a transcript that cannot be read has nothing to tell, and the prompt may be one of the page's
      const last = await unanswered().catch(() => undefined);
      const prompt = textInBox(back, { typed: sent, written: last?.text });
      // the page takes it over; one that nobody has whole stays there
      return prompt !== undefined && (await clearBox(terminal)) ? { ok: true, prompt } : { ok: false, error: 'box-not-cleared' };
    }
    if (!goesOn) return { ok: true, prompt: undefined };
    before = await terminal.read();
    if (before === undefined || terminal.box.asks(before)) break;
  }
  return { ok: false, error: 'asking' };
}

/**
 * What an Esc came to: whether the turn goes on all the same, and the screen once Claude Code took the prompt back into its box.
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @param {string} before — the screen it was pressed on
 * @returns {Promise<{ goesOn: boolean, back?: string }>}
 */
async function afterEsc(terminal, before) {
  const hadBox = shownInBox(before) !== undefined;
  // never over a draft of someone's
  const wasEmpty = inputBox(before) === '';
  const marks = interruptMarks(before);
  for (let look = 0; look < settleLooks; look++) {
    const screen = (await terminal.read()) ?? '';
    if (wasEmpty && (shownInBox(screen) ?? '') !== '') return { goesOn: false, back: screen };
    // a turn Claude had started on gets one more mark on the screen and gives nothing back: no need to wait
    if (interruptMarks(screen) > marks) return { goesOn: false };
    const status = await terminal.status();
    // waiting: for an answer to what it asks
    const goesOn = status === 'busy' || status === 'waiting';
    if (goesOn && look >= briefLooks) return { goesOn };
    // a question was in the box's place: Esc declined it, nothing comes back
    if (!goesOn && !hadBox) return { goesOn };
    await terminal.wait(stepMs);
  }
  return { goesOn: false };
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
 * "⎿  Interrupted · What should Claude do instead?", "⎿  Interrupted by user" — under a stopped answer or tool call; under a
 * prompt with no answer yet that is not given back, a message being in the queue, "∷ Interrupted · …".
 * @param {string} screen
 */
function interruptMarks(screen) {
  return screen.match(/^\s*\S\s+Interrupted\b/gm)?.length ?? 0;
}
