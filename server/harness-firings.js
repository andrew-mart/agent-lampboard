// @ts-check
// When the rules, the skills, the MCP servers and the hooks of a session came into use, by what its transcript put into the context. Of
// the hooks that ran and said nothing neither agent writes anything down.

/**
 * @typedef {import('./context-ledger.js').MeasuredPiece} MeasuredPiece
 * @typedef {import('../public/model/harness.js').Firing} Firing
 * @typedef {Pick<NonNullable<Awaited<ReturnType<ReturnType<typeof import('./context-reading.js').createContextReading>['of']>>>, 'requests' | 'coming' | 'events'>} ReadContext
 */

/**
 * @param {ReadContext} read
 * @returns {readonly Firing[]} In the order of time.
 */
export function firingsOf({ requests, coming, events }) {
  const ran = events.flatMap((event) => (event.type === 'ran' ? [event.hook] : []));
  const pieces = [...requests.flatMap(({ came }) => came), ...coming];
  /** What the tools gave, by where in the feed that is. @type {Map<string, MeasuredPiece>} */
  const outputs = new Map(pieces.flatMap((piece) => (piece.kind === 'output' && piece.place !== undefined ? [[piece.place, piece]] : [])));
  /** What the hooks that ran said, by the hook and where that is. @type {Map<string, MeasuredPiece>} */
  const said = new Map(pieces.flatMap((piece) => (piece.kind === 'hooks' ? [[hookAt(piece), piece]] : [])));
  const told = new Set(ran.map(hookAt));
  const firings = [
    ...pieces.flatMap((piece) => firingOf(piece, outputs)),
    // one that Claude Code tells the words of alone
    ...[...said].flatMap(([key, piece]) => (told.has(key) ? [] : [hookFiring({ ...piece, why: piece.why ?? '', isFailed: false, ms: undefined }, piece.tokens)])),
    ...ran.map((run) => hookFiring(run, said.get(hookAt(run))?.tokens)),
    ...events.flatMap((event) => (event.type === 'called' ? [serverFiring(event.call)] : [])),
  ];
  return firings.toSorted((one, other) => one.at - other.at);
}

/** @param {MeasuredPiece} piece @param {ReadonlyMap<string, MeasuredPiece>} outputs — by their places @returns {readonly Firing[]} */
function firingOf(piece, outputs) {
  const { kind, name, owner, path, at = 0, place, tokens, why = '', opens = [] } = piece;
  // what Claude Code gives by itself has no place in the feed
  const isGiven = why === 'compaction' || (kind === 'rules' && !place?.startsWith('call:'));
  const where = place === undefined || isGiven ? {} : { place };
  if (kind === 'rules' && owner !== undefined && path !== undefined) return [{ of: 'rules', key: owner, name, why, at, tokens, ...where }];
  if (kind === 'skills' && owner !== undefined && piece.isOpened === true) return [{ of: 'skill', key: owner, name, why: why === 'compaction' ? why : place?.startsWith('call:') ? 'agent' : 'user', at, tokens, ...where }];
  if (kind !== 'calls') return [];
  const output = place === undefined ? undefined : outputs.get(place);
  if (owner?.startsWith('server:')) {
    const tool = (piece.tool ?? name).replace(/^mcp__.+?__/, '');
    // given nothing, the call goes by the names of the two
    const isNamedByIt = name === `${owner.slice('server:'.length)} · ${tool}`;
    return [{ of: 'server', key: owner, name: tool, why: isNamedByIt ? '' : name, at, isFailed: output?.isError === true, ...(output?.at === undefined ? {} : { ms: output.at - at, tokens: output.tokens }), ...where }];
  }
  return opens.map((skill) => ({ of: /** @type {const} */ ('skill'), key: `skill:${skill}`, name: skill, why: 'read', at, ...(output === undefined ? {} : { tokens: output.tokens }), ...where }));
}

/** @param {import('./context-reading.js').HookRan | (MeasuredPiece & { why: string, isFailed: boolean, ms: number | undefined })} run @param {number | undefined} tokens @returns {Firing} */
function hookFiring({ owner = 'hook::', name, why, at = 0, place, ms, isFailed }, tokens) {
  return { of: 'hook', key: owner, name, why, at, isFailed, ...(ms === undefined ? {} : { ms }), ...(tokens === undefined ? {} : { tokens }), ...(place === undefined ? {} : { place }) };
}

/** A call that is told apart from the context. @param {import('./context-reading.js').HookRan} call @returns {Firing} */
function serverFiring({ owner, name, why, at = 0, place, ms, isFailed }) {
  return { of: 'server', key: owner, name, why, at, isFailed, ...(ms === undefined ? {} : { ms }), ...(place === undefined ? {} : { place }) };
}

/** @param {{ owner?: string | undefined, place?: string | undefined }} one */
function hookAt({ owner = '', place = '' }) {
  return `${owner}|${place}`;
}
