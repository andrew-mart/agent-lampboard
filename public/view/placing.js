// @ts-check
// Where what opens over the page stands: at the button that opened it, along the bar it hangs from, or at the pointer.
// Each function here gives a part of what an element is opened with (overlays.js): what puts it in its place, as it opens
// and again as the page moves under it, and the button that place is at.

/**
 * @typedef {(element: HTMLElement) => void} Placing
 * @typedef {{ opener: HTMLElement, place: Placing }} AtButton
 */

/** What opens keeps this far from the screen's edges, px. */
const edge = 8;
/** And this far from its button. */
const gap = 4;
/** And this far under the pointer: what a menu is of stays in sight. */
const underPointer = 10;
/** The height left for an element is told to be this at least, however low its button stands. */
const leastRoom = 160;

/**
 * The size of the screen for what is fixed on it. The window's; but on a page zoomed by two fingers Safari tells that of the
 * part in sight for it, and places what is fixed by the whole page all the same.
 */
const screenSize = () => {
  const { clientWidth, clientHeight } = document.documentElement;
  return { width: Math.max(window.innerWidth, clientWidth), height: Math.max(window.innerHeight, clientHeight) };
};

/**
 * Under a button, their left edges in line, or over it where it has more room. The stylesheet makes the element fixed on
 * the screen, so that no scrolling parent of the button cuts it off, and scrolls it inside past the height left for it,
 * --room.
 * @param {HTMLElement} button
 * @param {{ byRightEdge?: boolean, tall?: number }} [how] byRightEdge — their right edges in line instead, unless that
 *   takes it off the screen; tall — how tall it gets once it holds all it loads, when that is more than it is now
 * @returns {AtButton}
 */
export function underButton(button, { byRightEdge = false, tall } = {}) {
  /** @type {Placing} */
  const place = (element) => {
    const screen = screenSize();
    const at = button.getBoundingClientRect();
    const { width, height } = element.getBoundingClientRect();
    const below = screen.height - at.bottom - gap - edge;
    const above = at.top - gap - edge;
    const isOver = (tall ?? height) > below && above > below;
    const left = byRightEdge && at.right - width >= 0 ? at.right - width : at.left;
    element.style.left = `${Math.max(edge, Math.min(left, screen.width - width - edge))}px`;
    // over the button it stands by its lower edge, and grows away from the button
    element.style.top = isOver ? '' : `${Math.max(edge, at.bottom + gap)}px`;
    element.style.bottom = isOver ? `${Math.max(edge, screen.height - at.top + gap)}px` : '';
    element.style.setProperty('--room', `${Math.max(leastRoom, isOver ? above : below)}px`);
  };
  return { opener: button, place };
}

/**
 * Along the bar the element is in, which it hangs from by the stylesheet: at its button's left edge, within the bar.
 * @param {HTMLElement} button
 * @param {number} [side] how far from the bar's sides it keeps, px
 * @returns {AtButton}
 */
export function alongBar(button, side = edge) {
  /** @type {Placing} */
  const place = (element) => {
    const bar = element.parentElement?.getBoundingClientRect();
    if (bar === undefined) return;
    const furthest = bar.width - element.getBoundingClientRect().width - side;
    element.style.left = `${Math.max(side, Math.min(button.getBoundingClientRect().left - bar.left, furthest))}px`;
  };
  return { opener: button, place };
}

/**
 * Under the pointer; left of it, or over it, where the screen ends.
 * @param {{ x: number, y: number }} pointer
 * @returns {{ place: Placing }}
 */
export function atPointer({ x, y }) {
  /** @type {Placing} */
  const place = (element) => {
    const screen = screenSize();
    const { width, height } = element.getBoundingClientRect();
    const left = x + width + edge > screen.width ? x - width : x;
    const top = y + underPointer + height + edge > screen.height ? y - underPointer - height : y + underPointer;
    element.style.left = `${Math.max(edge, left)}px`;
    element.style.top = `${Math.max(edge, top)}px`;
  };
  return { place };
}
