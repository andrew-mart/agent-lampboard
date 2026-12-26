// @ts-check
// Files on other computers, opened here through the viewers that run there (--computers): which computer a path is on is
// told by the folders given for each. The /api/computers contract, shared with the server (computers.js there).
import { isRecord } from './narrow.js';
import { holdsPath } from './project.js';

/**
 * @typedef {{ name: string, folders: readonly string[] }} OtherComputer — folders: whole paths there; whatever is in them
 *   is on that computer
 * @typedef {{ name: string, answers: boolean, browse: readonly string[] }} ComputerNow — answers: whether the viewer there
 *   does; browse: the folders whose files open there by their path (browse.js), none while it does not
 */

/**
 * Whether a path is whole on any system: from a drive, or from the root. From the home folder (~/…) it is not: whose home
 * it is there is no telling.
 * @param {string} path
 */
export function isWholeAnywhere(path) {
  return /^(?:[A-Za-z]:[\\/]|\/)/.test(path);
}

/**
 * @template {OtherComputer} Computer
 * @param {readonly Computer[]} computers
 * @param {string} path
 * @returns {Computer | undefined} — none: the path is on the viewer's own computer
 */
export function computerHolding(computers, path) {
  if (!isWholeAnywhere(path)) return undefined;
  const place = withStepsBackTaken(path);
  return computers.find(({ folders }) => folders.some((folder) => holdsPath(folder, place)));
}

/**
 * Where a whole path leads by its own steps, those back among them: D:/dev/../notes.md is D:/notes.md.
 * @param {string} path
 */
function withStepsBackTaken(path) {
  const [root = '', ...steps] = path.split(/[\\/]/);
  /** @type {string[]} */
  const taken = [];
  for (const step of steps) {
    if (step === '..') taken.pop();
    else if (step !== '.') taken.push(step);
  }
  return [root, ...taken].join('/');
}

/**
 * The other computers as the viewer tells them of itself (machine.js); one that cannot be read is left out.
 * @param {unknown} json
 * @returns {OtherComputer[]}
 */
export function parseOtherComputers(json) {
  return itemsOf(json).flatMap(({ name, folders }) => (typeof name === 'string' && Array.isArray(folders) ? [{ name, folders: folders.filter(isText) }] : []));
}

/**
 * The /api/computers reply; a computer that cannot be read is left out.
 * @param {unknown} json
 * @returns {ComputerNow[]}
 */
export function parseComputersNow(json) {
  return itemsOf(json).flatMap(({ name, answers, browse }) => (typeof name === 'string' && typeof answers === 'boolean' && Array.isArray(browse) ? [{ name, answers, browse: browse.filter(isText) }] : []));
}

/** @param {unknown} json */
function itemsOf(json) {
  return Array.isArray(json) ? json.filter(isRecord) : [];
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isText(value) {
  return typeof value === 'string';
}
