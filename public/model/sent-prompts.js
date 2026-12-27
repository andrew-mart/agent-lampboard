// @ts-check
// The prompts sent from the page that the agent has yet to write down: the feed shows them as sent until it does. The same
// words may stand there from before, and the clocks of two computers differ, so a prompt is known by its place alone: it is
// written down after the one that stood last in the feed when it went.
import { oneSpaced } from './composer.js';

/**
 * @typedef {object} SentPrompt
 * @property {string} text
 * @property {string | undefined} lastInFeed — the id of the prompt that stood last in the feed before this one could be
 *   typed; undefined: none did, as far as the page knew
 */
/** @typedef {{ id: string, text: string }} WrittenPrompt */
/**
 * @typedef {object} Sent
 * @property {readonly SentPrompt[]} unwritten — in the order they were sent
 * @property {ReadonlySet<string>} written — those found in the feed, by their ids there
 */

/** @type {Sent} */
export const nothingSent = { unwritten: [], written: new Set() };

/**
 * Looks for the prompts sent among those written down. One that another stands in the place of is waited for no more: edited in
 * the terminal before it went, Esc having brought it back to the box there, it does not come as it was sent.
 * @param {Sent} sent
 * @param {readonly WrittenPrompt[]} feed — all the prompts that the feed has; where it does not go back to the place of one sent,
 *   all of it comes after
 * @returns {Sent}
 */
export function lookFor({ unwritten, written }, feed) {
  const found = new Set(written);
  /** @param {SentPrompt} one */
  const since = ({ lastInFeed }) => feed.slice(feed.findIndex(({ id }) => id === lastInFeed) + 1);
  /** @type {SentPrompt[]} */
  const left = [];
  for (const one of unwritten) {
    const own = since(one).find(({ id, text }) => !found.has(id) && spaced(text) === spaced(one.text));
    if (own === undefined) left.push(one);
    else found.add(own.id);
  }
  return { unwritten: left.filter((one) => since(one).every(({ id }) => found.has(id))), written: found };
}

/**
 * Those that the agent gave back before it wrote them down are waited for no more.
 * @param {Sent} sent
 * @param {string} words — as they came back: of one prompt, or of several together
 * @returns {Sent}
 */
export function withoutGivenBack({ unwritten, written }, words) {
  return { unwritten: unwritten.filter(({ text }) => !spaced(words).includes(spaced(text))), written };
}

/**
 * A prompt's text as it is compared: its spaces and line breaks as one space, none at its ends — and one after a shell
 * command's "!", which the terminal writes down whether it was typed or not.
 * @param {string} text
 */
export function spaced(text) {
  return oneSpaced(text).replace(/^! ?/, '! ');
}
