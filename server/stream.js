// @ts-check
// The stream of transcript entries: everything already in the file, then every appended line — only those on the
// conversation's active branch (see branch.js). A rewind that shows up later rebuilds the feed from the start.
// The transcript is followed (transcripts.js): a page that opens the session again gets what was read before.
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
import { countedEntries, rewoundEntries, withoutRewound } from './branch.js';
import { withImageLinks } from './images.js';

const batchSize = 1000;

/**
 * @typedef {(event: 'entries' | 'earlier' | 'ready' | 'reset' | 'missing' | 'cursor' | 'session-status', data: unknown) => void} Send
 *
 * Where a page's reading of a transcript stands. The page holds it as a token.
 * @typedef {object} Place
 * @property {string} version What entries are for this reading (feed-version.js).
 * @property {number} sent How many entries were read for the page.
 * @property {string} chain Those entries, chained one on another (feed-check.js).
 * @property {string | undefined} rewoundFrom The rewind that they were read under.
 *
 * @typedef {import('./transcript-cache.js').CachedEntry} CachedEntry
 * @typedef {{ hidden: ReadonlySet<string>, shown: number, latest: readonly unknown[] }} BranchState
 */

/**
 * @typedef {object} StreamOptions
 * @property {Pick<import('./transcripts.js').TranscriptReader, 'follow'>} transcript
 * @property {() => Promise<boolean>} running It tells whether the agent has the session open.
 * @property {() => Promise<import('../public/model/session-status.js').SessionStatus | undefined>} [sessionStatus] It gives
 *   the model and the context as the agent tells them now. They go before those that the transcript recorded.
 * @property {(place: import('./images.js').ImagePlace) => string} imageLink It gives the link that the page loads an image by.
 * @property {Send} send
 * @property {AbortSignal} signal The stream runs until it is aborted.
 * @property {number} pollMs
 * @property {number | undefined} tail How many of the latest entries are sent at first. "earlier" tells how many were left
 *   out. Without it all are sent.
 * @property {string} version It names what entries are (feed-version.js). A token of another version is not gone on from.
 * @property {string | undefined} from The token of the copy that the page holds. The page is sent only what came since. If
 *   the token is of no use, or more than the tail came since, it is sent "reset" and the feed from its start.
 */

/** Sends a transcript to a page, and what is written into it later. @param {StreamOptions} options */
export async function streamTranscript({ transcript, running, sessionStatus = async () => undefined, imageLink, send, signal, pollMs, tail, version, from }) {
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
  /** The first entry of the branch that this page's feed leaves out because it was rewound. @type {string | undefined} */
  let rewoundFrom;
  const following = transcript.follow();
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
      const read = await following.read();
      const live = await sessionStatus().catch(() => undefined);
      const recorded = read?.status;
      const status = live !== undefined && recorded?.model === live.model ? { ...recorded, ...live } : (live ?? recorded);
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
            rewoundFrom = place.rewoundFrom;
            promptParents = parentsOfPrompts(read.entries.slice(0, sent));
            generation = read.generation;
          } else send('reset', null);
        }
        // The file was rewritten, or the page rewound the session: the feed starts over.
        if ((generation !== undefined && read.generation !== generation) || (read.rewoundFrom !== rewoundFrom && sent > 0)) restart();
        else if (read.rewoundFrom !== rewoundFrom) branch = undefined;
        generation = read.generation;
        rewoundFrom = read.rewoundFrom;
        if (branch === undefined || read.entries.length > sent) {
          const fresh = sent === 0 ? read.entries : read.entries.slice(sent);
          // A prompt from an entry that already had one, whose branch the page has already shown: rebuild the feed.
          if (fresh.some(({ link }) => link.turn && link.parent !== undefined && promptParents.has(link.parent))) {
            restart();
            continue;
          }
          for (const { link } of fresh) if (link.turn && link.parent !== undefined) promptParents.add(link.parent);
          // A long session opens with its latest entries; the page asks for the rest when the reader wants it.
          const next = readBranch(read.entries, fresh, rewoundFrom, branch);
          branch = next.state;
          const part = latestPart(next.visible, sent === 0 ? tail : undefined);
          if (part.earlier > 0) send('earlier', { count: part.earlier });
          sendBatches(part.entries.map((entry) => withImageLinks(entry, imageLink)), send);
          chain = chainOver(read.entries, sent, read.entries.length, chain);
          sent = read.entries.length;
        }
        const token = tokenOf({ version, sent, chain, rewoundFrom });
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
    following.letGo();
  }
}

