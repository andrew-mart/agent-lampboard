// @ts-check
// Which Codex thread runs in which herdr pane. Codex keeps no record of its processes as Claude Code does; what it does
// keep: a lock on each thread it has open, the thread's folder, and the thread's name — which it also puts in its
// terminal's title.
import { access, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord, text } from '../public/model/narrow.js';
import { squash } from './agent-terminal.js';
import { isBoxLine } from './codex-screen.js';
import { folderKey } from './folders.js';

/**
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {{ id: string, cwd: string | undefined, name: string | undefined, activeAt: number | undefined, completedAt?: number, side?: string }} LiveThread — a
 *   Codex thread open now, a person's (not a subagent's): its folder, the name Codex gave it, when it was last active —
 *   no folder, and no time, for a thread whose session file Codex has not written yet: it writes it with the thread's
 *   first message; side — of a side conversation (/btw), the thread it forks, beside which it runs in the same pane
 */

/** What Codex has ahead of its terminal's title while it asks something, its mark going on and off each second. */
const askingMark = /^\[ [!.] \] Action Required(?: \| |$)/;

/** A Codex pane's title as its thread gives it, whether Codex asks something or not. @param {string | undefined} title */
const threadTitle = (title) => title?.replace(askingMark, '');

/** How much earlier than its start a thread of Codex started from the page may be made: the clocks are the same. */
const startSlackMs = 2000;

/**
 * When a thread was made, as its id tells: Codex's are UUIDs of version 7, the time in ms their first 48 bits; none for
 * an id of another kind.
 * @param {string} id
 * @returns {number | undefined}
 */
function madeAt(id) {
  const hex = id.replaceAll('-', '');
  return /^[0-9a-f]{12}7/i.test(hex) ? Number.parseInt(hex.slice(0, 12), 16) : undefined;
}

/**
 * The threads the Codex panes run. First, in a pane's folder, the thread its title names. Several may have that name, as a fork has
 * that of the thread it goes on from: one that another pane of this name was seen to run, or was started to resume, is there; of
 * several left the one told to be in front. Then of a folder's panes and threads left one pane runs the one thread with no name;
 * then a pane Codex was started in from the page runs the first thread not written yet — Codex opened, nothing sent in it, its
 * folder unknown — made after it started, the panes taken in the order they were started; last, the one pane left with none runs
 * the one thread not written yet. Panes that cannot be told apart are left out — a terminal, not a feed. A side conversation runs
 * in the pane of the thread it forks: no pane is its own.
 * @param {readonly Pane[]} panes
 * @param {readonly LiveThread[]} open — the threads open now
 * @param {{ started?: ReadonlyMap<string, number>, resumed?: ReadonlyMap<string, string>, history?: import('../public/model/history.js').History, inFront?: ReadonlyMap<string, string> }} [known] -
 *   by pane id: started — when the page started Codex in a pane, ms; resumed — the thread the Codex in a pane was started
 *   to resume; inFront — the thread its terminal shows (threadInFront), asked for a doubtful pane; history — where each
 *   thread was seen last
 * @returns {{ sessions: Map<string, string>, doubtful: readonly { pane: Pane, threads: readonly LiveThread[] }[] }} — sessions: thread
 *   ids by pane id; doubtful: the panes that may show any of several threads of one name
 */
