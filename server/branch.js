// @ts-check
// The active branch of a conversation. A transcript only grows: rewinding in Claude Code deletes nothing. What comes next
// simply follows (parentUuid) the entry that the conversation went back to, or none after a rewind to the first message. So
// the conversation is its latest prompt and all that this follows. A branch beside it that prompts were sent in was rewound.
import { isRecord, text } from '../public/model/narrow.js';
import { asCompared, withoutPasteTags } from '../public/model/pasted.js';

/**
 * An entry's place in the conversation.
 * @typedef {object} Link
 * @property {string | undefined} uuid
 * @property {string | undefined} parent The entry it follows. The mark of a compaction follows the one that the conversation
 *   stood at.
 * @property {boolean} turn The user sent it, and it is not a tool's result.
 * @property {number | undefined} time When it was written, in ms, if it tells.
 * @property {true} [isFirst] It follows no entry: the conversation begins with it.
 * @property {string} [leaf] The entry that Claude Code goes on from, if this one tells it.
 *
 * An entry of a transcript.
 * @typedef {object} Entry
 * @property {Link} link
 * @property {Record<string, unknown> | undefined} slim What is kept of its record. One that is not shown has nothing.
 *
 * A transcript's entries in the file's order.
 * @typedef {object} Recorded
 * @property {readonly Entry[]} entries
 * @property {string | undefined} rewoundFrom The first entry that a rewind took away, while the transcript does not tell of
 *   the rewind itself.
 *
 * A rewind as it was made: to before a prompt, or by stopping a prompt that the agent had not begun on.
 * @typedef {object} Rewind
 * @property {string} rewoundFrom The first entry it took away, which is a prompt.
 * @property {string} lastPrompt The latest prompt that the transcript had then.
 */

/**
 * @param {unknown} raw — a transcript entry
 * @returns {Link}
 */
export function linkOf(raw) {
  if (!isRecord(raw)) return { uuid: undefined, parent: undefined, turn: false, time: undefined };
  const uuid = text(raw.uuid);
  const isCompaction = raw.type === 'system' && raw.subtype === 'compact_boundary';
  const parent = isCompaction ? compactedAt(raw) : text(raw.parentUuid);
  const content = isRecord(raw.message) ? raw.message.content : undefined;
  const toolResults = Array.isArray(content) && content.some((block) => isRecord(block) && block.type === 'tool_result');
  const time = typeof raw.timestamp === 'string' ? Date.parse(raw.timestamp) : Number.NaN;
  const turn = raw.type === 'user' && raw.isSidechain !== true && raw.isMeta !== true && !toolResults;
  const first = raw.parentUuid === null && !isCompaction ? { isFirst: /** @type {const} */ (true) } : {};
  const leaf = raw.type === 'last-prompt' && typeof raw.leafUuid === 'string' ? { leaf: raw.leafUuid } : {};
  return { uuid, parent, turn, time: Number.isFinite(time) ? time : undefined, ...first, ...leaf };
}

/**
 * Tells which entry the conversation stood at when it was compacted.
 * @param {Record<string, unknown>} mark The mark of the compaction.
 * @returns {string | undefined} Nothing for a summary "from here". It keeps the messages before the one it was asked at, and
 *   names the last of these alone.
 */
function compactedAt(mark) {
  const kept = isRecord(mark.compactMetadata) ? mark.compactMetadata.preservedSegment : undefined;
  if (!isRecord(kept)) return text(mark.logicalParentUuid);
  return kept.anchorUuid === mark.uuid ? undefined : text(kept.tailUuid);
}

/**
 * The text of a prompt entry as its user has it.
 * @param {unknown} raw
 * @returns {string | undefined}
 */
export function promptText(raw) {
  const written = writtenPrompt(raw);
  return written === undefined ? undefined : withoutPasteTags(written);
}

/**
 * The text of a prompt entry as it is written down: a string, or the text blocks beside its images.
 * @param {unknown} raw
 * @returns {string | undefined}
 */
export function writtenPrompt(raw) {
  const content = isRecord(raw) && isRecord(raw.message) ? raw.message.content : undefined;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const texts = content.flatMap((block) => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : []));
  return texts.length === 0 ? undefined : texts.join('\n');
}

