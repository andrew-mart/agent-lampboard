// @ts-check
// The sidebar's workspaces in the groups their user made of them, each group under its name; the groups are the viewer's
// (server/workspace-groups.js), the order of the workspaces herdr's. And where a workspace, or a group by its name, goes
// let go at a place in that list.

/**
 * @typedef {{ kind: 'group', name: string | undefined } | { kind: 'workspace', workspace: import('./herdr.js').HerdrWorkspace }} ListItem
 *   — a row of the list: a group's name, over its workspaces — none: the head of those in no group — or a workspace
 */

/**
 * The list's rows: each group's workspaces under its name, then those of no group under a head of their own — with no
 * groups listed, the workspaces alone.
 * @param {readonly import('./herdr.js').HerdrWorkspace[]} workspaces — those listed, in herdr's order
 * @param {readonly string[]} groups — in their order; one with none of its workspaces listed has no row
 * @param {'among-groups' | 'always'} [restHead]
 *   — when those of no group stand under their head: with a group listed over them, or alone too — while groups are
 *   hidden, the head has the button that shows them again (group-filter.js)
 * @returns {ListItem[]}
 */
export function groupedItems(workspaces, groups, restHead = 'among-groups') {
  /** @param {string | undefined} group @returns {ListItem[]} */
  const rowsOf = (group) => workspaces.filter((workspace) => workspace.group === group).map((workspace) => ({ kind: 'workspace', workspace }));
  /** @param {string | undefined} name @returns {ListItem[]} */
  const under = (name) => {
    const rows = rowsOf(name);
    return rows.length === 0 ? [] : [{ kind: 'group', name }, ...rows];
  };
  const grouped = groups.flatMap(under);
  return grouped.length === 0 && restHead === 'among-groups' ? rowsOf(undefined) : [...grouped, ...under(undefined)];
}

/**
 * Where a workspace let go in the list goes: into the group whose name is over the place — over the first name, into that
 * group — and in herdr beside its neighbour there: before the one after it, else after the one before it.
 * @param {readonly ListItem[]} items — the rows as drawn
 * @param {number} place — between them: 0 before the first
 * @param {readonly string[]} all — every workspace herdr has, by id, in its order
 * @returns {{ group: string | undefined, place: number }} — group: none — in no group; place: between herdr's workspaces
 *   as they stand
 */
export function workspaceDropped(items, place, all) {
  const at = place === 0 && items[0]?.kind === 'group' ? 1 : place;
  const group = items.slice(0, at).findLast((item) => item.kind === 'group')?.name;
  const after = items[at];
  if (after?.kind === 'workspace') return { group, place: all.indexOf(after.workspace.id) };
  const before = items[at - 1];
  // a name has a workspace under it always: past the last one of a group, the row before is a workspace
  return { group, place: before?.kind === 'workspace' ? all.indexOf(before.workspace.id) + 1 : all.length };
}

/**
 * The group a group let go by its name goes before: the next one named after the place — let go among another group's
 * workspaces, it goes after that group — or, past the last one listed, whichever comes right after that.
 * @param {readonly ListItem[]} items — the rows as drawn
 * @param {string} name
 * @param {number} place — between the rows: 0 before the first
 * @param {readonly string[]} groups — all of them, in their order
 * @returns {string | undefined} — none: it goes after them all
 */
export function groupDroppedBefore(items, name, place, groups) {
  /** @param {readonly ListItem[]} rows */
  const namesIn = (rows) => rows.flatMap((item) => (item.kind === 'group' && item.name !== undefined && item.name !== name ? [item.name] : []));
  const [next] = namesIn(items.slice(place));
  if (next !== undefined) return next;
  const last = namesIn(items).at(-1);
  const others = groups.filter((group) => group !== name);
  return last === undefined ? others[0] : others[others.indexOf(last) + 1];
}
