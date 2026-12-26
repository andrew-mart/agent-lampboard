// @ts-check
// The stream of transcript entries: everything already in the file, then every appended line — only those on the
// conversation's active branch (see branch.js). A rewind that shows up later rebuilds the feed from the start.
// The file is read through the transcript cache: a page that opens the session again gets what was read before.
// After what it sends each time the stream tells the page where its reading stands — a token — with the count of entries
// the page should hold and a hash of the latest of them, for the page to check its copy by (feed-check.js). A page that
// comes back with a copy and its token is sent what came since alone: the stream goes on as if it had never stopped.
// The token holds the entries read for the page chained one on another, the rewind it was read under and the version
// of what entries are (feed-version.js): a file rewritten or moved since, a rewind, entries read another way since, and
// the copy is dropped — the feed starts over;
// so is a copy further behind than the tail the page asks for: what came since would keep the latest waiting behind it.
import { setTimeout as delay } from 'node:timers/promises';
import { promptAnchor } from '../public/model/bookmarks.js';
import { interpretEntry } from '../public/model/entry.js';
import { checkedEntries, chainOn, chainStart, tailCheck } from '../public/model/feed-check.js';
import { createPageRewind, rewoundEntries } from './branch.js';
import { agyRewoundFrom } from './agy.js';
import { withImageLinks } from './images.js';

const batchSize = 1000;

/**
 * @typedef {(event: 'entries' | 'earlier' | 'ready' | 'reset' | 'missing' | 'cursor' | 'session-status', data: unknown) => void} Send
 * @typedef {{ version: string, sent: number, chain: string, point: string | undefined }} Place — where a page's reading of
 *   the transcript stands: how many of its entries were read for it, chained, under which rewind, read which way
 * @typedef {import('./transcript-cache.js').CachedEntry} CachedEntry
 * @typedef {{ hidden: ReadonlySet<string>, shown: number, latest: readonly unknown[] }} BranchState
 * @typedef {ReturnType<typeof import('./transcript-cache.js').createTranscriptCache>} TranscriptCache
 */

/**
 * Where to hide a branch before the transcript shows the fork: first the page's rewind, then agy's log.
 * @param {() => import('./branch.js').RewindMark | undefined} pageMark
 * @param {() => Promise<import('./agy-live.js').AgyRewind | undefined>} agyMark
 */
export function createRewindReader(pageMark, agyMark) {
  const standingRewind = createPageRewind();
  /** @type {WeakMap<readonly CachedEntry[], { step: number, at: number, count: number, point: string | undefined }>} */
  const logged = new WeakMap();
  /** @param {readonly CachedEntry[]} entries */
  return async (entries) => {
    const mark = pageMark();
    if (mark !== undefined) {
      const taken = standingRewind(entries, mark);
      if (taken !== undefined) return taken;
    }
    const rewind = await agyMark();
    if (rewind === undefined) return undefined;
    const known = logged.get(entries);
    if (known && known.step === rewind.step && known.at === rewind.at && known.count === entries.length) return known.point;
    const point = agyRewoundFrom(entries.map(({ link }) => link), rewind);
    logged.set(entries, { step: rewind.step, at: rewind.at, count: entries.length, point });
    return point;
  };
}

/**
 * Runs until the signal is aborted. The file is looked up again on every round: after /cd it moves.
 * @param {{ locate: () => Promise<string | undefined>, running: () => Promise<boolean>, scope: 'main' | 'subagent', imageLink: (place: import('./images.js').ImagePlace) => string, rewoundAt: (entries: readonly CachedEntry[]) => Promise<string | undefined>, send: Send, signal: AbortSignal, pollMs: number, transcripts: TranscriptCache, tail: number | undefined, version: string, from: string | undefined, sessionStatus?: (() => Promise<import('../public/model/session-status.js').SessionStatus | undefined>) | undefined }} options
 *   running — whether Claude Code has the session open; imageLink — the link the page loads an image by; rewoundAt — where a branch rewound before the transcript shows
 *   it is hidden from, by its entries' links — none before it is read: the prompt this page rewound the session to,
 *   while the transcript shows no prompt since (branch.js: createPageRewind), or the steps agy took back (agy.js:
 *   agyRewoundFrom); tail — how many of the latest entries to send at first ("earlier" tells how many were left out); undefined —
 *   all of them; version: of what entries are (feed-version.js) — a token of another is not gone on from; from — the
 *   token of the copy the page holds: what came since is sent alone, or — the token not to be gone on from, or more
 *   than the tail come since — "reset" and the feed from its start
 */
