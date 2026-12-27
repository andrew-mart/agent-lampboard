// @ts-check
// A meeting that a Codex session follows by voice: the socket its sound is set up over, what was written down of the meetings
// before, and the project that the page may tell Codex of.
import { placeOf } from '../../public/model/herdr.js';
import { isSessionId } from '../../public/model/ids.js';
import { createVoiceGateway } from '../codex-voice.js';
import { refuseSocket, sendJson } from '../http.js';
import { projectIdentity } from '../meeting-project.js';
import { sessionFolder } from '../session-folder.js';

/**
 * @typedef {import('../http.js').Asked & import('../http.js').OfSession} AskedOfSession
 *
 * @typedef {object} MeetingsDeps
 * @property {Pick<import('../viewer-state.js').ViewerState, 'meetings'>} state
 * @property {() => import('ws').WebSocket} connectCodex It connects to Codex's app-server on this computer.
 * @property {Pick<import('../sessions.js').SessionIndex, 'info'>} sessions
 * @property {Pick<import('../herdr-view.js').HerdrView, 'layout'>} herdrView
 */

/**
 * @param {MeetingsDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function meetingAddresses({ state: { meetings }, connectCodex, sessions, herdrView }) {
  /** @param {string} session */
  const folderOf = (session) => sessionFolder(session, { sessions, herdrView });
  const voice = createVoiceGateway(connectCodex, meetings, folderOf);
  let isClosed = false;

  return {
    ofSession: {
      get: {
        '/api/meetings': sendMeetings,
        '/api/meeting-project': async ({ session, response }) => sendJson(response, (await projectIdentity(await folderOf(session))) ?? null),
      },
    },
    sockets: { '/api/voice': joinVoice },
    close() {
      isClosed = true;
      voice.close();
    },
  };

  /**
   * The meetings of a session; or what one of them wrote.
   * @param {AskedOfSession} asked — &meeting=<its id>: its sections; &journal=1&after=<n> too: its journal past the entry n
   */
  function sendMeetings({ url, session, response }) {
    const meeting = url.searchParams.get('meeting');
    if (meeting !== null && !isSessionId(meeting)) return sendJson(response, [], 400);
    if (url.searchParams.get('journal') === '1') {
      const after = url.searchParams.get('after') ?? '0';
      if (meeting === null || !/^\d+$/.test(after) || !Number.isSafeInteger(Number(after))) return sendJson(response, [], 400);
      return sendJson(response, meetings.events(session, meeting, Number(after)));
    }
    return sendJson(response, meeting === null ? meetings.list(session) : meetings.load(session, meeting));
  }

  /** @param {import('../http.js').AskedSocket} asked — ?session=<a thread that Codex has open in a pane> */
  async function joinVoice({ url, request, socket, head }) {
    const session = url.searchParams.get('session');
    if (!isSessionId(session)) return refuseSocket(socket, '403 Forbidden');
    const tab = placeOf(await herdrView.layout(), { kind: 'session', id: session })?.tab;
    const isLive = tab?.panes.some((pane) => pane.agent === 'codex' && pane.session === session) === true;
    if (!isLive || isClosed) return refuseSocket(socket, '404 Not Found');
    voice.upgrade(request, socket, head, session);
  }
}
