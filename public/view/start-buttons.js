// @ts-check
// What a new tab or a new workspace can start with, a button for each.
import { agentMark } from './agent-marks.js';
import { drawnButton } from './icon-button.js';
import { icon } from './icons.js';

/** @typedef {import('../model/herdr-commands.js').TabStart} TabStart */

/**
 * Named on hover, they fit on one line in a narrow sidebar.
 * @param {Pick<import('../model/herdr.js').HerdrLayout, 'claudeGpt' | 'agy'>} installed — on the viewer's computer, besides Claude
 *   Code and Codex
 * @param {string} className — theirs, each with its own word after it: herdr-new-shell
 * @param {(start: TabStart) => void} onStart
 * @returns {HTMLButtonElement[]}
 */
export function startButtons({ claudeGpt, agy }, className, onStart) {
  /** @param {TabStart} start @param {string} word @param {string} name */
  const button = (start, word, name) => {
    // a terminal by its icon, the agents by their own marks — as in the usage rows
    const made = drawnButton(`${className}-${word}`, start === 'shell' ? icon('shell') : agentMark(start), name);
    made.addEventListener('click', () => onStart(start));
    return made;
  };
  return [
    button('shell', 'shell', 'Terminal'),
    button('claude', 'claude', 'Claude Code (Enter)'),
    ...(claudeGpt === true ? [button('claude-gpt', 'gpt', 'Claude GPT')] : []),
    button('codex', 'codex', 'Codex'),
    ...(agy === true ? [button('agy', 'agy', 'Antigravity CLI')] : []),
  ];
}
