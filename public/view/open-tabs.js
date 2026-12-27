// @ts-check
// The open tabs summed up, over the page (model/open-tabs.js), opened by a button in the sidebar's head: a table in
// groups — those that can be closed first — each tab with what it is about, how its agent's last answer ends, its folder,
// when it was active and the memory its processes hold. A press on a tab opens it. The endings are waited for: which
// group a tab is in depends on them; the memory takes seconds to count and comes in after.
import { formatAgo, formatBytes, formatMoment } from '../model/format.js';
import { openTabGroups } from '../model/open-tabs.js';
import { h } from './dom.js';
import { paneFacts } from './herdr-sidebar.js';
import { icon } from './icons.js';
import { keepRows, putRows } from './kept-rows.js';

/**
 * @typedef {import('../model/open-tabs.js').OpenTab} OpenTab
 * @typedef {import('../model/open-tabs.js').TabGroup} TabGroup
 * @typedef {ReadonlyMap<string, number>} TabMemory — bytes by the tab's id
 */

/**
 * What stands in a tab's row: another of it, and the row is made anew.
 * @typedef {object} TabFacts
 * @property {import('./herdr-sidebar.js').PaneFacts} about
 * @property {string} ending — how its agent's last answer ends, "" for none
 * @property {string} folder
 * @property {string | undefined} target
 */

/** @type {Readonly<Record<TabGroup, { name: string, about: string }>>} */
const groupWords = {
  quiet: { name: 'Can be closed', about: 'Quiet for two days or more, nothing asked of you' },
  asked: { name: 'Waiting for your answer', about: 'Quiet for two days or more after a question' },
  inUse: { name: 'In use', about: 'At work, active in the last two days, or kept to come back to' },
  shell: { name: 'No agent', about: 'Terminals no agent runs in' },
};

/**
 * What the summary is of.
 * @typedef {object} TabsNow
 * @property {import('../model/herdr.js').HerdrLayout} lit — herdr's, its lamps as the page lights them
 * @property {readonly (import('../model/open-tabs.js').KnownSession & { id: string })[]} sessions
 * @property {import('../model/lamps.js').SeenPanes} seen
 */

/**
 * @param {{
 *   readEndings: () => Promise<ReadonlyMap<string, import('../model/open-tabs.js').Ending> | undefined>,
 *   readMemory: () => Promise<TabMemory | undefined>,
 *   now: () => number,
 *   rowOf: (facts: import('./herdr-sidebar.js').PaneFacts) => HTMLElement,
 *   open: (target: string) => void,
 * }} source — readEndings, readMemory: asked each time the summary opens, none when the viewer does not tell; rowOf: a tab as
 *   the sidebar draws it; open: goes to a page address
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ button: HTMLButtonElement, element: HTMLElement, show: (now: TabsNow) => void }} — button: for the sidebar's
 *   head; element: for the page's body; show: what it is of now, drawn again while it is open
 */
