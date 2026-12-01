// @ts-check
// The prompts on their way to their sessions' terminals, for as long as the page is open: the box is made again when its
// session is opened again — another one looked at meanwhile — and a prompt it sent may still be going then. The box made
// again shows it going and learns how it went.

/**
 * How a prompt on its way went: the terminal took it — what the feed shows as sent, none for an empty box; it waits in
 * the browser to go once the viewer answers; or it was not taken — its words and images back for the box, and why.
 * @typedef {{ kind: 'taken', shown: string | undefined } | { kind: 'waiting', why: string } | { kind: 'kept', text: string, images: readonly import('./attachment-picker.js').AttachedImage[], why: string }} SendEnd
 * @typedef {ReturnType<typeof createSendingStore>} SendingStore
 */

export function createSendingStore() {
  /** @type {Map<string, Promise<SendEnd>>} */
  const going = new Map();
  return {
    /**
     * How the session's prompt on its way goes; none on its way: undefined.
     * @param {string} sessionId
     * @returns {Promise<SendEnd> | undefined}
     */
    going: (sessionId) => going.get(sessionId),
    /**
     * The session's prompt is on its way until its end comes.
     * @param {string} sessionId
     * @param {Promise<SendEnd>} end
     */
    start(sessionId, end) {
      going.set(sessionId, end);
      void end.then(() => {
        if (going.get(sessionId) === end) going.delete(sessionId);
      });
    },
  };
}
