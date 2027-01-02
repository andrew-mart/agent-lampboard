// A viewer that answers a page under test in memory, as the server does (server/app.js): test/memory-viewer.test.js puts
// the same questions to both. A test says what it knows — sessions and what was said in them, herdr's tabs, desks, files —
// and what changes after: the page is told of it over its stream, as the server tells it, and asks for what changed.
import { changeBookmarks, parseBookmarkChange, promptAnchor } from '../public/model/bookmarks.js';
import { parseDialogAnswer } from '../public/model/dialog.js';
import { interpretEntry } from '../public/model/entry.js';
import { checkedEntries, tailCheck } from '../public/model/feed-check.js';
import { changeLaterPrompts, parseLaterChange } from '../public/model/later.js';
import { isRecord } from '../public/model/narrow.js';
import { endingOf } from '../public/model/open-tabs.js';
import { phraseOf, topPhrases, withPhraseSent } from '../public/model/phrases.js';
import { startChangeOf } from '../public/model/start-choices.js';
import { opensAt } from './clock.js';
import { createMemoryComputer } from './memory-computer.js';
import { createMemoryDesks } from './memory-desks.js';
import { createMemoryDisk } from './memory-disk.js';
import { createMemoryHerdr } from './memory-herdr.js';
import { createMemoryLine, notFound, ofSession, refusal } from './memory-line.js';

/**
 * @typedef {import('../server/sessions.js').SessionInfo} SessionInfo
 * @typedef {import('./memory-line.js').Asked} Asked
 * @typedef {import('./memory-line.js').Reply} Reply
 * @typedef {Readonly<Record<string, unknown>>} Entry — of a transcript, as Claude Code writes it
 * @typedef {SessionInfo & { said: readonly Entry[] }} Session — a session as the list tells it, with its transcript
 * @typedef {{
 *   sessions?: readonly Session[],
 *   herdr?: import('./memory-herdr.js').Workspaces,
 *   groups?: Readonly<Record<string, readonly string[]>>,
 *   desks?: readonly import('./memory-desks.js').DeskKnown[],
 *   files?: Readonly<Record<string, string>>,
 *   subagents?: Readonly<Record<string, readonly Entry[]>>,
 *   names?: Readonly<Record<string, string>>,
 * }} Knows — what the viewer knows as the page opens; herdr: its workspaces and tabs — none: herdr is not there; groups: the
 *   workspaces of each group, by its name; files: the text of each on the viewer's computer, by its path; subagents: the
 *   transcript of each, by its id; names: the short names it made up for the sessions, by their ids; none, it makes up none
 */

/** What a page asks its viewer for as it opens, whatever it opens with. */
export const askedAtOnce = ['sessions', 'workspaces', 'history', 'herdr', 'seen', 'kept', 'last-opened', 'session-names'].map((what) => `GET /api/${what}`);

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
 * What the server answers where there is nothing to tell: no task goes on, no account's use was read, every file has the
 * same icon, and there is one of Lucide's to pick. A test about one of them gives the answer itself (byTest.answers).
 * @type {Readonly<Record<string, Reply>>}
 */
const nothingToTell = {
  'GET /api/tasks': ofSession(() => []),
  'GET /api/tasks/output': ofSession(() => notFound),
  'GET /api/subagents': ofSession(() => []),
  'GET /api/commands': ofSession(() => []),
  'GET /api/agy-compact': ofSession(() => ({ compactAt: null })),
  'GET /api/tabs/memory': () => ({}),
  'GET /api/usage': () => ({}),
  'GET /api/usage/codex': () => ({}),
  'GET /api/usage/agy': () => ({}),
  'GET /api/codex/models': () => ({ models: [] }),
  'GET /api/agy/models': () => ({ models: [] }),
  'POST /api/diagnostics': () => ({ ok: true }),
  'GET /vendor/file-icons/theme.json': () => ({ file: 'file', folder: 'folder', folderExpanded: 'folder-open' }),
  'GET /vendor/lucide/tags.json': () => ({ wallet: ['money', 'finance'] }),
  'GET /vendor/lucide/sprite.svg': () => 'no drawing',
  'GET /vendor/lucide/icons/wallet.svg': () => 'no drawing',
};

