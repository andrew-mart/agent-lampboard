// @ts-check
// An answer from the page to what an agent asks in its terminal: the keys and words the terminal would get. The question
// may be answered in the terminal meanwhile, or taken back by the agent, and another asked in its place: a key goes there
// only right after a look that shows the question it answers.
import { dialogPrint } from '../public/model/dialog.js';
import { briefLooks, settleOn, showsEndOf } from './agent-terminal.js';

/**
 * @typedef {import('./agent-terminal.js').AgentTerminal} AgentTerminal
 * @typedef {import('../public/model/dialog.js').Dialog} Dialog
 * @typedef {import('../public/model/dialog.js').DialogReply} DialogReply
 * @typedef {import('../public/model/dialog.js').DialogStep} DialogStep
 */

/** A pause between the keys of an answer: a digit opens "Type something" for the words that follow, the dialog redrawn first. */
const answerStepMs = 150;

/**
 * An answer to what the agent asks, all of it by keys and words.
 * @param {AgentTerminal} terminal
 * @param {{ steps: readonly DialogStep[], shown: string }} answer — shown: the options the page showed (dialogPrint)
 * @returns {Promise<DialogReply>}
 */
export function answerDialog(terminal, { steps, shown }) {
  return answerWhileShown(terminal, shown, (asked) => typeAnswer(terminal, asked, steps));
}

/**
 * An answer given only while the terminal shows the same as the page did: in the prompt box its keys would be typed as
 * text, and a card clicked again once its keys opened the next screen answers nothing there.
 * @param {AgentTerminal} terminal
 * @param {string} shown — the options the page showed (dialogPrint)
 * @param {(asked: Dialog, screen: string) => Promise<DialogReply>} answer
 * @returns {Promise<DialogReply>}
 */
export async function answerWhileShown(terminal, shown, answer) {
  const screen = await terminal.read();
  const dialog = screen === undefined ? undefined : terminal.box.dialogOf(screen);
  if (screen === undefined || dialog === undefined || dialogPrint(dialog) !== shown) return { ok: false, error: 'no-dialog' };
  return answer(dialog, screen);
}

/**
 * The keys and words of an answer, one after another, while the agent asks the same.
 * @param {AgentTerminal} terminal
 * @param {Dialog} asked — what it asks, just read
 * @param {readonly DialogStep[]} steps
 * @returns {Promise<DialogReply>}
 */
export async function typeAnswer(terminal, asked, steps) {
  const { dialogOf } = terminal.box;
  for (const [at, step] of steps.entries()) {
    const before = steps[at - 1];
    /** @param {string} screen */
    const goesOn = (screen) => asksStill(dialogOf(screen), asked) || (before !== undefined && 'text' in before && holdsWords(terminal, screen, before.text));
    if (before !== undefined && (await settleOn(terminal, goesOn, briefLooks)) === undefined) return { ok: false, error: 'no-dialog' };
    const taken = 'key' in step ? await terminal.keys(step.key) : await terminal.text(step.text);
    if (!taken) return { ok: false, error: 'send-failed' };
    await terminal.wait(answerStepMs);
  }
  return { ok: true };
}

/**
 * Whether own words stand where they were typed: long ones push the question they answer out of a small screen. Not in the
 * prompt box, back in the question's place: Enter would send them as a prompt.
 * @param {AgentTerminal} terminal
 * @param {string} screen
 * @param {string} words
 */
function holdsWords(terminal, screen, words) {
  return terminal.box.textIn(screen) === undefined && showsEndOf(screen, words);
}

/**
 * Whether what the agent asks now is what was asked: all it said over the answers it says still. The answers change with
 * the keys — the cursor goes along them, one is ticked, own words take a choice's place. So does the line of several
 * questions' tabs: of these the question itself tells, the last line.
 * @param {Dialog | undefined} now
 * @param {Dialog} asked
 */
function asksStill(now, asked) {
  return now !== undefined && (asked.tabs ? asked.lines.slice(-1) : asked.lines).every((line) => now.lines.includes(line));
}
