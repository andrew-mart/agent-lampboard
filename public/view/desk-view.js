// @ts-check
// The session's desk over its notes (model/desks.js): its name; pressed, the desks around — the session's marked — one
// picked taken up; a desk made anew by its name; the session's desk moved to another folder typed, the folders on the
// disk offered as it is typed, folder by folder. What was refused is told under them; Esc puts them away. Of a desk that
// cannot be read it is told why, and what becomes of what is written meanwhile.
import { deskRefusals } from '../model/desks.js';
import { h, isEnterMeant } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/desks.js').DeskState} DeskState
 * @typedef {import('../model/desks.js').DeskRef} DeskRef
 * @typedef {import('../model/desks.js').DeskChange} DeskChange
 * @typedef {import('../model/desks.js').DeskRefusal} DeskRefusal
 * @typedef {import('../model/pins.js').PathOffer} PathOffer
 */

/**
 * @param {{ change: (what: DeskChange) => Promise<DeskRefusal | undefined>, foldersOnDisk: (typed: string) => Promise<readonly PathOffer[]> }} parts
 *   — change: another desk taken up, one made, the desk moved — or why not; the desk after it comes by show;
 *   foldersOnDisk: what is on the disk for a path typed
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ label: HTMLButtonElement, panel: HTMLElement, trouble: HTMLElement, show: (state: DeskState) => void }} — label: for the
 *   notes' title; panel: under it; trouble: where the notes would stand, hidden but for a desk that cannot be read; show: the
 *   desk as it is now
 */
export function createDeskView({ change, foldersOnDisk }, overlays) {
  const name = h('span', { className: 'desk-label-name' });
  const label = h('button', { className: 'desk-label', attrs: { type: 'button', 'aria-expanded': 'false' } }, [icon('desk'), name]);
  const list = h('div', { className: 'desk-list' });
  const newName = h('input', { className: 'desk-new-name', attrs: { type: 'text', placeholder: 'A new desk: its name, Enter', 'aria-label': 'Name of a new desk', autocomplete: 'off', spellcheck: 'false' } });
  const moveFolder = h('input', { className: 'desk-move-folder', attrs: { type: 'text', placeholder: 'Move this desk to a folder: its path, Enter', 'aria-label': 'Folder to move this desk to', autocomplete: 'off', spellcheck: 'false' } });
  const offers = h('div', { className: 'desk-offers' });
  const told = h('div', { className: 'desk-told', attrs: { role: 'status' } });
  const panel = h('div', { className: 'desk-panel', attrs: { hidden: '' } }, [list, newName, moveFolder, offers, told]);
  const trouble = h('div', { className: 'desk-trouble', attrs: { role: 'status', hidden: '' } });
  /** @type {DeskState} */
  let shown = { current: undefined, offered: [] };
  /** The panel as it was opened last. @type {import('./overlays.js').OpenOverlay | undefined} */
  let within;
  let sending = false;
  let looks = 0;

  /** @param {DeskRef} desk */
  const rowOf = (desk) => {
    const current = desk.path === shown.current?.path;
    const row = h('button', { className: 'desk-row', title: desk.trouble ?? desk.path, attrs: { type: 'button', 'aria-current': String(current) } }, [
      h('span', { className: 'desk-row-name' }, nameInList(desk)),
      h('span', { className: 'desk-row-folder', text: folderLabel(desk.folder) }),
    ]);
    row.addEventListener('click', () => {
      if (desk.trouble !== undefined) told.textContent = desk.trouble;
      else if (!current) void send({ action: 'choose', path: desk.path });
    });
    return row;
  };
  const draw = () => {
    const current = shown.current;
    name.textContent = current === undefined ? 'No desk yet' : current.name;
    label.title = current === undefined ? "The first note or file pinned makes this session's desk, in the folder it started in" : `This session's desk, in ${current.folder} — press for the others`;
    list.replaceChildren(...shown.offered.map(rowOf));
    moveFolder.hidden = current === undefined;
    trouble.hidden = current?.trouble === undefined;
    if (current?.trouble !== undefined) trouble.replaceChildren(...unread(current.name, current.trouble));
  };
  /** @param {DeskChange} what */
  const send = async (what) => {
    if (sending || within === undefined) return;
    const asked = within;
    sending = true;
    told.textContent = '';
    const refusal = await change(what);
    sending = false;
    // left meanwhile, there is no one to tell; opened again, what is typed there was typed since
    if (!asked.isOpen()) return;
    if (refusal !== undefined) {
      told.textContent = deskRefusals[refusal];
      return;
    }
    newName.value = '';
    moveFolder.value = '';
    asked.close();
  };
  /** what is on the disk for the folder typed: a folder picked goes into the field, and on into it */
  const lookOnDisk = () => {
    const turn = ++looks;
    void foldersOnDisk(moveFolder.value).then((found) => {
      if (turn !== looks) return;
      offers.replaceChildren(
        ...found
          .filter((offer) => offer.kind === 'folder')
          .map((offer) => {
            const made = h('button', { className: 'desk-offer', title: offer.path, attrs: { type: 'button' } }, [icon('folder'), h('span', { text: offer.name })]);
            made.addEventListener('mousedown', (event) => event.preventDefault());
            made.addEventListener('click', () => {
              moveFolder.value = offer.path;
              moveFolder.focus();
              lookOnDisk();
            });
            return made;
          }),
      );
    });
  };

  label.addEventListener('click', () => {
    if (!panel.hidden) return overlays.close(panel);
    draw();
    within = overlays.open(panel, {
      opener: label,
      // under the notes' title, not over anything: it stays while its user works elsewhere on the page
      closesOn: 'escape',
      onClose: () => {
        told.textContent = '';
        offers.replaceChildren();
      },
    });
  });
  newName.addEventListener('keydown', (event) => {
    if (!isEnterMeant(event) || newName.value.trim() === '') return;
    event.preventDefault();
    void send({ action: 'create', name: newName.value.trim() });
  });
  moveFolder.addEventListener('input', lookOnDisk);
  moveFolder.addEventListener('keydown', (event) => {
    // a path pasted in may come in quotes
    const folder = moveFolder.value.trim().replace(/^"(.*)"$/, '$1').trim();
    if (!isEnterMeant(event) || folder === '') return;
    event.preventDefault();
    void send({ action: 'move', path: shown.current?.path, folder });
  });
  return {
    label,
    panel,
    trouble,
    show(state) {
      shown = state;
      draw();
    },
  };
}

/** A desk's name as a list of desks has it: one that cannot be read is marked. @param {DeskRef} desk @returns {(Node | string)[]} */
export function nameInList({ name, trouble }) {
  return trouble === undefined ? [name] : [icon('alert'), name];
}

/** What is told of a desk that cannot be read. @param {string} name @param {string} why — in the words of the viewer */
function unread(name, why) {
  return [
    h('strong', {}, [icon('alert'), `The desk ${name} cannot be read`]),
    h('div', { className: 'desk-trouble-why', text: why }),
    h('div', { text: 'Nothing in its file was changed. Notes written and files pinned meanwhile wait here, and go there once it can be read.' }),
  ];
}

/**
 * A desk's folder as the list names it: its last two parts — the whole path on hover.
 * @param {string} folder
 * @returns {string}
 */
function folderLabel(folder) {
  return folder.split(/[\\/]/).filter((part) => part !== '').slice(-2).join('/');
}
