// @ts-check
// Where Claude Code sessions ran in herdr, kept after their tabs are closed: to find a session by the workspace and tab
// it was in, and to open it there again.

/**
 * Where a session ran last, and since when.
 * @typedef {object} Place
 * @property {string} workspace
 * @property {boolean} [claudeGpt] - tells whether its Claude Code answers through GPT; it is missing where nobody told
 * @property {string | undefined} tab - names the tab of its pane; older viewers kept the workspace alone
 * @property {readonly string[]} earlierTabs - are the names the tab had before
 * @property {string | undefined} terminal - is herdr's id of the pane's terminal. It tells the tab from others: the
 *   conversations of a tab run in it one after another. Older viewers did not keep it
 * @property {string | undefined} folder
 * @property {number | undefined} firstSeen - is when the viewer saw it in a pane first, ms
 * @property {number | undefined} lastSeen - is when the viewer saw it in a pane last, ms
 * @property {boolean} open - tells whether it is in a pane now
 * @property {string | undefined} note - tells what the session is for, in the user's words
 */

/**
 * @typedef {Readonly<Record<string, Place>>} History — places by session id
 * @typedef {{ id: string, agent: import('./composer.js').Agent, cwd: string | undefined, kind: 'interactive' | 'sdk', modifiedAt: number }} ListedSession
 *   — a session as the session list tells it: whose it is, the folder it ran in, whether someone worked in it or a
 *   script ran it, when it changed last, ms
 */

import { folderKey } from './folders.js';
import { isRecord, text } from './narrow.js';

/**
 * The history as the viewer keeps it in its file and tells it to the page; a session older viewers kept with its
 * workspace alone is a place without a tab.
 * @param {unknown} json
 * @returns {History}
 */
export function parseHistory(json) {
  if (!isRecord(json)) return {};
  return Object.fromEntries(
    Object.entries(json).flatMap(([session, value]) => {
      const place = typeof value === 'string' ? workspaceOnly(value) : placeOf(value);
      return place === undefined ? [] : [[session, place]];
    }),
  );
}

/**
 * @param {string} workspace
 * @returns {Place}
 */
function workspaceOnly(workspace) {
  return { workspace, tab: undefined, earlierTabs: [], terminal: undefined, folder: undefined, firstSeen: undefined, lastSeen: undefined, open: false, note: undefined };
}

/**
 * @param {unknown} value
 * @returns {Place | undefined}
 */
function placeOf(value) {
  if (!isRecord(value)) return undefined;
  const workspace = text(value.workspace);
  if (workspace === undefined) return undefined;
  const earlierTabs = Array.isArray(value.earlierTabs) ? value.earlierTabs.flatMap((name) => (typeof name === 'string' ? [name] : [])) : [];
  return {
    workspace,
    ...(typeof value.claudeGpt === 'boolean' ? { claudeGpt: value.claudeGpt } : {}),
    tab: text(value.tab),
    earlierTabs,
    terminal: text(value.terminal),
    folder: text(value.folder),
    firstSeen: typeof value.firstSeen === 'number' ? value.firstSeen : undefined,
    lastSeen: typeof value.lastSeen === 'number' ? value.lastSeen : undefined,
    open: value.open === true,
    note: text(value.note),
  };
}

/**
 * @typedef {{ id: string, place: Place }} Conversation — a session, as one of its tab's conversations
 * @typedef {{ workspace: string, tab: string, conversations: readonly Conversation[] }} ClosedTab — a tab no
 *   conversation runs in now, named as when it was left; its conversations, the latest left first
 */

/**
 * The conversations of the tab a session ran in last: the one running in it now first, then those it went on from,
 * the latest left first. A session kept by an older viewer, with no terminal to tell its tab, is alone in it.
 * @param {History} history
 * @param {string} sessionId
 * @returns {Conversation[]}
 */
