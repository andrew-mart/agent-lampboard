// @ts-check
// The index of the agents' sessions. It answers which sessions there are, in which files each one is, and what the list and
// the tabs show of a session: its title and folder, when Codex finished, the model Claude Code's last answer came from,
// Codex's usage. What is in a transcript is asked of server/transcripts.js, which alone takes files from here.
// Layout: <root>/<project folder>/<session id>.jsonl, subagents — <root>/<project folder>/<session id>/subagents/agent-<id>.jsonl;
// Codex's: <codexRoot>/<year>/<month>/<day>/rollout-<time>-<session id>.jsonl, read as Claude Code's (codex.js); one
// its user edited a prompt of and sent again goes on in rollout-<time>-<session id>_<its own id>.jsonl (joined.js).
import { randomUUID } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { interpretEntry } from '../public/model/entry.js';
import { isSubagentId } from '../public/model/ids.js';
import { createAttempts } from './attempts.js';
import { claudeAnswerIn } from './claude-model.js';
import { codexForkedFrom, codexGoesOnFrom, codexPromptsIn, codexTurnIn, codexUsageIn } from './codex.js';
import { formats } from './formats.js';
import { openJoined, whileUnchanged } from './joined.js';
import { isRecord, text } from '../public/model/narrow.js';
import { lookBack, parseLine, readLineAt, tailsOf } from './tail.js';

/**
 * interactive — someone works in it (a terminal, an IDE); sdk — a program drives it through the Agent SDK or claude -p.
 * @typedef {'interactive' | 'sdk'} SessionKind
 * lastActivity — when the last prompt or answer was written; the file's own time moves also when Claude Code adds
 * service records to an old session (a summary on restart, a bridge note)
 * @typedef {{ title: string | undefined, cwd: string | undefined, startedIn: string | undefined, branch: string | undefined, kind: SessionKind, lastActivity: number | undefined, side?: string }} SessionSummary
 *   side — of a side conversation (Codex's /btw): the thread it forks
 * activeAt — the last prompt or answer; the file's time while that is not known yet
 * @typedef {import('../public/model/composer.js').Agent} Agent — whose session it is
 * @typedef {{ id: string, project: string, agent: Agent, title: string | undefined, cwd: string | undefined, startedIn: string | undefined, branch: string | undefined, kind: SessionKind, modifiedAt: number, size: number, activeAt: number, side?: string }} SessionInfo
 * @typedef {import('../public/model/session-list.js').ListCursor} ListCursor
 * @typedef {{ agentId: string, toolUseId: string | undefined, agentType: string | undefined, description: string | undefined }} SubagentInfo
 * @typedef {{ path: string, project: string, agent: Agent, id: string, modifiedAt: number, size: number }} SessionFile
 * @typedef {import('./joined.js').TranscriptFile} TranscriptFile
 * @typedef {readonly SessionFile[]} FileGroup
 * @typedef {{ id: string, cwd: string, startedAt: number, agent: 'claude' | 'agy' }} StartedSession — an open Claude Code
 *   session, or an agy session before its first message; startedAt: since when it is open, in ms
 */

const sessionFileName = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
/** A Codex session's file: the session's id is the first one in its name — a file the session goes on in names its own after it. */
const codexFileName = /^rollout-.*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:_[0-9a-f-]{36})?\.jsonl$/i;
const headBytes = 256 * 1024;
const summaryBatch = 16;
const recentMs = 24 * 60 * 60 * 1000;
const recheckMs = 60_000;
/** @typedef {{ stamp: bigint | undefined, names: readonly string[], files: ReadonlyMap<string, SessionFile>, ordered: FileGroup }} Directory */
/** @typedef {ReadonlyMap<string, Directory>} Directories */
/** @type {SessionSummary} */
const unknownSummary = { title: undefined, cwd: undefined, startedIn: undefined, branch: undefined, kind: 'interactive', lastActivity: undefined };

/**
 * @typedef {object} SessionIndexOptions
 * @property {number} summaryBudgetMs How long one request for the list may work on summaries.
 * @property {number} missRetryMs How long an id that is in no file is not looked for again. The pages ask about it often, and
 *   each look goes over all the files.
 * @property {string | undefined} [codexRoot] ~/.codex/sessions. Without it there are no Codex sessions.
 * @property {import('./agy-conversations.js').AgyConversations | undefined} [agy] Antigravity CLI's conversations. Without
 *   them there are none of agy's sessions.
 * @property {(() => Promise<readonly StartedSession[]>) | undefined} [started] It gives the sessions that are open. One that
 *   has no transcript before its first message is listed by its folder.
 */

/** @typedef {ReturnType<typeof createSessionIndex>} SessionIndex */

