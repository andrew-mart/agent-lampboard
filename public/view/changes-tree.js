// @ts-check
// The changed files as a tree in the side panel: a row for each folder, which folds, and for each file, which opens. On every row is
// a tick for what was viewed; a folder's ticks all in it. The arrows go from row to row, and the file come to opens.
import { treeOf } from '../model/change-tree.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/branch-changes.js').ChangedFile} ChangedFile
 * @typedef {import('../model/branch-changes.js').ChangeStatus} ChangeStatus
 * @typedef {import('../model/change-tree.js').ChangeNode<ChangedFile>} Node
 * @typedef {Extract<Node, { kind: 'folder' }>} Folder
 */

/** @type {Readonly<Record<ChangeStatus, { letter: string, word: string }>>} */
export const statusShown = {
  modified: { letter: 'M', word: 'Changed' },
  added: { letter: 'A', word: 'Added' },
  deleted: { letter: 'D', word: 'Deleted' },
  renamed: { letter: 'R', word: 'Renamed' },
  copied: { letter: 'C', word: 'Copied' },
  'type-changed': { letter: 'T', word: 'Of another type' },
  untracked: { letter: 'U', word: 'New, not in git yet' },
};
/** A tree of more files opens folded: unfolded it is longer than anybody reads through. */
const maxUnfolded = 200;
/** A file come to by an arrow opens once the arrows rest: held down, they pass over many. */
const restMs = 140;

/**
 * @param {object} parts
 * @param {(file: ChangedFile) => void} parts.open
 * @param {(file: ChangedFile) => boolean} parts.isViewed
 * @param {(files: readonly ChangedFile[], isViewed: boolean) => void} parts.setViewed
 * @param {import('./file-icons.js').IconOf} parts.iconOf
 * @param {() => void} parts.folded — a folder was folded or unfolded
 */
