// @ts-check
// Shorthand for the page's elements: those made, those found in it, and in what order they stand.

/**
 * @typedef {{ className?: string, text?: string, title?: string, attrs?: Readonly<Record<string, string>> }} Props
 */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Props} [props]
 * @param {readonly (Node | string)[]} [children]
 * @returns {HTMLElementTagNameMap[K]}
 */
export function h(tag, props = {}, children = []) {
  const element = document.createElement(tag);
  if (props.className !== undefined) element.className = props.className;
  if (props.text !== undefined) element.textContent = props.text;
  if (props.title !== undefined) element.title = props.title;
  for (const [name, value] of Object.entries(props.attrs ?? {})) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

/**
 * @param {string | undefined} target — the page address, none for a tab with nothing to open
 * @param {string} className
 * @param {readonly (Node | string)[]} children
 * @returns {HTMLElement}
 */
export function link(target, className, children) {
  return target === undefined ? h('span', { className: `${className} empty` }, children) : h('a', { className, attrs: { href: target } }, children);
}

/**
 * One of the elements the page comes with.
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
export function byId(id, type) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`Element #${id} is missing in index.html`);
  return element;
}

/** Whether it is a field that the page's reader writes in, or a part of one: of a note's editor, say. @param {Element} element */
export function isField(element) {
  return element.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
}

/** Whether the page is as narrow as a phone: what stands beside the feed on a wider one slides over it there (style.css). */
export function isNarrow() {
  return matchMedia('(max-width: 820px)').matches;
}

/** Whether the page is used by a finger rather than a mouse: on a phone, on a tablet, however wide. */
export function isByTouch() {
  return matchMedia('(pointer: coarse)').matches;
}

/**
 * Whether a key pressed in a field is an Enter that is meant: an input method takes one to end the word being composed, and the page
 * hears of it, too. Such a key has the code 229; in Safari nothing else tells, the word over by then. A phone's keyboard has every
 * word composed: its Enter comes with the last one open still, as itself — 13.
 *
 * One held down the browser presses again and again, where the cursor is by then. None of these is meant: the key has done what it
 * was pressed for — here, in another field, or for the input method.
 * @param {Pick<KeyboardEvent, 'key' | 'keyCode' | 'isComposing' | 'repeat'>} event
 */
export function isEnterMeant({ key, keyCode, isComposing, repeat }) {
  return key === 'Enter' && !repeat && (isComposing ? keyCode === 13 : keyCode !== 229);
}

/**
 * Whether a key is Ctrl and a letter, ⌘ and it on a Mac: by the letter it writes, as the browser's own keys go, or, under a layout
 * with other letters than Latin ones, by its place: Ctrl+Ы is Ctrl+S. AltGr, which writes one more letter, comes as Ctrl and Alt on
 * Windows.
 * @param {Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'key' | 'code'>} event
 * @param {string} letter — a small Latin one
 */
export function isCtrlWith({ ctrlKey, metaKey, altKey, key, code }, letter) {
  if (altKey || !(ctrlKey || metaKey)) return false;
  return key.toLowerCase() === letter || (code === `Key${letter.toUpperCase()}` && !/^[a-z]$/i.test(key));
}

/** Whether the page shows its dark theme: the one chosen, or else the system's. */
export function isDark() {
  const { theme } = document.documentElement.dataset;
  return theme === 'dark' || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

/**
 * Gives an element these children, in this order, and no others. A child that already stands in its place is left alone:
 * taken out of the page, even to be put back at once, it would lose the focus and show everything scrolled in it from the
 * top again. A child that has to move does lose the focus, but it is scrolled back to where it was.
 * @param {Element} parent
 * @param {readonly Node[]} children
 */
export function arrange(parent, children) {
  const wanted = new Set(children);
  for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
  children.forEach((child, at) => {
    const there = parent.childNodes[at] ?? null;
    if (there === child) return;
    const scrolled = scrolledIn(child);
    parent.insertBefore(child, there);
    for (const { element, top, left } of scrolled) {
      element.scrollTop = top;
      element.scrollLeft = left;
    }
  });
}

/**
 * @param {Node} node
 * @returns {{ element: Element, top: number, left: number }[]} — what is scrolled in it, and how far
 */
function scrolledIn(node) {
  if (!(node instanceof window.Element)) return [];
  const all = [node, ...node.querySelectorAll('*')].map((element) => ({ element, top: element.scrollTop, left: element.scrollLeft }));
  return all.filter(({ top, left }) => top !== 0 || left !== 0);
}

/**
 * The nearest element that scrolls what is inside it: the feed, or the panel of a subagent's transcript.
 * @param {Element} element
 * @returns {Element | undefined}
 */
export function scrollingAncestor(element) {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const overflow = element.ownerDocument.defaultView?.getComputedStyle(parent).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return element.ownerDocument.scrollingElement ?? undefined;
}
