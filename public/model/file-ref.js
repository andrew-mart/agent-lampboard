// @ts-check
// File references in answer text: "D:/dev/x/a.cs:42" → path and line.
import { isRecord, text } from './narrow.js';

/**
 * @typedef {{ text: string, path: string, line: number | undefined, endLine: number | undefined }} LongerRef — the
 *   whole path through a folder with spaces a reference may be, its text running on from the reference's
 * @typedef {{ index: number, text: string, path: string, line: number | undefined, endLine: number | undefined, longer?: LongerRef }} FileRef
 *   — longer: offered where the path is cut at a space a folder's name may go on past; the viewer tells whether it is
 */

/**
 * A path character and a path's last character: a trailing dot ends the sentence, it is not part of the name.
 * Typographic quotes («», “”, ‘’) close the quote around a path, they are not part of it either.
 */
const pathChar = String.raw`[^\s"'\`<>|*?()[\]{},;:«»“”‘’„]`;
const pathEnd = String.raw`[^\s"'\`<>|*?()[\]{},;:.«»“”‘’„]`;
const windowsPath = String.raw`[A-Za-z]:[\\/]${pathChar}*${pathEnd}`;
/**
 * A macOS/Linux path counts as a reference only if it starts with ~ or a common root: otherwise addresses
 * like /api/health, which answers are full of, would become references.
 */
const posixRoots = ['Users', 'home', 'tmp', 'var', 'opt', 'etc', 'usr', 'mnt', 'srv', 'root', 'private', 'Volumes', 'workspace', 'workspaces'];
const posixPath = String.raw`(?:~|/(?:${posixRoots.join('|')}))/${pathChar}*${pathEnd}`;

/**
 * A file:/// address in text — how a path with spaces is written for a terminal, %20 for each: it has no spaces, and
 * ends before the punctuation after it.
 */
const fileAddress = String.raw`file:///[^\s"'\`<>|*?()[\]{},;«»“”‘’„]*[^\s"'\`<>|*?()[\]{},;:.«»“”‘’„]`;

/**
 * A file:/// address, or an absolute path (Windows — forward or back slashes, macOS/Linux — from the root or ~),
 * optionally followed by ":line", ":line-line" or ":line:column". A path does not start inside a word or a URL.
 */
const fileRefPattern = new RegExp(String.raw`(?<![\w/\\.:~])(?:(${fileAddress})|(${windowsPath}|${posixPath})(?::(\d+)(?:-(\d+)|:\d+)?)?)`, 'g');

/**
 * A path from a folder not told — a name, a slash, the rest of it — optionally followed by its line as a whole path is. It
 * starts where a word does: not inside a whole path, a URL or another such path.
 */
const relativeRefPattern = new RegExp(String.raw`(?<![^\s"'\`<>|*?()[\]{},;«»“”‘’„])([^\s"'\`<>|*?()[\]{},;:/\\~«»“”‘’„]+[\\/]${pathChar}*${pathEnd})(?::(\d+)(?:-(\d+)|:\d+)?)?`, 'g');

/**
 * A file extension in a spaced path: 1–10 ASCII letters/digits with at least one letter, so numeric dates or versions
 * ("04.2025", "v1.0") do not cut the path short before its real extension.
 */
const fileExtension = String.raw`(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,10}`;

/**
 * A run of these characters to its end: it cannot stop short of the next one. A word made of runs, dots and
 * parenthesized words is so cut one way only — with runs that could stop anywhere, a word a match fails on is cut every
 * way there is, the time doubling with each letter (29.11.2026: a long word after a path held the page for minutes).
 * @param {string} chars — a character class
 */
function wholeRun(chars) {
  return String.raw`${chars}+(?!${chars})`;
}

/**
 * The rest of a file name with spaces, after a path that ends in a word with no extension: a few more words (allowing
 * balanced parentheses inside the name, like "(копия).pdf"), the last with an extension, then the line — and the name
 * ends there, before a space, punctuation or the text's end.
 */
