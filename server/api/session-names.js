// @ts-check
// The short names of the sessions (naming.js), for the lists, and another one made up for a session as a page asks for it.
import { sendJson, sendOnceDone, sendRevalidated } from '../http.js';
import { namesIn } from '../session-names.js';

/**
 * @typedef {object} SessionNamesDeps
 * @property {Pick<import('../viewer-state.js').ViewerState, 'sessionNames'>} state
 * @property {Pick<import('../naming.js').Naming, 'another'> | undefined} naming Nothing where the viewer makes up no names.
 */

/**
 * @param {SessionNamesDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function sessionNamesAddresses({ state, naming }) {
  const told = async () => ({ isOffered: naming !== undefined, names: namesIn(await state.sessionNames.all()) });
  return {
    get: { '/api/session-names': async ({ response }) => sendRevalidated(response, await told()) },
    topics: { 'session-names': told },
    ofSession: {
      post: {
        // the model takes seconds
        '/api/session-names/another': async ({ session, response }) => {
          if (naming === undefined) return sendJson(response, { ok: false, error: 'failed', why: 'This viewer makes up no names' });
          return sendOnceDone(response, naming.another(session).then((outcome) => (outcome.ok ? outcome : { ok: false, error: 'failed', why: outcome.why })));
        },
      },
    },
  };
}
