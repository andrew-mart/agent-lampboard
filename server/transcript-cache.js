// @ts-check
// Transcripts that were read already, slimmed for the page. A page opens a session again when it returns to it or connects
// anew, and a second page may open it too. The transcript is not read from its start then: only the lines appended since are.
// A long session is tens of megabytes of JSON, which take a second or two to read whole. The records of every agent are
// turned into Claude Code's (formats.js), and the files of a session that went on in others are read as one (joined.js).
import { linkOf } from './branch.js';
import { formats } from './formats.js';
import { openJoined } from './joined.js';
import { liteEntry } from './lite.js';
import { slimEntry } from './slim.js';
import { chunkBytes, parseLine, splitLines } from './tail.js';
import { createTaskTracker } from './tasks.js';

/** This many of the bytes read last tell whether a transcript still holds what was read of it. */
const seenBytes = 64;

/**
 * An entry of a transcript: a record as a page is told it.
 * @typedef {object} CachedEntry
 * @property {Record<string, unknown> | undefined} slim What a page gets of the record at first (lite.js), with the places of
 *   its images instead of links to them. Records a page does not show have none.
 * @property {import('./branch.js').Link} link The record's place in the conversation.
 * @property {number} at The byte the record's line starts at.
 *
 * @typedef {'main' | 'subagent'} Scope Whether a transcript is read as a session's or as a subagent's.
 * @typedef {ReturnType<typeof createTaskTracker>} TaskTracker
 * @typedef {import('../public/model/session-status.js').SessionStatus} SessionStatus
 * @typedef {import('./joined.js').TranscriptFile} TranscriptFile
 *
 * What a transcript holds.
 * @typedef {object} Transcript
 * @property {readonly CachedEntry[]} entries The entries in the file's order. The list only grows while the generation stays.
 * @property {number} generation It changes when the transcript is read anew from its start.
 * @property {TaskTracker} tasks The work the session set going in the background.
 * @property {SessionStatus | undefined} status The model and the context, of an agent that writes them down by themselves.
 */

/**
 * A transcript kept in memory.
 * @typedef {object} FileState
 * @property {number} generation The generation of the entries.
 * @property {number} offset How far the transcript was read.
 * @property {Buffer} carry The start of the last line read, while the line has no end yet.
 * @property {Buffer} seen The last bytes before the offset. A file that no longer holds them there was rewritten.
 * @property {CachedEntry[]} entries What was read of it.
 * @property {Map<string, import('./lite.js').Call>} calls The tool calls whose results were not read yet.
 * @property {TaskTracker} tasks The background tasks that the lines read so far tell of.
 * @property {import('./formats.js').Reading} reading It turns the agent's records into Claude Code's, one after another. A
 *   record may depend on those before it.
 * @property {import('./joined.js').Parts} parts The files the transcript is in, as the last to ask found them.
 * @property {string | undefined} layout The files it was read from. There are none before the first reading.
 * @property {Promise<unknown>} queue It settles once the checks asked for before are done. They go one after another.
 * @property {Promise<Transcript> | undefined} pending The check that has not begun yet. All who ask until it begins share it.
 */

/**
 * @param {{ maxFiles: number }} options So many transcripts stay in memory. The one opened longest ago goes first, but not
 *   one that a page keeps.
 */
