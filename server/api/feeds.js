// @ts-check
// A session's feed as a page shows it: the entries of its transcript, and each new one as it is written. A page follows one
// over a stream of its own, or several over one stream of the page's, and is told there as well what changed of what every
// page shows. And what a page asks about a feed besides: a picture in it, an entry whole, the prompts before those shown, the
// subagents and the commands that its session has at work in the background.
import { fileURLToPath } from 'node:url';
import { holderOf } from '../agents.js';
import { createChanges } from '../changes.js';
import { feedVersion } from '../feed-version.js';
import { createFeedPages } from '../feeds.js';
import { eventStream, fieldsOf, refuse, sendJson, sendPicture, sendRevalidated } from '../http.js';
import { isSessionId } from '../ids.js';
import { imageLinks, withImageLinks } from '../images.js';
import { earlierPrompts, openingPart, streamTranscript } from '../stream.js';
import { readTaskOutput, seenTasks } from '../tasks.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 * @typedef {import('../http.js').Told} Told
 * @typedef {Asked & import('../http.js').OfSession} AskedOfSession
 * @typedef {import('../viewer-state.js').ViewerState} ViewerState
 *
 * @typedef {object} FeedsDeps
 * @property {import('../transcripts.js').Transcripts} transcripts
 * @property {Pick<import('../sessions.js').SessionIndex, 'snapshot'>} sessions
 * @property {Readonly<Record<import('../../public/model/composer.js').Agent, Pick<import('../agents.js').Agent, 'holds' | 'statusOf'>>>} agents
 * @property {Pick<import('../herdr-view.js').HerdrView, 'layout' | 'workspacesOf' | 'history'>} herdrView
 * @property {Pick<ViewerState, 'seen' | 'kept' | 'statusTold'>} state
 * @property {number} pollMs How often a transcript that a page follows is read.
 * @property {number} changesEveryMs How often what every page shows is looked at.
 *
 * A feed as a page asks for it.
 * @typedef {object} FeedAsked
 * @property {string} session
 * @property {string | null} subagent Null: the main conversation's.
 * @property {number | undefined} tail How many of the latest entries it opens with. Without it all are sent.
 * @property {string | undefined} from The token of the copy that the page goes on from.
 */

/**
 * @param {FeedsDeps} deps
 * @returns {Promise<import('../http.js').Addresses>}
 */