export async function streamTranscript({ locate, running, scope, imageLink, rewoundAt, send, signal, pollMs, transcripts, tail, version, from, sessionStatus = async () => undefined }) {
  /** How many of the file's entries this page has been given. */
  let sent = 0;
  /** Those entries chained (feed-check.js). */
  let chain = chainStart;
  /** The page's copy to go on from, until the file is read: then gone on from, or dropped. */
  let goOnFrom = from;
  /** The token the page was told last. @type {string | undefined} */
  let told;
  /** @type {number | undefined} */
  let generation;
  // said once each: the transcript is missing, and that the feed is ready — once the transcript is there, or while the
  // session runs without one: a session started just now has none before its first message, and waits for it
  let missingSaid = false;
  let readySaid = false;
  let statusTold = '';
  /** Entries that already have a prompt sent from them: another prompt from there means the conversation was rewound. */
  /** @type {Set<string>} */
  let promptParents = new Set();
  /** @type {BranchState | undefined} */
  let branch;
  let point = await rewoundAt([]);
  /** The file followed, kept read while the page follows it: reading other sessions does not push it out. */
  /** @type {{ path: string, letGo: () => void } | undefined} */
  let kept;
  const restart = () => {
    sent = 0;
    chain = chainStart;
    told = undefined;
    promptParents = new Set();
    branch = undefined;
    send('reset', null);
  };
  try {
    while (!signal.aborted) {
      const path = await locate();
      if (path !== kept?.path) {
        kept?.letGo();
        kept = path === undefined ? undefined : { path, letGo: transcripts.keep(path, scope) };
      }
      const read = path === undefined ? undefined : await transcripts.read(path, scope).catch(() => undefined);
      const live = scope === 'main' ? await sessionStatus().catch(() => undefined) : undefined;
      const recorded = scope === 'main' ? read?.status : undefined;
      const status = live === undefined ? recorded : recorded?.model === live.model ? { ...recorded, ...live } : live;
      if (status !== undefined && JSON.stringify(status) !== statusTold) {
        statusTold = JSON.stringify(status);
        send('session-status', status);
      }
      if (read === undefined) {
        if (await running()) {
          if (!readySaid) send('ready', null);
          readySaid = true;
        } else {
          if (!missingSaid) send('missing', null);
          missingSaid = true;
        }
      } else {
        if (goOnFrom !== undefined) {
          // the page's copy: gone on from where its token says, if the file still holds what was read for it then
          const place = placeOf(goOnFrom);
          goOnFrom = undefined;
          if (place !== undefined && place.version === version && place.sent <= read.entries.length && chainOver(read.entries, 0, place.sent, chainStart) === place.chain && fitsTail(read.entries, place, tail)) {
            sent = place.sent;
            chain = place.chain;
            point = place.point;
            promptParents = parentsOfPrompts(read.entries.slice(0, sent));
            generation = read.generation;
          } else send('reset', null);
        }
        const nextPoint = await rewoundAt(read.entries);
        // The file was rewritten, or the page rewound the session: the feed starts over.
        if ((generation !== undefined && read.generation !== generation) || (nextPoint !== point && sent > 0)) restart();
        else if (nextPoint !== point) branch = undefined;
        generation = read.generation;
        point = nextPoint;
        if (branch === undefined || read.entries.length > sent) {
          const fresh = sent === 0 ? read.entries : read.entries.slice(sent);
          // A prompt from an entry that already had one, whose branch the page has already shown: rebuild the feed.
          if (fresh.some(({ link }) => link.turn && link.parent !== undefined && promptParents.has(link.parent))) {
            restart();
            continue;
          }
          for (const { link } of fresh) if (link.turn && link.parent !== undefined) promptParents.add(link.parent);
          // A long session opens with its latest entries; the page asks for the rest when the reader wants it.
          const next = readBranch(read.entries, fresh, point, branch);
          branch = next.state;
          const part = latestPart(next.visible, sent === 0 ? tail : undefined);
          if (part.earlier > 0) send('earlier', { count: part.earlier });
          sendBatches(part.entries.map((entry) => withImageLinks(entry, imageLink)), send);
          chain = chainOver(read.entries, sent, read.entries.length, chain);
          sent = read.entries.length;
        }
        const token = tokenOf({ version, sent, chain, point });
        if (token !== told) {
          send('cursor', { token, shown: branch.shown, check: tailCheck(branch.latest) });
          told = token;
        }
        if (!readySaid) send('ready', null);
        readySaid = true;
      }
      await delay(pollMs, undefined, { signal }).catch(() => undefined);
    }
  } finally {
    kept?.letGo();
  }
}