export function createTranscriptCache({ maxFiles }) {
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
   * @param {TranscriptFile} file
   * @param {Scope} scope
   * @returns {FileState}
   */
  const stateOf = (file, scope) => {
    const key = keyOf(file, scope);
    const known = files.get(key);
    const state = known ?? { ...unread(file.agent), generation: ++generations, parts: file.parts, layout: undefined, queue: Promise.resolve(), pending: undefined };
    files.delete(key);
    files.set(key, state);
    if (known === undefined) trim();
    return state;
  };

  return {
    /**
     * Gives everything the transcript holds now. A file that was rewritten is read from its start again, under a new
     * generation.
     * @param {TranscriptFile} file
     * @param {Scope} scope
     * @returns {Promise<Transcript>}
     */
    read(file, scope) {
      const state = stateOf(file, scope);
      // Share a check only until it starts, and let it read the files as the last to ask found them. A page arriving once
      // it has started needs the next: the transcript may have grown since, or gone on in another file.
      state.parts = file.parts;
      if (state.pending !== undefined) return state.pending;
      const update = state.queue.then(async () => {
        state.pending = undefined;
        return catchUp(file.agent, state, scope, () => ++generations);
      });
      state.pending = update;
      state.queue = update.catch(() => undefined);
      return update;
    },

    /**
     * Keeps the transcript in memory while a page follows it, however many others are read. It stays until every page that
     * kept it has let it go.
     * @param {TranscriptFile} file
     * @param {Scope} scope
     * @returns {() => void} It lets the transcript go.
     */
    keep(file, scope) {
      const key = keyOf(file, scope);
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
 * Gives the key of a transcript. It is known by its first file, which stays the same when it goes on in others.
 * @param {TranscriptFile} file
 * @param {Scope} scope
 */
function keyOf({ parts: [first] }, scope) {
  return `${scope}:${first.path}`;
}

/**
 * Gives the state of a transcript before its first line is read.
 * @param {TranscriptFile['agent']} agent
 * @returns {Pick<FileState, 'offset' | 'carry' | 'seen' | 'entries' | 'calls' | 'tasks' | 'reading'>}
 */
function unread(agent) {
  return { offset: 0, carry: Buffer.alloc(0), seen: Buffer.alloc(0), entries: [], calls: new Map(), tasks: createTaskTracker(), reading: formats[agent].reading() };
}

/**
 * Reads what was written to a transcript since the last look. If its files do not hold any more what was read of them, it
 * reads them from their start.
 * @param {TranscriptFile['agent']} agent
 * @param {FileState} state
 * @param {Scope} scope
 * @param {() => number} renew It gives a generation that no transcript had before.
 * @returns {Promise<Transcript>}
 */
async function catchUp(agent, state, scope, renew) {
  const layout = JSON.stringify(state.parts);
  const joined = await openJoined(state.parts);
  try {
    // a Codex session that went on in another file left the end of the one before
    const movedOn = state.layout !== undefined && layout !== state.layout;
    const isRewritten = joined.size < state.offset || !(await endOf(joined, state.offset)).equals(state.seen);
    if (movedOn || isRewritten) Object.assign(state, unread(agent), { generation: renew() });
    state.layout = layout;
    return await readOn(joined, state, scope);
  } finally {
    await joined.close();
  }
}

/**
 * Reads the lines after the place that the last reading got to.
 * @param {import('./joined.js').Joined} joined
 * @param {FileState} state
 * @param {Scope} scope
 * @returns {Promise<Transcript>}
 */
async function readOn(joined, state, scope) {
  const { size } = joined;
  if (size > state.offset) {
    const read = await readEntries(joined, state.offset, size, state.carry, { scope, calls: state.calls, tasks: state.tasks, reading: state.reading });
    state.offset = read.offset;
    state.carry = read.carry;
    state.seen = await endOf(joined, read.offset);
    // one by one: spread into one call, the entries of a very long transcript overflow the stack
    for (const entry of read.entries) state.entries.push(entry);
  }
  return { entries: state.entries, generation: state.generation, tasks: state.tasks, status: state.reading.status?.() };
}

/**
 * Reads the last bytes before an offset: those that are kept as seen.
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
 * Reads the entries between two bytes.
 * @param {import('./joined.js').Joined} joined
 * @param {number} from
 * @param {number} to
 * @param {Buffer} carry The start of a line that was read before and has no end yet.
 * @param {{ scope: Scope } & Pick<FileState, 'calls' | 'tasks' | 'reading'>} as
 * @returns {Promise<{ offset: number, carry: Buffer, entries: CachedEntry[] }>}
 */
async function readEntries(joined, from, to, carry, { scope, calls, tasks, reading }) {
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
      // one line may give several records: agy writes the model's response and the turn's end in one
      for (const raw of reading.translate(parsed)) {
        tasks.note(raw);
        const slim = slimEntry(raw, scope, at);
        entries.push({ slim: slim === undefined ? undefined : liteEntry(slim, { at, calls }), link: linkOf(raw), at });
      }
    }
  }
  return { offset, carry: rest, entries };
}
