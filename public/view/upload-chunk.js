// @ts-check
// A picture, or a chunk of one, uploaded to the viewer ahead of the prompt it goes with (model/image-upload.js: what is
// uploaded in which order, and again after a failure).
import { defaultStallTimeoutMs, parseUploadReply } from '../model/image-upload.js';

/**
 * @param {import('../model/image-upload.js').UploadChunkSpec | undefined} chunk
 * @returns {string}
 */
function uploadUrl(chunk) {
  if (chunk === undefined) return '/api/upload';
  return `/api/upload?id=${encodeURIComponent(chunk.id)}&offset=${chunk.offset}&total=${chunk.total}`;
}

/**
 * Uploads one image or byte chunk as raw bytes to POST /api/upload. Uses XMLHttpRequest in browsers for byte-level
 * progress events and stall detection; falls back to fetch where XMLHttpRequest is absent (Node/JSDOM unit tests).
 * @param {import('../model/image-upload.js').UploadRequest} request
 * @param {(loaded: number) => void} onBytes
 * @param {AbortSignal} signal
 * @param {number} [stallTimeoutMs]
 * @returns {Promise<import('../model/image-upload.js').UploadChunkOutcome>}
 */
export async function sendUploadChunk(request, onBytes, signal, stallTimeoutMs = defaultStallTimeoutMs) {
  if (signal.aborted) return { ok: false, reason: 'aborted', message: 'Upload cancelled.' };
  const url = uploadUrl(request.chunk);
  if (typeof XMLHttpRequest === 'function') return uploadViaXhr(url, request.mediaType, request.blob, onBytes, signal, stallTimeoutMs);
  return uploadViaFetch(url, request.mediaType, request.blob, onBytes, signal, stallTimeoutMs);
}

/**
 * @param {string} url
 * @param {string} mediaType
 * @param {Blob} blob
 * @param {(loaded: number) => void} onBytes
 * @param {AbortSignal} signal
 * @param {number} stallTimeoutMs
 * @returns {Promise<import('../model/image-upload.js').UploadChunkOutcome>}
 */
function uploadViaXhr(url, mediaType, blob, onBytes, signal, stallTimeoutMs) {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    let settled = false;
    let stalled = false;
    let lastLoaded = 0;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let stallTimer;
    /** @param {import('../model/image-upload.js').UploadChunkOutcome} outcome */
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      if (stallTimer !== undefined) clearTimeout(stallTimer);
      signal.removeEventListener('abort', onAbort);
      resolve(outcome);
    };
    const armStallTimer = () => {
      if (stallTimer !== undefined) clearTimeout(stallTimer);
      if (stallTimeoutMs <= 0) return;
      stallTimer = setTimeout(() => {
        if (settled) return;
        stalled = true;
        request.abort();
        finish({ ok: false, reason: 'network', message: 'Upload stalled — no progress from the viewer server.' });
      }, stallTimeoutMs);
    };
    const onAbort = () => {
      request.abort();
      finish({ ok: false, reason: 'aborted', message: 'Upload cancelled.' });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    request.open('POST', url);
    request.setRequestHeader('X-Viewer', '1');
    request.setRequestHeader('Content-Type', mediaType);
    request.responseType = 'json';
    request.upload.addEventListener('progress', (event) => {
      if (event.loaded > lastLoaded) {
        lastLoaded = event.loaded;
        armStallTimer();
      }
      onBytes(event.loaded);
    });
    request.upload.addEventListener('load', () => armStallTimer());
    request.addEventListener('abort', () => {
      if (stalled) return;
      finish({ ok: false, reason: 'aborted', message: 'Upload cancelled.' });
    });
    request.addEventListener('error', () => finish({ ok: false, reason: 'network', message: 'The viewer server did not answer.' }));
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300) onBytes(blob.size);
      finish(parseUploadReply(request.status, request.response));
    });
    armStallTimer();
    request.send(blob);
  });
}

/**
 * @param {string} url
 * @param {string} mediaType
 * @param {Blob} blob
 * @param {(loaded: number) => void} onBytes
 * @param {AbortSignal} signal
 * @param {number} stallTimeoutMs
 * @returns {Promise<import('../model/image-upload.js').UploadChunkOutcome>}
 */
async function uploadViaFetch(url, mediaType, blob, onBytes, signal, stallTimeoutMs) {
  const local = new AbortController();
  let stalled = false;
  const onOuterAbort = () => local.abort();
  signal.addEventListener('abort', onOuterAbort, { once: true });
  const stallTimer =
    stallTimeoutMs > 0
      ? setTimeout(() => {
          stalled = true;
          local.abort();
        }, stallTimeoutMs)
      : undefined;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': mediaType, 'X-Viewer': '1' },
      body: blob,
      signal: local.signal,
    });
    const body = await response.json().catch(() => undefined);
    if (response.ok) onBytes(blob.size);
    return parseUploadReply(response.status, body);
  } catch {
    if (stalled) return { ok: false, reason: 'network', message: 'Upload stalled — no progress from the viewer server.' };
    if (signal.aborted) return { ok: false, reason: 'aborted', message: 'Upload cancelled.' };
    return { ok: false, reason: 'network', message: 'The viewer server did not answer.' };
  } finally {
    if (stallTimer !== undefined) clearTimeout(stallTimer);
    signal.removeEventListener('abort', onOuterAbort);
  }
}