/**
 * Session index with a summary cache: a file is reread only if its size or modification time changed.
 * There can be thousands of sessions, so a single list request computes summaries within a time budget
 * (the first batch always), the remaining sessions go out untitled and are filled in on later requests.
 * @param {string} root — ~/.claude/projects
 * @param {SessionIndexOptions} options
 */
export function createSessionIndex(root, { summaryBudgetMs, missRetryMs, codexRoot, agy, started }) {
  /** @type {Map<string, { size: number, modifiedAt: number, summary: SessionSummary, info: SessionInfo }>} */
  const summaries = new Map();
  // a session's end tells these. A live pane needs them fresh, whether anyone has asked for the list or not
  const codexCompletion = whileUnchanged(async ({ parts }) => (await lookBack(parts, codexTurnIn))?.completedAt);
  const codexUsageAt = whileUnchanged(({ parts }) => lookBack(parts, codexUsageIn));
  const codexLastPrompt = whileUnchanged(({ parts }) => lookBack(parts, (lines) => codexPromptsIn(lines).at(-1)));
  const claudeAnswer = whileUnchanged(({ parts }) => lookBack(parts, claudeAnswerIn));
  /** @type {Map<string, SessionFile>} */
  const filesById = new Map();
  /** Ids found in no file, and when: not looked for again for a while. */
  /** @type {Map<string, number>} */
  const missedAt = new Map();
  /** The files that a Codex session goes on in after its first one, by the path of the first. */
  /** @type {Map<string, readonly string[]>} */
  const codexNext = new Map();
  /** Where the file before a Codex session's next one leaves off: the next one's first line tells, and never changes. */
  /** @type {Map<string, number | undefined>} */
  const goesOnFrom = new Map();
  /** Each file, and each agent, is asked for by itself. */
  const attempt = createAttempts();
  /** agy's conversations as they were listed last. @type {readonly import('./agy-conversations.js').AgyConversation[]} */
  let agyConversations = [];
  /** What agy says of each of its conversations, by its transcript: its title, folder and who runs it. */
  /** @type {Map<string, import('./agy-conversations.js').AgyFacts>} */
  const agyFacts = new Map();
  /** @typedef {{ info: SessionInfo, changedAt: number, path: string | undefined }} Row */
  /** @type {ReadonlyMap<string, Row>} */
  let rows = new Map();
  /** @type {readonly SessionInfo[]} */
  let sessions = [];
  let revision = 0;
  /** @type {Directories} */
  let directories = new Map();
  /** @type {{ claude: FileGroup[], rollouts: FileGroup[], agyFiles: SessionFile[], sorted: SessionFile[] } | undefined} */
  let prepared;
  /** Rows are reusable only after a scan with no unfinished summaries. @type {{ files: FileGroup, open: readonly StartedSession[] } | undefined} */
  let ready;
  let recheckAt = 0;
  /**
   * Which run of the viewer the versions are of. They go by the clock, and it may have been set back since the run before: the
   * battery of the computer is dead, or another system on it keeps another time.
   */
  const run = randomUUID();
  let lastVersion = 0;
  let tail = Promise.resolve();
  /** @type {ReturnType<typeof scanListing> | undefined} */
  let queued;
  /** @type {{ observed: string, listing: Awaited<ReturnType<typeof scanListing>> } | undefined} */
  let published;

  /**
   * Every session file, Claude Code's and Codex's, newest first — a Codex session's files as one, and a session with a
   * copy under another project's folder (its project moved while it ran) by the file written last: the copy stays as it
   * was made, the session goes on in the other.
   * @param {ReturnType<typeof fileScan>} scan
   */
  async function allFiles(scan) {
    const rollouts = codexRoot === undefined ? [] : await codexDirectories(codexRoot, scan.read);
    if (agy !== undefined) agyConversations = await attempt("agy's conversations cannot be listed: they stay as they were", () => agy.list(), agyConversations);
    for (const { path, facts } of agyConversations) {
      const before = agyFacts.get(path);
      if (before?.title !== facts.title || before?.cwd !== facts.cwd || before?.kind !== facts.kind) {
        agyFacts.set(path, facts);
        summaries.delete(path);
        ready = undefined;
      }
    }
    const claude = await claudeDirectories(root, scan.read);
    const agyFiles = agyConversations.map(agyFile);
    // Only the file order and rollout groups are reusable. Open sessions, pending summaries
    // and agy titles can change without any write to a transcript.
    if (scan.complete && prepared && sameGroups(prepared.claude, claude) && sameGroups(prepared.rollouts, rollouts) && sameFiles(prepared.agyFiles, agyFiles)) return prepared.sorted;
    const codex = codexSessions(rollouts.flat());
    for (const { file, next } of codex) {
      if (next.length > 0) codexNext.set(file.path, next);
      else codexNext.delete(file.path);
    }
    const sorted = newestById([...claude.flat(), ...codex.map((session) => session.file), ...agyFiles].sort((a, b) => b.modifiedAt - a.modifiedAt));
    if (scan.complete) prepared = { claude, rollouts, agyFiles, sorted };
    return sorted;
  }

  /** @returns {Promise<readonly SessionInfo[]>} */
  async function list() {
    return (await listed()).sessions;
  }

  /** @param {string} id @returns {Promise<SessionInfo | undefined>} */
  async function info(id) {
    // Include all copies and rollout parts of this id. A move can leave the old path readable.
    const file = (await filesFor(id)).find((candidate) => candidate.id === id);
    if (file !== undefined) {
      filesById.set(id, file);
      missedAt.delete(id);
      const cached = cachedSummary(file);
      return cached === undefined ? summarize(file) : cached.info;
    }
    const open = started === undefined ? undefined : (await started()).find((session) => session.id === id);
    return open === undefined ? undefined : startedInfo(open);
  }

  // The revision tracks visible changes. The HTTP delta timestamp advances on every scan.
  async function snapshot() {
    const listing = await listed();
    const observed = randomUUID();
    published = { observed, listing };
    return { sessions: listing.sessions, revision: listing.revision, observed };
  }

  /**
   * The sessions changed since a version the caller got earlier — the file was written, or its summary is new — so a
   * page that polls the list gets a couple of sessions, not all of them. Without a version, or with one of another run of the
   * viewer, all of them.
   * total — how many there are: fewer than the caller has means some were deleted.
   * @param {{ run: string | undefined, version: number } | undefined} from — run: none told by a page loaded before runs were
   * @param {string} [observed] - the specific poll that told the page something changed
   * @returns {Promise<ListCursor & { total: number, sessions: readonly SessionInfo[] }>}
   */
  async function changes(from, observed) {
    const since = from !== undefined && canTellSince(from) ? from.version : undefined;
    const snapshot = published !== undefined && published.observed === observed ? published.listing : undefined;
    const all = snapshot && since !== undefined && since < snapshot.version ? snapshot : await listed();
    const changed = since === undefined ? all.sessions : all.sessions.filter(({ id }) => {
      const row = all.rows.get(id);
      return row !== undefined && row.changedAt > since;
    });
    return { run, version: all.version, total: all.sessions.length, sessions: changed };
  }

  /**
   * Whether this run can tell what changed since a version: since one of its own. A page loaded before runs were told names none,
   * and what it has of a run before is older than all that this one has, unless the clock was set back since.
   * @param {{ run: string | undefined, version: number }} from
   */
  function canTellSince({ run: named, version }) {
    return named === undefined ? version <= lastVersion : named === run;
  }

  // Requests may share a scan only until it starts. Keep later scans from publishing out of order.
  function listed() {
    if (queued !== undefined) return queued;
    queued = tail.then(() => {
      queued = undefined;
      return scanListing();
    });
    tail = queued.then(() => undefined, () => undefined);
    return queued;
  }

  async function scanListing() {
    const now = Date.now();
    // the version is the time when the scan begins, and always a later one than the last: what changed between two scans of
    // one version would be told to nobody
    const version = Math.max(now, lastVersion + 1);
    lastVersion = version;
    // once the clock was set back, the time to look again may be hours away
    const full = now >= recheckAt || now < recheckAt - recheckMs;
    const open = started === undefined ? [] : await started();
    const scan = fileScan(full ? new Map() : directories, now, new Set(open.map(({ id }) => id)));
    const files = await allFiles(scan);
    directories = scan.directories;
    if (full) recheckAt = now + recheckMs;
    if (ready?.files === files && sameStarted(ready.open, open)) return { sessions, rows, revision, version };
    for (const file of files) filesById.set(file.id, file);
    const deadline = Date.now() + summaryBudgetMs;
    const stale = files.filter((file) => cachedSummary(file) === undefined);
    for (let start = 0; start < stale.length && (start === 0 || Date.now() < deadline); start += summaryBatch) {
      await Promise.all(stale.slice(start, start + summaryBatch).map(summarize));
    }
    const listing = updateListing(files, open, version);
    ready = stale.length === 0 ? { files, open: open.map((session) => ({ ...session })) } : undefined;
    return listing;
  }

  /** @param {readonly SessionFile[]} files @param {readonly StartedSession[]} open @param {number} version */
  function updateListing(files, open, version) {
    /** @type {Map<string, Row>} */
    const next = new Map();
    let changed = false;
    for (const file of files) {
      const previous = rows.get(file.id);
      const row = transcriptRow(file, previous, version);
      if (row !== previous) changed = true;
      next.set(file.id, row);
    }
    for (const session of open) {
      if (next.has(session.id)) continue;
      const previous = rows.get(session.id);
      const row = startedRow(session, previous, version);
      if (row !== previous) changed = true;
      next.set(session.id, row);
    }
    if (changed || next.size !== rows.size) {
      published = undefined;
      revision++;
      rows = next;
      // Latest activity first: a session merely touched does not jump above the ones being worked in.
      sessions = [...rows.values()].map(({ info }) => info).sort((a, b) => b.activeAt - a.activeAt);
    }
    return { sessions, rows, revision, version };
  }

  /** @param {SessionFile} file @param {Row | undefined} previous @param {number} version @returns {Row} */
  function transcriptRow(file, previous, version) {
    const cached = cachedSummary(file);
    if (cached === undefined) {
      // The summary budget may run out several times before this file gets its turn.
      if (previous?.path === file.path && previous.info.modifiedAt === file.modifiedAt && previous.info.size === file.size) return previous;
    } else if (previous?.info === cached.info) return previous;
    const info = cached === undefined ? sessionInfo(file, unknownSummary) : cached.info;
    // A resumed file may have changed before a page's last delta, but only been noticed now.
    return { info, changedAt: Math.max(version, file.modifiedAt), path: file.path };
  }

  /** @param {StartedSession} session @param {Row | undefined} previous @param {number} version @returns {Row} */
  function startedRow(session, previous, version) {
    if (previous !== undefined && previous.path === undefined && previous.info.cwd === session.cwd &&
        previous.info.agent === session.agent && previous.info.activeAt === session.startedAt) return previous;
    return { info: startedInfo(session), changedAt: version, path: undefined };
  }

  /** @param {SessionFile} file */
  function cachedSummary(file) {
    const cached = summaries.get(file.path);
    return cached !== undefined && cached.size === file.size && cached.modifiedAt === file.modifiedAt ? cached : undefined;
  }

  /**
   * @param {SessionFile} file
   */
  async function summarize(file) {
    const summary = await attempt(`${file.path} cannot be read: its session is listed with no title`, () => summaryIn(file), undefined);
    if (summary === undefined) return sessionInfo(file, unknownSummary);
    const info = sessionInfo(file, summary);
    summaries.set(file.path, { size: file.size, modifiedAt: file.modifiedAt, summary, info });
    ready = undefined;
    return info;
  }

  /**
   * Reads what the start and the end of a transcript tell of its session. One that cannot be read now, as another user's cannot,
   * is tried again when its session is next asked for.
   * @param {SessionFile} file
   */
  async function summaryIn({ path, agent }) {
    const read = summarizeSession(edgeRecords(await edgeLines(await partsOf(path)), agent));
    return agent === 'agy' ? agySummary(read, agyFacts.get(path)) : read;
  }

  /**
   * Tells since when an agent has a session open, in ms.
   * @param {string} id
   * @returns {Promise<number | undefined>} Nothing for a session that is closed, or whose agent does not tell.
   */
  async function openSince(id) {
    const open = started === undefined ? [] : await started();
    return open.find((session) => session.id === id)?.startedAt;
  }

  /**
   * Finds a session's transcript on disk, for transcripts.js to read.
   * @param {string} id
   * @returns {Promise<TranscriptFile | undefined>}
   */
  async function find(id) {
    const file = await fileOf(id);
    return file === undefined ? undefined : { agent: file.agent, parts: await partsOf(file.path) };
  }

  /**
   * Finds a session's file. The file is looked for only when it is not where it was found last: /cd moves it to another
   * project's folder.
   * @param {string} id
   * @returns {Promise<SessionFile | undefined>}
   */
  async function fileOf(id) {
    const known = filesById.get(id);
    if (known !== undefined && (await exists(known.path))) return known;
    const missed = missedAt.get(id);
    if (missed !== undefined && Date.now() - missed < missRetryMs) return undefined;
    const found = (await filesFor(id)).find((file) => file.id === id);
    if (found === undefined) {
      missedAt.set(id, Date.now());
      return undefined;
    }
    missedAt.delete(id);
    filesById.set(id, found);
    return found;
  }

  /**
   * Lists the subagents that Claude Code keeps beside a session's transcript.
   * @param {TranscriptFile} file The session's.
   * @returns {Promise<readonly SubagentInfo[]>}
   */
  async function subagents(file) {
    const dir = subagentsFolder(file);
    const names = await readdirOrEmpty(dir);
    const metas = names.filter((name) => /^agent-[0-9a-z]+\.meta\.json$/i.test(name));
    return Promise.all(metas.map(async (name) => subagentInfo(name, await readFile(join(dir, name), 'utf8'))));
  }

  /**
   * Finds a subagent's transcript. Claude Code keeps it in a folder beside the session's. agy's subagent is a conversation
   * of its own, which the list of conversations leaves out.
   * @param {TranscriptFile} file The transcript of the session that set the subagent going.
   * @param {string} agentId Claude Code's id of the subagent, or the id of agy's conversation.
   * @returns {Promise<TranscriptFile | undefined>}
   */
  async function findSubagent(file, agentId) {
    // the id comes from a transcript and may be anything, so it must not lead out of the folder
    if (!isSubagentId(agentId)) return undefined;
    const path = file.agent === 'agy' ? agy?.transcriptPath(agentId) : join(subagentsFolder(file), `agent-${agentId}.jsonl`);
    return path !== undefined && (await exists(path)) ? { agent: file.agent, parts: [{ path, end: undefined }] } : undefined;
  }

  /**
   * Gives the files that a session is read from, in turn, each up to where the session leaves it. Only a Codex session may
   * have more than one.
   * @param {string} path The session's first file.
   * @returns {Promise<TranscriptFile['parts']>}
   */
  async function partsOf(path) {
    const next = codexNext.get(path) ?? [];
    const [end, ...ends] = await Promise.all(next.map(goesOnAt));
    return [{ path, end }, ...next.map((part, i) => ({ path: part, end: ends[i] }))];
  }

  /**
   * @param {string} next — a file a Codex session goes on in
   * @returns {Promise<number | undefined>} — where in the file before the session goes on from: none while the file's
   *   first line is not written whole
   */
  async function goesOnAt(next) {
    if (goesOnFrom.has(next)) return goesOnFrom.get(next);
    const first = await readLineAt([{ path: next, end: undefined }], 0).catch(() => undefined);
    if (first === undefined) return undefined;
    const end = codexGoesOnFrom(first);
    goesOnFrom.set(next, end);
    return end;
  }

  /**
   * Tells which model a Claude Code session last answered with, and when.
   * @param {string} id
   * @returns {Promise<import('./claude-model.js').LastAnswer | undefined>}
   */
  async function claudeModelOf(id) {
    const file = await find(id);
    // a pane is shown without the model while its transcript cannot be read
    return file?.agent === 'claude' ? claudeAnswer(file).catch(() => undefined) : undefined;
  }

  /**
   * Finds the files that hold a Codex session's whole conversation, as they are now: a session may have gone on in another one
   * since the list was read. The file of a fork has only what was said in it since.
   * @param {string} id
   * @param {number} [end] The byte of its file to stop at.
   * @returns {Promise<import('./joined.js').Parts | undefined>} Nothing if they do not tell where it was forked.
   */
  async function codexConversation(id, end) {
    const file = (await filesFor(id)).find((one) => one.id === id);
    if (file?.agent !== 'codex') return undefined;
    const parts = await partsOf(file.path);
    const [first, ...later] = parts;
    // of a session that has gone on in another file since it is not told which one it was forked in
    if (end !== undefined && later.length > 0) return undefined;
    /** @type {import('./joined.js').Parts} */
    const itself = end === undefined ? parts : [{ ...first, end }];
    const from = codexForkedFrom((await readLineAt(parts, 0).catch(() => undefined)) ?? '');
    if (from === undefined) return itself;
    const before = await codexConversation(from.thread, from.end);
    return before === undefined ? undefined : [...before, ...itself];
  }

  /** Tells what the user said in Codex's sessions, by which those of one name are told apart (codex-live.js). */
  const codexPrompts = {
    /** @param {string} id @returns {Promise<string | undefined>} Nothing if there is none, or if the files do not tell. */
    async last(id) {
      const parts = await codexConversation(id);
      return parts === undefined ? undefined : codexLastPrompt({ agent: 'codex', parts }).catch(() => undefined);
    },
    /** @param {string} id @param {(prompt: string) => boolean} isIt */
    async has(id, isIt) {
      const parts = await codexConversation(id);
      return parts !== undefined && (await lookBack(parts, (lines) => codexPromptsIn(lines).some(isIt) || undefined).catch(() => undefined)) === true;
    },
  };

  /**
   * Gives Codex's usage of its account. The session that Codex worked in last has the freshest numbers.
   * @returns {Promise<import('../public/model/usage.js').Usage | undefined>}
   */
  async function codexUsage() {
    const latest = (await list()).find((session) => session.agent === 'codex');
    const file = latest === undefined ? undefined : await find(latest.id);
    return file === undefined ? undefined : codexUsageAt(file);
  }

  /**
   * A session's folder, who runs it and when it was last active, by its id: none for a session not found.
   * @param {string} id
   * @returns {Promise<{ cwd: string | undefined, kind: SessionKind, activeAt: number, completedAt?: number, side?: string } | undefined>}
   */
  async function summaryOf(id) {
    const found = await fileOf(id);
    if (found === undefined) return undefined;
    const { path, agent } = found;
    // a session's folder and who runs it do not change: a summary made before tells them, a later file or not — but one
    // made before the file held a record of it tells nothing yet: Codex holds a thread open before it writes to it
    const made = summaries.get(path);
    if (made === undefined || made.summary.cwd === undefined) {
      const file = (await filesFor(id)).find((one) => one.path === path);
      if (file !== undefined && (made === undefined || file.size !== made.size)) await summarize(file);
    }
    const known = summaries.get(path);
    if (known === undefined) return undefined;
    const { cwd, kind, lastActivity, side } = known.summary;
    const completedAt = agent === 'codex' && kind === 'interactive' ? await codexCompletion({ agent, parts: await partsOf(path) }).catch(() => undefined) : undefined;
    return { cwd, kind, activeAt: lastActivity === undefined ? known.modifiedAt : lastActivity, ...(completedAt === undefined ? {} : { completedAt }), ...(side === undefined ? {} : { side }) };
  }

  // An open thread can be reported before it has a file. Look for its parts without probing every other thread.
  /** @param {string} id */
  function filesFor(id) {
    return allFiles(fileScan(directories, Date.now(), new Set([id]), id));
  }

  return { list, info, snapshot, changes, summaryOf, claudeModelOf, codexPrompts, codexUsage, openSince, find, findSubagent, subagents };
}

