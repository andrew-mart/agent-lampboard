// @ts-check
// Which Codex thread runs in which herdr pane. Codex keeps no record of its processes as Claude Code does; what it does
// keep: a lock on each thread it has open, the thread's folder, and the thread's name — which it also puts in its
// terminal's title.
import { access, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord, text } from '../public/model/narrow.js';
import { isSameDrawn } from './agent-terminal.js';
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

/** A text as Codex writes it in its terminal's title: blanks in a row are one, and what has no width is left out. @param {string} text */
const asTitled = (text) => text.replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/\s+/g, ' ');

/** A Codex pane's title as its thread gives it, whether Codex asks something or not. @param {string} title */
const threadTitle = (title) => asTitled(title.replace(askingMark, ''));

/** What stands between the parts of the title: the thread's name, the folder's. */
const bar = ' | ';
/** What Codex ends a name with that it has cut for the title. */
const cutMark = '...';
/** How long a cut name is at least that tells a thread, its dots included. Codex cuts a thread's to 48 letters, a folder's to 24. */
const shortestCut = 30;

/**
 * What the title has of a thread's name: all of it, or as much as Codex leaves of a long one, which may be the beginning of others too:
 * `Water the beans by the wall and then the peas... | garden`.
 * @param {string} title
 * @param {string} name — both as the title has them (asTitled)
 * @returns {string | undefined} — none: it does not name the thread
 */
function nameIn(title, name) {
  if (title.includes(name)) return name;
  // with bars and dots of its own, a cut name goes from the start of any part of the title to the end of that or a later one
  const parts = title.split(bar);
  const stretches = parts.flatMap((_, from) => parts.map((_, to) => parts.slice(from, to + 1).join(bar)));
  const cut = stretches.filter((text) => text.length >= shortestCut && text.endsWith(cutMark) && name.startsWith(text.slice(0, -cutMark.length)));
  return cut.toSorted((one, other) => other.length - one.length)[0];
}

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
 * What a Codex was started with: to go on with a thread, or with a copy of one, unless it has gone over to another since.
 * @typedef {{ resumed: string } | { forked: string }} StartedWith
 */

/**
 * The threads the Codex panes run. First, in a pane's folder, the thread its title names. Several may have that name, as a fork has
 * that of the thread it goes on from, or begin with it, where Codex has cut it: of those the terminal tells which it may show, then
 * what its Codex was started with; and one that is told in another pane is not here. Then of a folder's panes and threads left one
 * pane runs the one thread with no name; then a pane Codex was started in from the page runs the first thread not written yet —
 * Codex opened, nothing sent in it, its folder unknown — made after it started, the panes taken in the order they were started;
 * last, the one pane left with none runs the one thread not written yet. Panes that cannot be told apart are left out — a terminal,
 * not a feed: a prompt would go to another thread. A side conversation runs in the pane of the thread it forks: no pane is its own.
 * @param {readonly Pane[]} panes
 * @param {readonly LiveThread[]} open — the threads open now
 * @param {object} [known] - by pane id, but for the history
 * @param {ReadonlyMap<string, number>} [known.started] - when the page started Codex there, ms
 * @param {ReadonlyMap<string, StartedWith>} [known.startedWith]
 * @param {ReadonlyMap<string, readonly string[]>} [known.mayShow] - those of its title's threads that the terminal may show
 *   (threadsFitting), asked for the doubtful panes
 * @param {import('../public/model/history.js').History} [known.history] - where each thread was seen last
 * @returns {{ sessions: Map<string, string>, doubtful: readonly { pane: Pane, threads: readonly LiveThread[] }[] }} — sessions: thread
 *   ids by pane id; doubtful: the panes whose title names several threads, their terminals not asked yet
 */
