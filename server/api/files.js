// @ts-check
// What a page asks and tells of the files and folders on the disk, by their paths: a file's text, a picture, a document and
// what lies beside it, its history, a folder, a search, a file saved, made, sent and taken away. Any path is served: the
// page is open only to who the viewer lets in, and other sites cannot reach it (../app.js).
//
// A path may be on another computer. A request about it goes on to the viewer there, and what that one says comes back: so
// each address here says where it names a path, and what answers there is given that path, in place of the request to read it
// from.
import { createReadStream } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { folderFileAt, sandboxPolicy, scrollBridge } from 'file-views/server';
import { maxDocumentPaths, videoTypeOfPath } from '../../public/model/file-ref.js';
import { text } from '../../public/model/narrow.js';
import { folderOrderOf } from '../../public/model/project.js';
import { fileBlame, fileCommit } from '../blame.js';
import { createBrowse } from '../browse.js';
import { filesNamedIn } from '../document-paths.js';
import { createTextFile, fileAt, readImageFile, readTextFile, saveTextFile, wholePath } from '../files.js';
import { isCommit } from '../git.js';
import { fieldsOf, refuse, refuseStranger, sendJson, sendPicture } from '../http.js';
import { fileLinks } from '../links.js';
import { pageScript } from '../page-script.js';
import { createFolderDates, folderAt, listFolder, repositoryOf, searchProject, searchTimeoutMs } from '../project.js';
import { askedBytes, attachment, fileToDownload, folderToZip, uploadFile, writeZip } from '../transfer.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 * @typedef {import('../http.js').Told} Told
 *
 * @typedef {object} FilesDeps
 * @property {(request: import('../http.js').IncomingMessage) => import('../computers.js').Computers} computersOf The other
 *   computers whose files open here, as a request has them.
 * @property {readonly string[]} browse The folders whose files open by a path typed into the page (browse.js), whole paths.
 * @property {Pick<import('../language-servers.js').LanguageServers, 'lookUp'>} languageServers They look names in files up, as
 *   an editor does.
 */

/** What HTTP says of each refusal. */
const statusOf = {
  'not-absolute': 400,
  'not-a-file': 400,
  'not-a-folder': 400,
  'bad-name': 400,
  'bad-pattern': 400,
  outside: 403,
  'no-access': 403,
  'read-only': 403,
  'not-found': 404,
  'no-folder': 404,
  exists: 409,
  changed: 409,
  'too-large': 413,
  binary: 415,
  'not-utf8': 415,
  'not-image': 415,
  'not-video': 415,
  'no-git': 501,
  'computer-away': 502,
};
/** Where a file is to be made or put, what is there by its name and is no file stands in the way. */
const statusOfMaking = { ...statusOf, 'not-a-file': 409 };

/** A text file the panel reads, edits and saves: a long log, an export of notes, up to 20 MB. */
const maxFileBytes = 20 * 1024 * 1024;
/** A file's text as JSON: an escaped character takes up to six bytes. */
const maxSaveBytes = maxFileBytes * 6 + 64 * 1024;
/** Screenshots run to several megabytes. */
const maxImageBytes = 20 * 1024 * 1024;
/** PDFs of scanned pages run large. */
const maxFolderFileBytes = 200 * 1024 * 1024;
const maxUploadBytes = 1024 ** 3;
/** A folder downloaded at once: no more than a zip without its 64-bit records holds, and a download should. */
const maxZipBytes = 2 * 1024 ** 3;
const maxZipEntries = 20_000;
const maxFolderEntries = 5000;
const maxSearchMatches = 1000;
const maxSearchChars = 1000;
/** The paths a page asks about at once, at most. */
const maxPathsAsked = 50;
/** The folders a page asks about at once, at most: all those a long history of sessions ran in. */
const maxFoldersAsked = 1000;
/** How long a repository's folders' dates stay good: then they are found anew, given meanwhile as they were. */
const folderDatesKeptMs = 5000;
/** How long a repository's folders' dates not asked about are kept: a tree not looked at a while is found anew. */
const folderDatesForgetMs = 10 * 60_000;
/** How many files a folder's date is looked for among at most: beyond, the dates are as far as they got. */
const maxDatedFiles = 100_000;

