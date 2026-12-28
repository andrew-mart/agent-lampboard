// @ts-check
// A file on the viewer's computer read as text, to be shown in the side panel or edited there.
import { isRecord, text } from '../model/narrow.js';
import { askViewer, refusalIn } from './ask-viewer.js';

/** Why there is no text. */
/** @type {Readonly<Record<string, string>>} */
const refusals = {
  'not-found': 'File not found: it was deleted, renamed, or the path is not exact.',
  'too-large': 'The file is larger than 20 MB and is not shown.',
  binary: 'This is not a text file.',
  'not-a-file': 'This is a folder, not a file.',
  'not-absolute': 'The path is not absolute — it is unclear which folder it is relative to.',
};

/**
 * @typedef {object} NoText
 * @property {false} ok
 * @property {string} message — why, for the reader
 * @property {boolean} isFolder — there is a folder at the path
 */

/**
 * @param {string} path
 * @returns {Promise<{ ok: true, text: string, version: string } | NoText>} — version: the file's as it was read, for a save
 *   over it (server/files.js)
 */
export async function readFile(path) {
  const answer = await askViewer('/api/file', { path });
  const refusal = refusalIn(answer);
  const file = isRecord(answer) ? answer : {};
  const [content, version] = [text(file.content), text(file.version)];
  if (refusal === undefined && content !== undefined && version !== undefined) return { ok: true, text: content, version };
  return { ok: false, message: refusals[refusal ?? 'no-answer'] ?? 'Could not get the file from the viewer.', isFolder: refusal === 'not-a-file' };
}