/**
 * Turns the lines of a transcript's start and end into Claude Code's records, for a summary.
 * @param {readonly string[]} lines
 * @param {Agent} agent
 * @returns {readonly unknown[]}
 */
function edgeRecords(lines, agent) {
  const reading = formats[agent].reading();
  const records = lines.flatMap((line) => reading.translate(parseLine(line)));
  // a voice call makes a Codex session before it has messages, but its own facts already name the folder
  return records.length === 0 && reading.metadata !== undefined ? [reading.metadata()] : records;
}

/**
 * An agy conversation's summary as agy tells it — its records name no folder and no way it was started: the title agy
 * gave it, the first line of its request when it gave none; its folder; who runs it.
 * @param {SessionSummary} read — of its records
 * @param {import('./agy-conversations.js').AgyFacts | undefined} facts — agy's, none: the records alone tell
 * @returns {SessionSummary}
 */
function agySummary(read, facts) {
  if (facts === undefined) return read;
  return { ...read, title: facts.title === undefined ? read.title : facts.title, cwd: facts.cwd, startedIn: facts.cwd, kind: facts.kind };
}

/**
 * An agy conversation's transcript as a session's file.
 * @param {import('./agy-conversations.js').AgyConversation} conversation
 * @returns {SessionFile}
 */
