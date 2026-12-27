// @ts-check
// Names in code looked up by language servers, as an editor does it: a member is told from another class's by the same
// name. A server is started with the first name looked up in its project, and stopped once none was for a while — it holds
// the whole project in memory; so many of a kind run at once at most. Until one has read its project, and wherever there is none,
// the look-up says why there is no answer, and the page goes by the words (name-lookup.js there).
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { languageOfPath } from '../public/model/code-language.js';
import { goalsOf, onlyGoal } from '../public/model/name-lookup.js';
import { holdsPath } from '../public/model/project.js';
import { startLanguageServer } from './language-server.js';
import { cutAround, repositoryOf } from './project.js';

/**
 * @typedef {import('../public/model/name-lookup.js').NameIntent} NameIntent
 * @typedef {import('../public/model/name-lookup.js').NamePlaces} NamePlaces
 * @typedef {import('../public/model/name-lookup.js').ServerRefusal} ServerRefusal
 * @typedef {import('../public/model/project.js').Match} Match
 * @typedef {import('./language-kinds.js').ServerKind} ServerKind
 * @typedef {import('./language-server.js').FoundPlace} FoundPlace
 * @typedef {import('./language-server.js').LanguageServer} LanguageServer
 * @typedef {{ name: string, path: string, line: number, column: number, intent: NameIntent }} NameQuestion — line, column:
 *   from 1, as the page shows the file
 * @typedef {({ ok: true } & NamePlaces) | { ok: false, error: ServerRefusal }} ServerAnswer
 * @typedef {{ lookUp: (question: NameQuestion) => Promise<ServerAnswer>, close: () => void }} LanguageServers
 * @typedef {{ server: LanguageServer, kind: ServerKind, usedAt: number, idle: ReturnType<typeof setTimeout> | undefined }} Running
 */

/** A file's project is found again after that long: a project may be added. */
const projectKeptMs = 60_000;

/**
 * @param {{ kinds: readonly ServerKind[], isWorkedIn: (folder: string) => Promise<boolean>, idleMs: number, answerMs: number, retryMs: number, mostUses: number }} options
 *   — isWorkedIn: whether a session has worked in the folder: a server that runs a project's own code runs for no other;
 *   idleMs: a server not asked for that long is stopped; answerMs: how long one may take to answer; retryMs: one that
 *   ended by itself is not started again sooner
 * @returns {LanguageServers}
 */
export function createLanguageServers({ kinds, isWorkedIn, idleMs, answerMs, retryMs, mostUses }) {
  /** @type {Map<string, Running>} */
  const running = new Map();
  /** When a server ended by itself, by its project. @type {Map<string, number>} */
  const broken = new Map();
  /** A look-up may be under way then: a server it started would be stopped by nobody. */
  let isClosed = false;
  /** The projects found lately, by the kind and the folder. @type {Map<string, { at: number, project: ReturnType<ServerKind['projectOf']> }>} */
  const projects = new Map();

  /** @param {string} key */
  const stop = (key) => {
    const one = running.get(key);
    if (one === undefined) return;
    running.delete(key);
    clearTimeout(one.idle);
    one.server.stop();
  };
  /** @param {ServerKind} kind @param {import('./language-kinds.js').ServedProject} project @returns {Running} */
  const start = (kind, { key, plan }) => {
    const alike = [...running].filter(([, one]) => one.kind === kind).toSorted(([, a], [, b]) => a.usedAt - b.usedAt);
    const [longestIdle] = alike;
    if (alike.length >= kind.mostRunning && longestIdle !== undefined) stop(longestIdle[0]);
    console.log(`Language server: ${plan.command[0]} reads ${plan.folder}`);
    const one = { server: startLanguageServer(plan), kind, usedAt: Date.now(), idle: undefined };
    running.set(key, one);
    void one.server.ended.then((why) => {
      if (running.get(key) !== one) return;
      stop(key);
      broken.set(key, Date.now());
      console.error(`Language server: ${why.message}`);
    });
    return one;
  };
  /**
   * @param {ServerKind} kind
   * @param {import('./language-kinds.js').ServedProject} project
   * @returns {LanguageServer | undefined} — none: it ended by itself a moment ago, or none is to be started any more
   */
  const serverOf = (kind, project) => {
    if (isClosed || Date.now() - (broken.get(project.key) ?? -Infinity) < retryMs) return undefined;
    const one = running.get(project.key) ?? start(kind, project);
    one.usedAt = Date.now();
    clearTimeout(one.idle);
    one.idle = setTimeout(() => stop(project.key), idleMs);
    one.idle.unref();
    return one.server;
  };
  /**
   * @param {ServerKind} kind
   * @param {string} file
   * @param {string | undefined} repository
   */
  const projectOf = (kind, file, repository) => {
    // files of two languages may lie in one folder, and be of two projects
    const asked = `${kinds.indexOf(kind)} ${dirname(file)}`;
    const known = projects.get(asked);
    if (known !== undefined && Date.now() - known.at < projectKeptMs) return known.project;
    const project = kind.projectOf(file, repository);
    projects.set(asked, { at: Date.now(), project });
    return project;
  };

  return {
    async lookUp(question) {
      const language = languageOfPath(question.path);
      const kind = kinds.find(({ languageIds }) => language !== undefined && languageIds[language] !== undefined);
      const languageId = language === undefined ? undefined : kind?.languageIds[language];
      if (kind === undefined || languageId === undefined) return { ok: false, error: 'no-server' };
      const text = await readFile(question.path, 'utf8').catch(() => undefined);
      if (text === undefined || !standsAt(text, question)) return { ok: false, error: 'moved' };
      const repository = await repositoryOf(question.path, { home: homedir() });
      const project = await projectOf(kind, question.path, repository);
      if (project === undefined) return { ok: false, error: 'no-project' };
      if (kind.runsProjectCode && !(await isWorkedIn(repository ?? project.plan.folder))) return { ok: false, error: 'not-trusted' };
      const server = serverOf(kind, project);
      if (server === undefined) return { ok: false, error: 'failed' };
      const isBroken = await Promise.race([server.ready.then(() => false, () => true), delay(kind.patienceMs, false)]);
      if (isBroken) return { ok: false, error: 'failed' };
      if (!server.isReady()) return { ok: false, error: 'loading' };
      const signal = AbortSignal.timeout(answerMs);
      /** @param {import('./language-server.js').Question} asked */
      const ask = (asked) => server.ask(asked, { file: question.path, text, languageId, position: { line: question.line - 1, character: question.column - 1 } }, signal);
      try {
        return { ok: true, root: repository ?? project.plan.folder, ...(await placesOf(question, ask, mostUses)) };
      } catch (error) {
        console.error(`Language server: no answer about ${question.name} in ${question.path}`, error);
        return { ok: false, error: signal.aborted ? 'slow' : 'failed' };
      }
    },
    close: () => {
      isClosed = true;
      for (const key of [...running.keys()]) stop(key);
    },
  };
}

