// @ts-check
// Right-hand panel: a file linked from the feed, drawn by file-views by what it is — a markdown document or a page, a
// table with its columns coloured, text and code with the target line marked, a picture, a PDF or a Word document as
// its pages. The panel holds its header — the file's name and path, buttons to show the source, run a page's scripts,
// edit the file here, open it in the editor or in VS Code in the browser, reload, copy its text, close; a small one
// beside the path copies it — and tells
// file-views where the viewer's
// files are. In place of a file it shows a list — the changes of the session's branch, or its project's files and
// their search — and a file opened from it has a way back to it. A text file is edited in the panel itself
// (file-editor.js), CodeMirror loaded the first time it is. A name in the code leads to where it is defined and used
// (code-names.js), the way back to the code as it was left.
import { folderAddress } from '../model/folder-address.js';
import { isRecord, text } from '../model/narrow.js';
import { goalsOf, onlyGoal } from '../model/name-lookup.js';
import { samePath } from '../model/project.js';
import { createCodeNames } from './code-names.js';
import { copyTicked } from './copy-ticked.js';
import { h } from './dom.js';
import { createChangesView } from './changes-view.js';
import { createLinksView } from './links-view.js';
import { createProjectView } from './project-view.js';
import { createFileEditor } from './file-editor.js';
import { createFileBlame } from './file-blame.js';
import { wrapFileLines } from './file-wrap.js';
import { fileLinkTarget, linkFileRefs, linkRelativeRefs, markFileLink } from './file-links.js';
import { onComputer } from './on-computer.js';
import { icon } from './icons.js';
import { createResizer, restoreWidth } from './resizer.js';
import { createPinButton } from './pin-button.js';

/**
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {import('../model/name-lookup.js').NameIntent} NameIntent
 * @typedef {import('../model/name-lookup.js').NamePlace} NamePlace
 * @typedef {Omit<import('./project-view.js').ProjectSource, 'openFile' | 'iconOf' | 'order'>} ProjectSource
 * @typedef {ProjectSource & { links: (path: string) => Promise<import('../model/project.js').FileLinks | undefined> }} Project
 *   — a file's project: its folders, its search, a file's links in it
 * @typedef {{ open: (target: FileTarget) => void, follow: (target: FileTarget) => void, notesEditorChanged: () => void, showChanges: (source: Omit<import('./changes-view.js').ChangesSource, 'openFile'>) => void, showHistory: (history: ShownList) => void, showNote: (note: ShownList & { id: string, session: string, name: () => string, actions: HTMLElement }) => void, listChanged: (list: ShownList) => Promise<void>, showNotesHistory: (history: ShownList) => void, showProject: (source: ProjectSource) => void, showFolder: (path: string) => void, pinsChanged: () => void, findName: (intent: NameIntent, place: NamePlace) => Promise<void>, close: () => void, escape: () => void, isOpen: () => boolean, reopen: () => boolean, docs: () => readonly DocShown[], shownDoc: () => string | undefined, showDoc: (key: string) => void, forgetDoc: (key: string) => void, top: HTMLElement }} FilePanel
 *   — open: a file opened fresh from outside the panel; follow: a link followed from the document shown now, keeping
 *   the way back to it; showChanges: the branch's changes in place of a file, read from the source; showHistory: the conversations of
 *   herdr's tabs (history-view.js); showProject: the project's files; pinsChanged: the pin over a file drawn again for
 *   the files pinned now; listChanged: a list drawn again, changed elsewhere — the panel's title too, if it is the one
 *   shown;
 *   escape: Escape pressed — what came last put away: the commit behind a line, or the panel;
 *   findName: a name in a file's code looked up in its project — its one definition gone to, or its one implementation;
 *   several of them, and its uses, listed — the way back leading to the code it was in;
 *   docs: the documents shown — files, notes — the latest first, kept once the panel is put away until closed for good
 *   by ×, docked under the feed; shownDoc: the one shown now, none while the panel shows none — a list, or nothing;
 *   showDoc: one of them shown again; forgetDoc: one closed for good — the
 *   panel put away, if it shows it: a note removed is left at once; top: its
 *   grip and head — on a phone, what the sheet is pulled down by
 * @typedef {{ view: 'document' | 'source', scrollTop: number }} ReadingPlace
 * @typedef {{ key: string, kind: 'file', name: string, path: string, line?: number, endLine?: number, place?: ReadingPlace } | { key: string, kind: 'note', name: string, id: string, session: string, place?: ReadingPlace }} KeptDoc
 *   — a document put away as this browser keeps it over a reload: a file by its path and line, a note by its id and the
 *   session it was opened from — and the name its card shows
 * @typedef {{ read: () => unknown, write: (docs: readonly KeptDoc[]) => void }} KeptDocs — where this browser keeps them
 * @typedef {{ key: string, kind: 'file', target: FileTarget, place?: ReadingPlace } | { key: string, kind: 'note', id: string, session: string, name: string, listing: Listing | undefined, place?: ReadingPlace }} PanelDoc
 *   — a document the panel holds; a note's listing is there once it is shown in this page: a note kept from before a
 *   reload has its name alone, and is opened again by the page
 * @typedef {{ key: string, kind: 'file' | 'note', name: string }} DocShown — a document the panel holds: a file, by its
 *   path; a note, by its id
 * @typedef {{ places: import('./editor-opener.js').PlaceFinder, show: (path: string) => void }} FileManager — where the
 *   browser is; show: a file shown in its folder in the computer's file manager
 * @typedef {(path: string, line: number | undefined) => void} OpenInVsCode — a file opened in VS Code in the browser at
 *   its line, in its project's folder, in a tab of its own
 * @typedef {{ nameOf: (path: string) => string | undefined, answers: (name: string) => Promise<boolean> }} OtherComputers —
 *   nameOf: the other computer a path is on, none for one on the viewer's own; answers: whether the viewer there does now
 * @typedef {{ element: HTMLElement, reload: () => Promise<void>, summary: () => string | undefined }} ShownList — a list drawn
 *   by its own view: reload draws it anew, summary goes under the panel's title
 * @typedef {ShownList & { name: () => string, icon: string, back: string, backTitle: string, beside: boolean, actions: HTMLElement | undefined, pinned?: () => { path: string, kind: 'file' | 'folder' } }} Listing
 *   — pinned: what the pin over the list pins — of a project's files, what is chosen in its tree
 *   — name: the panel's title, as it is now
 *   — actions: the list's own buttons — a note's — in the panel's head before ↻, in one row with the panel's
 *   — beside: a file opened from the list shows beside it, the list staying on the left — the project's files
 *   — a list in place of a file; name: the panel's title over it; back: the button's word for the way back to it
 * @typedef {{ kind: 'file', target: FileTarget, view: 'document' | 'source' | 'edit', scrollTop: number } | { kind: 'note', key: string, listing: Listing, scrollTop: number } | { kind: 'list', listing: Listing, scrollTop: number }} TrailEntry
 *   — what was left by following a link inside it, or a name in its code: returned to by the panel's Back button; list:
 *   a name's definitions and uses, one of them opened
 */

