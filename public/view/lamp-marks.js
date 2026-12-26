// @ts-check
// The marks by which an agent's lamp is out or stays lit (model/lamps.js), the same on every device: its answer seen — its
// session or terminal opened in the page — and the agent kept lit to come back to. The viewer keeps them (viewer-store.js),
// told at once of a mark made here. The browser keeps the answers seen too: the lamps stay out as the page opens anew.
import { mergeSeen, parseMarks, sameMarks, withMark } from '../model/lamps.js';
import { isRecord } from '../model/narrow.js';
import { answerMs, tellViewer } from './ask-viewer.js';
import { createSharedValue } from './viewer-store.js';

/**
 * @typedef {ReadonlyMap<string, number>} Marks
 * @typedef {import('./viewer-store.js').SharedValue<Marks, import('../model/lamps.js').Mark>} LampMarks — the same object
 *   as long as the marks are the same
 */

const storageKey = 'viewer.seenPanes';

/**
 * The answers seen. Out of the viewer's reach a lamp is out here, and lights up elsewhere until its answer is seen there.
 * @param {(signal?: AbortSignal) => Promise<unknown>} ask — what the viewer answers of them, undefined for no answer
 * @param {Storage | undefined} storage — none where the browser keeps nothing
 * @returns {LampMarks}
 */
export function createSeenAnswers(ask, storage) {
  const seen = createMarks('/api/seen', { ask, initial: marksStored(storage), take: mergeSeen });
  seen.onChange((marks) => {
    try {
      storage?.setItem(storageKey, JSON.stringify([...marks]));
    } catch {
      // the browser keeps nothing now: the lamps stay out until a reload
    }
  });
  return seen;
}

/**
 * The agents kept lit to come back to.
 * @param {(signal?: AbortSignal) => Promise<unknown>} ask — as of the answers seen
 * @returns {LampMarks}
 */
export function createKeptLamps(ask) {
  return createMarks('/api/kept', { ask, initial: new Map(), take: (_, told) => told });
}

/**
 * @param {string} address — where the viewer is told of a mark
 * @param {{ ask: (signal?: AbortSignal) => Promise<unknown>, initial: Marks, take: (now: Marks, told: Marks) => Marks }} how — take: the marks
 *   there are once the viewer has told its own
 * @returns {LampMarks}
 */
function createMarks(address, { ask, initial, take }) {
  return createSharedValue({
    initial,
    ask,
    tell: ({ pane, count }) => tellViewer(address, { pane, count: count ?? null }, { withinMs: answerMs }),
    parse: (answer, now) => {
      // told of a mark, the viewer says no more than that it has it
      if (isRecord(answer) && answer.ok === true) return undefined;
      const marks = take(now, parseMarks(answer));
      return sameMarks(marks, now) ? now : marks;
    },
    apply: withMark,
    // read at once after a mark the viewer does not take, the answer open in the page would be marked anew, and so on
    isPolled: true,
  });
}

/**
 * @param {Storage | undefined} storage
 * @returns {Marks}
 */
function marksStored(storage) {
  try {
    /** @type {unknown} */
    const json = JSON.parse(storage?.getItem(storageKey) ?? '[]');
    return Array.isArray(json) ? new Map(json.filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'number')) : new Map();
  } catch {
    return new Map();
  }
}