/**
 * @param {FilesDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function fileAddresses({ computersOf, browse, languageServers }) {
  // a folder's date — the latest file in it — found for a repository at once, kept while the tree reads its folders
  const dates = createFolderDates({ now: () => Date.now(), keptMs: folderDatesKeptMs, forgetMs: folderDatesForgetMs, maxFiles: maxDatedFiles });
  const browsed = createBrowse(browse, { home: homedir(), maxEntries: maxFolderEntries, dates });

  /**
   * A request answered by the viewer on another computer, if all the paths it names are there; else by this one.
   * @param {Asked} asked
   * @param {readonly string[]} paths
   * @param {() => Promise<void> | void} answer
   * @param {unknown} [body] - the request's JSON, once it is read
   */
  async function whereItIs(asked, paths, answer, body) {
    const there = computersOf(asked.request).holding(paths);
    if (there === undefined) return answer();
    if ((await there.pass(asked.request, asked.response, body)) === 'away') return sendJson(asked.response, { ok: false, error: 'computer-away' }, 502);
  }

  /**
   * A question about files, by the parameters that name their paths.
   * @param {readonly string[]} names
   * @param {(asked: Asked, ...paths: string[]) => Promise<void> | void} answer — paths: in that order, "" for one not named
   * @returns {(asked: Asked) => Promise<void>}
   */
  const at = (names, answer) => (asked) => {
    const named = names.flatMap((name) => asked.url.searchParams.get(name) ?? []);
    return whereItIs(asked, named, () => answer(asked, ...names.map((name) => param(asked.url, name))));
  };

  /**
   * Something told of a file, by the field that names its path.
   * @param {string} field
   * @param {(told: Told, path: string | undefined) => Promise<void> | void} take
   * @returns {(told: Told) => Promise<void>}
   */
  const toldAt = (field, take) => (told) => {
    const path = text(fieldsOf(told.body)[field]);
    return whereItIs(told, path === undefined ? [] : [path], () => take(told, path), told.body);
  };

  return {
    get: {
      '/api/file': at(['path'], sendFile),
      '/api/file/image': at(['path'], sendImage),
      '/api/file/video': at(['path'], sendVideo),
      '/api/file/download': at(['path'], sendDownload),
      // who last changed each line of the file, and the commit behind one of them
      '/api/file/blame': at(['path'], sendBlame),
      '/api/file/commit': at(['path'], sendCommit),
      '/api/folder/download': at(['path'], sendFolderZip),
      '/api/folder/*': (asked) => {
        const [folder, inside] = folderAsked(asked.rest);
        return whereItIs(asked, [folder], () => sendFolderFile(asked, folder, inside));
      },
      '/api/dir': at(['path'], sendFolder),
      '/api/browse': at(['path'], sendTyped),
      '/api/search': at(['root', 'file'], sendSearch),
      '/api/links': at(['path', 'root'], sendLinks),
    },
    maxBytes: { '/api/file/save': maxSaveBytes, '/api/file/create': maxSaveBytes },
    post: {
      '/api/file/save': toldAt('path', saveFile),
      '/api/file/create': toldAt('path', createFile),
      '/api/names': toldAt('path', async ({ body, response }, path) => {
        const question = nameQuestionOf(body, path);
        if (question === undefined) return refuse(response, 400, 'Bad name to look up');
        return sendJson(response, await languageServers.lookUp(question));
      }),
      '/api/paths/in-document': toldAt('document', async ({ body, request, response }, document) => {
        const asked = namedInDocument(body, document);
        if (asked === undefined) return refuse(response, 400, 'Bad paths');
        return sendJson(response, { files: await filesNamed(asked, computersOf(request)) });
      }),
      // which of the paths a page found are files: a path through a folder with spaces is linked whole only if it is
      // (public/view/file-links.js)
      '/api/paths/existing': (told) =>
        sendExisting(told, { most: maxPathsAsked, address: '/api/paths/existing', isHere: async (path) => (await fileAt(path, homedir())).ok }),
      // which of the folders worked in are folders still: a new workspace's form offers those alone
      // (public/view/folder-offers.js)
      '/api/folders/existing': (told) =>
        sendExisting(told, { most: maxFoldersAsked, address: '/api/folders/existing', isHere: async (path) => (await folderAt(path, homedir())).ok }),
    },
    bytes: { '/api/file/upload': receiveFile },
  };

  /**
   * A project's folder for the file panel: its folders, then its files.
   * @param {Asked} asked — &order=<by name, or by the date modified, the latest first>
   * @param {string} folder
   */
  async function sendFolder({ url, response }, folder) {
    const order = folderOrderOf(url.searchParams.get('order'));
    return sendOutcome(response, await listFolder(folder, { home: homedir(), maxEntries: maxFolderEntries, order, dates }));
  }

  /**
   * What is at a path typed into the page, in the folders given to browse: a file, or a folder with what is in it.
   * @param {Asked} asked — &order=<the folder's>
   * @param {string} path
   */
  async function sendTyped({ url, response }, path) {
    return sendOutcome(response, await browsed.look(path, folderOrderOf(url.searchParams.get('order'))));
  }

  /**
   * A file uploaded from the panel into a folder, its bytes as they are. One too big is refused by its length before anything of
   * it is read.
   * @param {Asked} asked — ?folder=<the folder>&name=<the file>&replace=1: one by that name there gives way
   */
  async function receiveFile(asked) {
    const { request, response } = asked;
    if (!(request.headers['content-type'] ?? '').startsWith('application/octet-stream')) return refuseStranger(asked);
    if (Number(request.headers['content-length'] ?? 0) > maxUploadBytes) {
      request.resume();
      return sendJson(response, { ok: false, error: 'too-large' }, 413);
    }
    return at(['folder'], putFile)(asked);
  }

  /**
   * Answers which of the paths are there, each looked for on the computer it is on.
   * @param {Told} told — { paths: string[] }
   * @param {{ most: number, address: string, isHere: (path: string) => Promise<boolean> }} what
   */
  async function sendExisting({ body, request, response }, { most, address, isHere }) {
    const paths = pathsIn(fieldsOf(body).paths, most);
    if (paths === undefined) return refuse(response, 400, 'Bad paths');
    return sendJson(response, { existing: await computersOf(request).existing(paths, { address, isHere }) });
  }
}