/** The documents kept once shown, at most: the earliest go past them. */
const mostDocsKept = 8;
/** Steps kept in the document link trail, at most. */
const maxTrail = 50;

/**
 * @param {string} path
 * @returns {string} — its last part
 */
function fileNameOf(path) {
  return path.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? path;
}

/** What tells a project from another: its folder, and how its files are listed. @param {ProjectSource} source */
function keyOf({ root, key = '' }) {
  return `${key}:${root}`;
}

/**
 * @param {FileTarget} first
 * @param {FileTarget} second
 */
function sameTarget(first, second) {
  return first.path.replaceAll('\\', '/') === second.path.replaceAll('\\', '/') && first.line === second.line && first.endLine === second.endLine;
}

/**
 * @param {TrailEntry} entry
 * @returns {string}
 */
function trailLabel(entry) {
  switch (entry.kind) {
    case 'file':
      return fileNameOf(entry.target.path);
    case 'note': {
      const title = entry.listing.name().trim();
      return title === '' ? 'Note' : title;
    }
    case 'list':
      return entry.listing.name();
    default: {
      /** @type {never} */
      const unknown = entry;
      throw new Error(`unknown trail entry ${String(unknown)}`);
    }
  }
}

/**
 * @param {TrailEntry} entry
 * @returns {string}
 */
function trailTitle(entry) {
  switch (entry.kind) {
    case 'file':
      return entry.target.path;
    case 'note': {
      const title = entry.listing.name().trim();
      return title === '' ? 'the note' : title;
    }
    case 'list':
      return 'what was found';
    default: {
      /** @type {never} */
      const unknown = entry;
      throw new Error(`unknown trail entry ${String(unknown)}`);
    }
  }
}

/** @type {Readonly<Record<string, string>>} */
const refusals = {
  'not-found': 'File not found: it was deleted, renamed, or the path is not exact.',
  'too-large': 'The file is larger than 20 MB and is not shown.',
  binary: 'This is not a text file.',
  'not-a-file': 'This is a folder, not a file.',
  'not-absolute': 'The path is not absolute — it is unclear which folder it is relative to.',
};

/** Why there is no blame beside the code. */
/** @type {Readonly<Record<Exclude<import('./file-blame.js').BlameOutcome, 'shown' | 'left'>, string>>} */
const blameRefusals = {
  'no-history': 'git has no history of this file: it is not committed yet.',
  'not-a-repository': 'The file is not in a git repository.',
  'no-git': "git is not installed on the viewer's computer.",
  'too-slow': "git did not finish in a minute: the file's history is too long.",
  'not-found': 'The file is no longer there.',
  'not-a-file': 'This is a folder, not a file.',
  'not-absolute': 'The path is not absolute — it is unclear which folder it is relative to.',
  unanswered: 'Could not get the blame from the viewer.',
};

/** Why a name was not looked up. */
/** @type {Readonly<Record<Extract<import('../model/name-lookup.js').NameFound, { ok: false }>['error'], string>>} */
const lookUpRefusals = {
  'not-absolute': "The project's folder is not an absolute path.",
  'not-found': "The project's folder is no longer there.",
  'not-a-folder': "The project's folder is a file.",
  'bad-pattern': 'This is not a name git can look for.',
  'no-git': "git is not installed on the viewer's computer: there is no search.",
};
/** What follows "No definition of a name found", by what a language server said of it. */
const noneFound = {
  loading: ' by the words alone. The language server is still reading the project: try again in a moment.',
  nothing: ": the language server does not know the name. It knows a library's once the project's packages are restored, as a build does. Find uses shows where it is.",
  else: ' in the project: it may come from a library, or be written in a way not recognised. Find uses shows where it is.',
};
/** A look-up that takes longer says that it is on. */
const slowLookUpMs = 500;

/** Why the editor did not open the file. */
/** @type {Readonly<Record<string, string>>} */
const editorRefusals = {
  'not-a-file': 'The editor did not open it: the file is not there.',
  'no-project': 'The editor did not open it: there is no project folder (.sln, .slnx or .git) above the file.',
  'not-started': "The editor did not start: check the viewer's --editor-command.",
  'no-editor': 'The viewer has no editor to open files in.',
  'runs-it': 'The editor did not open it: the program set for this kind of file runs it, and none is set to edit it.',
};
const elsewhere = "The editor opens on the viewer's computer, and this browser is on another one.";
const keptOut =
  'This browser keeps the page from the apps on this computer, so it cannot tell whether the viewer runs here. Allow “Apps on device” (in older Chrome, “Local network access”) for this site — the icon left of the address — and press the button again.';

/** @type {import('./resizer.js').PanelWidth} */
const panelWidth = { property: '--panel-width', storageKey: 'viewer.panelWidth' };
/** Where it is kept whether the project's files are hidden beside a file. */
const treeKey = 'viewer.panelTree';
const wrapKey = 'viewer.panelWrap';
/** Where it is kept whether files open with their blame beside the code. */
const blameKey = 'viewer.panelBlame';
/** A kind of document with colours of its own: a PDF's pages, a Word document's paper. */
/** @typedef {'pdf' | 'docx'} OwnColoured */
/**
 * Where it is kept, for each kind of document with colours of its own, whether it shows in them in the dark theme, not
 * dimmed: a PDF in its own colours does not decide for a Word document.
 * @type {Readonly<Record<OwnColoured, string>>}
 */
const coloursKeys = { pdf: 'viewer.pdfColours', docx: 'viewer.docxColours' };

/** @param {string} key */
function recall(key) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return ''; // storage is unavailable — the files shown
  }
}

/** @param {OwnColoured} kind @returns {'dimmed' | 'own'} — how documents of the kind show in the dark theme */
function coloursKept(kind) {
  return recall(coloursKeys[kind]) === 'own' ? 'own' : 'dimmed';
}

/** @param {string} key @param {string} value — empty: nothing kept */
function remember(key, value) {
  try {
    if (value === '') localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage is unavailable — kept for this page only
  }
}

/**
 * @param {{ onDocs: () => void, markdownEditor: import('./file-editor.js').MakeEditor, notesEngine: import('./file-editor.js').NotesEngine, keptDocs: KeptDocs, openKeptNote: (id: string, session: string) => void, panel: HTMLElement, layout: HTMLElement, editor: import('./editor-opener.js').EditorOpener, vscode: Promise<OpenInVsCode | undefined>, fileManager: FileManager, computers: OtherComputers, project: (path: string) => Project, folder: (root: string) => Project, iconOf: import('./file-icons.js').IconOf, pins: import('./pin-button.js').PinFiles, folderOrder: import('./project-view.js').ProjectSource['order'] }} parts —
 *   folder: a folder linked, as a project of its own; vscode: none when the viewer runs no VS Code; fileManager: the
 *   file shown in its folder, from a browser on the viewer's computer; computers: whose files open here too;
 *   editor: opens the file at its line in the editor of the viewer's computer, from a browser there; project: the
 *   project a file is in, its folders and its search; pins: the files pinned beside the open session (pin-button.js);
 *   markdownEditor: a markdown file edited as a note is, in the notes' editor (markdown-file-editor.js); notesEngine: the
 *   notes' editor switched over such a file — notesEditorChanged makes it anew; keptDocs: the documents put away, kept
 *   over a reload; openKeptNote: a note kept, opened again by the page — it shows it in the panel; onDocs: its
 *   documents changed, or it was opened or put away — the dock under the feed drawn anew; folderOrder: how the projects'
 *   trees are listed — by name, or by date modified — as the page keeps it
 * @returns {FilePanel}
 */
