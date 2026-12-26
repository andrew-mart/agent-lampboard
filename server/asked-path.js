// @ts-check
// The files and folders a page's request is about, for one about another computer's to be answered by the viewer there
// (computers.js). Every request that reads or writes what is on the disk by a path is here, with where it names the path.
import { isRecord, text } from '../public/model/narrow.js';

/** Where the address of a document drawn in the panel starts: /api/folder/<its folder>/<path from it>. */
export const folderPrefix = '/api/folder/';

/**
 * The parameters of an address that name them.
 * @type {ReadonlyMap<string, readonly string[]>}
 */
const parameters = new Map([
  ['/api/file', ['path']],
  ['/api/file/image', ['path']],
  ['/api/file/download', ['path']],
  ['/api/file/blame', ['path']],
  ['/api/file/commit', ['path']],
  ['/api/folder/download', ['path']],
  ['/api/dir', ['path']],
  ['/api/browse', ['path']],
  ['/api/links', ['path', 'root']],
  ['/api/search', ['root', 'file']],
  ['/api/file/upload', ['folder']],
]);

/**
 * The field of a request's JSON that names one.
 * @type {ReadonlyMap<string, string>}
 */
const fields = new Map([
  ['/api/file/save', 'path'],
  ['/api/file/create', 'path'],
  ['/api/names', 'path'],
  ['/api/paths/in-document', 'document'],
]);

/**
 * @param {URL} url
 * @returns {readonly string[]} — none: the request is about something else
 */
export function pathsAsked({ pathname, searchParams }) {
  const names = parameters.get(pathname);
  if (names !== undefined) return names.flatMap((name) => searchParams.get(name) ?? []);
  return pathname.startsWith(folderPrefix) ? [folderAsked(pathname)] : [];
}

/**
 * @param {string} pathname
 * @param {unknown} body — the request's JSON
 * @returns {readonly string[]} — none: the request is about something else
 */
export function pathsTold(pathname, body) {
  const field = fields.get(pathname);
  const path = field === undefined || !isRecord(body) ? undefined : text(body[field]);
  return path === undefined ? [] : [path];
}

/**
 * The folder of a document drawn in the panel, as its address has it (public/model/folder-address.js).
 * @param {string} pathname — starting with the folderPrefix
 * @returns {string}
 */
export function folderAsked(pathname) {
  const [token = ''] = pathname.slice(folderPrefix.length).split('/');
  return Buffer.from(token, 'base64url').toString('utf8');
}
