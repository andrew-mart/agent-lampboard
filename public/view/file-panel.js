// @ts-check
// Right-hand panel: a file linked from the feed, or, in place of a file, a list — the changes of the session's branch, its
// project's files and their search — or a note. What it shows, and what its Back leads to, is kept as one trail
// (panel-trail.js): each way in or out is a step there, and the panel is drawn from it. A step is shown on a leaf
// (panel-leaf.js), a head over a file or a list. A file picked among a branch's changes shows what was changed in it, beside them,
// and they may have the whole window. What a link in a document opened is on a leaf of its own, over the document's
// or, once its reader wants both, beside it: the document stays as it was left, to be read on once what lies over it is
// closed. A name in the code leads to where it is defined and used, the way back to the code as it was left.
import { goalsOf, onlyGoal } from '../model/name-lookup.js';
import { samePath } from '../model/paths.js';
import { folderOrderOf } from '../model/project.js';
import { createChangesView } from './changes-view.js';
import { h, isField, isNarrow } from './dom.js';
import { watchPullDown } from './edge-swipe.js';
import { createEditedFiles } from './file-editor.js';
import { createLinksView } from './links-view.js';
import { createPanelLeaf } from './panel-leaf.js';
import { createPanelTrail } from './panel-trail.js';
import { createProjectView } from './project-view.js';
import { recall, remember } from './remembered.js';
import { createResizer, restoreWidth } from './resizer.js';

/**
 * @typedef {object} FilePanel
 * @property {(target: FileTarget) => void} open — a file opened fresh from outside the panel
 * @property {(target: FileTarget) => void} follow — a link followed from what is written in on the panel, a note or a file,
 *   keeping the way back to it
 * @property {(source: import('./changes-view.js').ChangesSource, tree?: import('../model/work-trees.js').WorkTree) => void} showChanges —
 *   the branch's changes in place of a file, as they were left if they were put away, or shown last; where there is room, with what
 *   was changed in one of the files beside them. tree: the work tree whose changes they are to be, of those that the session works in
 * @property {(history: ShownList) => void} showHistory — the conversations of herdr's tabs (history-view.js)
 * @property {(harness: ShownList) => void} showHarness — what the open session works with, and what its context consists of (harness-view.js)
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
 * @property {() => void} putAway — what is on top put away: the document under it shows, or the panel is put away. One that has the
 *   whole window gives it back first
 * @property {() => void} close — put away, whatever is on it, its documents kept
 * @property {() => boolean} isOpen
 * @property {() => boolean} reopen — the document shown last shown again after the panel was put away, a phone's second
 *   swipe from the right edge; whether there was one
 * @property {() => readonly DocShown[]} docs — the documents shown — files, notes, a branch's changes — the latest first, kept
 *   once the panel is put away until closed for good by ×, docked under the feed
 * @property {() => readonly string[]} shownDocs — those the panel has now: the one shown, the one under it, and the changes whose list
 *   stands beside; none for another list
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
 * @property {import('./changes-view.js').ChangesView} [changes] a branch's changes, when it is those
 * @property {{ of: string, name: () => string }} [asDocument] how a list is kept among the documents, for one that is: what tells it
 *   there from another, the name on its card. A branch's changes are
 * @property {() => void} [onBack] what is done as Back leaves it
 * @typedef {ShownList & ListingParts} Listing
 */

