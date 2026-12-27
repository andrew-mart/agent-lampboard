// @ts-check
// The form of a new workspace: the folder it opens in, its name, which follows the folder until another is typed, and what
// it starts with.
import { systemFolder, workspaceNameOf } from '../model/folders.js';
import { h, isEnterMeant } from './dom.js';
import { folderExample, offerFolders } from './folder-offers.js';
import { iconButton } from './icon-button.js';
import { startButtons } from './start-buttons.js';

/** @typedef {import('../model/herdr-commands.js').TabStart} TabStart */

/** Why a workspace was not opened. */
/** @type {Readonly<Record<Extract<import('../model/herdr-commands.js').NewWorkspace, { ok: false }>['error'], string>>} */
const refusals = {
  empty: 'Name the workspace.',
  'no-folder': 'There is no such folder.',
  'not-created': 'The folder could not be made.',
  failed: 'herdr did not open the workspace.',
};

/**
 * @param {object} parts
 * @param {HTMLElement} parts.within - what the form is to stand in, open over the page (overlays.js): closed once the
 *   workspace is opened, or by Cancel
 * @param {Parameters<typeof startButtons>[0]} parts.installed
 * @param {import('../model/herdr-commands.js').CarryOut} parts.carryOut
 * @param {import('./folder-offers.js').Folders} parts.folders
 * @param {import('./page-address.js').PageAddress['willLead']} parts.willLead - to the workspace's first pane
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ element: HTMLElement, focus: () => void }}
 */
export function createNewWorkspaceForm({ within, installed, carryOut, folders, willLead }, overlays) {
  const name = h('input', { className: 'herdr-new-name', attrs: { type: 'text', maxlength: '60', placeholder: 'Name', 'aria-label': 'Name of the new workspace' } });
  const folder = h('input', { className: 'herdr-new-folder', attrs: { type: 'text', placeholder: folderExample(folders.separator()), spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Folder of the new workspace' } });
  // no name given — or only the one the folder gave — follows the folder chosen
  let fromFolder = '';
  const followFolder = () => {
    if (name.value !== '' && name.value !== fromFolder) return;
    fromFolder = workspaceNameOf(folder.value);
    name.value = fromFolder;
  };
  const error = h('div', { className: 'herdr-new-error', attrs: { role: 'alert' } });
  // a folder that is not there: offered to be made, the workspace opened there as it was asked for
  const create = h('button', { className: 'herdr-new-create', text: 'Create the folder', attrs: { type: 'button', hidden: '' } });
  /** What was to start in the workspace refused for its folder: the same starts once the folder is made. */
  /** @type {TabStart} */
  let refusedStart = 'shell';
  const choices = offerFolders(folders, folder, () => {
    followFolder();
    // the offer was for the folder typed before
    create.hidden = true;
  });
  let isSending = false;
  /** @param {TabStart} start @param {{ createsFolder: boolean }} how — whether its folder is made when it is not there */
  const submit = async (start, { createsFolder }) => {
    if (isSending) return;
    isSending = true;
    element.classList.add('sending');
    error.textContent = '';
    create.hidden = true;
    const written = systemFolder(folder.value, folders.separator());
    const lead = willLead(element);
    const outcome = await carryOut('createWorkspace', { label: name.value, folder: written, start, create: createsFolder });
    isSending = false;
    element.classList.remove('sending');
    if (outcome.ok) folders.remember(written);
    // left meanwhile, there is no one to tell, nor to lead there
    if (!element.isConnected) return;
    if (outcome.ok) {
      lead(outcome.target);
      overlays.close(within);
      return;
    }
    error.textContent = refusals[outcome.error];
    if (outcome.error === 'no-folder') {
      refusedStart = start;
      create.hidden = false;
    }
    (outcome.error === 'empty' ? name : folder).focus();
  };
  create.addEventListener('click', () => void submit(refusedStart, { createsFolder: true }));
  const starts = startButtons(installed, 'herdr-new', (start) => void submit(start, { createsFolder: false }));
  const cancel = iconButton('herdr-new-cancel', 'cross', 'Cancel (Esc)');
  cancel.addEventListener('click', () => overlays.close(within));
  // the folder first: the name follows it
  const element = h('div', { className: 'herdr-new-workspace' }, [folder, choices, name, h('div', { className: 'herdr-new-actions' }, [...starts, cancel]), error, create]);
  // Enter starts Claude Code there
  element.addEventListener('keydown', (event) => {
    if (isEnterMeant(event) && event.target instanceof window.HTMLInputElement) void submit('claude', { createsFolder: false });
  });
  return { element, focus: () => folder.focus() };
}
