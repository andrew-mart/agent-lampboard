// @ts-check
// How long ago a tab was opened, or a workspace, shown on it: the longer ago, the paler its name (style.css: --freshness), and
// on hover in words.
import { freshness, openedWords } from '../model/last-opened.js';

/**
 * @param {HTMLElement} element — the tab's, or the workspace's row
 * @param {number | undefined} at — when it was opened last, ms, none if that is not known
 * @param {string} [title] - what else it tells on hover
 */
export function showAge(element, at, title = '') {
  const now = Date.now();
  element.style.setProperty('--freshness', freshness(at, now).toFixed(3));
  element.title = [title, at === undefined ? '' : openedWords(at, now)].filter((line) => line !== '').join('\n');
}
