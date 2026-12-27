// @ts-check
// The page's requests to its viewer: something asked for, something told. What comes back is the viewer's answer or
// nothing; what HTTP has to say of it ends here. A request that needs a status or a header of its answer reads it itself
// (answerOf); one that needs the bytes of a picture, or how much of an upload has gone, is made by fetch where it is needed.
import { commandsAddress, readReply } from '../model/herdr-commands.js';
import { isRecord, text } from '../model/narrow.js';

/** Told on the window once the viewer is heard from after it was out of reach: what waited for that goes on. */
export const viewerBackEvent = 'viewer:back';
/**
 * Why a part of the page that is loaded once it is needed did not come. A viewer updated since does not have it: its own is of
 * another build.
 */
export const whyPartIsMissing = 'the viewer is out of reach, or was updated since this page was opened';
/**
 * How long an answer is waited for where another question, or a change, waits for it to end: a phone loses requests under way
 * as its browser is put away, and nothing comes of one, not even that it failed. What takes the viewer longer says meanwhile
 * that it is under way (server/http.js: sendOnceDone).
 */
export const answerMs = 20_000;
/** …and as much longer for each character of what is told: a slow line is minutes at a long note. */
export const msPerCharacter = 1;

/**
 * How long an answer is waited for: to its end, unless told otherwise.
 * @typedef {object} Patience
 * @property {AbortSignal} [signal] - once it is aborted, the question is given up
 * @property {number} [withinMs] - so it is when nothing of an answer comes for so long
 * @property {() => void} [onPiece] - told as each piece of the answer comes, for whoever gives it up by the signal
 */

/**
 * Asks the viewer for something.
 * @param {string} address — "/api/branch", or a file of the page's own
 * @param {Readonly<Record<string, string | number | undefined>>} [query] - what is undefined is left out
 * @param {Patience} [patience]
 * @returns {Promise<unknown>} — the JSON the viewer answered, a refusal it explains too: { ok: false, error }; undefined —
 *   no answer: the viewer is out of reach, a proxy or a login in front of it sent a page of its own, or the viewer refused
 *   in plain words, the request not being one it knows
 */
export async function askViewer(address, query = {}, patience = {}) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) params.set(name, String(value));
  }
  const asked = params.toString();
  return answerOf(asked === '' ? address : `${address}${address.includes('?') ? '&' : '?'}${asked}`, patience, readJson);
}

/**
 * Tells the viewer something: a change, an order, or a question too long for an address.
 * @param {string} address
 * @param {Readonly<Record<string, unknown>>} what
 * @param {{ keepalive?: boolean, withinMs?: number, changeId?: string }} [how] - keepalive: it goes though the page is
 *   closed meanwhile; withinMs: given up when nothing of an answer comes for so long, answerMs unless told, and a second more
 *   for each thousand characters told; changeId: a change's own, for it to be made once however often it is told
 *   (server/told-once.js)
 * @returns {Promise<unknown>} — what the viewer answered, as askViewer gives it; a refusal in plain words is an answer here,
 *   those words its reason, { ok: false, error }, and so is that the viewer failed at it: its log says why
 */
export async function tellViewer(address, what, { withinMs = answerMs, changeId, ...how } = {}) {
  // the viewer takes these from its own page alone, and knows it by the headers (server/app.js: takeTold)
  const headers = { 'Content-Type': 'application/json', 'X-Viewer': '1', ...(changeId === undefined ? {} : { 'X-Viewer-Change': changeId }) };
  const body = JSON.stringify(what);
  return answerOf(address, { ...how, withinMs: withinMs + body.length * msPerCharacter, method: 'POST', headers, body }, readTold);
}

/**
 * Has the viewer carry out a command in herdr.
 * @type {import('../model/herdr-commands.js').CarryOut}
 */
export async function tellHerdr(name, parts) {
  return readReply(name, await tellViewer(`${commandsAddress}${name}`, parts));
}

