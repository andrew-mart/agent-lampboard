// @ts-check
// The work trees that a session works in, for the changes of their branches: the /api/work-trees contract, shared with the server.
import { count, isRecord, text } from './narrow.js';

/**
 * A work tree of git: a folder where a branch is checked out.
 * @typedef {object} WorkTree
 * @property {string} folder — its top one, whole
 * @property {string | undefined} branch — none while no branch is checked out
 * @property {string} repository — the repository's name: the same for all its work trees
 * @property {boolean} isOwn — the session runs in it
 * @property {number | undefined} at — when the session touched it last, ms
 */

/**
 * The reply; a tree that does not fit the contract is left out.
 * @param {unknown} json
 * @returns {readonly WorkTree[] | undefined} — the one to begin with first; none: it is no such reply
 */
export function parseWorkTrees(json) {
  if (!isRecord(json) || !Array.isArray(json.trees)) return undefined;
  return json.trees.filter(isRecord).flatMap((tree) => {
    const [folder, repository] = [text(tree.folder), text(tree.repository)];
    return folder === undefined || repository === undefined ? [] : [{ folder, branch: text(tree.branch), repository, isOwn: tree.isOwn === true, at: count(tree.at) }];
  });
}