export async function feedAddresses({ transcripts, sessions, agents, herdrView, state, pollMs, changesEveryMs }) {
  // a page goes on from its copy of a feed while the entries are read as they were for it (feed-version.js)
  const readers = ['../transcript-cache.js', '../stream.js'].map((file) => fileURLToPath(new URL(file, import.meta.url)));
  const version = await feedVersion(readers);
  const pages = createFeedPages();
  const stopLooking = lookForChanges();

  return {
    get: { '/api/feeds': openPage },
    post: { '/api/feeds/watch': watch, '/api/feeds/probe': probe, '/api/feeds/unwatch': unwatch },
    ofSession: {
      get: {
        '/api/stream': sendFeed,
        '/api/image': sendImage,
        '/api/entry': sendEntry,
        '/api/snapshot': sendSnapshot,
        '/api/prompts': sendEarlierPrompts,
        '/api/subagents': async ({ session, response }) => sendJson(response, await transcripts.of(session).subagents()),
        '/api/tasks': sendTasks,
        '/api/tasks/output': sendTaskOutput,
      },
    },
    close: stopLooking,
  };

  /**
   * What every page shows, and used to ask about every few seconds, is looked at once for all of them, while one is open. Each
   * is told what changed (changes.js), and asks for it then.
   * @returns {() => void} — stops it
   */
  function lookForChanges() {
    const changes = createChanges({
      snapshot: sessions.snapshot,
      topics: {
        herdr: (read) => herdrView.layout(async () => (await read()).sessions),
        seen: () => state.seen.all(),
        kept: () => state.kept.all(),
        workspaces: async (read) => herdrView.workspacesOf((await read()).sessions),
        history: () => herdrView.history(),
        sessions: async (read) => (await read()).revision,
      },
      async tell(topics, read) {
        const observed = topics.includes('sessions') ? (await read()).observed : undefined;
        pages.tellAll('changed', { topics, observed });
      },
    });
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let next = setTimeout(look, changesEveryMs);
    async function look() {
      if (pages.anyOpen()) await changes.look().catch((error) => console.error('Looking for what changed failed', error));
      if (next !== undefined) next = setTimeout(look, changesEveryMs);
    }
    return () => {
      clearTimeout(next);
      next = undefined;
    };
  }

  /** Whether an agent has a session open now. Claude Code writes its transcript with the first message alone. @param {string} session */
  async function isOpen(session) {
    return (await holderOf(agents, session)) !== undefined;
  }

  /** The model, the effort and the context of a session now: as its status line told them, else as its agent does. @param {string} session */
  async function statusOf(session) {
    const told = await state.statusTold(session);
    if (told !== undefined) return told;
    for (const agent of Object.values(agents)) {
      const status = await agent.statusOf?.(session);
      if (status !== undefined) return status;
    }
    return undefined;
  }

  /** @param {string} session @param {string | null} subagent */
  function transcriptOf(session, subagent) {
    return subagent === null ? transcripts.of(session) : transcripts.ofSubagent(session, subagent);
  }

  /** How a feed is read for a page, but where it goes. @param {FeedAsked} asked */
  function feedOf({ session, subagent, tail, from }) {
    return {
      transcript: transcriptOf(session, subagent),
      running: async () => subagent === null && isOpen(session),
      sessionStatus: async () => (subagent === null ? statusOf(session) : undefined),
      imageLink: imageLinks(session, subagent),
      pollMs,
      tail,
      version,
      from,
    };
  }

  /** A feed over a stream of its own. @param {AskedOfSession} asked — &agent=<a subagent>&tail=<n>&from=<token> */
  async function sendFeed({ url, session, request, response }) {
    const subagent = url.searchParams.get('agent');
    const from = url.searchParams.get('from');
    if (subagent !== null && !isSubagentId(subagent)) return refuse(response, 400, 'Bad agent id');
    const events = eventStream(request, response);
    const feed = feedOf({ session, subagent, tail: tailIn(url), from: isToken(from) ? from : undefined });
    await streamTranscript({ ...feed, send: events.send, signal: events.signal });
    events.end();
  }

  /**
   * A page's stream of the feeds it follows (feeds.js), open until the page closes it: the feeds go over it as the page asks
   * for them.
   * @param {Asked} asked — ?page=<the page's name for itself>
   */
  async function openPage({ url, request, response }) {
    const page = url.searchParams.get('page');
    if (!isName(page)) return refuse(response, 400, 'Bad page');
    const events = eventStream(request, response);
    pages.open(page, events);
    if (!events.signal.aborted) await new Promise((resolve) => events.signal.addEventListener('abort', resolve, { once: true }));
    events.end();
  }

  /** A feed asked for over a page's stream: its events come marked with the page's name for it. @param {Told} told */
  function watch({ body, response }) {
    const watched = feedToWatch(body);
    if (watched === undefined) return refuse(response, 400, 'Bad feed');
    const { page, feed, asked } = watched;
    const following = pages.watch(page, feed);
    if (following === undefined) return sendJson(response, { ok: false, error: 'no-stream' }, 404);
    streamTranscript({ ...feedOf(asked), send: following.send, signal: following.signal })
      .catch((error) => console.error(`The feed of session ${asked.session} for page ${page} failed`, error))
      .finally(following.done);
    return sendJson(response, { ok: true });
  }

  /** Whether a feed is still followed over the page's stream: the answer comes over that too. @param {Told} told — { page, feed, check } */
  function probe({ body, response }) {
    const { page, feed, check } = fieldsOf(body);
    if (!isName(page) || !isName(feed) || !isName(check)) return refuse(response, 400, 'Bad feed check');
    const ok = pages.probe(page, feed, check);
    return sendJson(response, { ok }, ok ? 200 : 404);
  }

  /** A feed the page lets go of. @param {Told} told — { page, feed } */
  function unwatch({ body, response }) {
    const { page, feed } = fieldsOf(body);
    if (!isName(page) || !isName(feed)) return refuse(response, 400, 'Bad feed');
    pages.unwatch(page, feed);
    return sendJson(response, { ok: true });
  }

  /**
   * A picture in an entry: the feed has a link here in its place.
   * @param {AskedOfSession} asked — &agent=<a subagent>&at=<where the entry's line starts>&n=<which of its pictures>
   */
  async function sendImage({ url, session, response }) {
    const subagent = url.searchParams.get('agent');
    const at = numberIn(url, 'at');
    const n = numberIn(url, 'n');
    if ((subagent !== null && !isSubagentId(subagent)) || at === undefined || n === undefined) return refuse(response, 400, 'Bad image link');
    const outcome = await transcriptOf(session, subagent).imageAt({ at, n });
    if (!outcome.ok) {
      response.writeHead(outcome.error === 'not-raster' ? 415 : 404).end();
      return;
    }
    // A transcript line never changes once written, so the browser may keep the image.
    return sendPicture(response, outcome, { cacheControl: 'private, max-age=86400' });
  }

  /**
   * An entry whole — with the tool output the feed left out of it (lite.js): the page asks for it when the row opens.
   * @param {AskedOfSession} asked — &agent=<a subagent>&at=<where its line starts, as the feed told>: an offset inside a line
   *   finds nothing
   */
  async function sendEntry({ url, session, response }) {
    const subagent = url.searchParams.get('agent');
    const at = numberIn(url, 'at');
    if ((subagent !== null && !isSubagentId(subagent)) || at === undefined) return refuse(response, 400, 'Bad entry link');
    const entry = await transcriptOf(session, subagent).entryAt(at);
    if (entry === undefined) return refuse(response, 404, 'Not found');
    return sendJson(response, withImageLinks(entry, imageLinks(session, subagent)));
  }

  /**
   * The opening part of a feed at once, as its stream would start: the page keeps it to read offline.
   * @param {AskedOfSession} asked — &tail=<n>
   */
  async function sendSnapshot({ url, session, response }) {
    const conversation = await transcripts.of(session).read();
    if (conversation === undefined) return refuse(response, 404, 'Not found');
    const { earlier, entries } = openingPart(conversation, tailIn(url));
    return sendJson(response, { earlier, entries: entries.map((entry) => withImageLinks(entry, imageLinks(session, null))) });
  }

  /**
   * The prompts of the earlier entries a feed opened without: its outline lists them over those of the entries loaded, a click
   * on one loading the feed back to it.
   * @param {AskedOfSession} asked — &first=<how many there are, as the feed counted them>
   */
  async function sendEarlierPrompts({ url, session, response }) {
    const first = numberIn(url, 'first');
    if (first === undefined) return refuse(response, 400, 'Bad count of earlier entries');
    const conversation = await transcripts.of(session).read();
    if (conversation === undefined) return refuse(response, 404, 'Not found');
    return sendJson(response, { prompts: earlierPrompts(conversation, first) });
  }

  /** The work the session started in the background: subagents and commands. @param {AskedOfSession} asked */
  async function sendTasks({ session, response }) {
    const tasks = await transcripts.of(session).tasks();
    // asked every few seconds while one runs, a long session's hundred and more: the same list again is a 304
    const seen = await seenTasks(tasks, await isOpen(session), (subagent) => transcripts.ofSubagent(session, subagent).writtenAt());
    return sendRevalidated(response, seen);
  }

  /**
   * The output of a command the session runs in the background. Only a command of this session is read, from the file Claude
   * Code named for it.
   * @param {AskedOfSession} asked — &task=<the call's id>&from=<the byte to read on from>
   */
  async function sendTaskOutput({ url, session, response }) {
    const tasks = await transcripts.of(session).tasks();
    const task = tasks.find((one) => one.id === url.searchParams.get('task'));
    if (task?.output === undefined) return refuse(response, 404, 'Not found');
    const from = Number(url.searchParams.get('from') ?? Number.NaN);
    const output = await readTaskOutput(task.output, Number.isInteger(from) && from >= 0 ? from : undefined);
    return sendJson(response, output ?? { missing: true });
  }
}