/** What an address says under a name; nothing where it does not. @param {URL} url @param {string} name */
function param(url, name) {
  return url.searchParams.get(name) ?? '';
}

/**
 * What came of something done with a file, as JSON: a refusal by its status.
 * @param {import('../http.js').ServerResponse} response
 * @param {{ ok: true } | { ok: false, error: keyof typeof statusOf }} outcome
 * @param {Readonly<Record<keyof typeof statusOf, number>>} [statuses]
 */
function sendOutcome(response, outcome, statuses = statusOf) {
  return sendJson(response, outcome, outcome.ok ? 200 : statuses[outcome.error]);
}

/** A file's text for the right-hand panel. @param {Asked} asked @param {string} path */
async function sendFile({ response }, path) {
  return sendOutcome(response, await readTextFile(path, { maxBytes: maxFileBytes, home: homedir() }));
}

/**
 * A picture for the right-hand panel's <img>. The file may change, so the browser keeps nothing.
 * @param {Asked} asked
 * @param {string} path
 */
async function sendImage({ response }, path) {
  const outcome = await readImageFile(path, { maxBytes: maxImageBytes, home: homedir() });
  return outcome.ok ? sendPicture(response, outcome, { cacheControl: 'no-store' }) : sendOutcome(response, outcome);
}

/**
 * A video for the right-hand panel's <video>, of any size: it is sent as it is read, and in parts, as the player asks for them.
 * @param {Asked} asked
 * @param {string} path
 */
