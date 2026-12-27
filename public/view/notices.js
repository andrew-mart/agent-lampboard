// @ts-check
// What is said over the page wherever its reader is: that the viewer is out of reach, that it was updated since the page was
// opened, and that something changed here is not saved.
import { h } from './dom.js';
import { icon } from './icons.js';
import { unsavedEvent } from './viewer-store.js';

/** @typedef {import('./viewer-store.js').Unsaved} Unsaved */

/** @param {Pick<import('./page-state.js').PageState, 'watch'>} state */
export function createNotices(state) {
  // while each says nothing it takes no room: they stand in the page from the start
  const [unsaved, offline] = [unsavedNotice(), offlineNotice()];
  const updated = updateNotice(createReload(unsaved.waits));
  document.body.append(updated.element, unsaved.element, offline);
  state.watch(['build'], ({ build }) => updated.check(build));
  state.watch(['isInReach'], ({ isInReach }) => {
    offline.hidden = isInReach;
  });
}

/** A strip at the top of the page while the viewer is out of reach. */
function offlineNotice() {
  const title = 'The viewer is out of reach: the sessions saved in this browser can be read, and prompts sent, notes and whatever else you change wait here to go once it is back. It reconnects by itself.';
  return h('div', { className: 'offline-notice', title, attrs: { role: 'status', hidden: '' } }, [
    h('span', { className: 'offline-dot' }),
    h('span', { text: 'Offline · reading saved copies' }),
  ]);
}

/**
 * After the viewer is updated, a page opened earlier keeps running the old code — and on a phone there is no gesture
 * to reload it. The page knows its build from its own URL (/b/<build>/view/notices.js) and offers to reload once the
 * server names another build.
 * @param {() => void} onReload
 */
function updateNotice(onReload) {
  const ownBuild = /\/b\/([0-9a-f]+)\//.exec(import.meta.url)?.[1];
  const reload = h('button', { className: 'update-reload', text: 'Reload', attrs: { type: 'button' } });
  reload.addEventListener('click', onReload);
  const element = h('div', { className: 'update-notice', attrs: { role: 'status', hidden: '' } }, [h('span', { text: 'The viewer was updated' }), reload]);
  return {
    element,
    /** @param {string | null} build — the one the viewer serves now, none until it has told */
    check(build) {
      if (ownBuild !== undefined && build !== null && build !== ownBuild) element.hidden = false;
    },
  };
}

/**
 * Loads the page anew, its user asked first if something on it is not saved. A browser on a computer asks that itself, an
 * iPhone's never does: so the page asks, and keeps the browser from asking once more.
 * @param {() => string | undefined} waits — what is said of the changes that wait
 * @returns {() => void}
 */
function createReload(waits) {
  /** Its user has just said that it may go: this once, the browser is not to ask them again. */
  let mayGo = false;
  // here before whoever has something unsaved comes to listen: a browser tells the window's listeners in that order
  window.addEventListener('beforeunload', (event) => {
    if (mayGo) event.stopImmediatePropagation();
    mayGo = false;
  });
  return () => {
    // asked as a browser asks it: whoever has something that is not saved prevents it, and says what it is
    const isAllSaved = window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    const what = waits() ?? 'Something changed here is not saved yet';
    mayGo = isAllSaved || window.confirm(`${what}.\n\nWhat is not saved is lost when the page is loaded anew. Reload it all the same?`);
    if (mayGo) location.reload();
  };
}

/**
 * What the reader changed and the viewer does not have, or not where it was made (viewer-store.js tells of it on the window):
 * that it waits for the viewer to answer, or to be able to write it, or was left unsaved; or, until that is closed, that the
 * viewer refused it, and why, or where it is.
 */
function unsavedNotice() {
  const words = h('span');
  const close = h('button', { className: 'icon-button', title: 'Close the notice', attrs: { type: 'button', 'aria-label': 'Close the notice' } }, [icon('cross')]);
  const element = h('div', { className: 'unsaved-notice', attrs: { role: 'status', hidden: '' } }, [words, close]);

  /** How the changes that wait stand, by whose they are. @type {Map<string, Unsaved>} */
  const waiting = new Map();
  /** Of one refused, or put elsewhere, the latest: its reader is to have read it. @type {string | undefined} */
  let toRead;
  const waits = () => saysOf([...waiting.values()]);
  const draw = () => {
    const says = toRead ?? waits();
    element.hidden = says === undefined;
    // nobody can close it then: it takes less room, and no presses (style.css)
    element.classList.toggle('waiting', toRead === undefined);
    words.textContent = says ?? '';
    close.hidden = toRead === undefined;
  };
  window.addEventListener(unsavedEvent, (event) => {
    if (!(event instanceof CustomEvent)) return;
    /** @type {Unsaved} */
    const told = event.detail;
    if (told.state === 'waits' || told.state === 'fails' || told.state === 'left') waiting.set(told.of, told);
    if (told.state === 'saved' || told.state === 'refused') waiting.delete(told.of);
    if (told.state === 'refused') toRead = `Not saved: ${told.why}`;
    if (told.state === 'elsewhere') toRead = told.where;
    draw();
  });
  close.addEventListener('click', () => {
    toRead = undefined;
    draw();
  });
  return { element, waits };
}

/**
 * What is said of changes that wait, and first of those that do so in vain.
 * @param {readonly Unsaved[]} waiting
 * @returns {string | undefined} — none waits
 */
function saysOf(waiting) {
  if (waiting.some(({ state }) => state === 'fails')) return 'Not saved yet: the viewer cannot write it, its log says why';
  if (waiting.some(({ state }) => state === 'waits')) return 'Not saved yet: the viewer does not answer';
  const left = waiting.find((told) => told.state === 'left');
  return left && `Not saved yet: ${left.what}`;
}
