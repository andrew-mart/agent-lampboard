// @ts-check
// The groups the herdr workspaces are listed in on the page, each under its name, in the order their user gave them
// (public/model/workspace-groups.js). herdr knows none: the viewer keeps them in a file, the workspaces by their ids —
// herdr keeps a workspace's id over its restarts — so they are the same after a restart and on every device.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isRecord, text } from '../public/model/narrow.js';

/** @typedef {{ readonly name: string, readonly workspaces: readonly string[] }} WorkspaceGroup — workspaces: their ids, one at least */

/**
 * @param {string} file — ~/.agent-lampboard/workspace-groups.json
 */
export function createWorkspaceGroups(file) {
  /** The groups: read from the file once, then kept here and written back. */
  /** @type {Promise<readonly WorkspaceGroup[]> | undefined} */
  let kept;
  /** Changes run one after another, each written after the one before. */
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();

  /** @param {(groups: readonly WorkspaceGroup[]) => readonly WorkspaceGroup[]} change @returns {Promise<void>} */
  const changeGroups = (change) => {
    const changed = queue.then(async () => {
      kept ??= readGroups(file);
      // a group its last workspace left goes
      const groups = change(await kept).filter((group) => group.workspaces.length > 0);
      await writeGroups(file, groups);
      kept = Promise.resolve(groups);
    });
    queue = changed.catch(() => undefined);
    return changed;
  };

  return {
    /** @returns {Promise<readonly WorkspaceGroup[]>} — in their order */
    all() {
      kept ??= readGroups(file);
      return kept;
    },
    /**
     * Puts a workspace in a group, out of the one it was in; a group not there is made, after the others.
     * @param {string} workspaceId
     * @param {string | undefined} name — none: in no group
     */
    put: (workspaceId, name) =>
      changeGroups((groups) => {
        const left = groups.map((group) => ({ ...group, workspaces: group.workspaces.filter((id) => id !== workspaceId) }));
        if (name === undefined) return left;
        if (!left.some((group) => group.name === name)) return [...left, { name, workspaces: [workspaceId] }];
        return left.map((group) => (group.name === name ? { ...group, workspaces: [...group.workspaces, workspaceId] } : group));
      }),
    /**
     * Renames a group; given the name of another one, it joins that one.
     * @param {string} name
     * @param {string} to
     */
    rename: (name, to) =>
      changeGroups((groups) => {
        const renamed = groups.find((group) => group.name === name);
        if (renamed === undefined || name === to) return groups;
        if (!groups.some((group) => group.name === to)) return groups.map((group) => (group === renamed ? { ...group, name: to } : group));
        return groups.filter((group) => group !== renamed).map((group) => (group.name === to ? { ...group, workspaces: [...group.workspaces, ...renamed.workspaces] } : group));
      }),
    /**
     * Moves a group among the others.
     * @param {string} name
     * @param {string | undefined} before — the group it goes before; none: after them all
     */
    move: (name, before) =>
      changeGroups((groups) => {
        const moved = groups.find((group) => group.name === name);
        if (moved === undefined || name === before) return groups;
        const others = groups.filter((group) => group !== moved);
        const place = others.findIndex((group) => group.name === before);
        return place === -1 ? [...others, moved] : others.toSpliced(place, 0, moved);
      }),
  };
}

/**
 * The groups as kept; none kept yet — or the file unreadable — none. What is no group in it is left out.
 * @param {string} file
 * @returns {Promise<readonly WorkspaceGroup[]>}
 */
async function readGroups(file) {
  const content = await readFile(file, 'utf8').catch(() => undefined);
  if (content === undefined) return [];
  /** @type {unknown} */
  let json;
  try {
    json = JSON.parse(content);
  } catch {
    return [];
  }
  if (!Array.isArray(json)) return [];
  return json.flatMap((group) => {
    const name = isRecord(group) ? text(group.name) : undefined;
    const workspaces = isRecord(group) && Array.isArray(group.workspaces) ? group.workspaces.filter((id) => typeof id === 'string') : [];
    return name === undefined || workspaces.length === 0 ? [] : [{ name, workspaces }];
  });
}

/**
 * @param {string} file
 * @param {readonly WorkspaceGroup[]} groups
 */
async function writeGroups(file, groups) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(groups));
  await rename(temporary, file);
}
