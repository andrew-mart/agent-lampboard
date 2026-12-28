// @ts-check
// The prompts of a session set aside for later, as the viewer keeps them for every device. The changes that it has not answered
// the browser keeps in their order, for the page opened after this one to tell of them again, or another tab: the viewer makes each
// once under its id (server/told-once.js).
import { changeLaterPrompts, parseLaterChange, parseLaterPrompts } from '../model/later.js';
import { isRecord, text } from '../model/narrow.js';
import { newId } from '../model/new-id.js';
import { createKeptList } from './kept-list.js';
import { createViewerStore } from './viewer-store.js';

/**
 * @typedef {import('../model/later.js').LaterPrompt} LaterPrompt
 * @typedef {import('../model/later.js').LaterChange} LaterChange
 * @typedef {{ id: string, change: LaterChange }} Untold — a change not known to be made; id: its own
 */

/**
 * @param {string} session
 * @param {{ onChange: (later: readonly LaterPrompt[]) => void, onRefused: (words: string, why: string) => void }} parts — onRefused:
 *   a prompt is not set aside
 */
export function createLaterStore(session, { onChange, onRefused }) {
  const untold = createKeptList(`viewer.later.${session}`, (kept) => kept.flatMap((one) => parseUntold(one) ?? []));
  /** The changes that this page told, by their ids: any other one is left by a page before it, or is of another tab. */
  const toldHere = new Set();
  /** While the list is shown. @type {import('./viewer-store.js').ViewerStore<readonly LaterPrompt[], LaterChange> | undefined} */
  let store;

  /** @param {Untold} one */
  const tell = async ({ id, change }) => {
    if (store === undefined || toldHere.has(id)) return;
    toldHere.add(id);
    const outcome = await store.change(change, { id });
    const left = untold.all();
    if (!outcome.ok && change.action === 'add') {
      // another tab may have seen to it, or its reader have taken it out of the list again
      const isTakenOut = left.some(({ change: next }) => next.action === 'remove' && next.id === change.prompt.id);
      if (left.some((one) => one.id === id) && !isTakenOut) onRefused(change.prompt.text, outcome.error);
    }
    untold.change((all) => all.filter((one) => one.id !== id));
  };
  /** @param {LaterChange} change */
  const make = (change) => {
    const one = { id: newId(), change };
    untold.change((all) => [...all, one]);
    void tell(one);
  };

  return {
    /** Shows the list, until it is closed. @returns {readonly LaterPrompt[]} — as far as the page knows it */
    open() {
      store = createViewerStore({
        address: '/api/later',
        session,
        parse: parseLaterPrompts,
        apply: changeLaterPrompts,
        // one that is not set aside is in the box again, which says why
        isSaidThere: ({ action }) => action === 'add',
      });
      store.onChange(onChange);
      for (const one of untold.all()) void tell(one);
      return store.now();
    },
    close() {
      store?.dispose();
      store = undefined;
    },
    /** @param {LaterPrompt} prompt */
    add: (prompt) => make({ action: 'add', prompt }),
    /** A prompt taken out of the list. @param {string} id */
    remove: (id) => make({ action: 'remove', id }),
  };
}

/** @param {unknown} kept @returns {Untold | undefined} */
function parseUntold(kept) {
  if (!isRecord(kept)) return undefined;
  const id = text(kept.id);
  const change = parseLaterChange(kept.change);
  return id === undefined || change === undefined ? undefined : { id, change };
}
