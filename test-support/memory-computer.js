// What a viewer in memory (memory-viewer.js) tells of its computer, as the server tells it: what is on its disk, and of the
// rest that there is nothing — no folder is a git repository, no editor and no language server is there, no processor is
// busy. A test about any of that gives the answer itself (byTest.answers).
import { opensAt } from './clock.js';
import { folderOf, wholePath } from './memory-disk.js';
import { ofSession, refusal, refusalWith } from './memory-line.js';

/** @typedef {import('./memory-line.js').Reply} Reply */

const done = { ok: true };
/**
 * A reply about the folder of what the page shows, a session or a terminal: asked of neither, it cannot be given.
 * @param {Reply} reply
 * @returns {Reply}
 */
const ofShown = (reply) => (asked) => (asked.query.pane === undefined && asked.query.folder === undefined ? ofSession(() => reply(asked))(asked) : reply(asked));
/** The version of a file: another for each text it holds. @param {string} text */
const versionOf = (text) => `of ${text}`;
/** The ways to count a branch's changes. @type {ReadonlySet<unknown>} */
const changesModes = new Set(['own', 'net', 'common', 'merges']);
/** What git says of a folder with no repository. */
const noRepository = () => ({ ok: false, error: 'not-a-repository' });

/**
 * @param {ReturnType<typeof import('./memory-disk.js').createMemoryDisk>} disk
 * @returns {Record<string, Reply>} — the replies, by the request
 */
export function createMemoryComputer(disk) {
  return {
    'GET /api/machine': () => ({ instance: '6f1c2a3b-0000-4000-8000-000000000000', port: 80, editor: false, vscode: false, separator: '/', browse: [], computers: [] }),
    // files of no other computer open here
    'GET /api/computers': () => [],
    'GET /api/system': () => ({ cpu: 0, memory: { used: 0, total: 2 ** 35 } }),
    'GET /api/system/processes': ({ query: { by } }) => (by === undefined ? undefined : { by, processes: [] }),
    'GET /api/file': ({ query: { path = '' } }) => {
      const content = disk.textOf(path);
      return content === undefined ? refusal('not-found', 404) : { ok: true, path: wholePath(path), content, version: versionOf(content), size: content.length, modifiedAt: opensAt };
    },
    'POST /api/file/save': ({ body: { path, content, version } }) => {
      if (typeof path !== 'string' || typeof content !== 'string' || typeof version !== 'string') return undefined;
      const there = disk.textOf(path);
      if (there === undefined) return refusal('not-found', 404);
      if (version !== versionOf(there)) return refusalWith({ error: 'changed', content: there, version: versionOf(there) }, 409);
      disk.write(path, content);
      return { ok: true, version: versionOf(content) };
    },
    'GET /api/dir': ({ query: { path = '' } }) => {
      if (disk.kindAt(path) !== 'folder') return refusal('not-found', 404);
      return { ok: true, path, entries: disk.entriesOf(path), more: false };
    },
    // no folder is given for its files to open by their paths
    'GET /api/browse': ({ query: { path } }) => (path === undefined ? undefined : refusal('outside', 403)),
    'GET /api/search': ({ query: { root = '', q: text = '', mode, case: isCaseKept, word } }) => {
      if (text === '') return undefined;
      if (disk.kindAt(root) !== 'folder') return refusal('not-found', 404);
      const matches = disk.linesWith(root, { text, mode: mode === 'regex' ? 'regex' : 'text', caseSensitive: isCaseKept === '1', wholeWord: word === '1' });
      return { ok: true, root, matches, more: false };
    },
    'GET /api/links': ({ query }) => ('path' in query && 'root' in query ? { ok: true, imports: [], importedBy: [], more: false } : undefined),
    'GET /api/branch': ofShown(() => ({})),
    'GET /api/work-trees': ofSession(() => ({ trees: [] })),
    'GET /api/changes': ofShown(({ query: { mode } }) => (mode === undefined || changesModes.has(mode) ? noRepository() : undefined)),
    'GET /api/changes/versions': ofShown(({ query }) => (['mode', 'path', 'from', 'to'].every((field) => field in query) ? noRepository() : undefined)),
    'GET /api/changes/blame': ofShown(({ query }) => ('path' in query ? noRepository() : undefined)),
    'GET /api/changes/commit': ofShown(({ query }) => ('path' in query && 'commit' in query ? noRepository() : undefined)),
    'POST /api/changes/viewed': ({ body: { marks, viewed } }) => (Array.isArray(marks) && marks.every((mark) => /^[\w-]{22}$/.test(String(mark))) && typeof viewed === 'boolean' ? done : undefined),
    'POST /api/changes/parent': ({ body: { session, pane, folder, branch } }) => ([session, pane, folder].some((place) => typeof place === 'string') && typeof branch === 'string' ? noRepository() : undefined),
    'GET /api/changes/file': ofShown(({ query }) => (['base', 'path', 'status'].every((field) => field in query) ? noRepository() : undefined)),
    'GET /api/file/blame': noRepository,
    'POST /api/file/create': ({ body: { path, content, replace } }) => {
      if (typeof path !== 'string' || typeof content !== 'string' || typeof replace !== 'boolean') return undefined;
      if (disk.kindAt(folderOf(path)) !== 'folder') return refusal('no-folder', 404);
      if (disk.kindAt(path) === 'file' && !replace) return refusal('exists', 409);
      disk.write(path, content);
      return { ok: true, path };
    },
    'POST /api/folders/existing': ({ body: { paths } }) => (Array.isArray(paths) ? { existing: paths.filter((path) => disk.kindAt(path) === 'folder') } : undefined),
    'POST /api/folder/open': ({ body: { folder, path } }) => {
      if (typeof folder === 'string') return disk.kindAt(folder) === 'folder' ? done : { ok: false, error: 'not-there' };
      if (typeof path === 'string') return disk.kindAt(path) === 'file' ? done : { ok: false, error: 'not-there' };
      return undefined;
    },
    'POST /api/names': () => ({ ok: false, error: 'no-server' }),
    'POST /api/open-in-editor': () => ({ ok: false, error: 'no-editor' }),
    'POST /api/vscode/desktop': () => ({ ok: false, error: 'no-vscode' }),
  };
}