/**
 * @typedef {{ key: string, view: ReturnType<typeof createProjectView> }} ProjectFiles
 * @typedef {import('./panel-leaf.js').PanelLeaf} PanelLeaf
 * @typedef {import('./panel-trail.js').Step<Listing>} Step
 * @typedef {import('./panel-trail.js').ListStep<Listing>} ListStep
 * @typedef {import('./panel-trail.js').ChangeStep<import('./shown-change.js').ChangeTarget>} ChangeStep
 * @typedef {Extract<ReturnType<import('./panel-trail.js').PanelTrail<Listing>['docs']>[number], { kind: 'changes' }>} ChangesPutAway
 * @typedef {{ path?: string | undefined, place?: ReadingPlace | undefined }} ChangesLeft — at which file a branch's changes were left, and
 *   where in it; with no file, where in their list
 * @typedef {import('./panel-trail.js').ReadingPlace} ReadingPlace
 * @typedef {{ key: string, kind: 'file' | 'note' | 'changes', name: string, isReading: boolean }} DocShown — a document the panel
 *   holds: a file, by its path; a note, by its id; a branch's changes, by what they are of. isReading: there is nothing of these yet
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {import('../model/name-lookup.js').NameIntent} NameIntent
 * @typedef {import('../model/name-lookup.js').NamePlace} NamePlace
 * @typedef {Omit<import('./project-view.js').ProjectSource, 'openFile' | 'iconOf' | 'order' | 'ofBranch'> & { ofBranch?: FolderBranch }} ProjectSource
 * @typedef {Pick<import('./project-view.js').BranchThere, 'name'> & { changes: import('./changes-view.js').ChangesSource }} FolderBranch —
 *   changes: what the branch checked out in the folder changed
 * @typedef {ProjectSource & { links: (path: string) => Promise<import('../model/project.js').FileLinks | undefined> }} Project
 *   — a file's project: its folders, its search, a file's links in it
 * @typedef {import('./file-elsewhere.js').FileManager} FileManager
 * @typedef {import('./file-elsewhere.js').OpenInVsCode} OpenInVsCode
 */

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
/** The panel's width, and its width while two leaves stand side by side on it: each as its reader left it. */
/** @type {import('./resizer.js').PanelWidth} */
const panelWidth = { property: '--panel-width', storageKey: 'viewer.panelWidth' };
/** @type {import('./resizer.js').PanelWidth} */
const pairWidth = { property: '--pair-width', storageKey: 'viewer.pairWidth' };
/** How much of that the document has. @type {import('./resizer.js').PanelWidth} */
const underWidth = { property: '--under-width', storageKey: 'viewer.underWidth' };
/** The width of the files beside the one shown, and their width in the whole window. */
/** @type {import('./resizer.js').PanelWidth} */
const sideWidth = { property: '--side-width', storageKey: 'viewer.sideWidth' };
/** @type {import('./resizer.js').PanelWidth} */
const windowSideWidth = { property: '--window-side-width', storageKey: 'viewer.windowSideWidth' };
/** A leaf is no narrower than this beside another, and the panel than twice that. */
const narrowestLeaf = 280;
/** Where it is kept whether a document stands beside what it opened. */
const pairKey = 'viewer.panelPair';
/** Where it is kept whether a branch's changes have the whole window. */
const wholeKey = 'viewer.changesWhole';
/** From this width on the panel has room for a branch's changes and what was changed in one of the files. */
const widthForChange = 900;
/** Where it is kept whether the files are hidden beside the one shown, in the panel and in the whole window. */
const treeKeys = { panel: 'viewer.panelTree', window: 'viewer.windowTree' };
const docsKey = 'viewer.docs';
const folderOrderKey = 'viewer.folderOrder';

