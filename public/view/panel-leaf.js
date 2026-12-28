// @ts-check
// A leaf of the side panel: a file, a note or a list, and the head over it — its name and path, the way back, the buttons of the
// file (shown-file.js, file-elsewhere.js) or the list, the pin, ↻, to put it away and to close it. The panel has one, or two
// while what a link opened lies over the document the link is in, or stands beside it (file-panel.js): the document stays on
// its leaf as it was left. What a press on a leaf leads to the panel decides.
import { copyTicked } from './copy-ticked.js';
import { h } from './dom.js';
import { createFileElsewhere } from './file-elsewhere.js';
import { fileLinkTarget } from './file-links.js';
import { icon } from './icons.js';
import { createComputerMark } from './other-computers.js';
import { panelButton } from './panel-button.js';
import { docName } from './panel-trail.js';
import { createPinButton } from './pin-button.js';
import { createShownFile } from './shown-file.js';

/**
 * @typedef {ReturnType<typeof createPanelLeaf>} PanelLeaf
 * @typedef {import('./file-panel.js').Listing} Listing
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {import('./panel-trail.js').StepTaken<Listing>} Step
 */

/**
 * What a press on a leaf asks of the panel.
 * @typedef {object} LeafPresses
 * @property {(target: FileTarget) => void} onLink — a link to a file in what the leaf shows
 * @property {(path: string) => void} onFolder — no press: the file turned out to be a folder
 * @property {import('./file-editor.js').OnName} onName — a name in the code gone from
 * @property {(path: string) => void} onLinks — what the file imports, and what imports it
 * @property {(list: Listing) => void} onReload — the list is to be read again; a file the leaf reads itself
 * @property {() => void} onBack
 * @property {() => void} onPutAway
 * @property {() => void} onClose
 * @property {() => void} onTree — the project's files beside the file hidden, or shown again
 * @property {() => void} onPair — what the leaf lies over stood beside it, or covered by it again
 */

/**
 * How a leaf stands in the panel, for the buttons of its head that go by that.
 * @typedef {object} LeafStands
 * @property {readonly Step[]} behind — the steps Back leads through, the nearest last: none while something lies over the leaf
 * @property {Step | undefined} under — what it lies over
 * @property {boolean} isPaired — that stands beside it
 * @property {'shown' | 'hidden' | undefined} tree — the project's files beside the file; none while there are none
 * @property {HTMLElement | undefined} actions — the buttons of the list shown, or of the one that stands beside the file
 */

/**
 * What Back says it leads to.
 * @param {Step} step
 */
function wayBackTo(step) {
  if (step.kind === 'file') return { label: `← ${docName(step)}`, title: `Back to ${step.target.path}` };
  const { name, back } = step.list;
  return back ?? { label: `← ${name()}`, title: `Back to ${name()}` };
}

