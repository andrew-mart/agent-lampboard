// @ts-check
// The files and folders pinned beside the session, in the outline under its notes: those pinned to the session first, then its
// desk's, each once, by the name given it — else its own — marked by where it is pinned; a click opens one in the side
// panel, a folder as its files — where 📌 over a file or a folder's files pins it — ✎ names it in the list, its own
// name left as it is, and × unpins it from everywhere it is pinned. + over the list pins a file or folder by its path,
// typed or pasted in, to the desk or to the session — what is on the disk offered under it as it is typed, folder by
// folder; with nothing there it says why. A pin dragged by its row goes to another place in the list (drag-order.js).
import { pinLabel, pinsListed } from '../model/pins.js';
import { h, isEnterMeant } from './dom.js';
import { allowDragging } from './drag-order.js';
import { icon } from './icons.js';
import { keepOrLeave } from './keep-or-leave.js';
import { pinRefusals } from './pins-store.js';

/**
 * @typedef {import('../model/pins.js').SessionPins} SessionPins
 * @typedef {import('../model/pins.js').PinScope} PinScope
 * @typedef {import('../model/pins.js').Pin} Pin
 * @typedef {import('./pins-store.js').PinOutcome} PinOutcome
 */

/** The paths offered under the field at most: a folder's first ones, the rest found by typing on. */
const maxOffers = 30;

/**
 * @param {{ open: (path: string) => void, openFolder: (path: string) => void, unpin: (path: string) => void, pinPath: (scope: PinScope, path: string) => Promise<PinOutcome>, rename: (path: string, name: string) => void, move: (path: string, place: number) => void, pathsOnDisk: (typed: string) => Promise<readonly import('../model/pins.js').PathOffer[]>, iconOf: (name: string) => HTMLElement, startPath: () => string | undefined }} actions
 *   — open: a file shown in the side panel; openFolder: a folder's files shown there; unpin: a file or folder unpinned
 *   from everywhere it is pinned; pinPath: a file or folder pinned by its path, how that went; rename: a pinned one named
 *   in the list, a blank name giving back its own; move: a pin let go at another place — between the pins as listed,
 *   0 before the first; iconOf: a file's icon; startPath: where the path to pin starts — the
 *   session's project folder, ending with its separator; none while the session's folder is not known
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ element: HTMLElement, show: (pins: SessionPins) => void }} — show: the pins as they stand now
 */
