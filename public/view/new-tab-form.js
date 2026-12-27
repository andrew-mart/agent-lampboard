// @ts-check
// The form of a new tab beside the open one: its name, with an icon of its own, the folder it opens in, and what it starts
// with.
import { systemFolder } from '../model/folders.js';
import { iconsAtHand } from '../model/recent-icons.js';
import { labelWithIcon, tabIcons } from '../model/tab-icon.js';
import { h } from './dom.js';
import { folderExample, offerFolders } from './folder-offers.js';
import { drawnButton, iconButton } from './icon-button.js';
import { createIconPicker } from './icon-picker.js';
import { icon } from './icons.js';
import { underButton } from './placing.js';
import { startButtons } from './start-buttons.js';

/**
 * @param {object} parts
 * @param {HTMLElement} parts.within - what the form is to stand in, open over the page (overlays.js): closed once the tab is
 *   opened, or by Cancel
 * @param {import('../model/herdr.js').HerdrTab} parts.beside - the open tab
 * @param {Parameters<typeof startButtons>[0]} parts.installed
 * @param {import('../model/herdr-commands.js').CarryOut} parts.carryOut
 * @param {import('./folder-offers.js').Folders} parts.folders
 * @param {readonly string[]} parts.recentIcons - those picked last, the latest first
 * @param {(target: string) => void} parts.open - goes to a page address: the new tab's
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ element: HTMLElement, focus: () => void }}
 */
export function createNewTabForm({ within, beside, installed, carryOut, folders, recentIcons, open }, overlays) {
  const name = h('input', { className: 'herdr-tab-name herdr-tab-new-name', attrs: { type: 'text', maxlength: '60', placeholder: 'New tab name', 'aria-label': 'Name of the new tab' } });
  const picker = createIconPicker(undefined, name, { icons: iconsAtHand(recentIcons, tabIcons), title: 'Icon of the tab', withLucide: false }, overlays);
  const folder = createFolderChoice({ beside: beside.folder, folders, onDropped: () => name.focus(), onEnter: () => void add('claude') }, overlays);
  const cancel = iconButton('herdr-tab-new-cancel', 'cross', 'Cancel (Esc)');
  const message = h('span', { className: 'herdr-tab-new-failed', attrs: { hidden: '' } });
  const element = h('span', { className: 'herdr-tab-confirm' }, [
    picker.element,
    name,
    folder.button,
    ...startButtons(installed, 'herdr-tab-new', (start) => void add(start)),
    cancel,
    message,
  ]);
  let isSending = false;
  /** @param {boolean} now — while herdr opens the tab a click elsewhere leaves the form open: it may tell why not */
  const markSending = (now) => {
    isSending = now;
    for (const button of element.querySelectorAll('button')) button.disabled = now;
    overlays.open(within, { closesOn: now ? 'escape' : 'click' });
  };
  /** @param {import('../model/herdr-commands.js').TabStart} start */
  const add = async (start) => {
    if (isSending) return;
    // a start pressed with the folder's box open takes the folder in it
    folder.close();
    markSending(true);
    const label = labelWithIcon(picker.icon(), name.value.replace(/\s+/g, ' '));
    const typed = folder.typed();
    const written = typed === undefined ? undefined : systemFolder(typed, folders.separator());
    const outcome = await carryOut('createTab', { tab: beside.id, start, label: label === '' ? undefined : label, folder: written });
    if (outcome.ok) {
      if (written !== undefined) folders.remember(written);
      overlays.close(within);
      open(outcome.target);
      return;
    }
    // left meanwhile, there is no one to tell
    if (!element.isConnected) return;
    markSending(false);
    message.hidden = false;
    message.textContent = outcome.error === 'no-folder' ? `No folder ${typed ?? ''}` : 'herdr did not open a tab.';
  };
  name.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void add('claude');
  });
  cancel.addEventListener('click', () => overlays.close(within));
  return { element, focus: () => name.focus() };
}

/**
 * The button of the folder a new tab opens in — the open tab's until another is typed — and the box it opens under it, over
 * the page, with the folders to pick from under that, as for a new workspace. Escape drops what was typed; put away any
 * other way, the folder in the box is kept.
 * @param {object} parts
 * @param {string | undefined} parts.beside - the open tab's
 * @param {import('./folder-offers.js').Folders} parts.folders
 * @param {() => void} parts.onDropped
 * @param {() => void} parts.onEnter - pressed in the box
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ button: HTMLButtonElement, typed: () => string | undefined, close: () => void }} — typed: none for the open tab's
 */
function createFolderChoice({ beside, folders, onDropped, onEnter }, overlays) {
  /** @type {string | undefined} */
  let typed;
  /** The box and its list while they are open. */
  /** @type {HTMLElement | undefined} */
  let opened;
  const button = drawnButton('herdr-tab-new-folder', icon('folder'), 'Folder');
  const show = () => {
    const label = typed === undefined ? `Opens in the open tab's folder${beside === undefined ? '' : `, ${beside}`}: another from here` : `Opens in ${typed}`;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(typed !== undefined));
  };
  /** @param {string} folder — the box left as it opened, or emptied, is the open tab's */
  const keep = (folder) => {
    typed = folder === '' || folder === beside ? undefined : folder;
    show();
  };
  const openBox = () => {
    const box = h('input', { className: 'herdr-tab-folder-box', attrs: { type: 'text', placeholder: folderExample(folders.separator()), spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Folder of the new tab' } });
    box.value = typed ?? beside ?? '';
    box.addEventListener('keydown', (event) => {
      // the keys typed in it are not the page's, but for Escape: it is the page that has this box closed (overlays.js)
      if (event.key !== 'Escape') event.stopPropagation();
      if (event.key !== 'Enter') return;
      event.preventDefault();
      onEnter();
    });
    opened = h('div', { className: 'herdr-tab-folder' }, [box, offerFolders(folders, box, () => undefined)]);
    overlays.open(opened, {
      ...underButton(button),
      onClose: (by) => {
        opened = undefined;
        if (by === 'escape') onDropped();
        else keep(box.value.trim());
      },
    });
    box.focus();
    box.select();
  };
  const close = () => {
    if (opened !== undefined) overlays.close(opened);
  };
  button.addEventListener('click', () => (opened === undefined ? openBox() : close()));
  show();
  return { button, typed: () => typed, close };
}
