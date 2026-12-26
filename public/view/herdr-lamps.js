// @ts-check
// The lamps beside herdr's agents, in the sidebar, the tab bar and the tab switcher: what an agent is at, and whether a
// microphone is on in its tab.
import { jokeAt, storyAt } from '../model/stories.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { waverInOwnTime } from './lamp-time.js';
import { restingRobot } from './rest.js';
import { workingRobots } from './robot.js';

/**
 * The agents whose lamps are kept lit to come back to (model/lamps.js).
 * @typedef {object} KeptLamps
 * @property {(pane: import('../model/herdr.js').HerdrPane) => boolean} isLit
 * @property {(pane: import('../model/herdr.js').HerdrPane) => void} toggle — kept lit from now on, or let go out
 */

/**
 * What the button that keeps an agent's lamp lit is named by: what it does now.
 * @param {boolean} isLit
 * @returns {string}
 */
export function keepTitle(isLit) {
  return isLit ? 'Let its lamp go out: no need to come back' : 'Keep its lamp lit, to come back to later (Ctrl+Q)';
}

/** @type {Readonly<Record<import('../model/lamps.js').Lamp, string>>} */
const lampNames = { working: 'Working', blocked: 'Waiting for you', ready: 'Done — its answer not seen yet', kept: 'Kept lit, to come back to', idle: 'Idle', unknown: 'No agent' };

/**
 * The lamp beside an agent: its robots' story while it works, a robot at rest with a joke once its answer is ready
 * and not seen — its workspace's story and joke: its agents all show them, telling the project — and nothing while
 * it is idle.
 * @param {import('../model/lamps.js').Lamp} lamp
 * @param {number} workspace — its workspace's number
 * @param {number} elapsed — how long it has been at work, for the robots' story to go on from
 * @returns {HTMLElement}
 */
function statusDot(lamp, workspace, elapsed) {
  // an attribute, not a class: .working is the feed's own "Working…" line
  return h('span', { className: 'herdr-status', title: lampNames[lamp], attrs: { 'data-status': lamp } }, sceneOf(lamp, workspace, elapsed));
}

/**
 * What the lamp shows: a drawing, or none — a plain lamp, drawn by its style.
 * @param {import('../model/lamps.js').Lamp} lamp
 * @param {number} workspace
 * @param {number} elapsed
 * @returns {Element[]}
 */
function sceneOf(lamp, workspace, elapsed) {
  switch (lamp) {
    case 'working':
      return [workingRobots(storyAt(workspace), elapsed)];
    case 'ready':
      return [restingRobot(jokeAt(workspace))];
    // kept lit to come back to: a plain green lamp, with robots and with lamps alike, drawn by its style
    case 'kept':
    case 'idle':
    case 'blocked':
    case 'unknown':
      return [];
    default: {
      /** @type {never} */
      const unexpected = lamp;
      throw new Error(`No lamp ${String(unexpected)}`);
    }
  }
}

/**
 * A lamp whose robots go on with their story from when the clock first saw it at work.
 * @param {ReturnType<typeof import('./work-clock.js').createWorkClock>} clock
 * @param {string} key — the agent's, the tab's, the workspace's id: how long it has been at work
 * @param {number} workspace — its workspace's number: whose story and joke it shows
 * @param {import('../model/lamps.js').Lamp} lamp
 */
export function lampOf(clock, key, workspace, lamp) {
  const dot = statusDot(lamp, workspace, clock.elapsed(key, lamp === 'working'));
  // a lamp at work wavers in its own time, not with the others
  if (lamp === 'working') waverInOwnTime(dot, key);
  return dot;
}

/**
 * A lit microphone takes priority when several calls share a tab or workspace.
 * @param {readonly import('../model/herdr.js').HerdrPane[]} panes
 * @returns {HTMLElement[]}
 */
export function voiceLamp(panes) {
  const state = panes.some((pane) => pane.voice === 'live') ? 'live' : panes.some((pane) => pane.voice === 'muted') ? 'muted' : undefined;
  if (state === undefined) return [];
  const title = state === 'live' ? 'Voice mode · microphone on' : 'Voice mode · microphone muted';
  return [h('span', { className: 'voice-lamp', title, attrs: { role: 'img', 'aria-label': title, 'data-voice': state } }, [icon(state === 'live' ? 'mic' : 'micOff')])];
}