/**
 * @param {unknown} body — { page, feed, session, agent?, tail?, from? }
 * @returns {{ page: string, feed: string, asked: FeedAsked } | undefined}
 */
function feedToWatch(body) {
  const { page, feed, session, agent, tail, from } = fieldsOf(body);
  if (!isName(page) || !isName(feed) || !isSessionId(session)) return undefined;
  if (agent !== undefined && !isSubagentId(agent)) return undefined;
  if (tail !== undefined && !isPositive(tail)) return undefined;
  if (from !== undefined && !isToken(from)) return undefined;
  return { page, feed, asked: { session, subagent: agent ?? null, tail, from } };
}

/** A page's name for itself, or for a feed it follows. @param {unknown} name @returns {name is string} */
function isName(name) {
  return typeof name === 'string' && /^[\w-]{1,64}$/.test(name);
}

/** @param {unknown} id @returns {id is string} */
function isSubagentId(id) {
  return typeof id === 'string' && /^[0-9a-z]{1,64}$/i.test(id);
}

/** Whether it may be a token of the viewer's (stream.js): those are short. @param {unknown} token @returns {token is string} */
function isToken(token) {
  return typeof token === 'string' && token !== '' && token.length <= 400;
}

/** @param {unknown} value @returns {value is number} — a whole number from 1 */
function isPositive(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** @param {URL} url @param {string} name @returns {number | undefined} — a whole number from 0 */
function numberIn(url, name) {
  const value = Number(url.searchParams.get(name));
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** ?tail=<n>: the feed starts with the latest n entries. @param {URL} url @returns {number | undefined} — none: with all */
function tailIn(url) {
  const tail = Number(url.searchParams.get('tail'));
  return Number.isInteger(tail) && tail > 0 ? tail : undefined;
}