export function createPinsView({ open, openFolder, unpin, pinPath, rename, move, pathsOnDisk, iconOf, startPath }, overlays) {
  const count = h('span', { className: 'outline-count' });
  const adding = h('button', { className: 'icon-button pins-add', title: 'Pin a file or folder by its path', attrs: { type: 'button', 'aria-label': 'Pin a file or folder by its path' } }, [icon('plus')]);
  const asking = h('div', { className: 'pins-asking', attrs: { hidden: '' } });
  const list = h('div', { className: 'pins-list' });
  const element = h('section', { className: 'outline-section pins' }, [h('div', { className: 'outline-title' }, [h('span', { text: 'Pinned' }), h('span', { className: 'pins-title-end' }, [count, adding])]), asking, list]);
  /** The pins drawn last: a row named anew is drawn from them. */
  /** @type {SessionPins} */
  let shown = { folder: [], session: [] };
  /** A row being named: the pins coming again wait. */
  let naming = false;
  /** A row being dragged: the pins coming again wait too. */
  let dragging = false;

  /** The path asked for, and where to pin it: To the desk, To this session. */
  const askPath = () => {
    const field = h('input', { className: 'pins-path', attrs: { type: 'text', placeholder: 'The path of a file or folder: D:\\…, /home/…, ~/…', 'aria-label': 'The path of a file or folder to pin', autocomplete: 'off', spellcheck: 'false' } });
    const told = h('div', { className: 'pins-told' });
    // what is on the disk for the path typed: a folder picked goes on into it, a file picked is the path to pin; an
    // answer for what was typed before is dropped
    const offers = h('div', { className: 'pins-offers' });
    let looks = 0;
    const lookOnDisk = () => {
      const turn = ++looks;
      void pathsOnDisk(field.value).then((found) => {
        if (turn === looks) offers.replaceChildren(...found.slice(0, maxOffers).map(offerOf));
      });
    };
    /** @param {import('../model/pins.js').PathOffer} offer */
    const offerOf = (offer) => {
      const made = h('button', { className: `pins-offer ${offer.kind}`, title: offer.path, attrs: { type: 'button' } }, [offer.kind === 'folder' ? icon('folder') : iconOf(offer.name), h('span', { text: offer.name })]);
      // picked, the field keeps the focus: on a phone the keyboard stays up
      made.addEventListener('mousedown', (event) => event.preventDefault());
      made.addEventListener('click', () => {
        field.value = offer.path;
        field.focus();
        if (offer.kind === 'folder') lookOnDisk();
        else offers.replaceChildren();
      });
      return made;
    };
    field.addEventListener('input', lookOnDisk);
    /** @param {PinScope} scope @param {string} words @param {string} title */
    const toward = (scope, words, title) => {
      const made = h('button', { className: `pins-to-${scope}`, text: words, title, attrs: { type: 'button' } });
      made.addEventListener('click', () => void pinTo(scope));
      return made;
    };
    const leaving = h('button', { className: 'icon-button pins-leave', title: 'Pin nothing', attrs: { type: 'button', 'aria-label': 'Pin nothing' } }, [icon('cross')]);
    /** @param {PinScope} scope */
    const pinTo = async (scope) => {
      // a path pasted in may come with spaces, or in quotes, around it
      const path = field.value.trim().replace(/^"(.*)"$/, '$1').trim();
      if (path === '') return;
      told.textContent = '';
      const outcome = await pinPath(scope, path);
      if (outcome === 'pinned') close();
      else told.textContent = pinRefusals[outcome];
    };
    const close = () => overlays.close(asking);
    field.addEventListener('keydown', (event) => {
      if (!isEnterMeant(event)) return;
      event.preventDefault();
      void pinTo('folder');
    });
    leaving.addEventListener('click', close);
    // the path starts at the session's project folder, what is in it offered at once
    const start = startPath();
    if (start !== undefined) {
      field.value = start;
      lookOnDisk();
    }
    asking.replaceChildren(h('div', { className: 'pins-path-row' }, [field, leaving]), offers, h('div', { className: 'pins-choice' }, [toward('folder', 'To the desk', "Pin it on the session's desk: every session at the desk shows it (Enter)"), toward('session', 'To this session', 'Pin it beside this session alone')]), told);
    overlays.open(asking, { opener: adding, closesOn: 'escape', onClose: () => asking.replaceChildren() });
    field.focus();
    // typed on after the folder
    field.setSelectionRange(field.value.length, field.value.length);
  };
  adding.addEventListener('click', () => (asking.hidden ? askPath() : undefined));

  /**
   * The row's name gives way to a field to name the file in the list: Enter or ✓ keeps the name, Esc or ✕ leaves it.
   * @param {HTMLElement} row @param {string} path @param {string | undefined} name — given before
   */
  const startNaming = (row, path, name) => {
    naming = true;
    const fileName = path.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? path;
    const field = h('input', { className: 'pin-name-field', attrs: { type: 'text', placeholder: fileName, 'aria-label': `A name for ${fileName} in the list`, autocomplete: 'off', spellcheck: 'false' } });
    field.value = name ?? '';
    let over = false;
    const leave = () => overlays.close(row);
    const keep = () => {
      if (over) return;
      if (field.value.trim() !== (name ?? '')) rename(path, field.value);
      leave();
    };
    field.addEventListener('keydown', (event) => {
      if (!isEnterMeant(event)) return;
      event.preventDefault();
      keep();
    });
    field.addEventListener('blur', keep);
    row.replaceChildren(field, ...keepOrLeave({ keep, leave, keepTitle: 'Keep the name (Enter)', leaveTitle: 'Leave it as it was (Esc)' }));
    const pencilAnew = () => [...list.querySelectorAll('.pin-row')].find((one) => one.getAttribute('data-path') === path)?.querySelector('.pin-rename');
    overlays.open(row, {
      closesOn: 'escape',
      onClose: () => {
        // the field loses the focus as its row is drawn anew: that keeps nothing more
        over = true;
        naming = false;
        draw();
      },
      openerAnew: pencilAnew,
    });
    field.focus();
  };

  /**
   * @param {Pin} pin — as pinned to the session, else to the project
   * @param {readonly PinScope[]} scopes — where it is pinned
   */
  const pinRow = (pin, scopes) => {
    const label = pinLabel(pin);
    const where = scopes.map((scope) => (scope === 'session' ? 'session' : 'desk')).join(' · ');
    const folder = pin.kind === 'folder';
    const mark = folder ? icon('folder') : iconOf(pin.path.split(/[\\/]/).pop() ?? pin.path);
    const opening = h('button', { className: 'pin-open', title: `${pin.path} — pinned to the ${where}`, attrs: { type: 'button' } }, [mark, h('span', { className: 'pin-name', text: label }), h('span', { className: 'pin-scope', text: where })]);
    const renaming = h('button', { className: 'icon-button pin-rename', title: `Name it in the list — the ${folder ? 'folder' : 'file'} keeps its name`, attrs: { type: 'button', 'aria-label': `Name ${label} in the list` } }, [icon('edit')]);
    const removing = h('button', { className: 'icon-button pin-remove', title: `Unpin the ${folder ? 'folder' : 'file'}`, attrs: { type: 'button', 'aria-label': `Unpin ${label}` } }, [icon('cross')]);
    const row = h('div', { className: folder ? 'pin-row folder' : 'pin-row', attrs: { 'data-path': pin.path } }, [opening, renaming, removing]);
    opening.addEventListener('click', () => (folder ? openFolder(pin.path) : open(pin.path)));
    renaming.addEventListener('click', () => startNaming(row, pin.path, pin.name));
    removing.addEventListener('click', () => unpin(pin.path));
    return row;
  };

  const draw = () => {
    const listed = pinsListed(shown);
    count.textContent = listed.length === 0 ? '' : String(listed.length);
    list.replaceChildren(...(listed.length === 0 ? [h('div', { className: 'outline-empty pins-empty', text: 'Files and folders kept at hand: + pins one by its path, 📌 in the side panel pins the file or folder shown.' })] : listed.map(({ pin, scopes }) => pinRow(pin, scopes))));
  };

  // a pin dragged by its row — a mouse moved past a few pixels, a finger resting on it a moment — to another place: there
  // at once, then told; let go where it was, the list drawn as it was
  allowDragging(list, {
    items: () => [...list.querySelectorAll('.pin-row')].filter((row) => row instanceof window.HTMLElement),
    idOf: (row) => row.dataset.path,
    axis: 'y',
    grip: undefined,
    scroller: list,
    canStart: () => !naming,
    onStart: () => {
      dragging = true;
    },
    onDrop: (path, place) => {
      dragging = false;
      move(path, place);
    },
    onCancel: () => {
      dragging = false;
      draw();
    },
  });

  draw();
  return {
    element,
    show(pins) {
      shown = pins;
      if (!naming && !dragging) draw();
    },
  };
}
