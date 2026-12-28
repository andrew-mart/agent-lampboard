// @ts-check
// The icons a tab or a workspace is marked with, to pick from: the emoji at hand, every emoji there is, Lucide's icons.
import { iconColors, iconValue, parseIcon, searchIcons } from '../model/icon-choice.js';
import { isRecord } from '../model/narrow.js';
import { iconsAtHand } from '../model/recent-icons.js';
import { tabIcons, workspaceIcons } from '../model/tab-icon.js';
import { h } from './dom.js';
import { iconButton } from './icon-button.js';
import { lucideIcon, putAllLucideIcons } from './lucide.js';
import { underButton } from './placing.js';

/**
 * What is known of the icons to pick from, as they are opened.
 * @typedef {object} Icons
 * @property {readonly string[]} recent — those put on tabs and workspaces last, the latest first
 * @property {() => Promise<Readonly<Record<string, readonly string[]>>>} lucideTags — the words each of Lucide's is found by
 */

/**
 * An icon picked, as kept (model/icon-choice.js); undefined: no icon.
 * @typedef {{ icon: string | undefined }} Picked
 */

/**
 * What an icon is picked from. A tab's is an emoji, which its name in herdr holds; a workspace's may be one of Lucide's too,
 * which the viewer keeps.
 * @typedef {object} Choice
 * @property {string} title — of the button beside a name's box that opens it
 * @property {readonly string[]} emoji — those at hand
 * @property {Icons['lucideTags'] | undefined} lucideTags
 */

/** @param {Icons} icons @returns {Choice} */
export const forTab = ({ recent }) => ({ title: 'Icon of the tab', emoji: iconsAtHand(recent, tabIcons), lucideTags: undefined });

/** @param {Icons} icons @returns {Choice} */
export const forWorkspace = ({ recent, lucideTags }) => ({ title: 'Icon of the workspace', emoji: iconsAtHand(recent, workspaceIcons), lucideTags });

/** How tall the icon picker grows with all it holds: placed where there is room for it. */
const pickerHeight = 480;
/** Every emoji to pick an icon from (emoji-picker-element), from the viewer itself (server/page-files.js: vendor). */
const everyEmoji = { picker: new URL('../vendor/emoji-picker/picker.js', import.meta.url).href, data: new URL('../vendor/emoji-picker/data.json', import.meta.url).href };

/**
 * What a tab's or a workspace's icon is picked from: the usual emoji at hand, ✕ for none, and every emoji, found by its
 * name or among its kind, the latest picked first — as md-keeper picks them — loaded the first time it opens; out of the
 * viewer's reach, the ones at hand only. A workspace's icon may be one of Lucide's too — a tab of its own beside the
 * emoji: found by name or by its words, in a colour of the palette, or the workspace's own.
 * @param {Choice} choice
 * @param {(icon: string | undefined) => void} onChoose — what an icon picked does; none: no icon
 * @param {import('./overlays.js').Overlays} overlays
 */
