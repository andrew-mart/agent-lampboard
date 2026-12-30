// @ts-check
// The files and folders of the viewer's computer, as the page asks its viewer for them: a project for the side panel, the
// branch of a session's folder and its changes, and what is on the disk for a path that is typed.
import { parseFileBlame, parseFileCommit } from '../model/blame.js';
import { asListing, parseBrowsed } from '../model/browse.js';
import { parseBranchChanges, parseFileVersions } from '../model/branch-changes.js';
import { downloadAddress } from '../model/download-address.js';
import { lookUpName } from '../model/name-lookup.js';
import { isRecord, text } from '../model/narrow.js';
import { pathOffers, pathTyped } from '../model/pins.js';
import { parseFileLinks, parseFolderListing, parseSearchFound, parseUploadOutcome } from '../model/project.js';
import { parseWorkTrees } from '../model/work-trees.js';
import { answerMs, askViewer, refusalIn, tellViewer } from './ask-viewer.js';
import { isHomeScreenApp } from './page-address.js';
import { revalidatedPoll } from './revalidated-polls.js';

/**
 * @typedef {import('./file-panel.js').Project} Project
 * @typedef {import('../model/project.js').FolderOrder} FolderOrder — by name, or by date modified
 */

/**
 * How long a name is waited for: the viewer gives a language server 25 s of it (server/language-servers.js: lookUp), and another
 * computer 8 s more to be reached (server/computers.js).
 */
const lookUpMs = 40_000;
/** A file of which nothing goes for so long, and nothing comes, was lost on its way: those behind it wait for it to end. */
const stalledMs = 2 * 60_000;

/**
 * A project: its folders, its text searched, what a file in it imports, its files downloaded and uploaded.
 * @param {string} root — its folder
 * @returns {Project}
 */
export function projectAt(root) {
  return {
    root,
    listFolder,
    search: (query) => searchIn(root, query),
    lookUp: (asked) => lookUpName({ askServer: askLanguageServer, search: (query) => searchIn(root, query, asked.place.path) }, asked),
    links: async (path) => parseFileLinks(await askViewer('/api/links', { path, root })),
    ofBranch: {
      name: async () => branchIn(await askViewer('/api/branch', { folder: root })),
      changes: changesOf({ kind: 'folder', id: root }),
    },
    transfer: {
      address: (path, kind) => downloadAddress(path, kind, { opens: isHomeScreenApp() ? 'safari' : 'this-browser', origin: location.origin }),
      upload,
    },
  };
}

/**
 * A folder opened by its path, as a project of its own: listed as the path was looked for, what leads out of the folders
 * given to browse left out.
 * @param {string} root
 * @returns {Project}
 */
export function browsedProjectAt(root) {
  return { ...projectAt(root), key: 'browse', listFolder: async (path, order) => asListing(await lookAt(path, order)) };
}

/**
 * The branch checked out now in the folder of a session, or of a terminal.
 * @param {import('../model/herdr.js').Opened} opened
 * @param {import('./ask-viewer.js').Patience} patience
 * @returns {Promise<string | undefined>} — none outside a repository, or when the viewer does not say
 */
export async function branchOf(opened, patience) {
  return branchIn(await askViewer('/api/branch', folderAsked(opened), patience));
}

/**
 * The work trees that a session works in, asked for again and again: the very same while they are.
 * @param {string} session
 */
export function workTreesOf(session) {
  return revalidatedPoll(`/api/work-trees?session=${session}`, parseWorkTrees);
}

/** @param {unknown} answer */
function branchIn(answer) {
  return isRecord(answer) ? text(answer.branch) : undefined;
}

/**
 * What that branch changed, and what the viewer keeps of it; what the branch of another work tree did, that is worked in there; or of
 * any folder.
 * @param {import('../model/herdr.js').Opened | { kind: 'folder', id: string }} place — id: of a folder its whole path
 * @returns {import('./branch-review.js').ChangesSource}
 */
export function changesOf(place) {
  /** @param {string | undefined} folder */
  const inside = (folder) => (folder !== undefined ? { folder } : place.kind === 'folder' ? { folder: place.id } : folderAsked(place));
  return {
    key: `${place.kind}:${place.id}`,
    trees: async () => (place.kind === 'session' ? parseWorkTrees(await askViewer('/api/work-trees', { session: place.id }, { withinMs: answerMs })) : []),
    // whoever comes to them meanwhile waits for this answer: a large branch takes long, and the viewer says so
    load: async ({ folder, ...asked }) => parseBranchChanges(await askViewer('/api/changes', { ...inside(folder), ...asked }, { withinMs: answerMs })),
    loadVersions: async ({ mode, folder, branch }, { commit, path, from, to }) => parseFileVersions(await askViewer('/api/changes/versions', { ...inside(folder), mode, branch, commit, path, from, to })),
    loadBlame: async ({ folder, branch }, { path, commit, isBefore }, signal) =>
      parseFileBlame(await askViewer('/api/changes/blame', { ...inside(folder), branch, path, commit, before: isBefore ? 1 : undefined }, { signal })),
    loadCommit: async ({ folder }, { sha, path, oldPath }) => parseFileCommit(await askViewer('/api/changes/commit', { ...inside(folder), commit: sha, path, old: oldPath })),
    // they are kept where the folder is, which may be another computer
    mark: async ({ folder = place.kind === 'folder' ? place.id : undefined }, marks, viewed) =>
      refusalIn(await tellViewer('/api/changes/viewed', { ...(folder === undefined ? {} : { folder }), marks, viewed })) === undefined,
    chooseParent: async ({ folder }, branch, parent) => refusalIn(await tellViewer('/api/changes/parent', { ...inside(folder), branch, parent })) === undefined,
  };
}

