// @ts-check
// Right-hand panel: a file linked from the feed, or, in place of a file, a list — the changes of the session's branch, its
// project's files and their search — or a note. What it shows, and what its Back leads to, is kept as one trail
// (panel-trail.js): each way in or out is a step there, and the panel is drawn from it. The file is drawn, and edited, in
// the panel's body by shown-file.js. The panel's own is the head: the name and path of what is shown, the way back, the
// buttons of the file (shown-file.js, file-elsewhere.js) or the list, the pin, ↻, to put it away and to close it. A name in
// the code leads to where it is defined and used, the way back to the code as it was left.
import { goalsOf, onlyGoal } from '../model/name-lookup.js';
import { samePath } from '../model/paths.js';
import { folderOrderOf } from '../model/project.js';
import { createChangesView } from './changes-view.js';
import { copyTicked } from './copy-ticked.js';
import { h, isNarrow } from './dom.js';
import { watchPullDown } from './edge-swipe.js';
import { createFileElsewhere } from './file-elsewhere.js';
import { fileLinkTarget } from './file-links.js';
import { icon } from './icons.js';
import { createLinksView } from './links-view.js';
import { createComputerMark } from './other-computers.js';
import { panelButton } from './panel-button.js';
import { createPanelTrail, docName } from './panel-trail.js';
import { createPinButton } from './pin-button.js';
import { createProjectView } from './project-view.js';
import { recall, remember } from './remembered.js';
import { createResizer, restoreWidth } from './resizer.js';
import { createShownFile } from './shown-file.js';

/**
 * @typedef {object} FilePanel
 * @property {(target: FileTarget) => void} open — a file opened fresh from outside the panel
 * @property {(target: FileTarget) => void} follow — a link followed from the document shown now, keeping the way back to it
 * @property {(source: Omit<import('./changes-view.js').ChangesSource, 'openFile'>) => void} showChanges — the branch's
 *   changes in place of a file, read from the source
 * @property {(history: ShownList) => void} showHistory — the conversations of herdr's tabs (history-view.js)
 * @property {(note: NoteShown) => void} showNote — a note opened from its name among the notes
 * @property {(history: ShownList) => void} showNotesHistory — the changes of the session's notes (notes-history-view.js)
 * @property {(source: ProjectSource) => void} showProject — the project's files
 * @property {(path: string) => void} showFolder — a folder's files, as a project of its own
 * @property {(list: ShownList) => Promise<void>} listChanged — a list drawn again, changed elsewhere, as long as the panel
 *   has it; the panel's title too, if it is the one shown
 * @property {() => readonly NoteShown[]} notes — the notes opened in it that its reader can come to: shown now, put away, or a
 *   step back. One the browser kept over a reload is none of them until it is opened
 * @property {() => void} pinsChanged — the pin over a file drawn again for the files pinned now
 * @property {() => void} notesEditorChanged — the notes' editor chosen anew, here or elsewhere: a markdown file being
 *   edited is made anew in it, its text kept
 * @property {() => void} close — put away, its documents kept
 * @property {() => boolean} isOpen
 * @property {() => boolean} reopen — the document shown last shown again after the panel was put away, a phone's second
 *   swipe from the right edge; whether there was one
 * @property {() => readonly DocShown[]} docs — the documents shown — files, notes — the latest first, kept once the panel
 *   is put away until closed for good by ×, docked under the feed
 * @property {() => string | undefined} shownDoc — the one shown now: none while the panel shows a list, or nothing
 * @property {(key: string) => void} showDoc — one of them shown again
 * @property {(key: string) => void} forgetDoc — one closed for good, the panel put away if it shows it: a note removed is
 *   left at once
 */

/**
 * A list drawn by its own view.
 * @typedef {object} ShownList
 * @property {HTMLElement} element
 * @property {() => Promise<void>} reload — drawn anew
 * @property {() => string | undefined} summary — what goes under the panel's title
 */