function createIconPalette({ emoji, lucideTags }, onChoose, overlays) {
  const atHand = h('span', { className: 'herdr-icon-at-hand' });
  const every = h('span', { className: 'herdr-icon-every' });
  const lucidePane = h('span', { className: 'herdr-icon-lucide', attrs: { hidden: '' } });
  /** @param {'emoji' | 'icons'} which @param {string} label */
  const tab = (which, label) => h('button', { className: 'herdr-icon-tab', text: label, attrs: { type: 'button', 'data-tab': which, 'aria-pressed': String(which === 'emoji') } });
  const tabs = lucideTags === undefined ? [] : [tab('emoji', 'Emoji'), tab('icons', 'Icons')];
  const palette = h('span', { className: 'herdr-icon-palette', attrs: { hidden: '' } }, [atHand, ...(tabs.length === 0 ? [] : [h('span', { className: 'herdr-icon-tabs' }, tabs)]), every, lucidePane]);
  atHand.append(
    ...emoji.map((one) => {
      const made = h('button', { text: one, attrs: { type: 'button' } });
      made.addEventListener('click', () => onChoose(one));
      return made;
    }),
    (() => {
      const none = iconButton('herdr-icon-none', 'cross', 'No icon');
      none.addEventListener('click', () => onChoose(undefined));
      return none;
    })(),
  );
  /** @type {Promise<void> | undefined} */
  let loadingEmoji;
  const loadEvery = () => {
    loadingEmoji ??= import(everyEmoji.picker).then(
      () => {
        const picker = document.createElement('emoji-picker');
        picker.setAttribute('data-source', everyEmoji.data);
        picker.addEventListener('emoji-click', (event) => {
          const detail = event instanceof window.CustomEvent ? event.detail : undefined;
          if (isRecord(detail) && typeof detail.unicode === 'string') onChoose(detail.unicode);
        });
        every.replaceChildren(picker);
        paint();
      },
      () => undefined, // out of the viewer's reach: the ones at hand only
    );
  };
  /** Lucide's icons, built the first time their tab opens; found by name and words; in the colour picked. */
  /** @type {Promise<void> | undefined} */
  let loadingIcons;
  /** @type {(typeof iconColors)[number] | undefined} */
  let color;
  const loadIcons = () => {
    if (lucideTags === undefined) return Promise.resolve();
    // the whole set in one file before the grid draws it: else each icon of it would be asked for on its own
    loadingIcons ??= Promise.all([lucideTags(), putAllLucideIcons()]).then(
      ([tags]) => {
        const search = h('input', { className: 'herdr-icon-search', attrs: { type: 'search', placeholder: 'Search icons — finance, chart…', 'aria-label': 'Search icons', spellcheck: 'false', autocomplete: 'off' } });
        const grid = h('span', { className: 'herdr-icon-grid' });
        const buttons = new Map(
          Object.keys(tags).map((name) => {
            const made = h('button', { title: name, attrs: { type: 'button', 'data-name': name } }, [lucideIcon(name, color)]);
            made.addEventListener('click', () => onChoose(iconValue({ kind: 'lucide', name, color })));
            return [name, made];
          }),
        );
        grid.append(...buttons.values());
        const own = h('button', { className: 'herdr-icon-color own', title: "The workspace's colour", attrs: { type: 'button', 'aria-pressed': 'true' } });
        const swatches = [own, ...iconColors.map((key) => h('button', { className: 'herdr-icon-color', title: key, attrs: { type: 'button', 'data-color': key, 'aria-pressed': 'false' } }))];
        for (const swatch of swatches) {
          swatch.addEventListener('click', () => {
            const key = iconColors.find((one) => one === swatch.getAttribute('data-color'));
            color = key;
            for (const other of swatches) other.setAttribute('aria-pressed', String(other === swatch));
            for (const drawn of grid.querySelectorAll('svg.lucide-icon')) {
              if (key === undefined) drawn.removeAttribute('data-color');
              else drawn.setAttribute('data-color', key);
            }
          });
        }
        // the ones found, the nearest first; the others hidden
        search.addEventListener('input', () => {
          const found = searchIcons(tags, search.value);
          const shown = new Set(found);
          for (const [name, made] of buttons) made.hidden = !shown.has(name);
          grid.append(...found.flatMap((name) => buttons.get(name) ?? []));
        });
        lucidePane.replaceChildren(search, h('span', { className: 'herdr-icon-colors' }, swatches), grid);
      },
      () => undefined, // out of the viewer's reach: no icons of Lucide's
    );
    return loadingIcons;
  };
  for (const made of tabs) {
    made.addEventListener('click', () => {
      const icons = made.getAttribute('data-tab') === 'icons';
      for (const other of tabs) other.setAttribute('aria-pressed', String(other === made));
      every.hidden = icons;
      lucidePane.hidden = !icons;
      if (icons) void loadIcons();
    });
  }
  /** Every emoji in the page's theme: the picker's own colours otherwise follow the system's. */
  const paint = () => {
    const dark = document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    for (const picker of every.children) {
      picker.classList.toggle('dark', dark);
      picker.classList.toggle('light', !dark);
    }
  };
  // the focus stays in the name's box, for the name to be typed on
  atHand.addEventListener('mousedown', (event) => event.preventDefault());
  return {
    element: palette,
    /**
     * Opens at the button pressed for it: under it, or over it where there is more room.
     * @param {HTMLElement} from
     * @param {Pick<import('./overlays.js').Opening, 'closesOn' | 'onClose'>} how
     */
    open(from, how) {
      overlays.open(palette, { ...how, ...underButton(from, { tall: pickerHeight }) });
      paint();
      loadEvery();
    },
  };
}

/**
 * The button that picks a tab's or a workspace's icon as it is named — an emoji kept ahead of its name — and the icons
 * it opens under it (createIconPalette). The focus stays in the name's box, or comes back to it, but while the icons are
 * searched.
 * @param {string | undefined} initial — as kept (model/icon-choice.js)
 * @param {HTMLElement} nameBox
 * @param {Choice} choice
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ element: HTMLElement, icon: () => string | undefined, picked: () => Picked | undefined }} — icon: the one it
 *   has now; picked: the one picked, none until then
 */
export function createIconPicker(initial, nameBox, choice, overlays) {
  /** @type {Picked | undefined} */
  let picked;
  const button = h('button', { className: 'herdr-tab-icon', title: choice.title, attrs: { type: 'button', 'aria-label': choice.title } });
  const now = () => (picked === undefined ? initial : picked.icon);
  const show = () => {
    const icon = now();
    const shown = icon === undefined ? undefined : parseIcon(icon);
    button.replaceChildren(shown === undefined ? '☺' : shown.kind === 'emoji' ? shown.emoji : lucideIcon(shown.name, shown.color));
    button.classList.toggle('empty', icon === undefined);
  };
  const palette = createIconPalette(choice, (icon) => {
    picked = { icon };
    show();
    overlays.close(palette.element);
    nameBox.focus();
  }, overlays);
  const element = h('span', { className: 'herdr-icon-picker' }, [button, palette.element]);
  button.addEventListener('click', () => {
    if (palette.element.hidden) palette.open(button, { closesOn: 'click' });
    else overlays.close(palette.element);
    nameBox.focus();
  });
  button.addEventListener('mousedown', (event) => event.preventDefault());
  show();
  return { element, icon: now, picked: () => picked };
}

/**
 * Opens a workspace's or a tab's icons to pick from at what they are opened by, over the page, the keys going to them.
 * @param {Choice} choice
 * @param {object} how
 * @param {HTMLElement} how.from
 * @param {string} how.hue - the workspace's: Lucide's icons are drawn in it, as its row has it
 * @param {(icon: string | undefined) => void} how.onChoose
 * @param {(by: import('./overlays.js').ClosedBy) => void} how.onAway - put away, nothing picked
 * @param {import('./overlays.js').Overlays} overlays
 */
export function openIconPalette(choice, { from, hue, onChoose, onAway }, overlays) {
  const palette = createIconPalette(choice, (chosen) => {
    overlays.close(palette.element);
    onChoose(chosen);
  }, overlays);
  palette.element.style.setProperty('--workspace-hue', hue);
  palette.element.tabIndex = -1;
  palette.open(from, {
    closesOn: 'click',
    onClose: (by) => {
      if (by !== 'view') onAway(by);
    },
  });
  palette.element.focus();
}