/** The ways to rewind a session to before a prompt, and whether its conversation goes back by each. */
const waysToRewind = new Map([['both', true], ['conversation', true], ['code', false], ['summarize-from', false], ['summarize-up-to', false]]);

/**
 * @param {Knows} knows
 * @param {{ now: () => number, settled: () => Promise<void>, order: string }} page — now: its clock; settled: once the page
 *   has done with what it was told; order: a name for the order its answers come in
 */
export function createMemoryViewer({ sessions = [], herdr: workspaces, groups = {}, desks = [], files = {}, subagents = {}, names }, { now, settled, order }) {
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
  const herdr = createMemoryHerdr(workspaces, { groups, disk, now });
  /** The answers seen and the agents kept lit, on any device: herdr's count as each was marked, by its pane. */
  /** @type {Record<'seen' | 'kept', Map<string, number>>} */
  const marks = { seen: new Map(), kept: new Map() };
  /** What the new sessions of each agent start with. @type {Map<string, import('../public/model/start-choices.js').StartChoice>} */
  const startChoices = new Map();
  /** @param {'seen' | 'kept'} which @param {Asked['body']} told — count: null, an agent kept lit is let go out */
  const mark = (which, { pane, count }) => {
    if (typeof pane !== 'string') return undefined;
    if (typeof count === 'number') marks[which].set(pane, count);
    else if (which === 'kept' && count === null) marks.kept.delete(pane);
    else return undefined;
    return { ok: true };
  };

  /** The short names of the sessions, by their ids. */
  const shortNames = new Map(Object.entries(names ?? {}));
  /** Another name for a session, and for its tab. */
  const nameAnew = ofSession((session) => {
    if (names === undefined) return { ok: false, error: 'failed', why: 'This viewer makes up no names' };
    const name = `${shortNames.get(session) ?? 'it'} anew`;
    shortNames.set(session, name);
    herdr.nameTabOf(session, name);
    return { ok: true, name };
  });

  /** Where a session runs, none for one not known. @param {string} id */
  const placeOf = (id) => {
    const folder = listed.get(id)?.cwd;
    return folder === undefined ? undefined : { folder, workspace: inWorkspaces().sessions[id] };
  };
  const keptDesks = createMemoryDesks(desks, { placeOf, disk });
  const inWorkspaces = () => herdr.workspaces([...listed.values()]);

  /** What the page is told of as it changes, by the server's names. */
  const topics = {
    sessions: () => [...listed.values()],
    herdr: herdr.layout,
    workspaces: inWorkspaces,
    history: herdr.history,
    seen: () => Object.fromEntries(marks.seen),
    kept: () => Object.fromEntries(marks.kept),
    'last-opened': herdr.lastOpened,
    'session-names': () => ({ isOffered: names !== undefined, names: Object.fromEntries(shortNames) }),
  };
  /** Counts the times it was started: a version of the list says nothing to a viewer started since. */
  let runs = 1;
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
  const follow = ({ page, feed: name, session, agent, tail, from, again }) => {
    const stream = line.streamOf(page);
    if (stream === undefined) return refusal('no-stream', 404);
    // asked for before, and not answered: it goes on
    if (again === true && feeds.get(String(name))?.stream === stream) return { ok: true };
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
   * What is done in the terminal of a session, while its agent runs there.
   * @param {(pane: string, session: string, told: Asked['body']) => unknown} reply — and the reply to it
   */
  const inTerminal = (reply) =>
    ofSession((session, { body }) => {
      const live = herdr.liveState(session);
      return live.state === 'live' ? reply(live.pane, session, body) : { ok: false, error: live.state };
    });
  const notAsking = inTerminal(() => ({ ok: false, error: 'no-dialog' }));
  /** What was typed into the terminal of each session and its agent has not taken yet. @type {Map<string, readonly string[]>} */
  const typed = new Map();
  /** What came of the prompts typed and of those given back, by their sessions and the ids they were told under (server/told-once.js). @type {Map<string, object>} */
  const outcomes = new Map();
  /** @param {string} session @param {unknown} id */
  const keyOf = (session, id) => `${session} ${id}`;
  const isBack = { ok: true, isBack: true };
  /** The phrases sent, counted. @type {readonly import('../public/model/phrases.js').Phrase[]} */
  let phrases = [];
  const type = inTerminal((pane, session, { text, id, now: isQueueToGo, phrase }) => {
    const done = { ok: true, pane };
    if (typeof text !== 'string' || text === '') return isQueueToGo === true ? done : { ok: false, error: 'empty' };
    if (id !== undefined) outcomes.set(keyOf(session, id), done);
    typed.set(session, [...(typed.get(session) ?? []), text]);
    const sent = phrase === false ? undefined : phraseOf(text);
    if (sent !== undefined) phrases = withPhraseSent(phrases, sent, now());
    return done;
  });
  /** One sent again under its id, the answer to it lost on the way, is typed once. */
  const send = ofSession((session, asked) => {
    const { id, refusalStands, waits } = asked.body;
    const answer = outcomes.get(keyOf(session, id)) ?? type(asked);
    const isSpent = isRecord(answer) && answer.ok === false && !(waits === true && answer.error === 'asking');
    if (refusalStands === true && isSpent) outcomes.set(keyOf(session, id), isBack);
    return answer;
  });
  const giveBack = ofSession((session, { body: { id } }) => {
    if (typeof id !== 'string') return undefined;
    const outcome = outcomes.get(keyOf(session, id)) ?? isBack;
    outcomes.set(keyOf(session, id), outcome);
    return outcome;
  });
  /**
   * A session rewound to before a prompt, its message given back: what came from there on is told of no more, and the
   * feeds that showed it start over (server/api/prompts.js: rewind). The files alone rewound, the conversation stays.
   */
  const rewind = inTerminal((_, session, { prompt: from, action }) => {
    const isOfConversation = waysToRewind.get(String(action));
    if (isOfConversation === undefined) return undefined;
    const entries = transcripts.get(session) ?? [];
    const at = entries.findIndex(({ uuid }) => uuid === from);
    if (at === -1) return refusal('not-listed', 404);
    if (!isOfConversation) return { ok: true };
    transcripts.set(session, entries.slice(0, at));
    for (const feed of feeds.values()) {
      if (feed.session !== session) continue;
      tell(feed, 'reset');
      tellLatest(feed);
    }
    return { ok: true, prompt: textOf(entries[at]) };
  });

  /** The prompts among the first so many entries of a session, which a page opened it without. */
  const earlierPrompts = ofSession((session, { query: { first = '0' } }) => {
    const events = (transcripts.get(session) ?? []).slice(0, Number(first)).flatMap(interpretEntry);
    return { prompts: events.flatMap((event) => (event.kind === 'prompt' ? [promptAnchor(event)] : [])) };
  });

  /** How the last answer ends of each session open in herdr, one its user wrote in since left out. */
  const endings = () => {
    /** @type {Record<string, import('../public/model/open-tabs.js').Ending>} */
    const found = {};
    for (const [id, entries] of transcripts) {
      const last = entries.flatMap(interpretEntry).findLast(({ kind }) => kind === 'text' || kind === 'prompt');
      if (last?.kind === 'text' && herdr.liveState(id).state === 'live') found[id] = endingOf(last.text);
    }
    return found;
  };

  /** All that the viewer answers, by the request. @type {Record<string, Reply>} */
  const replies = {
    ...nothingToTell,
    ...createMemoryComputer(disk),
    'GET /api/sessions': ({ query: { since, run: ofRun } }) => {
      const all = [...listed.values()].sort((one, other) => other.activeAt - one.activeAt);
      const [run, isWhole] = [String(runs), since === '' || ofRun !== String(runs)];
      return { run, version, total: all.length, sessions: isWhole ? all : all.filter(({ id }) => (changedAt.get(id) ?? 0) > Number(since)) };
    },
    'GET /api/herdr': topics.herdr,
    'GET /api/workspaces': topics.workspaces,
    'GET /api/history': topics.history,
    'GET /api/seen': topics.seen,
    'GET /api/kept': topics.kept,
    'GET /api/last-opened': topics['last-opened'],
    'GET /api/session-names': topics['session-names'],
    'POST /api/session-names/another': nameAnew,
    'POST /api/seen': ({ body }) => mark('seen', body),
    'POST /api/kept': ({ body }) => mark('kept', body),
    'POST /api/last-opened': ({ body: { tab, at } }) => {
      if (typeof tab !== 'string' || typeof at !== 'number') return undefined;
      herdr.isOpened(tab, at);
      return { ok: true };
    },
    'GET /api/start-choices': () => ({ choices: Object.fromEntries(startChoices) }),
    'POST /api/start-choices': ({ body }) => {
      const change = startChangeOf(body);
      if (change === undefined) return undefined;
      if (change.choice === undefined) startChoices.delete(change.agent);
      else startChoices.set(change.agent, change.choice);
      return { ok: true };
    },
    'GET /api/live': ofSession(herdr.liveState),
    // nothing is set up for an agent here, and no context was counted: a test about that gives the answer itself
    'GET /api/harness': ofSession((id) => {
      const info = listed.get(id);
      if (info?.agent === 'agy') return { ok: false, error: 'no-harness' };
      return { agent: info?.agent ?? 'claude', cwd: info?.startedIn, isSetUpKnown: true, rules: [], skills: [], servers: [], hooks: [], plugins: [], firings: [] };
    }),
    'GET /api/harness/text': ofSession((_, { query: { line = '', part = '' } }) => (/^\d+$/.test(line) && /^\d+$/.test(part) ? { ok: false, error: 'not-found' } : undefined)),
    'POST /api/harness/switch': ofSession(() => undefined),
    'GET /api/prompts': earlierPrompts,
    'GET /api/tabs/endings': endings,
    'GET /api/phrases': () => topPhrases(phrases, 10).map(({ text, count }) => ({ text, count })),
    'POST /api/send': send,
    'POST /api/send/back': giveBack,
    'POST /api/rewind': rewind,
    'POST /api/interrupt': inTerminal((pane) => ({ ok: true, pane })),
    'POST /api/queue/back': inTerminal(() => ({ ok: false, error: 'empty' })),
    'POST /api/btw': inTerminal(() => ({ ok: true, answer: 'Nothing on the side.' })),
    // no agent asks anything in its terminal: a test about that gives the answers itself, and those to GET /api/live
    'POST /api/dialog': (asked) => (parseDialogAnswer(asked.body) === undefined ? undefined : notAsking(asked)),
    'POST /api/pane/input': ({ body: { pane, data } }) => (typeof pane === 'string' && typeof data === 'string' ? { ok: true } : undefined),
    ...listOfEachSession('/api/bookmarks', parseBookmarkChange, changeBookmarks),
    ...listOfEachSession('/api/later', parseLaterChange, changeLaterPrompts),
    'POST /api/feeds/watch': ofSession((_, { body }) => follow(body)),
    'POST /api/feeds/unwatch': ({ body }) => {
      feeds.delete(String(body.feed));
      return { ok: true };
    },
    // whether the page's stream still delivers: told back over it
    'POST /api/feeds/probe': ({ body: { feed, check } }) => {
      const stream = feeds.get(String(feed))?.stream;
      if (stream?.readyState !== 1) return refusal(undefined, 404);
      stream.tell('ping', check);
      return { ok: true };
    },
    ...keptDesks.replies,
    ...herdr.replies,
  };

  const line = createMemoryLine({
    replies,
    streams: {
      '/api/feeds': () => undefined,
      '/api/pane/stream': (stream) => stream.tell('screen', { text: herdr.screenOf(stream.url.searchParams.get('pane')) }),
    },
    settled,
    order,
  });
  look();

  const changed = async () => {
    look();
    await settled();
  };
  /** More is written down in a session's transcript. @param {Session} session @param {readonly Entry[]} entries */
  const write = async (session, entries) => {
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
      writes: (session, ...entries) => write(session, entries),
      /**
       * The agent of a session takes the prompts typed into its terminal, and writes them down in its transcript.
       * @param {Session} session
       */
      async takes(session) {
        const prompts = typed.get(session.id) ?? [];
        if (prompts.length === 0) throw new Error(`Nothing was typed into the terminal of "${session.title}"`);
        typed.delete(session.id);
        await write(session, prompts.map(prompt));
      },
      /** The viewer is started again: what it was asked is broken off, what it did under an id it knows still (server/told-once.js). */
      async restarts() {
        runs += 1;
        await line.byTest.leaves();
        await line.byTest.comesBack();
      },
      /** A session is given another name. @param {Session} session @param {string} title */
      async isNamed(session, title) {
        listed.set(session.id, { ...(listed.get(session.id) ?? find(session)), title });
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
      /** On another device a tab is opened. @param {string} tab */
      async isOpenedElsewhere(tab) {
        herdr.isOpened(herdr.tabIdOf(tab), now());
        await changed();
      },
      /** On another device the agent of a tab, kept lit, is let go out. @param {string} tab */
      async isLetGoElsewhere(tab) {
        mark('kept', { pane: herdr.paneOf(tab).pane, count: null });
        await changed();
      },
      /** A merge leaves its marks in the file of a desk, which cannot be read from now on. @param {string} desk */
      async breaksDesk(desk) {
        keptDesks.setBroken(desk, true);
        await changed();
      },
      /** The file of a desk that could not be read is put right. @param {string} desk */
      async mendsDesk(desk) {
        keptDesks.setBroken(desk, false);
        await changed();
      },
      /**
       * On another device a note is changed.
       * @param {Session} session
       * @param {import('../public/model/notes.js').NoteChange} change
       * @param {string} [desk] - is the file of the desk that it is on, that of the session unless told
       */
      async noteIsChangedElsewhere({ id }, change, desk) {
        replies['POST /api/notes']?.({ request: 'POST /api/notes', query: {}, body: { session: id, desk, change } });
        await changed();
      },
      /** On another device a session takes up another desk. @param {Session} session @param {string} path — the desk's file */
      async deskIsTakenUpElsewhere({ id }, path) {
        replies['POST /api/desk']?.({ request: 'POST /api/desk', query: {}, body: { session: id, action: 'choose', path } });
        await changed();
      },
      /** On another device the desk of a session is moved to another folder. @param {Session} session @param {string} folder */
      async deskIsMovedElsewhere({ id }, folder) {
        replies['POST /api/desk']?.({ request: 'POST /api/desk', query: {}, body: { session: id, action: 'move', folder } });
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
 * @returns {Record<string, Reply>}
 */
function listOfEachSession(address, parse, apply) {
  /** @type {Map<string, readonly Item[]>} */
  const lists = new Map();
  /** @param {string} session */
  const listOf = (session) => lists.get(session) ?? [];
  return {
    [`GET ${address}`]: ofSession(listOf),
    [`POST ${address}`]: ofSession((session, { body }) => {
      const change = parse(body.change);
      if (change === undefined) return undefined;
      lists.set(session, apply(listOf(session), change));
      return listOf(session);
    }),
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
