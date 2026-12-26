// @ts-check
// Right-hand panel: a file linked from the feed, drawn by file-views by what it is — a markdown document or a page, a
// table with its columns coloured, text and code with the target line marked, a picture, a PDF or a Word document as
// its pages. The panel holds its header — the file's name and path, buttons to show the source, run a page's scripts,
// edit the file here, open it in the editor or in VS Code in the browser, reload, copy its text, close; a small one
// beside the path copies it — and tells file-views where the viewer's files are. In place of a file it shows a list — the
// changes of the session's branch, or its project's files and their search — or a note. What it shows, and what its Back
// leads to, is kept as one trail (panel-trail.js): each way in or out is a step there, and the panel is drawn from it. A
// text file is edited in the panel itself (file-editor.js), CodeMirror loaded the first time it is. A name in the code
// leads to where it is defined and used (code-names.js), the way back to the code as it was left.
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
import { createPanelTrail, docName } from './panel-trail.js';
import { wrapFileLines } from './file-wrap.js';
import { fileLinkTarget, linkFileRefs, markFileLink } from './file-links.js';
import { onComputer } from './on-computer.js';
import { icon } from './icons.js';
import { createResizer, restoreWidth } from './resizer.js';
import { createPinButton } from './pin-button.js';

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
 * @property {(list: ShownList) => Promise<void>} listChanged — a list drawn again, changed elsewhere; the panel's title
 *   too, if it is the one shown
 * @property {() => void} pinsChanged — the pin over a file drawn again for the files pinned now
 * @property {() => void} notesEditorChanged — the notes' editor chosen anew, here or elsewhere: a markdown file being
 *   edited is made anew in it, its text kept
 * @property {() => void} close — put away, its documents kept
 * @property {() => void} escape — Escape pressed: what came last put away — the commit behind a line, or the panel
 * @property {() => boolean} isOpen
 * @property {() => boolean} reopen — the document shown last shown again after the panel was put away, a phone's second
 *   swipe from the right edge; whether there was one
 * @property {() => readonly DocShown[]} docs — the documents shown — files, notes — the latest first, kept once the panel
 *   is put away until closed for good by ×, docked under the feed
 * @property {() => string | undefined} shownDoc — the one shown now: none while the panel shows a list, or nothing
 * @property {(key: string) => void} showDoc — one of them shown again
 * @property {(key: string) => void} forgetDoc — one closed for good, the panel put away if it shows it: a note removed is
 *   left at once
 * @property {HTMLElement} top — its grip and head: on a phone, what the sheet is pulled down by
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
 * @typedef {ShownList & { id: string, session: string, name: () => string, actions: HTMLElement }} NoteShown — session: the
 *   one it was opened from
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
 * @typedef {ShownList & ListingParts} Listing
 */

