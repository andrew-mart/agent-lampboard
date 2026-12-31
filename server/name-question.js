// @ts-check
// How a model is asked for a session's name, and what of its answer is one. What a name is to be like tell the rules that the
// model is given with each question (naming-model.js); here is what it is told of the session, and the shape a name has.

/** As much of the first prompt as tells what it is about, and of each of the latest ones. */
const firstPromptChars = 1500;
const laterPromptChars = 300;
const mostLaterPrompts = 5;

/**
 * Where a session is: its workspace, and the names of what is beside it there.
 * @typedef {{ workspace: string, others: readonly string[] }} Surroundings
 * @typedef {Pick<import('./session-story.js').Story, 'title'> & { prompts: readonly { text: string }[] }} Known
 * @typedef {(question: string) => Promise<string>} Ask
 */

/**
 * @param {Ask} ask
 * @param {Surroundings} where
 * @param {readonly string[]} told — of the session: toldOfNew, toldForAnother
 * @returns {Promise<string | undefined>} — none: the model found no subject to name it by
 */
export async function askForName(ask, { workspace, others }, told) {
  return nameIn(await ask([`Workspace: ${workspace}`, `Other tabs: ${others.join(', ') || 'none'}`, ...told, 'The name, in English:'].join('\n')));
}

/**
 * What the model is told of a session without a name. The prompts after the first are only the latest steps of what a title tells.
 * @param {Known} story
 */
export function toldOfNew({ title, prompts }) {
  return title === undefined ? toldPrompts(prompts) : [toldTitle(title)];
}

/**
 * What it is told of a session that is to have another name: all that is known, for it may be about something else by now than its
 * title tells.
 * @param {Known} story
 * @param {string | undefined} shown — the name it has now
 */
export function toldForAnother({ title, prompts }, shown) {
  return [
    ...(title === undefined ? [] : [toldTitle(title)]),
    ...(prompts.length === 0 ? [] : toldPrompts(prompts)),
    ...(shown === undefined ? [] : [`The tab is named "${shown}" now, which does not suit. Give a different name, by what is done there of late.`]),
  ];
}

/** @param {string} title */
const toldTitle = (title) => `Title of the session: ${title}`;

/** @param {Known['prompts']} prompts */
function toldPrompts([first, ...later]) {
  return [
    `<prompt>\n${first?.text.slice(0, firstPromptChars) ?? ''}\n</prompt>`,
    ...later.slice(-mostLaterPrompts).map(({ text }) => `<later_prompt>\n${text.slice(0, laterPromptChars)}\n</later_prompt>`),
  ];
}

/**
 * The name in the model's answer; none when it is not one: the prompt tells nothing of its subject, or the model answered the
 * prompt instead of naming it. A number alone is none either: it would look like a tab that nobody named.
 * @param {string} answer
 * @returns {string | undefined}
 */
function nameIn(answer) {
  const name = answer.trim().replace(/^["'`]+|["'`.]+$/g, '').toLowerCase();
  const isName = /^[a-z0-9#][a-z0-9 .%+#&/_-]*$/.test(name) && /[a-z]/.test(name) && name.length <= 28 && name.split(' ').length <= 4;
  return isName ? name : undefined;
}