/**
 * Why the viewer did not do as it was told. When it did, it says so: a login or a proxy in front of it may answer in its
 * place, in JSON and with 200, and that is no answer.
 * @param {unknown} answer — as tellViewer gave it, or askViewer
 * @param {(answer: unknown) => boolean} [isDone] - knows what the viewer answers when it did: { ok: true } unless given, or
 *   what it keeps, as it is now
 * @returns {string | undefined} — in the viewer's own word; "no-answer" when there was none, "viewer-failed" when it could
 *   not, and undefined when it did
 */
export function refusalIn(answer, isDone = saysDone) {
  if (isRefusal(answer)) return text(answer.error) ?? 'unexplained';
  return isDone(answer) ? undefined : 'no-answer';
}

/** @param {unknown} answer */
const saysDone = (answer) => isRecord(answer) && answer.ok === true;

/** @param {unknown} answer @returns {answer is Record<string, unknown>} */
const isRefusal = (answer) => isRecord(answer) && answer.ok === false;

/**
 * Whether what was told may be done yet, told again: nobody has refused it.
 * @param {string | undefined} refusal — as refusalIn gives it
 */
export const isToCome = (refusal) => refusal === 'no-answer' || refusal === 'viewer-failed';

/**
 * What comes of a request, read by the one who makes it.
 * @template Answer
 * @param {string} address
 * @param {Omit<RequestInit, 'signal'> & Patience} init
 * @param {(response: Response) => Promise<Answer>} read
 * @returns {Promise<Answer | undefined>} — undefined: no answer, or none that could be read
 */
export async function answerOf(address, { signal, withinMs, onPiece, ...init }, read) {
  const givingUp = new AbortController();
  const giveUp = () => givingUp.abort();
  signal?.addEventListener('abort', giveUp);
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const waitOn = () => {
    clearTimeout(timer);
    if (withinMs !== undefined) timer = setTimeout(giveUp, withinMs);
  };
  const hearPiece = () => {
    waitOn();
    onPiece?.();
  };
  waitOn();
  try {
    signal?.throwIfAborted();
    const answer = await fetch(address, { ...init, signal: givingUp.signal });
    hearPiece();
    return await read(withinMs === undefined && onPiece === undefined ? answer : heardAs(answer, hearPiece));
  } catch {
    return undefined; // out of reach, given up, or a page in place of JSON
  } finally {
    clearTimeout(timer);
  }
}

/** @param {Response} response @returns {Promise<unknown>} */
async function readJson(response) {
  /** @type {unknown} */
  const json = await response.json();
  // JSON with an error's status may be a proxy's: the viewer's own says that it refuses
  return response.ok || isRefusal(json) ? json : undefined;
}

/** What is told may be refused in plain words, which are the reason then. @param {Response} response @returns {Promise<unknown>} */
async function readTold(response) {
  if (!isPlainRefusal(response)) return readJson(response);
  return { ok: false, error: response.status >= 500 ? 'viewer-failed' : await response.text() };
}

/**
 * An answer, each piece of it told as it comes: a long one is a while on a slow line.
 * @param {Response} response @param {() => void} onPiece
 */
function heardAs(response, onPiece) {
  // Chrome has a body to read for what comes without one, an unchanged reply (304), and no response can be made with both
  if (response.body === null || response.status === 304) return response;
  /** @type {Transformer<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>} */
  const telling = {
    transform(piece, onward) {
      onPiece();
      onward.enqueue(piece);
    },
  };
  return new Response(response.body.pipeThrough(new TransformStream(telling)), response);
}

/**
 * Whether the viewer itself refuses, or fails, and not in JSON, as it does with an explanation. A proxy's page is not marked
 * as the viewer marks all its answers (server/app.js).
 * @param {Response} response
 */
function isPlainRefusal({ status, headers }) {
  return status >= 400 && headers.has('X-Viewer-Build') && headers.get('Content-Type')?.startsWith('application/json') !== true;
}
