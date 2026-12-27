// @ts-check
// A prompt sent to the viewer for the terminal of its session: its pictures first, a chunk at a time, going on from where an
// earlier try stopped, then the prompt with their names. The viewer types a prompt once under its id however often it is
// sent, and answers each time how that went (server/told-once.js).
import { outcomeMessage, parseOutcome } from '../model/composer.js';
import { uploadImages } from '../model/image-upload.js';
import { isRecord, text as textOf } from '../model/narrow.js';
import { askViewer, msPerCharacter } from './ask-viewer.js';
import { sendUploadChunk } from './upload-chunk.js';

/**
 * @typedef {object} Words — of a prompt, and the way they go
 * @property {string} id
 * @property {string} text
 * @property {true} [now] - past the agent's queue, into its turn under way
 * @property {true} [throughFile] - put in a file by the viewer, the agent told to read it there
 * @property {false} [phrase] - not counted among the phrases sent most
 */
/**
 * @typedef {import('../model/box-state.js').AttachedImage} AttachedImage
 * @typedef {Words & { images: readonly AttachedImage[] }} Prompt
 */

/**
 * How a prompt went: the terminal took it; it was refused, and why — isAsking:
 * the agent asks something first; or the viewer did not answer, and nobody knows.
 * @typedef {{ kind: 'taken' } | { kind: 'refused', why: string, isAsking?: boolean } | { kind: 'unanswered' }} Sent
 */

/** @typedef {(images: readonly AttachedImage[], progress: import('../model/image-upload.js').UploadProgress) => void} OnUpload */

/**
 * How long an answer is waited for before the prompt is sent once more, and how often it is sent: a phone loses requests
 * under way as its browser is put away, and nothing comes of one, not even that it failed. A terminal slower than that
 * loses nothing: the second request waits for the first to be typed.
 */
const answerMs = 30_000;
const triesAtMost = 2;
/**
 * One with pictures, which the browser cannot keep to ask about later, is asked about while the viewer is in reach, so often at
 * most: its terminal may be busy for minutes with a side question of another device, and is given the prompt after it.
 */
const asksWithPictures = 5;
/**
 * The viewer is in reach if it answers one of so many looks, so far apart: a phone has lost the link as its browser is looked
 * at again, and has it back in a moment.
 */
const looksAtMost = 4;
const lookAgainMs = 3000;
const lookMs = 5000;

/** The pictures the viewer has cleaned up since they were uploaded go up once more, and then the reader is asked. */
const uploadsAtMost = 2;

/**
 * A prompt of words alone.
 * @param {string} session
 * @param {Words} words
 * @returns {Promise<Sent>}
 */
export async function sendWords(session, words) {
  return sentBy(await post(session, words));
}

/**
 * A prompt with pictures.
 * @param {string} session
 * @param {Prompt} prompt
 * @param {{ signal: AbortSignal, onUpload: OnUpload }} upload — signal: it is given up; onUpload: told as it goes
 * @returns {Promise<{ sent: Sent, images: readonly AttachedImage[] }>} — images: with what the viewer has of each now
 */
export async function sendWithPictures(session, { images, ...words }, { signal, onUpload }) {
  let going = images;
  for (let uploads = 1; uploads <= uploadsAtMost; uploads += 1) {
    const { outcome, images: now } = await upload(going, { signal, onUpload });
    if (!outcome.ok) return { sent: { kind: 'refused', why: uploadFailureMessage(outcome) }, images: now };
    const answer = await postPictured(session, { ...words, uploads: outcome.names });
    const missing = missingUploadsIn(answer);
    if (missing.size === 0) return { sent: sentBy(answer), images: now };
    going = now.map((image) => (image.uploaded !== undefined && missing.has(image.uploaded) ? { ...image, uploaded: undefined } : image));
  }
  return { sent: { kind: 'refused', why: 'Some uploaded images were missing on the server — press Send to upload them again.' }, images: going };
}

/**
 * @param {readonly AttachedImage[]} images
 * @param {{ signal: AbortSignal, onUpload: OnUpload }} how
 */
async function upload(images, { signal, onUpload }) {
  let now = images;
  /** @param {number} at @param {Partial<AttachedImage>} change */
  const note = (at, change) => {
    now = now.map((image, index) => (index === at ? { ...image, ...change } : image));
  };
  const outcome = await uploadImages(images, {
    upload: sendUploadChunk,
    signal,
    onProgress: (progress) => onUpload(now, progress),
    onUploaded: (at, name) => note(at, { uploaded: name, partial: undefined }),
    onPartial: (at, partial) => note(at, { partial }),
  });
  return { outcome, images: now };
}

/**
 * What the viewer answered.
 * @typedef {object} Answer
 * @property {number} status
 * @property {string} words — as they came
 * @property {unknown} json — read as JSON, undefined where they are none
 * @property {boolean} isViewers — its own, not of a login or a proxy in front of it
 */

