// @ts-check
// What this browser remembers of how its user has the page: a word by its key. Where the browser keeps nothing for the page,
// all cookies blocked, or has no room left, it lasts as long as the page.

/** What the browser would not keep, by its key. @type {Map<string, string>} */
const unkept = new Map();

/**
 * @param {string} key
 * @returns {string} — empty: nothing kept
 */
export function recall(key) {
  const known = unkept.get(key);
  if (known !== undefined) return known;
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

/**
 * @param {string} key
 * @param {string} value — empty: forgotten
 * @returns {boolean} — whether the browser keeps it; the page goes on with it all the same
 */
export function remember(key, value) {
  try {
    if (value === '') localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    unkept.delete(key);
    return true;
  } catch {
    unkept.set(key, value);
    return false;
  }
}