export function createOpenTabs({ readEndings, readMemory, now, rowOf, open }, overlays) {
  const button = h('button', { className: 'icon-button open-tabs-open', title: 'Sum up the open tabs', attrs: { type: 'button', 'aria-label': 'Sum up the open tabs' } }, [icon('table')]);
  const total = h('span', { className: 'open-tabs-total' });
  const closing = h('button', { className: 'icon-button open-tabs-close', title: 'Close (Esc)', attrs: { type: 'button', 'aria-label': 'Close' } }, [icon('cross')]);
  const body = h('div', { className: 'open-tabs-body' });
  const panel = h('div', { className: 'open-tabs-panel', attrs: { role: 'dialog', 'aria-label': 'Open tabs', tabindex: '-1' } }, [h('div', { className: 'open-tabs-head' }, [h('span', { className: 'open-tabs-title', text: 'Open tabs' }), total, closing]), body]);
  const element = h('div', { className: 'open-tabs-layer', attrs: { hidden: '' } }, [panel]);

  /** What the viewer told since the summary was opened: none — not yet; memory: counting while it is asked for. */
  /** @type {{ endings: ReadonlyMap<string, import('../model/open-tabs.js').Ending>, memory: TabMemory | 'counting' } | undefined} */
  let told;
  /** @type {TabsNow} */
  let given = { lit: { herdr: false, workspaces: [] }, sessions: [], seen: new Map() };
  let turn = 0;
  const heading = h('thead', {}, [h('tr', {}, ['Tab', 'Folder', 'Active', 'Memory'].map((text) => h('th', { text, attrs: { scope: 'col' } })))]);
  const table = h('table', { className: 'open-tabs-table' });

  const putAway = () => overlays.close(element);
  const openSummary = async () => {
    const asked = ++turn;
    total.textContent = '';
    body.replaceChildren(h('div', { className: 'open-tabs-waiting', text: 'Looking through the open tabs…' }));
    overlays.open(element, {
      opener: button,
      closesOn: 'shade',
      onClose: () => {
        turn += 1;
        told = undefined;
      },
    });
    panel.focus();
    const counting = readMemory();
    const endings = (await readEndings()) ?? new Map();
    if (asked !== turn) return;
    told = { endings, memory: 'counting' };
    draw();
    const memory = (await counting) ?? new Map();
    if (asked !== turn) return;
    told = { endings, memory };
    draw();
  };

  // an agent at work writes every few seconds: what shows as it did stays as it is, the focus in it, the words selected
  const draw = () => {
    if (told === undefined) return;
    const { endings, memory } = told;
    const { lit, sessions, seen } = given;
    const groups = openTabGroups(lit, { sessions: new Map(sessions.map((session) => [session.id, session])), endings, seen, now: now() });
    const tabs = groups.flatMap((group) => group.tabs);
    total.textContent = withMemory(`${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}`, tabs, memory);
    const parts = groups.map(({ group, tabs: own }) => {
      const part = partOf(group, { group });
      putRows(part, [headOf(group, { group, count: withMemory(String(own.length), own, memory) }), ...own.map((tab) => rowNow(tab, memory))]);
      return part;
    });
    putRows(table, [heading, ...parts]);
    putRows(body, [table]);
  };

  const partOf = keepRows((/** @type {{ group: TabGroup }} */ { group }) => h('tbody', { className: 'open-tabs-group', attrs: { 'data-group': group } }));
  const headOf = keepRows((/** @type {{ group: TabGroup, count: string }} */ { group, count }) => {
    const { name, about } = groupWords[group];
    return h('tr', {}, [h('th', { title: about, attrs: { colspan: '4', scope: 'rowgroup' } }, [h('span', { className: 'open-tabs-group-name', text: name }), h('span', { className: 'open-tabs-group-count', text: count })])]);
  });

  /** A tab's row as it is, with what goes on in it: how long ago its agent was at work, and its memory once it is counted. */
  /** @param {OpenTab} tab @param {TabMemory | 'counting'} memory */
  const rowNow = (tab, memory) => {
    const { activeAt } = tab;
    const row = rowOfTab(tab.tab.id, { about: paneFacts(tab, given.seen), ending: tab.ending?.words ?? '', folder: tab.tab.folder ?? '', target: tab.target });
    const [ago, moment] = activeAt === undefined ? ['', ''] : [formatAgo(activeAt, now()), formatMoment(new Date(activeAt))];
    tell(row, '.open-tabs-active', ago, moment);
    tell(row, '.open-tabs-memory', memory === 'counting' ? '…' : memoryOf([tab], memory));
    return row;
  };
  const rowOfTab = keepRows((/** @type {TabFacts} */ { about, ending, folder, target }) => {
    const what = [rowOf(about), ...(ending === '' ? [] : [h('span', { className: 'open-tabs-ending', text: ending, title: ending })])];
    const row = h('tr', { className: 'open-tabs-row' }, [
      h('td', { className: 'open-tabs-about' }, [target === undefined ? h('span', {}, what) : h('a', { attrs: { href: target } }, what)]),
      h('td', { className: 'open-tabs-folder', text: folder, title: folder }),
      h('td', { className: 'open-tabs-active' }),
      h('td', { className: 'open-tabs-memory' }),
    ]);
    row.addEventListener('click', (event) => {
      // a link opened in a window of its own goes its own way
      if (target === undefined || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      putAway();
      open(target);
    });
    return row;
  });

  button.addEventListener('click', () => void openSummary());
  closing.addEventListener('click', putAway);
  return {
    button,
    element,
    show(next) {
      given = next;
      draw();
    },
  };
}

/**
 * The memory the tabs hold together: nothing while it is counted, or where it is not told.
 * @param {readonly OpenTab[]} tabs
 * @param {TabMemory | 'counting'} memory
 * @returns {string}
 */
function memoryOf(tabs, memory) {
  if (memory === 'counting') return '';
  const bytes = tabs.flatMap(({ tab }) => memory.get(tab.id) ?? []);
  return bytes.length === 0 ? '' : formatBytes(bytes.reduce((sum, one) => sum + one, 0));
}

/**
 * @param {string} words
 * @param {readonly OpenTab[]} tabs
 * @param {TabMemory | 'counting'} memory
 * @returns {string} — "3 tabs · 2 GB"
 */
function withMemory(words, tabs, memory) {
  return [words, memoryOf(tabs, memory)].filter((part) => part !== '').join(' · ');
}

/**
 * Told in a cell of a row that stays as it is.
 * @param {HTMLElement} row
 * @param {string} selector
 * @param {string} text
 * @param {string} [title]
 */
function tell(row, selector, text, title = '') {
  const cell = row.querySelector(selector);
  if (!(cell instanceof window.HTMLElement)) return;
  if (cell.textContent !== text) cell.textContent = text;
  if (cell.title !== title) cell.title = title;
}
