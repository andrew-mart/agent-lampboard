// @ts-check
// Claude Code's /model picker, driven for one session alone: its Enter saves the model as the default of every session,
// so it is never pressed there. The picker is opened with a single Enter, gone along with the arrows, each seen on the
// screen before the next, and answered with the key that applies the model and its effort to this session.
import { briefLooks, settleOn } from './agent-terminal.js';
import { inputBox } from './claude-screen.js';
import { choiceDialog } from './dialog.js';

/**
 * @typedef {import('./agent-terminal.js').Terminal} Terminal
 * @typedef {import('./dialog-steps.js').Steps} Steps
 * @typedef {import('./dialog-steps.js').TerminalDialog} TerminalDialog
 * @typedef {{ option: TerminalDialog['options'][number], level: number | undefined }} Choice — a model, and the effort set for it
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
 * @param {TerminalDialog} picker — as the terminal shows it
 * @param {Steps} steps
 * @returns {Promise<import('../public/model/dialog.js').DialogReply>}
 */
export async function answerModelPicker(terminal, picker, steps) {
  /** Where the arrows so far lead. @type {Choice | undefined} */
  let goal = chosenIn(picker);
  for (const [at, key] of steps.entries()) {
    // no key goes on from where the picker did not come to
    if (at > 0 && (await settleOn(terminal, (screen) => isAt(choiceDialog(screen), goal), briefLooks)) === undefined) return { ok: false, error: 'no-dialog' };
    if (!(await terminal.keys(key))) return { ok: false, error: 'send-failed' };
    goal = goal && beside(picker, goal, key);
  }
  return { ok: true };
}

/**
 * The model under the picker's cursor, and the effort set.
 * @param {TerminalDialog} picker
 * @returns {Choice | undefined}
 */
function chosenIn({ options, effort }) {
  const option = options.find(({ current }) => current);
  const level = effort?.levels.findIndex(({ current }) => current);
  return option === undefined ? undefined : { option, level };
}

/**
 * Where a key takes the picker: ↑ and ↓ to the model beside, the effort staying; ← and → to the effort beside.
 * @param {TerminalDialog} picker
 * @param {Choice} from
 * @param {Steps[number]} key
 * @returns {Choice | undefined} — none: another key, or nothing further that way
 */
function beside({ options, effort }, { option, level }, key) {
  if (key === 'up' || key === 'down') {
    const next = options[options.indexOf(option) + (key === 'down' ? 1 : -1)];
    return next === undefined ? undefined : { option: next, level };
  }
  if ((key !== 'left' && key !== 'right') || level === undefined) return undefined;
  const next = level + (key === 'right' ? 1 : -1);
  return effort?.levels[next] === undefined ? undefined : { option, level: next };
}

/**
 * Whether the picker's cursor is on the model, its effort set so.
 * @param {TerminalDialog | undefined} picker
 * @param {Choice | undefined} goal
 */
function isAt(picker, goal) {
  const chosen = picker?.sessionOnly === true ? chosenIn(picker) : undefined;
  if (chosen === undefined || goal === undefined || chosen.level !== goal.level) return false;
  return chosen.option.number === goal.option.number && chosen.option.label === goal.option.label;
}
