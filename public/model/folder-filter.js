// @ts-check
// The lists narrowed to one folder: the tabs open elsewhere — and the sessions that ran elsewhere — are left out of the
// sidebar, the tabs' row and the recent tabs, open as they are, until the folder is let go. The folder is picked from
// those the tabs are open in and the ones they share.
import { folderKey } from './folders.js';
import { groupLamp, statusOfTabs } from './lamps.js';

/**
 * @typedef {{ folder: string, name: string, depth: number, count: number }} FolderChoice — name: from the listed folder
 *   over it, depth folders deep in the tree; count: how many of the paths are in it
 */

/**
 * Whether a path is the folder or under it: a Windows path in any case, either slashes.
 * @param {string | undefined} path — none, not known: in no folder
 * @param {string} folder
 * @returns {boolean}
 */
export function isWithin(path, folder) {
  if (path === undefined) return false;
  const holder = folderKey(folder);
  const key = folderKey(path);
  return key === holder || key.startsWith(`${holder}/`);
}

/**
 * The folders to narrow the lists to, as a tree: those of the paths and the ones where they part — but a whole disk; not
 * one holding every path — it narrows nothing.
 * @param {readonly string[]} paths — a folder a tab, a session: the same one as many times as there are in it
 * @param {number} limit — how many at most: those holding the most
 * @returns {FolderChoice[]}
 */
export function foldersToPick(paths, limit) {
  /** @type {Map<string, { folder: string, key: string, count: number, own: boolean, under: Set<string> }>} */
  const known = new Map();
  for (const path of paths) {
    /** @type {string | undefined} */
    let below;
    for (const folder of withFoldersOver(path)) {
      const key = folderKey(folder);
      const met = known.get(key) ?? { folder, key, count: 0, own: false, under: new Set() };
      known.set(key, met);
      met.count += 1;
      if (below === undefined) met.own = true;
      else met.under.add(below);
      below = key;
    }
  }
  const offered = [...known.values()].filter(({ key, count, own, under }) => (own || (under.size > 1 && !isDisk(key))) && count < paths.length);
  const most = offered.toSorted((one, other) => other.count - one.count).slice(0, limit);
  return asTree(most.toSorted((one, other) => (treeKey(one.key) < treeKey(other.key) ? -1 : 1)));
}

/**
 * A path and every folder over it, the nearest first, but the root of them all.
 * @param {string} path
 * @returns {string[]}
 */
function withFoldersOver(path) {
  const written = path.trim().replace(/([^\\/])([\\/])[\\/]*/g, '$1$2').replace(/[\\/]$/, '');
  const ends = [...written.matchAll(/[\\/]/g)].map(({ index }) => index).filter((index) => index > 0);
  return [written, ...ends.reverse().map((end) => written.slice(0, end))].filter((folder) => folderKey(folder) !== '');
}

/** A Windows disk, with nothing but its letter. @param {string} key */
function isDisk(key) {
  return /^[a-z]:$/.test(key);
}

/** A folder's place in the tree: right before what is under it, ahead of a neighbour whose name starts the same. @param {string} key */
function treeKey(key) {
  return key.replaceAll('/', '\u0000');
}

/**
 * @param {readonly { folder: string, count: number }[]} sorted — each right before what is under it
 * @returns {FolderChoice[]}
 */
function asTree(sorted) {
  /** @type {string[]} */
  const over = [];
  return sorted.map(({ folder, count }) => {
    let holder = over.at(-1);
    while (holder !== undefined && !isWithin(folder, holder)) {
      over.pop();
      holder = over.at(-1);
    }
    const choice = { folder, name: holder === undefined ? folder : folder.slice(holder.length + 1), depth: over.length, count };
    over.push(folder);
    return choice;
  });
}

/**
 * herdr's layout with the tabs open outside the folder marked so: a split tab is in it when any of its panes is.
 * @param {import('./herdr.js').HerdrLayout} layout
 * @param {string | undefined} folder — none: the lists are not narrowed
 * @returns {import('./herdr.js').HerdrLayout}
 */
export function markOutside(layout, folder) {
  if (folder === undefined) return layout;
  /** @param {import('./herdr.js').HerdrTab} tab */
  const within = (tab) => tabFolders(tab).some((path) => isWithin(path, folder));
  return { ...layout, workspaces: layout.workspaces.map((workspace) => ({ ...workspace, tabs: workspace.tabs.map((tab) => (within(tab) ? tab : { ...tab, outside: /** @type {const} */ (true) })) })) };
}

/**
 * The workspaces as the narrowed lists have them: without the tabs outside the folder, each with the status of those left;
 * one with none left is left out.
 * @param {readonly import('./herdr.js').HerdrWorkspace[]} workspaces
 * @returns {import('./herdr.js').HerdrWorkspace[]}
 */
export function withoutOutside(workspaces) {
  return workspaces.flatMap((workspace) => {
    const tabs = workspace.tabs.filter((tab) => tab.outside !== true);
    if (tabs.length === workspace.tabs.length) return [workspace];
    return tabs.length === 0 ? [] : [{ ...workspace, status: statusOfTabs(tabs), tabs }];
  });
}

/**
 * How many tabs are left out, and how many of them wait for their user: one asks, or has an answer not seen.
 * @param {import('./herdr.js').HerdrLayout} layout
 * @param {import('./lamps.js').SeenPanes} seen — the answers seen, the lamps out
 * @returns {{ count: number, waiting: number }}
 */
export function leftOut(layout, seen) {
  const outside = layout.workspaces.flatMap((workspace) => workspace.tabs.filter((tab) => tab.outside === true));
  const waiting = outside.filter((tab) => {
    const lamp = groupLamp(tab.status, tab.panes, seen);
    return lamp === 'blocked' || lamp === 'ready';
  });
  return { count: outside.length, waiting: waiting.length };
}

/**
 * The folders a tab is open in: its first pane's, and those of a split tab's others.
 * @param {import('./herdr.js').HerdrTab} tab
 * @returns {string[]}
 */
function tabFolders(tab) {
  return [tab.folder, ...tab.panes.map((pane) => pane.folder)].filter((folder) => folder !== undefined);
}
