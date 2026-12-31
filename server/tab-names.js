// @ts-check
// Whose the name of a herdr tab is: nobody's, its user's, or one that the viewer gave it by a session in it (naming.js).

/**
 * @typedef {import('./session-names.js').TabName} TabName
 * @typedef {{ pane: string, session: string }} Running — a session in one of a tab's panes
 *
 * @typedef {{ kind: 'nobody' }} Nobody — herdr numbers the tab
 * @typedef {{ kind: 'user' }} User
 * @typedef {{ kind: 'viewer' } & Running} Viewer — the session that the tab was named by, and the pane it was in
 */

/**
 * Whether nobody named a tab: herdr numbers it by its place then, and the viewer numbers a copy of such a one after it.
 * @param {string} label
 * @param {number} place — among the tabs of its workspace, from 0
 */
export const isNumbered = (label, place) => label === String(place + 1) || /^\d+::\d+$/.test(label);

/**
 * @param {{ label: string, place: number, running: readonly Running[] }} tab
 * @param {{ given: TabName | undefined, kept: Readonly<Record<string, import('./session-names.js').KeptName>> }} known — given: the name that
 *   the viewer gave the tab last; kept: the names of the sessions
 * @returns {Nobody | User | Viewer}
 */
export function ownerOf({ label, place, running }, { given, kept }) {
  if (isNumbered(label, place)) return { kind: 'nobody' };
  if (given?.name === label) return { kind: 'viewer', session: given.session, pane: given.pane };
  // herdr gives a tab another id as it moves to another workspace, and one opened again is a new one
  const own = running.find(({ session }) => {
    const name = kept[session];
    return name !== undefined && 'name' in name && name.by === 'viewer' && name.name === label;
  });
  return own === undefined ? { kind: 'user' } : { kind: 'viewer', ...own };
}

/**
 * What stands ahead of the words of a tab's name: its icon, its session's id.
 * @param {string} label
 */
export function aheadOf(label) {
  return /^(?:\p{Extended_Pictographic}\S*\s+)?(?:[0-9a-f]{8}\s+)?/u.exec(label)?.[0] ?? '';
}
