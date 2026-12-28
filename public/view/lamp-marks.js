// @ts-check
// The marks by which an agent's lamp is out or stays lit (model/lamps.js), the same on every device: its answer seen — its
// session or terminal opened in the page — and the agent kept lit to come back to. The viewer keeps them, told at once of a
// mark made here, and tells all it has with each look at herdr. The browser keeps the answers seen too: the lamps stay out as
// the page opens anew.
import { mergeSeen, parseMarks, sameMarks, withMark } from '../model/lamps.js';
import { answerMs, isToCome, refusalIn, tellViewer } from './ask-viewer.js';
import { revalidatedPoll } from './revalidated-polls.js';

/**
 * @typedef {import('../model/lamps.js').Mark} Mark
 * @typedef {ReadonlyMap<string, number>} Marks
 */

/**
 * @typedef {object} LampMarks
 * @property {() => Marks} now — the same object as long as the marks are the same
 * @property {(mark: Mark) => void} change — made here at once, and told to the viewer
 * @property {(patience: import('./ask-viewer.js').Patience) => Promise<void>} look — asks the viewer for those it has, and
 *   tells it again of those it did not answer, or failed at
 * @property {(listener: (marks: Marks) => void) => void} onChange — the listener called with them each time they are others
 */

const storageKey = 'viewer.seenPanes';

/**
 * The answers seen. Out of the viewer's reach a lamp goes out here at once, and elsewhere once the viewer is back.
 * @param {Storage | undefined} storage — none where the browser keeps nothing
 * @returns {LampMarks}
 */
export function createSeenAnswers(storage) {
  const seen = createMarks('/api/seen', { initial: marksStored(storage), take: mergeSeen });
  seen.onChange((marks) => {
    try {
      storage?.setItem(storageKey, JSON.stringify([...marks]));
    } catch {
      // the browser keeps nothing now: the lamps stay out until a reload
    }
  });
  return seen;
}

/** The agents kept lit to come back to. @returns {LampMarks} */
export function createKeptLamps() {
  return createMarks('/api/kept', { initial: new Map(), take: (_, told) => told });
}

/**
 * Marks, with one rule: one made here stands until the viewer tells those it has, asked once it had answered that one. Told of
 * a mark, it says no more than that it has it, or does not take it.
 * @param {string} address — the viewer tells its marks there, and is told of one made
 * @param {{ initial: Marks, take: (now: Marks, told: Marks) => Marks }} how — take: the marks there are once the viewer has
 *   told its own
 * @returns {LampMarks}
 */
function createMarks(address, { initial, take }) {
  const ask = revalidatedPoll(address, parseMarks);
  let marks = initial;
  /** Those made here that stand over what the viewer tells, the latest for each agent; isAnswered: told, and answered. */
  /** @type {readonly { mark: Mark, isAnswered: boolean }[]} */
  let made = [];
  /** @type {((marks: Marks) => void)[]} */
  const listeners = [];
  /** @param {Marks} next */
  const show = (next) => {
    if (sameMarks(next, marks)) return;
    marks = next;
    for (const listener of listeners) listener(marks);
  };

  let isTelling = false;
  /** Tells those not answered yet, one after another: of two for one agent the later is to last. */
  const tellMade = async () => {
    const next = made.find(({ isAnswered }) => !isAnswered);
    if (isTelling || next === undefined) return;
    isTelling = true;
    const { pane, count } = next.mark;
    const refusal = refusalIn(await tellViewer(address, { pane, count: count ?? null }, { withinMs: answerMs }));
    isTelling = false;
    // out of reach, or failing at it: told again with the next look
    if (isToCome(refusal)) return;
    made = made.map((one) => (one === next ? { ...one, isAnswered: true } : one));
    await tellMade();
  };

  return {
    now: () => marks,
    change(mark) {
      made = [...made.filter((one) => one.mark.pane !== mark.pane), { mark, isAnswered: false }];
      show(withMark(marks, mark));
      void tellMade();
    },
    async look(patience) {
      void tellMade();
      // what the viewer has answered by now is in what it tells next, or it does not keep it
      const answered = made.filter(({ isAnswered }) => isAnswered);
      const told = await ask(patience);
      if (told === undefined) return;
      made = made.filter((one) => !answered.includes(one));
      show(made.reduce((all, { mark }) => withMark(all, mark), take(marks, told)));
    },
    onChange: (listener) => void listeners.push(listener),
  };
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
