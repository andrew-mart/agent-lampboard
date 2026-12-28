// @ts-check
// A text as it is typed for Claude Code to take it for its user's own words, whatever it does as the text comes.
import { asPaste, withoutCharacters } from './herdr.js';

/**
 * What comes at once with no key in it is a paste once it is longer than this, in UTF-16 units. Claude Code hands a paste to the
 * model in tags, as words that may not be its user's, reads no command out of it, and shows a mark for it in its box.
 */
const typedAtMost = 800;
/** So much of a text at most, an emoji of two units whole. */
const run = new RegExp(`[^]{0,${typedAtMost - 1}}[^\\ud800-\\udbff]`, 'g');

/** The Insert key tells one run of a text from the next. It does nothing in Claude Code: neither in its box nor to what it asks. */
const insert = '\u001b[2~';

/**
 * What a terminal is to send for a text.
 *
 * Should Claude Code ask something by then, it takes the lines of a typed text for keys, unless that begins with two words: a digit
 * alone on one picks an answer. What follows a paste goes to its box, though. So a text with such a line begins with its first
 * character pasted, and one of several runs, too: a run may be cut into such a line.
 *
 * A tab is a key of its own, lost in a typed text: four blanks stand for it, as in what is pasted. A \ right before Enter makes a
 * line break of it: a blank parts them.
 * @param {string} text
 */
export function asTyped(text) {
  const words = wordsOf(text);
  if (words.length <= typedAtMost && !hasLoneCharacter(words)) return words;
  const [first = ''] = words;
  const runs = words.slice(first.length).match(run) ?? [];
  return asPaste(first) + runs.join(insert);
}

/** What reads as a mark of Claude Code's own, for a picture or a paste. */
const markLike = /\[(?:(?:Image|Pasted text) #\d+(?: \+\d+ lines?)?|\.{3}Truncated text #\d+ \+\d+ lines?\.{3})\]/g;

/**
 * How many Backspaces take a text out of the box again: one for each letter as it is read, its accents with it, or an emoji of several;
 * and one for what reads as a mark, whoever wrote it.
 * @param {string} text
 */
export function backspacesFor(text) {
  return [...new Intl.Segmenter().segment(wordsOf(text).replace(markLike, '\u25aa'))].length;
}

/**
 * What nobody sees and Claude Code gives the model nowhere: a soft hyphen, blanks with no width, fillers, marks that turn the direction of
 * the writing. With such a mark in a prompt, or any of these in a command, the key that sends takes them out of the box and does no
 * more. Others that nobody sees stay where they belong to an emoji, or to a word of some languages.
 */
const leftOut = /[\u00ad\u034f\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb]/g;

/** The words that a text is typed as, and that stand there for it. @param {string} text */
export function wordsOf(text) {
  return withoutCharacters(text, leftOut).replaceAll('\t', '    ').replace(/\\$/, '\\ ');
}

/** Whether a line of it is a single character. @param {string} text */
function hasLoneCharacter(text) {
  return text.split('\n').some((line) => [...line.trim()].length === 1);
}