export function codexPanes(panes, open, { started = new Map(), resumed = new Map(), history = {}, inFront = new Map() } = {}) {
  const threads = open.filter((thread) => thread.side === undefined);
  const codexOnes = panes.filter((pane) => pane.agent === 'codex');
  /** @type {Map<string, string>} */
  const found = new Map();
  const taken = new Set();
  /** @param {string} folder */
  const left = (folder) => threads.filter((thread) => !taken.has(thread.id) && thread.cwd !== undefined && folderKey(thread.cwd) === folder);
  /** Those with a name whose file was not there yet when it was looked for: a fork has one from the first. */
  const unplaced = () => threads.filter((thread) => !taken.has(thread.id) && thread.cwd === undefined && thread.name !== undefined);
  const byFolder = groupBy(
    codexOnes.flatMap((pane) => (pane.cwd === undefined ? [] : [{ pane, folder: folderKey(pane.cwd) }])),
    ({ folder }) => folder,
  );
  /** @param {LiveThread} thread @param {Pane} pane */
  const wasSeenIn = (thread, pane) => pane.terminal !== undefined && history[thread.id]?.terminal === pane.terminal;
  /**
   * The threads a pane's title names, by the longest name it holds: a name may be part of another. Codex titles its terminal
   * by the thread its keys go to: a side conversation's name tells the thread it forks.
   * @param {Pane} pane
   * @returns {readonly LiveThread[]}
   */
  const namedBy = (pane) => {
    const title = threadTitle(pane.title);
    const here = [...(pane.cwd === undefined ? [] : left(folderKey(pane.cwd))), ...unplaced()];
    const named = [...here, ...open.filter((thread) => thread.side !== undefined)].filter((thread) => thread.name !== undefined && title?.includes(thread.name) === true);
    const longest = Math.max(...named.map((thread) => thread.name?.length ?? 0));
    const ids = named.filter((thread) => thread.name?.length === longest).map((thread) => thread.side ?? thread.id);
    const inFolder = here.filter((thread) => ids.includes(thread.id));
    if (inFolder.length > 0) return inFolder;
    // Codex can enter a worktree while herdr still reports the shell's original directory: the whole name tells there, of a
    // thread seen in this terminal before
    const elsewhere = threads.filter((thread) => !taken.has(thread.id) && thread.cwd !== undefined && thread.name !== undefined && (title === thread.name || title?.startsWith(`${thread.name} | `) === true));
    return elsewhere.some((thread) => wasSeenIn(thread, pane)) ? elsewhere : [];
  };
  /** @param {LiveThread} thread @param {Pane} pane */
  const isKnownIn = (thread, pane) => wasSeenIn(thread, pane) || resumed.get(pane.paneId) === thread.id;
  /** @param {LiveThread} thread @param {Pane} pane */
  const isElsewhere = (thread, pane) => !isKnownIn(thread, pane) && codexOnes.some((other) => !found.has(other.paneId) && isKnownIn(thread, other) && namedBy(other).includes(thread));

  /** @type {{ pane: Pane, threads: readonly LiveThread[] }[]} */
  let doubtful = [];
  // each pane told leaves the others less to choose from
  for (let before = -1; before < found.size; ) {
    before = found.size;
    doubtful = [];
    for (const pane of codexOnes.filter(({ paneId }) => !found.has(paneId))) {
      const possible = namedBy(pane).filter((thread) => !isElsewhere(thread, pane));
      const shown = inFront.get(pane.paneId);
      const [only, ...others] = shown === undefined ? possible : possible.filter(({ id }) => id === shown);
      const runs = others.length === 0 ? only : undefined;
      if (runs === undefined && possible.length > 0) doubtful.push({ pane, threads: possible });
      if (runs === undefined) continue;
      found.set(pane.paneId, runs.id);
      taken.add(runs.id);
    }
  }
  const inDoubt = new Set(doubtful.map(({ pane }) => pane.paneId));
  /** Whether nothing tells yet what a pane runs. @param {Pane} pane */
  const isLeft = (pane) => pane.agent === 'codex' && !found.has(pane.paneId) && !inDoubt.has(pane.paneId);
  for (const [folder, there] of byFolder) {
    // the one pane left runs the one thread left only when it has no name: a named one would show it in the title
    const unnamed = there.filter(({ pane }) => isLeft(pane));
    const free = left(folder).filter((thread) => thread.name === undefined);
    const [last] = unnamed;
    const [thread] = free;
    if (unnamed.length === 1 && free.length === 1 && last !== undefined && thread !== undefined) found.set(last.pane.paneId, thread.id);
  }
  // A viewer restart loses launch times. The terminal id survives it, unlike a reusable pane number.
  for (const pane of panes) {
    if (!isLeft(pane) || started.has(pane.paneId)) continue;
    const matches = threads.filter((thread) => thread.cwd === undefined && !taken.has(thread.id) && wasSeenIn(thread, pane));
    const [match] = matches;
    if (matches.length !== 1 || match === undefined) continue;
    found.set(pane.paneId, match.id);
    taken.add(match.id);
  }
  // Codex started from the page: the first thread not written yet made after its start, the earliest started first
  const startedHere = panes.flatMap((pane) => {
    const at = started.get(pane.paneId);
    return isLeft(pane) && at !== undefined ? [{ pane, at }] : [];
  });
  for (const { pane, at } of startedHere.sort((a, b) => a.at - b.at)) {
    const [first] = threads
      .flatMap((thread) => {
        const made = madeAt(thread.id);
        return thread.cwd === undefined && !taken.has(thread.id) && made !== undefined && made >= at - startSlackMs ? [{ thread, made }] : [];
      })
      .sort((a, b) => a.made - b.made);
    if (first === undefined) continue;
    found.set(pane.paneId, first.thread.id);
    taken.add(first.thread.id);
  }
  const panesLeft = panes.filter(isLeft);
  const unwritten = threads.filter((thread) => thread.cwd === undefined && !taken.has(thread.id));
  const [pane] = panesLeft;
  const [fresh] = unwritten;
  if (panesLeft.length === 1 && unwritten.length === 1 && pane !== undefined && fresh !== undefined) found.set(pane.paneId, fresh.id);
  return { sessions: found, doubtful };
}

