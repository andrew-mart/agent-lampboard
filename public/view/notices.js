// @ts-check
// What is said over the page wherever its reader is: that the viewer is out of reach, that it was updated since the page was
// opened, and that something changed here is not saved.
import { h } from './dom.js';
import { icon } from './icons.js';
import { unsavedEvent } from './viewer-store.js';

/** @param {Pick<import('./page-state.js').PageState, 'watch'>} state */
export function createNotices(state) {
  // while each says nothing it takes no room: they stand in the page from the start
  const [updated, unsaved, offline] = [updateNotice(), unsavedNotice(), offlineNotice()];
  document.body.append(updated.element, unsaved, offline);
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
 */
function updateNotice() {
  const ownBuild = /\/b\/([0-9a-f]+)\//.exec(import.meta.url)?.[1];
  const reload = h('button', { className: 'update-reload', text: 'Reload', attrs: { type: 'button' } });
  reload.addEventListener('click', () => location.reload());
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
 * What the reader changed and the viewer does not have, or not where it was made (viewer-store.js tells of it on the window):
 * that it waits for the viewer to answer, or to be able to write it; or, until that is closed, that the viewer refused it, and
 * why, or where it is.
 */
function unsavedNotice() {
  const words = h('span');
  const close = h('button', { className: 'icon-button', title: 'Close the notice', attrs: { type: 'button', 'aria-label': 'Close the notice' } }, [icon('cross')]);
  const element = h('div', { className: 'unsaved-notice', attrs: { role: 'status', hidden: '' } }, [words, close]);

  /** Whose changes wait, and how. @type {Map<string, 'waits' | 'fails'>} */
  const waiting = new Map();
  /** Of one refused, or put elsewhere, the latest: its reader is to have read it. @type {string | undefined} */
  let toRead;
  const draw = () => {
    element.hidden = toRead === undefined && waiting.size === 0;
    const isFailing = [...waiting.values()].includes('fails');
    // nobody can close it then: it takes less room, and no presses (style.css)
    element.classList.toggle('waiting', toRead === undefined);
    words.textContent = toRead ?? (isFailing ? 'Not saved yet: the viewer cannot write it, its log says why' : 'Not saved yet: the viewer does not answer');
    close.hidden = toRead === undefined;
  };
  window.addEventListener(unsavedEvent, (event) => {
    if (!(event instanceof CustomEvent)) return;
    /** @type {import('./viewer-store.js').Unsaved} */
    const told = event.detail;
    if (told.state === 'waits' || told.state === 'fails') waiting.set(told.of, told.state);
    if (told.state === 'saved' || told.state === 'refused') waiting.delete(told.of);
    if (told.state === 'refused') toRead = `Not saved: ${told.why}`;
    if (told.state === 'elsewhere') toRead = told.where;
    draw();
  });
  close.addEventListener('click', () => {
    toRead = undefined;
    draw();
  });
  return element;
}
