// The page around one view under test: what is open over it, and its own Escape as public/app.js has it — an Escape that
// finds nothing to close would stop the agent. And the presses a browser makes, whole. The page itself, with all its views,
// is tested through page.js.
import { createOverlays } from '../public/view/overlays.js';

/**
 * @param {import('jsdom').DOMWindow} window — the test's, its document set as the global one already
 */
export function pageAround(window) {
  const { document } = window;
  /** Who is to hear which elements their user sees. jsdom lays nothing out, and tells no one: a test does. */
  /** @type {WeakMap<Element, (changes: { target: Element, isIntersecting: boolean }[]) => void>} */
  const watched = new WeakMap();
  Object.assign(window, {
    IntersectionObserver: class {
      /** @param {(changes: { target: Element, isIntersecting: boolean }[]) => void} hear */
      constructor(hear) {
        this.observe = (/** @type {Element} */ element) => void watched.set(element, hear);
        this.unobserve = (/** @type {Element} */ element) => void watched.delete(element);
      }
    },
  });
  const overlays = createOverlays();
  let agentStopped = 0;
  const onKey = (/** @type {KeyboardEvent} */ event) => {
    if (event.key === 'Escape' && !overlays.handleEscape(event)) agentStopped += 1;
  };
  document.addEventListener('keydown', onKey);
  return {
    overlays,
    /** The page left: another test's Escape is not its own. */
    leave: () => document.removeEventListener('keydown', onKey),
    /** An open element scrolled away, its drawer slid off the screen, its panel put away. @param {Element} element */
    goesOutOfSight: (element) => watched.get(element)?.([{ target: element, isIntersecting: false }]),
    /** @param {Element} element */
    comesIntoSight: (element) => watched.get(element)?.([{ target: element, isIntersecting: true }]),
    /** How many Escapes found nothing open to close. */
    agentStopped: () => agentStopped,
    /**
     * Escape pressed where the focus is, or on the element given.
     * @param {EventTarget | null} [target]
     * @param {{ repeat?: boolean }} [how] repeat — held down, the browser presses it again
     */
    escape(target = document.activeElement ?? document.body, { repeat = false } = {}) {
      const event = new window.KeyboardEvent('keydown', { key: 'Escape', repeat, bubbles: true, cancelable: true });
      target?.dispatchEvent(event);
      return event;
    },
    /**
     * An element pressed and let go: the press, the focus it takes, the click. In Safari a button takes no focus, and
     * what had it loses it, as it does to what takes none; a page that cancels the press keeps the focus where it is.
     * @param {Element | null | undefined} element
     * @param {{ takesFocus?: boolean, letGoOn?: Element, drawnBy?: number, byFinger?: boolean }} [how] letGoOn — another
     *   element the click comes on; drawnBy — how far from where the press landed, px
     */
    press(element, { takesFocus = true, letGoOn = element ?? undefined, drawnBy = 0, byFinger = false } = {}) {
      if (!(element instanceof window.HTMLElement) || letGoOn === undefined) throw new Error('nothing to press');
      /** @param {Element} on @param {string} type @param {number} [clientX] */
      const send = (on, type, clientX = 0) => on.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, detail: 1, clientX, pointerType: byFinger ? 'touch' : 'mouse' }));
      send(element, 'pointerdown');
      if (send(element, 'mousedown')) {
        if (document.activeElement instanceof window.HTMLElement) document.activeElement.blur();
        if (takesFocus) element.focus();
      }
      send(letGoOn, 'click', drawnBy);
    },
  };
}
