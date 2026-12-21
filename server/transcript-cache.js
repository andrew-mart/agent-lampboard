// @ts-check
// Transcripts already read and slimmed for the page. A session opened again — on returning to it, by a second page,
// after a reconnect — is not read and parsed from the start once more: only the lines appended since are. A long
// session is tens of megabytes of JSON, a second or two of work every time otherwise. A Codex session's file is read as
// Claude Code's records (codex.js), in turn, from where its reading stopped — an Antigravity CLI conversation's as well
// (agy.js); a Codex session that went on in more files is read as them in turn (joined.js).
import { linkOf } from './branch.js';
import { createAgyReading } from './agy.js';
import { createCodexReading } from './codex.js';
import { openJoined } from './joined.js';
import { liteEntry } from './lite.js';
import { slimEntry } from './slim.js';
import { splitLines } from './tail.js';
import { createTaskTracker } from './tasks.js';

const chunkBytes = 4 * 1024 * 1024;
/** How many of the last bytes read are kept to tell the file still holds them where they were. */
const seenBytes = 64;

/**
 * @typedef {{ slim: Record<string, unknown> | undefined, link: import('./branch.js').Link, at: number }} CachedEntry — slim: what
 *   the page gets up front (lite.js), undefined for records it does not show; link: the entry's place in the
 *   conversation, for every record; at: where its line starts in the transcript
 * @typedef {{ scope: 'main' | 'subagent', imageUrl: (lineStart: number, n: number) => string }} Reading
 * @typedef {ReturnType<typeof createTaskTracker>} TaskTracker
 * @typedef {import('../public/model/session-status.js').SessionStatus} SessionStatus
 * @typedef {{ entries: readonly CachedEntry[], generation: number, tasks: TaskTracker, status: SessionStatus | undefined }} Transcript
 * @typedef {{ translate: (raw: unknown) => readonly unknown[], status?: () => SessionStatus | undefined }} Translation — another agent's records read as Claude Code's, in
 *   turn
 * @typedef {{ generation: number, offset: number, carry: Buffer, seen: Buffer, entries: CachedEntry[], calls: Map<string, import('./lite.js').Call>, tasks: TaskTracker, translation: Translation | undefined, layout: string | undefined, queue: Promise<unknown>, pending: Promise<Transcript> | undefined }} FileState — calls: tool calls read whose results have not come yet;
 *   tasks: the work the session started in the background, followed as its entries are read; seen: the last bytes
 *   read, up to offset — a file that no longer holds them there was rewritten; translation: the reading of a
 *   Codex session's file, or an Antigravity CLI conversation's, as Claude Code's — none for Claude Code's; layout: the files the transcript was read from, each to where — none
 *   before the first reading
 * @typedef {(path: string) => Promise<readonly import('./joined.js').Part[]>} PartsOf
 */

/**
 * @param {{ maxFiles: number, agentOf?: (path: string) => import('./sessions.js').Agent, partsOf?: PartsOf }} options —
 *   maxFiles: how many transcripts stay read, the one opened longest ago goes first — but not one a page keeps (keep);
 *   agentOf: whose session a file is —
 *   Claude Code's when not told; partsOf: the files a session's transcript is read from — the file alone when not told
 */
export function createTranscriptCache({ maxFiles, agentOf = () => 'claude', partsOf = async (path) => [{ path, end: undefined }] }) {
  /** Insertion order is the order of use: the first key is the one used longest ago. */
  /** @type {Map<string, FileState>} */
  const files = new Map();
  /** One subscription per page, grouped by the transcript it keeps. @type {Map<string, Set<symbol>>} */
  const keepers = new Map();
  let generations = 0;

  // Only a new file or the last subscriber leaving can change which entries need eviction.
  function trim() {
    if (files.size <= maxFiles) return;
    for (const oldest of files.keys()) {
      if (!keepers.has(oldest)) files.delete(oldest);
      if (files.size <= maxFiles) break;
    }
  }

  /**
   * @param {string} key
   * @param {string} path
   * @returns {FileState}
   */
  const stateOf = (key, path) => {
    const known = files.get(key);
    const state = known ?? { generation: ++generations, offset: 0, carry: Buffer.alloc(0), seen: Buffer.alloc(0), entries: [], calls: new Map(), tasks: createTaskTracker(), translation: translationOf(path), layout: undefined, queue: Promise.resolve(), pending: undefined };
    files.delete(key);
    files.set(key, state);
    if (known === undefined) trim();
    return state;
  };

  /**
   * @param {string} path
   * @returns {Translation | undefined}
   */
  const translationOf = (path) => {
    const agent = agentOf(path);
    if (agent === 'codex') return createCodexReading();
    return agent === 'agy' ? createAgyReading() : undefined;
  };

  return {
    /**
     * Everything the file holds now, from its start. The entries list only grows while the generation stays: a file
     * that shrank was rewritten, and is read again under a new generation.
     * @param {string} path
     * @param {Reading} reading
     * @returns {Promise<Transcript>}
     */
    read(path, reading) {
      const state = stateOf(`${reading.scope}:${path}`, path);
      // Share a check only until it starts. A page arriving after the parts were sampled needs
      // the next check, since the transcript may already have grown or switched rollouts.
      if (state.pending !== undefined) return state.pending;
      const update = state.queue.then(async () => {
        state.pending = undefined;
        return catchUp(await partsOf(path), state, reading, () => ++generations, () => translationOf(path));
      });
      state.pending = update;
      state.queue = update.catch(() => undefined);
      return update;
    },

    /**
     * Keeps the file read while a page follows it: reading others does not push it out, however many. Kept while any
     * page that kept it has not let it go.
     * @param {string} path
     * @param {Reading['scope']} scope
     * @returns {() => void} lets the file go
     */
    keep(path, scope) {
      const key = `${scope}:${path}`;
      /** @type {Set<symbol>} */
      const group = keepers.get(key) ?? new Set();
      const keeper = Symbol();
      group.add(keeper);
      keepers.set(key, group);
      return () => {
        if (!group.delete(keeper) || group.size !== 0) return;
        keepers.delete(key);
        trim();
      };
    },
  };
}