async function sendVideo(asked, path) {
  const found = await fileAt(path, homedir());
  if (!found.ok) return sendOutcome(asked.response, found);
  const mediaType = videoTypeOfPath(found.path);
  if (mediaType === undefined) return sendOutcome(asked.response, { ok: false, error: 'not-video' });
  return sendInParts(asked, found, { 'Content-Type': mediaType, 'X-Content-Type-Options': 'nosniff' });
}

/** Who last changed each line of a file. @param {Asked} asked @param {string} path */
async function sendBlame({ response }, path) {
  return sendJson(response, await fileBlame(path, { home: homedir(), signal: goneSignal(response) }));
}

/**
 * Aborted once the reply is over — sent, or not waited for any more: the page went on to another file.
 * @param {import('../http.js').ServerResponse} response
 * @returns {AbortSignal}
 */
function goneSignal(response) {
  const gone = new AbortController();
  response.once('close', () => gone.abort());
  return gone.signal;
}

/**
 * A commit a line of the file goes by, as the blame named it.
 * @param {Asked} asked — &commit=<sha>&file=<the file's path in that commit>&old=<before it>
 * @param {string} file
 */
async function sendCommit({ url, response }, file) {
  const commit = param(url, 'commit');
  const path = param(url, 'file');
  if (!isCommit(commit) || path === '') return refuse(response, 400, 'Bad commit or file');
  return sendJson(response, await fileCommit(file, { home: homedir(), commit, path, oldPath: param(url, 'old') || undefined }));
}

/**
 * A file saved on the device that asked under its own name. A download cut midway — a tablet's connection gone — is taken up
 * by the browser from where it stopped.
 * @param {Asked} asked
 * @param {string} path
 */
async function sendDownload(asked, path) {
  const found = await fileToDownload(path, homedir());
  if (!found.ok) return refuse(asked.response, statusOf[found.error], `Cannot download: ${found.error}`);
  return sendInParts(asked, found, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachment(found.name) });
}

/**
 * A file as it is, whole or the part of it asked for (transfer.js: askedBytes): it says that it can be sent in parts, and what it
 * is now, by its ETag and its date.
 * @param {Asked} asked
 * @param {{ path: string, size: number, modifiedAt: number }} file
 * @param {Readonly<Record<string, string>>} as — the headers that tell what it is sent as
 */
