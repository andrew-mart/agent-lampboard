// @ts-check
// One language server at work on one project: its program started, told what to read, and asked where a name in a file is
// defined, implemented and used. It reads the disk itself and watches it; a file asked about is given to it as it is on
// the disk now, and so are the few asked about before.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isRecord } from '../public/model/narrow.js';
import { createLspConnection } from './lsp-connection.js';
import { startProgram } from './program.js';

/**
 * @typedef {{ line: number, character: number }} Position — both from 0
 * @typedef {{ path: string, line: number }} FoundPlace — line: from 1
 * @typedef {{ file: string, text: string, languageId: string, position: Position }} NameInFile — text: the file's now
 * @typedef {'definition' | 'implementation' | 'references'} Question
 * @typedef {{ command: readonly string[], folder: string, env: Readonly<Record<string, string>>, opens: { method: string, params: unknown } | undefined, configuration: (section: string) => unknown, loading: ((onLoaded: () => void) => import('./csharp-loading.js').LoadingWatch) | undefined }} ServerPlan
 *   — command: the program and its arguments; folder: the project's; env: its variables, where the viewer
 *   has none by the name; opens: what tells the server which projects to read;
 *   configuration: its settings, null for its own default; loading: what tells when it has read them — none: it answers
 *   as soon as it has started
 * @typedef {{ isReady: () => boolean, ready: Promise<void>, ended: Promise<Error>, ask: (question: Question, name: NameInFile, signal: AbortSignal) => Promise<FoundPlace[]>, stop: () => void }} LanguageServer
 *   — ready: failed if it ended first; ended: why it did
 */

/** Files kept open in a server: it keeps the projects of those at hand. */
const mostOpen = 8;
/** A server asked to leave is made to after that long. */
const leaveMs = 3000;

/** What the viewer can take: servers that would leave watching files to it watch them themselves. */
const capabilities = { workspace: { configuration: true, workspaceFolders: true }, textDocument: { definition: { linkSupport: true }, implementation: { linkSupport: true } } };

/**
 * @param {ServerPlan} plan
 * @returns {LanguageServer}
 */
export function startLanguageServer({ command, folder, env, opens, configuration, loading }) {
  const child = startProgram(command, { folder, env: { ...env, ...process.env } });
  /** @type {(why: Error) => void} */
  let tellEnd = () => undefined;
  /** @type {Promise<Error>} */
  const ended = new Promise((resolve) => (tellEnd = resolve));
  let said = '';
  child.stderr.on('data', (chunk) => (said = `${said}${chunk}`.slice(-2000)));
  child.once('error', (error) => tellEnd(error));
  child.once('exit', (code) => tellEnd(new Error(`${command[0]} ended with code ${code}: ${said.trim()}`)));

  /** @type {(why?: undefined) => void} */
  let tellLoaded = () => undefined;
  /** @type {Promise<void>} */
  const loaded = new Promise((resolve) => (tellLoaded = resolve));
  const watch = loading?.(tellLoaded);
  const connection = createLspConnection({
    input: child.stdin,
    output: child.stdout,
    answer: (method, params) => (method === 'workspace/configuration' && isRecord(params) && Array.isArray(params.items) ? params.items.map((item) => configuration(isRecord(item) ? String(item.section) : '')) : null),
    told: (method, params) => watch?.told(method, params),
  });
  void ended.then((why) => {
    watch?.stop();
    connection.end(why);
  });

  const start = async () => {
    const root = pathToFileURL(folder).href;
    // it leaves by itself once the viewer's process is gone
    await connection.request('initialize', { processId: process.pid, clientInfo: { name: 'agent-lampboard' }, rootUri: root, workspaceFolders: [{ uri: root, name: folder }], capabilities });
    connection.notify('initialized', {});
    if (opens !== undefined) connection.notify(opens.method, opens.params);
    if (loading !== undefined) await loaded;
  };
  let isReady = false;
  const ready = Promise.race([start(), ended.then((why) => Promise.reject(why))]).then(() => {
    isReady = true;
  });
  // told to whoever waits for it
  ready.catch(() => undefined);

  /** The files open in the server, as it was given them, the one asked about last at the end. */
  /** @type {Map<string, { version: number, text: string }>} */
  const open = new Map();
  /** @param {string} file @param {string} text */
  const give = (file, text) => {
    const known = open.get(file);
    if (known === undefined || known.text === text) return;
    known.version++;
    known.text = text;
    connection.notify('textDocument/didChange', { textDocument: { uri: uriOf(file), version: known.version }, contentChanges: [{ text }] });
  };
  /** @param {string} file */
  const close = (file) => {
    open.delete(file);
    connection.notify('textDocument/didClose', { textDocument: { uri: uriOf(file) } });
  };
  /** The files open given again as they are on the disk now: while one is open, the server does not look there itself. */
  const giveAgain = async () => {
    const now = await Promise.all([...open.keys()].map(async (file) => ({ file, text: await readFile(file, 'utf8').catch(() => undefined) })));
    for (const { file, text } of now) {
      if (text === undefined) close(file);
      else give(file, text);
    }
  };

  let isStopping = false;
  return {
    isReady: () => isReady,
    ready,
    ended,
    async ask(question, { file, text, languageId, position }, signal) {
      await giveAgain();
      const known = open.get(file);
      if (known === undefined) {
        connection.notify('textDocument/didOpen', { textDocument: { uri: uriOf(file), languageId, version: 1, text } });
        open.set(file, { version: 1, text });
      } else {
        give(file, text);
        open.delete(file);
        open.set(file, known);
      }
      const [earliest] = open.keys();
      if (open.size > mostOpen && earliest !== undefined) close(earliest);
      // an import is a declaration to a server, a use to a reader: whoever asks leaves the definitions out
      const context = question === 'references' ? { context: { includeDeclaration: true } } : {};
      return placesOf(await connection.request(`textDocument/${question}`, { textDocument: { uri: uriOf(file) }, position, ...context }, { signal }));
    },
    stop() {
      if (isStopping) return;
      isStopping = true;
      const forced = setTimeout(() => endTree(child), leaveMs);
      void ended.then(() => clearTimeout(forced));
      connection.request('shutdown', undefined).then(
        () => connection.notify('exit', undefined),
        () => undefined, // it ended before it answered
      );
    },
  };
}

/** @param {string} file */
function uriOf(file) {
  return pathToFileURL(file).href;
}

/**
 * The places a server answers with: one, several, or none; as places or as links to them.
 * @param {unknown} answer
 * @returns {FoundPlace[]} — those in files: a server's own made-up sources have no path
 */
function placesOf(answer) {
  const places = Array.isArray(answer) ? answer : [answer];
  return places.flatMap((place) => {
    if (!isRecord(place)) return [];
    const uri = place.uri ?? place.targetUri;
    const range = place.range ?? place.targetSelectionRange;
    const start = isRecord(range) && isRecord(range.start) ? range.start.line : undefined;
    if (typeof uri !== 'string' || !uri.startsWith('file:') || typeof start !== 'number') return [];
    return [{ path: upperDrive(fileURLToPath(uri)), line: start + 1 }];
  });
}

/** A Windows drive's letter as paths are mostly written: servers give it small. @param {string} path */
function upperDrive(path) {
  return /^[a-z]:/.test(path) ? `${path.charAt(0).toUpperCase()}${path.slice(1)}` : path;
}

/** @param {import('node:child_process').ChildProcess} child — ended with what it started */
function endTree(child) {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined);
  else child.kill('SIGKILL');
}
