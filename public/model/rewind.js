// @ts-check
// Rewinding from the page: the /api/rewind reply and what to tell the user.
import { agentNames } from './composer.js';
import { isRecord, text } from './narrow.js';
import { readRefusal, refusals } from './refusals.js';

/**
 * prompt — the rewound message, back for editing (Claude Code put it into its box, the page takes it over)
 * @typedef {{ ok: true, prompt: string | undefined } | import('./refusals.js').Refused<'rewind'>} RewindReply
 */

/**
 * Why the session was not rewound, and what to do about it.
 * @param {string} agent — whose session it is, by name
 * @returns {Readonly<Record<import('./refusals.js').Refusal<'rewind'>, string>>}
 */
const whyRefused = (agent) => ({
  busy: `${agent} is working — press Stop or wait, then rewind.`,
  offline: 'The session is not running — rewind in its terminal after resuming it.',
  'outside-herdr': 'The session is in front of no herdr terminal — rewind in its own.',
  parked: 'Claude Code moved this session to the background, and its terminal may show another one — rewind there.',
  'no-herdr': 'Could not reach herdr — rewind in the terminal.',
  'herdr-missing': 'herdr is not installed — rewind in the terminal.',
  'no-code-changes': 'This message has no code changes to restore.',
  'message-not-found': 'The rewind menu does not show this message — rewind in the terminal.',
  'not-listed': `The rewind menu does not list this message: it was sent while ${agent} was working.`,
  'screen-unreadable': 'The terminal shows a dialog — answer it there, then rewind.',
  subagent: 'Codex’s terminal shows a sub-agent — switch it to the main thread, then rewind.',
  'box-not-cleared': 'The terminal’s box holds words that could not be cleared — clear them there, then rewind.',
  'menu-not-shown': 'The rewind menu did not open — rewind in the terminal.',
  'option-not-found': 'The terminal does not offer this choice for this message.',
  'not-finished': 'The rewind did not finish — check the terminal.',
});

/**
 * The /api/rewind reply. The viewer may refuse for no reason of the rewind's — it failed over it: how far that went nobody knows.
 * @param {unknown} json
 * @returns {RewindReply | undefined} — none: the viewer did not answer
 */
export function parseRewindReply(json) {
  if (!isRecord(json)) return undefined;
  if (json.ok === true) return { ok: true, prompt: text(json.prompt) };
  return readRefusal(json, refusals.rewind) ?? (json.ok === false ? { ok: false, error: 'not-finished' } : undefined);
}

/**
 * @param {RewindReply} reply
 * @param {import('./composer.js').Agent} agent — whose session it is
 * @returns {string}
 */
export function rewindMessage(reply, agent) {
  if (reply.ok) return reply.prompt === undefined ? 'Rewound.' : 'Rewound. The message is back in the box — edit it and send.';
  return whyRefused(agentNames[agent])[reply.error];
}
