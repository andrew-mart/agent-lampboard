// @ts-check
// Each herdr workspace's icon — an emoji, or one of Lucide's (model/icon-choice.js): the emoji ahead of its name, which
// its user put there; else the one its folder had before — one picked by hand among them; else one picked at random
// among those no other workspace has. Each is remembered for the workspace's folder, kept in a file: a workspace opened
// there later gets it too.
import { recordOf, text } from '../public/model/narrow.js';
import { splitTabIcon, workspaceIcons } from '../public/model/tab-icon.js';
import { folderKey, withOlderKeysOf } from './folders.js';
import { createStateFile } from './state-file.js';

/**
 * @typedef {{ id: string, label: string, folder: string | undefined }} IconedWorkspace — a workspace, its name as herdr
 *   has it and its folder: the one its first tab's pane opened in; none without a pane
 * @typedef {Readonly<Record<string, string>>} FolderIcons — are found by folderKey
 */

/**
 * @param {string} file — keeps the icons of the folders
 * @param {object} options
 * @param {() => number} options.random - tells a number in [0, 1), which icon a workspace without one gets
 * @param {boolean} options.startsOver - is told in state-file.js
 */
export function createWorkspaceIcons(file, { random, startsOver }) {
  /** @type {import('./state-file.js').StateFile<FolderIcons>} */
  const kept = createStateFile(file, { what: 'workspace icons', empty: {}, parse: (json) => recordOf(json, text), startsOver });
  /** The icons picked at random in this run, by folder. A folder keeps its icon though the file cannot take it. */
  /** @type {Map<string, string>} */
  const picked = new Map();
  /** A workspace with no folder — no pane — keeps its random icon by its id while the viewer runs. */
  /** @type {Map<string, string>} */
  const byId = new Map();

  /** @param {ReadonlySet<string>} taken */
  const pick = (taken) => {
    const free = workspaceIcons.filter((icon) => !taken.has(icon));
    const pool = free.length > 0 ? free : workspaceIcons;
    const icon = pool[Math.floor(random() * pool.length)];
    if (icon === undefined) throw new Error(`No icon at ${pool.length} to pick from`);
    return icon;
  };

  /**
   * Tells each workspace's icon by its id, in their order, and notes it for the workspace's folder.
   * @param {readonly IconedWorkspace[]} workspaces
   * @param {Map<string, string>} byFolder — holds the icons of the folders, and gets the new ones
   */
  const give = (workspaces, byFolder) => {
    /** @param {IconedWorkspace} workspace */
    const known = (workspace) => splitTabIcon(workspace.label).icon ?? (workspace.folder === undefined ? byId.get(workspace.id) : byFolder.get(folderKey(workspace.folder)));
    // an icon picked at random is to differ from those that users chose, and from those that folders have
    const chosen = new Map(workspaces.map((workspace) => [workspace.id, known(workspace)]));
    const taken = new Set([...chosen.values()].filter((icon) => icon !== undefined));
    /** @type {Map<string, string>} */
    const icons = new Map();
    for (const workspace of workspaces) {
      const folder = workspace.folder === undefined ? undefined : folderKey(workspace.folder);
      // another workspace of its folder may have got one just now
      const settled = chosen.get(workspace.id) ?? known(workspace);
      const icon = settled ?? pick(taken);
      taken.add(icon);
      icons.set(workspace.id, icon);
      if (folder === undefined) {
        byId.set(workspace.id, icon);
        continue;
      }
      byFolder.set(folder, icon);
      if (settled === undefined) picked.set(folder, icon);
      // its user has chosen one meanwhile
      else if (splitTabIcon(workspace.label).icon !== undefined) picked.delete(folder);
    }
    return icons;
  };

  /**
   * Adds the new icons to those in the file. One picked at random gives way to the one the file has for its folder already:
   * the file could not be read a moment ago, or another viewer has written to it since.
   * @param {FolderIcons} held
   * @param {readonly (readonly [folder: string, icon: string])[]} news
   * @returns {FolderIcons}
   */
  const withNews = (held, news) => {
    const icons = { ...held };
    for (const [folder, icon] of news) if (held[folder] === undefined || picked.get(folder) !== icon) icons[folder] = icon;
    return icons;
  };

  return {
    /**
     * An icon picked by hand for a folder's workspaces — one a name cannot hold, Lucide's — or taken back: none, and the
     * folder gets one at random again.
     * @param {string} folder
     * @param {string | undefined} icon — as kept (model/icon-choice.js)
     */
    async setIcon(folder, icon) {
      const key = folderKey(folder);
      await kept.change(async (held) => {
        const { [key]: _before, ...others } = await withOlderKeysOf(held, [folder]);
        return icon === undefined ? others : { ...others, [key]: icon };
      });
      picked.delete(key);
    },
    /**
     * @param {readonly IconedWorkspace[]} workspaces
     * @returns {Promise<Map<string, string>>} — each workspace's icon, by its id, in their order
     */
    async iconsOf(workspaces) {
      const folders = workspaces.flatMap(({ folder }) => folder ?? []);
      const held = await withOlderKeysOf(await kept.tryRead(), folders);
      const byFolder = new Map([...picked, ...Object.entries(held)]);
      const icons = give(workspaces, byFolder);
      const news = [...byFolder].filter(([folder, icon]) => held[folder] !== icon);
      if (news.length > 0) await kept.tryChange(async (now) => withNews(await withOlderKeysOf(now, folders), news));
      return icons;
    },
  };
}
