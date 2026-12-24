// @ts-check
// The open tabs summed up, over the page (model/open-tabs.js), opened by a button in the sidebar's head: a table in
// groups — those that can be closed first — each tab with what it is about, how its agent's last answer ends, its folder,
// when it was active and the memory its processes hold. A press on a tab opens it. The endings are waited for: which
// group a tab is in depends on them; the memory takes seconds to count and comes in after.
import { formatAgo, formatBytes, formatMoment } from '../model/format.js';
import { openTabGroups } from '../model/open-tabs.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/open-tabs.js').OpenTab} OpenTab
 * @typedef {ReadonlyMap<string, number>} TabMemory — bytes by the tab's id
 */

/** @type {Readonly<Record<import('../model/open-tabs.js').TabGroup, { name: string, about: string }>>} */
const groupWords = {
  quiet: { name: 'Can be closed', about: 'Quiet for two days or more, nothing asked of you' },
  asked: { name: 'Waiting for your answer', about: 'Quiet for two days or more after a question' },
  inUse: { name: 'In use', about: 'At work, active in the last two days, or kept to come back to' },
  shell: { name: 'No agent', about: 'Terminals no agent runs in' },
};

/**
 * @param {{ layout: () => import('../model/herdr.js').HerdrLayout, sessions: () => ReadonlyMap<string, import('../model/open-tabs.js').KnownSession>, seen: () => import('../model/lamps.js').SeenPanes, readEndings: () => Promise<ReadonlyMap<string, import('../model/open-tabs.js').Ending> | undefined>, readMemory: () => Promise<TabMemory | undefined>, now: () => number, rowOf: (tab: OpenTab) => HTMLElement, open: (target: string) => void }} source
 *   — layout: herdr's, its lamps as the page lights them; readEndings, readMemory: asked each time the summary opens,
 *   none when the viewer does not tell; rowOf: a tab as the sidebar draws it; open: goes to a page address
 * @returns {{ button: HTMLButtonElement, element: HTMLElement, refresh: () => void }} — button: for the sidebar's head;
 *   element: for the page's body; refresh: drawn again, while it is open, for what herdr shows now
 */
export function createOpenTabs({ layout, sessions, seen, readEndings, readMemory, now, rowOf, open }) {
  const button = h('button', { className: 'icon-button open-tabs-open', title: 'Sum up the open tabs', attrs: { type: 'button', 'aria-label': 'Sum up the open tabs' } }, [icon('table')]);
  const total = h('span', { className: 'open-tabs-total' });
  const closing = h('button', { className: 'icon-button open-tabs-close', title: 'Close (Esc)', attrs: { type: 'button', 'aria-label': 'Close' } }, [icon('cross')]);
  const body = h('div', { className: 'open-tabs-body' });
  const panel = h('div', { className: 'open-tabs-panel', attrs: { role: 'dialog', 'aria-label': 'Open tabs', tabindex: '-1' } }, [h('div', { className: 'open-tabs-head' }, [h('span', { className: 'open-tabs-title', text: 'Open tabs' }), total, closing]), body]);
  const element = h('div', { className: 'open-tabs-layer', attrs: { hidden: '' } }, [panel]);

  /** What the viewer told since the summary was opened: none — not yet; memory: counting while it is asked for. */
  /** @type {{ endings: ReadonlyMap<string, import('../model/open-tabs.js').Ending>, memory: TabMemory | 'counting' } | undefined} */
  let told;
  let turn = 0;
  let drawn = '';

  const putAway = () => {
    turn += 1;
    told = undefined;
    element.hidden = true;
    window.removeEventListener('keydown', onKey, true);
  };
  /** @param {KeyboardEvent} event */
  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    // not the page's Escape, which stops Claude
    event.preventDefault();
    event.stopPropagation();
    putAway();
  };
  const show = async () => {
    const asked = ++turn;
    drawn = '';
    total.textContent = '';
    body.replaceChildren(h('div', { className: 'open-tabs-waiting', text: 'Looking through the open tabs…' }));
    element.hidden = false;
    window.addEventListener('keydown', onKey, true);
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

  const draw = () => {
    if (told === undefined) return;
    const { endings, memory } = told;
    const groups = openTabGroups(layout(), { sessions: sessions(), endings, seen: seen(), now: now() });
    const look = JSON.stringify([groups, memory === 'counting' ? memory : [...memory]]);
    if (look === drawn) return;
    drawn = look;
    const tabs = groups.flatMap((group) => group.tabs);
    total.textContent = [`${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}`, memoryOf(tabs, memory)].filter((part) => part !== '').join(' · ');
    const heads = ['Tab', 'Folder', 'Active', 'Memory'].map((text) => h('th', { text, attrs: { scope: 'col' } }));
    body.replaceChildren(h('table', { className: 'open-tabs-table' }, [h('thead', {}, [h('tr', {}, heads)]), ...groups.map(({ group, tabs: own }) => groupRows(group, own, memory))]));
  };

  /**
   * @param {import('../model/open-tabs.js').TabGroup} group
   * @param {readonly OpenTab[]} tabs
   * @param {TabMemory | 'counting'} memory
   */
  const groupRows = (group, tabs, memory) => {
    const { name, about } = groupWords[group];
    const count = [String(tabs.length), memoryOf(tabs, memory)].filter((part) => part !== '').join(' · ');
    const head = h('th', { title: about, attrs: { colspan: '4', scope: 'rowgroup' } }, [h('span', { className: 'open-tabs-group-name', text: name }), h('span', { className: 'open-tabs-group-count', text: count })]);
    return h('tbody', { className: 'open-tabs-group', attrs: { 'data-group': group } }, [h('tr', {}, [head]), ...tabs.map((tab) => tabRow(tab, memory))]);
  };

  /** @param {OpenTab} tab @param {TabMemory | 'counting'} memory */
  const tabRow = (tab, memory) => {
    const { target, activeAt, ending } = tab;
    const about = [rowOf(tab), ...(ending === undefined || ending.words === '' ? [] : [h('span', { className: 'open-tabs-ending', text: ending.words, title: ending.words })])];
    const folder = tab.tab.folder ?? '';
    const row = h('tr', { className: 'open-tabs-row' }, [
      h('td', { className: 'open-tabs-about' }, [target === undefined ? h('span', {}, about) : h('a', { attrs: { href: target } }, about)]),
      h('td', { className: 'open-tabs-folder', text: folder, title: folder }),
      h('td', { className: 'open-tabs-active', text: activeAt === undefined ? '' : formatAgo(activeAt, now()), title: activeAt === undefined ? '' : formatMoment(new Date(activeAt)) }),
      h('td', { className: 'open-tabs-memory', text: memory === 'counting' ? '…' : memoryOf([tab], memory) }),
    ]);
    row.addEventListener('click', (event) => {
      // a link opened in a window of its own goes its own way
      if (target === undefined || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      putAway();
      open(target);
    });
    return row;
  };

  button.addEventListener('click', () => void show());
  closing.addEventListener('click', putAway);
  element.addEventListener('click', (event) => {
    if (event.target === element) putAway();
  });
  return { button, element, refresh: draw };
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
