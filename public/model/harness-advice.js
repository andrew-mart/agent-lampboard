// @ts-check
// What in a session's harness, and in its context, is worth a look: what takes room for nothing, and what the session does not have as
// its user may think it has. Nothing is told of what is small.

/**
 * @typedef {import('./harness.js').Harness} Harness
 *
 * server-failed — a server is not there; servers-idle — nobody called them; rules-unseen — of a folder that it works in by commands
 * alone; rules-changed — on the disk since they were read; rules-twice — two copies are in the context; hook-talks — what a hook said
 * takes much; read-again — files that were read several times; cache-lost — much was read anew.
 * @typedef {'server-failed' | 'servers-idle' | 'rules-unseen' | 'rules-changed' | 'rules-twice' | 'hook-talks' | 'read-again' | 'cache-lost'} AdviceAbout
 *
 * @typedef {object} Advice
 * @property {AdviceAbout} about
 * @property {'context' | 'rules' | 'mcp' | 'hooks'} tab Where more is told of it.
 * @property {readonly string[]} names What it is of.
 * @property {number} [tokens] What that takes, or took.
 * @property {number} [times] How often.
 */

/** From so many tokens on it is worth a word. */
const worthFrom = { idle: 2000, idleEach: 300, twice: 500, hook: 3000, again: 5000, cache: 100_000 };

/** @param {Harness} harness @returns {readonly Advice[]} — what the session lacks first, then what takes room */
export function adviceOn({ context, rules, servers, hooks }) {
  const failed = servers.filter(({ status }) => status === 'failed');
  const unseen = rules.filter(({ why }) => why === 'by-command');
  const changed = rules.filter(({ state }) => state === 'changed');
  const twice = rules.filter(({ copies, tokens }) => copies > 1 && extraOf({ copies, tokens }) >= worthFrom.twice);
  const idle = servers.filter(({ status, times, tokens }) => status === 'connected' && times === 0 && tokens >= worthFrom.idleEach).toSorted((one, other) => other.tokens - one.tokens);
  const idleTokens = idle.reduce((sum, { tokens }) => sum + tokens, 0);
  const talking = hooks.filter(({ gave, scope }) => gave >= worthFrom.hook && scope !== 'session');
  const again = (context?.repeated ?? []).filter(({ tokens }) => tokens >= worthFrom.again);
  const losses = context?.cacheLosses ?? [];
  const lost = losses.reduce((sum, { tokens }) => sum + tokens, 0);
  /** @type {readonly (Advice | undefined)[]} */
  const advice = [
    failed.length === 0 ? undefined : { about: 'server-failed', tab: 'mcp', names: failed.map(({ name }) => name) },
    unseen.length === 0 ? undefined : { about: 'rules-unseen', tab: 'rules', names: unseen.map(({ path }) => path) },
    changed.length === 0 ? undefined : { about: 'rules-changed', tab: 'rules', names: changed.map(({ path }) => path) },
    twice.length === 0 ? undefined : { about: 'rules-twice', tab: 'rules', names: twice.map(({ path }) => path), tokens: twice.reduce((sum, rule) => sum + extraOf(rule), 0) },
    ...talking.map((hook) => ({ about: /** @type {const} */ ('hook-talks'), tab: /** @type {const} */ ('hooks'), names: [hook.runs], tokens: hook.gave, times: hook.times })),
    idleTokens < worthFrom.idle ? undefined : { about: 'servers-idle', tab: 'mcp', names: idle.map(({ name }) => name), tokens: idleTokens },
    again.length === 0 ? undefined : { about: 'read-again', tab: 'context', names: again.map(({ name }) => name), tokens: again.reduce((sum, { tokens }) => sum + tokens, 0) },
    lost < worthFrom.cache ? undefined : { about: 'cache-lost', tab: 'context', names: [], tokens: lost, times: losses.length },
  ];
  return advice.filter((one) => one !== undefined);
}

/** What the copies but one take. @param {{ copies: number, tokens: number }} rule */
function extraOf({ copies, tokens }) {
  return Math.round((tokens * (copies - 1)) / copies);
}