/**
 * @param {Place} place
 * @returns {string}
 */
function tokenOf({ version, sent, chain, rewoundFrom }) {
  return [version, String(sent), chain, rewoundFrom ?? ''].map(encodeURIComponent).join('~');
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
  const [version = '', count = '', chain = '', rewoundFrom = ''] = read;
  const sent = Number(count);
  return /^\d+$/.test(count) && Number.isSafeInteger(sent) && chain !== '' ? { version, sent, chain, rewoundFrom: rewoundFrom === '' ? undefined : rewoundFrom } : undefined;
}

/**
 * The visible part of a short gap always fits, even without walking the branch.
 * @param {readonly CachedEntry[]} entries — the whole transcript
 * @param {Place} place
 * @param {number | undefined} tail
 */
function fitsTail(entries, place, tail) {
  if (tail === undefined || entries.length - place.sent <= tail) return true;
  return shownEntries(entries.slice(place.sent), rewoundEntries(entries.map(({ link }) => link), place.rewoundFrom)).length <= tail;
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
 * @param {string | undefined} rewoundFrom
 * @param {BranchState | undefined} previous
 * @returns {{ state: BranchState, visible: readonly Record<string, unknown>[] }}
 */
function readBranch(entries, fresh, rewoundFrom, previous) {
  if (previous !== undefined && extendsBranch(fresh, previous.hidden)) {
    const visible = shownEntries(fresh, previous.hidden);
    const latest = previous.latest.concat(visible.slice(-checkedEntries)).slice(-checkedEntries);
    return { state: { hidden: previous.hidden, shown: previous.shown + visible.length, latest }, visible };
  }
  const hidden = rewoundEntries(entries.map(({ link }) => link), rewoundFrom);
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
 * Gives what a page gets of a transcript when it opens it: the latest of the entries it shows, on the active branch.
 * @param {import('./branch.js').Recorded} conversation
 * @param {number | undefined} tail How many of them. Without it, all.
 * @returns {{ earlier: number, entries: Record<string, unknown>[] }} The entries, whose images have places and no links yet,
 *   and how many came before them.
 */
export function openingPart(conversation, tail) {
  return latestPart(shownOf(countedEntries(conversation)), tail);
}

/** @param {readonly Record<string, unknown>[]} shown @param {number | undefined} tail */
function latestPart(shown, tail) {
  const earlier = tail === undefined ? 0 : Math.max(shown.length - tail, 0);
  return { earlier, entries: shown.slice(earlier) };
}

/**
 * Gives the prompts among the entries that a page opened a transcript without. The page's outline lists them over those of
 * the entries loaded.
 * @param {import('./branch.js').Recorded} conversation
 * @param {number} first How many entries the page opened without.
 * @returns {import('../public/model/bookmarks.js').Bookmark[]}
 */
export function earlierPrompts(conversation, first) {
  return openingPart(conversation, undefined)
    .entries.slice(0, first)
    .flatMap((entry) => interpretEntry(entry))
    .flatMap((event) => (event.kind === 'prompt' ? [promptAnchor(event)] : []));
}

/**
 * Gives what a page gets of these entries: those it shows, on the active branch.
 * @param {readonly CachedEntry[]} entries
 * @param {ReadonlySet<string>} hidden The entries off the active branch.
 */
function shownEntries(entries, hidden) {
  return shownOf(withoutRewound(entries, hidden));
}

/** Gives the entries that a page shows. @param {readonly import('./branch.js').Entry[]} entries */
function shownOf(entries) {
  return entries.map(({ slim }) => slim).filter((slim) => slim !== undefined);
}

/**
 * @param {readonly Record<string, unknown>[]} entries
 * @param {Send} send
 */
function sendBatches(entries, send) {
  for (let start = 0; start < entries.length; start += batchSize) send('entries', entries.slice(start, start + batchSize));
}