function agyFile({ id, path, modifiedAt, size }) {
  return { path, project: 'agy', agent: 'agy', id, modifiedAt, size };
}

/**
 * Puts the files of Codex's sessions together. A session is known by its first file. It is as new as its newest file, and
 * as long as all of them.
 * @param {readonly SessionFile[]} files
 * @returns {{ file: SessionFile, next: readonly string[] }[]} The sessions, each with the files it goes on in.
 */
function codexSessions(files) {
  /** @type {Map<string, SessionFile[]>} */
  const byId = new Map();
  for (const file of files) byId.set(file.id, [...(byId.get(file.id) ?? []), file]);
  return [...byId.values()].flatMap((own) => {
    // the session's first file names it alone; the ones it goes on in add their own ids, made later
    const parts = [...own].sort((a, b) => (basename(a.path) < basename(b.path) ? -1 : 1));
    const [first, ...next] = parts;
    if (first === undefined) return [];
    const modifiedAt = Math.max(...parts.map((part) => part.modifiedAt));
    const size = parts.reduce((sum, part) => sum + part.size, 0);
    return [{ file: { ...first, modifiedAt, size }, next: next.map((part) => part.path) }];
  });
}

/**
 * Codex's session files, by its folders of years, months and days.
 * @param {string} codexRoot
 * @param {ReturnType<typeof fileScan>['read']} read
 * @returns {Promise<FileGroup[]>}
 */
