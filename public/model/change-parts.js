// @ts-check
// What of a changed file there is to show at once. The edits of a branch's commits that follow each other are one part: from
// what the file was before the first of them to what it became. A merge that changed the file between two edits parts them, for
// what the merge brought is none of the branch's.

/**
 * @typedef {import('./branch-changes.js').Edit} Edit
 */

/**
 * @typedef {object} ChangePart
 * @property {string} path
 * @property {string} oldPath
 * @property {string} from
 * @property {string} to
 * @property {readonly Edit[]} edits — the earliest first
 */

/**
 * @param {readonly Edit[]} edits — of one file, the earliest first
 * @returns {readonly ChangePart[]} — the earliest first; without those that ended where they began, a change and its undoing. One edit
 *   alone is none of these: with the same text before and after it, it gave the file another mode
 */
export function partsOf(edits) {
  /** @type {ChangePart[]} */
  const parts = [];
  for (const edit of edits) {
    const last = parts.at(-1);
    const follows = last !== undefined && last.to === edit.from && last.path === edit.oldPath;
    if (follows) parts[parts.length - 1] = { ...last, path: edit.path, to: edit.to, edits: [...last.edits, edit] };
    else parts.push({ path: edit.path, oldPath: edit.oldPath, from: edit.from, to: edit.to, edits: [edit] });
  }
  return parts.filter(({ path, oldPath, from, to, edits: { length } }) => length === 1 || from !== to || path !== oldPath);
}

/**
 * One thing to show of a changed file.
 * @typedef {object} ChangeChoice
 * @property {'all' | 'part' | 'edit'} kind — all: every edit of the file, as one; part: those that follow each other, as one
 * @property {number} first — the first of its edits, from 1
 * @property {number} last
 * @property {number} of — how many edits the file has
 * @property {{ commit: string | undefined, path: string, oldPath: string, from: string, to: string }} change — commit: of the last edit
 * @property {boolean} isSubmodule
 */

/**
 * What there is to show of a changed file: what its edits came to, and each of them by itself.
 * @param {readonly Edit[]} edits — the earliest first
 * @param {import('./branch-changes.js').ChangesMode} mode — of edits in merges none goes on from another: git makes its own version
 *   of the file for each
 * @returns {readonly ChangeChoice[]} — the latest first; the first of them is what to begin with
 */
export function choicesOf(edits, mode) {
  const parts = mode === 'merges' ? edits.map((edit) => ({ ...edit, edits: [edit] })) : partsOf(edits);
  /** @param {ChangePart} part @param {ChangeChoice['kind']} kind @returns {ChangeChoice} */
  const choice = ({ path, oldPath, from, to, edits: own }, kind) => {
    const [first, last] = [own[0], own.at(-1)].map((edit) => edits.findIndex((one) => one === edit) + 1);
    return { kind, first: first ?? 0, last: last ?? 0, of: edits.length, change: { commit: own.at(-1)?.commit, path, oldPath, from, to }, isSubmodule: own.some((edit) => edit.isSubmodule) };
  };
  return parts.toReversed().flatMap((part) => {
    const own = part.edits.toReversed().map((edit) => choice({ ...edit, edits: [edit] }, 'edit'));
    return own.length === 1 ? own : [choice(part, part.edits.length === edits.length ? 'all' : 'part'), ...own];
  });
}