export function tabConversations(history, sessionId) {
  const place = history[sessionId];
  if (place === undefined) return [];
  if (place.terminal === undefined) return [{ id: sessionId, place }];
  return Object.entries(history)
    .flatMap(([id, other]) => (other.terminal === place.terminal ? [{ id, place: other }] : []))
    .sort(byLatestLeft);
}

/**
 * The conversation running first, then the latest left; one never seen leaving last.
 * @param {Conversation} a
 * @param {Conversation} b
 */
function byLatestLeft(a, b) {
  return Number(b.place.open) - Number(a.place.open) || (b.place.lastSeen ?? 0) - (a.place.lastSeen ?? 0);
}

/**
 * The tabs no conversation runs in now, the latest closed first. A session kept by an older viewer with no terminal to
 * tell its tab is a tab of its own; one kept with its workspace alone has no tab to open it in again.
 * @param {History} history
 * @returns {ClosedTab[]}
 */
export function closedTabs(history) {
  return historyTabs(history)
    .flatMap(({ open, tab }) => (open ? [] : [tab]))
    .sort(byLatestClosed);
}

/**
 * The tabs of the history the search finds, ignoring case: by the name of the tab — now or before — its workspace, the
 * folder, or a conversation's title, note or id; a tab found by one of its conversations keeps them all. Those a
 * conversation runs in now apart, by their workspace and name; the closed ones the latest closed first. No search finds
 * them all.
 * @param {History} history
 * @param {string} search
 * @param {(id: string) => string | undefined} titleOf — a conversation's title; none for one the list has none of
 * @returns {{ open: ClosedTab[], closed: ClosedTab[] }}
 */
export function foundTabs(history, search, titleOf) {
  const wanted = search.trim().toLowerCase();
  /** @param {Conversation} conversation */
  const matches = ({ id, place }) => [titleOf(id), id, place.workspace, place.tab, ...place.earlierTabs, place.folder, place.note].join(' ').toLowerCase().includes(wanted);
  const found = historyTabs(history).filter(({ tab }) => wanted === '' || tab.conversations.some(matches));
  return {
    open: found.flatMap(({ open, tab }) => (open ? [tab] : [])).sort((a, b) => a.workspace.localeCompare(b.workspace) || a.tab.localeCompare(b.tab)),
    closed: found.flatMap(({ open, tab }) => (open ? [] : [tab])).sort(byLatestClosed),
  };
}

/**
 * The tabs of the history, each named as its latest conversation has it, with its conversations, the running one
 * first, then the latest left: by the tab's terminal, or a session of its own where none tells its tab — one kept with
 * its workspace alone has no tab.
 * @param {History} history
 * @returns {{ open: boolean, tab: ClosedTab }[]} — open: a conversation runs in it now
 */
function historyTabs(history) {
  /** @type {Map<string, Conversation[]>} — by the tab's terminal, or by the session where none tells its tab */
  const tabs = new Map();
  for (const [id, place] of Object.entries(history)) {
    const key = place.terminal === undefined ? `session ${id}` : `terminal ${place.terminal}`;
    tabs.set(key, [...(tabs.get(key) ?? []), { id, place }]);
  }
  return [...tabs.values()].flatMap((conversations) => {
    const sorted = conversations.sort(byLatestLeft);
    const latest = sorted[0]?.place;
    return latest === undefined || latest.tab === undefined ? [] : [{ open: latest.open, tab: { workspace: latest.workspace, tab: latest.tab, conversations: sorted } }];
  });
}

/**
 * The tab closed last first.
 * @param {ClosedTab} a
 * @param {ClosedTab} b
 */
function byLatestClosed(a, b) {
  return leftAt(b) - leftAt(a);
}

/**
 * When a closed tab's latest conversation left it; never, for one never seen leaving.
 * @param {ClosedTab} tab
 */
function leftAt(tab) {
  return tab.conversations[0]?.place.lastSeen ?? 0;
}

/**
 * The conversation a session's tab went on from: the last before it of those that can be read.
 * @template {{ id: string }} Listed
 * @param {string} sessionId
 * @param {{ history: History, sessions: readonly Listed[] }} known — sessions: those the viewer has a transcript of
 * @returns {Listed | undefined}
 */