/**
 * What was said in Codex's threads, as their files have it.
 * @typedef {object} CodexPrompts
 * @property {(thread: string) => Promise<string | undefined>} last — none where it is not known
 * @property {(thread: string, isIt: (prompt: string) => boolean) => Promise<boolean>} has
 */

/**
 * Which of several threads a Codex terminal shows. Codex empties it as it goes over to another thread, and shows that one's
 * conversation there: its last prompt is the last one of the thread in front.
 * @param {string} text — what the terminal held lately, lines scrolled off its screen included
 * @param {readonly LiveThread[]} threads
 * @param {CodexPrompts} prompts
 * @returns {Promise<string | undefined>} — none: it cannot be told
 */
export async function threadInFront(text, threads, prompts) {
  const end = conversationEnd(text);
  const known = await Promise.all(threads.map(async ({ id }) => ({ id, last: await prompts.last(id) })));
  // one that is not known may be it
  if (end === undefined || known.some(({ last }) => last === undefined)) return undefined;
  const isIt = (/** @type {string | undefined} */ prompt) => prompt !== undefined && squash(prompt) === end.prompt;
  /** @type {typeof known} */
  const fitting = [];
  // a rewind is not written down until the next prompt: the file of the thread in front goes on past the prompt shown
  for (const thread of known) if (end.isRewound ? !isIt(thread.last) && (await prompts.has(thread.id, isIt)) : isIt(thread.last)) fitting.push(thread);
  if (fitting.length < 2) return fitting[0]?.id;
  // a fork nobody has written in yet has the last prompt of the thread it goes on from
  return end.isNewFork ? fitting.toSorted((a, b) => (madeAt(a.id) ?? 0) - (madeAt(b.id) ?? 0)).at(-1)?.id : undefined;
}

/**
 * How the conversation in a Codex terminal ends: its last prompt, and what Codex says of the thread under it.
 * @param {string} text
 * @returns {{ prompt: string, isNewFork: boolean, isRewound: boolean } | undefined} — prompt: squashed; none: it shows none
 */
function conversationEnd(text) {
  const lines = text.split('\n');
  // the last line marked so is its prompt box, or the answer chosen in the box's place
  const at = lines.flatMap((line, index) => (isBoxLine(line) ? [index] : [])).at(-2);
  if (at === undefined) return undefined;
  const under = lines.slice(at + 1);
  const further = under.slice(0, under.findIndex((line) => /^\S/.test(line)));
  return {
    prompt: squash([lines[at]?.slice(1), ...further].join('')),
    isNewFork: under.some((line) => line.startsWith('• Fork created')),
    isRewound: under.some((line) => line.startsWith('• Conversation reverted')),
  };
}

