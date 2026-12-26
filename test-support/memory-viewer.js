// A viewer that answers a page under test in memory, in the shapes of the server's replies (server/app.js). A test says
// what it knows — sessions and what was said in them, herdr's tabs, desks — and what changes after: the page is told of it
// over its stream, as the server tells it, and asks for what changed.
import { changeBookmarks, parseBookmarkChange } from '../public/model/bookmarks.js';
import { checkedEntries, tailCheck } from '../public/model/feed-check.js';
import { changeLaterPrompts, parseLaterChange } from '../public/model/later.js';
import { isRecord } from '../public/model/narrow.js';
import { opensAt } from './clock.js';
import { createMemoryDesks } from './memory-desks.js';
import { createMemoryDisk } from './memory-disk.js';
import { createMemoryHerdr } from './memory-herdr.js';
import { createMemoryLine, refusal } from './memory-line.js';

/**
 * @typedef {import('../server/sessions.js').SessionInfo} SessionInfo
 * @typedef {import('./memory-line.js').Asked} Asked
 * @typedef {Readonly<Record<string, unknown>>} Entry — of a transcript, as Claude Code writes it
 * @typedef {SessionInfo & { said: readonly Entry[] }} Session — a session as the list tells it, with its transcript
 * @typedef {{
 *   sessions?: readonly Session[],
 *   herdr?: import('./memory-herdr.js').Workspaces,
 *   groups?: Readonly<Record<string, readonly string[]>>,
 *   desks?: readonly import('./memory-desks.js').DeskKnown[],
 *   files?: Readonly<Record<string, string>>,
 *   subagents?: Readonly<Record<string, readonly Entry[]>>,
 * }} Knows — what the viewer knows as the page opens; herdr: its workspaces and tabs — none: herdr is not there; groups: the
 *   workspaces of each group, by its name; files: the text of each on the viewer's computer, by its path; subagents: the
 *   transcript of each, by its id
 */

/** What a page asks its viewer for as it opens, whatever it opens with. */
export const askedAtOnce = ['sessions', 'workspaces', 'history', 'herdr', 'seen', 'kept'].map((what) => `GET /api/${what}`);

let idsMade = 0;

/** An id of its own, of the shape sessions and messages have them. */
function newId() {
  idsMade += 1;
  return `${String(idsMade).padStart(8, '0')}-0000-4000-8000-000000000000`;
}

/**
 * A session, as the viewer finds it on its computer.
 * @param {{ title: string, cwd: string, minutesAgo: number, said?: readonly Entry[], agent?: SessionInfo['agent'], kind?: SessionInfo['kind'] }} what
 *   — minutesAgo: when it was worked on last; said: its transcript; agent: Claude Code unless told; kind: worked on by a
 *   person unless told
 * @returns {Session & { title: string, cwd: string }}
 */
export function session({ title, cwd, minutesAgo, said = [], agent = 'claude', kind = 'interactive' }) {
  const at = opensAt - minutesAgo * 60_000;
  const project = cwd.replace(/\W/g, '-');
  return { id: newId(), project, agent, title, cwd, startedIn: cwd, branch: undefined, kind, modifiedAt: at, size: 1000, activeAt: at, said };
}

/** A prompt as Claude Code writes it down. @param {string} text @returns {Entry} */
export function prompt(text) {
  return { type: 'user', promptSource: 'typed', message: { role: 'user', content: text } };
}

/** An answer as Claude Code writes it down. @param {string} text @returns {Entry} */
export function answer(text) {
  return { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } };
}

/** A prompt that waits in Claude Code's queue, as it writes that down. @param {string} text @returns {Entry} */
export function queued(text) {
  return { type: 'queue-operation', operation: 'enqueue', content: text };
}

/** The end of a turn as Claude Code writes it down. @returns {Entry} */
export function turnEnd() {
  return { type: 'system', subtype: 'turn_duration', durationMs: 1000 };
}

/**
 * @param {Knows} knows
 * @param {{ now: () => number, settled: () => Promise<void>, order: string }} page — now: its clock; settled: once the page
 *   has done with what it was told; order: a name for the order its answers come in
 */