/**
 * Finds the entries off the active branch: the branches that were rewound.
 * @param {readonly Link[]} links In the file's order.
 * @param {string | undefined} rewoundFrom The first entry of a branch that was rewound, while the transcript does not tell of
 *   that itself.
 * @returns {Set<string>}
 */
export function rewoundEntries(links, rewoundFrom) {
  const tree = treeOf(links);
  const path = pathOfLatestPrompt(tree);
  const holding = placesHoldingPrompts(tree);
  const isBegunOnPath = tree.links.some(({ isFirst }, at) => isFirst === true && path.has(at));
  /** @type {Set<string>} */
  const rewound = new Set();
  tree.links.forEach(({ uuid, parent, isFirst }, at) => {
    const above = tree.parents[at];
    const hangsOnPath = above === undefined ? isFirst === true && isBegunOnPath : path.has(above);
    // a branch without a prompt was not rewound: tools ran side by side, or a hook was done late
    const isBranch = hangsOnPath && !path.has(at) && holding.has(at);
    const followsRewound = parent !== undefined && rewound.has(parent);
    if (uuid !== undefined && (uuid === rewoundFrom || isBranch || followsRewound)) rewound.add(uuid);
  });
  return rewound;
}

/**
 * The entries that have an id, in the file's order, and for each the place of the one it follows. It has none if it follows
 * none, or one that does not stand before it in the file.
 * @typedef {{ links: readonly Link[], parents: readonly (number | undefined)[] }} Tree
 */

/** @param {readonly Link[]} all @returns {Tree} */
function treeOf(all) {
  /** Where each id was given last. Older Codex sessions give one to many records. @type {Map<string, number>} */
  const places = new Map();
  /** @type {Link[]} */
  const links = [];
  /** @type {(number | undefined)[]} */
  const parents = [];
  for (const link of all) {
    if (link.uuid === undefined) continue;
    const above = link.parent === undefined ? undefined : places.get(link.parent);
    const before = places.get(link.uuid);
    // a line written twice is one entry
    if (before !== undefined && parents[before] === above) continue;
    places.set(link.uuid, links.length);
    links.push(link);
    parents.push(above);
  }
  return { links, parents };
}

/**
 * Finds the latest prompt and all that it follows. An entry may not tell what it follows: the path goes on from the latest
 * prompt before it in the file then.
 * @param {Tree} tree
 * @returns {Set<number>} The places of the entries.
 */
function pathOfLatestPrompt({ links, parents }) {
  /** @param {number} end */
  const latestPromptBefore = (end) => {
    let at = end - 1;
    while (at >= 0 && links[at]?.turn !== true) at--;
    return at < 0 ? undefined : at;
  };
  /** @type {Set<number>} */
  const path = new Set();
  let at = latestPromptBefore(links.length);
  while (at !== undefined) {
    path.add(at);
    at = parents[at] ?? (links[at]?.isFirst === true ? undefined : latestPromptBefore(at));
  }
  return path;
}

/**
 * Finds the entries that are a prompt, or that a prompt follows.
 * @param {Tree} tree
 * @returns {Set<number>} Their places.
 */
function placesHoldingPrompts({ links, parents }) {
  /** @type {Set<number>} */
  const holding = new Set();
  for (let at = links.length - 1; at >= 0; at--) {
    if (links[at]?.turn === true) holding.add(at);
    const above = parents[at];
    if (above !== undefined && holding.has(at)) holding.add(above);
  }
  return holding;
}

/**
 * Gives the entries that still count. An entry without an id is no part of the conversation, and always counts: a title, a
 * prompt in the queue.
 * @template {{ link: Link }} One
 * @param {readonly One[]} entries
 * @param {ReadonlySet<string>} rewound The entries off the active branch.
 * @returns {One[]}
 */
export function withoutRewound(entries, rewound) {
  return entries.filter(({ link }) => link.uuid === undefined || !rewound.has(link.uuid));
}

/**
 * Gives the entries of a whole transcript that still count.
 * @param {Recorded} recorded
 * @returns {Entry[]}
 */
