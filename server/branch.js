// @ts-check
// The active branch of a conversation. A transcript only grows: rewinding in Claude Code does not delete anything,
// the next prompt simply points (parentUuid) to the same entry as the rewound one did. Of several prompts sent from
// one point the last one counts; the earlier ones, with everything that grew from them, are no longer the conversation.
import { isRecord } from '../public/model/narrow.js';

/**
 * turn — a message the user sent (not a tool result): only such siblings mean a rewind; time — when it was written, in
 * ms: none for an entry that does not tell.
 * @typedef {{ uuid: string | undefined, parent: string | undefined, turn: boolean, time: number | undefined }} Link
 * @typedef {{ prompt: string, lastPrompt: string }} RewindMark — the prompt the page took back — rewound the session
 *   to, or stopped before Claude started on it — and the latest prompt the transcript had then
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
  return { uuid, parent, turn: raw.type === 'user' && raw.isSidechain !== true && raw.isMeta !== true && !toolResults, time: Number.isFinite(time) ? time : undefined };
}

/**
 * The text of a prompt entry: a string, or the text blocks beside its images.
 * @param {Record<string, unknown>} raw
 * @returns {string | undefined}
 */
export function promptText(raw) {
  const content = isRecord(raw.message) ? raw.message.content : undefined;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const texts = content.flatMap((block) => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : []));
  return texts.length === 0 ? undefined : texts.join('\n');
}

/**
 * Entries off the active branch: the rewound prompts and everything that grew from them.
 * @param {readonly Link[]} links — in file order
 * @param {string | undefined} rewoundAt — a prompt this page rewound to before: hidden at once, before the next prompt
 *   arrives and makes the fork visible in the transcript
 * @returns {Set<string>}
 */
export function rewoundEntries(links, rewoundAt) {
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
  if (rewoundAt !== undefined) roots.push(rewoundAt);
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
 * The prompt the page took back, while the page alone is to hide it with all that grew from it: until a prompt comes
 * after the latest one there was then. One sent from beside it shows the fork in the transcript, which hides the branch
 * itself; one sent from within its branch means the terminal did not take it back — the conversation went on there.
 * The transcript cache appends to one array per generation. A different array starts a new search, even
 * if it has exactly as many entries. Keep no reference to a file after the cache lets it go.
 */
export function createPageRewind() {
  /** @typedef {readonly { link: Link }[]} Entries */
  /** @type {WeakMap<Entries, { lastPrompt: string, count: number, phase: 'waiting' | 'standing' | 'past' }>} */
  const positions = new WeakMap();
  /** @param {Entries} entries @param {RewindMark} mark */
  return (entries, mark) => {
    let position = positions.get(entries);
    if (!position || position.lastPrompt !== mark.lastPrompt || position.count > entries.length) {
      position = { lastPrompt: mark.lastPrompt, count: 0, phase: 'waiting' };
      positions.set(entries, position);
    }
    while (position.count < entries.length && position.phase !== 'past') {
      const link = entries[position.count++]?.link;
      if (position.phase === 'waiting') {
        if (link?.uuid === mark.lastPrompt) position.phase = 'standing';
      } else if (link?.turn) position.phase = 'past';
    }
    return position.phase === 'past' ? undefined : mark.prompt;
  };
}

/**
 * The latest prompt the user sent, of the transcript's entries.
 * @param {readonly unknown[]} records — in file order
 * @returns {string | undefined} — its uuid; none before the first
 */
export function latestPrompt(records) {
  return records.map(linkOf).findLast((link) => link.turn)?.uuid;
}

/**
 * The prompt Claude Code took back into its box when the turn was stopped before Claude started on it — if it reached
 * the transcript anyway. The terminal no longer shows it in the conversation; the next prompt will point past it.
 * It is the last prompt, nothing answered it, and its words are the ones that came back.
 * @param {readonly unknown[]} records — the transcript entries in file order
 * @param {string} text — what came back into the box
 * @returns {string | undefined} — its uuid
 */
export function takenBackPrompt(records, text) {
  const unanswered = unansweredPrompt(records);
  return unanswered !== undefined && sameWords(unanswered.text, text) ? unanswered.uuid : undefined;
}

/**
 * The latest prompt, if nothing of the model's came after it: the agent stopped had done nothing for it yet.
 * @param {readonly unknown[]} records — the transcript entries in file order
 * @returns {{ uuid: string, text: string } | undefined}
 */
export function unansweredPrompt(records) {
  const at = records.findLastIndex((raw) => linkOf(raw).turn);
  const last = records[at];
  if (!isRecord(last)) return undefined;
  const answered = records.slice(at + 1).some((raw) => isRecord(raw) && raw.type === 'assistant');
  const text = promptText(last);
  const { uuid } = linkOf(last);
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
