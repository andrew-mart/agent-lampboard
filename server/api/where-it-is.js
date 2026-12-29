// @ts-check
// A request about files and folders by their paths is answered where they are: the paths may be on another computer, and the viewer
// there answers then.
import { sendJson } from '../http.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 *
 * @typedef {object} ElsewhereDeps
 * @property {(request: import('../http.js').IncomingMessage) => import('../computers.js').Computers} computersOf The other
 *   computers whose files open here, as a request has them.
 */

/**
 * @param {ElsewhereDeps} deps
 * @returns {(asked: Asked, paths: readonly string[], answer: () => Promise<void> | void, body?: unknown) => Promise<void>}
 *   It has the request answered by the viewer on another computer, if all the paths that it names are there; else by `answer`.
 *   body: the request's JSON, once it is read.
 */
export function answeredWhereItIs({ computersOf }) {
  return async (asked, paths, answer, body) => {
    const there = computersOf(asked.request).holding(paths);
    if (there === undefined) return answer();
    if ((await there.pass(asked.request, asked.response, body)) === 'away') return sendJson(asked.response, { ok: false, error: 'computer-away' }, 502);
  };
}
