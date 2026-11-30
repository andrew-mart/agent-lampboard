// @ts-check
// The usage meters' lines folded away to their percent — a window's, on every agent's row, the rows' windows still
// standing one above the other — by a click on one of its meters, and back by another. The browser keeps the choice.

/** @typedef {'5h' | '7d'} UsageWindow */

/** @type {readonly UsageWindow[]} */
const windows = ['5h', '7d'];

/**
 * The windows folded, as the browser kept them; none for what is kept that is no list of them.
 * @param {string | undefined} stored
 * @returns {UsageWindow[]}
 */
function parseFolded(stored) {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = stored === undefined ? [] : JSON.parse(stored);
  } catch {
    return [];
  }
  return Array.isArray(parsed) ? windows.filter((one) => parsed.includes(one)) : [];
}

/**
 * Folds the lines of a window on a click — or Enter, or Space — on one of its meters; unfolds them on another.
 * @param {HTMLElement} rows — the usage rows: their meters are drawn anew each time (app.js: showUsage), so the windows
 *   folded are told by the rows' data-folded, for the style to fold them (style.css)
 * @param {{ read: () => string | undefined, write: (value: string) => void }} kept — where the browser keeps them
 */
export function foldUsageMeters(rows, kept) {
  let folded = parseFolded(kept.read());
  const show = () => {
    rows.dataset.folded = folded.join(' ');
  };
  /** @param {Event} event */
  const toggle = (event) => {
    const meter = event.target instanceof window.Element ? event.target.closest('.usage-meter') : null;
    const name = windows.find((one) => one === meter?.getAttribute('data-window'));
    if (name === undefined) return false;
    folded = folded.includes(name) ? folded.filter((one) => one !== name) : windows.filter((one) => one === name || folded.includes(one));
    kept.write(JSON.stringify(folded));
    show();
    return true;
  };
  rows.addEventListener('click', toggle);
  rows.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && toggle(event)) event.preventDefault();
  });
  show();
}