async function codexDirectories(codexRoot, read) {
  const days = [];
  for (const year of await readdirOrEmpty(codexRoot)) {
    for (const month of await readdirOrEmpty(join(codexRoot, year))) {
      for (const day of await readdirOrEmpty(join(codexRoot, year, month))) days.push(join(codexRoot, year, month, day));
    }
  }
  return Promise.all(days.map((dir) => read(dir, 'codex', 'codex')));
}

/** @param {readonly StartedSession[]} before @param {readonly StartedSession[]} now */
function sameStarted(before, now) {
  return before.length === now.length && before.every((session, index) => {
    const next = now[index];
    return next !== undefined && session.id === next.id && session.agent === next.agent && session.cwd === next.cwd && session.startedAt === next.startedAt;
  });
}

/** @param {readonly FileGroup[]} before @param {readonly FileGroup[]} now */
function sameGroups(before, now) {
  return before.length === now.length && before.every((files, index) => files === now[index]);
}

/**
 * Compare the input order too, since equal timestamps leave duplicate ids in directory order.
 * @param {readonly SessionFile[]} before
 * @param {readonly SessionFile[]} now
 */
function sameFiles(before, now) {
  return before.length === now.length && before.every((file, index) => {
    const next = now[index];
    return file === next || (next !== undefined && file.path === next.path && file.id === next.id && file.modifiedAt === next.modifiedAt && file.size === next.size);
  });
}