/**
 * Whether a session has worked in a folder: in it, at any depth, or in one that holds it.
 * @param {string} folder
 * @param {readonly { cwd: string | undefined }[]} sessions
 * @returns {boolean}
 */
export function hasWorkedIn(folder, sessions) {
  return sessions.some(({ cwd }) => cwd !== undefined && (holdsPath(folder, cwd) || holdsPath(cwd, folder)));
}

/**
 * Whether the name is where the page has it: the file may have been written since, or be changed there and not saved.
 * @param {string} text
 * @param {NameQuestion} question
 */
function standsAt(text, { name, line, column }) {
  return text.split('\n')[line - 1]?.startsWith(name, column - 1) === true;
}

/**
 * What a name's look-up shows: where it goes at once, if to one place — else all there is to list.
 * @param {NameQuestion} question
 * @param {(asked: import('./language-server.js').Question) => Promise<FoundPlace[]>} ask
 * @param {number} mostUses
 * @returns {Promise<Omit<NamePlaces, 'root'>>}
 */
async function placesOf(question, ask, mostUses) {
  const lines = createLineReader(question.name);
  const definitions = await lines.of(await ask('definition'));
  const implementations = question.intent === 'implementations' ? await lines.of(await ask('implementation')) : [];
  const found = { definitions, implementations };
  const isListed = goalsOf(question.intent, found)?.length !== 0 && onlyGoal(question.intent, found, question) === undefined;
  const used = isListed ? await ask('references') : [];
  const uses = (await lines.of(used.slice(0, mostUses))).filter((use) => !definitions.some((one) => one.path === use.path && one.line === use.line));
  return { definitions, implementations, uses, more: used.length > mostUses };
}

/**
 * The lines at places in files, each file read once.
 * @param {string} name — what a long line is cut around
 */
function createLineReader(name) {
  /** @type {Map<string, Promise<readonly string[]>>} */
  const files = new Map();
  /** @param {string} path */
  const linesOf = (path) => {
    const read = files.get(path) ?? readFile(path, 'utf8').then((text) => text.split(/\r?\n/), () => []);
    files.set(path, read);
    return read;
  };
  return {
    /** @param {readonly FoundPlace[]} places @returns {Promise<Match[]>} — by file and line, a line once */
    async of(places) {
      const once = [...new Map(places.map((place) => [`${place.path}:${place.line}`, place])).values()].toSorted((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1));
      return Promise.all(
        once.map(async ({ path, line }) => {
          const text = (await linesOf(path))[line - 1] ?? '';
          const at = Math.max(0, text.indexOf(name));
          return { path, line, column: at + 1, text: cutAround(text, at) };
        }),
      );
    },
  };
}
