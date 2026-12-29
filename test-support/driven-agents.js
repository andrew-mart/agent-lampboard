// @ts-check
// The composer over an agent made up (simulated-agents.js), its session in a pane, and what the page is told of that session.
import { composerOver } from './agents.js';
import { inPane } from './session-place.js';
import { onWindows } from './simulated-agents.js';

/**
 * @typedef {ReturnType<typeof composerOver>} Composer
 * @typedef {import('./simulated-agents.js').SimulatedAgent} SimulatedAgent
 */

export const session = '7d4e1b20-2222-4333-8444-955566667777';
/** The side conversation that a question of Codex's opens. */
export const side = '01a292ae-3e02-7252-9e03-e31e82094a06';

/** @param {'busy' | 'idle' | 'waiting'} status @returns {(agent: SimulatedAgent) => Composer} */
export const claudeIs = (status) => (agent) => composerOver({ herdr: agent.run, find: inPane({ agent: 'claude', pane: 'w1:p1', status }) });
/**
 * @param {'busy' | 'idle'} status
 * @param {Pick<import('./agents.js').ToldOfPanes, 'codexCtrlKeys' | 'codexLength'>} [told] - codexCtrlKeys: win32 — on Windows
 * @returns {(agent: SimulatedAgent) => Composer}
 */
export const codexIs = (status, { codexCtrlKeys = 'keys', ...told } = {}) => (agent) =>
  composerOver({
    ...told,
    herdr: (codexCtrlKeys === 'win32' ? onWindows(agent) : agent).run,
    codexCtrlKeys,
    find: (id) => inPane({ agent: 'codex', pane: 'w1:p1', status, ...(id === side ? { column: 'side' } : hasJustAsked(agent) ? { side } : {}) })(id),
  });
/** Codex on every system: what its box is typed into differs. @type {readonly (readonly [codex: string, codexIs: typeof codexIs])[]} */
export const codexes = [['Codex', codexIs], ['Codex on Windows', (status, told) => codexIs(status, { ...told, codexCtrlKeys: 'win32' })]];
/** @param {SimulatedAgent} agent */
const hasJustAsked = ({ sent }) => sent.at(-1) === 'enter' && sent.at(-2)?.startsWith('/btw ') === true;

/** What the agent's terminal shows. @param {SimulatedAgent} agent */
export async function screenOf(agent) {
  const read = await agent.run(['pane', 'read', 'w1:p1', '--source', 'visible', '--format', 'text']);
  return read.ok ? read.text : '';
}
/** Keys pressed by somebody at the terminal. @param {SimulatedAgent} agent @param {...string} keys */
export const pressIn = (agent, ...keys) => agent.run(['pane', 'send-keys', 'w1:p1', ...keys]);
/** Words typed by somebody there. @param {SimulatedAgent} agent @param {string} words */
export const typeIn = (agent, words) => agent.run(['pane', 'send-text', 'w1:p1', words]);

/** What the page is told that the agent asks. @param {Composer} composer */
export async function dialogOf(composer) {
  const live = await composer.liveState(session);
  return live.state === 'live' ? live.dialog : undefined;
}

/** By which key a draft comes back that is not in the box again, as the page is told. @param {Composer} composer */
export async function toldKey(composer) {
  const live = await composer.liveState(session);
  return live.state === 'live' ? live.draftKey : undefined;
}