export function conversationBefore(sessionId, { history, sessions }) {
  const conversations = tabConversations(history, sessionId);
  const before = conversations.slice(conversations.findIndex(({ id }) => id === sessionId) + 1);
  return before.map(({ id }) => sessions.find((session) => session.id === id)).find((session) => session !== undefined);
}

/**
 * Where a session ran in herdr.
 * @typedef {object} Ran
 * @property {string} workspace
 * @property {string | undefined} tab — its name, if somebody gave it one: the number herdr gives says little
 * @property {{ id: string, title: string, agent: import('./composer.js').Agent } | undefined} runningNow — the
 *   conversation its tab went on with, by /clear, /new or /resume typed there, while it runs
 */

/**
 * @param {string} sessionId
 * @param {{ history: History, sessions: readonly { id: string, title: string | undefined, agent: import('./composer.js').Agent }[] }} known
 * @returns {Ran | undefined} — none for one that was not seen in herdr
 */
export function whereItRan(sessionId, { history, sessions }) {
  const place = history[sessionId];
  if (place === undefined) return undefined;
  const ran = { workspace: place.workspace, tab: place.tab !== undefined && /^\d+$/.test(place.tab) ? undefined : place.tab };
  const [first] = tabConversations(history, sessionId);
  if (first === undefined || !first.place.open || first.id === sessionId) return { ...ran, runningNow: undefined };
  // one the list does not have yet is taken for Claude Code's, as a session opened is
  const { title, agent } = sessions.find(({ id }) => id === first.id) ?? { title: undefined, agent: 'claude' };
  return { ...ran, runningNow: { id: first.id, title: title ?? 'a new conversation', agent } };
}

/**
 * @typedef {{ kind: 'conversation', session: string } | { kind: 'latest-in-folder', session: string } | { kind: 'running' } | { kind: 'none' }} TabToContinue
 *   — what a tab with nothing running in it goes on with: a conversation of its own; its folder's latest Claude Code
 *   conversation (claude --continue), the history knowing no tab of its name; nothing, its latest conversation running
 *   now in another tab; or nothing at all, no conversation in its folder either
 */

/**
 * @typedef {{ workspace: string, tab: string, folder: string | undefined }} TabByName — a herdr tab by its workspace's
 *   name and its own, with the folder its first pane is in, as herdr tells it
 */

/**
 * What a tab with nothing running in it goes on with: the conversation that ran last in a tab of its name in its
 * workspace — herdr brings tabs back, as after a restart of the computer, with terminals of their own, their names kept;
 * for a tab the history does not know, its folder's latest Claude Code conversation someone worked in.
 * @param {History} history
 * @param {readonly ListedSession[]} sessions — the session list
 * @param {TabByName} where
 * @returns {TabToContinue}
 */
export function tabToContinue(history, sessions, { workspace, tab, folder }) {
  const [latest] = Object.entries(history)
    .flatMap(([id, place]) => (place.workspace === workspace && place.tab === tab ? [{ id, place }] : []))
    .sort(byLatestLeft);
  if (latest !== undefined) return latest.place.open ? { kind: 'running' } : { kind: 'conversation', session: latest.id };
  const inFolder = folder === undefined ? undefined : latestInFolder(sessions, folder);
  return inFolder === undefined ? { kind: 'none' } : { kind: 'latest-in-folder', session: inFolder };
}

/**
 * The Claude Code conversation claude --continue goes on with in a folder: its latest one there someone worked in.
 * @param {readonly ListedSession[]} sessions
 * @param {string} folder
 * @returns {string | undefined}
 */
function latestInFolder(sessions, folder) {
  const [latest] = sessions.filter((one) => one.agent === 'claude' && one.kind === 'interactive' && one.cwd !== undefined && folderKey(one.cwd) === folderKey(folder)).sort((a, b) => b.modifiedAt - a.modifiedAt);
  return latest?.id;
}