/**
 * @param {Pick<import('./file-panel.js').PanelParts, 'pins' | 'iconOf' | 'computers' | 'markdownEditor' | 'notesEngine' | 'editor' | 'vscode' | 'fileManager'> & { edited: import('./file-editor.js').EditedFiles }} parts
 *   — edited: the files being edited, on whichever leaf
 * @param {LeafPresses} presses
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createPanelLeaf(parts, presses, overlays) {
  const { pins, iconOf, computers } = parts;
  const name = h('div', { className: 'panel-name' });
  /** What the leaf shows, at the head of its title: the file's icon, or the list's */
  const headIcon = h('span', { className: 'panel-icon' }, [icon('read')]);
  const pathText = h('span', { className: 'panel-path-text' });
  // the file's path copied: a small button beside it
  const copyPath = h('button', { className: 'icon-button panel-path-copy', title: 'Copy path', attrs: { type: 'button', 'aria-label': 'Copy path' } }, [icon('copy')]);
  const path = h('div', { className: 'panel-path' }, [pathText, copyPath]);
  /**
   * The path — or the list's summary — over the leaf: in one line that the mouse selecting past its end scrolls, as a
   * text box does; another one is shown from its beginning, the same one stays where it was scrolled to.
   * @param {string} shown
   */
  const showPath = (shown) => {
    if (pathText.textContent === shown) return;
    pathText.textContent = shown;
    pathText.scrollLeft = 0;
  };
  const where = h('span', { className: 'panel-line' });
  const computer = createComputerMark(computers);
  // what the file imports and what imports it
  const linksButton = panelButton('links', 'Links: what the file imports, and what imports it', 'panel-links');
  // beside the project's files: the file the whole panel, the files hidden — and back
  const treeToggle = panelButton('widen', 'Hide the files: the file the whole panel', 'panel-tree');
  // over a document: the document beside it — and back
  const pairToggle = panelButton('columns', 'Show the document beside it', 'panel-pair');
  const reload = panelButton('reload', 'Reload file', 'panel-reload');
  // a list's own buttons — a note's — before ↻, in one row with the leaf's
  const listActions = h('span', { className: 'panel-list-actions' });
  // the file pinned beside the open session, in its outline
  const pin = createPinButton(pins, overlays);
  // the document put away — Esc too — kept under the feed to open again; × closes it for good
  const putAway = panelButton('minimize', 'Put away (Esc): kept under the feed, to open again', 'panel-put-away');
  const close = panelButton('cross', 'Close', 'panel-close');
  // a file opened from a list — the branch's changes, the project's files — or by a link inside a document goes back to it
  const back = h('button', { className: 'panel-back', attrs: { type: 'button' } });
  // what the leaf says of a button pressed: over the file, which may be scrolled far from its top
  const note = h('div', { className: 'panel-message panel-note', attrs: { hidden: '', role: 'status' } });
  /** @param {string} message */
  const say = (message) => {
    note.textContent = message;
    note.hidden = false;
  };
  const body = h('div', { className: 'panel-body' });
  const file = createShownFile({
    body,
    say,
    onFolder: presses.onFolder,
    onLink: presses.onLink,
    onName: presses.onName,
    onDress({ isText, isEdited }) {
      linksButton.hidden = !isText;
      reload.hidden = isEdited;
    },
    markdownEditor: parts.markdownEditor,
    notesEngine: parts.notesEngine,
    edited: parts.edited,
  }, overlays);
  const outside = createFileElsewhere({ editor: parts.editor, vscode: parts.vscode, fileManager: parts.fileManager, say });
  // a file link inside a document opens in the panel, keeping the way back
  body.addEventListener('click', (event) => {
    const link = event.target instanceof window.Element ? event.target.closest('a.file-link') : null;
    const target = link === null ? undefined : fileLinkTarget(link);
    if (target === undefined) return;
    event.preventDefault();
    presses.onLink(target);
  });
  const title = h('div', { className: 'panel-title' }, [h('div', { className: 'panel-name-row' }, [headIcon, name, where, computer.name]), path]);
  const tools = h('div', { className: 'panel-tools' }, [...file.looks, linksButton, ...outside.buttons, listActions, reload, pin.element, file.copy]);
  // its top: a grip — on a phone, where the panel is a sheet to pull down — and the head, its buttons in a row of their own
  // there, under the file's name
  const top = h('div', { className: 'panel-top' }, [
    h('div', { className: 'panel-grip', attrs: { 'aria-hidden': 'true' } }),
    h('header', { className: 'panel-head' }, [back, treeToggle, title, tools, pairToggle, putAway, close]),
  ]);
  const element = h('div', { className: 'panel-main' }, [top, note, computer.silence, body, ...file.under]);

  /** What it shows. @type {Step | undefined} */
  let step;

  const leave = () => {
    step = undefined;
    note.hidden = true;
    file.leave();
    linksButton.hidden = true;
    reload.hidden = false;
    // a page in its frame would load anew as the leaf is moved, and run on out of sight
    body.replaceChildren();
  };
  /** Whose the file shown is, or the folder whose files are listed. */
  const drawComputer = () => computer.show(step?.kind === 'file' ? step.target.path : step?.list.pinned?.().path);
  /** @param {Listing} list — under its name and its summary as they are now */
  const drawTitle = (list) => {
    name.textContent = list.name();
    showPath(list.summary() ?? '');
  };
  /** The pin over a list: what the list pins — none for a list of other things. @param {Listing} list */
  const drawPinOf = (list) => {
    const item = list.pinned?.();
    pin.show(item?.path, item?.kind ?? 'file');
  };
  /** A list or a note, where it was left. @param {Exclude<Step, { kind: 'file' }>} listed */
  const drawList = ({ list, place }) => {
    drawTitle(list);
    headIcon.replaceChildren(icon(list.icon));
    pathText.title = '';
    where.textContent = '';
    reload.title = 'Reload';
    drawPinOf(list);
    body.replaceChildren(list.element);
    body.scrollTop = place?.scrollTop ?? 0;
  };
  /** @param {Extract<Step, { kind: 'file' }>} opened */
  const drawFile = (opened) => {
    const { target } = opened;
    pin.show(target.path);
    name.textContent = docName(opened);
    headIcon.replaceChildren(iconOf(docName(opened), 'file', false));
    reload.title = 'Reload file';
    showPath(target.path);
    pathText.title = target.path;
    where.textContent = lineLabel(target);
    file.show(opened);
  };
  /** Whether it shows this list, or the note. @param {{ element: HTMLElement }} list */
  const isOf = (list) => step !== undefined && step.kind !== 'file' && step.list.element === list.element;

  linksButton.addEventListener('click', () => {
    if (step?.kind === 'file') presses.onLinks(step.target.path);
  });
  reload.addEventListener('click', () => {
    drawComputer();
    if (step?.kind === 'file') file.reload();
    else if (step !== undefined) presses.onReload(step.list);
  });
  copyPath.addEventListener('click', () => {
    if (step?.kind === 'file') void copyTicked(copyPath, step.target.path);
  });
  back.addEventListener('click', presses.onBack);
  treeToggle.addEventListener('click', presses.onTree);
  pairToggle.addEventListener('click', presses.onPair);
  putAway.addEventListener('click', presses.onPutAway);
  close.addEventListener('click', presses.onClose);

  /**
   * The way back, if there is one: beside the project's files, one to them alone is left out, and so is one to what stands
   * beside the leaf (style.css).
   * @param {LeafStands} stands
   */
  const drawBack = ({ behind, under }) => {
    const previous = behind.at(-1);
    back.hidden = previous === undefined;
    if (previous === undefined) return;
    const { label, title } = wayBackTo(previous);
    back.textContent = label;
    back.title = title;
    back.classList.toggle('to-doc', behind.length > 1 || previous.kind !== 'list');
    back.classList.toggle('to-under', previous.visit === under?.visit);
  };
  /** @param {LeafStands['tree']} tree */
  const drawTree = (tree) => {
    treeToggle.hidden = tree === undefined;
    if (tree === undefined) return;
    treeToggle.replaceChildren(icon(tree === 'shown' ? 'widen' : 'folder'));
    treeToggle.title = tree === 'shown' ? 'Hide the files: the file the whole panel' : 'Show the files beside the file';
    treeToggle.setAttribute('aria-label', treeToggle.title);
    treeToggle.setAttribute('aria-pressed', String(tree === 'hidden'));
  };
  /** @param {LeafStands} stands */
  const drawPair = ({ under, isPaired }) => {
    pairToggle.hidden = under === undefined;
    pairToggle.title = isPaired ? 'Show it over the document again' : 'Show the document beside it';
    pairToggle.setAttribute('aria-label', pairToggle.title);
    pairToggle.setAttribute('aria-pressed', String(isPaired));
  };

  return {
    element,
    /** Its top, which a phone's panel is pulled down by. */
    top,
    /** The step it shows, by the trail's number of it; none while it is free. */
    visit: () => step?.visit,
    /** Draws a step in place of what it showed. @param {Step} next */
    show(next) {
      leave();
      step = next;
      const target = next.kind === 'file' ? next.target : undefined;
      // what opens it on the viewer's computer is for a file that is there
      outside.show(target !== undefined && computers.nameOf(target.path) === undefined ? target : undefined);
      copyPath.hidden = target === undefined;
      // a list is none to put away
      putAway.hidden = next.kind === 'list';
      if (next.kind === 'file') drawFile(next);
      else drawList(next);
      drawComputer();
    },
    /** Its head as it stands in the panel now. @param {LeafStands} stands */
    stand(stands) {
      drawBack(stands);
      drawTree(stands.tree);
      drawPair(stands);
      listActions.replaceChildren(...(stands.actions === undefined ? [] : [stands.actions]));
      listActions.hidden = stands.actions === undefined;
    },
    /** What it showed is let go of. */
    leave,
    /** How what it shows is read now. @returns {import('./panel-trail.js').Reading} */
    reader: () => (step?.kind === 'file' ? file.reader() : { place: { view: 'document', scrollTop: body.scrollTop }, isEdited: false, runsScripts: false }),
    say,
    /** Takes back a word said, unless it has said another since. @param {string} message */
    unsay(message) {
      if (note.textContent === message) note.hidden = true;
    },
    /**
     * The cursor goes to what it shows, for the keys to scroll that and Esc to be heard: a page in a frame keeps its keys. No
     * press puts it there, it takes the cursor this once.
     */
    focus() {
      body.tabIndex = -1;
      body.addEventListener('blur', () => body.removeAttribute('tabindex'), { once: true });
      body.focus({ preventScroll: true });
    },
    /** A list was read again: its title and summary with it, if it is the one shown. @param {{ element: HTMLElement }} list */
    listRead(list) {
      if (step !== undefined && step.kind !== 'file' && isOf(list)) drawTitle(step.list);
    },
    /** Something else is chosen in the list: the pin over it pins that. @param {{ element: HTMLElement }} list */
    listChosen(list) {
      if (step !== undefined && step.kind !== 'file' && isOf(list)) drawPinOf(step.list);
    },
    pinsChanged: pin.refresh,
    remakeEditor: file.remakeEditor,
  };
}

/**
 * @param {FileTarget} target
 * @returns {string}
 */
function lineLabel(target) {
  if (target.line === undefined) return '';
  return target.endLine === undefined ? `line ${target.line}` : `lines ${target.line}–${target.endLine}`;
}