/**
 * The first file of each id among files newest first: the one written last.
 * @param {readonly SessionFile[]} files
 * @returns {SessionFile[]}
 */
function newestById(files) {
  /** @type {Map<string, SessionFile>} */
  const byId = new Map();
  for (const file of files) if (!byId.has(file.id)) byId.set(file.id, file);
  return [...byId.values()];
}

/**
 * @param {string} root
 * @param {ReturnType<typeof fileScan>['read']} read
 */
async function claudeDirectories(root, read) {
  const projects = await readdirOrEmpty(root);
  return Promise.all(projects.map((project) => read(join(root, project), project, 'claude')));
}

/**
 * A directory's timestamp covers names, not writes. Recheck recent and open files even when the names are reused.
 * @param {Directories} previous
 * @param {number} now
 * @param {ReadonlySet<string>} open
 * @param {string} [onlyId]
 */
function fileScan(previous, now, open, onlyId) {
  /** @type {Map<string, Directory>} */
  const directories = new Map();

  /** @param {string} dir @param {string} project @param {'claude' | 'codex'} agent */
  async function read(dir, project, agent) {
    const pattern = agent === 'codex' ? codexFileName : sessionFileName;
    const before = previous.get(dir);
    const stamp = await stat(dir, { bigint: true }).then((info) => info.mtimeNs, () => undefined);
    // Two edits can fall in the same filesystem clock tick. Always read recently touched directories.
    const stable = stamp !== undefined && stamp === before?.stamp && stamp / 1_000_000n < now - 2000;
    const entries = stable ? before.names : await readdirOrEmpty(dir);
    const names = onlyId === undefined ? entries : entries.filter((name) => name.includes(onlyId) && pattern.exec(name)?.[1] === onlyId);
    // Keep only differences until every stat has finished. A failed stat drops the old file.
    // Cold files keep their previous metadata until the next full scan.
    /** @type {Map<string, SessionFile | undefined>} */
    const updates = new Map();
    const pending = [];
    for (const name of names) {
      const known = before?.files.get(name);
      if (known !== undefined && known.modifiedAt < now - recentMs && !open.has(known.id)) continue;
      const id = pattern.exec(name)?.[1];
      if (id === undefined) continue;
      const path = join(dir, name);
      pending.push(stat(path).then((info) => {
        if (!info.isFile()) updates.set(name, undefined);
        else if (known?.modifiedAt !== info.mtimeMs || known.size !== info.size) {
          updates.set(name, { path, project, agent, id, modifiedAt: info.mtimeMs, size: info.size });
        }
      }, () => { updates.set(name, undefined); }));
    }
    await Promise.all(pending);
    if (stable && onlyId === undefined && updates.size === 0) {
      directories.set(dir, before);
      return before.ordered;
    }
    /** @type {Map<string, SessionFile>} */
    const files = new Map();
    const ordered = [];
    for (const name of names) {
      const file = updates.has(name) ? updates.get(name) : before?.files.get(name);
      if (file === undefined) continue;
      files.set(name, file);
      ordered.push(file);
    }
    directories.set(dir, { stamp, names, files, ordered });
    return ordered;
  }
  return { directories, read, complete: onlyId === undefined };
}