/**
 * A note as the page has the panel show it (note-panel.js).
 * @typedef {object} OfNote
 * @property {string} id
 * @property {string} session — the one it was opened from
 * @property {() => string} name — the panel's title: the note's as it is now
 * @property {HTMLElement} actions — its buttons, for the panel's head
 * @property {() => void} save — what was typed in it saved now
 * @property {() => void} remakeEditor — made anew in the notes' editor chosen now, its text kept
 * @property {() => void} dispose — let go of, the panel's reader having no way to it any more: what was typed in it is saved
 * @typedef {ShownList & OfNote} NoteShown
 */

/**
 * What the panel shows in place of a file, dressed for its head.
 * @typedef {object} ListingParts
 * @property {() => string} name — the panel's title, as it is now
 * @property {string} icon
 * @property {{ label: string, title: string } | undefined} back — what Back says when it leads to it; none, its name: a note
 * @property {boolean} beside — a file opened from it shows beside it, the list staying on the left: the project's files
 * @property {HTMLElement | undefined} actions — its own buttons, in the panel's head before ↻, in one row with the panel's
 * @property {() => { path: string, kind: 'file' | 'folder' }} [pinned] what the pin over it pins: of a project's files,
 *   what is chosen in the tree
 * @property {ProjectFiles} [files] the project's files, when it is those
 * @property {NoteShown} [note] the note, when it is one
 * @property {() => void} [onBack] what is done as Back leaves it
 * @typedef {ShownList & ListingParts} Listing
 */

/**
 * @typedef {{ key: string, view: ReturnType<typeof createProjectView> }} ProjectFiles
 * @typedef {import('./panel-trail.js').Step<Listing>} Step
 * @typedef {import('./panel-trail.js').ListStep<Listing>} ListStep
 * @typedef {import('./panel-trail.js').ReadingPlace} ReadingPlace
 * @typedef {{ key: string, kind: 'file' | 'note', name: string }} DocShown — a document the panel holds: a file, by its
 *   path; a note, by its id
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {import('../model/name-lookup.js').NameIntent} NameIntent
 * @typedef {import('../model/name-lookup.js').NamePlace} NamePlace
 * @typedef {Omit<import('./project-view.js').ProjectSource, 'openFile' | 'iconOf' | 'order'>} ProjectSource
 * @typedef {ProjectSource & { links: (path: string) => Promise<import('../model/project.js').FileLinks | undefined> }} Project
 *   — a file's project: its folders, its search, a file's links in it
 * @typedef {import('./file-elsewhere.js').FileManager} FileManager
 * @typedef {import('./file-elsewhere.js').OpenInVsCode} OpenInVsCode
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

/** What tells a project from another: its folder, and how its files are listed. @param {ProjectSource} source */
function keyOf({ root, key = '' }) {
  return `${key}:${root}`;
}

/** Why a name was not looked up. */
/** @type {Readonly<Record<Extract<import('../model/name-lookup.js').NameFound, { ok: false }>['error'], string>>} */
const lookUpRefusals = {
  'not-absolute': "The project's folder is not an absolute path.",
  'not-found': "The project's folder is no longer there.",
  'not-a-folder': "The project's folder is a file.",
  'bad-pattern': 'This is not a name git can look for.',
  'no-git': "git is not installed on the viewer's computer: there is no search.",
};
/** A look-up that takes longer says that it is on. */
const slowLookUpMs = 500;

/**
 * The documents put away, kept by the browser over a reload.
 * @type {import('./panel-trail.js').KeptDocs}
 */
const keptDocs = {
  read() {
    try {
      return JSON.parse(recall(docsKey));
    } catch {
      return undefined; // none kept
    }
  },
  write: (docs) => void remember(docsKey, JSON.stringify(docs)),
};
/**
 * How the projects' trees are listed, by name or by date modified: as this browser had it last.
 * @type {import('./project-view.js').ProjectSource['order']}
 */
const folderOrder = {
  value: () => folderOrderOf(recall(folderOrderKey)),
  choose: (order) => void remember(folderOrderKey, order),
};
/** @type {import('./resizer.js').PanelWidth} */
const panelWidth = { property: '--panel-width', storageKey: 'viewer.panelWidth' };
/** Where it is kept whether the project's files are hidden beside a file. */
const treeKey = 'viewer.panelTree';
const docsKey = 'viewer.docs';
const folderOrderKey = 'viewer.folderOrder';