export function codexPanes(panes, open, { started = new Map(), startedWith = new Map(), mayShow = new Map(), history = {} } = {}) {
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
    if (pane.title === undefined) return [];
    const title = threadTitle(pane.title);
    /** @param {readonly LiveThread[]} among */
    const namedAmong = (among) => among.flatMap((thread) => {
      const name = thread.name === undefined ? undefined : nameIn(title, asTitled(thread.name));
      return name === undefined ? [] : [{ thread, name }];
    });
    const here = [...(pane.cwd === undefined ? [] : left(folderKey(pane.cwd))), ...unplaced()];
    const named = namedAmong([...here, ...open.filter((thread) => thread.side !== undefined)]);
    const longest = Math.max(...named.map(({ name }) => name.length));
    const ids = named.filter(({ name }) => name.length === longest).map(({ thread }) => thread.side ?? thread.id);
    const inFolder = here.filter((thread) => ids.includes(thread.id));
    if (inFolder.length > 0) return inFolder;
    // Codex can enter a worktree while herdr still reports the shell's original directory: the name the title begins with tells
    // there, of a thread seen in this terminal before
    const elsewhere = namedAmong(threads.filter((thread) => !taken.has(thread.id) && thread.cwd !== undefined))
      .filter(({ name }) => title === name || title.startsWith(name + bar))
      .map(({ thread }) => thread);
    return elsewhere.some((thread) => wasSeenIn(thread, pane)) ? elsewhere : [];
  };
  /** @param {Pane} pane @returns {(thread: LiveThread) => boolean} */
  const mayHaveStarted = ({ paneId }) => {
    const how = startedWith.get(paneId);
    if (how === undefined) return () => true;
    return 'resumed' in how ? ({ id }) => id === how.resumed : ({ id }) => id !== how.forked;
  };

  /**
   * The threads a pane may run, by its title and its terminal, and by what its Codex was started with where they leave several.
   * @param {Pane} pane
   * @param {readonly LiveThread[]} named
   */
  const runBy = (pane, named) => {
    const shown = mayShow.get(pane.paneId);
    const possible = named.filter(({ id }) => shown?.includes(id) !== false);
    return possible.length > 1 && shown !== undefined ? possible.filter(mayHaveStarted(pane)) : possible;
  };
  /** The panes whose title names a thread, but not which one, by their ids. @type {Map<string, { pane: Pane, threads: readonly LiveThread[] }>} */
  let inDoubt = new Map();
  // each pane told leaves the others less to choose from
  for (let before = -1; before < found.size; ) {
    before = found.size;
    inDoubt = new Map();
    for (const pane of codexOnes.filter(({ paneId }) => !found.has(paneId))) {
      const named = namedBy(pane);
      const [only, ...others] = runBy(pane, named);
      if (only !== undefined && others.length === 0) {
        found.set(pane.paneId, only.id);
        taken.add(only.id);
      } else if (named.length > 0) inDoubt.set(pane.paneId, { pane, threads: named });
    }
  }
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
  return { sessions: found, doubtful: [...inDoubt.values()].filter(({ pane }) => !mayShow.has(pane.paneId)) };
}

/**
 * What was said in Codex's threads, as their files have it now.
 * @typedef {object} CodexPrompts
 * @property {(thread: string) => Promise<string | undefined>} last — none where it is not known
 * @property {(thread: string, isIt: (prompt: string) => boolean) => Promise<boolean>} has
 */

/**
 * Which of several threads a Codex terminal may show. Codex empties it as it goes over to another thread, and shows that one's
 * conversation there: its last prompt is the last one of the thread in front.
 * @param {string} text — what the terminal held lately, lines scrolled off its screen included
 * @param {readonly LiveThread[]} threads
 * @param {CodexPrompts} prompts
 * @returns {Promise<readonly string[]>} — their ids: none, when it shows another's conversation; all, when it shows no prompt
 */
export async function threadsFitting(text, threads, prompts) {
  const ids = threads.map(({ id }) => id);
  const end = conversationEnd(text);
  if (end === undefined) return ids;
  const isIt = (/** @type {string} */ prompt) => isSameDrawn(prompt, end.prompt);
  /** @param {string} id */
  const mayBe = async (id) => {
    const last = await prompts.last(id);
    if (last === undefined) return true;
    // a rewind is not written down until the next prompt: the file of the thread in front goes on past the prompt shown
    return end.isRewound ? !isIt(last) && prompts.has(id, isIt) : isIt(last);
  };
  const fit = await Promise.all(ids.map(mayBe));
  const shown = ids.filter((_, at) => fit[at]);
  // a fork nobody has written in yet has the last prompt of the thread it goes on from
  return end.isNewFork ? shown.toSorted((a, b) => (madeAt(a) ?? 0) - (madeAt(b) ?? 0)).slice(-1) : shown;
}

/**
 * How the conversation in a Codex terminal ends: its last prompt, and what Codex says of the thread under it.
 * @param {string} text
 * @returns {{ prompt: string, isNewFork: boolean, isRewound: boolean } | undefined} — prompt: as it is drawn; none: it shows none
 */
function conversationEnd(text) {
  const lines = text.split('\n');
  // the last line marked so is its prompt box, or the answer chosen in the box's place
  const at = lines.flatMap((line, index) => (isBoxLine(line) ? [index] : [])).at(-2);
  if (at === undefined) return undefined;
  const under = lines.slice(at + 1);
  const further = under.slice(0, under.findIndex((line) => /^\S/.test(line)));
  return {
    prompt: [lines[at]?.slice(1), ...further].join(''),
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
    /** The name Codex gave a thread, open or closed. @param {string} id @returns {Promise<string | undefined>} */
    nameOf: async (id) => (await threadNames(join(home, 'session_index.jsonl'))).get(id),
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
