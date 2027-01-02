// @ts-check
// What the context of a session consists of, by its transcript. A transcript is looked through when somebody asks, and from then on
// where the last look got to: it is long, and only a page that shows the context needs it.
import { linkOf, rewoundEntries } from './branch.js';
import { createClaudeContext } from './claude-context.js';
import { createCodexContext } from './codex-context.js';
import { keepLedger } from './context-ledger.js';
import { weightOf } from './context-weights.js';
import { openJoined } from './joined.js';
import { eachLine, parseLine, placeAt, readLineAt, stillHolds } from './tail.js';

/**
 * @typedef {import('./joined.js').TranscriptFile} TranscriptFile
 * @typedef {import('./context-pieces.js').TextEvent} TextEvent
 * @typedef {import('./context-ledger.js').ContextEvent} ContextEvent
 *
 * A record of a transcript that has to do with the context, or with where the conversation went.
 * @typedef {{ link: import('./branch.js').Link, events: readonly ReadEvent[] }} ReadRecord
 * @typedef {ContextEvent | { type: 'ran', hook: HookRan } | { type: 'called', call: HookRan } | import('./context-pieces.js').TouchedEvent | import('./context-pieces.js').ServersEvent} ReadEvent
 * @typedef {Omit<import('./context-pieces.js').Ran, 'call'> & { at: number | undefined, place: string | undefined }} HookRan — a hook that ran,
 *   when, and where in the feed
 *
 * A transcript, as far as it was looked through.
 * @typedef {object} Followed
 * @property {import('./tail.js').Place | undefined} place None before the first look.
 * @property {string} layout The files that it was read from.
 * @property {{ read: (raw: unknown, line?: number) => readonly TextEvent[], waiting: () => readonly import('./context-pieces.js').TextPiece[] }} reading
 *   waiting: what was read, and is told with a later record
 * @property {ReadRecord[]} records
 * @property {Promise<unknown>} queue It settles once the looks before are over: they go one after another.
 *
 * @typedef {{ line: number, part: number }} TextSource — where a piece's text is: the byte its record starts at, and which of the
 *   record's pieces it is
 */

/** So many transcripts are followed: those whose context was asked for last. */
const followedAtMost = 6;

/**
 * @param {object} deps
 * @param {(session: string) => Promise<TranscriptFile | undefined>} deps.find It finds a session's transcript.
 * @param {(session: string) => Promise<string | undefined>} deps.rewoundFrom The first entry that a rewind took away, while the
 *   transcript does not tell of it itself.
 * @param {string} deps.codexHome Codex's folder, where the user's own rules for it are.
 */
export function createContextReading({ find, rewoundFrom, codexHome }) {
  /** In the order of use, the one asked about longest ago first. @type {Map<string, Followed>} */
  const followed = new Map();
  /** @param {TranscriptFile['agent']} agent */
  const readingOf = (agent) => (agent === 'codex' ? createCodexContext({ home: codexHome }) : createClaudeContext());

  /** @param {TranscriptFile} file */
  const stateOf = ({ agent, parts }) => {
    const key = parts[0].path;
    const state = followed.get(key) ?? { place: undefined, layout: '', reading: readingOf(agent), records: [], queue: Promise.resolve() };
    followed.delete(key);
    followed.set(key, state);
    for (const [oldest] of followed) {
      if (followed.size <= followedAtMost) break;
      followed.delete(oldest);
    }
    return state;
  };

  /** @param {TranscriptFile} file @param {Followed} state */
  const lookOn = async ({ agent, parts }, state) => {
    const joined = await openJoined(parts);
    try {
      const layout = JSON.stringify(parts);
      if (state.place === undefined || layout !== state.layout || !(await stillHolds(joined, state.place))) Object.assign(state, { place: placeAt(0), layout, reading: readingOf(agent), records: [] });
      state.place = await eachLine(joined, { from: state.place ?? placeAt(0), to: joined.size }, (text, line) => {
        const raw = parseLine(text);
        const link = linkOf(raw);
        const events = state.reading.read(raw, line).map((event) => weighed(event, { line, link, agent }));
        if (events.length > 0 || link.uuid !== undefined) state.records.push({ link, events });
      });
    } finally {
      await joined.close();
    }
  };

  return {
    /**
     * @param {string} session
     * @returns {Promise<(ReturnType<typeof keepLedger> & { agent: TranscriptFile['agent'], events: readonly ReadEvent[] }) | undefined>}
     *   events: all that the transcript tells of the harness, in its order. None for a session with no transcript yet.
     */
    async of(session) {
      const file = await find(session);
      if (file === undefined) return undefined;
      const state = stateOf(file);
      const look = state.queue.then(() => lookOn(file, state));
      // a transcript that is being moved this very moment is looked at the next time
      state.queue = look.catch(() => undefined);
      await state.queue;
      const rewound = rewoundEntries(state.records.map(({ link }) => link), await rewoundFrom(session));
      const counted = state.records.filter(({ link }) => link.uuid === undefined || !rewound.has(link.uuid));
      const events = counted.flatMap((record) => record.events);
      return { ...keepLedger(events.filter(isOfContext)), events, agent: file.agent };
    },

    /**
     * The text of a piece, as the model got it.
     * @param {string} session
     * @param {TextSource} source
     * @returns {Promise<string | undefined>} None if no such piece is there.
     */
    async textAt(session, { line, part }) {
      const file = await find(session);
      const text = file === undefined ? undefined : await readLineAt(file.parts, line);
      if (file === undefined || text === undefined) return undefined;
      return piecesIn(readingOf(file.agent), parseLine(text))[part]?.text;
    },
  };
}

/** @param {ReadEvent} event @returns {event is ContextEvent} */
function isOfContext(event) {
  return event.type === 'start' || event.type === 'added' || event.type === 'answer' || event.type === 'compacted';
}

/** The pieces that a record has, by itself: those too that are told with a later one. @param {Followed['reading']} reading @param {unknown} raw */
function piecesIn(reading, raw) {
  const own = reading.read(raw).flatMap((event) => ('pieces' in event ? event.pieces : []));
  return own.length === 0 ? reading.waiting() : own;
}

/**
 * What a record told, with the weight of each text in its place: the texts are let go of.
 * @param {TextEvent} event
 * @param {{ line: number, link: import('./branch.js').Link, agent: TranscriptFile['agent'] }} record
 * @returns {ReadRecord['events'][number]}
 */
function weighed(event, { line, link, agent }) {
  /** @param {string | undefined} call */
  const placeOf = (call) => (call !== undefined ? `call:${call}` : link.uuid === undefined ? undefined : `entry:${link.uuid}`);
  /** @param {import('./context-pieces.js').Ran} ran @returns {HookRan} */
  const stamped = ({ call, ...ran }) => ({ ...ran, at: link.time, place: placeOf(call) });
  if (event.type === 'ran') return { type: 'ran', hook: stamped(event.hook) };
  if (event.type === 'called') return { type: 'called', call: stamped(event.call) };
  if (!('pieces' in event)) return event;
  const pieces = event.pieces.map((piece, part) => {
    const { text, images, isJson, call, ...told } = piece;
    return { source: { line, part }, ...told, weight: weightOf(piece, agent), at: link.time, entry: link.uuid, place: placeOf(call) };
  });
  return event.type === 'answer' ? { ...event, pieces, at: link.time } : { ...event, pieces };
}
