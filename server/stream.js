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
 * What a page was sent of a conversation.
 * @typedef {object} BranchState
 * @property {ReadonlySet<string>} hidden The entries off the active branch.
 * @property {number} shown How many entries the page should hold.
 * @property {readonly unknown[]} latest The latest of them.
 * @property {Set<string>} sincePrompt The latest prompt, and the entries that follow it. What goes on from one of them goes
 *   on with the branch.
 *
 * @typedef {import('./transcript-cache.js').CachedEntry} CachedEntry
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
  /** @type {BranchState | undefined} */
  let branch;
  /** The first entry of the branch that this page's feed leaves out because it was rewound. @type {string | undefined} */
  let rewoundFrom;
  const following = transcript.follow();
  const restart = () => {
    sent = 0;
    chain = chainStart;
    told = undefined;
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
            branch = readBranch(read.entries.slice(0, sent), rewoundFrom).state;
            generation = read.generation;
          } else send('reset', null);
        }
        // The file was rewritten, or the page rewound the session: the feed starts over.
        if ((generation !== undefined && read.generation !== generation) || (read.rewoundFrom !== rewoundFrom && sent > 0)) restart();
        else if (read.rewoundFrom !== rewoundFrom) branch = undefined;
        generation = read.generation;
        rewoundFrom = read.rewoundFrom;
        if (branch === undefined || read.entries.length > sent) {
          const next = branch === undefined ? readBranch(read.entries, rewoundFrom) : readOn(read.entries, sent, rewoundFrom, branch);
          // The conversation went back to an earlier point, and what the page has of it is not the conversation any more.
          if (next === undefined) {
            restart();
            continue;
          }
          // A long session opens with its latest entries; the page asks for the rest when the reader wants it.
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
 * Reads the active branch of a whole transcript.
 * @param {readonly CachedEntry[]} entries
 * @param {string | undefined} rewoundFrom
 * @returns {{ state: BranchState, visible: readonly Record<string, unknown>[] }} All that a page shows of it.
 */
function readBranch(entries, rewoundFrom) {
  const hidden = rewoundEntries(entries.map(({ link }) => link), rewoundFrom);
  const visible = shownEntries(entries, hidden);
  /** @type {Set<string>} */
  const sincePrompt = new Set();
  const latestPrompt = entries.findLastIndex(({ link }) => link.turn && link.uuid !== undefined);
  for (const { link: { uuid, parent } } of latestPrompt === -1 ? [] : entries.slice(latestPrompt)) {
    if (uuid !== undefined && (sincePrompt.size === 0 || (parent !== undefined && sincePrompt.has(parent)))) sincePrompt.add(uuid);
  }
  return { state: { hidden, shown: visible.length, latest: visible.slice(-checkedEntries), sincePrompt }, visible };
}

/**
 * Reads what was written since a page was sent some of a transcript. As a rule the new entries go on with the branch, and the
 * earlier ones are not looked at again.
 * @param {readonly CachedEntry[]} entries The whole transcript.
 * @param {number} sent How many of the entries the page was sent.
 * @param {string | undefined} rewoundFrom
 * @param {BranchState} before
 * @returns {{ state: BranchState, visible: readonly Record<string, unknown>[] } | undefined} What a page shows of the new
 *   entries. Nothing if some that it was sent are off the branch now, or are on it again.
 */
function readOn(entries, sent, rewoundFrom, before) {
  const fresh = entries.slice(sent);
  const sincePrompt = followOn(fresh, before);
  if (sincePrompt !== undefined) {
    const visible = shownEntries(fresh, before.hidden);
    const latest = before.latest.concat(visible.slice(-checkedEntries)).slice(-checkedEntries);
    return { state: { hidden: before.hidden, shown: before.shown + visible.length, latest, sincePrompt }, visible };
  }
  const { state } = readBranch(entries, rewoundFrom);
  const hasChanged = entries.slice(0, sent).some(({ link: { uuid } }) => uuid !== undefined && state.hidden.has(uuid) !== before.hidden.has(uuid));
  return hasChanged ? undefined : { state, visible: shownEntries(fresh, state.hidden) };
}

/**
 * Follows the latest prompt into new entries, as long as they only go on with the branch.
 * @param {readonly CachedEntry[]} fresh
 * @param {BranchState} before Its set of ids is added to.
 * @returns {Set<string> | undefined} The latest prompt now, and what follows it. Nothing if an entry follows one that is off
 *   the branch, or if a prompt goes on from elsewhere than the prompt before it.
 */
function followOn(fresh, { hidden, sincePrompt }) {
  let since = sincePrompt;
  for (const { link: { uuid, parent, turn, isFirst } } of fresh) {
    if (uuid === undefined) continue;
    if (parent !== undefined && hidden.has(parent)) return undefined;
    const goesOn = parent !== undefined && since.has(parent);
    // a prompt that does not tell what it follows says nothing of the branch
    if (turn && !goesOn && (parent !== undefined || isFirst === true)) return undefined;
    if (turn) since = new Set([uuid]);
    else if (goesOn) since.add(uuid);
  }
  return since;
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