/** @typedef {Words & { uploads?: readonly string[] }} Payload */

/**
 * @param {string} session
 * @param {Payload} payload
 * @returns {Promise<Answer | undefined>} — none: the viewer is out of reach
 */
async function postPictured(session, payload) {
  for (let asks = 1; ; asks += 1) {
    const answer = await post(session, payload);
    if (sentBy(answer).kind !== 'unanswered' || asks === asksWithPictures || !(await isInReach(session))) return answer;
  }
}

/** @param {string} session */
async function isInReach(session) {
  for (let looks = 1; ; looks += 1) {
    if (isRecord(await askViewer('/api/live', { session }, { withinMs: lookMs }))) return true;
    if (looks === looksAtMost) return false;
    await new Promise((done) => setTimeout(done, lookAgainMs));
  }
}

/**
 * Asked by a fetch of its own: a refusal in plain words is told from no answer by its status. Taken for none, the prompt
 * would wait and be sent again and again.
 * @param {string} session
 * @param {Payload} payload
 * @returns {Promise<Answer | undefined>} — none: the viewer is out of reach
 */
async function post(session, payload) {
  const body = JSON.stringify({ session, ...payload });
  for (let tries = 1; tries <= triesAtMost; tries += 1) {
    const answer = await postOnce(body);
    if (answer !== 'lost') return answer;
  }
  return undefined;
}

/** @param {string} body @returns {Promise<Answer | undefined | 'lost'>} */
async function postOnce(body) {
  const givingUp = new AbortController();
  // a slow line is minutes at a long one
  const timer = setTimeout(() => givingUp.abort(), answerMs + body.length * msPerCharacter);
  try {
    const headers = { 'Content-Type': 'application/json', 'X-Viewer': '1' };
    const response = await fetch('/api/send', { method: 'POST', headers, body, signal: givingUp.signal });
    const words = await response.text();
    const json = jsonIn(words);
    const isViewers = response.headers.has('X-Viewer-Build') || (isRecord(json) && json.ok === false);
    return { status: response.status, words, json, isViewers };
  } catch {
    return givingUp.signal.aborted ? 'lost' : undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** @param {string} words @returns {unknown} */
function jsonIn(words) {
  try {
    return JSON.parse(words);
  } catch {
    return undefined;
  }
}

/** @param {Answer | undefined} answer @returns {ReadonlySet<string>} */
function missingUploadsIn(answer) {
  const { json } = answer ?? {};
  const missing = isRecord(json) && json.error === 'missing-uploads' && Array.isArray(json.missing) ? json.missing : [];
  return new Set(missing.filter((name) => typeof name === 'string'));
}

/** @param {Answer | undefined} answer @returns {Sent} */
function sentBy(answer) {
  if (answer === undefined) return { kind: 'unanswered' };
  const { status, words, json, isViewers } = answer;
  const outcome = parseOutcome(json);
  if (outcome?.ok) return { kind: 'taken' };
  if (outcome !== undefined) return { kind: 'refused', why: outcomeMessage(outcome), isAsking: outcome.error === 'asking' };
  // the viewer failed, or what stands in front of it did not reach it, or asks who the reader is, as a login does
  const isNoAnswer = status >= 500 || status === 401 || (status < 400 && !isViewers);
  if (isNoAnswer) return { kind: 'unanswered' };
  // it lets the page ask everything else: it minds this prompt
  if (!isViewers) return { kind: 'refused', why: `Something in front of the viewer did not let it through (HTTP ${status}).` };
  const why = isRecord(json) ? (textOf(json.message) ?? textOf(json.error)) : words.trim();
  if (why !== undefined && why !== '') return { kind: 'refused', why };
  return status < 400 ? { kind: 'unanswered' } : { kind: 'refused', why: `The viewer refused it (HTTP ${status}).` };
}

/**
 * @param {{ reason: 'aborted' | 'network' | 'refused', message: string, done: number, total: number, percent: number }} failure
 * @returns {string}
 */
function uploadFailureMessage({ reason, message, done, total, percent }) {
  switch (reason) {
    case 'aborted':
      if (done > 0) return `Upload cancelled (${done} of ${total} already uploaded).`;
      if (percent > 0) return `Upload cancelled (${percent}% uploaded).`;
      return 'Upload cancelled.';
    case 'refused':
      return message;
    case 'network':
      if (done > 0) return `Upload interrupted (${done} of ${total} uploaded). Press Send to continue.`;
      if (percent > 0) return `Upload interrupted at ${percent}%. Press Send to continue.`;
      return 'Could not upload the images — the viewer server did not answer.';
    default:
      throw new Error(`No such failure of an upload: ${JSON.stringify(reason)}`);
  }
}
