// @ts-check
// The images attached in each session's prompt box, kept for as long as the page is open: the box is made again when
// its session is opened again — another one looked at meanwhile — and its images are in it again, as its text is.

/**
 * @typedef {import('./attachment-picker.js').AttachedImage} AttachedImage
 * @typedef {ReturnType<typeof createAttachmentStore>} AttachmentStore
 */

export function createAttachmentStore() {
  /** @type {Map<string, readonly AttachedImage[]>} */
  const images = new Map();
  return {
    /**
     * @param {string} sessionId
     * @returns {readonly AttachedImage[]}
     */
    get: (sessionId) => images.get(sessionId) ?? [],
    /**
     * The session's box holds these images now: none — sent, removed — and none are kept for it.
     * @param {string} sessionId
     * @param {readonly AttachedImage[]} now
     */
    set(sessionId, now) {
      if (now.length === 0) images.delete(sessionId);
      else images.set(sessionId, now);
    },
  };
}
