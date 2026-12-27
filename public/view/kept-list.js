// @ts-check
// A list that the browser keeps, for the page opened after this one and for its other tabs. It is changed as it is there by then,
// whatever this page saw of it last. What the browser does not take this page alone has (remembered.js).
import { recall, remember } from './remembered.js';

/**
 * @template Item
 * @param {string} key
 * @param {(kept: readonly unknown[]) => readonly Item[]} parse — reads what the browser has, written by whichever page
 */
export function createKeptList(key, parse) {
  let isKept = true;
  /** @returns {readonly Item[]} */
  const all = () => {
    try {
      /** @type {unknown} */
      const kept = JSON.parse(recall(key));
      return Array.isArray(kept) ? parse(kept) : [];
    } catch {
      return []; // nothing is kept
    }
  };
  return {
    all,
    /** @param {(items: readonly Item[]) => readonly Item[]} next */
    change(next) {
      const items = next(all());
      // what is known to be undefined is null there, told from what an older page did not know of
      isKept = remember(key, items.length === 0 ? '' : JSON.stringify(items, (_name, value) => value ?? null));
    },
    /** Whether the browser has it as it is now. */
    isKept: () => isKept,
  };
}