/**
 * The same, by the key of such a source: the browser keeps by it over a reload what was put away.
 * @param {string} key
 * @returns {import('./branch-review.js').ChangesSource | undefined} — none: nothing has such a key
 */
export function changesByKey(key) {
  const [, kind, id] = /^(session|pane|folder):(.+)$/s.exec(key) ?? [];
  return id !== undefined && (kind === 'session' || kind === 'pane' || kind === 'folder') ? changesOf({ kind, id }) : undefined;
}

/** The folder of what is open, as a request names it. @param {import('../model/herdr.js').Opened} opened */
function folderAsked({ kind, id }) {
  return kind === 'session' ? { session: id } : { pane: id };
}

/**
 * What is at a path in the folders the viewer was given to browse.
 * @param {string} path — whole, or from the home folder
 * @param {FolderOrder} [order] - how a folder there is listed
 */
export async function lookAt(path, order = 'name') {
  return parseBrowsed(await askViewer('/api/browse', { path, order }));
}

/**
 * What a path being typed may go on to: what is in the folder it has come to.
 * @param {string} typed
 * @returns {Promise<readonly import('../model/pins.js').PathOffer[]>}
 */
export async function pathsOnDisk(typed) {
  const where = pathTyped(typed);
  if (where === undefined) return [];
  const listing = await listFolder(where.folder, 'name');
  return listing?.ok === true ? pathOffers(where, listing.entries) : [];
}

/**
 * The names of the folders in a folder; none when the viewer could not list it.
 * @param {string} folder
 * @returns {Promise<readonly string[]>}
 */
export async function foldersIn(folder) {
  const listing = await listFolder(folder, 'name');
  return listing?.ok === true ? listing.entries.filter((entry) => entry.kind === 'folder').map((entry) => entry.name) : [];
}

/**
 * Which of the folders are folders on the viewer's computer, as asked; none when it could not tell.
 * @param {readonly string[]} folders
 * @returns {Promise<readonly string[] | undefined>}
 */
export async function foldersThere(folders) {
  const answer = await tellViewer('/api/folders/existing', { paths: folders });
  return isRecord(answer) && Array.isArray(answer.existing) ? answer.existing.filter((one) => typeof one === 'string') : undefined;
}

/** A folder's folders and files. @param {string} path @param {FolderOrder} order */
async function listFolder(path, order) {
  return parseFolderListing(await askViewer('/api/dir', { path, order }));
}

/**
 * The project's text searched — or, for a name in a file, the repository's the file is in.
 * @param {string} root
 * @param {import('../model/project.js').SearchQuery} query
 * @param {string} [file]
 */
async function searchIn(root, query, file) {
  const asked = { root, q: query.text, mode: query.mode, case: query.caseSensitive ? '1' : '0', word: query.wholeWord ? '1' : '0', file };
  return parseSearchFound(await askViewer('/api/search', asked));
}

/**
 * A name in a file looked up by the viewer's language servers.
 * @param {import('../model/name-lookup.js').NameAsked} asked
 * @returns {Promise<unknown>} — the reply, none when there was no answer
 */
async function askLanguageServer({ place: { name, path, line, column }, intent }) {
  return tellViewer('/api/names', { name, path, line, column, intent }, { withinMs: lookUpMs });
}

/**
 * A file uploaded into a folder under a name; one by that name there kept — the upload refused — or replaced. Sent by
 * XMLHttpRequest, its bytes sent told as they go: fetch tells nothing of a body on its way.
 * @type {import('./project-view.js').Transfer['upload']}
 */
function upload(folder, file, name, existing, progress) {
  const asked = new URLSearchParams({ folder, name, ...(existing === 'replace' ? { replace: '1' } : {}) });
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open('POST', `/api/file/upload?${asked}`);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.setRequestHeader('X-Viewer', '1');
    request.responseType = 'json';
    const startedAt = performance.now();
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let givingUp;
    /** @param {number} ms */
    const waitOn = (ms) => {
      clearTimeout(givingUp);
      givingUp = setTimeout(() => request.abort(), ms);
    };
    request.upload.addEventListener('progress', (event) => {
      waitOn(stalledMs);
      progress(event.loaded);
    });
    // a proxy may have taken all of it, and pass it on only now: that takes as long once more
    request.upload.addEventListener('load', () => waitOn(stalledMs + performance.now() - startedAt));
    // after the reply, or none; a reply that is no JSON comes as null, a failure
    request.addEventListener('loadend', () => {
      clearTimeout(givingUp);
      resolve(request.status === 0 ? { ok: false, error: 'no-answer' } : parseUploadOutcome(request.response));
    });
    waitOn(stalledMs);
    request.send(file);
  });
}