/**
 * @param {readonly import('./joined.js').Part[]} parts — the transcript's files, read as one
 * @param {FileState} state
 * @param {Reading} reading
 * @param {() => number} renew — a generation no file had before
 * @param {() => FileState['translation']} reread — another agent's file's reading from its start, none for Claude Code's
 * @returns {Promise<Transcript>}
 */
async function catchUp(parts, state, reading, renew, reread) {
  const joined = await openJoined(parts);
  try {
    return await readOn(joined, JSON.stringify(parts), state, reading, renew, reread);
  } finally {
    await joined.close();
  }
}

/**
 * @param {import('./joined.js').Joined} joined
 * @param {string} layout — the files it is read from, each to where
 * @param {FileState} state
 * @param {Reading} reading
 * @param {() => number} renew
 * @param {() => FileState['translation']} reread
 * @returns {Promise<Transcript>}
 */
async function readOn(joined, layout, state, reading, renew, reread) {
  const size = joined.size;
  // a file that shrank, or no longer holds what was read of it where it was, was rewritten; a Codex session that went on
  // in another file left the end of the one before
  const rewritten = size < state.offset || !(await endOf(joined, state.offset)).equals(state.seen);
  if (rewritten || (state.layout !== undefined && layout !== state.layout)) {
    state.generation = renew();
    state.offset = 0;
    state.carry = Buffer.alloc(0);
    state.seen = Buffer.alloc(0);
    state.entries = [];
    state.calls = new Map();
    state.tasks = createTaskTracker();
    state.translation = reread();
  }
  state.layout = layout;
  if (size > state.offset) {
    const read = await readEntries(joined, state.offset, size, state.carry, { ...reading, calls: state.calls, tasks: state.tasks, translation: state.translation });
    state.offset = read.offset;
    state.carry = read.carry;
    state.seen = await endOf(joined, read.offset);
    // one by one: spread into one call, the entries of a very long transcript overflow the stack
    for (const entry of read.entries) state.entries.push(entry);
  }
  return { entries: state.entries, generation: state.generation, tasks: state.tasks, status: state.translation?.status?.() };
}

/**
 * The last bytes of the file up to offset: those kept as seen.
 * @param {import('./joined.js').Joined} joined
 * @param {number} offset
 * @returns {Promise<Buffer>}
 */
async function endOf(joined, offset) {
  const length = Math.min(seenBytes, offset);
  const bytes = Buffer.alloc(length);
  const read = length === 0 ? 0 : await joined.read(bytes, offset - length);
  return bytes.subarray(0, read);
}

/**
 * @param {import('./joined.js').Joined} joined
 * @param {number} from
 * @param {number} to
 * @param {Buffer} carry — the start of a line read before, still without its end
 * @param {Reading & { calls: Map<string, import('./lite.js').Call>, tasks: TaskTracker, translation: FileState['translation'] }} reading
 * @returns {Promise<{ offset: number, carry: Buffer, entries: CachedEntry[] }>}
 */
async function readEntries(joined, from, to, carry, { scope, imageUrl, calls, tasks, translation }) {
  let offset = from;
  let rest = carry;
  /** @type {CachedEntry[]} */
  const entries = [];
  while (offset < to) {
    const chunk = Buffer.alloc(Math.min(chunkBytes, to - offset));
    const bytesRead = await joined.read(chunk, offset);
    if (bytesRead === 0) break;
    // the carried start of a line was read before this chunk: line offsets count from it
    const linesStart = offset - rest.length;
    offset += bytesRead;
    const split = splitLines(rest, chunk.subarray(0, bytesRead));
    rest = split.carry;
    for (const line of split.lines) {
      const parsed = parseLine(line.text);
      const at = linesStart + line.start;
      // a line of Codex is none or one of Claude Code's records, all found again from the line — of agy, the model's
      // response and the turn's end after it
      for (const raw of translation === undefined ? [parsed] : translation.translate(parsed)) {
        tasks.note(raw);
        const slim = slimEntry(raw, scope, (n) => imageUrl(at, n));
        entries.push({ slim: slim === undefined ? undefined : liteEntry(slim, { at, calls }), link: linkOf(raw), at });
      }
    }
  }
  return { offset, carry: rest, entries };
}

/**
 * @param {string} line
 * @returns {unknown}
 */
function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return undefined; // a corrupt line — skip it, the rest of the feed matters more
  }
}
