// @ts-check
// The folders to open a new workspace or a new tab in, listed under the box its folder is typed in: those worked in, and
// those on the disk of the viewer's computer.
import { folderChoices, folderOffers, folderSearch, foundFolders, rememberFolder, systemFolder } from '../model/folders.js';
import { h } from './dom.js';
import { recall, remember } from './remembered.js';
import { foldersIn, foldersThere } from './viewer-files.js';

/**
 * The folders to open a new workspace or a new tab in.
 * @typedef {object} Folders
 * @property {() => readonly string[]} workedIn — those typed before and those that sessions ran in, the latest first
 * @property {(folders: readonly string[]) => Promise<readonly string[] | undefined>} there — which of them are folders on
 *   the viewer's computer, as asked; none: it could not tell
 * @property {(typed: string) => Promise<readonly string[]>} onDisk — those on its disk for what is typed
 * @property {() => import('../model/folders.js').PathSeparator} separator — how it parts a path
 * @property {(folder: string) => void} remember — something was opened in the folder: it is offered first from then on
 */

/** Where the browser keeps the folders typed: the latest first. */
const typedKey = 'viewer.workspaceFolders';
/** For a word typed the disk is searched beside so many of the folders worked in last. */
const searchedBeside = 12;

/**
 * The folders of the viewer's computer, as its page offers them.
 * @param {Promise<import('../model/machine.js').Machine | undefined>} machine — what the viewer says of its computer
 * @param {() => import('../model/history.js').History} history — where sessions ran
 * @returns {Folders}
 */
export function createFolders(machine, history) {
  /** Until the viewer has said how its computer parts a path: forward slashes. */
  /** @type {import('../model/folders.js').PathSeparator} */
  let separator = '/';
  void machine.then((known) => {
    if (known !== undefined) separator = known.separator;
  });
  const workedIn = () => folderChoices(typedBefore(), history()).map((folder) => systemFolder(folder, separator));
  return {
    workedIn,
    there: foldersThere,
    async onDisk(typed) {
      const search = folderSearch(typed, separator, workedIn().slice(0, searchedBeside));
      const names = await Promise.all(search.lists.map(foldersIn));
      return foundFolders(search, new Map(search.lists.map((folder, at) => [folder, names[at] ?? []])));
    },
    separator: () => separator,
    remember: (folder) => remember(typedKey, JSON.stringify(rememberFolder(typedBefore(), folder))),
  };
}

/** @returns {string[]} */
function typedBefore() {
  try {
    /** @type {unknown} */
    const kept = JSON.parse(recall(typedKey));
    return Array.isArray(kept) ? kept.filter((folder) => typeof folder === 'string') : [];
  } catch {
    return []; // nothing kept, or not what the page wrote
  }
}

/** How many of the folders offered for a new workspace or tab are listed at once: the rest are found by typing. */
const offeredFolders = 8;

/**
 * What a folder's box shows while empty: a folder written as the viewer's computer writes paths.
 * @param {import('../model/folders.js').PathSeparator} separator
 * @returns {string}
 */
export function folderExample(separator) {
  return separator === '\\' ? 'Folder: D:\\dev\\app or ~\\app' : 'Folder: /home/me/app or ~/app';
}

/**
 * The folders to pick from for a folder's box, listed under it — a phone shows no list of a box's own: the folders worked
 * in that hold what is typed, read anew each time — the page may learn of more meanwhile — then those on the disk found
 * for it as they come, an answer for what was typed before dropped; none once one of them is in the box. The folders
 * worked in gone from the disk — moved, deleted — as the viewer told when the box was made: none offered until it has
 * told — a list shifting under a finger as they went would have the wrong one tapped — all of them when it could not
 * tell.
 * @param {Folders} folders
 * @param {HTMLInputElement} box — the folder's
 * @param {() => void} onChange — the folder in the box typed, or one picked put there
 * @returns {HTMLElement} — the list, to go under the box
 */
export function offerFolders(folders, box, onChange) {
  /** @type {readonly string[]} */
  let found = [];
  let asked = 0;
  /** @type {ReadonlySet<string> | undefined} */
  let gone;
  const workedIn = () => {
    const left = gone;
    return left === undefined ? [] : folders.workedIn().filter((path) => !left.has(path));
  };
  const choices = h('div', { className: 'herdr-new-folders' });
  const narrow = () => {
    choices.replaceChildren(
      ...folderOffers(workedIn(), found, box.value, offeredFolders).map((path) => {
        const button = h('button', { text: path, title: path, attrs: { type: 'button' } });
        button.addEventListener('click', () => {
          box.value = path;
          onChange();
          narrow();
        });
        return button;
      }),
    );
  };
  const lookOnDisk = () => {
    const turn = ++asked;
    void folders.onDisk(box.value).then((now) => {
      if (turn !== asked) return;
      found = now;
      narrow();
    });
  };
  const known = folders.workedIn();
  void folders.there(known).then((there) => {
    gone = new Set(there === undefined ? [] : known.filter((path) => !there.includes(path)));
    narrow();
  });
  narrow();
  box.addEventListener('input', () => {
    onChange();
    narrow();
    lookOnDisk();
  });
  return choices;
}
