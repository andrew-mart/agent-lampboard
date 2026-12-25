// @ts-check
// One file's diff as git writes it, read into rows.

/**
 * @typedef {import('../public/model/tool.js').DiffRow} DiffRow
 */

/** The lines of a file's diff given at most: the rest of a larger one is left out. */
export const maxDiffRows = 20_000;

/**
 * @param {string} text — git's output for one file; empty when nothing changed
 * @returns {{ rows: DiffRow[], binary: boolean }} — binary: a file with no lines to show
 */
export function readUnifiedDiff(text) {
  if (/^Binary files .* differ$/m.test(text)) return { rows: [], binary: true };
  return { rows: unifiedRows(text), binary: false };
}

/**
 * git's unified diff as rows: each hunk's lines numbered from its header on both sides, a gap between hunks.
 * @param {string} text
 * @returns {DiffRow[]}
 */
function unifiedRows(text) {
  /** @type {DiffRow[]} */
  const rows = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const line of text.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk !== null) {
      if (inHunk) rows.push({ kind: 'gap', oldNo: undefined, newNo: undefined, text: '' });
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || rows.length >= maxDiffRows) continue;
    const body = line.slice(1).replace(/\r$/, '');
    // "\ No newline at end of file" and the empty end of the output are no lines of the file
    if (line.startsWith(' ')) rows.push({ kind: 'ctx', oldNo: oldNo++, newNo: newNo++, text: body });
    else if (line.startsWith('-')) rows.push({ kind: 'del', oldNo: oldNo++, newNo: undefined, text: body });
    else if (line.startsWith('+')) rows.push({ kind: 'add', oldNo: undefined, newNo: newNo++, text: body });
  }
  return rows;
}