/**
 * @param {Place} place
 * @returns {string}
 */
function tokenOf({ version, sent, chain, point }) {
  return [version, String(sent), chain, point ?? ''].map(encodeURIComponent).join('~');
}

/**
 * A token read back; none for one that is not.
 * @param {string} token
 * @returns {Place | undefined}
 */
function placeOf(token) {
  const parts = token.split('~');
  if (parts.length !== 4) return undefined;
  /** @type {string[]} */
  const read = [];
  for (const part of parts) {
    try {
      read.push(decodeURIComponent(part));
    } catch {
      return undefined; // a % that escapes nothing: no token of the viewer's
    }
  }
  const [version = '', count = '', chain = '', point = ''] = read;
  const sent = Number(count);
  return /^\d+$/.test(count) && Number.isSafeInteger(sent) && chain !== '' ? { version, sent, chain, point: point === '' ? undefined : point } : undefined;
}

/**
 * The visible part of a short gap always fits, even without walking the branch.
 * @param {readonly CachedEntry[]} entries — the whole transcript
 * @param {Place} place
 * @param {number | undefined} tail
 */
function fitsTail(entries, place, tail) {
  if (tail === undefined || entries.length - place.sent <= tail) return true;
  return shownEntries(entries.slice(place.sent), rewoundEntries(entries.map(({ link }) => link), place.point)).length <= tail;
}

/**
 * The chain on with these entries of the transcript.
 * @param {readonly CachedEntry[]} entries
 * @param {number} start
 * @param {number} end
 * @param {string} chain — over the entries before start
 * @returns {string}
 */
function chainOver(entries, start, end, chain) {
  let on = chain;
  for (let at = start; at < end; at++) {
    const entry = entries[at];
    if (entry !== undefined) on = chainOn(on, entry.at, entry.link.uuid);
  }
  return on;
}

/**
 * The entries prompts were sent from, as the stream gathers them while it sends these entries: another prompt from
 * one of them is a rewind.
 * @param {readonly CachedEntry[]} entries
 * @returns {Set<string>}
 */
function parentsOfPrompts(entries) {
  return new Set(entries.flatMap(({ link }) => (link.turn && link.parent !== undefined ? [link.parent] : [])));
}

/**
 * On an ordinary append the old branch still stands. Keep only the count and the tail needed for the next cursor.
 * A page that reconnects needs a new count over the whole branch, even when it needs no new entries.
 * @param {readonly CachedEntry[]} entries
 * @param {readonly CachedEntry[]} fresh
 * @param {string | undefined} point
 * @param {BranchState | undefined} previous
 * @returns {{ state: BranchState, visible: readonly Record<string, unknown>[] }}
 */
