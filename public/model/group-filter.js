// @ts-check
// The groups of workspaces the lists show: all of them, one alone, or all but the ones hidden. What is of the others is
// left out of the sidebar, the recent tabs and the open tabs' table, open as it is, until they are shown again. The
// workspaces in no group are a group like the others here, one without a name.
import { waitingTabs } from './lamps.js';
import { isRecord } from './narrow.js';

/**
 * @typedef {string | undefined} GroupName — none: the workspaces in no group
 * @typedef {{ kind: 'all' } | { kind: 'only', group: GroupName } | { kind: 'without', groups: readonly GroupName[] }} GroupsShown
 */

/** @type {GroupsShown} */
export const everyGroup = { kind: 'all' };

/**
 * What of the choice holds for the groups there are now: one renamed elsewhere or closed is not shown alone — nothing
 * would be — nor hidden; with no groups, neither are the workspaces in none.
 * @param {GroupsShown} chosen
 * @param {import('./herdr.js').HerdrLayout} layout
 * @returns {GroupsShown}
 */
export function groupsShownNow(chosen, { groups = [], workspaces }) {
  /** @param {GroupName} group */
  const isThere = (group) => groups.length > 0 && workspaces.some((workspace) => workspace.group === group);
  if (chosen.kind === 'all') return chosen;
  if (chosen.kind === 'only') return isThere(chosen.group) ? chosen : everyGroup;
  return withoutGroups(chosen.groups.filter(isThere));
}

/**
 * The choice with one more group hidden; the others are shown, when only one was.
 * @param {GroupsShown} shown
 * @param {GroupName} group
 * @returns {GroupsShown}
 */
export function withGroupHidden(shown, group) {
  return withoutGroups([...(shown.kind === 'without' ? shown.groups : []), group]);
}

/**
 * The choice with a hidden group shown again.
 * @param {GroupsShown} shown
 * @param {GroupName} group
 * @returns {GroupsShown}
 */
export function withGroupShown(shown, group) {
  return shown.kind === 'without' ? withoutGroups(shown.groups.filter((hidden) => hidden !== group)) : shown;
}

/**
 * All the groups but these, each told once.
 * @param {readonly GroupName[]} hidden
 * @returns {GroupsShown}
 */
function withoutGroups(hidden) {
  return hidden.length === 0 ? everyGroup : { kind: 'without', groups: [...new Set(hidden)] };
}

/**
 * The choice after a group is renamed: it stays shown alone, or hidden, by its new name.
 * @param {GroupsShown} chosen
 * @param {{ from: string, to: string }} names
 * @returns {GroupsShown}
 */
export function withGroupRenamed(chosen, { from, to }) {
  /** @param {GroupName} group */
  const renamed = (group) => (group === from ? to : group);
  if (chosen.kind === 'only') return { kind: 'only', group: renamed(chosen.group) };
  return chosen.kind === 'without' ? withoutGroups(chosen.groups.map(renamed)) : chosen;
}

/**
 * The choice as the browser keeps it — its JSON, where no group is null in a list and left out alone.
 * @param {string | undefined} kept
 * @returns {GroupsShown} — every group for none kept, or for what is no choice
 */
export function parseGroupsShown(kept) {
  /** @type {unknown} */
  let json;
  try {
    json = JSON.parse(kept ?? 'null');
  } catch {
    return everyGroup;
  }
  if (!isRecord(json)) return everyGroup;
  const { kind, group, groups } = json;
  if (kind === 'only' && (group === undefined || typeof group === 'string')) return { kind, group };
  if (kind !== 'without' || !Array.isArray(groups)) return everyGroup;
  return withoutGroups(groups.flatMap((name) => (name === null ? [undefined] : typeof name === 'string' ? [name] : [])));
}

/**
 * herdr's layout with the workspaces of the groups left out marked so.
 * @param {import('./herdr.js').HerdrLayout} layout
 * @param {GroupsShown} shown
 * @returns {import('./herdr.js').HerdrLayout}
 */
export function markHiddenGroups(layout, shown) {
  if (shown.kind === 'all') return layout;
  /** @param {GroupName} group */
  const isHidden = (group) => (shown.kind === 'only' ? group !== shown.group : shown.groups.includes(group));
  return { ...layout, workspaces: layout.workspaces.map((workspace) => (isHidden(workspace.group) ? { ...workspace, groupHidden: /** @type {const} */ (true) } : workspace)) };
}

/**
 * How many tabs the groups left out hold, and how many of them wait for their user.
 * @param {import('./herdr.js').HerdrLayout} layout — its workspaces marked
 * @param {import('./lamps.js').SeenPanes} seen — the answers seen, the lamps out
 * @returns {{ count: number, waiting: number }}
 */
export function leftOutOfGroups(layout, seen) {
  const tabs = layout.workspaces.flatMap((workspace) => (workspace.groupHidden === true ? workspace.tabs : []));
  return { count: tabs.length, waiting: waitingTabs(tabs, seen) };
}
