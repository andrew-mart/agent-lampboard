// @ts-check
// A prompt told to the viewer for the terminal of its session, and one taken back from it. The viewer types a prompt once under
// its id however often it is told of it, and answers each time how that went (server/told-once.js). Its pictures go up ahead of it,
// a chunk at a time, going on from where an earlier try stopped.
import { outcomeMessage, parseOutcome } from '../model/composer.js';
import { uploadImages } from '../model/image-upload.js';
import { isRecord, text as textOf } from '../model/narrow.js';
import { msPerCharacter } from './ask-viewer.js';
import { sendUploadChunk } from './upload-chunk.js';

/** @typedef {import('../model/box-state.js').AttachedImage} AttachedImage */

/**
 * What the viewer is told of a prompt.
 * @typedef {Pick<import('../model/box-state.js').Waiting, 'id' | 'text' | 'uploads'> & {
 *   how?: import('../model/box-state.js').How,
 *   phrase?: false,
 *   waits?: boolean,
 * }} ToldPrompt — phrase: not counted among the phrases sent most; waits: refused because the agent asks something, it is told again
 *   under its id, which is not spent then
 */

/**
 * How a prompt went. The terminal took it; or it was refused, and why; or it is back: it was refused before, or taken back into a box.
 * Refused or back, nothing is typed under its id any more. Or the viewer did not answer, and nobody knows.
 * @typedef {{ kind: 'taken' } | Refused | { kind: 'back' } | { kind: 'unanswered' }} Sent
 * @typedef {{ kind: 'refused', why: string, isAsking?: boolean, missing?: readonly string[] }} Refused — isAsking: the agent asks
 *   something first; missing: the viewer has these of its pictures no longer
 * @typedef {{ kind: 'stopped', why: string }} Stopped — by what stands in front of the viewer, which knows nothing of the prompt
 */

/** @typedef {(images: readonly AttachedImage[], progress: import('../model/image-upload.js').UploadProgress) => void} OnUpload */

/**
 * How long an answer is waited for before the viewer is told once more, and how often it is: a phone loses requests under way as its
 * browser is put away, and nothing comes of one, not even that it failed. A terminal slower than that loses nothing: the second
 * request waits for what the first one does.
 */
const answerMs = 30_000;
const triesAtMost = 2;

/**
 * Another request for the same one may be on its way, an earlier one or another tab's: a refusal stands for that one too.
 * @param {string} session
 * @param {ToldPrompt} prompt
 * @returns {Promise<Sent>}
 */
export async function sendPrompt(session, { id, text, uploads, how, phrase, waits }) {
  const sent = await tell('/api/send', { session, id, text, uploads, ...how, phrase, waits, refusalStands: true });
  if (sent.kind !== 'stopped') return sent;
  const back = await takePromptBack(session, id);
  return back.kind === 'back' ? { kind: 'refused', why: sent.why } : back;
}

/**
 * A prompt that the viewer was told of taken back: it answers that nothing is typed under the id from then on, or that it was.
 * @param {string} session @param {string} id
 * @returns {Promise<Sent>}
 */
export async function takePromptBack(session, id) {
  const back = await tell('/api/send/back', { session, id });
  return back.kind === 'stopped' ? { kind: 'unanswered' } : back;
}

/**
 * The pictures of a prompt put up ahead of it.
 * @param {readonly AttachedImage[]} images
 * @param {{ signal: AbortSignal, onUpload: OnUpload }} how — signal: it is given up; onUpload: told as it goes
 * @returns {Promise<{ images: readonly AttachedImage[] } & ({ ok: true, names: readonly string[] } | { ok: false, why: string })>} —
 *   images: with what the viewer has of each now; names: as it has them
 */
export async function putUp(images, { signal, onUpload }) {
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
  return outcome.ok ? { ok: true, names: outcome.names, images: now } : { ok: false, why: uploadFailureMessage(outcome), images: now };
}

/**
 * What the viewer answered.
 * @typedef {object} Answer
 * @property {number} status
 * @property {string} words — as they came
 * @property {unknown} json — read as JSON, undefined where they are none
 * @property {boolean} isViewers — its own, not of a login or a proxy in front of it
 */

/**
 * Told by a fetch of its own: a refusal in plain words is told from no answer by its status. Taken for none, the prompt
 * would wait and be sent again and again.
 * @param {string} address
 * @param {object} what
 * @returns {Promise<Sent | Stopped>}
 */
async function tell(address, what) {
  const body = JSON.stringify(what);
  for (let tries = 1; tries <= triesAtMost; tries += 1) {
    const answer = await tellOnce(address, body);
    if (answer !== 'lost') return sentBy(answer);
  }
  return { kind: 'unanswered' };
}

/** @param {string} address @param {string} body @returns {Promise<Answer | undefined | 'lost'>} — none: the viewer is out of reach */
async function tellOnce(address, body) {
  const givingUp = new AbortController();
  // a slow line is minutes at a long one
  const timer = setTimeout(() => givingUp.abort(), answerMs + body.length * msPerCharacter);
  try {
    const headers = { 'Content-Type': 'application/json', 'X-Viewer': '1' };
    const response = await fetch(address, { method: 'POST', headers, body, signal: givingUp.signal });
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

/** @param {Answer | undefined} answer @returns {Sent | Stopped} */
function sentBy(answer) {
  if (answer === undefined) return { kind: 'unanswered' };
  const { status, words, json, isViewers } = answer;
  const outcome = parseOutcome(json);
  if (outcome?.ok) return { kind: 'isBack' in outcome ? 'back' : 'taken' };
  if (outcome !== undefined) return { kind: 'refused', why: outcomeMessage(outcome), isAsking: outcome.error === 'asking' };
  // the viewer failed, or what stands in front of it did not reach it, or asks who the reader is, as a login does
  const isNoAnswer = status >= 500 || status === 401 || (status < 400 && !isViewers);
  if (isNoAnswer) return { kind: 'unanswered' };
  // it lets the page ask everything else: it minds this prompt
  if (!isViewers) return { kind: 'stopped', why: `Something in front of the viewer did not let it through (HTTP ${status}).` };
  if (isRecord(json) && json.error === 'missing-uploads' && Array.isArray(json.missing)) {
    return { kind: 'refused', why: 'The viewer has some of its images no longer: take it back, and attach them again.', missing: json.missing.filter((name) => typeof name === 'string') };
  }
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
