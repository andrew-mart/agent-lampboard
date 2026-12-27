// @ts-check
// Claude Code reads a long prompt from its terminal a kilobyte at a time and, on Windows, now and then drops one read:
// the prompt it works on lacks a piece, and nothing says so. agy takes a prompt pasted, and none was seen lost so, but
// is watched alike. After a prompt goes into an agent's terminal, what the agent writes down is read till the prompt
// comes; written with a piece gone, the agent is stopped at once — as the page's Stop does: Claude Code, not begun on
// it, gives the prompt back to its box and the box is emptied — and the prompt is held whole for a page to put back
// into its box, whichever page opens the session first.
import { randomUUID } from 'node:crypto';
import { oneSpaced, promptCut } from '../public/model/composer.js';
import { count, isRecord, recordOf, text as textOf } from '../public/model/narrow.js';
import { createStateFile } from './state-file.js';

/** How much of its terminal Claude Code reads at a time: a prompt no longer comes in one read — whole, or not at all. */
const readBytes = 1024;
/** @param {string} text */
const comesInPieces = (text) => Buffer.byteLength(text) > readBytes;

/**
 * @typedef {import('../public/model/composer.js').PromptCut} PromptCut
 * @typedef {{ id: string, text: string, cut: PromptCut }} HeldCut — the prompt as the page sent it, and what the agent lost of it.
 *   id: its own, for the same words may come cut short once more
 * @typedef {{ text: string, until: number }} Awaited — a prompt as it went into the terminal, not written down yet; until: it is
 *   looked for no longer
 */

/**
 * @template Mark
 * @param {object} deps
 * @param {(session: string, mark: Mark) => Promise<{ prompts: readonly string[], mark: Mark }>} deps.written - the prompts the
 *   session's transcript wrote down past a mark, and the mark after them
 * @param {(session: string, one: Omit<HeldCut, 'id'>) => Promise<void>} deps.hold - one that came cut short, for a page to put back
 * @param {(session: string) => Promise<unknown>} deps.stop - Claude stopped, as the page's Stop does
 * @param {(ms: number) => Promise<void>} deps.wait
 * @param {() => number} deps.now
 * @param {number} deps.pollMs - how often the transcript is read
 * @param {number} deps.giveUpMs - how long a prompt is waited for: Claude Code writes one it queued only once it takes it
 */
export function createCutWatch({ written, hold, stop, wait, now, pollMs, giveUpMs }) {
  /** The prompts looked for, of each session that is read now, in the order they were sent. @type {Map<string, readonly Awaited[]>} */
  const awaited = new Map();
  /** @param {string} session */
  const isToRead = (session) => awaited.get(session)?.some(({ text, until }) => comesInPieces(text) && now() < until) === true;

  /**
   * What the session has written down: one of the prompts looked for, whole or with a piece gone, or another one, typed in its terminal.
   * @param {string} session
   * @param {string} prompt
   */
  const hear = async (session, prompt) => {
    const all = awaited.get(session) ?? [];
    /** @param {Awaited} found */
    const lookForOthers = (found) => awaited.set(session, all.filter((one) => one !== found));
    const whole = all.find(({ text }) => oneSpaced(text) === oneSpaced(prompt));
    if (whole !== undefined) return void lookForOthers(whole);
    for (const one of all) {
      const cut = comesInPieces(one.text) ? promptCut(one.text, prompt) : undefined;
      if (cut === undefined) continue;
      lookForOthers(one);
      await hold(session, { text: one.text, cut });
      await stop(session);
      return;
    }
  };

  return {
    /**
     * Looks for a prompt in what the session writes down, until it is there, the agent has given it back, or it is given up. One that comes
     * in a single read is looked for along with others alone: it comes whole, and is not to be taken for one of them with a piece gone.
     * It is called before the prompt goes: what is written down is read all the while for another one that is looked for.
     * @param {string} session
     * @param {string} text — the prompt as it goes into the terminal
     * @param {Mark} mark — where the transcript stands before that
     */
    async watch(session, text, mark) {
      const others = awaited.get(session);
      if (others === undefined && !comesInPieces(text)) return;
      awaited.set(session, [...(others ?? []), { text, until: now() + giveUpMs }]);
      // the session is read already
      if (others !== undefined) return;
      let at = mark;
      try {
        while (isToRead(session)) {
          const read = await written(session, at);
          at = read.mark;
          for (const prompt of read.prompts) await hear(session, prompt);
          await wait(pollMs);
        }
      } finally {
        awaited.delete(session);
      }
    },
    /**
     * The prompt did not go: it is looked for no more. One of the same words that went before it still is.
     * @param {string} session
     * @param {string} text — as it was to go
     */
    notSent(session, text) {
      const all = awaited.get(session) ?? [];
      const at = all.findLastIndex((one) => one.text === text);
      if (at !== -1) awaited.set(session, all.toSpliced(at, 1));
    },
    /**
     * The agent gave these words back before it wrote them down, one prompt or several together: they are looked for no more. What is sent
     * next may be made of them, and is another prompt.
     * @param {string} session
     * @param {string} words
     */
    givenBack(session, words) {
      const others = awaited.get(session)?.filter(({ text }) => !oneSpaced(words).includes(oneSpaced(text)));
      if (others !== undefined) awaited.set(session, others);
    },
  };
}

