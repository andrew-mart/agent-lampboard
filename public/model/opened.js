// @ts-check
// What is known of a session or a terminal the page opens. Either the list of the sessions or herdr may be the first to tell:
// a session that Codex or Antigravity CLI has just begun is not listed before its first message, and one that has ended runs
// in no pane.
import { agentOfSession, placeOf, runningSessionFolder } from './herdr.js';
import { tabName } from './tab-name.js';

/**
 * @typedef {import('./herdr.js').Opened} Opened
 * @typedef {import('./session-list.js').SessionInfo} SessionInfo
 */

/**
 * @template {keyof SessionInfo} [Field=never]
 * @typedef {{ sessions: readonly Pick<SessionInfo, 'id' | Field>[], layout: import('./herdr.js').HerdrLayout }} Told
 */

/**
 * @param {Opened} opened
 * @param {Told<'title'>} told
 * @returns {string | undefined} — a session's title, none for one with no title or not listed yet; what a terminal is called
 */
export function nameOf(opened, { sessions, layout }) {
  if (opened.kind === 'session') return sessions.find(({ id }) => id === opened.id)?.title;
  return terminalName(opened.id, layout);
}

/**
 * @param {string} paneId
 * @param {import('./herdr.js').HerdrLayout} layout
 * @returns {string} — its workspace and tab, its id until herdr is heard from
 */
export function terminalName(paneId, layout) {
  return whereItRuns({ kind: 'pane', id: paneId }, layout) ?? paneId;
}

/**
 * @param {Opened} opened
 * @param {import('./herdr.js').HerdrLayout} layout
 * @returns {string | undefined} — the workspace and the tab it is in, none for what is in no pane
 */
export function whereItRuns(opened, layout) {
  const place = placeOf(layout, opened);
  return place && `${place.workspace.label} · ${tabName(place.workspace, place.tab)}`;
}

/**
 * @param {Opened} opened
 * @param {Told<'cwd'>} told
 * @returns {string | undefined} — none while nobody has told
 */
export function folderOf(opened, { sessions, layout }) {
  if (opened.kind === 'pane') return placeOf(layout, opened)?.tab.folder;
  return sessions.find(({ id }) => id === opened.id)?.cwd ?? runningSessionFolder(layout, opened.id);
}

/**
 * Whose a session is.
 * @param {string} id
 * @param {Told<'agent'>} told
 * @returns {import('./composer.js').Agent | undefined} — none while nobody has told
 */
export function agentOf(id, { sessions, layout }) {
  return sessions.find((session) => session.id === id)?.agent ?? agentOfSession(layout, id);
}
