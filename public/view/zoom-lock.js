// @ts-check
// A page at its own scale on a phone: iPhone Safari ignores user-scalable=no in the viewport for a pinch, so a pinch is
// cancelled here — its gesture events and any move of two fingers. One finger still scrolls and swipes.

/**
 * Cancels pinch zoom in a document: Safari's gesture events and touch moves of more than one finger. The listeners are
 * not passive: Safari takes no cancel from a passive one.
 * @param {Document} doc
 */
export function lockPageZoom(doc) {
  /** @param {Event} event */
  const cancel = (event) => event.preventDefault();
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) doc.addEventListener(type, cancel, { passive: false });
  doc.addEventListener(
    'touchmove',
    (event) => {
      if (event.touches.length > 1) event.preventDefault();
    },
    { passive: false },
  );
}