export function createChangesTree({ open, isViewed, setViewed, iconOf, folded }) {
  const element = h('ul', { className: 'changes-tree', attrs: { role: 'tree', 'aria-label': 'Changed files' } });
  /** The folders folded otherwise than all are, by their paths. @type {Set<string>} */
  const turned = new Set();
  /** Whether all are, until one is turned. @type {boolean | undefined} */
  let allFolded;
  /** @type {readonly Node[]} */
  let nodes = [];
  /** Whether what is shown was looked for: all of it is unfolded then. */
  let isFound = false;
  /** @type {string | undefined} */
  let selected;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let resting;

  /** @param {string} folder */
  const isFolded = (folder) => !isFound && (allFolded ?? false) !== turned.has(folder);
  /** @param {string} folder */
  const turn = (folder) => {
    if (turned.has(folder)) turned.delete(folder);
    else turned.add(folder);
  };

  /** @param {Node} node @param {number} depth @returns {HTMLElement[]} */
  const rowsOf = (node, depth) => {
    if (node.kind === 'file') return [rowOf(fileButton(node.file, node.name, iconOf), [node.file], depth, `Viewed: ${node.name}`)];
    const row = rowOf(folderButton(node, !isFolded(node.path)), node.files, depth, `Viewed: all in ${node.path}`);
    return [row, ...(isFolded(node.path) ? [] : node.children.flatMap((child) => rowsOf(child, depth + 1)))];
  };
  /**
   * @param {HTMLElement} button
   * @param {readonly ChangedFile[]} files — the row's own, or all in its folder
   * @param {number} depth
   * @param {string} tickName
   */
  const rowOf = (button, files, depth, tickName) => {
    const isDone = files.every(isViewed);
    const tick = h('button', { className: 'icon-button change-tick', title: tickName, attrs: { type: 'button', 'aria-label': tickName, 'aria-pressed': String(isDone), tabindex: '-1' } }, [icon('check')]);
    tick.addEventListener('click', () => setViewed(files, !isDone));
    const row = h('li', { className: 'change-row', attrs: { role: 'treeitem' } }, [button, tick]);
    row.style.setProperty('--depth', String(depth));
    row.classList.toggle('viewed', isDone);
    row.classList.toggle('selected', button.dataset.file === selected && selected !== undefined);
    return row;
  };
  const draw = () => {
    // drawn anew, the row that has the cursor keeps it
    const at = focusedPath();
    element.replaceChildren(...nodes.flatMap((node) => rowsOf(node, 0)));
    if (at !== undefined) buttonOf(at)?.focus({ preventScroll: true });
  };
  const buttons = () => [...element.querySelectorAll('.change')].filter((one) => one instanceof window.HTMLElement);
  /** @param {string} path — a file's or a folder's */
  const buttonOf = (path) => buttons().find((button) => (button.dataset.file ?? button.dataset.folder) === path);
  const focusedPath = () => {
    const button = buttons().find((one) => one === document.activeElement);
    return button?.dataset.file ?? button?.dataset.folder;
  };
  /** @param {string} path */
  const fileAt = (path) => {
    /** @param {readonly Node[]} among @returns {ChangedFile | undefined} */
    const found = (among) => {
      for (const node of among) {
        const file = node.kind === 'file' ? (node.path === path ? node.file : undefined) : path.startsWith(`${node.path}/`) ? found(node.children) : undefined;
        if (file !== undefined) return file;
      }
      return undefined;
    };
    return found(nodes);
  };

  element.addEventListener('click', (event) => {
    const button = event.target instanceof window.Element ? event.target.closest('.change') : null;
    if (!(button instanceof window.HTMLElement)) return;
    const { file: path, folder } = button.dataset;
    if (folder !== undefined) {
      turn(folder);
      draw();
      folded();
    }
    const file = path === undefined ? undefined : fileAt(path);
    if (file !== undefined) open(file);
  });
  element.addEventListener('keydown', (event) => {
    const all = buttons();
    const at = all.findIndex((button) => button === document.activeElement);
    const button = all[at];
    if (button === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    const { folder } = button.dataset;
    if (folder !== undefined && ((event.key === 'ArrowRight' && isFolded(folder)) || (event.key === 'ArrowLeft' && !isFolded(folder)))) {
      event.preventDefault();
      button.click();
      return;
    }
    const goTo = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    const next = goTo === undefined ? undefined : all[goTo];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
    clearTimeout(resting);
    const file = next.dataset.file === undefined ? undefined : fileAt(next.dataset.file);
    if (file !== undefined) resting = setTimeout(() => open(file), restMs);
  });

  return {
    element,
    /** @param {readonly ChangedFile[]} files @param {{ isFound: boolean }} how — isFound: they were looked for */
    show(files, how) {
      nodes = treeOf(files);
      isFound = how.isFound;
      allFolded ??= files.length > maxUnfolded;
      draw();
    },
    draw,
    /** The file open now, marked in the tree: the folders it is in unfold. @param {string | undefined} path */
    select(path) {
      selected = path;
      /** @param {readonly Node[]} among */
      const unfold = (among) => {
        for (const node of among) {
          if (node.kind !== 'folder' || path?.startsWith(`${node.path}/`) !== true) continue;
          if (isFolded(node.path)) turn(node.path);
          unfold(node.children);
        }
      };
      unfold(nodes);
      draw();
      if (path !== undefined) buttonOf(path)?.scrollIntoView({ block: 'nearest' });
    },
    /** Whether some folder shown is unfolded: a press on the button for all folds them then. */
    hasUnfolded: () => foldersIn(nodes).some((folder) => !isFolded(folder.path)),
    /** @param {boolean} isFoldedNow */
    foldAll(isFoldedNow) {
      allFolded = isFoldedNow;
      turned.clear();
      draw();
    },
  };
}

/** @param {readonly Node[]} nodes @returns {readonly Folder[]} */
function foldersIn(nodes) {
  return nodes.flatMap((node) => (node.kind === 'folder' ? [node, ...foldersIn(node.children)] : []));
}

/** @param {Folder} folder @param {boolean} isOpen */
function folderButton({ path, name, files }, isOpen) {
  const button = h('button', { className: 'change change-folder', title: path, attrs: { type: 'button', 'data-folder': path, 'aria-expanded': String(isOpen) } }, [
    h('span', { className: 'change-fold' }, [icon('chevron')]),
    h('span', { className: 'change-name', text: `${name}/` }),
    h('span', { className: 'change-count', text: String(files.length) }),
  ]);
  return button;
}

/** @param {ChangedFile} file @param {string} name @param {import('./file-icons.js').IconOf} iconOf */
function fileButton({ path, oldPath, status, added, removed, edits }, name, iconOf) {
  const { letter, word } = statusShown[status];
  return h('button', { className: `change change-${status}`, title: oldPath === undefined ? path : `${oldPath} → ${path}`, attrs: { type: 'button', 'data-file': path } }, [
    h('span', { className: 'change-status', text: letter, title: word }),
    iconOf(name, 'file', false),
    h('span', { className: 'change-name', text: name }),
    h('span', { className: 'change-edits', text: edits.length > 1 ? String(edits.length) : '', title: `${edits.length} edits` }),
    h('span', { className: 'change-lines', text: added === undefined ? '' : `+${added} −${removed ?? 0}` }),
  ]);
}
