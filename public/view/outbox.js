// @ts-check
// The line of a session's prompts: those that left its box and are not known to be in its terminal, in the order they were sent.
// The browser keeps it, for the page opened after this one and for its other tabs to go on with. Any of them may tell the viewer
// of the prompt whose turn it is, as often as it takes: it types one once under its id (server/told-once.js). A prompt goes once
// the one it was sent behind is in the terminal; where that one did not go, it waits for the reader.
import { ways } from '../model/box-state.js';
import { isRecord, text } from '../model/narrow.js';
import { newId } from '../model/new-id.js';
import { createKeptList } from './kept-list.js';
import { recall } from './remembered.js';

/** @typedef {import('../model/box-state.js').Waiting} Waiting */
/** @typedef {Omit<Waiting, 'after'>} NewPrompt */
/** What becomes known of one in the line. @typedef {Partial<Pick<Waiting, 'refused' | 'told' | 'uploads' | 'picturesToCome'>>} Learned */

const notGoneBefore = 'The prompt before it did not go.';
/** Where the browser keeps the line of a session: under this and the session's id. */
const keyStart = 'viewer.prompts.';
/**
 * Where a page of an older version keeps a line of its own, open in another tab still for all that is known. It sends all that it finds
 * there as words alone, whatever else belongs to them: so nothing of this line is there, and what it puts there is taken into this one.
 */
const olderKeyStart = 'viewer.outbox.';

/**
 * @param {string} session
 * @param {{ onChange?: () => void }} [parts]
 */
export function createOutbox(session, { onChange = () => undefined } = {}) {
  const line = createKeptList(`${keyStart}${session}`, parseLine);
  const olderKey = `${olderKeyStart}${session}`;
  const older = createKeptList(olderKey, parseOlder);
  /** The line as it is now, with what a page of an older version has put in its own by then. */
  const all = () => {
    if (recall(olderKey) !== '') {
      older.change((left) => {
        line.change((here) => withOlder(here, left));
        return line.isKept() ? [] : left;
      });
    }
    return line.all();
  };
  /** @param {(all: readonly Waiting[]) => readonly Waiting[]} next */
  const change = (next) => {
    line.change(next);
    onChange();
  };
  /** @param {string} id @param {(one: Waiting) => Waiting} next */
  const changeOne = (id, next) => change((all) => all.map((one) => (one.id === id ? next(one) : one)));
  /** @param {string} id */
  const find = (id) => all().find((one) => one.id === id);
  /**
   * Nothing is typed any more under the id that one went by: it goes by another, and what was sent behind it goes after that.
   * @param {string} id
   * @param {string} [why] - it waits for the reader first
   * @returns {string} — its id from now on
   */
  const goesByAnotherId = (id, why) => {
    const another = newId();
    const behind = (/** @type {Waiting} */ one) => (one.after === id ? { ...one, after: another } : one);
    change((all) => all.map((one) => (one.id === id ? { ...one, id: another, told: undefined, refused: why } : behind(one))));
    return another;
  };

  return {
    all,
    find,
    isKept: line.isKept,
    /** The one whose turn it is. */
    next: () => all().find((one) => !isHeld(one) && one.after === undefined),
    /**
     * A prompt put in the line, before anything else is done with it, behind the last one there that goes by itself.
     * @param {NewPrompt} prompt
     * @param {string} [inField] - the id of the one on its way from this page's field: it goes by itself, though its pictures are to
     *   come yet
     */
    add: (prompt, inField) => change((all) => [...all, { ...prompt, after: all.findLast((one) => goesByItself(one, all, inField))?.id }]),
    /** @param {string} id @param {Learned} learned */
    put: (id, learned) => changeOne(id, (one) => ({ ...one, ...learned })),
    /** It is in the terminal. @param {string} id */
    leave: (id) => change((all) => all.filter((one) => one.id !== id)),
    /** It does not go, and is out of the line: what was sent behind it waits for the reader. @param {string} id */
    giveUp: (id) => change((all) => all.flatMap((one) => (one.id === id ? [] : [one.after === id ? { ...one, refused: notGoneBefore } : one]))),
    /**
     * The reader has one go that waited for them. Without the pictures that did not come it goes by another id: the page that they
     * go up from, if it is there still, is not to take it for its own.
     * @param {string} id
     */
    sendAgain(id) {
      const again = find(id)?.picturesToCome === true ? goesByAnotherId(id) : id;
      changeOne(again, (one) => ({ ...one, refused: undefined, picturesToCome: undefined, at: new Date().toISOString() }));
    },
    goesByAnotherId,
  };
}