/**
 * The start and end of the file: the start holds the first prompt, the end the latest title, folder and message.
 * The last lines can be huge (a base64 screenshot), and an old session can end with screens of service records, so
 * the end is read further back until it contains a whole prompt or answer.
 * @param {readonly import('./joined.js').Part[]} parts — the session's files, read as one
 * @returns {Promise<string[]>}
 */
async function edgeLines(parts) {
  const joined = await openJoined(parts);
  try {
    const size = joined.size;
    const head = Buffer.alloc(Math.min(size, headBytes));
    await joined.read(head, 0);
    const headLines = head.toString('utf8').split('\n');
    if (size <= headBytes) return headLines;
    /** @type {readonly string[]} */
    let tailLines = [];
    for await (tailLines of tailsOf(joined, headBytes)) {
      if (tailLines.some((line) => line.includes('"type":"user"') || line.includes('"type":"assistant"'))) break;
    }
    return [...headLines, ...tailLines];
  } finally {
    await joined.close();
  }
}

/**
 * Gives the folder where Claude Code keeps a session's subagents. It is beside the session's transcript, by the same name.
 * @param {TranscriptFile} file
 */
function subagentsFolder({ parts: [{ path }] }) {
  return join(path.replace(/\.jsonl$/, ''), 'subagents');
}

