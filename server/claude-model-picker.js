// @ts-check
// Claude Code's /model picker, driven for one session alone: its Enter saves the model as the default of every session,
// so it is never pressed there. The picker is opened with a single Enter, gone along with the arrows, each seen on the
// screen before the next, and answered with the key that applies the model and its effort to this session.
import { settleOn } from './agent-terminal.js';
import { choiceDialog } from './claude-dialog.js';
import { inputBox } from './claude-screen.js';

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
 * Whether the picker is where these arrows lead: from anywhere else the next key would pick a model, or an effort, nobody chose. The
 * view may scroll on the way, so the model is known by its number and label.
 * @param {TerminalDialog | undefined} now
 * @param {{ from: TerminalDialog, arrows: Steps }} way — from: the picker as it was before them
 */
export function isWhereArrowsLead(now, { from, arrows }) {
  /** @type {Choice | undefined} */
  let goal = chosenIn(from);
  for (const key of arrows) goal = goal && beside(from, goal, key);
  return isAt(now, goal);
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
