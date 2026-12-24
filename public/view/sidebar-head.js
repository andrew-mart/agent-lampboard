// @ts-check
// The sidebar's head, over the lists: the account's usage on rows of its own, and under it the lists' buttons in one row —
// the search, opened in place of the row; the other list, herdr's or every session's; what both lists have; and at the
// row's end the list's own button: ⚙, the sessions list's options over it, or herdr's ＋ for a new workspace.
import { h } from './dom.js';
import { icon } from './icons.js';

/** @typedef {'herdr' | 'sessions'} SidebarMode */

/** Where the other list's button goes from each list: the other one, what it shows, its icon. */
const otherList = /** @type {const} */ ({
  herdr: { mode: 'sessions', title: 'Every session, latest first', icon: 'list' },
  sessions: { mode: 'herdr', title: "herdr's workspaces and their tabs, as herdr shows them", icon: 'shell' },
});

/**
 * @param {{ row: HTMLElement, searchRow: HTMLElement, search: HTMLInputElement, options: HTMLElement, newWorkspace: HTMLElement, tools: readonly HTMLElement[], onMode: (mode: SidebarMode) => void }} parts
 *   — row: the usage's, the buttons' row put under it; searchRow: the search box's, shown in place of the buttons;
 *   options: the sessions list's, shown over the list; newWorkspace: herdr's ＋; tools: the buttons both lists have;
 *   onMode: the other list asked for
 */
export function createSidebarHead({ row, searchRow, search, options, newWorkspace, tools, onMode }) {
  /** @param {string} className @param {Parameters<typeof icon>[0]} iconName @param {string} name */
  const button = (className, iconName, name) => h('button', { className: `icon-button ${className}`, title: name, attrs: { type: 'button', 'aria-label': name } }, [icon(iconName)]);
  const opening = button('sidebar-options', 'sliders', 'Options of the list');
  opening.setAttribute('aria-expanded', 'false');
  const find = button('sidebar-find', 'search', "Search the sessions by title, folder or the start of a session's id");
  const switching = button('sidebar-switch', otherList.sessions.icon, otherList.sessions.title);
  const buttons = h('div', { className: 'sidebar-tools' }, [find, switching, ...tools, h('span', { className: 'sidebar-own' }, [opening, newWorkspace]), options]);
  row.after(buttons);
  const closing = button('search-close', 'cross', 'Close the search');
  searchRow.append(closing);
  /** The list shown now, and whether herdr is there to switch to. */
  /** @type {{ mode: SidebarMode, herdr: boolean }} */
  let state = { mode: 'sessions', herdr: false };
  /** @param {boolean} open */
  const showSearch = (open) => {
    buttons.hidden = open;
    searchRow.hidden = !open;
  };
  const closeSearch = () => {
    search.value = '';
    showSearch(false);
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  // a search the browser kept over a reload is shown, not left filtering the lists out of sight
  showSearch(search.value !== '');
  find.addEventListener('click', () => {
    showSearch(true);
    search.focus();
  });
  switching.addEventListener('click', () => onMode(otherList[state.mode].mode));
  closing.addEventListener('click', closeSearch);
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    closeSearch();
  });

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
     * The list shown now — and whether herdr is there to switch to.
     * @param {{ mode: SidebarMode, herdr: boolean }} next
     */
    show(next) {
      state = next;
      const other = otherList[state.mode];
      switching.hidden = !state.herdr;
      switching.title = other.title;
      switching.setAttribute('aria-label', other.title);
      switching.replaceChildren(icon(other.icon));
      opening.hidden = state.mode !== 'sessions';
      if (state.mode !== 'sessions') showOptions(false);
      newWorkspace.hidden = state.mode !== 'herdr';
    },
  };
}
