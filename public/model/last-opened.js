// @ts-check
// When each of herdr's tabs was opened last in a page, on any device: the longer ago, the paler its name
// (../view/tab-age.js). The viewer keeps the times (server/viewer-state.js).
import { formatAgo } from './format.js';
import { count, recordOf } from './narrow.js';

/**
 * @typedef {ReadonlyMap<string, number>} LastOpened — ms, by the tabs' ids; a tab not opened since the viewer began to note
 *   them is not there
 */

/** A tab opened no longer ago than this is as bright as one opened now. */
const freshMs = 5 * 60_000;
/** One not opened for so long is as pale as they get. */
const paleMs = 7 * 86_400_000;

/**
 * The times as the viewer tells them.
 * @param {unknown} json — { [tab]: ms }
 * @returns {LastOpened}
 */
export function parseLastOpened(json) {
  return new Map(Object.entries(recordOf(json, count) ?? {}));
}

/** The later time of each tab. @param {LastOpened} times @param {LastOpened} others @returns {LastOpened} */
export function latestOf(times, others) {
  const latest = new Map(times);
  for (const [tab, at] of others) latest.set(tab, Math.max(at, latest.get(tab) ?? at));
  return latest;
}

/**
 * How fresh a tab is: 1 as it is opened, 0 a week later or for one not known to have been opened. By the logarithm of the
 * time: evenly over the week, all that was opened today would look the same.
 * @param {number | undefined} at — ms
 * @param {number} now — ms
 */
export function freshness(at, now) {
  if (at === undefined) return 0;
  const ago = Math.min(Math.max(now - at, freshMs), paleMs);
  return 1 - Math.log(ago / freshMs) / Math.log(paleMs / freshMs);
}

/**
 * When a workspace was opened last: when one of its tabs was.
 * @param {{ tabs: readonly { id: string }[] }} workspace
 * @param {LastOpened} times
 * @returns {number | undefined}
 */
export function openedLastIn({ tabs }, times) {
  const known = tabs.flatMap(({ id }) => times.get(id) ?? []);
  return known.length === 0 ? undefined : Math.max(...known);
}

/** @param {number} at — ms @param {number} now — ms */
export function openedWords(at, now) {
  const ago = formatAgo(at, now);
  if (ago === 'now') return 'Opened just now';
  // past a day it is a date
  return now - at < 86_400_000 ? `Opened ${ago} ago` : `Opened on ${ago}`;
}