const nameInner = String.raw`[^\s"'\`<>|*?()[\]{},;:/\\«»“”‘’„]+`;
const nameWord = String.raw`(?:${wholeRun(String.raw`[^\s"'\`<>|*?()[\]{},;:/\\«»“”‘’„.]`)}|\.|\(${nameInner}(?: ${nameInner}){0,3}\))+`;
const spacedName = new RegExp(String.raw`^((?: ${nameWord}){0,6}? ${nameWord}\.${fileExtension})(?::(\d+)(?:-(\d+)|:\d+)?)?(?=$|[\s,;!?)\]»”’"'\`]|\.(?:\s|$))`);

/**
 * The rest of a path through folders whose names have spaces — and possibly a file name with spaces and balanced
 * parentheses too — after a path that ends in a word with no extension. Words after a folder are as often prose —
 * "D:/dev/app файл src/app.ts" — so it is only offered: the viewer tells whether the file is there.
 */
const pathWord = String.raw`[^\s"'\`<>|*?()[\]{},;:«»“”‘’„]+`;
const pathSegmentWord = String.raw`(?:${wholeRun(String.raw`[^\s"'\`<>|*?()[\]{},;:«»“”‘’„.]`)}|\.|\(${pathWord}(?: ${pathWord}){0,3}\))+`;
const throughFolders = new RegExp(String.raw`^((?: ${pathSegmentWord}){0,12}? ${pathSegmentWord}\.${fileExtension})(?::(\d+)(?:-(\d+)|:\d+)?)?(?=$|[\s,;!?)\]»”’"'\`]|\.(?:\s|$))`);

/** How many of a document's paths the viewer looks for at once, at most: those past them stay text. */
export const maxDocumentPaths = 1000;

/**
 * @typedef {{ path: string, file: string }} FileNamed — path: as the document has it; file: the file's whole path
 */

/**
 * The /api/paths/in-document reply, shared with the server: the files the paths in a document lead to; none for a reply of
 * another shape.
 * @param {unknown} json
 * @returns {FileNamed[]}
 */
export function parseFilesNamed(json) {
  const files = isRecord(json) && Array.isArray(json.files) ? json.files.filter(isRecord) : [];
  return files.flatMap((found) => {
    const [path, file] = [text(found.path), text(found.file)];
    return path === undefined || file === undefined ? [] : [{ path, file }];
  });
}

/**
 * @param {string} source
 * @returns {readonly FileRef[]}
 */
export function findFileRefs(source) {
  const pattern = new RegExp(fileRefPattern.source, 'g');
  /** @type {FileRef[]} */
  const refs = [];
  for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
    const [text, address, found, line, endLine] = match;
    const addressed = address === undefined ? undefined : fileRefFromHref(address);
    if (addressed !== undefined) refs.push({ index: match.index, text, ...addressed });
    if (found === undefined) continue;
    const ref = throughSpacedFolders(source, withSpacedName(source, { index: match.index, text, path: withoutPlace(found), line: lineNumber(line), endLine: lineNumber(endLine) }));
    refs.push(ref);
    pattern.lastIndex = ref.index + ref.text.length;
  }
  return refs;
}

/**
 * The paths in a text from a folder it does not tell: src/app.ts:12, docs\plan.md. The viewer tells whether there is such
 * a file (server/document-paths.js): "3/4.5" looks like one too.
 * @param {string} source
 * @returns {readonly FileRef[]}
 */
export function findRelativeRefs(source) {
  return [...source.matchAll(relativeRefPattern)].flatMap((match) => {
    const [text, found, line, endLine] = match;
    const path = found === undefined ? undefined : withoutPlace(found);
    // with neither a line nor an extension — a folder, or words parted by a slash
    if (path === undefined || (line === undefined && !endsInFileName(path))) return [];
    return [{ index: match.index, text, path, line: lineNumber(line), endLine: lineNumber(endLine) }];
  });
}

/**
 * A path without the place in its document a link names after it — report.html#chain-tv: a # after a file's name and
 * its extension, then words and hyphens to its end. A # inside a name stays: D:/dev/C#/, notes#1.md.
 * @param {string} path
 * @returns {string}
 */
function withoutPlace(path) {
  return /^(.*\.[A-Za-z0-9]+)#[\w-]+$/.exec(path)?.[1] ?? path;
}

/**
 * A path cut at a space where the file's name goes on: "D:/docs/Notes from the team.md" is found as "D:/docs/Notes".
 * @param {string} source
 * @param {FileRef} ref
 * @returns {FileRef}
 */
function withSpacedName(source, ref) {
  if (ref.line !== undefined || endsInFileName(ref.path)) return ref;
  const [tail, name, line, endLine] = spacedName.exec(source.slice(ref.index + ref.text.length)) ?? [];
  if (tail === undefined || name === undefined) return ref;
  return { index: ref.index, text: ref.text + tail, path: ref.path + name, line: lineNumber(line), endLine: lineNumber(endLine) };
}

/**
 * A path cut at a space where a folder's name goes on: the whole one offered, for the viewer to find the file there.
 * @param {string} source
 * @param {FileRef} ref
 * @returns {FileRef}
 */
function throughSpacedFolders(source, ref) {
  if (ref.line !== undefined || endsInFileName(ref.path)) return ref;
  const [tail, rest, line, endLine] = throughFolders.exec(source.slice(ref.index + ref.text.length)) ?? [];
  if (tail === undefined || rest === undefined || !/[\\/]/.test(rest)) return ref;
  return { ...ref, longer: { text: ref.text + tail, path: ref.path + rest, line: lineNumber(line), endLine: lineNumber(endLine) } };
}

/**
 * A path from its start to its end, spaces in its names allowed, optionally followed by its line: what inline code
 * holds when it is a path.
 */
const wholePath = new RegExp(String.raw`^((?:[A-Za-z]:[\\/]|~/|/(?:${posixRoots.join('|')})/)[^"<>|*?:\n\`]*[^"<>|*?:\n\`\s.])(?::(\d+)(?:-(\d+)|:\d+)?)?$`);

/**
 * The path inline code is as a whole, spaces in the names of its folders included: `D:/docs/20261016 - hosting/` is one
 * path, which text ends at its first space. None for code that is no path or one found whole in text as it is — nor for
 * code where the name of a file ends before it does: `D:/docs/a.md and b.md` is a file and words.
 * @param {string} code
 * @returns {FileRef | undefined}
 */
export function wholeFileRef(code) {
  const [first] = findFileRefs(code);
  if (first === undefined || first.index !== 0 || first.text === code || first.line !== undefined || endsInFileName(first.path)) return undefined;
  const [text, path, line, endLine] = wholePath.exec(code) ?? [];
  if (text === undefined || path === undefined) return undefined;
  return { index: 0, text, path, line: lineNumber(line), endLine: lineNumber(endLine) };
}

/**
 * @param {string} path
 * @returns {boolean} — whether its last name has an extension
 */
function endsInFileName(path) {
  return /\.[A-Za-z0-9]+$/.test(path.split(/[\\/]/).pop() ?? '');
}

/**
 * @param {string | undefined} value
 * @returns {number | undefined}
 */
function lineNumber(value) {
  return value === undefined ? undefined : Number(value);
}

/**
 * A link `file:///D:/dev/x%20y/z.md` or `file:///Users/ann/z.md`; the line follows the path after ":" or comes in a "#L42" fragment;
 * another fragment — a place in the document — opens the document.
 * @param {string} href
 * @returns {{ path: string, line: number | undefined, endLine: number | undefined } | undefined}
 */
export function fileRefFromHref(href) {
  const match = /^file:\/\/(?:\/([A-Za-z]:\/[^#]*?)|(\/[^#]*?))(?::(\d+)(?:-(\d+))?)?(?:#(?:L(\d+)|[^#]*))?$/i.exec(href);
  const encoded = match?.[1] ?? match?.[2];
  if (match === null || encoded === undefined) return undefined;
  return { path: safeDecode(encoded), line: lineNumber(match[3] ?? match[5]), endLine: lineNumber(match[4]) };
}

/**
 * The file of this computer an address names — an image's in an answer: a path from a drive, the root or the home
 * folder, or a file:/// link. None for an address on the web, or a path from a folder the answer does not name.
 * @param {string} href
 * @returns {string | undefined}
 */
export function localFileOf(href) {
  if (/^file:/i.test(href)) return fileRefFromHref(href)?.path;
  return /^(?:[A-Za-z]:[\\/]|~\/|\/(?!\/))/.test(href) ? href : undefined;
}

/**
 * @param {string} value
 * @returns {string}
 */
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value; // broken %-sequence — show the path as is
  }
}

/**
 * The pictures the file panel shows as pictures, by extension. Only raster ones: an SVG from the viewer's own address
 * could run a script in its page, so it is shown as text.
 * A Map, not an object: an extension such as .constructor must not find the object's own properties.
 * @type {ReadonlyMap<string, string>}
 */
const imageTypes = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  // a scan: the panel draws it (file-views), as browsers but Safari do not
  ['tif', 'image/tiff'],
  ['tiff', 'image/tiff'],
]);

/**
 * The videos the file panel plays, by extension.
 * @type {ReadonlyMap<string, string>}
 */
const videoTypes = new Map([['mp4', 'video/mp4']]);

/**
 * @param {string} path
 * @returns {string | undefined} — the media type of the picture at path; none when it is not one
 */
export function imageTypeOfPath(path) {
  return imageTypes.get(extensionOf(path));
}

/**
 * @param {string} path
 * @returns {string | undefined} — the media type of the video at path; none when it is not one
 */
export function videoTypeOfPath(path) {
  return videoTypes.get(extensionOf(path));
}

/** In small letters, "" for a path without one. @param {string} path */
function extensionOf(path) {
  return /\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
}
