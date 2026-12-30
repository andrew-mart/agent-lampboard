// @ts-check
// What an id looks like. The page names a session, or something of herdr's, by one, and it goes on into a command typed in a
// shell, into herdr's command line, into a file's name: so what is not in the shape of one is refused first.

/** A session's, as Claude Code, Codex and Antigravity CLI make them. @param {unknown} id @returns {id is string} */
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
 * A model's, as its agent takes it on its command line, or an effort's: gpt-6.1-sol, high.
 * @param {unknown} id
 * @returns {id is string}
 */
export function isModelWord(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9._/-]{0,99}$/i.test(id);
}

/** What herdr has in a workspace, a tab or a pane: which of them it is, herdr tells. */
const inWorkspace = /^[\w:-]{1,40}$/;

/** A pane's, as herdr makes them: w2:p1, w3D:pK. @param {unknown} id @returns {id is string} */
export function isPaneId(id) {
  return typeof id === 'string' && inWorkspace.test(id);
}

/** A tab's, as herdr makes them: w2:t1. @param {unknown} id @returns {id is string} */
export function isTabId(id) {
  return typeof id === 'string' && inWorkspace.test(id);
}

/** A workspace's, as herdr makes them: w2, w3D. @param {unknown} id @returns {id is string} */
export function isWorkspaceId(id) {
  return typeof id === 'string' && /^[\w-]{1,40}$/.test(id);
}
