// @ts-check
// What is put into a PowerShell script.

/**
 * A text for PowerShell to take word for word. It takes four curly quotes for the straight one as well: one that is not doubled
 * ends the text there, and what follows it, in the name of a file, is run.
 * @param {string} text
 */
export function verbatim(text) {
  return `'${text.replace(/['\u2018-\u201b]/g, '$&$&')}'`;
}
