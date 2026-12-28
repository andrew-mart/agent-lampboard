// @ts-check
// The commands and phrases sent from the page's box, counted (public/model/phrases.js). The viewer keeps them, so every
// device has the same ones at hand: one sent from the phone is there on the computer too.
import { isRecord } from '../public/model/narrow.js';
import { phraseOf, topPhrases, withPhraseSent } from '../public/model/phrases.js';
import { createStateFile } from './state-file.js';

/**
 * @typedef {import('../public/model/phrases.js').Phrase} Phrase
 */

/**
 * @param {string} file
 * @param {{ startsOver: boolean }} kind — is told in state-file.js
 */
export function createPhrasesFile(file, { startsOver }) {
  const phrases = createStateFile(file, { what: 'phrases', empty: [], parse: phrasesIn, startsOver });
  return {
    /**
     * Tells the phrases sent most, the most first.
     * @param {number} count
     */
    top: async (count) => topPhrases(await phrases.tryRead(), count),
    /**
     * Counts a prompt that the terminal took, if it is a phrase. The prompt is sent already, so the page is not told when it
     * cannot be counted: it would send it again.
     * @param {string} prompt
     * @param {number} at
     */
    async sent(prompt, at) {
      const phrase = phraseOf(prompt);
      if (phrase !== undefined) await phrases.tryChange((counted) => withPhraseSent(counted, phrase, at));
    },
  };
}

/**
 * Finds the phrases in the file's JSON. What is no phrase is left out.
 * @param {unknown} json
 * @returns {readonly Phrase[] | undefined}
 */
function phrasesIn(json) {
  if (!Array.isArray(json)) return undefined;
  /** @type {Phrase[]} */
  const phrases = [];
  for (const { text, count, at } of json.filter(isRecord)) {
    if (typeof text === 'string' && typeof count === 'number' && typeof at === 'number') phrases.push({ text, count, at });
  }
  return phrases;
}
