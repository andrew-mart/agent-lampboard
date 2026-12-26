// @ts-check
// What a new tab or a new workspace can start with, to pick from.
import { agentMark } from './agent-marks.js';
import { icon } from './icons.js';

/**
 * What a new tab can start with, drawn: a terminal by its icon, the agents by their own marks — as in the usage rows.
 * @param {import('../model/herdr-commands.js').TabStart} start
 * @returns {Element}
 */
export function startMark(start) {
  return start === 'shell' ? icon('shell') : agentMark(start);
}
