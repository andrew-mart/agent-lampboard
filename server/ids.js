// @ts-check
// What an id looks like. A page names a session or a pane by one, and it goes on into a command typed in a shell, into herdr's
// command line, into a file's name: so what is not in the shape of one is refused first.

/**
 * A session's, as Claude Code, Codex and Antigravity CLI make them.
 * @param {unknown} id
 * @returns {id is string}
 */
export function isSessionId(id) {
  return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

/**
 * A subagent's: of letters and digits, as Claude Code makes them, or the id of agy's conversation that it is.
 * @param {unknown} id
 * @returns {id is string}
 */
export function isSubagentId(id) {
  return typeof id === 'string' && /^[0-9a-z-]{1,64}$/i.test(id);
}

/**
 * A pane's, as herdr makes them: w2:p1, w3D:pK.
 * @param {unknown} id
 * @returns {id is string}
 */
export function isPaneId(id) {
  return typeof id === 'string' && /^[\w:-]{1,40}$/.test(id);
}