/**
 * @param {string} name
 * @param {string} json — contents of agent-<id>.meta.json
 * @returns {SubagentInfo}
 */
function subagentInfo(name, json) {
  const agentId = name.replace(/^agent-/, '').replace(/\.meta\.json$/, '');
  const meta = parseLine(json);
  const fields = isRecord(meta) ? meta : {};
  return { agentId, toolUseId: text(fields.toolUseId), agentType: text(fields.agentType), description: text(fields.description) };
}

/**
 * @param {SessionFile} file
 * @param {SessionSummary} summary
 * @returns {SessionInfo}
 */
function sessionInfo({ path, ...file }, { lastActivity, ...summary }) {
  return { ...file, ...summary, activeAt: lastActivity === undefined ? file.modifiedAt : lastActivity };
}

/**
 * A session open with no transcript yet: untitled, in its folder — Claude Code's under the project folder its
 * transcript will be written in, agy's under agy's — active since it started.
 * @param {StartedSession} session
 * @returns {SessionInfo}
 */
function startedInfo({ id, cwd, startedAt, agent }) {
  return { id, project: agent === 'agy' ? 'agy' : cwd.replace(/[^a-zA-Z0-9]/g, '-'), agent, title: undefined, cwd, startedIn: cwd, branch: undefined, kind: 'interactive', modifiedAt: startedAt, size: 0, activeAt: startedAt };
}

/**
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
async function readdirOrEmpty(dir) {
  return readdir(dir).catch(() => []);
}

/** @param {string} path */
async function exists(path) {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/**
 * Title: the one set by the user, otherwise the latest one Claude Code generated, otherwise the first line of the first prompt.
 * Folder and branch are the last recorded ones: the session may have been moved with /cd; the folder it started in —
 * its project's, where Claude Code finds the project's skills and commands — the first.
 * A session is an SDK one when every record that names how Claude Code was started names the SDK.
 * @param {readonly unknown[]} records The records of its transcript's start and end.
 * @returns {SessionSummary}
 */
export function summarizeSession(records) {
  /** @type {{ custom: string | undefined, ai: string | undefined, prompt: string | undefined, cwd: string | undefined, startedIn: string | undefined, branch: string | undefined, sdk: boolean, interactive: boolean, lastActivity: number | undefined, side: string | undefined }} */
  const seen = { custom: undefined, ai: undefined, prompt: undefined, cwd: undefined, startedIn: undefined, branch: undefined, sdk: false, interactive: false, lastActivity: undefined, side: undefined };
  for (const raw of records) {
    if (!isRecord(raw)) continue;
    seen.cwd = text(raw.cwd) ?? seen.cwd;
    if (seen.startedIn === undefined) seen.startedIn = seen.cwd;
    seen.branch = text(raw.gitBranch) ?? seen.branch;
    seen.side = text(raw.sideOf) ?? seen.side;
    const stamp = raw.type === 'user' || raw.type === 'assistant' ? text(raw.timestamp) : undefined;
    const written = stamp === undefined ? Number.NaN : Date.parse(stamp);
    if (!Number.isNaN(written) && (seen.lastActivity === undefined || written > seen.lastActivity)) seen.lastActivity = written;
    const entrypoint = text(raw.entrypoint);
    if (entrypoint !== undefined && entrypoint.startsWith('sdk')) seen.sdk = true;
    if (entrypoint !== undefined && !entrypoint.startsWith('sdk')) seen.interactive = true;
    for (const event of interpretEntry(raw)) {
      if (event.kind === 'title' && event.custom) seen.custom = event.title;
      if (event.kind === 'title' && !event.custom) seen.ai = event.title;
      if (event.kind === 'prompt' && seen.prompt === undefined && event.text.trim() !== '') seen.prompt = event.text.trimStart().split('\n', 1)[0];
    }
  }
  return { title: seen.custom ?? seen.ai ?? seen.prompt, cwd: seen.cwd, startedIn: seen.startedIn, branch: seen.branch, kind: seen.sdk && !seen.interactive ? 'sdk' : 'interactive', lastActivity: seen.lastActivity, ...(seen.side === undefined ? {} : { side: seen.side }) };
}
