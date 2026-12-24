// @ts-check
// The sidebar's head, one row over the lists: the account's usage, then the list's own button: ⚙, the sessions list's
// options over it, or herdr's ＋ for a new workspace. Searching and switching are seldom: they are in the page's menu,
// under ⋯ at the right of the header (menuItems) — the search, opened in place of the row, and the other list, herdr's
// or every session's — the sidebar brought out first where it is a drawer. The lists get the height.
import { h } from './dom.js';
import { icon } from './icons.js';

/** @typedef {'herdr' | 'sessions'} SidebarMode */

/** Where the other list goes from each list: the other one — its name, its words in the menu, what it shows, its icon. */
const otherList = /** @type {const} */ ({
  herdr: { mode: 'sessions', name: 'Sessions', label: 'Every session', title: 'Every session, latest first', icon: 'list' },
  sessions: { mode: 'herdr', name: 'herdr', label: "herdr's workspaces", title: "herdr's workspaces and their tabs, as herdr shows them", icon: 'shell' },
});

/**
 * @param {{ row: HTMLElement, searchRow: HTMLElement, search: HTMLInputElement, options: HTMLElement, newWorkspace: HTMLElement, tools: readonly HTMLElement[], onMode: (mode: SidebarMode) => void, reveal: () => void }} parts
 *   — row: the head's, its buttons put at its end; searchRow: the search box's, shown in place of the row; options: the
 *   sessions list's, shown over the list; newWorkspace: herdr's ＋; tools: the buttons both lists have, ahead of the
 *   list's own; onMode: the other list asked for; reveal: the
 *   sidebar brought out — a drawer on a narrow screen — for what the page's menu asks of it
 */
export function createSidebarHead({ row, searchRow, search, options, newWorkspace, tools, onMode, reveal }) {
  /** @param {string} className @param {Parameters<typeof icon>[0]} iconName @param {string} name */
  const button = (className, iconName, name) => h('button', { className: `icon-button ${className}`, title: name, attrs: { type: 'button', 'aria-label': name } }, [icon(iconName)]);
  const opening = button('sidebar-options', 'sliders', 'Options of the list');
  opening.setAttribute('aria-expanded', 'false');
  row.append(h('span', { className: 'sidebar-tools' }, [...tools, opening, newWorkspace]));
  const closing = button('search-close', 'cross', 'Close the search');
  searchRow.append(closing);
  /** The list shown now, and whether herdr is there to switch to. */
  /** @type {{ mode: SidebarMode, herdr: boolean }} */
  let state = { mode: 'sessions', herdr: false };
  /** The other list's item in the menu of the header shown now — one header at a time — named for where it goes. */
  /** @type {HTMLButtonElement | undefined} */
  let switchingNow;

  /** @param {boolean} open */
  const showSearch = (open) => {
    row.hidden = open;
    searchRow.hidden = !open;
  };
  const closeSearch = () => {
    search.value = '';
    showSearch(false);
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  // a search the browser kept over a reload is shown, not left filtering the lists out of sight
  showSearch(search.value !== '');
  closing.addEventListener('click', closeSearch);
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    closeSearch();
  });

  /** @param {HTMLButtonElement} switching */
  const nameSwitching = (switching) => {
    const other = otherList[state.mode];
    switching.hidden = !state.herdr;
    switching.title = other.title;
    switching.setAttribute('aria-label', other.name);
    switching.replaceChildren(icon(other.icon), h('span', { className: 'head-tool-label', text: other.label }));
  };

  /** @param {Event} press */
  const onPress = (press) => {
    if (press.target instanceof window.Node && (options.contains(press.target) || opening.contains(press.target))) return;
    showOptions(false);
  };
  /** @param {boolean} open */
  const showOptions = (open) => {
    options.hidden = !open;
    opening.setAttribute('aria-expanded', String(open));
    if (open) window.document.addEventListener('pointerdown', onPress, true);
    else window.document.removeEventListener('pointerdown', onPress, true);
  };
  showOptions(false);
  opening.addEventListener('click', () => showOptions(options.hidden));
  options.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    showOptions(false);
  });

  return {
    /**
     * Search and the other list, for the page's menu under ⋯ — made anew for each header, the latest one's named for where
     * the other list goes as the lists change.
     * @returns {HTMLButtonElement[]}
     */
    menuItems() {
      const find = h('button', { className: 'icon-button sidebar-find', title: "Search the sessions by title, folder or the start of a session's id", attrs: { type: 'button' } }, [icon('search'), h('span', { className: 'head-tool-label', text: 'Search the sessions' })]);
      find.addEventListener('click', () => {
        reveal();
        showSearch(true);
        search.focus();
      });
      const switching = h('button', { className: 'icon-button sidebar-switch', attrs: { type: 'button' } });
      nameSwitching(switching);
      switching.addEventListener('click', () => {
        reveal();
        onMode(otherList[state.mode].mode);
      });
      switchingNow = switching;
      return [find, switching];
    },
    /**
     * The list shown now — and whether herdr is there to switch to.
     * @param {{ mode: SidebarMode, herdr: boolean }} next
     */
    show(next) {
      state = next;
      if (switchingNow !== undefined) nameSwitching(switchingNow);
      opening.hidden = state.mode !== 'sessions';
      if (state.mode !== 'sessions') showOptions(false);
      newWorkspace.hidden = state.mode !== 'herdr';
    },
  };
}