/**
 * @typedef {{ root: string, view: ReturnType<typeof createProjectView> }} ProjectFiles
 * @typedef {import('./panel-trail.js').Step<Listing>} Step
 * @typedef {import('./panel-trail.js').ListStep<Listing>} ListStep
 * @typedef {import('./panel-trail.js').ReadingPlace} ReadingPlace
 * @typedef {import('./panel-trail.js').KeptDocs} KeptDocs
 * @typedef {{ key: string, kind: 'file' | 'note', name: string }} DocShown — a document the panel holds: a file, by its
 *   path; a note, by its id
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {import('../model/name-lookup.js').NameIntent} NameIntent
 * @typedef {import('../model/name-lookup.js').NamePlace} NamePlace
 * @typedef {Omit<import('./project-view.js').ProjectSource, 'openFile' | 'iconOf' | 'order'>} ProjectSource
 * @typedef {ProjectSource & { links: (path: string) => Promise<import('../model/project.js').FileLinks | undefined> }} Project
 *   — a file's project: its folders, its search, a file's links in it
 * @typedef {{ places: import('./editor-opener.js').PlaceFinder, show: (path: string) => void }} FileManager — where the
 *   browser is; show: a file shown in its folder in the computer's file manager
 * @typedef {(path: string, line: number | undefined) => void} OpenInVsCode — a file opened in VS Code in the browser at
 *   its line, in its project's folder, in a tab of its own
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
 * What the page gives the panel.
 * @typedef {object} PanelParts
 * @property {HTMLElement} panel
 * @property {HTMLElement} layout
 * @property {() => void} onDocs — its documents changed, or it was opened or put away: the dock under the feed drawn anew
 * @property {KeptDocs} keptDocs — the documents put away, kept over a reload
 * @property {(id: string, session: string) => void} openKeptNote — a note kept, opened again by the page: it shows it in
 *   the panel
 * @property {(path: string) => Project} project — the project a file is in, its folders and its search
 * @property {(root: string) => Project} folder — a folder linked, as a project of its own
 * @property {import('./project-view.js').ProjectSource['order']} folderOrder — how the projects' trees are listed, by name
 *   or by date modified, as the page keeps it
 * @property {import('./file-editor.js').MakeEditor} markdownEditor — a markdown file edited as a note is, in the notes'
 *   editor (markdown-file-editor.js)
 * @property {import('./file-editor.js').NotesEngine} notesEngine — the notes' editor switched over such a file:
 *   notesEditorChanged makes it anew
 * @property {import('./editor-opener.js').EditorOpener} editor — opens the file at its line in the editor of the viewer's
 *   computer, from a browser there
 * @property {Promise<OpenInVsCode | undefined>} vscode — none when the viewer runs no VS Code
 * @property {FileManager} fileManager — the file shown in its folder, from a browser on the viewer's computer
 * @property {import('./pin-button.js').PinFiles} pins — the files pinned beside the open session
 * @property {import('./file-icons.js').IconOf} iconOf
 */

/**
 * @param {PanelParts} parts
 * @returns {FilePanel}
 */
