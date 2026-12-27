// @ts-check
// Files read as one: a Codex session goes on in a new file once its user edits a prompt and sends it again, from the
// point the new file names in the one before — what the one before has past that point is no longer the session. Its
// parts read in turn, each up to where the session leaves it, make one transcript with offsets counted across all.
import { open, stat } from 'node:fs/promises';

/**
 * @typedef {{ path: string, end: number | undefined }} Part — end: where the session leaves the file, none: at its end
 * @typedef {readonly [Part, ...Part[]]} Parts The files of a transcript, in the session's order. The session is known by the
 *   first one and grows in the last one.
 * @typedef {{ size: number, read: (buffer: Buffer, position: number) => Promise<number>, close: () => Promise<void> }} Joined
 *   — read: fills the buffer from the position on, as far as the parts go, and tells how many bytes it put there
 *
 * A transcript on disk.
 * @typedef {object} TranscriptFile
 * @property {import('./sessions.js').Agent} agent The agent that writes it.
 * @property {Parts} parts
 */

/**
 * @param {readonly Part[]} parts — in the session's order
 * @returns {Promise<Joined>}
 */
export async function openJoined(parts) {
  /** @type {import('node:fs/promises').FileHandle[]} */
  const handles = [];
  try {
    for (const part of parts) handles.push(await open(part.path, 'r'));
    const spans = await Promise.all(handles.map(async (handle, i) => ({ handle, length: lengthOf((await handle.stat()).size, parts[i]?.end) })));
    const size = spans.reduce((sum, span) => sum + span.length, 0);
    return {
      size,
      async read(buffer, position) {
        let filled = 0;
        let start = 0;
        for (const { handle, length } of spans) {
          const from = position + filled - start;
          if (filled < buffer.length && from >= 0 && from < length) {
            const { bytesRead } = await handle.read(buffer, filled, Math.min(buffer.length - filled, length - from), from);
            filled += bytesRead;
          }
          start += length;
        }
        return filled;
      },
      close: () => closeAll(handles),
    };
  } catch (error) {
    await closeAll(handles);
    throw error;
  }
}

/** Gives the path of the file that a transcript grows in. @param {Parts} parts @returns {string} */
export function lastPath(parts) {
  return (parts.at(-1) ?? parts[0]).path;
}

/**
 * Remembers the answer to a question about a transcript, and works it out again only when the transcript has changed. The
 * pages ask such questions every few seconds of every open session, and most sessions are at rest. All who ask at once share
 * one answer. An answer is kept for each transcript ever asked about, so it should be small.
 * @template T
 * @param {(file: TranscriptFile) => Promise<T>} tell
 * @returns {(file: TranscriptFile) => Promise<T | undefined>} It gives nothing for a transcript that is gone.
 */
export function whileUnchanged(tell) {
  /** The answers, by the file that a transcript grows in, each with that file's time and size. */
  /** @type {Map<string, { stamp: string, told: Promise<T> }>} */
  const known = new Map();
  return async (file) => {
    const path = lastPath(file.parts);
    const info = await stat(path).catch(() => undefined);
    if (info === undefined) return undefined;
    const stamp = `${info.mtimeMs}:${info.size}`;
    const before = known.get(path);
    if (before?.stamp === stamp) return before.told;
    const now = { stamp, told: tell(file) };
    known.set(path, now);
    return now.told.catch((error) => {
      // whoever asks next may have an answer
      if (known.get(path) === now) known.delete(path);
      throw error;
    });
  };
}

/**
 * @param {number} size — the file's
 * @param {number | undefined} end
 */
function lengthOf(size, end) {
  return end === undefined ? size : Math.min(end, size);
}

/** @param {readonly import('node:fs/promises').FileHandle[]} handles */
async function closeAll(handles) {
  await Promise.all(handles.map((handle) => handle.close()));
}
