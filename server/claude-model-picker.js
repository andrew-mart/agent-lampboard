// @ts-check
// Claude Code's /model picker, driven for one session alone: its Enter saves the model as the default of every session,
// so it is never pressed there. The picker is opened with a single Enter, gone along with the arrows, each seen on the
// screen before the next, and answered with the key that applies the model and its effort to this session.
import { briefLooks, settleOn } from './agent-terminal.js';
import { inputBox } from './claude-screen.js';
import { choiceDialog } from './dialog.js';

/**
 * @typedef {import('./agent-terminal.js').Terminal} Terminal
 * @typedef {import('../public/model/dialog.js').Dialog} Dialog
 * @typedef {import('../public/model/dialog.js').DialogOption} DialogOption
 * @typedef {{ option: DialogOption, level: number | undefined }} Choice — a model, and the effort set for it
 */

/** @param {string} screen */
export function showsModelPicker(screen) {
  return choiceDialog(screen)?.sessionOnly === true;
}

/**
 * The picker opened from the empty prompt box: the command is seen there whole before Enter, and Enter is pressed once — a
 * second one, in the picker, would save its model as the default.
 * @param {Terminal} terminal
 * @returns {Promise<import('./prompt-box.js').Sent>}
 */
export async function openModelPicker(terminal) {
  if (!(await terminal.text('/model'))) return { ok: false, error: 'send-failed' };
  if ((await settleOn(terminal, (screen) => inputBox(screen) === '/model')) === undefined) return { ok: false, error: 'not-typed' };
  if (!(await terminal.keys('enter'))) return { ok: false, error: 'send-failed' };
  return (await settleOn(terminal, showsModelPicker)) === undefined ? { ok: false, error: 'model-unavailable' } : { ok: true };
}

/**
 * The picker answered: left with Esc, gone along by an arrow, or a model picked at its effort for this session — arrows to
 * it, then the session key. The view may scroll while moving, so each step's model is known by its number and label.
 * @param {Terminal} terminal
 * @param {Dialog} dialog — the picker as the terminal shows it
 * @param {readonly import('../public/model/dialog.js').DialogStep[]} steps
 * @returns {Promise<import('../public/model/dialog.js').DialogReply>}
 */
export async function answerModelPicker(terminal, dialog, steps) {
  const last = steps.at(-1);
  if (last === undefined || !('key' in last)) return { ok: false, error: 'no-dialog' };
  if (steps.length === 1 && (last.key === 'esc' || last.key === 'up' || last.key === 'down')) return pressOnce(terminal, last.key);
  if (last.key !== 's') return { ok: false, error: 'no-dialog' };
  const current = dialog.options.find((option) => option.current);
  let at = current === undefined ? undefined : { option: current, level: dialog.picker?.chosen };
  for (const move of steps.slice(0, -1)) {
    if (at === undefined || !('key' in move)) return { ok: false, error: 'no-dialog' };
    const goal = beside(dialog, at, move.key);
    if (goal === undefined) return { ok: false, error: 'no-dialog' };
    if (!(await terminal.keys(move.key))) return { ok: false, error: 'send-failed' };
    if ((await settleOn(terminal, (screen) => isAt(choiceDialog(screen), goal), briefLooks)) === undefined) return { ok: false, error: 'no-dialog' };
    at = goal;
  }
  return pressOnce(terminal, 's');
}

/**
 * @param {Terminal} terminal
 * @param {string} key
 * @returns {Promise<import('../public/model/dialog.js').DialogReply>}
 */
async function pressOnce(terminal, key) {
  return (await terminal.keys(key)) ? { ok: true } : { ok: false, error: 'send-failed' };
}

/**
 * Where an arrow takes the picker: ↑ and ↓ to the model beside, the effort staying; ← and → to the effort beside.
 * @param {Dialog} dialog
 * @param {Choice} at
 * @param {import('../public/model/dialog.js').DialogKey} key
 * @returns {Choice | undefined} — none: another key, or nothing further that way
 */
function beside(dialog, { option, level }, key) {
  if (key === 'up' || key === 'down') {
    const next = dialog.options[dialog.options.indexOf(option) + (key === 'down' ? 1 : -1)];
    return next === undefined ? undefined : { option: next, level };
  }
  if ((key !== 'left' && key !== 'right') || level === undefined) return undefined;
  const next = level + (key === 'right' ? 1 : -1);
  return dialog.picker?.levels[next] === undefined ? undefined : { option, level: next };
}

/**
 * Whether the picker's cursor is on the model, its effort set so.
 * @param {Dialog | undefined} picker
 * @param {Choice} goal
 */
function isAt(picker, goal) {
  if (picker?.sessionOnly !== true || picker.picker?.chosen !== goal.level) return false;
  return picker.options.some((option) => option.current && option.key === goal.option.key && option.label === goal.option.label);
}