export function createFilePanel({ onDocs, markdownEditor, notesEngine, keptDocs, openKeptNote, panel, layout, editor, vscode, fileManager, computers, project, folder, iconOf, pins, folderOrder }) {
  const name = h('div', { className: 'panel-name' });
  /** What the panel shows, at the head of its title: the file's icon, or the list's */
  const headIcon = h('span', { className: 'panel-icon' }, [icon('read')]);
  const pathText = h('span', { className: 'panel-path-text' });
  // the file's path copied: a small button beside it
  const copyPath = h('button', { className: 'icon-button panel-path-copy', title: 'Copy path', attrs: { type: 'button', 'aria-label': 'Copy path' } }, [icon('copy')]);
  copyPath.hidden = true;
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
  // the other computer the file, or the folder listed, is on
  const computer = h('span', { className: 'panel-computer', attrs: { hidden: '' } });
  const inEditor = panelButton('external', 'Open in the editor at this line');
  inEditor.classList.add('panel-editor');
  inEditor.hidden = true;
  // reached through the viewer: from any browser
  const inVsCode = panelButton('code', "Open in VS Code at this line, in the file's project");
  inVsCode.classList.add('panel-vscode');
  inVsCode.hidden = true;
  // the file in its folder, on the viewer's computer: the button there only — and over a file, not a list
  const inFolder = panelButton('folder-open', "Show the file in its folder, in the computer's file manager");
  inFolder.classList.add('panel-folder');
  const inFolderSlot = h('span', { className: 'panel-folder-slot', attrs: { hidden: '' } }, [inFolder]);
  onComputer(inFolder, fileManager.places, () => {
    if (current !== undefined) fileManager.show(current.path);
  });
  // a document drawn, or its text: one button, showing and named for the view it switches to
  const view = panelButton('file-code', 'Show the source');
  view.classList.add('panel-view-toggle');
  view.hidden = true;
  // a page's scripts: off until asked
  const scripts = panelButton('skill', "Run the page's scripts");
  scripts.classList.add('panel-scripts');
  scripts.hidden = true;
  // a PDF or a Word document in the dark theme: dimmed — a PDF's pages inverted, a Word document's paper dark
  // (style.css) — or in its own colours, as this browser keeps it for the kind
  const dim = panelButton('sun', '');
  dim.classList.add('panel-dim');
  dim.hidden = true;
  // the file's text edited here, and back to the file shown
  const editHere = panelButton('edit', 'Edit the file here');
  editHere.classList.add('panel-edit');
  editHere.hidden = true;
  const wrap = panelButton('wrap', 'Wrap long lines');
  wrap.classList.add('panel-wrap');
  wrap.setAttribute('aria-label', wrap.title);
  wrap.hidden = true;
  // who last changed each line, beside the code
  const blame = panelButton('blame', 'Blame: who last changed each line');
  blame.classList.add('panel-blame');
  blame.setAttribute('aria-label', 'Blame');
  blame.hidden = true;
  // what the file imports and what imports it
  const linksButton = panelButton('links', 'Links: what the file imports, and what imports it');
  linksButton.classList.add('panel-links');
  linksButton.hidden = true;
  // beside the project's files: the file the whole panel, the files hidden — and back
  const treeToggle = panelButton('widen', 'Hide the files: the file the whole panel');
  treeToggle.classList.add('panel-tree');
  treeToggle.hidden = true;
  const reload = panelButton('reload', 'Reload file');
  reload.classList.add('panel-reload');
  // a list's own buttons — a note's — before ↻, in one row with the panel's
  const listActions = h('span', { className: 'panel-list-actions', attrs: { hidden: '' } });
  // the file's text copied — the text edited, while it is edited here
  const copy = panelButton('copy', "Copy the file's text");
  copy.classList.add('panel-copy');
  // the file pinned beside the open session, in its outline
  const pin = createPinButton(pins);
  // the document put away — Esc too — kept under the feed to open again; × closes it for good
  const putAway = panelButton('minimize', 'Put away (Esc): kept under the feed, to open again');
  putAway.classList.add('panel-put-away');
  putAway.hidden = true;
  const close = panelButton('cross', 'Close');
  // a file opened from a list — the branch's changes, the project's files — or by a link inside a document goes back to it
  const back = h('button', { className: 'panel-back', attrs: { type: 'button' } });
  back.hidden = true;
  const body = h('div', { className: 'panel-body' });
  let wrapped = recall(wrapKey) === 'on';
  /** @type {(() => void) | undefined} */
  let unwrap;
  const showWrap = () => {
    wrap.setAttribute('aria-pressed', String(wrapped));
    wrap.title = wrapped ? 'Scroll long lines sideways' : 'Wrap long lines';
  };
  showWrap();
  wrap.addEventListener('click', () => {
    if (wrap.hidden || current === undefined) return;
    wrapped = !wrapped;
    unwrap?.();
    unwrap = wrapped ? wrapFileLines(body, current) : undefined;
    showWrap();
    remember(wrapKey, wrapped ? 'on' : '');
  });
  const blameBeside = createFileBlame({ body });
  const pressBlame = (/** @type {boolean} */ on) => {
    blame.setAttribute('aria-pressed', String(on));
    blame.title = on ? 'Hide who last changed each line' : 'Blame: who last changed each line';
  };
  pressBlame(false);
  const showBlame = async (/** @type {FileTarget} */ target) => {
    pressBlame(true);
    const outcome = await blameBeside.show(target);
    if (outcome !== 'shown' && outcome !== 'left') pressBlame(false);
    return outcome;
  };
  blame.addEventListener('click', async () => {
    if (current === undefined) return;
    if (blame.getAttribute('aria-pressed') === 'true') {
      blameBeside.hide();
      pressBlame(false);
      remember(blameKey, '');
      return;
    }
    const outcome = await showBlame(current);
    // files opened after show it too, once it has shown
    if (outcome === 'shown') remember(blameKey, 'on');
    else if (outcome !== 'left') say(blameRefusals[outcome]);
  });
  const names = createCodeNames({
    body,
    onName: (intent, { name, line, column, owner, role }, text) => {
      if (current !== undefined) void api.findName(intent, { name, path: current.path, line, column, owner, role, text });
    },
  });
  // a file link inside a document opens in the panel, keeping the way back; a diagram drawn smaller to fit the panel
  // shows at its own size on a click — scrolling sideways — and fits again on the next (style.css)
  body.addEventListener('click', (event) => {
    const link = event.target instanceof window.Element ? event.target.closest('a.file-link') : null;
    const target = link === null ? undefined : fileLinkTarget(link);
    if (target !== undefined) {
      event.preventDefault();
      api.follow(target);
      return;
    }
    const picture = event.target instanceof window.Element ? event.target.closest('.fv-diagram > img') : null;
    picture?.parentElement?.classList.toggle('natural-size');
  });
  // what the panel says of a button pressed: over the file, which may be scrolled far from its top
  const note = h('div', { className: 'panel-message panel-note', attrs: { hidden: '', role: 'status' } });
  // that the other computer it is on does not answer: what is under it tells only that the file did not come
  const away = h('div', { className: 'panel-message panel-note panel-away', attrs: { hidden: '', role: 'status' } });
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
  close.classList.add('panel-close');
  // the panel's top: a grip — on a phone, where the panel is a sheet to pull down — and the head, its buttons in a row of
  // their own there, under the file's name
  const top = h('div', { className: 'panel-top' }, [
    h('div', { className: 'panel-grip', attrs: { 'aria-hidden': 'true' } }),
    h('header', { className: 'panel-head' }, [back, treeToggle, h('div', { className: 'panel-title' }, [h('div', { className: 'panel-name-row' }, [headIcon, name, where, computer]), path]), h('div', { className: 'panel-tools' }, [scripts, dim, view, editHere, wrap, blame, linksButton, inEditor, inVsCode, inFolderSlot, listActions, reload, pin.element, copy]), putAway, close]),
  ]);
  panel.replaceChildren(
    resizer,
    side,
    h('div', { className: 'panel-main' }, [
      top,
      note,
      away,
      body,
      names.bar,
      blameBeside.card,
    ]),
  );
  /** @type {FileTarget | undefined} */
  let current;
  /** The panel's count of loads: in a picture's address, it makes Reload fetch it again — a page reuses a picture it
   * has loaded from the same address. */
  let loads = 0;
  /** How a document shows: drawn, or its text — at a line a link names. */
  /** @type {'document' | 'source'} */
  let mode = 'document';
  /** Whether the page shown runs its scripts. */
  /** @type {'on' | 'off'} */
  let pageScripts = 'off';
  /** How a document with colours of its own shows in the dark theme, each kind as this browser keeps it. */
  /** @type {Record<OwnColoured, 'dimmed' | 'own'>} */
  let colours = { pdf: coloursKept('pdf'), docx: coloursKept('docx') };
  /** The kind of the document shown, when it has colours of its own. */
  /** @type {OwnColoured | undefined} */
  let coloured;
  /** The document's look on the panel, and the button saying what a press does: over a document with colours of its own. */
  const showColours = () => {
    dim.hidden = coloured === undefined;
    if (coloured === undefined) return;
    const own = colours[coloured] === 'own';
    body.classList.toggle('own-colours', own);
    dim.replaceChildren(icon(own ? 'moon' : 'sun'));
    dim.title = own ? 'Dim the document for the dark theme' : 'Show the document in its own colours';
  };
  /** The list shown, or kept for the way back from a file opened from it. */
  /** @type {Listing | undefined} */
  let listing;
  let showingList = false;
  let backToList = false;
  /** The documents left by following links inside them, latest last. @type {TrailEntry[]} */
  let trail = [];
  const clearTrail = () => {
    trail = [];
  };
  /** @param {TrailEntry} entry */
  const pushTrail = (entry) => {
    trail.push(entry);
    if (trail.length > maxTrail) trail.shift();
  };
  const updateBack = () => {
    const previous = trail.at(-1);
    if (previous !== undefined) {
      back.textContent = `← ${trailLabel(previous)}`;
      back.title = `Back to ${trailTitle(previous)}`;
      back.classList.add('to-doc');
      back.hidden = false;
      return;
    }
    back.classList.remove('to-doc');
    if (!showingList && backToList && listing !== undefined) {
      back.textContent = listing.back;
      back.title = listing.backTitle;
      back.hidden = false;
      return;
    }
    back.hidden = true;
  };
  /**
   * The documents the panel showed — files, notes — the latest first, kept once it is put away, until closed for good;
   * the one shown now, if it is one of them.
   */
  /** @type {PanelDoc[]} */
  let docs = keptBefore(keptDocs.read());
  /** The documents kept by this browser as they are now. */
  const keepDocsOver = () =>
    keptDocs.write(
      docs.map((doc) =>
        doc.kind === 'file'
          ? { key: doc.key, kind: 'file', name: fileNameOf(doc.target.path), path: doc.target.path, ...(doc.place && { place: doc.place }), ...(doc.target.line === undefined ? {} : { line: doc.target.line }), ...(doc.target.endLine === undefined ? {} : { endLine: doc.target.endLine }) }
          : { key: doc.key, kind: 'note', name: doc.listing?.name() ?? doc.name, id: doc.id, session: doc.session, ...(doc.place && { place: doc.place }) },
      ),
    );
  /** @type {string | undefined} */
  let docShown;
  /** @param {(typeof docs)[number]} doc */
  const keepDoc = (doc) => {
    docs = [doc, ...docs.filter((one) => one.key !== doc.key)].slice(0, mostDocsKept);
    keepDocsOver();
    docShown = doc.key;
    putAway.hidden = false;
  };
  const rememberPlace = () => {
    if (docShown === undefined || (!fileReady && !showingList)) return;
    /** @type {ReadingPlace} */
    const place = { view: showingList ? 'document' : mode, scrollTop: readingTop() };
    docs = docs.map((doc) => doc.key === docShown ? { ...doc, place } : doc);
    keepDocsOver();
  };
  /** The file drawn: let go of before the panel shows something else. */
  /** @type {import('file-views').FileView | undefined} */
  let shown;
  /** @type {import('file-views').PageScroll | undefined} */
  let pageScroll;
  let fileReady = false;
  const readingTop = () => pageScroll?.get() ?? body.scrollTop;
  const releaseFile = () => {
    asked++;
    unwrap?.();
    unwrap = undefined;
    wrap.hidden = true;
    blameBeside.leave();
    blame.hidden = true;
    names.leave();
    shown?.dispose();
    shown = undefined;
    pageScroll = undefined;
    fileReady = false;
  };
  /**
   * file-views, which draws the files — 300 KB that runs a start of its own as it loads, and most pages never show a
   * file here — asked for the first time one is shown; out of the viewer's reach, asked for again the next time.
   * @type {Promise<typeof import('file-views')> | undefined}
   */
  let views;
  const fileViews = () => {
    views ??= import('file-views').catch((error) => {
      views = undefined;
      throw error;
    });
    return views;
  };
  /** What the panel's body was asked to show last: a file drawn once file-views has come is not if another was since. */
  let asked = 0;
  /** The file's text edited in the panel, in place of the file drawn. */
  const editorHere = createFileEditor({
    fetchFile: (url, init) => fetch(url, init),
    // a markdown file as a note is edited, any other as code
    makeEditor: async (host, options) => (/\.(?:md|markdown)$/i.test(options.path) ? markdownEditor(host, options) : (await import('./code-editor.js')).createCodeEditor(host, options)),
    onName: (intent, place) => void api.findName(intent, place),
    notesEngine,
  });
  /** The project's files shown last: shown again as they were left for the same project. */
  /** @type {{ key: string, view: ReturnType<typeof createProjectView> } | undefined} */
  let projectShown;
  let editing = false;

  /** @type {import('file-views').Host} */
  const host = {
    // a path that turns out to be a folder shows its files
    text: async (file) => {
      const reply = await readText(file);
      if (!reply.ok && reply.folder && current?.path === file) openFolder(file);
      return reply;
    },
    documentUrl: folderAddress,
    imageUrl: (file) => `/api/file/image?path=${encodeURIComponent(file)}&load=${loads}`,
    assets: new URL('../vendor/file-views/', import.meta.url).href,
    fileLink: markFileLink,
    theme: () => {
      const chosen = document.documentElement.dataset.theme;
      return chosen === 'dark' || (chosen !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    },
  };

  /**
   * The buttons over the panel, for what the file is and how it shows.
   * @param {import('file-views').FileKind} kind
   * @param {boolean} sourced — whether the file has a source to show beside its drawing
   */
  const dress = (kind, sourced) => {
    editHere.hidden = !editable(kind);
    linksButton.hidden = !editable(kind);
    copy.hidden = !editable(kind);
    editHere.classList.toggle('on', editing);
    editHere.title = editing ? 'Show the file' : 'Edit the file here';
    reload.hidden = editing;
    view.hidden = editing || !sourced;
    const other = mode === 'document' ? { icon: 'file-code', title: 'Show the source' } : { icon: 'file-text', title: 'Show as a document' };
    view.replaceChildren(icon(other.icon));
    view.title = other.title;
    view.setAttribute('aria-label', other.title);
    scripts.hidden = editing || kind !== 'html' || mode !== 'document';
    coloured = kind === 'pdf' || kind === 'docx' ? kind : undefined;
    showColours();
    scripts.classList.toggle('on', pageScripts === 'on');
    scripts.title = pageScripts === 'on' ? "Stop the page's scripts" : "Run the page's scripts — in a sandbox, out of reach of this page";
  };

  // Text views replace the loading message in the next handler of the same promise.
  /** @param {FileTarget} target @param {() => void} ready @returns {import('file-views').Host} */
  const hostForLoad = (target, ready) => ({
    ...host,
    // paths in the document's text open in the panel too: whole ones, and those from a folder it does not tell
    decorate(doc) {
      linkFileRefs(doc);
      void linkRelativeRefs(doc, target.path).catch((error) => console.warn("A document's paths were not linked", error));
    },
    text(file) {
      const pending = host.text(file);
      void pending.then((reply) => {
        if (reply.ok) queueMicrotask(ready);
      });
      return pending;
    },
  });

  /**
   * @param {FileTarget} target
   * @param {number} [restoreScroll]
   */
  const load = (target, restoreScroll) => {
    loads++;
    releaseFile();
    const now = asked;
    stopEditing();
    void fileViews().then(
      ({ hasSource, kindOfPath, renderFile }) => {
        if (now !== asked) return;
        const kind = kindOfPath(target.path);
        dress(kind, hasSource(kind));
        // on a touch screen a page's frame grows as tall as the page and the panel scrolls it: an iPhone scrolls no
        // frame in the sheet, the swipe going to the session behind it
        const frames = window.matchMedia('(pointer: coarse)').matches ? 'grow' : 'scroll';
        // Keep the previous place until the content actually replaces the loading message.
        /** @param {import('file-views').PageScroll} [scroll] */
        const ready = (scroll) => {
          if (now !== asked) return;
          fileReady = true;
          wrap.hidden = body.querySelector('.fv-text > .fv-code') === null;
          blame.hidden = wrap.hidden;
          pressBlame(false);
          if (!blame.hidden && recall(blameKey) === 'on') void showBlame(target);
          if (wrapped && !wrap.hidden) unwrap = wrapFileLines(body, target);
          pageScroll = scroll;
          if (restoreScroll === undefined) return;
          if (scroll) scroll.set(restoreScroll);
          else body.scrollTop = restoreScroll;
        };
        body.scrollTop = 0;
        shown = renderFile(body, target, { view: mode, scripts: pageScripts, frames }, hostForLoad(target, ready));
        if (kind === 'image') body.querySelector('img')?.addEventListener('load', () => ready(), { once: true });
        void shown.document.then((docView) => {
          if (docView) ready(docView.scroll);
        });
      },
      () => {
        if (now === asked) body.replaceChildren(h('div', { className: 'panel-message', text: 'The file cannot be shown: the viewer is out of reach.' }));
      },
    );
  };
  /** The file's text in the editor, at the line shown. */
  const startEditing = (/** @type {FileTarget} */ target) => {
    releaseFile();
    const now = asked;
    editing = true;
    body.classList.add('editing');
    body.replaceChildren(editorHere.element);
    void editorHere.open(target);
    void fileViews().then(
      ({ hasSource, kindOfPath }) => {
        if (now !== asked) return;
        const kind = kindOfPath(target.path);
        dress(kind, hasSource(kind));
      },
      () => undefined, // the buttons stay as the file shown had them
    );
  };
  /** Changes left unsaved stay with the editor, for the next time the file is edited. */
  const stopEditing = () => {
    if (!editing) return;
    editorHere.leave();
    editing = false;
    body.classList.remove('editing');
  };

  let computersShown = 0;
  /**
   * The other computer what is shown is on, by its name, and whether it does not answer.
   * @param {string | undefined} path — none for what is on no disk
   */
  const showComputerOf = (path) => {
    const turn = ++computersShown;
    const named = path === undefined ? undefined : computers.nameOf(path);
    computer.textContent = named ?? '';
    computer.hidden = named === undefined;
    away.hidden = true;
    if (named === undefined) return;
    void computers.answers(named).then((answers) => {
      if (answers || turn !== computersShown) return;
      away.textContent = `${named} does not answer: it may be off or asleep, or the way to it is down.`;
      away.hidden = false;
    });
  };
  /** @param {string} message */
  const say = (message) => {
    note.textContent = message;
    note.hidden = false;
  };
  /** @param {import('../model/machine.js').EditorReach} reach */
  const offerEditor = (reach) => {
    inEditor.hidden = reach !== 'same' && reach !== 'unknown' && reach !== 'blocked';
    inEditor.title = reach === 'same' ? 'Open in the editor at this line' : "Open in the editor at this line — first checks that this browser is on the viewer's computer";
  };
  inEditor.addEventListener('click', async () => {
    const target = current;
    if (target === undefined) return;
    const known = await editor.reach();
    const reach = known === 'unknown' ? await editor.check() : known;
    offerEditor(reach);
    if (reach !== 'same') {
      say(reach === 'blocked' ? keptOut : elsewhere);
      return;
    }
    const reply = await editor.open(target.path, target.line ?? 1);
    if (!reply.ok) say(editorRefusals[reply.error] ?? 'The viewer did not answer.');
  });
  // known once the viewer tells it runs VS Code: a press opens the tab at once — a browser lets a page open one only
  // straight from a press
  /** @type {OpenInVsCode | undefined} */
  let openInVsCode;
  void vscode.then((openFile) => {
    openInVsCode = openFile;
  });
  inVsCode.addEventListener('click', () => {
    if (current !== undefined && openInVsCode !== undefined) openInVsCode(current.path, current.line);
  });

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
  /** The list on the left, the file on the right. */
  const showBeside = () => {
    if (listing === undefined) return;
    side.replaceChildren(listing.element);
    side.hidden = false;
    panel.classList.add('split');
    treeToggle.hidden = false;
  };
  /** The list back in the panel's body, or gone. */
  const stopBeside = () => {
    side.hidden = true;
    side.replaceChildren();
    panel.classList.remove('split');
    treeToggle.hidden = true;
  };
  /** The list in the panel, as it was left. */
  const showList = () => {
    if (listing === undefined) return;
    stopBeside();
    current = undefined;
    showingList = true;
    note.hidden = true;
    releaseFile();
    stopEditing();
    name.textContent = listing.name();
    headIcon.replaceChildren(icon(listing.icon));
    reload.title = 'Reload';
    showPath(listing.summary() ?? '');
    pathText.title = '';
    where.textContent = '';
    for (const button of [view, scripts, editHere, linksButton, inEditor, inVsCode, inFolderSlot, copy, copyPath]) button.hidden = true;
    updateBack();
    showPinOf(listing);
    showComputerOf(listing.pinned?.().path);
    listActions.replaceChildren(...(listing.actions === undefined ? [] : [listing.actions]));
    listActions.hidden = listing.actions === undefined;
    reload.hidden = false;
    panel.hidden = false;
    layout.classList.add('with-panel');
    body.replaceChildren(listing.element);
  };
  const readList = async () => {
    await listing?.reload();
    retitle();
  };
  /** The list shown under its title and summary as they are now. */
  const retitle = () => {
    if (!showingList || listing === undefined) return;
    name.textContent = listing.name();
    showPath(listing.summary() ?? '');
  };
  /** A list as it was read last. @param {Listing} shownList @param {number} [scrollTop] */
  const putListing = (shownList, scrollTop = 0) => {
    rememberPlace();
    listing = shownList;
    backToList = false;
    docShown = undefined;
    putAway.hidden = true;
    showList();
    body.scrollTop = scrollTop;
    onDocs();
  };
  /** @param {Listing} shownList @param {number} [scrollTop] */
  const showListing = (shownList, scrollTop) => {
    putListing(shownList, scrollTop);
    void readList();
  };
  /** @param {ProjectSource} source */
  const projectViewOf = (source) => {
    // the pin over the tree pins what is chosen in it
    const view = createProjectView({ ...source, openFile: openFromList, iconOf, order: folderOrder }, () => {
      if (showingList && listing !== undefined && listing.element === view.element) showPinOf(listing);
    });
    projectShown = { key: keyOf(source), view };
    return view;
  };
  /** The project's files as they were left, if they were shown last. @param {ProjectSource} source */
  const viewLeft = (source) => (projectShown?.key === keyOf(source) ? projectShown.view : undefined);
  /** @param {ReturnType<typeof createProjectView>} view @returns {Listing} */
  const filesListing = (view) => ({ ...view, name: () => 'Files', icon: 'folder', back: '← Files', backTitle: "Back to the project's files", beside: true, actions: view.actions, pinned: view.chosen });
  /** The pin over a list: what the list pins — none for a list of other things. @param {Listing} shownList */
  const showPinOf = (shownList) => {
    const item = shownList.pinned?.();
    pin.show(item?.path, item?.kind ?? 'file');
  };
  /** A file, or nothing, in place of the list: its buttons go with it. */
  const dropListActions = () => {
    listActions.hidden = true;
    listActions.replaceChildren();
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
  /** What the panel shows — a file, a note, a name's places — kept on the trail as it is, to come back to. */
  const leaveShown = () => {
    if (current !== undefined) pushTrail({ kind: 'file', target: current, view: editing ? 'edit' : mode, scrollTop: readingTop() });
    else if (showingList && listing !== undefined && docShown !== undefined) {
      const noteDoc = docs.find((one) => one.key === docShown && one.kind === 'note');
      if (noteDoc !== undefined) pushTrail({ kind: 'note', key: noteDoc.key, listing, scrollTop: body.scrollTop });
    }
  };
  /** A file opened from the list, with the way back to it — beside it, for the project's files. @param {FileTarget} target */
  const openFromList = (target) => {
    const onTrail = trail.findIndex((entry) => entry.kind === 'list' && entry.listing.element === listing?.element);
    // a name's places, come to from code: back to them, and from them to the code; opened from beside the file, too
    if (showingList && listing !== undefined && trail.length > 0) pushTrail({ kind: 'list', listing, scrollTop: body.scrollTop });
    else trail = trail.slice(0, onTrail + 1);
    if (listing?.beside === true) showBeside();
    backToList = true;
    showFile(target);
  };

  /** @param {string} path — a folder: its files, as a project of its own */
  const openFolder = (path) => {
    const source = folder(path.replace(/(?<=[^\\/:])[\\/]+$/, ''));
    showListing(filesListing(viewLeft(source) ?? projectViewOf(source)));
  };
  /**
   * @param {FileTarget} target
   * @param {{ view: 'document' | 'source' | 'edit', scrollTop: number }} [restored]
   */
  const showFile = (target, restored) => {
    // a folder written as one — its slash at the end — shows its files
    if (restored === undefined && /[\\/]$/.test(target.path)) {
      openFolder(target.path);
      return;
    }
    rememberPlace();
    current = target;
    fileReady = false;
    const place = restored && restored.view !== 'edit' ? { view: restored.view, scrollTop: restored.scrollTop } : undefined;
    keepDoc({ key: `file:${target.path}`, kind: 'file', target, ...(place && { place }) });
    onDocs();
    showingList = false;
    // the project's files beside the file keep their buttons in the head: they go by the file now, chosen in the tree
    if (panel.classList.contains('split') && listing?.actions !== undefined) {
      listActions.replaceChildren(listing.actions);
      listActions.hidden = false;
    } else dropListActions();
    note.hidden = true;
    // beside the project's files, or along a link trail, the way back stays
    updateBack();
    projectShown?.view.select(target.path);
    copyPath.hidden = false;
    pin.show(target.path);
    showComputerOf(target.path);
    // what opens it on the viewer's computer is for a file that is there
    const isHere = computers.nameOf(target.path) === undefined;
    inFolderSlot.hidden = !isHere;
    inEditor.hidden ||= !isHere;
    inVsCode.hidden ||= !isHere;
    void editor.reach().then((reach) => {
      if (current === target && isHere) offerEditor(reach);
    });
    void vscode.then((openFile) => {
      if (current === target && isHere) inVsCode.hidden = openFile === undefined;
    });
    name.textContent = target.path.split(/[\\/]/).pop() ?? target.path;
    headIcon.replaceChildren(iconOf(name.textContent, 'file', false));
    reload.title = 'Reload file';
    showPath(target.path);
    pathText.title = target.path;
    where.textContent = lineLabel(target);
    pageScripts = 'off';
    panel.hidden = false;
    layout.classList.add('with-panel');
    if (restored?.view === 'edit') {
      startEditing(target);
      return;
    }
    if (restored !== undefined) {
      mode = restored.view;
      load(target, restored.scrollTop);
      return;
    }
    // a page linked at a line opens its source there; a markdown document is read drawn — the feed links it at a line
    // mostly — its source, the line marked, a press away
    void fileViews().then(
      ({ kindOfPath }) => {
        if (current !== target) return;
        mode = target.line !== undefined && kindOfPath(target.path) !== 'markdown' ? 'source' : 'document';
        load(target);
      },
      () => {
        if (current === target) load(target);
      },
    );
  };

  const api = {
    /** @param {FileTarget} target */
    open(target) {
      clearTrail();
      backToList = panel.classList.contains('split');
      showFile(target);
    },
    /** @param {FileTarget} target */
    follow(target) {
      if (current === undefined || !sameTarget(current, target)) leaveShown();
      showFile(target);
    },
    /** @param {Omit<import('./changes-view.js').ChangesSource, 'openFile'>} source */
    showChanges(source) {
      clearTrail();
      const changes = createChangesView({ ...source, openFile: (file) => openFromList({ path: file, line: undefined, endLine: undefined }) });
      changes.element.replaceChildren(h('div', { className: 'panel-message', text: 'Reading the branch…' }));
      showListing({ ...changes, name: () => 'Branch changes', icon: 'branch', back: '← Changes', backTitle: "Back to the branch's changes", beside: false, actions: undefined });
    },
    /** @param {ShownList} history */
    showHistory(history) {
      clearTrail();
      showListing({ ...history, name: () => 'History', icon: 'history', back: '← History', backTitle: 'Back to the history', beside: false, actions: undefined });
    },
    /** @param {ShownList & { id: string, session: string, name: () => string, actions: HTMLElement }} note — a note opened from its name among the notes (note-panel.js), by its id, and the session it was opened from */
    showNote(note) {
      clearTrail();
      const noteListing = { ...note, icon: 'note', back: '← Note', backTitle: 'Back to the note', beside: false };
      const key = `note:${note.id}`;
      const previous = docs.find((doc) => doc.key === key);
      showListing(noteListing, previous?.place?.scrollTop);
      keepDoc({ key, kind: 'note', id: note.id, session: note.session, name: note.name(), listing: noteListing });
      onDocs();
    },
    /** @param {ShownList} history — the changes of the session's notes (notes-history-view.js) */
    showNotesHistory(history) {
      clearTrail();
      showListing({ ...history, name: () => 'Notes history', icon: 'history', back: '← Notes history', backTitle: 'Back to the notes history', beside: false, actions: undefined });
    },
    pinsChanged() {
      pin.refresh();
    },
    /** @param {ShownList} list */
    async listChanged(list) {
      await list.reload();
      if (listing?.element === list.element) retitle();
    },
    /** @param {string} path — a folder: its files, as a project of its own */
    showFolder(path) {
      clearTrail();
      openFolder(path);
    },
    /** @param {ProjectSource} source */
    showProject(source) {
      clearTrail();
      // the same project's files as they were left
      showListing(filesListing(viewLeft(source) ?? projectViewOf(source)));
    },
    /**
     * @param {NameIntent} intent
     * @param {NamePlace} place
     */
    async findName(intent, place) {
      const from = { file: current, editing };
      const source = project(place.path);
      const found = await lookedUp(source, { place, intent });
      // the panel went on to something else meanwhile, or another name was asked for
      if (found === 'overtaken' || current !== from.file || editing !== from.editing) return;
      if (found === undefined || !found.ok) {
        say(found === undefined ? 'Could not look the name up: the viewer did not answer.' : lookUpRefusals[found.error]);
        return;
      }
      if (goalsOf(intent, found)?.length === 0) {
        say(`No ${intent === 'definition' ? 'definition' : 'implementation'} of “${place.name}” found${noneFound[found.by === 'words' && (found.why === 'loading' || found.why === 'nothing') ? found.why : 'else']}`);
        return;
      }
      // the text edited comes back at the name, though the file was opened at another line
      if (current !== undefined && editing) current = { ...current, line: place.line, endLine: undefined };
      leaveShown();
      const only = onlyGoal(intent, found, place);
      if (only !== undefined) {
        showFile({ path: samePath(only.path, place.path) ? place.path : only.path, line: only.line, endLine: undefined });
        return;
      }
      // a project shown before keeps its tree; a new one reads it
      const known = viewLeft(source);
      const view = known ?? projectViewOf(source);
      if (known === undefined) showListing(filesListing(view));
      else putListing(filesListing(view));
      view.showName({ place, intent }, found);
    },
    close() {
      rememberPlace();
      clearTrail();
      stopBeside();
      current = undefined;
      listing = undefined;
      showingList = false;
      backToList = false;
      dropListActions();
      updateBack();
      releaseFile();
      stopEditing();
      panel.hidden = true;
      layout.classList.remove('with-panel');
      docShown = undefined;
      onDocs();
    },
    /** Escape pressed: the commit under the code put away, if one is shown — else the panel. */
    escape() {
      if (!blameBeside.closeCommit()) api.close();
    },
    isOpen: () => current !== undefined || showingList,
    /** The notes' editor chosen anew — here or elsewhere: a markdown file being edited is made anew in it, its text kept. */
    notesEditorChanged: () => void editorHere.remake(),
    /**
     * What the panel showed last shown again — a file, a note — after it was closed: a phone's second swipe from the
     * right edge.
     * @returns {boolean} — whether there was something to show
     */
    reopen() {
      const [latest] = docs;
      if (latest === undefined) return false;
      api.showDoc(latest.key);
      return true;
    },
    docs: () => docs.map((doc) => ({ key: doc.key, kind: doc.kind, name: doc.kind === 'file' ? fileNameOf(doc.target.path) : (doc.listing?.name() ?? doc.name) })),
    shownDoc: () => docShown,
    /** @param {string} key */
    showDoc(key) {
      const doc = docs.find((one) => one.key === key);
      if (doc === undefined) return;
      if (doc.kind === 'file') {
        clearTrail();
        backToList = panel.classList.contains('split');
        showFile(doc.target, doc.place);
        return;
      }
      // kept from before a reload: the page opens it, in the session it was opened from, and shows it here
      if (doc.listing === undefined) {
        openKeptNote(doc.id, doc.session);
        return;
      }
      clearTrail();
      showListing(doc.listing, doc.place?.scrollTop);
      keepDoc(doc);
      onDocs();
    },
    top,
    /** @param {string} key */
    forgetDoc(key) {
      if (key === docShown) api.close();
      trail = trail.filter((entry) => entry.kind !== 'note' || entry.key !== key);
      updateBack();
      docs = docs.filter((one) => one.key !== key);
      keepDocsOver();
      onDocs();
    },
  };

  /** @param {'document' | 'source'} next */
  const showAs = (next) => {
    if (current === undefined || mode === next) return;
    mode = next;
    load(current);
  };
  view.addEventListener('click', () => showAs(mode === 'document' ? 'source' : 'document'));
  scripts.addEventListener('click', () => {
    if (current === undefined) return;
    pageScripts = pageScripts === 'on' ? 'off' : 'on';
    load(current);
  });
  dim.addEventListener('click', () => {
    if (coloured === undefined) return;
    const next = colours[coloured] === 'own' ? 'dimmed' : 'own';
    colours = { ...colours, [coloured]: next };
    remember(coloursKeys[coloured], next === 'own' ? 'own' : '');
    showColours();
  });
  editHere.addEventListener('click', () => {
    if (current === undefined) return;
    if (editing) load(current);
    else startEditing(current);
  });
  linksButton.addEventListener('click', () => {
    if (current === undefined) return;
    clearTrail();
    const path = current.path;
    const { root, links } = project(path);
    const view = createLinksView({ path, root, load: () => links(path), openFile: openFromList, iconOf });
    showListing({ ...view, name: () => 'Links', icon: 'links', back: '← Links', backTitle: "Back to the file's links", beside: false, actions: undefined });
  });
  reload.addEventListener('click', () => {
    showComputerOf(current?.path ?? listing?.pinned?.().path);
    if (current !== undefined) load(current);
    else if (showingList) void readList();
  });
  const goBack = () => {
    const previous = trail.pop();
    if (previous === undefined) {
      showList();
      return;
    }
    switch (previous.kind) {
      case 'file':
        showFile(previous.target, { view: previous.view, scrollTop: previous.scrollTop });
        return;
      case 'note': {
        listing = previous.listing;
        backToList = false;
        showList();
        body.scrollTop = previous.scrollTop;
        const noteDoc = docs.find((one) => one.key === previous.key);
        if (noteDoc !== undefined) keepDoc(noteDoc);
        onDocs();
        return;
      }
      case 'list':
        putListing(previous.listing, previous.scrollTop);
        return;
      default: {
        /** @type {never} */
        const unknown = previous;
        throw new Error(`unknown trail entry ${String(unknown)}`);
      }
    }
  };
  back.addEventListener('click', goBack);
  /**
   * The file's text: the text edited, while it is edited here — saved or not — else the file's as the viewer reads it.
   * @param {FileTarget} target
   * @returns {Promise<{ ok: true, text: string } | { ok: false, message: string }>}
   */
  const fileText = async (target) => {
    const edited = editorHere.text();
    return edited === undefined ? readText(target.path) : { ok: true, text: edited };
  };
  copy.addEventListener('click', () => {
    if (current === undefined) return;
    void fileText(current).then((read) => (read.ok ? copyTicked(copy, read.text) : say(read.message)));
  });
  copyPath.addEventListener('click', () => {
    if (current !== undefined) void copyTicked(copyPath, current.path);
  });
  putAway.addEventListener('click', () => api.close());
  // × closes the document shown for good: put away otherwise — its button, Esc, a swipe down on a phone — it stays among
  // the docs
  close.addEventListener('click', () => {
    const closing = docShown;
    api.close();
    if (closing !== undefined) api.forgetDoc(closing);
  });
  return api;
}

/**
 * A file's text from the viewer, or why it is not there — and whether it is a folder.
 * @param {string} file
 * @returns {Promise<{ ok: true, text: string } | { ok: false, message: string, folder: boolean }>}
 */
async function readText(file) {
  const response = await fetch(`/api/file?path=${encodeURIComponent(file)}`).catch(() => undefined);
  /** @type {unknown} */
  const json = response === undefined ? undefined : await response.json().catch(() => undefined);
  const content = isRecord(json) && json.ok === true ? text(json.content) : undefined;
  if (content !== undefined) return { ok: true, text: content };
  const reason = isRecord(json) ? text(json.error) : undefined;
  return { ok: false, message: (reason === undefined ? undefined : refusals[reason]) ?? 'Could not get the file from the server.', folder: reason === 'not-a-file' };
}

/**
 * Whether a file of this kind is text to edit: not a picture, a PDF, a Word document.
 * @param {import('file-views').FileKind} kind
 */
function editable(kind) {
  return kind !== 'image' && kind !== 'pdf' && kind !== 'docx';
}

/**
 * @param {FileTarget} target
 * @returns {string}
 */
function lineLabel(target) {
  if (target.line === undefined) return '';
  return target.endLine === undefined ? `line ${target.line}` : `lines ${target.line}–${target.endLine}`;
}

/**
 * @param {string} iconName
 * @param {string} title
 * @returns {HTMLButtonElement}
 */
function panelButton(iconName, title) {
  return h('button', { className: 'icon-button', title, attrs: { type: 'button' } }, [icon(iconName)]);
}

/**
 * The documents put away as this browser kept them: what cannot be read is left out — a store of another shape, none.
 * @param {unknown} kept
 * @returns {PanelDoc[]}
 */
function keptBefore(kept) {
  if (!Array.isArray(kept)) return [];
  return kept.flatMap((doc) => {
    const one = keptDoc(doc);
    return one === undefined ? [] : [one];
  });
}

/**
 * @param {unknown} doc — one document kept
 * @returns {PanelDoc | undefined}
 */
function keptDoc(doc) {
  if (!isRecord(doc) || typeof doc.key !== 'string' || typeof doc.name !== 'string') return undefined;
  if (doc.kind === 'file' && typeof doc.path === 'string') {
    const line = typeof doc.line === 'number' ? doc.line : undefined;
    const endLine = typeof doc.endLine === 'number' ? doc.endLine : undefined;
    return { key: doc.key, kind: 'file', target: { path: doc.path, line, endLine }, ...readingPlace(doc.place) };
  }
  if (doc.kind === 'note' && typeof doc.id === 'string' && typeof doc.session === 'string') return { key: doc.key, kind: 'note', id: doc.id, session: doc.session, name: doc.name, listing: undefined, ...readingPlace(doc.place) };
  return undefined;
}

/** @param {unknown} value @returns {{ place?: ReadingPlace }} */
function readingPlace(value) {
  if (!isRecord(value) || (value.view !== 'document' && value.view !== 'source')) return {};
  if (typeof value.scrollTop !== 'number' || !Number.isFinite(value.scrollTop) || value.scrollTop < 0) return {};
  return { place: { view: value.view, scrollTop: value.scrollTop } };
}
