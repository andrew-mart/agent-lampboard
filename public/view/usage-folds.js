// @ts-check
// The usage meters' lines, a window's on every agent's row: drawn flat — each stretch one colour, no glow — by a click on
// one of its meters, folded away to their percent by a second, the rows' windows still standing one above the other, and
// back as they were by a third. The browser keeps the choice.

/** @typedef {'5h' | '7d'} UsageWindow */

/** @type {readonly UsageWindow[]} */
const windows = ['5h', '7d'];

/**
 * @typedef {{ flat: readonly UsageWindow[], folded: readonly UsageWindow[] }} UsageLooks — the windows drawn flat, and those
 *   folded to their percent; the rest as they are
 */

/**
 * The windows' looks, as the browser kept them: both lists — or, kept before there were flat ones, the windows folded;
 * none for what is kept that is neither.
 * @param {string | undefined} stored
 * @returns {UsageLooks}
 */
function parseLooks(stored) {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = stored === undefined ? [] : JSON.parse(stored);
  } catch {
    return { flat: [], folded: [] };
  }
  /** @param {unknown} list */
  const windowsIn = (list) => (Array.isArray(list) ? windows.filter((one) => list.includes(one)) : []);
  if (Array.isArray(parsed)) return { flat: [], folded: windowsIn(parsed) };
  if (typeof parsed !== 'object' || parsed === null) return { flat: [], folded: [] };
  return { flat: 'flat' in parsed ? windowsIn(parsed.flat) : [], folded: 'folded' in parsed ? windowsIn(parsed.folded) : [] };
}

/**
 * The looks once a window's meter is clicked: as it was, it turns flat; flat, folded; folded, back as it was.
 * @param {UsageLooks} looks
 * @param {UsageWindow} name
 * @returns {UsageLooks}
 */
function nextLooks({ flat, folded }, name) {
  const without = (/** @type {readonly UsageWindow[]} */ list) => list.filter((one) => one !== name);
  const withIt = (/** @type {readonly UsageWindow[]} */ list) => windows.filter((one) => one === name || list.includes(one));
  if (folded.includes(name)) return { flat: without(flat), folded: without(folded) };
  if (flat.includes(name)) return { flat: without(flat), folded: withIt(folded) };
  return { flat: withIt(flat), folded };
}

/**
 * Turns the lines of a window flat on a click — or Enter, or Space — on one of its meters, folds them on another, brings
 * them back on a third.
 * @param {HTMLElement} rows — the usage rows: their meters are drawn anew each time (app.js: showUsage), so the windows
 *   flat and folded are told by the rows' data-flat and data-folded, for the style to draw them so (style.css)
 * @param {{ read: () => string | undefined, write: (value: string) => void }} kept — where the browser keeps them
 */
export function foldUsageMeters(rows, kept) {
  let looks = parseLooks(kept.read());
  const show = () => {
    rows.dataset.flat = looks.flat.join(' ');
    rows.dataset.folded = looks.folded.join(' ');
  };
  /** @param {Event} event */
  const toggle = (event) => {
    const meter = event.target instanceof window.Element ? event.target.closest('.usage-meter') : null;
    const name = windows.find((one) => one === meter?.getAttribute('data-window'));
    if (name === undefined) return false;
    looks = nextLooks(looks, name);
    kept.write(JSON.stringify(looks));
    show();
    return true;
  };
  rows.addEventListener('click', toggle);
  rows.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && toggle(event)) event.preventDefault();
  });
  show();
}