/**
 * What the page gives the panel.
 * @typedef {object} PanelParts
 * @property {HTMLElement} panel
 * @property {HTMLElement} layout
 * @property {() => void} onOpen — something is opened in it from outside: what covers it on a phone makes way
 * @property {() => void} onDocs — its documents changed, or it was opened or put away: the dock under the feed drawn anew
 * @property {(id: string, session: string) => void} openKeptNote — a note kept, opened again by the page: it shows it in
 *   the panel
 * @property {(path: string) => Project} project — the project a file is in, its folders and its search
 * @property {(root: string) => Project} folder — a folder linked, as a project of its own
 * @property {import('./file-editor.js').MakeEditor} markdownEditor — a markdown file edited as a note is, in the notes'
 *   editor (markdown-file-editor.js)
 * @property {import('./file-editor.js').NotesEngine} notesEngine — the notes' editor switched over such a file:
 *   notesEditorChanged makes it anew
 * @property {import('./editor-opener.js').EditorOpener} editor — opens the file at its line in the editor of the viewer's
 *   computer, from a browser there
 * @property {Promise<OpenInVsCode | undefined>} vscode — none when the viewer runs no VS Code
 * @property {FileManager} fileManager — the file shown in its folder, from a browser on the viewer's computer
 * @property {Pick<import('./other-computers.js').OtherComputers, 'nameOf' | 'answers'>} computers — whose files open here
 *   besides the viewer's own
 * @property {import('./pin-button.js').PinFiles} pins — the files pinned beside the open session
 * @property {import('./file-icons.js').IconOf} iconOf
 */

/**
 * @param {PanelParts} parts
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {FilePanel}
 */