/** Whether one waits for something else than its turn: for the reader, or for its pictures. @param {Waiting} one */
const isHeld = ({ refused, picturesToCome }) => refused !== undefined || picturesToCome === true;

/**
 * Whether one goes without the reader, now or in its turn.
 * @param {Waiting} one @param {readonly Waiting[]} line @param {string | undefined} inField
 * @returns {boolean}
 */
function goesByItself(one, line, inField) {
  if (one.id === inField) return true;
  const before = line.find(({ id }) => id === one.after);
  return !isHeld(one) && (before === undefined || goesByItself(before, line, inField));
}

/** @param {readonly unknown[]} kept @returns {readonly Waiting[]} */
function parseLine(kept) {
  /** @type {Waiting[]} */
  const line = [];
  for (const item of kept) {
    const one = parsePrompt(item);
    if (one === undefined) continue;
    const after = isRecord(item) ? text(item.after) : undefined;
    line.push({ ...one, after: line.some(({ id }) => id === after) ? after : undefined });
  }
  return line;
}

/**
 * What a page of an older version kept. It did not say whether the viewer was told of one: it may have been. One with no words was to
 * send the queue of the agent on, as it was then.
 * @param {readonly unknown[]} kept
 * @returns {readonly NewPrompt[]}
 */
function parseOlder(kept) {
  return kept.flatMap((item) => {
    const one = parsePrompt(item);
    return one === undefined || one.text.trim() === '' ? [] : [{ ...one, told: { lastInFeed: undefined } }];
  });
}

/**
 * A line with what a page of an older version left, behind what goes by itself there: each of those went after the one before it.
 * @param {readonly Waiting[]} line @param {readonly NewPrompt[]} left
 * @returns {readonly Waiting[]}
 */
function withOlder(line, left) {
  let after = line.findLast((one) => goesByItself(one, line, undefined))?.id;
  /** @type {Waiting[]} */
  const taken = [];
  for (const one of left) {
    if (line.some(({ id }) => id === one.id)) continue;
    taken.push({ ...one, after });
    after = one.id;
  }
  return [...line, ...taken];
}

/** @param {unknown} item @returns {NewPrompt | undefined} */
function parsePrompt(item) {
  if (!isRecord(item)) return undefined;
  const [id, words, at, refused] = [item.id, item.text, item.at, item.refused].map(text);
  if (id === undefined || words === undefined || at === undefined) return undefined;
  const { told, uploads, picturesToCome, how } = item;
  const postponed = isRecord(told) ? text(told.postponed) : undefined;
  return {
    id,
    text: words,
    at,
    how: howOf(how),
    ...(refused === undefined ? {} : { refused }),
    ...(isRecord(told) ? { told: { lastInFeed: text(told.lastInFeed), ...(postponed === undefined ? {} : { postponed }) } } : {}),
    ...(Array.isArray(uploads) ? { uploads: uploads.filter((name) => typeof name === 'string') } : {}),
    ...(picturesToCome === true ? { picturesToCome } : {}),
  };
}

/** @param {unknown} kept @returns {import('../model/box-state.js').How} */
function howOf(kept) {
  /** @type {Partial<Record<(typeof ways)[number], true>>} */
  const how = {};
  for (const way of ways) if (isRecord(kept) && kept[way] === true) how[way] = true;
  return how;
}

/** The sessions with prompts in their lines, as the browser has them: for the page to send those of sessions not open too. */
export function waitingSessions() {
  try {
    return Object.keys(localStorage).flatMap((key) => [keyStart, olderKeyStart].flatMap((start) => (key.startsWith(start) ? [key.slice(start.length)] : [])));
  } catch {
    return []; // the browser keeps nothing: what waits is held by the page of its session
  }
}
