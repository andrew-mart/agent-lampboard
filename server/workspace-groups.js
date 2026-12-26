// @ts-check
// The groups that the page lists herdr's workspaces in (public/model/workspace-groups.js). Each has a name, and they stand
// in the order their user gave them. herdr knows nothing of them: the viewer keeps them in a file, the same for every
// device. It tells a workspace by its id, which herdr keeps over its restarts.
import { isRecord } from '../public/model/narrow.js';
import { createStateFile } from './state-file.js';

/** @typedef {{ readonly name: string, readonly workspaces: readonly string[] }} WorkspaceGroup — workspaces: their ids, one at least */

/**
 * @param {string} file
 * @param {{ startsOver: boolean }} kind — is told in state-file.js
 */
export function createWorkspaceGroups(file, { startsOver }) {
  const kept = createStateFile(file, { what: 'workspace groups', empty: [], parse: groupsIn, startsOver });

  /** @param {(groups: readonly WorkspaceGroup[]) => readonly WorkspaceGroup[]} change @returns {Promise<void>} */
  const changeGroups = async (change) => {
    // a group goes with its last workspace
    await kept.change((groups) => change(groups).filter((group) => group.workspaces.length > 0));
  };

  return {
    /** Tells the groups in their order. */
    all: kept.tryRead,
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
 * Finds the groups in the file's JSON. What is no group is left out.
 * @param {unknown} json
 * @returns {readonly WorkspaceGroup[] | undefined}
 */
function groupsIn(json) {
  if (!Array.isArray(json)) return undefined;
  /** @type {WorkspaceGroup[]} */
  const groups = [];
  for (const { name, workspaces } of json.filter(isRecord)) {
    const ids = Array.isArray(workspaces) ? workspaces.filter((id) => typeof id === 'string') : [];
    if (typeof name === 'string' && ids.length > 0) groups.push({ name, workspaces: ids });
  }
  return groups;
}
