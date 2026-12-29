// @ts-check
// The folder that a page asks about: the one a session works in, or a pane of herdr's, for the head of a terminal.
import { terminalFolder } from '../../public/model/herdr.js';
import { isPaneId, isSessionId } from '../../public/model/ids.js';
import { refuse } from '../http.js';
import { sessionFolder } from '../session-folder.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 *
 * @typedef {object} FolderDeps
 * @property {Pick<import('../sessions.js').SessionIndex, 'info'>} sessions
 * @property {Pick<import('../herdr-view.js').HerdrView, 'layout'>} herdrView
 *
 * @typedef {{ ok: true, folder: string | undefined } | { ok: false, words: string }} FolderFound — folder: none is known of it; words: why
 *   what was named is neither a session nor a pane
 */

/** @param {FolderDeps} deps */
export function askedFolders({ sessions, herdrView }) {
  /**
   * @param {{ session: unknown, pane: unknown }} named — one of the two; a pane before a session
   * @returns {Promise<FolderFound>}
   */
  const folderOf = async ({ session, pane }) => {
    if (typeof pane === 'string') {
      if (!isPaneId(pane)) return { ok: false, words: 'Bad pane id' };
      return { ok: true, folder: terminalFolder(await herdrView.layout(), { kind: 'pane', id: pane }) };
    }
    if (!isSessionId(session)) return { ok: false, words: 'Bad session id' };
    return { ok: true, folder: await sessionFolder(session, { sessions, herdrView }) };
  };
  return {
    folderOf,
    /**
     * A question about such a folder.
     * @param {(asked: Asked, folder: string | undefined) => Promise<void> | void} answer
     * @returns {(asked: Asked) => Promise<void>} — asked: ?session=<id> or ?pane=<id>
     */
    inFolder: (answer) => async (asked) => {
      const { searchParams } = asked.url;
      const found = await folderOf({ session: searchParams.get('session'), pane: searchParams.get('pane') });
      return found.ok ? answer(asked, found.folder) : refuse(asked.response, 400, found.words);
    },
  };
}
