// @ts-check
// A name in a file's code, by a place in its text: the word there, its line, and whose it is — for it to be looked up in
// the project (name-lookup.js).

/**
 * @typedef {{ name: string, start: number, end: number, line: number, column: number, owner: 'own' | 'other', role: 'type' | 'any' }} CodeName
 *   — start, end: where it is in the text; line, column: from 1; owner: other — a member of something else, after its dot; own —
 *   it stands by itself, or after this; role: type — it stands where C#, Java and C have a type: before a name, after new
 */

/** Words that come after a name, not the name of what it is the type of. */
const notNames = '(?:is|as|in|of|and|or|not|when|with|switch|if|else|for|from|into|join|on|equals|where|select|orderby|ascending|descending|extends|implements|instanceof|satisfies)';
/** After a type: what it is of, an array's signs, and a name. */
const beforeName = new RegExp(`^(?:<[^()=;]*>)?(?:\\[,*\\]|\\?)*[ \\t]+(?!${notNames}\\b)[\\p{L}_@]`, 'u');
/** The line up to a type among those another one is of, and what follows it there. */
const amongTypes = { before: /\w<[\w\s,.<>?[\]]*$/, after: /^[\w\s,.<>?[\]]*>/ };

const letter = /[\p{L}\p{N}_$]/u;

/**
 * @param {string} text — a file's
 * @param {number} at — a place between its characters
 * @returns {CodeName | undefined} — none: no word is there, or a number
 */
export function nameAt(text, at) {
  let start = at;
  while (start > 0 && letter.test(text.charAt(start - 1))) start--;
  let end = at;
  while (end < text.length && letter.test(text.charAt(end))) end++;
  return start === end || /^\p{N}/u.test(text.slice(start, end)) ? undefined : nameBetween(text, start, end);
}

/**
 * @param {string} text
 * @param {number} start
 * @param {number} end — after the start: what is between them is taken as it is written
 * @returns {CodeName}
 */
export function nameBetween(text, start, end) {
  const before = text.slice(Math.max(0, start - 200), start);
  const after = text.slice(end, end + 200);
  const isType = /\bnew\s+$/.test(before) || beforeName.test(after) || (amongTypes.before.test(before) && amongTypes.after.test(after));
  const member = /(?<!\.\.)(?:\.|->|::)\s*$/.test(before) && !/\b(?:this|self|base|super)\s*\??(?:\.|->|::)\s*$/.test(before);
  return { name: text.slice(start, end), start, end, line: text.slice(0, start).split('\n').length, column: start - text.lastIndexOf('\n', start - 1), owner: member ? 'other' : 'own', role: isType ? 'type' : 'any' };
}