/**
 * The prompts that came cut short, each held whole until a page has put it back into its box. They are kept in a file, for the viewer may
 * be started anew before the session is opened: its agent was stopped, and nobody else has the words. What cannot be written there is
 * held as long as the viewer runs.
 * @param {string} file
 * @param {{ startsOver: boolean }} kind — is told in state-file.js
 */
export function createHeldCuts(file, { startsOver }) {
  /** Of each session the earliest first. @type {import('./state-file.js').StateFile<Readonly<Record<string, readonly HeldCut[]>>>} */
  const written = createStateFile(file, { what: 'prompts cut short', empty: {}, parse: (json) => recordOf(json, parseHeldCuts), startsOver });
  /** Of a session with one that could not be written down, all. @type {Map<string, readonly HeldCut[]>} */
  const unwritten = new Map();
  /** @param {string} session */
  const heldOf = async (session) => unwritten.get(session) ?? (await written.tryRead())[session] ?? [];
  /** @param {string} session @param {(held: readonly HeldCut[]) => readonly HeldCut[]} next */
  const change = async (session, next) => {
    const all = await written.tryChange(({ [session]: held = [], ...others }) => {
      const left = next(unwritten.get(session) ?? held);
      return left.length === 0 ? others : { ...others, [session]: left };
    });
    if (all === undefined) unwritten.set(session, next(await heldOf(session)));
    else unwritten.delete(session);
  };
  return {
    /** @param {string} session @param {Omit<HeldCut, 'id'>} one */
    hold: (session, one) => change(session, (held) => [...held, { id: randomUUID(), ...one }]),
    /** The one to be put back next: the earliest. @param {string} session @returns {Promise<HeldCut | undefined>} */
    first: async (session) => (await heldOf(session))[0],
    /** One that a page has put back: no other page puts it there again. @param {string} session @param {string | undefined} id */
    take: (session, id) => change(session, (held) => held.filter((one) => one.id !== id)),
  };
}

/** @param {unknown} json @returns {readonly HeldCut[] | undefined} */
function parseHeldCuts(json) {
  return Array.isArray(json) ? json.flatMap((one) => parseHeldCut(one) ?? []) : undefined;
}

/** @param {unknown} json @returns {HeldCut | undefined} */
function parseHeldCut(json) {
  if (!isRecord(json) || !isRecord(json.cut)) return undefined;
  const [id, text, after, lost] = [textOf(json.id), textOf(json.text), textOf(json.cut.after), count(json.cut.lost)];
  return id === undefined || text === undefined || after === undefined || lost === undefined ? undefined : { id, text, cut: { lost, after } };
}
