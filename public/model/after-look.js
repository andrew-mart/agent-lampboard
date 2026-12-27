// @ts-check
// What follows for the page as the viewer tells something new, of herdr or of the sessions: an agent's turn is over, and what
// stands on the page has gone on elsewhere, or is not whose it was taken for.
import { agentOfSession, placeOf } from './herdr.js';
import { hasTurnEnded } from './lamps.js';

/**
 * @typedef {import('./composer.js').Agent} Agent
 * @typedef {import('./herdr.js').HerdrLayout} HerdrLayout
 * @typedef {readonly Pick<import('./session-list.js').SessionInfo, 'id' | 'agent'>[]} Sessions
 */

/**
 * What stands on the page, and what was known of it as it was opened.
 * @typedef {{ kind: 'session', id: string, agent: Agent } | { kind: 'pane', id: string, session: string | undefined }} Shown —
 *   agent: whose the session was taken for; session: the one that ran in the pane, as far as herdr had told
 */

/**
 * @typedef {object} WhatFollows
 * @property {boolean} hasFinished — an agent's turn is over, of a tab with its lamps on
 * @property {string | undefined} goTo — the session to show in place of what stands on the page
 * @property {boolean} isOfAnotherAgent — the session on the page belongs to another agent than it was opened for
 */

/**
 * @param {{ layout: HerdrLayout }} before — as the page looked last
 * @param {{ layout: HerdrLayout, sessions: Sessions, shown: Shown | undefined }} now
 * @returns {WhatFollows}
 */
export function afterLook(before, now) {
  return { hasFinished: hasTurnEnded(before.layout, now.layout), goTo: goesTo(before.layout, now), isOfAnotherAgent: isOfAnotherAgent(now) };
}

/**
 * Whose a session is: as the list tells it — or herdr, by the pane it runs in: one Codex or Antigravity CLI has just begun
 * is not listed before its first message.
 * @param {{ layout: HerdrLayout, sessions: Sessions }} now
 * @param {string} id
 * @returns {Agent | undefined} — none: nobody has told
 */
export function agentTold({ layout, sessions }, id) {
  return sessions.find((session) => session.id === id)?.agent ?? agentOfSession(layout, id);
}

/** @param {HerdrLayout} before @param {{ layout: HerdrLayout, shown: Shown | undefined }} now */
function goesTo(before, { layout, shown }) {
  if (shown === undefined) return undefined;
  return shown.kind === 'session' ? wentOnWith(shown.id, before, layout) : startedIn(shown, before, layout);
}

/**
 * The session a session's tab went on with — /clear, /new or /resume typed there: the one in the pane it was in before, while
 * it is in none now.
 * @param {string} id @param {HerdrLayout} before @param {HerdrLayout} now
 */
function wentOnWith(id, before, now) {
  const was = placeOf(before, { kind: 'session', id });
  if (was === undefined || placeOf(now, { kind: 'session', id }) !== undefined) return undefined;
  return placeOf(now, { kind: 'pane', id: was.pane.id })?.pane.session;
}

/**
 * The session started in a terminal: its tab opened with Claude Code, claude typed there, its conversation gone on with. One
 * that ran there as the terminal was opened was left for it, and does not take the page back — unless it has quit since.
 * @param {Extract<Shown, { kind: 'pane' }>} terminal @param {HerdrLayout} before @param {HerdrLayout} now
 */
function startedIn(terminal, before, now) {
  const running = placeOf(now, terminal)?.pane.session;
  const was = placeOf(before, terminal);
  // herdr was not there to tell: it ran on, as far as is known
  const ranBefore = was === undefined ? terminal.session : was.pane.session;
  return running === ranBefore ? undefined : running;
}

/** @param {{ layout: HerdrLayout, sessions: Sessions, shown: Shown | undefined }} now */
function isOfAnotherAgent(now) {
  if (now.shown?.kind !== 'session') return false;
  const agent = agentTold(now, now.shown.id);
  return agent !== undefined && agent !== now.shown.agent;
}
