// @ts-check
// What the page is told of a session's context: its shares and where each came from, the largest pieces, what was read again and
// again, and how it grew. A long session has thousands of pieces and requests: so many of them as somebody looks at.

/**
 * @typedef {import('./context-ledger.js').MeasuredPiece} MeasuredPiece
 * @typedef {import('./context-ledger.js').Request} Request
 * @typedef {import('../public/model/harness.js').PieceTold} PieceTold
 * @typedef {import('../public/model/harness.js').ContextSource} ContextSource
 * @typedef {import('../public/model/harness.js').RequestTold} RequestTold
 * @typedef {import('../public/model/harness.js').ContextTold} ContextTold
 */

const sourcesAtMost = 40;
const piecesAtMost = 8;
const largestAtMost = 20;
const repeatedAtMost = 8;
/** Files read again that took less than this together are not worth a word. */
const repeatedFrom = 2000;
/** As many steps as a chart has room for. */
const requestsAtMost = 300;
/** A request that had less than this part of the one before from the cache lost it. One shorter than this is not worth a word. */
const cachedPart = 0.5;
const cacheWorthOf = 20_000;

/**
 * @param {{ pieces: readonly MeasuredPiece[], requests: readonly Request[] }} ledger
 * @returns {ContextTold | undefined} None before the first answer.
 */
export function contextReport({ pieces, requests }) {
  const last = requests.at(-1);
  if (last === undefined) return undefined;
  const shares = [...groupedBy(pieces, ({ kind }) => kind)].map(([kind, of]) => ({ kind, tokens: sumOf(of), sources: sourcesOf(of, sourceName).slice(0, sourcesAtMost) }));
  const ofFiles = pieces.filter(({ kind, tool, path }) => kind === 'output' && tool === 'Read' && path !== undefined);
  return {
    tokens: last.tokens,
    shares: bySize(shares),
    largest: bySize(pieces).slice(0, largestAtMost).map(told),
    repeated: sourcesOf(ofFiles, ({ path = '' }) => path).filter(({ count, tokens }) => count > 1 && tokens >= repeatedFrom).slice(0, repeatedAtMost),
    requests: inSteps(requests.map((request, at) => requestTold(request, requests[at - 1]))),
    cacheLosses: requests.flatMap((request, at) => cacheLost(request, requests[at - 1])),
  };
}

/** What a piece is counted with: what the same tool gave, all that is of one server. @param {MeasuredPiece} piece */
function sourceName({ kind, name, tool, owner }) {
  if (kind === 'output' || kind === 'calls') return toolName(tool ?? name);
  return owner?.startsWith('server:') ? owner.slice('server:'.length) : kind === 'prompts' || kind === 'answers' ? 'All of them' : name;
}

/** A tool as it is read: of an MCP server beside its name. @param {string} tool */
function toolName(tool) {
  return tool.replace(/^mcp__(.+?)__(.+)$/, '$1 · $2');
}

/** @param {readonly MeasuredPiece[]} pieces @param {(piece: MeasuredPiece) => string} nameOf @returns {readonly ContextSource[]} */
function sourcesOf(pieces, nameOf) {
  return bySize([...groupedBy(pieces, nameOf)].map(([name, of]) => ({ name, tokens: sumOf(of), count: of.length, pieces: bySize(of).slice(0, piecesAtMost).map(told) })));
}

/** @param {MeasuredPiece} piece @returns {PieceTold} */
function told({ kind, name, tokens, at, place, source, path }) {
  return { kind, name, tokens, ...(at === undefined ? {} : { at }), ...(place === undefined ? {} : { place }), ...(source === undefined ? {} : { source }), ...(path === undefined ? {} : { path }) };
}

/** @param {Request} request @param {Request | undefined} before @returns {RequestTold} */
function requestTold({ at, tokens, cached, came, isAnew }, before) {
  const [most] = bySize(came);
  return { at, tokens, cached, grown: tokens - (before?.tokens ?? 0), isAnew, most: most && told(most) };
}

/** @param {Request} request @param {Request | undefined} before @returns {ContextTold['cacheLosses']} */
function cacheLost({ at, cached, isAnew }, before) {
  if (before === undefined || isAnew || before.tokens < cacheWorthOf || cached >= before.tokens * cachedPart) return [];
  return [{ at, tokens: before.tokens + (before.output ?? 0) - cached, after: at === undefined || before.at === undefined ? undefined : at - before.at }];
}

/**
 * The requests, a few at a time made one where there are many. It stands as high as the highest of them, but the last is told as it is.
 * @param {readonly RequestTold[]} requests
 * @returns {readonly RequestTold[]}
 */
function inSteps(requests) {
  const size = Math.ceil(requests.length / requestsAtMost);
  if (size <= 1) return requests;
  /** @type {RequestTold[]} */
  const steps = [];
  for (let from = 0; from < requests.length; from += size) {
    const few = requests.slice(from, from + size);
    const last = few.at(-1);
    const [highest] = bySize(few);
    if (last === undefined || highest === undefined) continue;
    const [most] = bySize(few.flatMap((one) => one.most ?? []));
    const shown = from + size >= requests.length ? last : highest;
    steps.push({ at: shown.at, tokens: shown.tokens, cached: shown.cached, grown: few.reduce((sum, one) => sum + one.grown, 0), isAnew: few.some(({ isAnew }) => isAnew), most });
  }
  return steps;
}

/** @template Item @template Key @param {readonly Item[]} items @param {(item: Item) => Key} keyOf @returns {Map<Key, Item[]>} */
function groupedBy(items, keyOf) {
  /** @type {Map<Key, Item[]>} */
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return groups;
}

/** @param {readonly { tokens: number }[]} items */
function sumOf(items) {
  return items.reduce((sum, { tokens }) => sum + tokens, 0);
}

/** The largest first. @template {{ tokens: number }} Item @param {readonly Item[]} items @returns {Item[]} */
function bySize(items) {
  return items.toSorted((one, other) => other.tokens - one.tokens);
}
