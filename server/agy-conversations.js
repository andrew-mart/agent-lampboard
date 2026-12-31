// @ts-check
// Antigravity CLI's (agy) conversations, from its home — ~/.gemini/antigravity-cli: a folder each under brain/, its
// transcript in it (agy.js reads it); the summary agy keeps of each in conversation_summaries.db — its title, its
// folder, whose subagent it is; and the prompts typed in agy's terminal (history.jsonl), each with the conversation it
// went to, but for the first one: it was typed before there was a conversation. agy titles a conversation someone works in,
// by and by; a program's run (agy -p) it leaves untitled, and nothing is typed to it. The summaries are read from a copy, made again when agy has written them since: agy keeps the database
// open, writing it ahead in its WAL file.
import { copyFile, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { interpretEntry } from '../public/model/entry.js';
import { isRecord, text } from '../public/model/narrow.js';
import { createAgyReading, pathOf } from './agy.js';
import { createAttempts } from './attempts.js';
import { parseLine, readLineAt } from './tail.js';

/**
 * @typedef {{ title: string | undefined, cwd: string | undefined, kind: 'interactive' | 'sdk' }} AgyFacts — what agy
 *   says of a conversation: the title it gave it, its folder, whether someone works in it or a program runs it (agy -p)
 * @typedef {{ id: string, path: string, modifiedAt: number, size: number, facts: AgyFacts }} AgyConversation — its
 *   transcript, and what agy says of it
 * @typedef {{ title: string | undefined, cwd: string | undefined, subagent: boolean }} Summary — of a conversation, as agy
 *   keeps it
 * @typedef {{ text: string, at: number }} Request — what was asked, and when, ms
 * @typedef {ReturnType<typeof createAgyConversations>} AgyConversations
 */

/** A prompt is in agy's history within a second of the conversation that it begins; a slow computer is given more. */
const sameMomentMs = 60_000;

/** agy keeps its summaries in this database. SQLite keeps two more files beside it while agy has it open. */
const databaseName = 'conversation_summaries.db';
const databaseFiles = [databaseName, `${databaseName}-wal`, `${databaseName}-shm`];

/**
 * @param {string} home — agy's: ~/.gemini/antigravity-cli
 */
export function createAgyConversations(home) {
  /** The summaries read last, and of which state of agy's files: read again once they changed. */
  /** @type {{ stamp: string, summaries: ReadonlyMap<string, Summary> } | undefined} */
  let read;
  /** What each conversation began with, by its id: its first line, which never changes. @type {Map<string, Request | undefined>} */
  const begunWith = new Map();
  const attempt = createAttempts();

  /**
   * Whether somebody typed the first prompt of a conversation.
   * @param {string} id
   * @param {readonly Request[]} typedFirst
   */
  const isBegunByHand = async (id, typedFirst) => {
    if (typedFirst.length === 0) return false;
    if (!begunWith.has(id)) {
      const line = await readLineAt([{ path: transcriptPath(home, id), end: undefined }], 0).catch(() => undefined);
      // it is being written
      if (line === undefined) return false;
      begunWith.set(id, requestIn(line));
    }
    const first = begunWith.get(id);
    return first !== undefined && typedFirst.some((one) => one.text === first.text && Math.abs(one.at - first.at) < sameMomentMs);
  };

  /** @returns {Promise<ReadonlyMap<string, Summary>>} */
  const summaries = async () => {
    const files = databaseFiles.map((name) => join(home, name));
    const stamps = await Promise.all(files.map((file) => stat(file).then((info) => `${info.mtimeMs}:${info.size}`, () => '-')));
    if (stamps[0] === '-') return new Map();
    const stamp = stamps.join('|');
    if (read?.stamp === stamp) return read.summaries;
    const there = files.filter((_, at) => stamps[at] !== '-');
    const found = await attempt("agy's summaries cannot be read: its conversations have the titles they had", () => readCopied(there), undefined);
    if (found !== undefined) read = { stamp, summaries: found };
    // a copy taken as agy wrote it may be read in part: the summaries read before stand — none before the first
    return read === undefined ? new Map() : read.summaries;
  };

  return {
    /**
     * The conversations agy keeps a transcript of — a subagent's is part of its parent's — each with what agy says of
     * it; one agy has not summed up yet runs a program's, its folder unknown, until it does.
     * @returns {Promise<AgyConversation[]>}
     */
    async list() {
      const [ids, known, typed] = await Promise.all([readdir(join(home, 'brain')).catch(() => []), summaries(), typedIn(join(home, 'history.jsonl'))]);
      const found = await Promise.all(
        ids.map(async (id) => {
          const summary = known.get(id);
          if (summary?.subagent === true) return [];
          const path = transcriptPath(home, id);
          const info = await stat(path).catch(() => undefined);
          if (info === undefined || !info.isFile()) return [];
          const title = summary?.title;
          /** @type {AgyFacts} */
          const facts = { title, cwd: summary?.cwd, kind: title !== undefined || typed.in.has(id) || (await isBegunByHand(id, typed.first)) ? 'interactive' : 'sdk' };
          return [{ id, path, modifiedAt: info.mtimeMs, size: info.size, facts }];
        }),
      );
      return found.flat();
    },
    /**
     * Gives the path of a conversation's transcript, whether agy has written it yet or not. It serves for a subagent's
     * conversation too, which the list leaves out.
     * @param {string} id
     */
    transcriptPath: (id) => transcriptPath(home, id),
  };
}

/**
 * Gives the path of a conversation's transcript.
 * @param {string} home agy's.
 * @param {string} id
 */
function transcriptPath(home, id) {
  return join(home, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl');
}

/**
 * Reads the summaries from a copy of agy's database. The copy is made for this reading alone.
 * @param {readonly string[]} files The database, and the files that are beside it now.
 * @returns {Promise<Map<string, Summary> | undefined>} Nothing if the database cannot be copied whole, or cannot be read.
 */
async function readCopied(files) {
  const folder = await mkdtemp(join(tmpdir(), 'ccw-agy-'));
  try {
    // Windows may refuse to copy a file that agy is writing (EBUSY): the next look reads it again
    const copies = await Promise.allSettled(files.map((file) => copyFile(file, join(folder, basename(file)))));
    return copies.every(({ status }) => status === 'fulfilled') ? await readSummaries(join(folder, databaseName)) : undefined;
  } finally {
    // a virus scanner on Windows may hold the copy: the conversations are listed all the same
    await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch((error) => console.error(`The copy of agy's summaries in ${folder} was not removed`, error));
  }
}

/**
 * The summaries of a copy of agy's database; none when it cannot be read.
 * @param {string} file
 * @returns {Promise<Map<string, Summary> | undefined>}
 */
async function readSummaries(file) {
  // node:sqlite is still experimental, and says so as it loads: not before a database is there to read
  const { DatabaseSync } = await import('node:sqlite');
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const rows = db.prepare('SELECT conversation_id, title, workspace_uris, nesting_depth, parent_conversation_id FROM conversation_summaries').all();
      return new Map(rows.flatMap((row) => summaryOf(row)));
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

/**
 * @param {unknown} row
 * @returns {[string, Summary][]}
 */
function summaryOf(row) {
  const id = isRecord(row) ? text(row.conversation_id) : undefined;
  if (!isRecord(row) || id === undefined) return [];
  const title = text(row.title);
  const parent = text(row.parent_conversation_id);
  const subagent = (typeof row.nesting_depth === 'number' && row.nesting_depth > 0) || (parent !== undefined && parent !== '');
  return [[id, { title: title === '' ? undefined : title, cwd: folderOf(row.workspace_uris), subagent }]];
}

/**
 * The first folder of agy's list of a conversation's folders, each a file URI: as written on the computer agy runs on,
 * forward slashes — D:/dev/shop, /home/ann/notes.
 * @param {unknown} uris — the JSON of the list
 * @returns {string | undefined}
 */
function folderOf(uris) {
  /** @type {unknown} */
  let list;
  try {
    list = JSON.parse(text(uris) ?? '');
  } catch {
    return undefined;
  }
  const [first] = Array.isArray(list) ? list : [];
  return typeof first === 'string' && first.startsWith('file://') ? pathOf(first) : undefined;
}

/**
 * What was typed in agy's terminal.
 * @param {string} file — history.jsonl
 * @returns {Promise<{ in: ReadonlySet<string>, first: readonly Request[] }>} — in: the conversations that a prompt was typed to; first: the
 *   prompts that began one, which agy notes with none
 */
async function typedIn(file) {
  const content = await readFile(file, 'utf8').catch(() => '');
  const entries = content.split('\n').map(parseLine).filter(isRecord);
  return {
    in: new Set(entries.flatMap((entry) => text(entry.conversationId) ?? [])),
    first: entries.flatMap(({ conversationId, display, timestamp }) => (conversationId === undefined && typeof display === 'string' && typeof timestamp === 'number' ? [{ text: display.trim(), at: timestamp }] : [])),
  };
}

/** What a conversation began with, by the first line of its transcript. @param {string} line @returns {Request | undefined} */
function requestIn(line) {
  const prompt = createAgyReading().translate(parseLine(line)).flatMap(interpretEntry).find((event) => event.kind === 'prompt');
  return prompt === undefined ? undefined : { text: prompt.text.trim(), at: Date.parse(prompt.at) };
}
