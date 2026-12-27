// @ts-check
// Claude Code's /model picker, opened for the page to answer: its Enter saves the model as the default of every session, so
// none is pressed there — the picker is opened with a single one, and answered with the key that applies the model and its
// effort to this session (claude-dialog.js).
import { settleOn } from './agent-terminal.js';
import { choiceDialog } from './claude-dialog.js';
import { inputBox } from './claude-screen.js';

/** @param {string} screen */
export function showsModelPicker(screen) {
  return choiceDialog(screen)?.sessionOnly === true;
}

/**
 * The picker opened from the empty prompt box: the command is seen there whole before Enter, and Enter is pressed once — a
 * second one, in the picker, would save its model as the default.
 * @param {import('./agent-terminal.js').Terminal} terminal
 * @returns {Promise<import('./prompt-box.js').Sent>}
 */
export async function openModelPicker(terminal) {
  if (!(await terminal.text('/model'))) return { ok: false, error: 'send-failed' };
  if ((await settleOn(terminal, (screen) => inputBox(screen) === '/model')) === undefined) return { ok: false, error: 'not-typed' };
  if (!(await terminal.keys('enter'))) return { ok: false, error: 'send-failed' };
  return (await settleOn(terminal, showsModelPicker)) === undefined ? { ok: false, error: 'model-unavailable' } : { ok: true };
}
