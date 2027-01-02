// @ts-check
// The files and folders that an agent's tools name, by their whole paths: what a file tool is given, what stands in a command, or in
// what a subagent is told to do. A text that the agent writes into a file, or cuts out of one, names nothing: a path in it is what the
// text tells of.
import { posix, win32 } from 'node:path';
import { isRecord, text } from '../public/model/narrow.js';

/** @typedef {{ path: string, isEdit: boolean }} NamedPath — isEdit: a tool that edits files was given it */
/** @typedef {{ platform: string, home: string }} OfComputer — whose paths they are: how it writes them, and its user's home folder */

/** The fields of a tool's input that hold such a text, or words for the user. */
const textFields = new Set(['content', 'new_string', 'old_string', 'edits', 'new_source', 'patch', 'todos', 'questions', 'description']);
const editTools = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'apply_patch']);

/** A path in quotes, whatever is in it; one in the open goes on up to a blank, or to what a shell takes for its own. */
const pathStarts = {
  win32: String.raw`[A-Za-z]:[\\/]|\/[A-Za-z]\/`,
  other: String.raw`~?\/(?!\/)`,
};
/** @param {string} start */
const quotedBy = (start) => new RegExp(String.raw`(["'\x60])((?:${start})[^"'\x60\n]+)\1`, 'g');
/** @param {string} start */
const openBy = (start) => new RegExp(String.raw`(?<![\w.:/\\~"'\x60-])(?:${start})[^\s"'\x60<>|*?;&,()[\]{}$]+`, 'g');
const patterns = {
  win32: { quoted: quotedBy(pathStarts.win32), open: openBy(pathStarts.win32) },
  other: { quoted: quotedBy(pathStarts.other), open: openBy(pathStarts.other) },
};

/**
 * What the tools called in a record name.
 * @param {unknown} record — of a transcript, in Claude Code's form
 * @param {OfComputer} computer
 * @returns {readonly NamedPath[]} — the folder they ran in first, if the record tells it
 */
export function pathsNamed(record, computer) {
  if (!isRecord(record) || record.type !== 'assistant' || !isRecord(record.message) || !Array.isArray(record.message.content)) return [];
  const calls = record.message.content.filter(isRecord).filter(({ type }) => type === 'tool_use');
  if (calls.length === 0) return [];
  const named = calls.flatMap(({ name, input }) => (isRecord(input) ? namedBy(String(name), input, computer) : []));
  const cwd = text(record.cwd);
  if (cwd === undefined || !isWhole(cwd, computer)) return named;
  // a file named from that folder on
  const isEdit = calls.some(({ name, input }) => editTools.has(String(name)) && isRecord(input) && isFromFolder(text(input.file_path), computer));
  return [{ path: cwd, isEdit }, ...named];
}

/** Words of a command with a slash in them, which may be a path from the folder on: no whole path, and no part of an address. */
const fromFolder = /(?<![\w.:/\\~$@-])(?:\.{1,2}[\\/])*[\w.@+-]+(?:[\\/][\w.@+-]+)+/g;
/** What a command writes into a file, or gives to a program to read. */
const hereDocument = /<<-?\s*(["']?)(\w+)\1[\s\S]*?\n\s*\2(?=\s|$)/g;

/**
 * What the commands of a record may name from the folder that they ran in: "cat src/cart.js" in /shop names /shop/src/cart.js. Whether
 * that is there, only the disk tells.
 * @param {unknown} record — of a transcript, in Claude Code's form
 * @param {OfComputer} computer
 * @returns {readonly string[]}
 */
export function pathsFrom(record, { platform }) {
  const cwd = isRecord(record) ? text(record.cwd) : undefined;
  if (cwd === undefined || !isRecord(record) || !isRecord(record.message) || !Array.isArray(record.message.content)) return [];
  const commands = record.message.content.filter(isRecord).flatMap(({ input }) => (isRecord(input) ? (text(input.command) ?? []) : []));
  const words = commands.flatMap((command) => [...command.replace(hereDocument, ' ').matchAll(fromFolder)].map(([path]) => path));
  const { resolve } = platform === 'win32' ? win32 : posix;
  return [...new Set(words.map((path) => resolve(cwd, path)))];
}

/** @param {string} name @param {Record<string, unknown>} input @param {OfComputer} computer @returns {readonly NamedPath[]} */
function namedBy(name, input, computer) {
  return Object.entries(input).flatMap(([field, value]) => {
    if (typeof value !== 'string' || textFields.has(field)) return [];
    if (field === 'file_path' || field === 'notebook_path') return isWhole(value, computer) ? [{ path: value, isEdit: editTools.has(name) }] : [];
    return pathsIn(value, computer).map((path) => ({ path, isEdit: false }));
  });
}

/** Whether a path goes on from the folder that a tool ran in. @param {string | undefined} path @param {OfComputer} computer */
function isFromFolder(path, computer) {
  return path !== undefined && !isWhole(path, computer);
}

/** @param {string} path @param {OfComputer} computer */
function isWhole(path, { platform }) {
  return platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(path) : path.startsWith('/');
}

/** @param {string} words @param {OfComputer} computer @returns {readonly string[]} — each once, those in quotes first */
function pathsIn(words, { platform, home }) {
  const { quoted, open } = platform === 'win32' ? patterns.win32 : patterns.other;
  const inQuotes = [...words.matchAll(quoted)].map(([, , path = '']) => path);
  const inOpen = [...words.replace(quoted, ' ').matchAll(open)].map(([path]) => path.replace(/[.:]+$/, ''));
  return [...new Set([...inQuotes, ...inOpen].map((path) => asWhole(path, { platform, home })))];
}

/** As the computer writes it: from its user's home folder, or by a drive as Git Bash names it. @param {string} path @param {OfComputer} computer */
function asWhole(path, { platform, home }) {
  if (platform !== 'win32') return path.replace(/^~(?=\/)/, () => home);
  return path.replace(/^\/([A-Za-z])\//, (_, drive) => `${drive.toUpperCase()}:/`).replaceAll('\\\\', '\\');
}
