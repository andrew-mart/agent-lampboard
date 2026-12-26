// @ts-check
// Images in transcript entries. A page gets links to them instead of their bytes, and loads an image when it scrolls into
// view. The transcript cache keeps only the place of each image. A link names the session that was asked for, so whoever
// sends an entry makes the links (withImageLinks). /api/image finds an image by its link.
import { isRecord, text } from '../public/model/narrow.js';
import { readLineAt } from './tail.js';

/**
 * Only raster images are served: an SVG from the viewer's own address could run a script in its page.
 * @type {ReadonlySet<string>}
 */
const rasterTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/**
 * @typedef {{ ok: true, mediaType: string, bytes: Buffer } | { ok: false, error: 'not-found' | 'not-raster' }} ImageOutcome
 *
 * Where an image is in a transcript.
 * @typedef {object} ImagePlace
 * @property {number} at The byte where the line of its entry starts.
 * @property {number} n Its number among the images of the entry, from 0 on (mapImages).
 */

/**
 * The n-th image of the entry on the transcript line that starts at byte lineStart.
 * @param {string} path
 * @param {number} lineStart
 * @param {number} n
 * @returns {Promise<ImageOutcome>}
 */
export async function readImage(path, lineStart, n) {
  const line = await readLineAt([{ path, end: undefined }], lineStart);
  const entry = line === undefined ? undefined : parse(line);
  /** @type {Record<string, unknown> | undefined} */
  let found;
  if (isRecord(entry) && isRecord(entry.message)) {
    mapImages(entry.message.content, (image, index) => {
      if (index === n) found = image;
      return image;
    });
  }
  const source = isRecord(found) && isRecord(found.source) && found.source.type === 'base64' ? found.source : undefined;
  const mediaType = text(source?.media_type);
  const data = text(source?.data);
  if (mediaType === undefined || data === undefined) return { ok: false, error: 'not-found' };
  if (!rasterTypes.has(mediaType)) return { ok: false, error: 'not-raster' };
  return { ok: true, mediaType, bytes: Buffer.from(data, 'base64') };
}

/**
 * @param {string} line
 * @returns {unknown}
 */
function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    return undefined; // not an entry — there is no image in it
  }
}

/**
 * Replaces the images of a message. It visits them in one fixed order, those in the message's own blocks and those inside
 * tool results. An image's number in its entry is its number in this order.
 * @param {unknown} content The message's content.
 * @param {(image: Record<string, unknown>, n: number) => unknown} replace
 * @returns {unknown}
 */
export function mapImages(content, replace) {
  if (!Array.isArray(content)) return content;
  let n = 0;
  /** @param {unknown} block @returns {unknown} */
  const visit = (block) => {
    if (!isRecord(block)) return block;
    if (block.type === 'image') return replace(block, n++);
    if (block.type === 'tool_result' && Array.isArray(block.content)) return { ...block, content: block.content.map(visit) };
    return block;
  };
  return content.map(visit);
}

/**
 * Puts an image's place where its bytes were. An image that the transcript does not hold as base64 stays as it is.
 * @param {Record<string, unknown>} image
 * @param {ImagePlace} place
 * @returns {Record<string, unknown>}
 */
export function imageByPlace(image, { at, n }) {
  const { source } = image;
  if (!isRecord(source) || source.type !== 'base64') return image;
  return { ...image, source: { type: 'transcript', at, n, media_type: source.media_type } };
}

/**
 * Puts links where the places of an entry's images were. A page is sent entries so.
 * @param {Record<string, unknown>} entry An entry as slimEntry leaves it.
 * @param {(place: ImagePlace) => string} linkTo
 * @returns {Record<string, unknown>}
 */
export function withImageLinks(entry, linkTo) {
  const { message } = entry;
  if (!isRecord(message) || !Array.isArray(message.content)) return entry;
  const content = mapImages(message.content, (image) => {
    const { source } = image;
    if (!isRecord(source) || source.type !== 'transcript' || typeof source.at !== 'number' || typeof source.n !== 'number') return image;
    return { ...image, source: { type: 'webview', url: linkTo({ at: source.at, n: source.n }), media_type: source.media_type } };
  });
  return { ...entry, message: { ...message, content } };
}

/**
 * Makes the links to the images of a session's transcript, or of a subagent's.
 * @param {string} session
 * @param {string | null} subagent
 * @returns {(place: ImagePlace) => string}
 */
export function imageLinks(session, subagent) {
  const whose = `session=${session}${subagent === null ? '' : `&agent=${subagent}`}`;
  return ({ at, n }) => `/api/image?${whose}&at=${at}&n=${n}`;
}