function readBranch(entries, fresh, point, previous) {
  if (previous !== undefined && extendsBranch(fresh, previous.hidden)) {
    const visible = shownEntries(fresh, previous.hidden);
    const latest = previous.latest.concat(visible.slice(-checkedEntries)).slice(-checkedEntries);
    return { state: { hidden: previous.hidden, shown: previous.shown + visible.length, latest }, visible };
  }
  const hidden = rewoundEntries(entries.map(({ link }) => link), point);
  const shown = shownEntries(entries, hidden);
  const visible = fresh.length === entries.length ? shown : shownEntries(fresh, hidden);
  return { state: { hidden, shown: shown.length, latest: shown.slice(-checkedEntries) }, visible };
}

/**
 * An old prompt getting a sibling already restarts the stream. Two siblings in the same batch, or a child
 * of a hidden entry, can change what must stay hidden without restarting it.
 * @param {readonly CachedEntry[]} fresh
 * @param {ReadonlySet<string>} hidden
 */
function extendsBranch(fresh, hidden) {
  /** @type {Set<string>} */
  const parents = new Set();
  for (const { link } of fresh) {
    if (link.parent === undefined) continue;
    if (hidden.has(link.parent)) return false;
    if (!link.turn) continue;
    if (parents.has(link.parent)) return false;
    parents.add(link.parent);
  }
  return true;
}

/**
 * What a page gets of a transcript when it opens it: the entries it shows, on the active branch — the latest tail of
 * them, and how many came before.
 * @param {readonly CachedEntry[]} entries — the whole transcript
 * @param {string | undefined} rewoundAt — the prompt the page rewound the session to, if it did
 * @param {number | undefined} tail — undefined: all of them
 * @returns {{ earlier: number, entries: Record<string, unknown>[] }}
 */
export function openingPart(entries, rewoundAt, tail) {
  const shown = shownEntries(entries, rewoundEntries(entries.map(({ link }) => link), rewoundAt));
  return latestPart(shown, tail);
}

/** @param {readonly Record<string, unknown>[]} shown @param {number | undefined} tail */
function latestPart(shown, tail) {
  const earlier = tail === undefined ? 0 : Math.max(shown.length - tail, 0);
  return { earlier, entries: shown.slice(earlier) };
}

/**
 * The prompts among the earlier entries a page opened the transcript without — the first so many it shows — as its
 * outline lists prompts: it lists them over those of the entries loaded.
 * @param {readonly CachedEntry[]} entries — the whole transcript
 * @param {string | undefined} rewoundAt — the prompt the page rewound the session to, if it did
 * @param {number} first — how many entries the page opened without
 * @returns {import('../public/model/bookmarks.js').Bookmark[]}
 */
export function earlierPrompts(entries, rewoundAt, first) {
  return openingPart(entries, rewoundAt, undefined)
    .entries.slice(0, first)
    .flatMap((entry) => interpretEntry(entry))
    .flatMap((event) => (event.kind === 'prompt' ? [promptAnchor(event)] : []));
}

/**
 * What the page gets of these entries: the ones it shows, on the active branch.
 * @param {readonly CachedEntry[]} entries
 * @param {ReadonlySet<string>} hidden — entries off the active branch
 * @returns {Record<string, unknown>[]}
 */
function shownEntries(entries, hidden) {
  return entries.flatMap(({ slim, link }) => (slim === undefined || (link.uuid !== undefined && hidden.has(link.uuid)) ? [] : [slim]));
}

/**
 * @param {readonly Record<string, unknown>[]} entries
 * @param {Send} send
 */
function sendBatches(entries, send) {
  for (let start = 0; start < entries.length; start += batchSize) send('entries', entries.slice(start, start + batchSize));
}