/**
 * Codex's threads open now, from its home: the lock it holds on each (thread-writer-locks/<id>.lock) — the file stays
 * once the thread is closed, held by no one — the name it gave each (session_index.jsonl, the last one written), each
 * one's folder and who runs it from the session list.
 * @param {{ home: string, summaryOf: (id: string) => Promise<{ cwd: string | undefined, kind: 'interactive' | 'sdk', activeAt: number, completedAt?: number, side?: string } | undefined>, held: (lock: string) => Promise<boolean> }} deps
 *   home — CODEX_HOME; summaryOf — a Codex session's, from the session list: none for one not found; held — whether a
 *   lock file is held now (lockHeld)
 */
export function createCodexThreads({ home, summaryOf, held }) {
  return {
    /** @returns {Promise<readonly LiveThread[]>} */
    async open() {
      const dir = join(home, 'thread-writer-locks');
      const locks = await readdir(dir).catch(() => []);
      const named = locks.flatMap((name) => (name.endsWith('.lock') && !name.startsWith('.') ? [name.slice(0, -'.lock'.length)] : []));
      const ids = (await Promise.all(named.map(async (id) => ((await held(join(dir, `${id}.lock`))) ? [id] : [])))).flat();
      if (ids.length === 0) return [];
      const names = await threadNames(join(home, 'session_index.jsonl'));
      const found = await Promise.all(
        ids.map(async (id) => {
          const summary = await summaryOf(id);
          // no session file yet: the thread opened, its first message not sent
          if (summary === undefined) return [{ id, cwd: undefined, name: names.get(id), activeAt: undefined }];
          return summary.kind === 'interactive' && summary.cwd !== undefined ? [{ id, cwd: summary.cwd, name: names.get(id), activeAt: summary.activeAt, ...(summary.completedAt === undefined ? {} : { completedAt: summary.completedAt }), ...(summary.side === undefined ? {} : { side: summary.side }) }] : [];
        }),
      );
      return found.flat();
    },
    /**
     * Whether Codex holds a thread open now, its session's file written yet or not: the thread's lock is there, held.
     * @param {string} id
     * @returns {Promise<boolean>}
     */
    async holds(id) {
      const lock = join(home, 'thread-writer-locks', `${id}.lock`);
      const there = await access(lock).then(
        () => true,
        () => false,
      );
      return there && (await held(lock));
    },
  };
}

/**
 * Whether Codex holds a thread's lock now: on Windows a held lock cannot be read; elsewhere a lock binds only those who
 * ask for it, and the file is taken for held.
 * @param {string} lock — its file
 * @returns {Promise<boolean>}
 */
export async function lockHeld(lock) {
  if (process.platform !== 'win32') return true;
  return readFile(lock).then(
    () => false,
    (error) => error instanceof Error && 'code' in error && error.code === 'EBUSY',
  );
}

/**
 * The names Codex gave its threads: it writes a line each time it names one, the last one stands. No file: none named.
 * @param {string} file — session_index.jsonl
 * @returns {Promise<Map<string, string>>}
 */
async function threadNames(file) {
  const content = await readFile(file, 'utf8').catch(() => '');
  /** @type {Map<string, string>} */
  const names = new Map();
  for (const line of content.split('\n')) {
    const entry = parsed(line);
    const id = isRecord(entry) ? text(entry.id) : undefined;
    const name = isRecord(entry) ? text(entry.thread_name) : undefined;
    if (id !== undefined && name !== undefined) names.set(id, name);
  }
  return names;
}

/**
 * @param {string} line
 * @returns {unknown}
 */
function parsed(line) {
  try {
    return JSON.parse(line);
  } catch {
    return undefined; // an empty line, or one being written
  }
}

/**
 * @template T
 * @param {readonly T[]} items
 * @param {(item: T) => string} keyOf
 * @returns {Map<string, T[]>}
 */
function groupBy(items, keyOf) {
  /** @type {Map<string, T[]>} */
  const groups = new Map();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}
