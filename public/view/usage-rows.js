// @ts-check
// The account's usage, over the lists: a row for each agent that has any, a meter in it for each window — the 5 hours and the
// week. While no agent counts the 5 hours, the week has the width of its row. A window's lines are drawn flat on every row by a
// press on one of its meters, folded away to their percent by a second, the rows' windows still standing one above the other,
// and brought back as they were by a third. The browser keeps the choice.
import { isRecord } from '../model/narrow.js';
import { parseUsage, usageView, windowsCounted } from '../model/usage.js';
import { agentMark } from './agent-marks.js';
import { askViewer } from './ask-viewer.js';
import { byId, h } from './dom.js';
import { recall, remember } from './remembered.js';

/**
 * @typedef {import('../model/usage.js').Usage} Usage
 * @typedef {import('../model/usage.js').UsageMeter} UsageMeter
 * @typedef {UsageMeter['name']} UsageWindow
 */

/** Whose usage there may be, each in a row of its own: Claude's first. */
const agents = /** @type {const} */ ([
  { agent: 'claude', name: 'Claude', row: 'usage', address: '/api/usage' },
  { agent: 'codex', name: 'ChatGPT / Codex', row: 'usage-codex', address: '/api/usage/codex' },
  { agent: 'agy', name: 'Antigravity CLI', row: 'usage-agy', address: '/api/usage/agy' },
]);

/** The rows of the page, hidden until their usage is read. */
export function createUsageRows() {
  foldMeters(byId('usage-rows', HTMLElement));
  const rows = agents.map(({ agent, name, row, address }) => ({ whose: { agent, name }, element: byId(row, HTMLElement), address }));
  /** The usage of each agent as it was read last, by the address it is asked for at. @type {Map<string, Usage | undefined>} */
  const read = new Map();
  return {
    /** Read anew. What cannot be read now stays as it was: the viewer is out of reach. @param {import('./ask-viewer.js').Patience} patience */
    async refresh(patience) {
      await Promise.all(rows.map(async ({ address }) => {
        const answer = await askViewer(address, {}, patience);
        if (answer !== undefined) read.set(address, parseUsage(answer));
      }));
      // Claude's row says that it is Claude's once another shows beside it
      const isClaudeAlone = rows.every(({ whose, address }) => whose.agent === 'claude' || read.get(address) === undefined);
      const counted = windowsCounted([...read.values()].filter((usage) => usage !== undefined));
      for (const { element, whose, address } of rows) drawRow(element, read.get(address), counted, isClaudeAlone ? undefined : whose);
    },
  };
}

/**
 * @param {HTMLElement} row
 * @param {Usage | undefined} usage — none hides it
 * @param {readonly UsageWindow[]} counted — the windows that any of the rows counts: they alone have a place on it
 * @param {{ agent: import('../model/composer.js').Agent, name: string } | undefined} whose — told on it, if more than one shows
 */
function drawRow(row, usage, counted, whose) {
  row.hidden = usage === undefined;
  if (usage === undefined) return;
  const { meters, title } = usageView(usage, Date.now());
  const placed = meters.filter(({ name }) => counted.includes(name));
  row.replaceChildren(...(whose === undefined ? [] : [h('span', { className: 'usage-agent' }, [agentMark(whose.agent)])]), ...placed.map(meterOf));
  const hint = 'A click on a meter draws its lines flat, on every row; another folds them to the percent; a third brings them back';
  row.title = [...(whose === undefined ? [] : [whose.name]), title, hint].join('\n');
}

/**
 * A window's meter: its name, one line and the share used. Blue runs to the nearer of how much is
 * used and how much of the window has gone by; from there to the farther the stretch is green while the use lags behind
 * the time, red once it runs ahead (style.css).
 * @param {UsageMeter} meter
 */
function meterOf({ name, percent, gap, isCounted }) {
  const element = h('span', { className: 'usage-meter', attrs: { 'data-gap': gap?.kind ?? 'none', 'data-window': name, role: 'button', tabindex: '0' } }, [
    h('span', { className: 'usage-name', text: name }),
    // the line's glow: its own copy, blurred, under it
    h('span', { className: 'usage-line' }, [h('span', { className: 'usage-glow', attrs: { 'aria-hidden': 'true' } })]),
    h('span', { className: 'usage-percent', text: percent === undefined ? '—' : `${Math.round(percent)}%` }),
  ]);
  // one that only another row's agent counts keeps its place, unseen: the rows' windows stand one above the other
  element.classList.toggle('usage-absent', !isCounted);
  if (percent !== undefined) {
    const used = Math.min(100, percent);
    element.style.setProperty('--fill', String(gap?.from ?? used));
    element.style.setProperty('--gap-to', String(gap?.to ?? used));
  }
  // how far the use lags behind the time — below 0, how far it runs ahead: the gap's colour follows it
  if (gap !== undefined) element.style.setProperty('--pace', String(gap.kind === 'spare' ? gap.to - gap.from : gap.from - gap.to));
  return element;
}

// ---------- The windows drawn flat, and those folded

/** @type {readonly UsageWindow[]} */
const windows = ['5h', '7d'];
const foldsKey = 'viewer.usageFolds';

/**
 * @typedef {{ flat: readonly UsageWindow[], folded: readonly UsageWindow[] }} Looks — the windows drawn flat, and those folded to
 *   their percent; the rest as they are
 */

/** @returns {Looks} — as the browser kept them: both lists, or, kept before there were flat ones, the windows folded */
function looksKept() {
  /** @param {unknown} list */
  const windowsIn = (list) => (Array.isArray(list) ? windows.filter((one) => list.includes(one)) : []);
  try {
    /** @type {unknown} */
    const kept = JSON.parse(recall(foldsKey));
    if (Array.isArray(kept)) return { flat: [], folded: windowsIn(kept) };
    return isRecord(kept) ? { flat: windowsIn(kept.flat), folded: windowsIn(kept.folded) } : { flat: [], folded: [] };
  } catch {
    return { flat: [], folded: [] }; // nothing kept
  }
}

/**
 * The looks once a window's meter is pressed: as it was, it turns flat; flat, folded; folded, back as it was.
 * @param {Looks} looks
 * @param {UsageWindow} name
 * @returns {Looks}
 */
function nextLooks({ flat, folded }, name) {
  const without = (/** @type {readonly UsageWindow[]} */ list) => list.filter((one) => one !== name);
  const withIt = (/** @type {readonly UsageWindow[]} */ list) => windows.filter((one) => one === name || list.includes(one));
  if (folded.includes(name)) return { flat: without(flat), folded: without(folded) };
  if (flat.includes(name)) return { flat: without(flat), folded: withIt(folded) };
  return { flat: withIt(flat), folded };
}

/**
 * The meters are drawn anew with each reading: which windows are flat and which folded is told by the rows' data-flat and
 * data-folded, for the style to draw them so (style.css).
 * @param {HTMLElement} rows
 */
function foldMeters(rows) {
  let looks = looksKept();
  const show = () => {
    rows.dataset.flat = looks.flat.join(' ');
    rows.dataset.folded = looks.folded.join(' ');
  };
  /** @param {Event} event @returns {boolean} — whether it was on a meter */
  const press = (event) => {
    const meter = event.target instanceof window.Element ? event.target.closest('.usage-meter') : null;
    const name = windows.find((one) => one === meter?.getAttribute('data-window'));
    if (name === undefined) return false;
    looks = nextLooks(looks, name);
    remember(foldsKey, JSON.stringify(looks));
    show();
    return true;
  };
  rows.addEventListener('click', press);
  rows.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && press(event)) event.preventDefault();
  });
  show();
}
