// @ts-check
// File paths in rendered text → links that open the file in the right-hand panel.
import { quotedLines, splitLineNumbers } from '../model/code-gutter.js';
import { fileRefFromHref, findFileRefs, findRelativeRefs, maxDocumentPaths, parseFilesNamed, wholeFileRef } from '../model/file-ref.js';
import { isRecord } from '../model/narrow.js';
import { tellViewer } from './ask-viewer.js';
import { h } from './dom.js';

/**
 * @typedef {{ path: string, line: number | undefined, endLine: number | undefined, anchor?: string | undefined, quoted?: import('../model/quoted-place.js').Quoted | undefined }} FileTarget
 *   — anchor: the place in an HTML page that a link in another one names, escaped as in the link; quoted: the fragment
 *   of the file under the link, by which its line is found in the file as it is now (shown-file.js)
 * @typedef {{ link: HTMLAnchorElement, longer: import('../model/file-ref.js').LongerRef }} Offered — a link to a path
 *   cut at a space, and the whole path through a folder with spaces it may be
 */

/**
 * Paths in text, headings and inline code become links; code blocks and existing links are left alone,
 * except file:/// links, which also open in the panel.
 * @param {DocumentFragment | HTMLElement} root
 */
export function linkFileRefs(root) {
  // one marked already names its file by its whole path
  for (const link of root.querySelectorAll('a[href^="file:"]:not(.file-link)')) {
    const target = fileRefFromHref(link.getAttribute('href') ?? '');
    if (target !== undefined) markFileLink(link, target);
  }
  // inline code that is a path as a whole is one link, spaces and all
  for (const code of root.querySelectorAll('code')) {
    const text = code.textContent;
    const whole = text === null || code.closest('pre, a') !== null ? undefined : wholeFileRef(text);
    if (whole !== undefined) code.replaceChildren(fileLink(whole, whole.text));
  }
  const offered = textsToLink(root).flatMap((node) => linkText(node, findFileRefs(node.data)));
  if (offered.length > 0) void linkWholeWhereFound(offered);
}

/**
 * @param {DocumentFragment | HTMLElement} root
 * @returns {Text[]} — the texts paths are linked in: out of code blocks and links
 */
function textsToLink(root) {
  const walker = document.createTreeWalker(root, window.NodeFilter.SHOW_TEXT);
  /** @type {Text[]} */
  const texts = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node instanceof window.Text && node.parentElement?.closest('pre, a') === null) texts.push(node);
  }
  return texts;
}

/**
 * The paths in a document from a folder it does not tell — src/app.ts:12 — linked where the viewer finds the file, by
 * where the document is and the whole paths in it, links already (linkFileRefs). Asked once for them all; one it finds
 * no file by, or out of its reach, stays text.
 * @param {HTMLElement} root — the document drawn
 * @param {string} documentPath
 */
export async function linkRelativeRefs(root, documentPath) {
  const paths = [...new Set(textsToLink(root).flatMap((node) => findRelativeRefs(node.data).map((ref) => ref.path)))].slice(0, maxDocumentPaths);
  if (paths.length === 0) return;
  const folders = [...new Set([...root.querySelectorAll('a.file-link')].flatMap((link) => link.getAttribute('data-path') ?? []))].slice(0, maxDocumentPaths);
  const files = await filesNamed(documentPath, paths, folders);
  // the texts as they are by now: a whole path through a folder with spaces may have taken words of theirs meanwhile
  for (const node of textsToLink(root)) {
    const found = findRelativeRefs(node.data).flatMap((ref) => {
      const file = files.get(ref.path);
      return file === undefined ? [] : [{ ...ref, path: file }];
    });
    linkText(node, found);
  }
}

/**
 * The files the viewer finds by the paths in a document (server/document-paths.js).
 * @param {string} documentPath
 * @param {readonly string[]} paths
 * @param {readonly string[]} folders — the whole paths in the document
 * @returns {Promise<ReadonlyMap<string, string>>} — by path; none out of the viewer's reach
 */
async function filesNamed(documentPath, paths, folders) {
  const json = await tellViewer('/api/paths/in-document', { document: documentPath, paths, folders });
  return new Map(parseFilesNamed(json).map(({ path, file }) => [path, file]));
}

/**
 * The paths through folders with spaces offered, linked whole where the viewer finds the file — asked once for them
 * all: the words after the link join it. Out of the viewer's reach, or the text changed meanwhile, they stay as they are.
 * @param {readonly Offered[]} offered
 */
async function linkWholeWhereFound(offered) {
  const paths = [...new Set(offered.map(({ longer }) => longer.path))];
  const json = await tellViewer('/api/paths/existing', { paths });
  const existing = new Set(isRecord(json) && Array.isArray(json.existing) ? json.existing.filter((one) => typeof one === 'string') : []);
  for (const { link, longer } of offered) {
    const rest = longer.text.slice((link.textContent ?? '').length);
    const after = link.nextSibling;
    if (!existing.has(longer.path) || !(after instanceof window.Text) || !after.data.startsWith(rest)) continue;
    after.data = after.data.slice(rest.length);
    link.textContent = longer.text;
    markFileLink(link, longer);
    const heading = link.closest('h1, h2, h3, h4, h5, h6');
    if (heading !== null && heading.querySelectorAll('a.file-link').length === 1 && heading.textContent?.trim() === longer.text.trim()) {
      putCaptionInPlaceOf(heading);
    }
  }
}

/**
 * A heading that is nothing but a file path names the code under it: a line of text in its place — the same to the eye
 * (style.css: .file-caption), and no heading where it is copied to.
 * @param {Element} heading
 */
