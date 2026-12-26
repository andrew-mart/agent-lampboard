// @ts-check
// Polls of replies the viewer tags (ETag): each asked with the tag of its last reply, so an unchanged one comes back as
// 304 with no body. A browser asks so on its own from its cache — but Safari does not for a page's fetch, and loaded the
// whole reply every few seconds. A tag sent by the page also takes the browser's cache out of the way: the 304 reaches
// the page as it is.
import { answerMs, answerOf } from './ask-viewer.js';

/**
 * @template Value
 * @param {string} address
 * @param {(json: unknown) => Value} parse
 * @returns {(signal?: AbortSignal) => Promise<Value | undefined>} — a poll of the address, given up once the signal says so, or
 *   without one in a while: its reply as parsed, the very same as before when it has not changed; undefined — no answer, a
 *   failed one or not JSON
 */
export function revalidatedPoll(address, parse) {
  /** The last reply, and the tag it came with: a proxy may have dropped it. @type {{ tag: string | null, text: string, value: Value } | undefined} */
  let last;
  return (signal) => {
    const givenUp = signal === undefined ? { withinMs: answerMs } : { signal };
    const asked = last?.tag ? { headers: { 'If-None-Match': last.tag } } : {};
    return answerOf(address, { ...givenUp, ...asked }, async (response) => {
      if (response.status === 304) return last?.value;
      if (!response.ok) return undefined;
      const text = await response.text();
      const tag = response.headers.get('x-viewer-tag');
      last = { tag, text, value: last?.text === text ? last.value : parse(JSON.parse(text)) };
      return last.value;
    });
  };
}
