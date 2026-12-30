// @ts-check
// The models that the new sessions of an agent can start with, each with what is chosen by it and by its efforts (start-choices.js).
import { parseAgyModelsReply } from './agy-models.js';
import { codexChoices } from './codex-models.js';

/**
 * @typedef {import('./composer.js').Agent} Agent
 * @typedef {import('./start-choices.js').StartChoice} StartChoice
 * @typedef {Readonly<{ name: string, plain: StartChoice, efforts: readonly Readonly<{ level: string, choice: StartChoice }>[] }>} StartModel —
 *   plain: the model chosen with no word of an effort: the agent goes by its own then, or, of agy, it is one of the efforts
 */

/** Claude Code's effort levels, the least first: every model has them all. */
export const claudeEfforts = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * Claude Code's models by its lasting names for them, each the latest of its kind: which there are else it tells in a session alone,
 * by /model.
 * @type {readonly StartModel[]}
 */
const claudeModels = ['Opus', 'Fable', 'Sonnet', 'Haiku'].map((name) => modelAs(name, name.toLowerCase(), claudeEfforts));

/**
 * Where the viewer tells an agent's models, and how they are read. Claude Code's are the same everywhere.
 * @type {Readonly<Record<Agent, { address?: string, read: (reply: unknown) => readonly StartModel[] }>>}
 */
export const startModels = {
  claude: { read: () => claudeModels },
  codex: { address: '/api/codex/models', read: (reply) => codexChoices(reply).map(({ slug, levels }) => modelAs(slug, slug, levels)) },
  // each effort of agy's models has an id of its own
  agy: {
    address: '/api/agy/models',
    read: (reply) => parseAgyModelsReply(reply).map(({ name, defaultId, efforts }) => ({ name, plain: { model: defaultId }, efforts: efforts.map(({ level, id }) => ({ level, choice: { model: id } })) })),
  },
};

/**
 * @param {string} name
 * @param {string} model — as the agent takes it
 * @param {readonly string[]} levels
 * @returns {StartModel}
 */
function modelAs(name, model, levels) {
  return { name, plain: { model }, efforts: levels.map((level) => ({ level, choice: { model, effort: level } })) };
}

/**
 * The model and the effort that a choice is.
 * @param {readonly StartModel[]} models
 * @param {StartChoice | undefined} choice
 * @returns {{ model: StartModel, level: string | undefined } | undefined} — level: none where the agent goes by its own; none at all:
 *   it is none of these models
 */
export function startModelOf(models, choice) {
  if (choice === undefined) return undefined;
  for (const model of models) {
    const level = model.efforts.find((one) => isSame(one.choice, choice))?.level;
    if (level !== undefined || isSame(model.plain, choice)) return { model, level };
  }
  return undefined;
}

/**
 * A model chosen with the effort until then, if it has that.
 * @param {StartModel} model
 * @param {string | undefined} level
 * @returns {StartChoice}
 */
export function startingAt(model, level) {
  return model.efforts.find((one) => one.level === level)?.choice ?? model.plain;
}

/** Whether a model can be left to the effort that its agent is set to. @param {StartModel} model */
export function leavesEffort({ plain, efforts }) {
  return !efforts.some(({ choice }) => isSame(choice, plain));
}

/** @param {StartChoice} one @param {StartChoice} other */
function isSame(one, other) {
  return one.model === other.model && one.effort === other.effort;
}
