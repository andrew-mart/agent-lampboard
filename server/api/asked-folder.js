// @ts-check
// The folder that a page asks about: the one a session works in, or a pane of herdr's, for the head of a terminal, or one that the
// page names itself, which may be on another computer: the viewer there answers then.
import { homedir } from 'node:os';
import { terminalFolder } from '../../public/model/herdr.js';
import { isPaneId, isSessionId } from '../../public/model/ids.js';
import { text } from '../../public/model/narrow.js';
import { fieldsOf, refuse } from '../http.js';
import { folderAt } from '../project.js';
import { sessionFolder } from '../session-folder.js';
import { answeredWhereItIs } from './where-it-is.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 * @typedef {import('../http.js').Told} Told
 *
 * @typedef {object} SessionDeps
 * @property {Pick<import('../sessions.js').SessionIndex, 'info'>} sessions
 * @property {Pick<import('../herdr-view.js').HerdrView, 'layout'>} herdrView
 *
 * @typedef {SessionDeps & import('./where-it-is.js').ElsewhereDeps} FolderDeps
 *
 * @typedef {{ ok: true, folder: string | undefined } | { ok: false, words: string }} FolderFound — folder: none is known of it, or it is
 *   not there; words: why what was named is neither a session nor a pane
 */

/** @param {FolderDeps} deps */
export function askedFolders({ sessions, herdrView, computersOf }) {
  const whereItIs = answeredWhereItIs({ computersOf });
  /**
   * @param {{ session: unknown, pane: unknown, folder: string | undefined }} named — one of the three; a folder before a pane, and that
   *   before a session
   * @returns {Promise<FolderFound>}
   */
  const folderOf = async ({ session, pane, folder }) => {
    if (folder !== undefined) {
      const found = await folderAt(folder, homedir());
      return { ok: true, folder: found.ok ? found.path : undefined };
    }
    if (typeof pane === 'string') {
      if (!isPaneId(pane)) return { ok: false, words: 'Bad pane id' };
      return { ok: true, folder: terminalFolder(await herdrView.layout(), { kind: 'pane', id: pane }) };
    }
    if (!isSessionId(session)) return { ok: false, words: 'Bad session id' };
    return { ok: true, folder: await sessionFolder(session, { sessions, herdrView }) };
  };
  return {
    /**
     * A question about such a folder.
     * @param {(asked: Asked, folder: string | undefined) => Promise<void> | void} answer
     * @returns {(asked: Asked) => Promise<void>} — asked: ?session=<id>, ?pane=<id> or ?folder=<a whole path>
     */
    inFolder: (answer) => (asked) => {
      const { searchParams } = asked.url;
      const folder = searchParams.get('folder') || undefined;
      return whereItIs(asked, folder === undefined ? [] : [folder], async () => {
        const found = await folderOf({ session: searchParams.get('session'), pane: searchParams.get('pane'), folder });
        return found.ok ? answer(asked, found.folder) : refuse(asked.response, 400, found.words);
      });
    },
    /**
     * Something told of such a folder, or of what is in it.
     * @param {(told: Told, find: () => Promise<FolderFound>) => Promise<void> | void} take — find: it finds the folder, if that matters
     * @returns {(told: Told) => Promise<void>} — told: { session, pane or folder, … }
     */
    toldOf: (take) => (told) => {
      const { session, pane, folder: named } = fieldsOf(told.body);
      const folder = text(named);
      return whereItIs(told, folder === undefined ? [] : [folder], () => take(told, () => folderOf({ session, pane, folder })), told.body);
    },
  };
}
