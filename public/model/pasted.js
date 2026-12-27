// @ts-check
// A text pasted into Claude Code's box. The model is given it within tags, as words that may not be its user's own, and the prompt is
// written down so; Claude Code's own screen shows it without them, and so does the page.

/**
 * The lines of tags, the same id in both, and what Claude Code puts about them: a blank line over the opening one, whether or not
 * the paste begins its line, and a line break behind the closing one before words that have none of their own. Of a prompt that
 * waited in the queue these are gone at both ends.
 */
const paste = /(?:^|\n{2,3})<pasted_content id="([^"\n]*)">\n([^]*?)\n<\/pasted_content id="\1">(?:\n(?=\n|$))?(?=\n|$)/g;
/** In the words of others such a tag has a \, for it not to be taken for one of these. */
const spokenOf = /<\\(?=\\*\/?\s*pasted_content\b)/gi;

/**
 * A prompt as its user has it: what was pasted on lines of its own, without the tags.
 * @param {string} written — as the transcript has it
 */
export function withoutPasteTags(written) {
  return written.replace(paste, (_, id, words, at) => (at === 0 ? words : `\n${words}`)).replace(spokenOf, '<');
}

/** What ends a line, however it is written. */
export const lineEnds = /\r\n?|[\u0085\u2028\u2029]/g;
/**
 * What nobody sees: control characters, as those that tell the colours in a log, marks of direction, fillers. They are not typed
 * (server/herdr.js), or Claude Code leaves them out, but for those in an emoji.
 */
const unseen = /(?![\t\n])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/**
 * A prompt as it is compared with what an agent shows or wrote down of it: what nobody sees may be gone there, a letter and its accent
 * are one, and of a \ in a tag that it speaks of nothing tells whether its writer had put it. Its blanks may be gone before that
 * (server/agent-terminal.js), those in such a tag, too.
 * @param {string} prompt
 */
export function asCompared(prompt) {
  return prompt.replace(lineEnds, '\n').replace(unseen, '').normalize('NFC').replace(/<\\+(?=\/?\s*pasted_content)/gi, '<');
}

/**
 * A prompt to another agent, which has no such tags, as Claude Code would write it down: withoutPasteTags gives it back as it is.
 * @param {string} prompt
 */
export function asSpoken(prompt) {
  return prompt.replace(/<(?=\\*\/?\s*pasted_content\b)/gi, '<\\');
}
