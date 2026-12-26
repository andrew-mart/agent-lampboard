// @ts-check
// An answer from the page to what an agent asks in its terminal: the keys and words the terminal would get.
import { dialogPrint } from '../public/model/dialog.js';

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
  return answerWhileShown(terminal, shown, () => typeAnswer(terminal, steps));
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
 * The keys and words of an answer, one after another.
 * @param {AgentTerminal} terminal
 * @param {readonly DialogStep[]} steps
 * @returns {Promise<DialogReply>}
 */
export async function typeAnswer(terminal, steps) {
  for (const step of steps) {
    const taken = 'key' in step ? await terminal.keys(step.key) : await terminal.text(step.text);
    if (!taken) return { ok: false, error: 'send-failed' };
    await terminal.wait(answerStepMs);
  }
  return { ok: true };
}
