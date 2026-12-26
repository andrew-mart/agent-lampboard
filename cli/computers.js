// @ts-check
// The settings file of the other computers whose files open here (--computers): a JSON list, a computer in each item —
// its folders, the viewer that runs there and the way to it. A mistake in it is told by the computer and the setting: the
// viewer does not start with half of them. It is written by hand and never by the viewer, so it is not among the files the
// viewer keeps (server/viewer-state.js).
import { readFile } from 'node:fs/promises';
import { validateHeaderName, validateHeaderValue } from 'node:http';
import { isAbsolute } from 'node:path';
import { isWholeAnywhere } from '../public/model/computers.js';
import { isRecord, text } from '../public/model/narrow.js';
import { wholePath } from '../server/files.js';
import { pageAddressOf } from './args.js';

/**
 * @typedef {import('../server/other-viewer.js').Computer} Computer
 * @typedef {{ ok: true, computers: readonly Computer[] } | { ok: false, error: string }} ComputersRead
 * @typedef {{ ok: true, computer: Computer } | { ok: false, error: string }} ComputerRead
 */

const settings = ['name', 'folders', 'viewer', 'tunnel', 'headers'];

/**
 * @param {string} file
 * @param {{ home: string, asked: 'by-name' | 'by-default' }} options — by-default: the one looked for unasked, in the
 *   settings folder, may not be there
 * @returns {Promise<ComputersRead>}
 */
export async function readComputers(file, { home, asked }) {
  /** @type {string} */
  let source;
  try {
    source = await readFile(file, 'utf8');
  } catch (error) {
    if (asked === 'by-default' && error instanceof Error && 'code' in error && error.code === 'ENOENT') return { ok: true, computers: [] };
    return { ok: false, error: `Cannot read ${file}: ${error instanceof Error ? error.message : String(error)}` };
  }
  const read = parseComputers(source, home);
  return read.ok ? read : { ok: false, error: `${file}: ${read.error}` };
}

/**
 * @param {string} source — the file's text
 * @param {string} home — what a tunnel's socket in the home folder (~/…) is counted from
 * @returns {ComputersRead}
 */
export function parseComputers(source, home) {
  /** @type {unknown} */
  let listed;
  try {
    listed = JSON.parse(source);
  } catch (error) {
    return { ok: false, error: `this is not JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!Array.isArray(listed)) return { ok: false, error: 'expected a list of computers: [{ "name": …, "folders": […], "viewer": … }]' };
  /** @type {Computer[]} */
  const computers = [];
  for (const [at, item] of listed.entries()) {
    const read = parseComputer(item, home);
    if (!read.ok) return { ok: false, error: `computer ${at + 1}${named(item)}: ${read.error}` };
    computers.push(read.computer);
  }
  return { ok: true, computers };
}

/** @param {unknown} item */
function named(item) {
  const name = isRecord(item) ? nameOf(item.name) : undefined;
  return name === undefined ? '' : ` (${name})`;
}

/**
 * @param {unknown} item
 * @param {string} home
 * @returns {ComputerRead}
 */
function parseComputer(item, home) {
  if (!isRecord(item)) return { ok: false, error: 'expected its settings: { "name": …, "folders": […], "viewer": … }' };
  const unknown = Object.keys(item).find((key) => !settings.includes(key));
  if (unknown !== undefined) return { ok: false, error: `"${unknown}" is no setting; there are ${settings.join(', ')}` };
  const name = nameOf(item.name);
  if (name === undefined) return { ok: false, error: '"name" must be what to call it, such as "PC"' };
  const folders = Array.isArray(item.folders) ? item.folders : [];
  const partial = folders.find((folder) => !isFolder(folder));
  if (folders.length === 0 || partial !== undefined) return { ok: false, error: `"folders" must be whole paths on that computer, such as ["D:/"] or ["/srv", "/home/ann"]${partial === undefined ? '' : `, not ${JSON.stringify(partial)}`}` };
  const viewer = pageAddressOf(text(item.viewer) ?? '');
  if (viewer === undefined) return { ok: false, error: '"viewer" must be the address the viewer is opened at on that computer, such as "http://127.0.0.1:7788"' };
  const tunnel = item.tunnel === undefined ? undefined : tunnelOf(item.tunnel, home);
  if (item.tunnel !== undefined && tunnel === undefined) return { ok: false, error: '"tunnel" must be where the tunnel to that computer starts here: a port, such as 7789, or the whole path of a socket' };
  const headers = headersOf(item.headers);
  if (headers === undefined) return { ok: false, error: '"headers" must be the headers a login in front of that viewer takes: { "Name": "value" }' };
  return { ok: true, computer: { name, folders: folders.filter(isFolder), viewer, tunnel, headers } };
}

/**
 * @param {unknown} value
 * @returns {string | undefined}
 */
function nameOf(value) {
  return text(value)?.trim() || undefined;
}

/**
 * @param {unknown} folder
 * @returns {folder is string} — a whole path; that computer's system may not be this one's
 */
function isFolder(folder) {
  return typeof folder === 'string' && isWholeAnywhere(folder);
}

/**
 * @param {unknown} value
 * @param {string} home
 * @returns {import('../server/other-viewer.js').TunnelEnd | undefined}
 */
function tunnelOf(value, home) {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 && value < 65536 ? { port: value } : undefined;
  const socketPath = wholePath(text(value) ?? '', home);
  return isAbsolute(socketPath) ? { socketPath } : undefined;
}

/**
 * @param {unknown} value
 * @returns {Readonly<Record<string, string>> | undefined} — none for what cannot be sent; no headers when none are given
 */
function headersOf(value) {
  if (value === undefined) return {};
  if (!isRecord(value)) return undefined;
  /** @type {Record<string, string>} */
  const headers = {};
  for (const [name, given] of Object.entries(value)) {
    if (typeof given !== 'string' || !canBeSent(name, given)) return undefined;
    headers[name] = given;
  }
  return headers;
}

/**
 * @param {string} name
 * @param {string} value
 */
function canBeSent(name, value) {
  try {
    validateHeaderName(name);
    validateHeaderValue(name, value);
    return true;
  } catch {
    return false; // what they are for: they throw on a name or a value no header can have
  }
}
