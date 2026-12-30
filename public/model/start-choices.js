// @ts-check
// What the new sessions of an agent are started with, chosen in the page: a model, and an effort if one was chosen too. The viewer
// keeps one choice for each agent, and types it into a shell behind the agent's command. An agent with none goes by its own settings.
import { isAgent } from './composer.js';
import { isModelWord } from './ids.js';
import { isRecord } from './narrow.js';

/**
 * @typedef {Readonly<{ model: string, effort?: string }>} StartChoice — model: as the agent takes it on its command line; with no
 *   effort the agent goes by its own, or agy's model has one in its name
 * @typedef {Readonly<{ agent: import('./composer.js').Agent, choice: StartChoice | undefined }>} StartChange — for an agent from now on;
 *   none: it goes by its own settings again
 */

/**
 * A choice, of what a page told or the viewer's file holds: it is typed into a shell, so nothing else is taken.
 * @param {unknown} value
 * @returns {StartChoice | undefined}
 */
export function startChoiceOf(value) {
  if (!isRecord(value) || !isModelWord(value.model)) return undefined;
  if (value.effort === undefined) return { model: value.model };
  return isModelWord(value.effort) ? { model: value.model, effort: value.effort } : undefined;
}

/**
 * A change as a page tells it: { agent, choice }, the choice null to take it back.
 * @param {Readonly<Record<string, unknown>>} told
 * @returns {StartChange | undefined}
 */
export function startChangeOf({ agent, choice }) {
  if (!isAgent(agent)) return undefined;
  if (choice === null) return { agent, choice: undefined };
  const chosen = startChoiceOf(choice);
  return chosen === undefined ? undefined : { agent, choice: chosen };
}