/**
 * What the page gives the panel.
 * @typedef {object} PanelParts
 * @property {HTMLElement} panel
 * @property {HTMLElement} layout
 * @property {() => void} onOpen — something is opened in it from outside: what covers it on a phone makes way
 * @property {() => void} onDocs — its documents changed, one of them by itself too, or it was opened or put away: the dock under the
 *   feed drawn anew
 * @property {(id: string, session: string) => void} openKeptNote — a note kept, opened again by the page: it shows it in
 *   the panel
 * @property {(of: string) => import('./changes-view.js').ChangesSource | undefined} changes — a branch's changes kept over a reload,
 *   by what they were of; none if that is nothing they can be asked for by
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
  /** The files being edited, on whichever leaf. */
  const edited = createEditedFiles();
  // the project's files on the left while a file opened from them shows on the right — when the panel is wide enough
  const side = h('div', { className: 'panel-side', attrs: { hidden: '' } });
  const leavesElement = h('div', { className: 'panel-leaves' });

  /** What the panel shows and where Back leads: each way in or out of it is a step here, drawn by draw. */
  /** @type {import('./panel-trail.js').PanelTrail<Listing>} */
  const trail = createPanelTrail({
    kept: keptDocs,
    reader: (visit) => leaves.find((leaf) => leaf.visit() === visit)?.reader(),
    changed: () => draw(),
    gone: (list) => list.note?.dispose(),
  });

  /** @returns {PanelLeaf} */
  const newLeaf = () => {
    /** @type {PanelLeaf} */
    const leaf = createPanelLeaf({
      pins,
      iconOf,
      computers,
      markdownEditor: parts.markdownEditor,
      notesEngine: parts.notesEngine,
      editor: parts.editor,
      vscode: parts.vscode,
      fileManager: parts.fileManager,
      edited,
    }, {
      onLink: (target) => followFrom(leaf, target),
      onFolder: (path) => go(trail.instead, filesOf(path)),
      // the browser lights what one search has found: that of another leaf closes
      onFind: () => leaves.filter((other) => other !== leaf).forEach((other) => other.closeFind()),
      onPlaced: (target) => trail.aim(target, leaf.visit()),
      onName: (intent, place) => void findName(leaf, intent, place),
      onLinks: (path) => showLinks(leaf, path),
      onChange: (change) => trail.pick({ kind: 'change', change }),
      onFile: ({ path, line }) => trail.jump({ kind: 'file', target: { path, line, endLine: undefined } }, { from: leaf.visit() }),
      onReload: (list) => void read(list),
      onBack: () => goBack(),
      onPutAway: () => trail.putAway(leaf.visit()),
      onClose: () => trail.closeForGood(leaf.visit()),
      onTree: () => switchTree(),
      onPair: () => switchPair(),
      onWhole: () => switchWhole(),
    }, overlays);
    // on a phone the panel is a sheet over the session: pulled down by its top it follows the finger, and drawn far enough it is
    // put away, its document docked under the feed, to come back from there. What lies over a document is pulled off it alone
    watchPullDown(leaf.top, {
      follow: (down) => {
        const isPulled = down > 0 && isNarrow();
        const pulled = trail.now().under === undefined ? panel : leaf.element;
        for (const element of [panel, leaf.element]) element.style.transform = isPulled && element === pulled ? `translateY(${down}px)` : '';
        panel.classList.toggle('leaf-pulled', isPulled && pulled === leaf.element);
      },
      pulled: () => {
        if (isNarrow()) trail.putAway();
      },
    });
    return leaf;
  };
  /**
   * The leaves, the one on top first: there is one from the start, and another once something lies over a document. They are
   * two for good then, the one not needed out of the page.
   * @type {readonly PanelLeaf[]}
   */
  let leaves = [newLeaf()];

  for (const width of [panelWidth, pairWidth]) restoreWidth(layout, width);
  for (const width of [underWidth, sideWidth, windowSideWidth]) restoreWidth(panel, width);
  /** @param {import('./resizer.js').PanelWidth} width @param {number} min @param {string} className */
  const edge = (width, min, className) =>
    createResizer({ layout, width, side: 'right', min, max: () => window.innerWidth - 480, measure: () => panel.getBoundingClientRect().width, label: 'File panel width', className: `panel-resizer ${className}` });
  /** Between a document and what it opened, side by side. */
  const between = createResizer({
    layout: panel,
    width: underWidth,
    side: 'left',
    min: narrowestLeaf,
    max: () => leavesElement.getBoundingClientRect().width - narrowestLeaf,
    measure: () => leaves[1]?.element.getBoundingClientRect().width ?? 0,
    label: 'Document width',
    className: 'leaf-resizer',
  });
  /** Between the files and the one shown beside them. @param {import('./resizer.js').PanelWidth} width @param {string} className */
  const besideFiles = (width, className) =>
    createResizer({
      layout: panel,
      width,
      side: 'left',
      min: 150,
      max: () => panel.getBoundingClientRect().width - narrowestLeaf,
      measure: () => side.getBoundingClientRect().width,
      label: 'File list width',
      className: `side-resizer ${className}`,
    });
  leavesElement.append(...leaves.map((leaf) => leaf.element), between);
  panel.replaceChildren(edge(panelWidth, 320, 'of-one'), edge(pairWidth, 2 * narrowestLeaf, 'of-pair'), side, besideFiles(sideWidth, 'of-panel'), besideFiles(windowSideWidth, 'of-window'), leavesElement);

  /** The leaf that its reader is at: pressed last, or opened. None once they have pressed elsewhere on the page. */
  /** @type {PanelLeaf | undefined} */
  let pressed;
  const leafOf = (/** @type {EventTarget | null} */ target) => leaves.find((leaf) => target instanceof window.Node && leaf.element.contains(target));
  document.addEventListener('pointerdown', ({ target }) => {
    pressed = target instanceof window.Node && panel.contains(target) ? (leafOf(target) ?? leaves[0]) : undefined;
  }, { capture: true });
  /** The leaf that a key is for: the one with the cursor in it, or the one its reader is at, unless they are writing elsewhere. */
  const leafRead = () => {
    const cursor = document.activeElement;
    return leafOf(cursor) ?? (cursor !== null && isField(cursor) ? undefined : pressed);
  };
  // the browser would look through all of the page, and neither through a page in a frame nor through a PDF's pages not drawn yet
  document.addEventListener('keydown', (event) => {
    if (!event.defaultPrevented && leafRead()?.hears(event) === true) event.preventDefault();
  });

  /** The project's files shown last: shown again as they were left for the same project. */
  /** @type {ProjectFiles | undefined} */
  let projectShown;

  const hasWindow = () => panel.classList.contains('whole');
  /** Whether the files stand beside the one shown, in the panel and in the whole window: each as the reader left it, the next time too. */
  const areFilesShown = { panel: recall(treeKeys.panel) !== 'hidden', window: recall(treeKeys.window) !== 'hidden' };
  const switchTree = () => {
    const place = hasWindow() ? 'window' : 'panel';
    areFilesShown[place] = !areFilesShown[place];
    remember(treeKeys[place], areFilesShown[place] ? '' : 'hidden');
    draw();
  };
  /** Whether a document is to stand beside what it opened, not under it: as the reader left it, the next time too. */
  let isPairWanted = recall(pairKey) === 'on';
  const switchPair = () => {
    isPairWanted = !isPairWanted;
    remember(pairKey, isPairWanted ? 'on' : '');
    draw();
  };

  /** Whether a branch's changes are to have the whole window: as the reader left it, the next time too. */
  let isWholeWanted = recall(wholeKey) === 'on';
  const switchWhole = () => {
    isWholeWanted = !isWholeWanted;
    remember(wholeKey, isWholeWanted ? 'on' : '');
    draw();
  };
  /** The branch's changes shown last: shown again as they were left. */
  /** @type {import('./changes-view.js').ChangesView | undefined} */
  let changesShown;

  /** The step drawn on top last, by the trail's number of it. It is for draw alone: what the panel shows, the trail tells. */
  /** @type {number | undefined} */
  let drawn;
  /** The panel as the trail has it now: what is shown drawn anew if it is something else, how it stands at any rate. */
  const draw = () => {
    const { shown, under, beside, behind } = trail.now();
    const isPaired = under !== undefined && isPairWanted && !isNarrow();
    // a branch's changes are gone through: they, or what was come to from them
    const isOfChanges = [...behind, shown].some((step) => step?.kind === 'list' && step.list.changes !== undefined);
    const isWhole = isOfChanges ? isWholeWanted : undefined;
    const isTreeShown = areFilesShown[isWhole === true ? 'window' : 'panel'];
    panel.hidden = shown === undefined;
    panel.classList.toggle('tree-hidden', !isTreeShown);
    panel.classList.toggle('paired', isPaired);
    layout.classList.toggle('with-panel', shown !== undefined);
    layout.classList.toggle('with-pair', isPaired || isOfChanges);
    panel.classList.toggle('of-changes', isOfChanges);
    panel.classList.toggle('whole', isWhole === true);
    drawBeside(beside);
    const list = shown?.kind === 'file' || shown?.kind === 'change' ? beside : shown?.list;
    projectShown = list?.files ?? projectShown;
    const isAnother = shown?.visit !== drawn;
    drawn = shown?.visit;
    if (isAnother && shown?.kind === 'file') projectShown?.view.select(shown.target.path);
    if (isAnother) list?.changes?.select(shown?.kind === 'change' ? shown.change.path : shown?.kind === 'file' ? list.changes.pathOf(shown.target.path) : list.changes.selected());
    // what lies under is on its leaf as it was left. Let go of since, it is drawn once it is seen: beside the other, or by itself
    const isUnderDrawn = isPaired || (under !== undefined && leaves.some((leaf) => leaf.visit() === under.visit));
    const [top, beneath] = arrange([shown, isUnderDrawn ? under : undefined].filter((step) => step !== undefined));
    const tree = beside === undefined ? undefined : isTreeShown ? 'shown' : 'hidden';
    // beside the file too, the project's files keep their buttons in the head: they go by the file, chosen in the tree
    top?.stand({ behind, under, isPaired, tree, isWhole, actions: list?.actions });
    // no way back while something it opened is there: it would take that away
    beneath?.stand({ behind: [], under: undefined, isPaired, tree, isWhole: undefined, actions: under?.kind === 'list' || under?.kind === 'note' ? under.list.actions : undefined });
    for (const leaf of leaves) leaf.element.classList.toggle('under', leaf === beneath);
    if (isAnother) pressed = top;
    onDocs();
  };
  /**
   * Has each of the steps on a leaf of its own: on the one that shows it already, as it is there, or drawn on one that is free. A
   * leaf that stays is not moved in the page, which would load a page shown on it anew: the other is put before it, or after.
   * @param {readonly import('./panel-trail.js').StepTaken<Listing>[]} steps — the one on top first
   * @returns {readonly PanelLeaf[]} — theirs
   */
  const arrange = (steps) => {
    const staying = leaves.filter((leaf) => steps.some((step) => step.visit === leaf.visit()));
    const free = leaves.filter((leaf) => !staying.includes(leaf));
    const cursorIn = staying.find((leaf) => leaf.element.contains(document.activeElement));
    for (const leaf of free) if (leaf.visit() !== undefined) leaf.leave();
    const arranged = steps.map((step) => staying.find((leaf) => leaf.visit() === step.visit) ?? free.shift() ?? newLeaf());
    leaves = [...arranged, ...free];
    // with nothing to show the panel is out of sight, its leaf in it
    if (arranged.length > 0) for (const leaf of free) leaf.element.remove();
    const [top, beneath] = arranged;
    if (top !== undefined && !staying.includes(top)) leavesElement.prepend(top.element);
    if (beneath !== undefined && !staying.includes(beneath)) top?.element.after(beneath.element);
    steps.forEach((step, at) => {
      const leaf = arranged[at];
      if (leaf !== undefined && leaf.visit() !== step.visit) leaf.show(step);
    });
    // opened by a link in the document it lies over, it takes the cursor from there
    if (top !== undefined && !staying.includes(top) && cursorIn !== undefined) top.focus();
    return arranged;
  };
  /** The list on the left, the file on the right — or no list there. @param {Listing | undefined} list */
  const drawBeside = (list) => {
    panel.classList.toggle('split', list !== undefined);
    side.hidden = list === undefined;
    if (list === undefined) side.replaceChildren();
    else if (side.firstChild !== list.element) side.replaceChildren(list.element);
  };

  /**
   * A list read again; its title and summary with it, if it is one shown.
   * @param {ShownList} list
   * @param {() => Promise<void>} [how]
   */
  const read = async (list, how = list.reload) => {
    await how();
    for (const leaf of leaves) leaf.listRead(list);
  };
  /** Whether a list is shown, put away as a note is, or one Back leads to. @param {ShownList} list */
  const holds = ({ element }) => trail.lists().some((list) => list.element === element);
  /**
   * Takes one of the trail's ways to a step. A list come to so is read anew, though a branch's changes only if they are not being read
   * already: that takes seconds. Gone back to, it is as it was left.
   * @template {Step} S
   * @param {(step: S) => void} way
   * @param {S} step
   * @returns {Promise<void>} — once the list is read
   */
  const go = async (way, step) => {
    way(step);
    if (step.kind === 'list' || step.kind === 'note') await read(step.list, step.list.changes?.read);
  };
  const goBack = () => {
    const { shown } = trail.now();
    trail.back();
    if (shown?.kind === 'list') shown.list.onBack?.();
  };
  /**
   * What a link leads to: a file — or, written as a folder, its slash at the end, the folder's files.
   * @param {FileTarget} target
   * @returns {Step}
   */
  const stepTo = (target) => (/[\\/]$/.test(target.path) ? filesOf(target.path) : { kind: 'file', target });
  /** A link pressed on a leaf. @param {PanelLeaf} leaf @param {FileTarget} target */
  const followFrom = (leaf, target) => {
    const from = leaf.visit();
    go((/** @type {Step} */ step) => trail.follow(step, from), stepTo(target));
  };
  /**
   * A place in a file, come to from another step: in what the branch changed in the file, if it was come to from the changes and that is
   * one of them. The lines are those of the file as it is now, so the branch has to be the one checked out.
   * @param {string} path @param {number | undefined} line @param {readonly Step[]} from — the steps so far, the nearest last
   * @returns {Step}
   */
  const placeFrom = (path, line, from) => {
    const last = from.findLast((step) => step.kind !== 'list' && step.kind !== 'note');
    const of = last?.kind === 'change' ? last.change.of : undefined;
    const changed = of?.changes()?.isCheckedOut === true ? of.pathOf(path) : undefined;
    return of === undefined || changed === undefined ? { kind: 'file', target: { path, line, endLine: undefined } } : { kind: 'change', change: { of, path: changed, line } };
  };
  /** A file picked in a list. @param {FileTarget} target */
  const openFromList = (target) => {
    const { shown, behind } = trail.now();
    const steps = shown === undefined ? behind : [...behind, shown];
    const step = stepTo(target);
    void go(trail.pick, step.kind === 'file' ? { ...step, ...placeFrom(target.path, target.line, steps.slice(0, steps.findLastIndex(({ kind }) => kind === 'list') + 1)) } : step);
  };
  /** What the file on a leaf imports, and what imports it. @param {PanelLeaf} leaf @param {string} path */
  const showLinks = (leaf, path) => {
    const { root, links } = project(path);
    const list = createLinksView({ path, root, load: () => links(path), openFile: openFromList, iconOf });
    const from = leaf.visit();
    go((/** @type {Step} */ step) => trail.jump(step, { from }), listStep(list, { name: 'Links', icon: 'links', back: "Back to the file's links" }));
  };

  /**
   * A project's files: as they were left, if they were shown last.
   * @param {ProjectSource} source
   * @returns {ProjectFiles}
   */
  const projectFiles = (source) => {
    const key = keyOf(source);
    if (projectShown?.key === key) return projectShown;
    const { ofBranch } = source;
    // Back leads from there to the files
    const branch = ofBranch && { name: ofBranch.name, open: () => goToChanges((step) => go(trail.jump, step), changesOf(ofBranch.changes)) };
    const view = createProjectView({ ...source, ofBranch: branch, openFile: openFromList, iconOf, order: folderOrder }, () => {
      // the pin over the tree pins what is chosen in it
      for (const leaf of leaves) leaf.listChosen(view);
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
   * @param {PanelLeaf} leaf
   * @param {ProjectSource} source
   * @param {import('../model/name-lookup.js').NameAsked} asked
   * @returns {Promise<import('../model/name-lookup.js').NameFound | undefined | 'overtaken'>}
   */
  const lookedUp = async (leaf, source, asked) => {
    const turn = ++lookUps;
    const looking = `Looking for “${asked.place.name}”…`;
    const slow = setTimeout(() => leaf.say(looking), slowLookUpMs);
    const found = await source.lookUp(asked);
    clearTimeout(slow);
    leaf.unsay(looking);
    return turn === lookUps ? found : 'overtaken';
  };
  /**
   * A name in the code on a leaf looked up in its project: its one definition gone to, or its one implementation; several of
   * them, and its uses, listed — Back leading to the code it was in.
   * @param {PanelLeaf} leaf
   * @param {NameIntent} intent
   * @param {NamePlace} place
   */
  const findName = async (leaf, intent, place) => {
    const from = leaf.visit();
    /** What the reader has before them: something else once they went on. */
    const reading = () => JSON.stringify([trail.now().shown?.visit, leaf.visit(), leaf.reader().isEdited]);
    const before = reading();
    const source = project(place.path);
    const found = await lookedUp(leaf, source, { place, intent });
    // the panel went on to something else meanwhile, or another name was asked for
    if (found === 'overtaken' || reading() !== before) return;
    if (found === undefined || !found.ok) {
      leaf.say(found === undefined ? 'Could not look the name up: the viewer did not answer.' : lookUpRefusals[found.error]);
      return;
    }
    if (goalsOf(intent, found)?.length === 0) {
      leaf.say(`No ${intent === 'definition' ? 'definition' : 'implementation'} of “${place.name}” found${whyNoneFound(found)}`);
      return;
    }
    const gone = { from, line: place.line };
    const only = onlyGoal(intent, found, place);
    if (only !== undefined) {
      const path = samePath(only.path, place.path) ? place.path : only.path;
      const steps = trail.now();
      trail.jump(placeFrom(path, only.line, [...steps.behind, steps.shown].filter((step) => step?.visit === from).flatMap((step) => step ?? [])), gone);
      return;
    }
    const isKnown = projectShown?.key === keyOf(source);
    const files = projectFiles(source);
    // a project shown before keeps its tree; a new one reads it
    if (!isKnown) void files.view.reload();
    // the files may stand beside the code: Back leads to them as they were before the name was looked up
    const onBack = files.view.showName({ place, intent }, found);
    trail.jump({ kind: 'list', list: { ...filesListing(files, 'Back to what was found'), onBack } }, gone);
  };

  /** Shows something opened from outside the panel. @param {Step} step */
  const open = (step) => {
    onOpen();
    return go(trail.open, step);
  };
  /** What a branch changed, as it was left if it was shown last or is kept. @param {import('./changes-view.js').ChangesSource} source */
  const changesOf = (source) => {
    const known = [changesShown, ...trail.lists().map((list) => list.changes)].find((one) => one?.key === source.key);
    if (known !== undefined) return known;
    /** @type {import('./changes-view.js').ChangesView} */
    const view = createChangesView({
      source,
      openChange: ({ path }) => trail.pick(changeStep(view, path)),
      openTree: (tree) => showTree(source, tree),
      iconOf,
    });
    // put away, they are read on: their card tells when they are there, and has the branch's name then
    view.review.watch(() => {
      trail.noteNames();
      onDocs();
    });
    return view;
  };
  /** @param {import('./changes-view.js').ChangesView} of @param {string} path @param {ReadingPlace} [place] @returns {ChangeStep} */
  const changeStep = (of, path, place) => ({ kind: 'change', change: { of, path, line: undefined }, place });
  /** @param {import('./changes-view.js').ChangesView} changes @param {ReadingPlace} [place] @returns {ListStep} */
  const changesStep = (changes, place) => {
    const { list } = listStep(changes, { name: 'Branch changes', short: 'Changes', icon: 'branch', back: "Back to the branch's changes" });
    return { kind: 'list', list: { ...list, beside: true, changes, asDocument: { of: changes.key, name: () => changes.changes()?.branch ?? list.name() } }, place };
  };
  /**
   * A branch's changes: their list, read anew unless it is being read, and what was changed in one of the files as soon as the list has
   * that: at once, if it was read before, or while the panel was put away.
   * @param {(step: Step) => Promise<void>} way — to the list, once it is read
   * @param {import('./changes-view.js').ChangesView} changes
   * @param {ChangesLeft} [left]
   */
  const goToChanges = (way, changes, { path, place } = {}) => {
    changesShown = changes;
    const read = way(changesStep(changes, path === undefined ? place : undefined));
    const { shown: list } = trail.now();
    const goOn = () => {
      // a file is there already, or the reader went on to something else
      if (trail.now().shown?.visit !== list?.visit) return;
      if (path !== undefined && changes.file(path) !== undefined) return trail.pick(changeStep(changes, path, place));
      // where there is room beside the list, with one of the files to begin with
      const first = panel.getBoundingClientRect().width >= widthForChange ? changes.begin() : undefined;
      if (first !== undefined) trail.pick(changeStep(changes, first));
    };
    goOn();
    void read.then(goOn);
  };
  /** @param {import('./changes-view.js').ChangesSource} source @param {import('../model/work-trees.js').WorkTree} tree — of those that are worked in there */
  const showTree = (source, tree) => {
    const changes = changesOf(source);
    changes.review.choose(tree);
    goToChanges(open, changes);
  };
  /** Where a branch's changes were when they were put away. @param {ChangesPutAway} doc @returns {ChangesLeft} */
  const leftAt = (doc) => ({ path: doc.list === undefined ? doc.path : doc.picked?.path, place: doc.place });
  /** @type {FilePanel} */
  const api = {
    open: (target) => void open(stepTo(target)),
    follow(target) {
      const writtenIn = leaves.find((leaf) => leaf.element.contains(document.activeElement)) ?? leaves[0];
      if (writtenIn !== undefined) followFrom(writtenIn, target);
    },
    showChanges(source, tree) {
      if (tree !== undefined) return showTree(source, tree);
      const changes = changesOf(source);
      const kept = trail.docs().find((doc) => doc.kind === 'changes' && doc.of === source.key);
      const isPutAway = kept?.kind === 'changes' && kept.key !== trail.now().doc;
      goToChanges(open, changes, isPutAway ? leftAt(kept) : undefined);
    },
    showHistory: (history) => void open(listStep(history, { name: 'History', icon: 'history', back: 'Back to the history' })),
    showHarness: (harness) => void open(listStep(harness, { name: 'Harness', icon: 'gauge', back: 'Back to the harness' })),
    showNotesHistory: (history) => void open(listStep(history, { name: 'Notes history', icon: 'history', back: 'Back to the notes history' })),
    showNote(note) {
      const { id, session, element, reload, summary, name, actions } = note;
      void open({ kind: 'note', id, session, list: { element, reload, summary, name, icon: 'note', back: undefined, beside: false, actions, note } });
    },
    showFolder: (path) => void open(filesOf(path)),
    showProject: (source) => void open({ kind: 'list', list: filesListing(projectFiles(source)) }),
    async listChanged(list) {
      if (holds(list)) await read(list);
    },
    notes: () => trail.lists().flatMap(({ note }) => note ?? []),
    pinsChanged: () => leaves.forEach((leaf) => leaf.pinsChanged()),
    notesEditorChanged: () => leaves.forEach((leaf) => leaf.remakeEditor()),
    putAway: () => (hasWindow() ? switchWhole() : trail.putAway()),
    close: trail.clear,
    isOpen: () => trail.now().shown !== undefined,
    reopen() {
      const [latest] = trail.docs();
      if (latest === undefined) return false;
      api.showDoc(latest.key);
      return true;
    },
    docs: () => trail.docs().map((doc) => ({ key: doc.key, kind: doc.kind, name: doc.name, isReading: doc.kind === 'changes' && doc.list?.changes?.review.answer() === 'unread' })),
    shownDocs: () => trail.now().docs,
    showDoc(key) {
      const doc = trail.docs().find((one) => one.key === key);
      if (doc === undefined) return;
      // there already, under what covers it on a phone
      if (key === trail.now().doc) return onOpen();
      if (doc.kind === 'changes') {
        // kept from before a reload: they are asked for again
        const source = doc.list === undefined ? parts.changes(doc.of) : undefined;
        const changes = doc.list?.changes ?? (source && changesOf(source));
        return changes === undefined ? trail.forget(key) : goToChanges(open, changes, leftAt(doc));
      }
      if (doc.kind !== 'note' || doc.list !== undefined) return void open(doc);
      // kept from before a reload: the page opens it, in the session it was opened from, and shows it here once it is read
      onOpen();
      openKeptNote(doc.id, doc.session);
    },
    forgetDoc: trail.forget,
  };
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