export function createMemoryViewer({ sessions = [], herdr: workspaces, groups = {}, desks = [], files = {}, subagents = {} }, { now, settled, order }) {
  const disk = createMemoryDisk(files);
  /** The sessions as the list tells them, and what was said in each — in each subagent too — by their ids. */
  /** @type {Map<string, SessionInfo>} */
  const listed = new Map();
  /** @type {Map<string, readonly Entry[]>} */
  const transcripts = new Map();
  /** A session found on the computer, with what was said in it so far. @param {Session} session */
  const find = ({ said, ...info }) => {
    if (info.cwd !== undefined) disk.makeFolder(info.cwd);
    listed.set(info.id, info);
    transcripts.set(info.id, said.map((entry) => writtenDown(entry, info.activeAt)));
    return info;
  };
  sessions.forEach(find);
  for (const [id, said] of Object.entries(subagents)) transcripts.set(id, said.map((entry) => writtenDown(entry, opensAt)));
  const herdr = createMemoryHerdr(workspaces, { groups, now });
  /** The answers seen and the agents kept lit, on any device: herdr's count as each was marked, by its pane. */
  /** @type {Record<'seen' | 'kept', Map<string, number>>} */
  const marks = { seen: new Map(), kept: new Map() };
  /** @param {'seen' | 'kept'} which @param {{ pane?: unknown, count?: unknown }} asked — no count: the mark taken off */
  const mark = (which, { pane, count }) => {
    if (typeof count === 'number') marks[which].set(String(pane), count);
    else marks[which].delete(String(pane));
    return { ok: true };
  };

  /** Where a session runs, none for one not known. @param {string} id */
  const placeOf = (id) => {
    const folder = listed.get(id)?.cwd;
    return folder === undefined ? undefined : { folder, workspace: herdr.workspaces().sessions[id] };
  };

  /** What the page is told of as it changes, by the server's names. */
  const topics = {
    sessions: () => [...listed.values()],
    herdr: herdr.layout,
    workspaces: herdr.workspaces,
    history: herdr.history,
    seen: () => Object.fromEntries(marks.seen),
    kept: () => Object.fromEntries(marks.kept),
  };
  /** The version of the list, and the one each session changed at last, by its id: the page asks for what changed since its own. */
  let version = 0;
  /** @type {Map<string, number>} */
  const changedAt = new Map();
  /** What each session and topic was at the look before. @type {Map<string, string>} */
  const lookedLike = new Map();
  /** @param {string} name @param {unknown} value */
  const hasChanged = (name, value) => {
    const look = JSON.stringify(value);
    if (lookedLike.get(name) === look) return false;
    lookedLike.set(name, look);
    return true;
  };
  /** Looks for what changed since the look before, and tells the page (server/changes.js). */
  const look = () => {
    herdr.look();
    version += 1;
    for (const [id, info] of listed) if (hasChanged(`session ${id}`, info)) changedAt.set(id, version);
    const changed = Object.entries(topics).flatMap(([topic, read]) => (hasChanged(topic, read()) ? [topic] : []));
    if (changed.length > 0) line.tellAll('/api/feeds', 'changed', { topics: changed });
  };

  /**
   * @typedef {{ name: string, stream: import('./memory-line.js').Stream, session: string, tail: number, isReady: boolean }} Feed —
   *   name: the page's for it; session: or a subagent of one; tail: with how many of the latest entries it starts;
   *   isReady: whether the page was told that it has all there is
   */
  /** The feeds the page follows, by their names. @type {Map<string, Feed>} */
  const feeds = new Map();
  /** @param {Feed} feed @param {string} event @param {unknown} [data] */
  const tell = ({ name, stream }, event, data = null) => stream.tell(event, { feed: name, data });
  /** The entries of a feed's session from one on, and where the reading stands after them. @param {Feed} feed @param {number} start */
  const tellEntries = (feed, start) => {
    const entries = transcripts.get(feed.session) ?? [];
    if (start < entries.length) tell(feed, 'entries', entries.slice(start));
    tell(feed, 'cursor', { token: String(entries.length), shown: entries.length, check: tailCheck(entries.slice(-checkedEntries)) });
  };
  /** The latest entries of a feed's session, those before them counted. @param {Feed} feed */
  const tellLatest = (feed) => {
    const earlier = Math.max(0, (transcripts.get(feed.session)?.length ?? 0) - feed.tail);
    if (earlier > 0) tell(feed, 'earlier', { count: earlier });
    tellEntries(feed, earlier);
  };
  /**
   * A feed asked for: the session's latest entries — or, a token told, what came since. One with nothing written yet is
   * ready for it while its agent runs, and missing otherwise (server/stream.js).
   * @param {Asked['body']} asked
   */
  const follow = ({ page, feed: name, session, agent, tail, from }) => {
    const stream = line.streamOf(page);
    if (stream === undefined) return undefined;
    /** @type {Feed} */
    const feed = { name: String(name), stream, session: String(agent ?? session), tail: Number(tail ?? Number.POSITIVE_INFINITY), isReady: true };
    feeds.set(feed.name, feed);
    if (!transcripts.has(feed.session)) feed.isReady = herdr.liveState(feed.session).state === 'live';
    else if (from === undefined) tellLatest(feed);
    else tellEntries(feed, Number(from));
    tell(feed, feed.isReady ? 'ready' : 'missing');
    return { ok: true };
  };

  /**
   * A session rewound to before a prompt, its message given back: what came from there on is told of no more, and the
   * feeds that showed it start over (server/app.js: rewind). The files alone rewound, the conversation stays.
   * @param {Asked['body']} asked
   */
  const rewind = ({ session, prompt: from, action }) => {
    const id = String(session);
    const entries = transcripts.get(id) ?? [];
    const at = entries.findIndex(({ uuid }) => uuid === from);
    const live = herdr.liveState(id);
    if (at === -1) return refusal('not-listed', 404);
    if (live.state !== 'live') return { ok: false, error: live.state };
    if (action !== 'conversation' && action !== 'both') return { ok: true };
    transcripts.set(id, entries.slice(0, at));
    for (const feed of feeds.values()) {
      if (feed.session !== id) continue;
      tell(feed, 'reset');
      tellLatest(feed);
    }
    return { ok: true, prompt: textOf(entries[at]) };
  };

  /** What the viewer answers, by the request. @type {Record<string, (asked: Asked) => unknown>} */
  const replies = {
    'GET /api/sessions': ({ query: { since } }) => {
      const all = [...listed.values()].sort((one, other) => other.activeAt - one.activeAt);
      return { version, total: all.length, sessions: since === '' ? all : all.filter(({ id }) => (changedAt.get(id) ?? 0) > Number(since)) };
    },
    'GET /api/herdr': topics.herdr,
    'GET /api/workspaces': topics.workspaces,
    'GET /api/history': topics.history,
    'GET /api/seen': topics.seen,
    'GET /api/kept': topics.kept,
    'POST /api/seen': ({ body }) => mark('seen', body),
    'POST /api/kept': ({ body }) => mark('kept', body),
    'GET /api/live': ({ query }) => herdr.liveState(String(query.session)),
    'POST /api/send': ({ body }) => {
      const live = herdr.liveState(String(body.session));
      return live.state === 'live' ? { ok: true, pane: live.pane } : { ok: false, error: live.state };
    },
    ...listOfEachSession('/api/bookmarks', parseBookmarkChange, changeBookmarks),
    ...listOfEachSession('/api/later', parseLaterChange, changeLaterPrompts),
    'GET /api/file': ({ query: { path = '' } }) => {
      const content = disk.textOf(path);
      return content === undefined ? refusal('not-found', 404) : { ok: true, path, content, version: '1', size: content.length, modifiedAt: opensAt };
    },
    'GET /api/dir': ({ query: { path = '' } }) => (disk.kindAt(path) === 'folder' ? { ok: true, path, entries: disk.entriesOf(path), more: false } : refusal('not-found', 404)),
    'POST /api/feeds/watch': ({ body }) => follow(body),
    'POST /api/feeds/unwatch': ({ body }) => ({ ok: feeds.delete(String(body.feed)) }),
    // whether the page's stream still delivers: told back over it
    'POST /api/feeds/probe': ({ body }) => {
      line.streamOf(body.page)?.tell('ping', body.check);
      return { ok: true };
    },
    'POST /api/rewind': ({ body }) => rewind(body),
    ...createMemoryDesks(desks, { placeOf, disk }),
    ...herdr.commands,
  };

  const line = createMemoryLine({
    reply: (asked) => replies[asked.request]?.(asked),
    onConnected: (stream) => {
      if (stream.url.pathname === '/api/pane/stream') stream.tell('screen', { text: herdr.screenOf(stream.url.searchParams.get('pane')) });
    },
    settled,
    order,
  });
  look();

  const changed = async () => {
    look();
    await settled();
  };
  return {
    /** For the page. */
    line,
    look,
    /** What a test sees of the viewer, and does with it: each change is told to the page, and done with by it. */
    byTest: {
      ...line.byTest,
      /**
       * More is written down in a session's transcript: one with none yet has it with its first message.
       * @param {Session} session @param {readonly Entry[]} entries
       */
      async writes(session, ...entries) {
        const { id } = session;
        const info = listed.get(id) ?? find(session);
        const before = transcripts.get(id) ?? [];
        transcripts.set(id, [...before, ...entries.map((entry) => writtenDown(entry, now()))]);
        listed.set(id, { ...info, modifiedAt: now(), activeAt: now(), size: info.size + entries.length });
        for (const feed of feeds.values()) {
          if (feed.session !== id) continue;
          tellEntries(feed, before.length);
          if (!feed.isReady) tell(feed, 'ready');
          feed.isReady = true;
        }
        await changed();
      },
      /** A session is deleted from the computer. @param {Session} session */
      async forgets({ id }) {
        listed.delete(id);
        transcripts.delete(id);
        await changed();
      },
      /**
       * What goes on in a herdr tab changes: its agent's state, the session it runs.
       * @param {string} name @param {import('./memory-herdr.js').TabKnown} now
       */
      async tab(name, now) {
        herdr.change(name, now);
        await changed();
      },
      /** On another device the answer in a tab is seen. @param {string} tab */
      async isSeenElsewhere(tab) {
        mark('seen', herdr.paneOf(tab));
        await changed();
      },
      /** On another device the agent of a tab, kept lit, is let go out. @param {string} tab */
      async isLetGoElsewhere(tab) {
        mark('kept', { pane: herdr.paneOf(tab).pane });
        await changed();
      },
    },
  };
}