export function countedEntries({ entries, rewoundFrom }) {
  return withoutRewound(entries, rewoundEntries(entries.map(({ link }) => link), rewoundFrom));
}

/**
 * Follows a rewind that was made on a page, until the transcript tells more than the page. The next prompt does that. If it
 * was sent from beside the branch, it shows the fork. If it was sent from within the branch, the terminal was not rewound,
 * and the conversation went on there. Claude Code may also write down that it goes on from an entry of the branch: /resume of
 * the session that is open reads the transcript again, and has back what was rewound.
 *
 * The rewind stands only in a transcript that holds the prompt it was made after. A fork gets a transcript of its own with
 * its first rewind, and what was rewound is not in it. A transcript that is written anew may be without it for a moment: that
 * it is missing does not tell that the conversation went on.
 *
 * Each entry is looked at once. The transcript cache appends to one array while the generation stays. Another array starts
 * a new search, even with as many entries.
 * @param {Rewind} rewind
 * @param {number} entriesThen How many entries the transcript had when the session was rewound.
 * @returns {(entries: readonly { link: Link }[]) => 'missing' | 'standing' | 'over'} It tells how the rewind is in a transcript:
 *   missing, if the prompt it was made after is not there; over, once the transcript tells more.
 */
export function createPageRewind({ rewoundFrom, lastPrompt }, entriesThen) {
  // a weak map does not keep the entries of a file that the cache has let go of
  /** @type {WeakMap<readonly { link: Link }[], { count: number, phase: 'missing' | 'standing' | 'over', gone: Set<string> }>} */
  const positions = new WeakMap();
  return (entries) => {
    let position = positions.get(entries);
    if (!position || position.count > entries.length) {
      position = { count: 0, phase: 'missing', gone: new Set([rewoundFrom]) };
      positions.set(entries, position);
    }
    const { gone } = position;
    while (position.count < entries.length && position.phase !== 'over') {
      const isSince = position.count >= entriesThen;
      const { uuid, parent, turn, leaf } = entries[position.count++]?.link ?? {};
      if (uuid !== undefined && parent !== undefined && gone.has(parent)) gone.add(uuid);
      if (position.phase === 'missing') {
        if (uuid === lastPrompt) position.phase = 'standing';
      } else if (turn || (isSince && leaf !== undefined && gone.has(leaf))) position.phase = 'over';
    }
    return position.phase;
  };
}

/**
 * Finds the latest prompt the user sent.
 * @param {readonly Entry[]} entries
 * @returns {string | undefined} Its id. Nothing before the first prompt.
 */
export function latestPrompt(entries) {
  return entries.findLast(({ link }) => link.turn && link.uuid !== undefined)?.link.uuid;
}

/**
 * Finds the prompt that was stopped before Claude started on it, if it reached the transcript anyway. Claude Code put it
 * back into its box and no longer shows it in the conversation; the next prompt will point past it. It is the last prompt,
 * nothing answered it, and its words are those in the box.
 * @param {readonly Entry[]} entries
 * @param {string} text What came back into the box.
 * @returns {string | undefined} Its id.
 */
export function stoppedPrompt(entries, text) {
  const unanswered = unansweredPrompt(entries);
  return unanswered !== undefined && sameLetters(unanswered.text, text) ? unanswered.uuid : undefined;
}

/**
 * Finds the latest prompt if the agent wrote nothing after it. An agent stopped then had done nothing for the prompt yet.
 * @param {readonly Entry[]} entries
 * @returns {{ uuid: string, text: string } | undefined}
 */
export function unansweredPrompt(entries) {
  const at = entries.findLastIndex(({ link }) => link.turn);
  const uuid = entries[at]?.link.uuid;
  const text = promptText(entries[at]?.slim);
  const answered = entries.slice(at + 1).some(({ slim }) => slim?.type === 'assistant');
  return answered || text === undefined || uuid === undefined ? undefined : { uuid, text };
}

/**
 * The box and the transcript may space and break the same prompt differently.
 * @param {string} a
 * @param {string} b
 */
function sameLetters(a, b) {
  return asCompared(a).replace(/\s+/g, '') === asCompared(b).replace(/\s+/g, '');
}