export function createFilePanel(parts, overlays) {
  const { panel, layout, onOpen, onDocs, openKeptNote, project, folder, pins, iconOf, computers } = parts;
  const name = h('div', { className: 'panel-name' });
  /** What the panel shows, at the head of its title: the file's icon, or the list's */
  const headIcon = h('span', { className: 'panel-icon' }, [icon('read')]);
  const pathText = h('span', { className: 'panel-path-text' });
  // the file's path copied: a small button beside it
  const copyPath = h('button', { className: 'icon-button panel-path-copy', title: 'Copy path', attrs: { type: 'button', 'aria-label': 'Copy path' } }, [icon('copy')]);
  const path = h('div', { className: 'panel-path' }, [pathText, copyPath]);
  /**
   * The path — or the list's summary — over the panel: in one line that the mouse selecting past its end scrolls, as a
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
  const reload = panelButton('reload', 'Reload file', 'panel-reload');
  // a list's own buttons — a note's — before ↻, in one row with the panel's
  const listActions = h('span', { className: 'panel-list-actions' });
  // the file pinned beside the open session, in its outline
  const pin = createPinButton(pins, overlays);
  // the document put away — Esc too — kept under the feed to open again; × closes it for good
  const putAway = panelButton('minimize', 'Put away (Esc): kept under the feed, to open again', 'panel-put-away');
  const close = panelButton('cross', 'Close', 'panel-close');
  // a file opened from a list — the branch's changes, the project's files — or by a link inside a document goes back to it
  const back = h('button', { className: 'panel-back', attrs: { type: 'button' } });
  // what the panel says of a button pressed: over the file, which may be scrolled far from its top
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
    onFolder: (path) => go(trail.instead, filesOf(path)),
    onLink: (target) => api.follow(target),
    onName: (intent, place) => void findName(intent, place),
    onDress({ isText, isEdited }) {
      linksButton.hidden = !isText;
      reload.hidden = isEdited;
    },
    markdownEditor: parts.markdownEditor,
    notesEngine: parts.notesEngine,
  }, overlays);
  const outside = createFileElsewhere({ editor: parts.editor, vscode: parts.vscode, fileManager: parts.fileManager, say });
  // a file link inside a document opens in the panel, keeping the way back
  body.addEventListener('click', (event) => {
    const link = event.target instanceof window.Element ? event.target.closest('a.file-link') : null;
    const target = link === null ? undefined : fileLinkTarget(link);
    if (target === undefined) return;
    event.preventDefault();
    api.follow(target);
  });
  // the project's files on the left while a file opened from them shows on the right — when the panel is wide enough
  const side = h('div', { className: 'panel-side', attrs: { hidden: '' } });
  restoreWidth(layout, panelWidth);
  const resizer = createResizer({
    layout,
    width: panelWidth,
    side: 'right',
    min: 320,
    max: () => window.innerWidth - 480,
    measure: () => panel.getBoundingClientRect().width,
    label: 'File panel width',
    className: 'panel-resizer',
  });
  const title = h('div', { className: 'panel-title' }, [h('div', { className: 'panel-name-row' }, [headIcon, name, where, computer.name]), path]);
  const tools = h('div', { className: 'panel-tools' }, [...file.looks, linksButton, ...outside.buttons, listActions, reload, pin.element, file.copy]);
  // the panel's top: a grip — on a phone, where the panel is a sheet to pull down — and the head, its buttons in a row of
  // their own there, under the file's name
  const top = h('div', { className: 'panel-top' }, [
    h('div', { className: 'panel-grip', attrs: { 'aria-hidden': 'true' } }),
    h('header', { className: 'panel-head' }, [back, treeToggle, title, tools, putAway, close]),
  ]);
  panel.replaceChildren(resizer, side, h('div', { className: 'panel-main' }, [top, note, computer.silence, body, ...file.under]));

  // on a phone the panel is a sheet over the session: pulled down by its top it follows the finger, and drawn far enough it is
  // put away, its document docked under the feed, to come back from there
  watchPullDown(top, {
    follow: (down) => {
      panel.style.transform = down > 0 && isNarrow() ? `translateY(${down}px)` : '';
    },
    pulled: () => {
      if (isNarrow()) api.close();
    },
  });

  /** What the panel shows and where Back leads: each way in or out of it is a step here, drawn by draw. */
  /** @type {import('./panel-trail.js').PanelTrail<Listing>} */
  const trail = createPanelTrail({
    kept: keptDocs,
    reader() {
      const { shown } = trail.now();
      if (shown?.kind === 'file') return file.reader();
      return { place: { view: 'document', scrollTop: body.scrollTop }, isEdited: false, runsScripts: false };
    },
    changed: () => draw(),
    gone: (list) => list.note?.dispose(),
  });
  /** The project's files shown last: shown again as they were left for the same project. */
  /** @type {ProjectFiles | undefined} */
  let projectShown;

  /** The files hidden beside the file, or shown: as the reader left them, the next time too. */
  const showTree = (/** @type {boolean} */ shownTree) => {
    panel.classList.toggle('tree-hidden', !shownTree);
    treeToggle.replaceChildren(icon(shownTree ? 'widen' : 'folder'));
    treeToggle.title = shownTree ? 'Hide the files: the file the whole panel' : 'Show the files beside the file';
    treeToggle.setAttribute('aria-label', treeToggle.title);
    treeToggle.setAttribute('aria-pressed', String(!shownTree));
    remember(treeKey, shownTree ? '' : 'hidden');
  };
  treeToggle.addEventListener('click', () => showTree(panel.classList.contains('tree-hidden')));
  showTree(recall(treeKey) !== 'hidden');
  /** What draw drew last. It is for draw alone: what the panel shows, the trail tells. */
  /** @type {Step | undefined} */
  let drawn;
  /** The panel as the trail has it now: what is shown drawn anew if it is something else, the way back at any rate. */
  const draw = () => {
    const { shown, doc, beside, behind } = trail.now();
    if (shown !== drawn) {
      drawn = shown;
      note.hidden = true;
      file.leave();
      linksButton.hidden = true;
      reload.hidden = false;
      panel.hidden = shown === undefined;
      layout.classList.toggle('with-panel', shown !== undefined);
      drawBeside(beside);
      const list = shown?.kind === 'file' ? beside : shown?.list;
      projectShown = list?.files ?? projectShown;
      // beside the file too, the project's files keep their buttons in the head: they go by the file, chosen in the tree
      drawListActions(list?.actions);
      const target = shown?.kind === 'file' ? shown.target : undefined;
      // what opens it on the viewer's computer is for a file that is there
      outside.show(target !== undefined && computers.nameOf(target.path) === undefined ? target : undefined);
      copyPath.hidden = target === undefined;
      if (shown?.kind === 'file') drawFile(shown);
      else if (shown !== undefined) drawList(shown.list, shown.place);
      drawComputer();
    }
    putAway.hidden = doc === undefined;
    drawBack(behind);
    onDocs();
  };
  /** Whose the file shown is, or the folder whose files are listed. */
  const drawComputer = () => {
    const { shown } = trail.now();
    computer.show(shown?.kind === 'file' ? shown.target.path : shown?.list.pinned?.().path);
  };
  /**
   * The way back, if there is one: beside the project's files, one to them alone is left out (style.css).
   * @param {readonly Step[]} behind
   */
  const drawBack = (behind) => {
    const previous = behind.at(-1);
    back.hidden = previous === undefined;
    if (previous === undefined) return;
    const { label, title } = wayBackTo(previous);
    back.textContent = label;
    back.title = title;
    back.classList.toggle('to-doc', behind.length > 1 || previous.kind !== 'list');
  };
  /** The list on the left, the file on the right — or no list there. @param {Listing | undefined} list */
  const drawBeside = (list) => {
    panel.classList.toggle('split', list !== undefined);
    side.hidden = list === undefined;
    treeToggle.hidden = list === undefined;
    if (list === undefined) side.replaceChildren();
    else if (side.firstChild !== list.element) side.replaceChildren(list.element);
  };
  /** @param {HTMLElement | undefined} actions — a list's own buttons, for the panel's head */
  const drawListActions = (actions) => {
    listActions.replaceChildren(...(actions === undefined ? [] : [actions]));
    listActions.hidden = actions === undefined;
  };
  /**
   * A list or a note in the panel's body, where it was left.
   * @param {Listing} list
   * @param {ReadingPlace | undefined} place
   */
  const drawList = (list, place) => {
    drawTitle(list);
    headIcon.replaceChildren(icon(list.icon));
    pathText.title = '';
    where.textContent = '';
    reload.title = 'Reload';
    drawPinOf(list);
    body.replaceChildren(list.element);
    body.scrollTop = place?.scrollTop ?? 0;
  };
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
  /** @param {import('./panel-trail.js').FileStep} step */
  const drawFile = (step) => {
    const { target } = step;
    projectShown?.view.select(target.path);
    pin.show(target.path);
    name.textContent = docName(step);
    headIcon.replaceChildren(iconOf(docName(step), 'file', false));
    reload.title = 'Reload file';
    showPath(target.path);
    pathText.title = target.path;
    where.textContent = lineLabel(target);
    file.show(step);
  };

  /**
   * A list read again; its title and summary with it, if it is the one shown.
   * @param {ShownList} list
   */
  const read = async (list) => {
    await list.reload();
    const { shown } = trail.now();
    if (shown !== undefined && shown.kind !== 'file' && shown.list.element === list.element) drawTitle(shown.list);
  };
  /** Whether a list is shown, put away as a note is, or one Back leads to. @param {ShownList} list */
  const holds = ({ element }) => trail.lists().some((list) => list.element === element);
  /**
   * Takes one of the trail's ways to a step. A list come to so is read anew; gone back to, it is as it was left.
   * @template {Step} S
   * @param {(step: S) => void} way
   * @param {S} step
   */
  const go = (way, step) => {
    way(step);
    if (step.kind !== 'file') void read(step.list);
  };
  /**
   * What a link leads to: a file — or, written as a folder, its slash at the end, the folder's files.
   * @param {FileTarget} target
   * @returns {Step}
   */
  const stepTo = (target) => (/[\\/]$/.test(target.path) ? filesOf(target.path) : { kind: 'file', target });
  /** A file picked in a list. @param {FileTarget} target */
  const openFromList = (target) => go(trail.pick, stepTo(target));

  /**
   * A project's files: as they were left, if they were shown last.
   * @param {ProjectSource} source
   * @returns {ProjectFiles}
   */
  const projectFiles = (source) => {
    const key = keyOf(source);
    if (projectShown?.key === key) return projectShown;
    const view = createProjectView({ ...source, openFile: openFromList, iconOf, order: folderOrder }, () => {
      // the pin over the tree pins what is chosen in it
      const { shown } = trail.now();
      if (shown?.kind === 'list' && shown.list.element === view.element) drawPinOf(shown.list);
    }, overlays);
    return { key, view };
  };
  /** @param {ProjectFiles} files @param {string} [backTitle] @returns {Listing} */
  const filesListing = (files, backTitle = "Back to the project's files") => {
    const { element, reload, summary, actions, chosen } = files.view;
    const back = { label: '← Files', title: backTitle };
    return { element, reload, summary, name: () => 'Files', icon: 'folder', back, beside: true, actions, pinned: chosen, files };
  };
  /** A folder's files, as a project of its own. @param {string} path @returns {ListStep} */
  const filesOf = (path) => {
    const root = path.replace(/(?<=[^\\/:])[\\/]+$/, '');
    return { kind: 'list', list: filesListing(projectFiles(folder(root))) };
  };

  /** The names asked for: an earlier one's answer coming later is dropped. */
  let lookUps = 0;
  /**
   * @param {ProjectSource} source
   * @param {import('../model/name-lookup.js').NameAsked} asked
   * @returns {Promise<import('../model/name-lookup.js').NameFound | undefined | 'overtaken'>}
   */
  const lookedUp = async (source, asked) => {
    const turn = ++lookUps;
    const looking = `Looking for “${asked.place.name}”…`;
    const slow = setTimeout(() => say(looking), slowLookUpMs);
    const found = await source.lookUp(asked);
    clearTimeout(slow);
    if (note.textContent === looking) note.hidden = true;
    return turn === lookUps ? found : 'overtaken';
  };
  /**
   * A name in the file's code looked up in its project: its one definition gone to, or its one implementation; several of
   * them, and its uses, listed — Back leading to the code it was in.
   * @param {NameIntent} intent
   * @param {NamePlace} place
   */
  const findName = async (intent, place) => {
    const from = { shown: trail.now().shown, isEdited: file.reader().isEdited };
    const source = project(place.path);
    const found = await lookedUp(source, { place, intent });
    // the panel went on to something else meanwhile, or another name was asked for
    if (found === 'overtaken' || trail.now().shown !== from.shown || file.reader().isEdited !== from.isEdited) return;
    if (found === undefined || !found.ok) {
      say(found === undefined ? 'Could not look the name up: the viewer did not answer.' : lookUpRefusals[found.error]);
      return;
    }
    if (goalsOf(intent, found)?.length === 0) {
      say(`No ${intent === 'definition' ? 'definition' : 'implementation'} of “${place.name}” found${whyNoneFound(found)}`);
      return;
    }
    const only = onlyGoal(intent, found, place);
    if (only !== undefined) {
      const path = samePath(only.path, place.path) ? place.path : only.path;
      trail.jump({ kind: 'file', target: { path, line: only.line, endLine: undefined } }, place.line);
      return;
    }
    const isKnown = projectShown?.key === keyOf(source);
    const files = projectFiles(source);
    // a project shown before keeps its tree; a new one reads it
    if (!isKnown) void files.view.reload();
    // the files may stand beside the code: Back leads to them as they were before the name was looked up
    const onBack = files.view.showName({ place, intent }, found);
    trail.jump({ kind: 'list', list: { ...filesListing(files, 'Back to what was found'), onBack } }, place.line);
  };

  /** Shows something opened from outside the panel. @param {Step} step */
  const open = (step) => {
    onOpen();
    go(trail.open, step);
  };
  /** @type {FilePanel} */
  const api = {
    open: (target) => open(stepTo(target)),
    follow: (target) => go(trail.follow, stepTo(target)),
    showChanges(source) {
      const changes = createChangesView({ ...source, openFile: (path) => openFromList({ path, line: undefined, endLine: undefined }) });
      changes.element.replaceChildren(h('div', { className: 'panel-message', text: 'Reading the branch…' }));
      open(listStep(changes, { name: 'Branch changes', short: 'Changes', icon: 'branch', back: "Back to the branch's changes" }));
    },
    showHistory: (history) => open(listStep(history, { name: 'History', icon: 'history', back: 'Back to the history' })),
    showNotesHistory: (history) => open(listStep(history, { name: 'Notes history', icon: 'history', back: 'Back to the notes history' })),
    showNote(note) {
      const { id, session, element, reload, summary, name, actions } = note;
      open({ kind: 'note', id, session, list: { element, reload, summary, name, icon: 'note', back: undefined, beside: false, actions, note } });
    },
    showFolder: (path) => open(filesOf(path)),
    showProject: (source) => open({ kind: 'list', list: filesListing(projectFiles(source)) }),
    async listChanged(list) {
      if (holds(list)) await read(list);
    },
    notes: () => trail.lists().flatMap(({ note }) => note ?? []),
    pinsChanged: () => pin.refresh(),
    notesEditorChanged: file.remakeEditor,
    close: () => trail.putAway(),
    isOpen: () => trail.now().shown !== undefined,
    reopen() {
      const [latest] = trail.docs();
      if (latest === undefined) return false;
      api.showDoc(latest.key);
      return true;
    },
    docs: trail.docs,
    shownDoc: () => trail.now().doc,
    showDoc(key) {
      const doc = trail.docs().find((one) => one.key === key);
      if (doc === undefined) return;
      // there already, under what covers it on a phone
      if (key === trail.now().doc) return onOpen();
      if (doc.kind !== 'note' || doc.list !== undefined) return open(doc);
      // kept from before a reload: the page opens it, in the session it was opened from, and shows it here once it is read
      onOpen();
      openKeptNote(doc.id, doc.session);
    },
    forgetDoc: trail.forget,
  };

  linksButton.addEventListener('click', () => {
    const { shown } = trail.now();
    if (shown?.kind !== 'file') return;
    const { path } = shown.target;
    const { root, links } = project(path);
    const list = createLinksView({ path, root, load: () => links(path), openFile: openFromList, iconOf });
    go(trail.open, listStep(list, { name: 'Links', icon: 'links', back: "Back to the file's links" }));
  });
  reload.addEventListener('click', () => {
    const { shown } = trail.now();
    drawComputer();
    if (shown?.kind === 'file') file.reload();
    else if (shown !== undefined) void read(shown.list);
  });
  back.addEventListener('click', () => {
    const { shown } = trail.now();
    trail.back();
    if (shown?.kind === 'list') shown.list.onBack?.();
  });
  copyPath.addEventListener('click', () => {
    const { shown } = trail.now();
    if (shown?.kind === 'file') void copyTicked(copyPath, shown.target.path);
  });
  putAway.addEventListener('click', trail.putAway);
  // × closes the document shown for good: put away otherwise — its button, Esc, a swipe down on a phone — it stays among
  // the docs
  close.addEventListener('click', trail.closeForGood);
  return api;
}

