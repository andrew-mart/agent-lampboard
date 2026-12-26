// @ts-check
// A file or folder opened by its path, over the page, from a button in the sidebar's head — there when the viewer was
// given folders for it (--browse). The path is typed or pasted in; under it is what it may go on to: the folders given,
// then what is in the folder it has come to. A click goes on into a folder and opens a file, a button goes back up; ↓ and ↑
// mark an offer for Enter to take, Tab completes the path by it — or by the first — and Enter with none marked, as Open
// does, opens what the path leads to: a file at the line after it, a folder with its files. What does not open says why.
import { folderOver, offersFrom, pathAsked } from '../model/browse.js';
import { pathOffers } from '../model/pins.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/browse.js').Browsed} Browsed
 * @typedef {import('../model/pins.js').PathOffer} PathOffer
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 */

/** The offers drawn at most: of a folder of very many its first ones, the rest found by typing on. */
const mostOffers = 200;

/** Why a path does not open, by what the viewer says of it — and the folders it was given. */
/** @type {Readonly<Record<import('../model/browse.js').BrowseRefusal, (given: readonly string[]) => string>>} */
const refusals = {
  'not-absolute': () => 'Type a whole path: from a drive, from / or from ~/.',
  outside: (given) => `Only what is in ${given.join(' or ')} opens here.`,
  'not-found': () => 'Nothing there: no file or folder.',
  'no-access': () => 'The viewer may not read it.',
  'computer-away': () => 'The computer it is on does not answer.',
};

/**
 * @param {{ folders: Promise<readonly string[]>, foldersElsewhere: Promise<readonly string[]>, look: (path: string) => Promise<Browsed | undefined>, openFile: (target: FileTarget) => void, openFolder: (path: string) => void, iconOf: import('./file-icons.js').IconOf, byTouch: () => boolean }} parts
 *   — folders: those the viewer was given, their whole paths; foldersElsewhere: those the viewers on other computers were,
 *   told once they answer; look: what the viewer says is at a path, none when it does not answer; openFile, openFolder:
 *   shown in the side panel; byTouch: whether the page is used by a finger — its keyboard then comes up only once the
 *   field is pressed, leaving the screen to what is offered
 * @returns {{ button: HTMLButtonElement, element: HTMLElement }} — button: for the sidebar's head; element: for the
 *   page's body
 */