export function createFilePanel({ panel, layout, onDocs, keptDocs, openKeptNote, project, folder, folderOrder, markdownEditor, notesEngine, editor, vscode, fileManager, pins, iconOf }) {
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
    const file = fileShown();
    if (file !== undefined) fileManager.show(file.path);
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
    const file = fileShown();
    if (wrap.hidden || file === undefined) return;
    wrapped = !wrapped;
    unwrap?.();
    unwrap = wrapped ? wrapFileLines(body, file) : undefined;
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
    const file = fileShown();
    if (file === undefined) return;
    if (blame.getAttribute('aria-pressed') === 'true') {
      blameBeside.hide();
      pressBlame(false);
      remember(blameKey, '');
      return;
    }
    const outcome = await showBlame(file);
    // files opened after show it too, once it has shown
    if (outcome === 'shown') remember(blameKey, 'on');
    else if (outcome !== 'left') say(blameRefusals[outcome]);
  });
  const names = createCodeNames({
    body,
    onName: (intent, { name, line, column, owner, role }, text) => {
      const file = fileShown();
      if (file !== undefined) void findName(intent, { name, path: file.path, line, column, owner, role, text });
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
    h('header', { className: 'panel-head' }, [back, treeToggle, h('div', { className: 'panel-title' }, [h('div', { className: 'panel-name-row' }, [headIcon, name, where]), path]), h('div', { className: 'panel-tools' }, [scripts, dim, view, editHere, wrap, blame, linksButton, inEditor, inVsCode, inFolderSlot, listActions, reload, pin.element, copy]), putAway, close]),
  ]);
  panel.replaceChildren(
    resizer,
    side,
    h('div', { className: 'panel-main' }, [
      top,
      note,
      body,
      names.bar,
      blameBeside.card,
    ]),
  );
  /** What the panel shows and where Back leads: each way in or out of it is a step here, drawn by draw. */
  /** @type {import('./panel-trail.js').PanelTrail<Listing>} */
  const trail = createPanelTrail({ kept: keptDocs, reader: () => reader(), changed: () => draw() });
  /** The file shown: none while a list or a note is, or nothing. */
  const fileShown = () => {
    const { shown } = trail.now();
    return shown?.kind === 'file' ? shown.target : undefined;
  };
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
  /** The file drawn: let go of before the panel shows something else. */
  /** @type {import('file-views').FileView | undefined} */
  let shown;
  /** @type {import('file-views').PageScroll | undefined} */
  let pageScroll;
  let fileReady = false;
  /**
   * How what is shown is read now. There is no place in a file that is not drawn, or whose text is edited.
   * @returns {{ place: ReadingPlace | undefined, isEdited: boolean }}
   */
  const reader = () => {
    if (fileShown() === undefined) return { place: { view: 'document', scrollTop: body.scrollTop }, isEdited: false };
    return { place: fileReady ? { view: mode, scrollTop: pageScroll?.get() ?? body.scrollTop } : undefined, isEdited: editing };
  };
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
    onName: (intent, place) => void findName(intent, place),
    notesEngine,
  });
  /** The project's files shown last: shown again as they were left for a project of the same folder. */
  /** @type {ProjectFiles | undefined} */
  let projectShown;
  let editing = false;

  /** @type {import('file-views').Host} */
  const host = {
    // a path that turns out to be a folder shows its files
    text: async (file) => {
      const reply = await readText(file);
      if (!reply.ok && reply.folder && fileShown()?.path === file) go(trail.instead, filesOf(file));
      return reply;
    },
    documentUrl: folderAddress,
    imageUrl: (file) => `/api/file/image?path=${encodeURIComponent(file)}&load=${loads}`,
    assets: new URL('../vendor/file-views/', import.meta.url).href,
    fileLink: markFileLink,
    // paths in the document's text open in the panel too
    decorate: linkFileRefs,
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
  /** @param {() => void} ready @returns {import('file-views').Host} */
  const hostForLoad = (ready) => ({
    ...host,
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
        shown = renderFile(body, target, { view: mode, scripts: pageScripts, frames }, hostForLoad(ready));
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
    const target = fileShown();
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
    const file = fileShown();
    if (file !== undefined && openInVsCode !== undefined) openInVsCode(file.path, file.line);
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
  /** What draw drew last. It is for drawing alone: what the panel shows, the trail tells. */
  /** @type {Step | undefined} */
  let drawn;
  /** The panel as the trail has it now: what is shown drawn anew if it is something else, the way back at any rate. */
  const draw = () => {
    const { shown, doc, beside, behind } = trail.now();
    if (shown !== drawn) {
      drawn = shown;
      note.hidden = true;
      releaseFile();
      stopEditing();
      panel.hidden = shown === undefined;
      layout.classList.toggle('with-panel', shown !== undefined);
      drawBeside(beside);
      const list = shown?.kind === 'file' ? beside : shown?.list;
      projectShown = list?.files ?? projectShown;
      // beside the file too, the project's files keep their buttons in the head: they go by the file, chosen in the tree
      drawListActions(list?.actions);
      if (shown?.kind === 'file') drawFile(shown);
      else if (shown !== undefined) drawList(shown.list, shown.place);
    }
    putAway.hidden = doc === undefined;
    drawBack(behind);
    onDocs();
  };
  /** The way back, if there is one: beside the project's files, one to them alone is left out (style.css). @param {readonly Step[]} behind */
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
    reload.hidden = false;
    for (const button of [view, scripts, editHere, linksButton, inEditor, inVsCode, inFolderSlot, copy, copyPath]) button.hidden = true;
    coloured = undefined;
    showColours();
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
    const { target, place } = step;
    projectShown?.view.select(target.path);
    copyPath.hidden = false;
    inFolderSlot.hidden = false;
    pin.show(target.path);
    void editor.reach().then((reach) => {
      if (drawn === step) offerEditor(reach);
    });
    void vscode.then((openFile) => {
      if (drawn === step) inVsCode.hidden = openFile === undefined;
    });
    name.textContent = docName(step);
    headIcon.replaceChildren(iconOf(docName(step), 'file', false));
    reload.title = 'Reload file';
    showPath(target.path);
    pathText.title = target.path;
    where.textContent = lineLabel(target);
    pageScripts = 'off';
    if (step.isEdited) {
      startEditing(target);
      return;
    }
    if (place !== undefined) {
      mode = place.view;
      load(target, place.scrollTop);
      return;
    }
    // a page linked at a line opens its source there; a markdown document is read drawn — the feed links it at a line
    // mostly — its source, the line marked, a press away
    void fileViews().then(
      ({ kindOfPath }) => {
        if (drawn !== step) return;
        mode = target.line !== undefined && kindOfPath(target.path) !== 'markdown' ? 'source' : 'document';
        load(target);
      },
      () => {
        if (drawn === step) load(target);
      },
    );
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
  /** What a link leads to: a file — or, written as a folder, its slash at the end, the folder's files. @param {FileTarget} target @returns {Step} */
  const stepTo = (target) => (/[\\/]$/.test(target.path) ? filesOf(target.path) : { kind: 'file', target });
  /** A file picked in a list. @param {FileTarget} target */
  const openFromList = (target) => go(trail.pick, stepTo(target));

  /**
   * A project's files: as they were left, if they were shown last.
   * @param {ProjectSource} source
   * @returns {ProjectFiles}
   */
  const projectFiles = (source) => {
    if (projectShown?.root === source.root) return projectShown;
    const view = createProjectView({ ...source, openFile: openFromList, iconOf, order: folderOrder }, () => {
      // the pin over the tree pins what is chosen in it
      const { shown } = trail.now();
      if (shown?.kind === 'list' && shown.list.element === view.element) drawPinOf(shown.list);
    });
    return { root: source.root, view };
  };
  /** @param {ProjectFiles} files @param {string} [backTitle] @returns {Listing} */
  const filesListing = (files, backTitle = "Back to the project's files") => {
    const { element, reload, summary, actions, chosen } = files.view;
    return { element, reload, summary, name: () => 'Files', icon: 'folder', back: { label: '← Files', title: backTitle }, beside: true, actions, pinned: chosen, files };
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
    const from = { shown: trail.now().shown, editing };
    const source = project(place.path);
    const found = await lookedUp(source, { place, intent });
    // the panel went on to something else meanwhile, or another name was asked for
    if (found === 'overtaken' || trail.now().shown !== from.shown || editing !== from.editing) return;
    if (found === undefined || !found.ok) {
      say(found === undefined ? 'Could not look the name up: the viewer did not answer.' : lookUpRefusals[found.error]);
      return;
    }
    if (goalsOf(intent, found)?.length === 0) {
      say(`No ${intent === 'definition' ? 'definition' : 'implementation'} of “${place.name}” found${noneFound[found.by === 'words' && (found.why === 'loading' || found.why === 'nothing') ? found.why : 'else']}`);
      return;
    }
    const only = onlyGoal(intent, found, place);
    if (only !== undefined) {
      const path = samePath(only.path, place.path) ? place.path : only.path;
      trail.jump({ kind: 'file', target: { path, line: only.line, endLine: undefined } }, place.line);
      return;
    }
    const isKnown = projectShown?.root === source.root;
    const files = projectFiles(source);
    const list = filesListing(files, 'Back to what was found');
    trail.jump({ kind: 'list', list }, place.line);
    // a project shown before keeps its tree; a new one reads it
    if (!isKnown) void read(list);
    files.view.showName({ place, intent }, found);
  };

  /** @type {FilePanel} */
  const api = {
    open: (target) => go(trail.open, stepTo(target)),
    follow: (target) => go(trail.follow, stepTo(target)),
    showChanges(source) {
      const changes = createChangesView({ ...source, openFile: (path) => openFromList({ path, line: undefined, endLine: undefined }) });
      changes.element.replaceChildren(h('div', { className: 'panel-message', text: 'Reading the branch…' }));
      go(trail.open, listStep(changes, { name: 'Branch changes', icon: 'branch', back: { label: '← Changes', title: "Back to the branch's changes" } }));
    },
    showHistory: (history) => go(trail.open, listStep(history, { name: 'History', icon: 'history', back: { label: '← History', title: 'Back to the history' } })),
    showNotesHistory: (history) => go(trail.open, listStep(history, { name: 'Notes history', icon: 'history', back: { label: '← Notes history', title: 'Back to the notes history' } })),
    showNote: ({ id, session, element, reload, summary, name, actions }) => go(trail.open, { kind: 'note', id, session, list: { element, reload, summary, name, icon: 'note', back: undefined, beside: false, actions } }),
    showFolder: (path) => go(trail.open, filesOf(path)),
    showProject: (source) => go(trail.open, { kind: 'list', list: filesListing(projectFiles(source)) }),
    listChanged: read,
    pinsChanged: () => pin.refresh(),
    notesEditorChanged: () => void editorHere.remake(),
    close: () => trail.putAway(),
    escape() {
      if (!blameBeside.closeCommit()) api.close();
    },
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
      if (doc === undefined || key === trail.now().doc) return;
      // kept from before a reload: the page opens it, in the session it was opened from, and shows it here
      if (doc.kind === 'note' && doc.list === undefined) openKeptNote(doc.id, doc.session);
      else go(trail.open, doc);
    },
    forgetDoc: trail.forget,
    top,
  };

  /** @param {'document' | 'source'} next */
  const showAs = (next) => {
    const file = fileShown();
    if (file === undefined || mode === next) return;
    mode = next;
    load(file);
  };
  view.addEventListener('click', () => showAs(mode === 'document' ? 'source' : 'document'));
  scripts.addEventListener('click', () => {
    const file = fileShown();
    if (file === undefined) return;
    pageScripts = pageScripts === 'on' ? 'off' : 'on';
    load(file);
  });
  dim.addEventListener('click', () => {
    if (coloured === undefined) return;
    const next = colours[coloured] === 'own' ? 'dimmed' : 'own';
    colours = { ...colours, [coloured]: next };
    remember(coloursKeys[coloured], next === 'own' ? 'own' : '');
    showColours();
  });
  editHere.addEventListener('click', () => {
    const file = fileShown();
    if (file === undefined) return;
    if (editing) load(file);
    else startEditing(file);
  });
  linksButton.addEventListener('click', () => {
    const file = fileShown();
    if (file === undefined) return;
    const { path } = file;
    const { root, links } = project(path);
    const list = createLinksView({ path, root, load: () => links(path), openFile: openFromList, iconOf });
    go(trail.open, listStep(list, { name: 'Links', icon: 'links', back: { label: '← Links', title: "Back to the file's links" } }));
  });
  reload.addEventListener('click', () => {
    const { shown } = trail.now();
    if (shown?.kind === 'file') load(shown.target);
    else if (shown !== undefined) void read(shown.list);
  });
  back.addEventListener('click', trail.back);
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
    const file = fileShown();
    if (file === undefined) return;
    void fileText(file).then((got) => (got.ok ? copyTicked(copy, got.text) : say(got.message)));
  });
  copyPath.addEventListener('click', () => {
    const file = fileShown();
    if (file !== undefined) void copyTicked(copyPath, file.path);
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
 * @param {{ name: string, icon: string, back: { label: string, title: string } }} dress
 * @returns {ListStep}
 */
function listStep({ element, reload, summary }, { name, icon, back }) {
  return { kind: 'list', list: { element, reload, summary, name: () => name, icon, back, beside: false, actions: undefined } };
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