export function putCaptionInPlaceOf(heading) {
  const caption = h('p', { className: 'file-caption' });
  caption.append(...heading.childNodes);
  heading.replaceWith(caption);
}

/**
 * @param {FileTarget} target
 * @param {string} label
 * @returns {HTMLAnchorElement}
 */
export function fileLink(target, label) {
  const link = h('a', { text: label });
  markFileLink(link, target);
  return link;
}

/**
 * @param {Text} node
 * @param {readonly import('../model/file-ref.js').FileRef[]} refs — the paths in it to link
 * @returns {Offered[]} — its links to paths cut at a space, with the whole paths they may be
 */
function linkText(node, refs) {
  const source = node.data;
  if (refs.length === 0) return [];
  /** @type {(Node | string)[]} */
  const parts = [];
  /** @type {Offered[]} */
  const offered = [];
  let position = 0;
  for (const ref of refs) {
    const link = fileLink(ref, ref.text);
    parts.push(source.slice(position, ref.index), link);
    if (ref.longer !== undefined) offered.push({ link, longer: ref.longer });
    position = ref.index + ref.text.length;
  }
  parts.push(source.slice(position));
  node.replaceWith(...parts.filter((part) => part !== ''));
  return offered;
}

/**
 * The file that a link in an HTML page leads to. None for one on another computer's share, \\host\…: Windows signs in there with
 * the user's name and the hash of their password, and a page may come from anywhere.
 * @param {string} address — as the link has it
 * @param {string} pagePath
 * @param {typeof import('file-views').docLinkTarget} docLinkTarget
 * @returns {FileTarget | undefined}
 */
export function pageLinkTarget(address, pagePath, docLinkTarget) {
  const target = /^file:/i.test(address) ? fileRefFromHref(address) : fileFrom(docLinkTarget(pagePath, address));
  if (target === undefined || /^[\\/]{2}/.test(target.path)) return undefined;
  return { ...target, anchor: /#(?!L\d)(.+)$/.exec(address)?.[1] };
}

/**
 * @param {ReturnType<typeof import('file-views').docLinkTarget>} link
 * @returns {FileTarget | undefined}
 */
function fileFrom(link) {
  return link.kind === 'file' ? { path: link.path, line: link.line, endLine: undefined } : undefined;
}

/**
 * The page (app.js) intercepts the click; href is there so the path shows on hover.
 * @param {Element} link
 * @param {FileTarget} target
 */
export function markFileLink(link, target) {
  link.classList.add('file-link');
  link.setAttribute('href', fileAddress(target.path));
  link.setAttribute('data-path', target.path);
  if (target.line !== undefined) link.setAttribute('data-line', String(target.line));
  if (target.endLine !== undefined) link.setAttribute('data-end-line', String(target.endLine));
  link.removeAttribute('target');
  link.removeAttribute('rel');
}

/**
 * A path as an address, to show on hover: a drive's after a slash of its own, one from the root as it starts.
 * @param {string} path
 * @returns {string}
 */
function fileAddress(path) {
  const plain = encodeURI(path.replaceAll('\\', '/')).replaceAll('#', '%23');
  return plain.startsWith('/') ? `file://${plain}` : `file:///${plain}`;
}

/**
 * The target a marked file link points at, or none when the link carries no path.
 * @param {Element} link
 * @returns {FileTarget | undefined}
 */
export function fileLinkTarget(link) {
  const path = link.getAttribute('data-path');
  if (path === null) return undefined;
  const line = lineAttribute(link, 'data-line');
  const lines = quotedUnder(link);
  return { path, line, endLine: lineAttribute(link, 'data-end-line'), quoted: line === undefined || lines === undefined ? undefined : { line, lines } };
}

/**
 * The fragment of a file quoted under a link, each line of it with its number, where the link alone names it: as a caption in an
 * answer, as a heading in a document.
 * @param {Element} link
 * @returns {readonly import('../model/code-gutter.js').QuotedLine[] | undefined} — none where there is no such fragment
 */
function quotedUnder(link) {
  const name = link.closest('.file-caption, h1, h2, h3, h4, h5, h6');
  if (name === null || name.textContent?.trim() !== link.textContent?.trim()) return undefined;
  const block = name.nextElementSibling;
  const code = block?.matches('pre, .code-frame') ? block.querySelector('code') : null;
  const numbered = code === null ? undefined : numberedIn(code);
  return numbered && quotedLines(numbered);
}

/**
 * The numbers and the lines of a fragment: laid out apart in an answer (numberLines in markdown.js), as they were written in a
 * document.
 * @param {Element} code
 * @returns {ReturnType<typeof splitLineNumbers>}
 */
function numberedIn(code) {
  const [numbers = [], lines = []] = ['.gutter', '.code-line'].map((part) => [...code.querySelectorAll(part)].map((one) => (one.textContent ?? '').replace(/\n$/, '')));
  return numbers.length === 0 ? splitLineNumbers(code.textContent ?? '') : { numbers: numbers.join('\n'), code: lines.join('\n') };
}

/**
 * A file at another line than it was linked at: a link to several lines names as many from there on.
 * @param {FileTarget} target
 * @param {number} line
 * @returns {FileTarget}
 */
export function atLine(target, line) {
  const { line: linked, endLine } = target;
  return { ...target, line, endLine: linked === undefined || endLine === undefined ? undefined : endLine + line - linked };
}

/**
 * @param {Element} link
 * @param {string} name
 * @returns {number | undefined}
 */
function lineAttribute(link, name) {
  const value = Number(link.getAttribute(name));
  return Number.isInteger(value) && value > 0 ? value : undefined;
}
