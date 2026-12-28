// @ts-check
// Presses on the links to files in an HTML page that the side panel shows with its scripts off (shown-file.js). The panel
// listens for them in the page. Safari calls no listener in such a page, the viewer's own neither (WebKit, 2026-12-28), but it
// tells the viewer of changes in it. So there the words of each link are put into a <details>, which a press opens with no
// script at all, and the panel watches for one that opens. A page with its scripts on tells of the press itself
// (server/page-script.js).
import { leadsToFile } from '../model/page-link.js';

/** @typedef {Window & typeof globalThis} PageWindow */

const wrapMark = 'data-file-link';
/**
 * What a link's words are put into does not show: it has no box, and takes nothing from the page's styles for its own <details>.
 * Over a link with room of its own around the words lies a cover, for a press beside them to count too.
 */
const wrapCss = `
  [${wrapMark}] { all: inherit !important; display: contents !important; }
  [${wrapMark}]::before, [${wrapMark}]::after { all: unset !important; content: none !important; }
  [${wrapMark}="cover"]::before { content: "" !important; position: absolute !important; inset: 0 !important; }
  [${wrapMark}]::details-content { display: none !important; }
`;

/**
 * @param {PageWindow} page — the window of the page, once it has loaded
 * @param {(address: string) => void} onPress — called with the address of the file, as the link has it
 */
export function onFileLinkPressed(page, onPress) {
  if (callsListeners(page)) listen(page, onPress);
  else watch(page, onPress);
}

/** Whether the browser tells the viewer's listeners what happens in the page. @param {PageWindow} page */
export function callsListeners({ document, Event }) {
  const probe = 'agent-lampboard-probe';
  let isCalled = false;
  document.addEventListener(probe, () => (isCalled = true), { once: true });
  document.dispatchEvent(new Event(probe));
  return isCalled;
}

/** @param {PageWindow} page @param {(address: string) => void} onPress */
function listen(page, onPress) {
  page.document.addEventListener('click', (press) => {
    const link = press.target instanceof page.Element ? press.target.closest('a[href]') : null;
    const address = link === null ? undefined : fileAddressOf(link, page);
    if (address === undefined) return;
    press.preventDefault();
    onPress(address);
  });
}

/** @param {PageWindow} page @param {(address: string) => void} onPress */
function watch(page, onPress) {
  const { document } = page;
  /** @type {Map<Node, string>} */
  const addresses = new Map();
  for (const link of document.querySelectorAll('a')) {
    const address = fileAddressOf(link, page);
    if (address !== undefined) addresses.set(wrapWords(link, page), address);
  }
  const style = document.createElement('style');
  style.textContent = wrapCss;
  document.documentElement.append(style);
  new window.MutationObserver((changes) => {
    const address = changes.map(({ target }) => addresses.get(target)).find((one) => one !== undefined);
    if (address !== undefined) onPress(address);
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['open'] });
}

/**
 * Puts the words of a link into a <details> of its own.
 * @param {HTMLElement} link
 * @param {PageWindow} page
 * @returns {HTMLDetailsElement}
 */
function wrapWords(link, page) {
  const { display, padding, position } = page.getComputedStyle(link);
  // the cover is as large as the link that is positioned: one with no box would leave it to cover the page
  const hasRoom = display !== 'contents' && (display !== 'inline' || padding !== '0px');
  if (hasRoom && position === 'static') link.style.position = 'relative';
  const wrap = page.document.createElement('details');
  const words = page.document.createElement('summary');
  wrap.setAttribute(wrapMark, '');
  words.setAttribute(wrapMark, hasRoom ? 'cover' : '');
  words.append(...link.childNodes);
  wrap.append(words);
  link.append(wrap);
  return wrap;
}

/**
 * The address of the file that a link leads to, as it is written. None if it leads elsewhere.
 * @param {Element} link
 * @param {PageWindow} page
 * @returns {string | undefined}
 */
function fileAddressOf(link, page) {
  if (!(link instanceof page.HTMLAnchorElement)) return undefined;
  const address = (link.getAttribute('href') ?? '').trim();
  return leadsToFile({ address, host: link.host }, page.location.host) ? address : undefined;
}
