// @ts-check
// The words that came beside the reader's while they were writing them, before them or after them: into the box under a word being
// composed in its field (prompt-field.js), or from another tab (prompt-box.js).

/** @typedef {{ before: string, after: string }} Around — with the blank lines between them and the reader's */

/** @type {Around} */
export const nothingAround = { before: '', after: '' };

/** All the words together. @param {Around} around @param {string} own — the reader's */
export const within = ({ before, after }, own) => `${before}${after === '' ? own : own.trimEnd()}${after}`;

/**
 * What is around the reader's words once others came: before all that was there, or after it.
 * @param {string} text — all there is now
 * @param {Around} around — until now
 * @param {string} own
 * @returns {Around}
 */
export function aroundIn(text, around, own) {
  // all of it went, as a prompt sent does: the reader's words stand by themselves
  if (text === '') return nothingAround;
  const held = within(around, own);
  if (text === held) return around;
  // as oneAfterAnother puts them together
  if (text.endsWith(`\n\n${held}`)) return { ...around, before: text.slice(0, -held.length) + around.before };
  const start = held.trimEnd();
  if (text.startsWith(`${start}\n\n`)) return { ...around, after: around.after.trimEnd() + text.slice(start.length) };
  // it holds others altogether: the reader's go on after them
  return { before: `${text.trimEnd()}\n\n`, after: '' };
}