async function sendInParts({ request, response }, { path, size, modifiedAt }, as) {
  const etag = `"${size.toString(16)}-${Math.trunc(modifiedAt).toString(16)}"`;
  const lastModified = new Date(modifiedAt).toUTCString();
  const asked = askedBytes({ range: request.headers.range, ifRange: text(request.headers['if-range']) }, { size, etag, lastModified });
  const headers = { ...as, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes', ETag: etag, 'Last-Modified': lastModified };
  if (asked.kind === 'past-end') {
    response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    return;
  }
  let bytes = {};
  if (asked.kind === 'part') {
    const { start, end } = asked;
    bytes = { start, end };
    response.writeHead(206, { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` });
  } else {
    response.writeHead(200, { ...headers, 'Content-Length': String(size) });
  }
  // the device gone midway: nothing to tell it — it asks for the rest when it can
  return sendBytes(response, createReadStream(path, bytes));
}

/**
 * A folder as a zip under its own name, written as its files are read (transfer.js).
 * @param {Asked} asked
 * @param {string} folder
 */
async function sendFolderZip({ response }, folder) {
  const found = await folderToZip(folder, { home: homedir(), maxBytes: maxZipBytes, maxEntries: maxZipEntries });
  if (!found.ok) return refuse(response, statusOf[found.error], `Cannot download the folder: ${found.error}`);
  response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': attachment(found.name), 'Cache-Control': 'no-store' });
  try {
    await writeZip(found.entries, response);
    response.end();
  } catch {
    // a file gone or unreadable midway, or the device gone: the zip cannot be finished — it is cut, not passed off whole
    response.destroy();
  }
}

/**
 * The folder of a document drawn in the panel, and the path from it, as its address has them (public/model/folder-address.js).
 * @param {string} rest — of the address: <the folder's absolute path in base64url>/<path from it, its steps escaped>
 * @returns {[folder: string, inside: string]}
 */
function folderAsked(rest) {
  const [token = '', ...steps] = rest.split('/');
  return [Buffer.from(token, 'base64url').toString('utf8'), steps.join('/')];
}

/**
 * A document drawn in the panel — a page, a PDF — and what it loads beside it, so the page's relative addresses resolve
 * inside its folder. A page comes in a sandbox — also when opened by its address in a tab of its own — that runs no script;
 * with ?scripts=1 it runs them, in an origin of its own: then it cannot reach the viewer's page or read what the viewer
 * sends — nor can the viewer's page read it, so scripts at its end tell the panel its height, its scroll, and the links to
 * files pressed in it, and keep its reader's place as it is made narrower.
 *
 * From there it asks for what lies beside it as another site's page would, so this address alone answers those too (../app.js):
 * one that the browser lets reach the viewer, and that knows a path, can run the script there as its own, or show the picture.
 * @param {Asked} asked — ?scripts=1
 * @param {string} folder
 * @param {string} inside
 */
async function sendFolderFile({ url, response }, folder, inside) {
  /** @type {string} */
  let relative;
  try {
    relative = decodeURIComponent(inside);
  } catch {
    return sendOutcome(response, { ok: false, error: 'not-found' }); // a % that escapes nothing names no file
  }
  // a folder named from the home folder — ~/docs, as an answer links a document there — made whole
  const outcome = await folderFileAt(wholePath(folder, homedir()), relative, { maxBytes: maxFolderFileBytes });
  if (!outcome.ok) return sendOutcome(response, outcome);
  const scripts = param(url, 'scripts') === '1' ? 'on' : 'off';
  const ending = Buffer.from(scripts === 'on' && outcome.mediaType === 'text/html' ? scrollBridge + pageScript : '');
  response.writeHead(200, {
    'Content-Type': outcome.mediaType,
    'Content-Length': outcome.size + ending.length,
    'Content-Security-Policy': sandboxPolicy(scripts),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  return sendBytes(response, createReadStream(outcome.path), ending);
}

/**
 * A file's bytes sent, and what comes after them. The file is let go of in any case: whoever asked may leave midway, or have left
 * before it began, and then Node's pipeline closes nothing.
 * @param {import('../http.js').ServerResponse} response
 * @param {import('node:fs').ReadStream} file
 * @param {Buffer} [ending]
 */
async function sendBytes(response, file, ending) {
  try {
    await pipeline(file, response, { end: false });
    response.end(ending);
  } catch {
    file.destroy();
    response.destroy();
  }
}

/**
 * A project's text searched, for the file panel.
 * @param {Asked} asked — &q=<what>&mode=text|regex&case=1&word=1
 * @param {string} root — the project's folder
 * @param {string} file — the repository that it is in, if it is in one, is searched in place of the folder
 */
async function sendSearch({ url, response }, root, file) {
  const words = param(url, 'q');
  if (words === '' || words.length > maxSearchChars) return refuse(response, 400, 'Bad search');
  /** @type {import('../project.js').SearchQuery} */
  const query = {
    text: words,
    mode: param(url, 'mode') === 'regex' ? 'regex' : 'text',
    caseSensitive: param(url, 'case') === '1',
    wholeWord: param(url, 'word') === '1',
  };
  const repository = file === '' ? undefined : await repositoryOf(file, { home: homedir() });
  return sendOutcome(response, await searchProject(repository ?? root, query, { home: homedir(), maxMatches: maxSearchMatches, timeoutMs: searchTimeoutMs }));
}

/** A file's links in its project: what it imports, and what imports it. @param {Asked} asked @param {string} file @param {string} project */
async function sendLinks({ response }, file, project) {
  const limits = { home: homedir(), maxMatches: maxSearchMatches, maxBytes: maxFileBytes };
  return sendOutcome(response, await fileLinks(file, project, limits));
}

/**
 * A text edited in the panel, saved over its file while the file is the one read; else what the file holds now.
 * @param {Told} told — { content, version }
 * @param {string | undefined} path
 */
async function saveFile({ body, response }, path) {
  const { content, version } = fieldsOf(body);
  if (path === undefined || typeof content !== 'string' || typeof version !== 'string') return refuse(response, 400, 'Bad file save');
  return sendOutcome(response, await saveTextFile(path, { content, version }, { maxBytes: maxFileBytes, home: homedir() }));
}

/**
 * A note saved to a file: a new one, or one there written over when the page says to replace it.
 * @param {Told} told — { content, replace }
 * @param {string | undefined} path
 */
async function createFile({ body, response }, path) {
  const { content, replace } = fieldsOf(body);
  if (path === undefined || typeof content !== 'string' || typeof replace !== 'boolean') return refuse(response, 400, 'Bad file to create');
  return sendOutcome(response, await createTextFile(path, { content, replace }, { maxBytes: maxFileBytes, home: homedir() }), statusOfMaking);
}

/** @param {Asked} asked — see receiveFile @param {string} folder */
async function putFile({ url, request, response }, folder) {
  const existing = param(url, 'replace') === '1' ? 'replace' : 'keep';
  const outcome = await uploadFile(folder, param(url, 'name'), request, { existing, maxBytes: maxUploadBytes, home: homedir() });
  if (!outcome.ok) request.resume();
  return sendOutcome(response, outcome, statusOfMaking);
}

/**
 * The paths a page asks about: none for what is no list of paths, or a longer one than is answered.
 * @param {unknown} asked — string[]
 * @param {number} most
 * @returns {readonly string[] | undefined}
 */
function pathsIn(asked, most) {
  return Array.isArray(asked) && asked.length <= most && asked.every((path) => typeof path === 'string') ? asked : undefined;
}

/**
 * The paths in a document, for the page to link those that lead to files.
 * @typedef {object} NamedInDocument
 * @property {string} document The document's own path.
 * @property {readonly string[]} paths The paths in it to look for: they start from a folder the document does not tell.
 * @property {readonly string[]} folders Its whole paths, a folder's among them.
 *
 * @param {unknown} body — { paths, folders }
 * @param {string | undefined} document
 * @returns {NamedInDocument | undefined}
 */
function namedInDocument(body, document) {
  const { paths, folders } = fieldsOf(body);
  const [asked, whole] = [pathsIn(paths, maxDocumentPaths), pathsIn(folders, maxDocumentPaths)];
  if (document === undefined || !isAbsolute(wholePath(document, homedir())) || asked === undefined || whole === undefined) return undefined;
  return { document, paths: asked, folders: whole };
}

/**
 * The files the paths in a document lead to (document-paths.js), each told by the path as asked; one that leads nowhere is not.
 * One that leads nowhere here may lead to a file on another computer, in a folder the document names there.
 * @param {NamedInDocument} asked
 * @param {import('../computers.js').Computers} computers
 */
async function filesNamed({ document, paths, folders }, computers) {
  const here = await filesNamedIn(document, { paths, folders }, { home: homedir() });
  const missing = paths.filter((path) => !here.some((found) => found.path === path));
  return missing.length === 0 ? here : [...here, ...(await computers.filesNamed({ paths: missing, folders }))];
}

/** @type {readonly import('../../public/model/name-lookup.js').NameIntent[]} */
const nameIntents = ['definition', 'implementations', 'uses'];

/**
 * A name in a file to be looked up by the language servers.
 * @param {unknown} body — { name, line, column, intent }
 * @param {string | undefined} path — the file's
 * @returns {import('../language-servers.js').NameQuestion | undefined}
 */
function nameQuestionOf(body, path) {
  const { name, ...where } = fieldsOf(body);
  const [line, column] = [positive(where.line), positive(where.column)];
  const intent = nameIntents.find((one) => one === where.intent);
  if (typeof name !== 'string' || name === '' || name.length > maxSearchChars || path === undefined || !isAbsolute(path)) return undefined;
  return line === undefined || column === undefined || intent === undefined ? undefined : { name, path, line, column, intent };
}

/** @param {unknown} value @returns {number | undefined} — a whole number from 1 */
function positive(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