/**
 * A list in place of a file, opened by a button of the page's or the panel's.
 * @param {ShownList} list
 * @param {{ name: string, short?: string, icon: string, back: string }} dress — short: its name on the way back to it, when
 *   it is another there; back: what the way back says of itself
 * @returns {ListStep}
 */
function listStep({ element, reload, summary }, { name, short = name, icon, back }) {
  const wayBack = { label: `← ${short}`, title: back };
  return { kind: 'list', list: { element, reload, summary, name: () => name, icon, back: wayBack, beside: false, actions: undefined } };
}

/**
 * What follows "No definition of a name found", by what a language server said of it.
 * @param {Extract<import('../model/name-lookup.js').NameFound, { ok: true }>} found
 */
function whyNoneFound(found) {
  const why = found.by === 'words' ? found.why : undefined;
  if (why === 'loading') return ' by the words alone. The language server is still reading the project: try again in a moment.';
  if (why === 'nothing') return ": the language server does not know the name. It knows a library's once the project's packages are restored, as a build does. Find uses shows where it is.";
  return ' in the project: it may come from a library, or be written in a way not recognised. Find uses shows where it is.';
}

/**
 * @param {FileTarget} target
 * @returns {string}
 */
function lineLabel(target) {
  if (target.line === undefined) return '';
  return target.endLine === undefined ? `line ${target.line}` : `lines ${target.line}–${target.endLine}`;
}
