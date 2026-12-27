// @ts-check
// What this browser remembers of how its user has the page: a word by its key. Where the browser keeps nothing — a private
// window — it lasts as long as the page.

/**
 * @param {string} key
 * @returns {string} — empty: nothing kept
 */
export function recall(key) {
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
    return true;
  } catch {
    return false;
  }
}
