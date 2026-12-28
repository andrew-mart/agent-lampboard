// @ts-check
import { terminalFolder } from '../public/model/herdr.js';

/**
 * The folder a session works in: the last its transcript tells, or its live terminal's before the first message.
 * @param {string} session
 * @param {object} known
 * @param {Pick<import('./sessions.js').SessionIndex, 'info'>} known.sessions
 * @param {Pick<import('./herdr-view.js').HerdrView, 'layout'>} known.herdrView
 * @returns {Promise<string | undefined>}
 */
export async function sessionFolder(session, { sessions, herdrView }) {
  return (await sessions.info(session))?.cwd ?? terminalFolder(await herdrView.layout(), { kind: 'session', id: session });
}
