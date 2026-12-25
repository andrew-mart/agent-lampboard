// @ts-check
// Where in its file a name defined in a function is known, told by how the lines are indented: a variable — on through
// the block it is in; a parameter — in the block its head opens. No parsing: code laid out as people lay it out.

/** @typedef {'body' | 'head' | 'headLine'} LocalReach — a variable in a body; a name in a head, known in its block; the same on a line of its own in a head over several */

/**
 * @param {readonly string[]} lines — the file's
 * @param {{ line: number, reach: LocalReach }} definition — line: from 1
 * @param {number} at — the line asked about, from 1
 * @returns {boolean} — whether the name defined there is known at the line: a variable is above it too, for a function
 *   there called later
 */
export function knownAt(lines, { line, reach }, at) {
  const depth = indentOf(lines[line - 1] ?? '');
  const between = lines.slice(Math.min(line, at) - 1, Math.max(line, at)).filter((text) => text.trim() !== '');
  if (reach === 'body') return between.every((text) => indentOf(text) >= depth);
  if (at < line) return false;
  switch (reach) {
    case 'head':
      return between.slice(1).every((text) => insideBlock(text, depth));
    case 'headLine': {
      // the line the head goes on to, or ends with: the block is told from it on
      const next = lines.findIndex((text, index) => index >= line && text.trim() !== '' && indentOf(text) < depth);
      const opening = lines[next];
      if (opening === undefined || !opensBlock(opening)) return false;
      return at <= next + 1 || lines.slice(next + 1, at).every((text) => text.trim() === '' || insideBlock(text, indentOf(opening)));
    }
    default: {
      /** @type {never} */
      const unknown = reach;
      throw new Error(`unknown reach ${String(unknown)}`);
    }
  }
}

/**
 * @param {string} text
 * @param {number} depth — how far its head is indented
 * @returns {boolean} — whether the line is in the block, or beside the head: the brace that opens it, the parenthesis that
 *   ends a long head
 */
function insideBlock(text, depth) {
  const indent = indentOf(text);
  return indent > depth || (indent === depth && /^\s*(?:\{|\}?\s*\))/.test(text));
}

/** @param {string} text — the line after a head's parameters @returns {boolean} — not so after a call's arguments */
function opensBlock(text) {
  return /^\s*(?:\{|=>)|^\s*[)}\]].*(?:\{|=>|:)\s*$/.test(text);
}

/** @param {string} text @returns {number} */
function indentOf(text) {
  return text.length - text.trimStart().length;
}