export function createPathOpener({ folders, foldersElsewhere, look, openFile, openFolder, iconOf, byTouch }) {
  const button = h('button', { className: 'icon-button path-opener-button', title: 'Open a file or folder by its path', attrs: { type: 'button', 'aria-label': 'Open a file or folder by its path', hidden: '' } }, [icon('folder-search')]);
  const field = h('input', { className: 'path-opener-field', attrs: { type: 'text', placeholder: 'The path of a file or folder', 'aria-label': 'The path of a file or folder', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go' } });
  const up = h('button', { className: 'icon-button path-opener-up', title: 'Up one folder', attrs: { type: 'button', 'aria-label': 'Up one folder' } }, [icon('folder-up')]);
  const opening = h('button', { className: 'path-opener-open', text: 'Open', title: 'Open the file, or the folder with its files (Enter)', attrs: { type: 'button' } });
  const closing = h('button', { className: 'icon-button path-opener-close', title: 'Close (Esc)', attrs: { type: 'button', 'aria-label': 'Close' } }, [icon('cross')]);
  const told = h('div', { className: 'path-opener-told', attrs: { role: 'status' } });
  const list = h('div', { className: 'path-opener-offers', attrs: { role: 'listbox', 'aria-label': 'What is there' } });
  const panel = h('div', { className: 'path-opener', attrs: { role: 'dialog', 'aria-label': 'Open a file or folder' } }, [h('div', { className: 'path-opener-row' }, [up, field, opening, closing]), told, list]);
  const element = h('div', { className: 'path-opener-layer', attrs: { hidden: '' } }, [panel]);

  /** @type {readonly string[]} */
  let given = [];
  /** @param {readonly string[]} known */
  const give = (known) => {
    given = [...given, ...known];
    button.hidden = given.length === 0;
  };
  // the viewer's own at once: the others' may be long in coming, or not come
  void folders.then(give);
  void foldersElsewhere.then(give);
  /** What the path typed may go on to, as offered, and which of it the keys have marked; none while it is on its way. */
  /** @type {{ offers: readonly PathOffer[], marked: number | undefined } | undefined} */
  let shown;
  /** What was asked for last: an answer that comes after something else was, or once it is put away, is dropped. */
  let turn = 0;
  /** The folder typed in last and what the viewer says of it: typed on in, it is not asked about again. */
  /** @type {{ folder: string, reply: Promise<Browsed | undefined> } | undefined} */
  let listed;

  /** Why a path does not open; nothing for one that does. @param {Browsed | undefined} found */
  const tell = (found) => {
    told.textContent = found === undefined ? 'The viewer did not answer.' : found.ok ? '' : refusals[found.error](given);
  };
  /** @param {readonly PathOffer[]} all */
  const draw = (all) => {
    const offers = all.slice(0, mostOffers);
    shown = { offers, marked: undefined };
    list.replaceChildren(...offers.map(rowOf), ...(all.length > offers.length ? [h('div', { className: 'path-opener-more', text: `${all.length - offers.length} more: type on to get to them` })] : []));
    list.scrollTop = 0;
  };
  /** @param {PathOffer} offer */
  const rowOf = (offer) => {
    const row = h('button', { className: 'path-offer', title: offer.path, attrs: { type: 'button', role: 'option', 'aria-selected': 'false', tabindex: '-1' } }, [iconOf(offer.name, offer.kind, false), h('span', { text: offer.name })]);
    row.addEventListener('mousedown', keepFocus);
    row.addEventListener('click', () => choose(offer));
    return row;
  };
  /** The mark moved on among the offers, round past either end. @param {1 | -1} step */
  const markNext = (step) => {
    if (shown === undefined || shown.offers.length === 0) return;
    const { offers, marked } = shown;
    const next = marked === undefined ? (step === 1 ? 0 : offers.length - 1) : (marked + step + offers.length) % offers.length;
    shown = { offers, marked: next };
    for (const [at, row] of [...list.querySelectorAll('.path-offer')].entries()) {
      row.classList.toggle('marked', at === next);
      row.setAttribute('aria-selected', String(at === next));
      if (at === next) row.scrollIntoView?.({ block: 'nearest' });
    }
  };

  /** @param {string} folder — as typed */
  const replyOn = (folder) => {
    if (listed?.folder !== folder) listed = { folder, reply: look(folder) };
    return listed.reply;
  };
  /** What the path typed may go on to, offered. */
  const offerOn = async () => {
    const asked = ++turn;
    up.disabled = field.value === '';
    const from = offersFrom(field.value, given);
    if (from.kind === 'given') {
      told.textContent = '';
      draw(from.offers);
      return;
    }
    shown = undefined;
    const found = await replyOn(from.where.folder);
    if (asked !== turn) return;
    // unanswered, it is asked about again
    if (found === undefined) listed = undefined;
    tell(found);
    draw(found?.ok === true && found.kind === 'folder' ? pathOffers(from.where, found.entries) : []);
  };
  /** @param {string} path — put in the field in place of what is typed */
  const goTo = (path) => {
    field.value = path;
    // one longer than the field shows its end, where it has come to
    field.scrollLeft = field.scrollWidth;
    void offerOn();
  };
  /** @param {PathOffer} offer */
  const choose = (offer) => {
    if (offer.kind === 'folder') goTo(offer.path);
    else void openAt({ path: offer.path, line: undefined, endLine: undefined });
  };
  /** @param {FileTarget} target — a file's, or a folder's path */
  const openAt = async (target) => {
    const asked = ++turn;
    const found = await look(target.path);
    if (asked !== turn) return;
    tell(found);
    if (found?.ok !== true) return;
    putAway();
    if (found.kind === 'file') openFile({ ...target, path: found.path });
    else openFolder(found.path);
  };
  const openTyped = () => {
    const asked = pathAsked(field.value);
    if (asked !== undefined) void openAt(asked);
  };

  const show = () => {
    element.hidden = false;
    window.addEventListener('keydown', onEscape, true);
    if (!byTouch()) field.focus();
    goTo('');
  };
  const putAway = () => {
    turn++;
    listed = undefined;
    element.hidden = true;
    window.removeEventListener('keydown', onEscape, true);
  };
  /** @param {KeyboardEvent} event */
  const onEscape = (event) => {
    if (event.key !== 'Escape') return;
    // not the page's Escape, which stops the agent
    event.preventDefault();
    event.stopPropagation();
    putAway();
  };

  button.addEventListener('click', show);
  field.addEventListener('input', () => void offerOn());
  field.addEventListener('keydown', (event) => {
    const taken = shown?.marked === undefined ? undefined : shown.offers[shown.marked];
    const completion = taken ?? shown?.offers[0];
    if (event.key === 'ArrowDown') markNext(1);
    else if (event.key === 'ArrowUp') markNext(-1);
    else if (event.key === 'Enter' && !event.isComposing) taken === undefined ? openTyped() : choose(taken);
    else if (event.key === 'Tab' && !event.shiftKey && completion !== undefined) goTo(completion.path);
    // with offers on their way Tab waits for them; with none it goes on through the page
    else if (event.key !== 'Tab' || event.shiftKey || shown !== undefined) return;
    event.preventDefault();
  });
  up.addEventListener('mousedown', keepFocus);
  up.addEventListener('click', () => goTo(folderOver(field.value, given)));
  opening.addEventListener('click', openTyped);
  closing.addEventListener('click', putAway);
  // a press beside it from its start: the path selected by a mouse let go past the edge is none
  let pressedBeside = false;
  element.addEventListener('pointerdown', (event) => {
    pressedBeside = event.target === element;
  });
  element.addEventListener('click', (event) => {
    if (pressedBeside && event.target === element) putAway();
  });
  return { button, element };
}

/** A press that leaves the focus where it is: in the field, or out of it with a phone's keyboard down. @param {Event} press */
function keepFocus(press) {
  press.preventDefault();
}
