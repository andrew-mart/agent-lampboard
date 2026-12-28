// @ts-check
// What differs between the agents for whoever shows their feeds. The viewer turns what they write into entries of one form
// (server/formats.js); this is what the entries do not tell.

/**
 * @typedef {object} FeedTraits
 * @property {boolean} namesSkills — its answers name a skill by $, as the skill is called: $show
 * @property {boolean} writesStops — a turn stopped is written down, so a call still waiting while the agent is at its prompt
 *   waits for an answer there. Where nothing is written of a stop, such a call was cut short
 */

/** @type {Readonly<Record<import('./composer.js').Agent, FeedTraits>>} */
export const feedTraits = {
  claude: { namesSkills: false, writesStops: true },
  codex: { namesSkills: true, writesStops: true },
  agy: { namesSkills: false, writesStops: false },
};