/**
 * A list kept of each session, told and changed at one address, as the server keeps them (server/session-lists.js).
 * @template Item, Change
 * @param {string} address
 * @param {(change: unknown) => Change | undefined} parse
 * @param {(list: readonly Item[], change: Change) => readonly Item[]} apply
 * @returns {Record<string, (asked: Asked) => unknown>}
 */
function listOfEachSession(address, parse, apply) {
  /** @type {Map<unknown, readonly Item[]>} */
  const lists = new Map();
  /** @param {unknown} session */
  const listOf = (session) => lists.get(session) ?? [];
  return {
    [`GET ${address}`]: ({ query }) => listOf(query.session),
    [`POST ${address}`]: ({ body: { session, change } }) => {
      const parsed = parse(change);
      if (parsed !== undefined) lists.set(session, apply(listOf(session), parsed));
      return listOf(session);
    },
  };
}

/** What a prompt says. @param {Entry | undefined} entry */
function textOf(entry) {
  const message = entry?.message;
  return isRecord(message) && typeof message.content === 'string' ? message.content : undefined;
}

/** An entry with what Claude Code writes on each. @param {Entry} entry @param {number} at @returns {Entry} */
function writtenDown(entry, at) {
  return { uuid: newId(), timestamp: new Date(at).toISOString(), ...entry };
}
