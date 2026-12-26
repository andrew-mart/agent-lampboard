// @ts-check
// The active branch of a conversation. A transcript only grows: rewinding in Claude Code does not delete anything,
// the next prompt simply points (parentUuid) to the same entry as the rewound one did. Of several prompts sent from
// one point the last one counts; the earlier ones, with everything that grew from them, are no longer the conversation.
import { isRecord } from '../public/model/narrow.js';

/**
 * An entry's place in the conversation.
 * @typedef {object} Link
 * @property {string | undefined} uuid
 * @property {string | undefined} parent The entry it follows.
 * @property {boolean} turn The user sent it, and it is not a tool's result. Only such siblings mean a rewind.
 * @property {number | undefined} time When it was written, in ms, if it tells.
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
  const uuid = typeof raw.uuid === 'string' ? raw.uuid : undefined;
  const parent = typeof raw.parentUuid === 'string' ? raw.parentUuid : undefined;
  const content = isRecord(raw.message) ? raw.message.content : undefined;
  const toolResults = Array.isArray(content) && content.some((block) => isRecord(block) && block.type === 'tool_result');
  const time = typeof raw.timestamp === 'string' ? Date.parse(raw.timestamp) : Number.NaN;
  const turn = raw.type === 'user' && raw.isSidechain !== true && raw.isMeta !== true && !toolResults;
  const leaf = raw.type === 'last-prompt' && typeof raw.leafUuid === 'string' ? { leaf: raw.leafUuid } : {};
  return { uuid, parent, turn, time: Number.isFinite(time) ? time : undefined, ...leaf };
}

/**
 * The text of a prompt entry: a string, or the text blocks beside its images.
 * @param {unknown} raw
 * @returns {string | undefined}
 */
export function promptText(raw) {
  const content = isRecord(raw) && isRecord(raw.message) ? raw.message.content : undefined;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const texts = content.flatMap((block) => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : []));
  return texts.length === 0 ? undefined : texts.join('\n');
}

/**
 * Entries off the active branch: the rewound prompts and everything that grew from them.
 * @param {readonly Link[]} links — in file order
 * @param {string | undefined} rewoundFrom The first entry of a branch that was rewound, until the next prompt arrives and
 *   makes the fork visible in the transcript.
 * @returns {Set<string>}
 */
export function rewoundEntries(links, rewoundFrom) {
  /** @type {Map<string, string[]>} */
  const children = new Map();
  /** @type {Map<string, string[]>} */
  const turns = new Map();
  for (const { uuid, parent, turn } of links) {
    if (uuid === undefined || parent === undefined) continue;
    children.set(parent, [...(children.get(parent) ?? []), uuid]);
    if (turn) turns.set(parent, [...(turns.get(parent) ?? []), uuid]);
  }
  const roots = [...turns.values()].flatMap((siblings) => siblings.slice(0, -1));
  if (rewoundFrom !== undefined) roots.push(rewoundFrom);
  /** @type {Set<string>} */
  const hidden = new Set();
  for (const stack = roots; stack.length > 0; ) {
    const uuid = stack.pop();
    if (uuid === undefined || hidden.has(uuid)) continue;
    hidden.add(uuid);
    stack.push(...(children.get(uuid) ?? []));
  }
  return hidden;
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
 * its first rewind, and what was rewound is not in it.
 *
 * Each entry is looked at once. The transcript cache appends to one array while the generation stays. Another array starts
 * a new search, even with as many entries.
 * @param {Rewind} rewind
 * @param {number} entriesThen How many entries the transcript had when the session was rewound.
 * @returns {(entries: readonly { link: Link }[]) => string | undefined} It gives the first entry taken away while the rewind
 *   stands.
 */
export function createPageRewind({ rewoundFrom, lastPrompt }, entriesThen) {
  // a weak map does not keep the entries of a file that the cache has let go of
  /** @type {WeakMap<readonly { link: Link }[], { count: number, phase: 'before' | 'standing' | 'past', gone: Set<string> }>} */
  const positions = new WeakMap();
  return (entries) => {
    let position = positions.get(entries);
    if (!position || position.count > entries.length) {
      position = { count: 0, phase: 'before', gone: new Set([rewoundFrom]) };
      positions.set(entries, position);
    }
    const { gone } = position;
    while (position.count < entries.length && position.phase !== 'past') {
      const isSince = position.count >= entriesThen;
      const { uuid, parent, turn, leaf } = entries[position.count++]?.link ?? {};
      if (uuid !== undefined && parent !== undefined && gone.has(parent)) gone.add(uuid);
      if (position.phase === 'before') {
        if (uuid === lastPrompt) position.phase = 'standing';
      } else if (turn || (isSince && leaf !== undefined && gone.has(leaf))) position.phase = 'past';
    }
    return position.phase === 'standing' ? rewoundFrom : undefined;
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
  return unanswered !== undefined && sameWords(unanswered.text, text) ? unanswered.uuid : undefined;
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
function sameWords(a, b) {
  return a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
}
