// @ts-check
// The file in the side panel's body: drawn by file-views by what it is, or its text edited in its place (file-editor.js),
// with the buttons for how it shows — its source or the document, a page's scripts, a document's own colours, long lines
// wrapped, who last changed each line — the search in it (find-bar.js), and the one that copies its text. One file at a time:
// what comes late — file-views itself, a text, a blame — is for the file asked for last, or for none.
import { videoTypeOfPath } from '../model/file-ref.js';
import { folderAddress } from '../model/folder-address.js';
import { pressedAddressTold } from '../model/page-link.js';
import { placeOfQuoted } from '../model/quoted-place.js';
import { whyPartIsMissing } from './ask-viewer.js';
import { whyNoBlame } from './blame-runs.js';
import { createCodeNames } from './code-names.js';
import { copyTicked } from './copy-ticked.js';
import { h, isByTouch, isDark } from './dom.js';
import { createFileBlame } from './file-blame.js';
import { createFileEditor } from './file-editor.js';
import { atLine, linkFileRefs, linkRelativeRefs, markFileLink, pageLinkTarget } from './file-links.js';
import { wrapFileLines } from './file-wrap.js';
import { createFindBar, isFindKey } from './find-bar.js';
import { icon } from './icons.js';
import { keepPlace } from './keep-place.js';
import { callsListeners, onFileLinkPressed } from './page-presses.js';
import { panelButton } from './panel-button.js';
import { readFile } from './read-file.js';
import { recall, remember } from './remembered.js';
import { searchedBy, textFinder } from './searched-document.js';
import { createVideoPlayer } from './video-player.js';

/**
 * @typedef {import('file-views').FileKind | 'video'} FileKind — a video the panel plays by itself (video-player.js)
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {import('./panel-trail.js').FileStep} FileStep
 * @typedef {import('./panel-trail.js').ReadingPlace} ReadingPlace
 * @typedef {ReadingPlace['view']} Mode — how a file shows: drawn, or its text, at a line a link names
 * @typedef {'pdf' | 'docx'} OwnColoured — a kind of document with colours of its own: a PDF's pages, a Word document's paper
 */

/**
 * @typedef {object} ShownFile
 * @property {readonly HTMLElement[]} looks — the buttons for how it shows, for the panel's head: out of sight while there
 *   is no file for them
 * @property {HTMLElement} copy — the button that copies its text
 * @property {HTMLElement} over — what comes up over it: the search in it
 * @property {readonly HTMLElement[]} under — what comes up under it: a name a finger selected, the commit behind a line
 * @property {(step: FileStep) => void} show — as it was left; with no place to show it from, from its line or its beginning
 * @property {() => void} reload — read and drawn again
 * @property {() => void} leave — let go of, before the panel shows something else
 * @property {() => import('./panel-trail.js').Reading} reader — how it is read now: there is no place while it is not drawn, and
 *   while its text is edited
 * @property {() => void} remakeEditor — a markdown file being edited made anew in the notes' editor chosen now, its text
 *   kept
 * @property {(event: KeyboardEvent) => boolean} hears — a key pressed over it: whether it was for the search in it
 * @property {() => void} closeFind
 */

/**
 * What the body holds, until something else is asked of it.
 * @typedef {object} Drawing
 * @property {{ dispose: () => void } | undefined} view — what draws it, or plays it
 * @property {(() => ReadingPlace) | undefined} place — where the reader is in the file, once it is drawn
 * @property {(() => void) | undefined} unwrap
 * @property {(() => void) | undefined} letGoOfPlace — the reader's place in a document is kept, however wide it is made, until then
 */

const wrapKey = 'viewer.panelWrap';
/** Where it is kept whether files open with their blame beside the code. */
const blameKey = 'viewer.panelBlame';
/**
 * Where it is kept, for each kind of document with colours of its own, whether it shows in them in the dark theme, not
 * dimmed: a PDF in its own colours does not decide for a Word document.
 * @type {Readonly<Record<OwnColoured, string>>}
 */
const coloursKeys = { pdf: 'viewer.pdfColours', docx: 'viewer.docxColours' };

/**
 * @param {object} parts
 * @param {HTMLElement} parts.body — the panel's, which scrolls the file
 * @param {(message: string) => void} parts.say — a word to the reader, over the file
 * @param {(path: string) => void} parts.onFolder — the file turned out to be a folder
 * @param {() => void} parts.onFind — the search in it is about to open
 * @param {() => void} parts.onFindDone — the search is closed: the cursor, which was in it, goes to the file
 * @param {(target: FileTarget) => void} parts.onLink — a link to a file pressed in an HTML page
 * @param {import('./file-editor.js').OnName} parts.onName — a name in the code, or in the text edited, gone from
 * @param {(as: { isText: boolean, isEdited: boolean }) => void} parts.onDress — known what the file is, and as what it
 *   shows: isText: not a picture, a video, a PDF, a Word document
 * @param {(target: FileTarget, word: string | undefined) => void} parts.onPlaced — the fragment quoted under the link was looked for
 *   in the file: the line that this is shown at, and a word to the reader if the fragment is not at the line linked
 * @param {import('./file-editor.js').MakeEditor} parts.markdownEditor
 * @param {import('./file-editor.js').NotesEngine} parts.notesEngine
 * @param {import('./file-editor.js').EditedFiles} parts.edited — the files being edited, here or on the panel's other leaf
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {ShownFile}
 */
export function createShownFile({ body, say, onFolder, onFind, onFindDone, onLink, onName, onDress, onPlaced, markdownEditor, notesEngine, edited }, overlays) {
  // a document drawn, or its text: one button, showing and named for the view it switches to
  const viewButton = panelButton('file-code', 'Show the source', 'panel-view-toggle');
  // a page's scripts: off until asked
  const scripts = panelButton('skill', "Run the page's scripts", 'panel-scripts');
  // a PDF or a Word document in the dark theme: dimmed — a PDF's pages inverted, a Word document's paper dark
  // (style.css) — or in its own colours, as this browser keeps it for the kind
  const dim = panelButton('sun', '', 'panel-dim');
  // the file's text edited here, and back to the file shown
  const edit = panelButton('edit', 'Edit the file here', 'panel-edit');
  const wrap = panelButton('wrap', 'Wrap long lines', 'panel-wrap');
  wrap.setAttribute('aria-label', wrap.title);
  // who last changed each line, beside the code
  const blame = panelButton('blame', 'Blame: who last changed each line', 'panel-blame');
  blame.setAttribute('aria-label', 'Blame');
  // the file's text copied — the text edited, while it is edited here
  const copy = panelButton('copy', "Copy the file's text", 'panel-copy');
  const finding = createFindBar({ onOpen: onFind, onDone: onFindDone }, overlays);
  const looks = [scripts, dim, viewButton, edit, wrap, blame];
  const undress = () => {
    for (const button of [...looks, copy]) button.hidden = true;
    finding.offer(false);
  };
  undress();

  /** The file asked for, none while the panel shows something else. */
  /** @type {FileTarget | undefined} */
  let file;
  /** How the file shows. It is not known while the file is opened afresh, until file-views tells what the file is. */
  /** @type {Mode | undefined} */
  let mode;
  let isEdited = false;
  /** Whether the page shown runs its scripts. */
  let runsScripts = false;
  /** @type {Drawing} */
  let drawing = nothingDrawn();
  /** The count of drawings: in a picture's address, and a video's, it makes ↻ fetch it again — a page reuses what it has loaded
   * from the same address. */
  let drawings = 0;

  let isWrapped = recall(wrapKey) === 'on';
  const showWrap = () => {
    wrap.setAttribute('aria-pressed', String(isWrapped));
    wrap.title = isWrapped ? 'Scroll long lines sideways' : 'Wrap long lines';
  };
  showWrap();
  wrap.addEventListener('click', () => {
    if (file === undefined) return;
    isWrapped = !isWrapped;
    drawing.unwrap?.();
    drawing.unwrap = isWrapped ? wrapFileLines(body, file) : undefined;
    void finding.relight();
    showWrap();
    remember(wrapKey, isWrapped ? 'on' : '');
  });

  const blameBeside = createFileBlame({ body }, overlays);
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
    else if (outcome !== 'left') say(whyNoBlame[outcome]);
  });

  /** Whether each kind of document with colours of its own shows in them in the dark theme, as this browser keeps it. */
  /** @type {Record<OwnColoured, boolean>} */
  const inOwnColours = { pdf: recall(coloursKeys.pdf) === 'own', docx: recall(coloursKeys.docx) === 'own' };
  /** The kind of the document shown, when it has colours of its own. */
  /** @type {OwnColoured | undefined} */
  let coloured;
  /** The document's look on the panel, and the button saying what a press does: over a document with colours of its own. */
  const showColours = () => {
    dim.hidden = coloured === undefined;
    if (coloured === undefined) return;
    const own = inOwnColours[coloured];
    body.classList.toggle('own-colours', own);
    dim.replaceChildren(icon(own ? 'moon' : 'sun'));
    dim.title = own ? 'Dim the document for the dark theme' : 'Show the document in its own colours';
  };
  dim.addEventListener('click', () => {
    if (coloured === undefined) return;
    inOwnColours[coloured] = !inOwnColours[coloured];
    remember(coloursKeys[coloured], inOwnColours[coloured] ? 'own' : '');
    showColours();
  });

  const names = createCodeNames({
    body,
    onName: (intent, { name, line, column, owner, role }, text) => {
      if (file !== undefined) onName(intent, { name, path: file.path, line, column, owner, role, text });
    },
  }, overlays);
  // a diagram drawn smaller to fit the panel shows at its own size on a click — scrolling sideways — and fits again on
  // the next (style.css)
  body.addEventListener('click', (event) => {
    const picture = event.target instanceof window.Element ? event.target.closest('.fv-diagram > img') : null;
    picture?.parentElement?.classList.toggle('natural-size');
  });

  /** The file's text edited in the panel, in place of the file drawn. */
  const editor = createFileEditor({
    // a markdown file as a note is edited, any other as code
    makeEditor: async (host, options) => {
      if (/\.(?:md|markdown)$/i.test(options.path)) return markdownEditor(host, options);
      const { createCodeEditor } = await import('./code-editor.js');
      return createCodeEditor(host, options);
    },
    onName,
    notesEngine,
    files: edited,
  });

  /**
   * file-views, which draws the files — 300 KB that runs a start of its own as it loads, and most pages never show a
   * file here — asked for the first time one is shown; out of the viewer's reach, asked for again the next time.
   * @type {Promise<typeof import('file-views')> | undefined}
   */
  let loaded;
  const fileViews = () => {
    loaded ??= import('file-views').catch((error) => {
      loaded = undefined;
      throw error;
    });
    return loaded;
  };

  /** @param {string} path */
  const videoUrl = (path) => `/api/file/video?path=${encodeURIComponent(path)}&load=${drawings}`;
  /** @type {Omit<import('file-views').Host, 'documentUrl'>} */
  const host = {
    text: async (path) => {
      const read = await readFile(path);
      if (!read.ok && read.isFolder && file?.path === path) onFolder(path);
      return read;
    },
    imageUrl: (path) => `/api/file/image?path=${encodeURIComponent(path)}&load=${drawings}`,
    assets: new URL('../vendor/file-views/', import.meta.url).href,
    fileLink: markFileLink,
    theme: () => (isDark() ? 'dark' : 'light'),
  };
  // Text views replace the loading message in the next handler of the same promise.
  /**
   * @param {FileTarget} target
   * @param {() => void} ready
   * @param {ReturnType<typeof host.text> | undefined} reading — its text, if that was asked for already
   * @returns {import('file-views').Host}
   */
  const hostFor = (target, ready, reading) => ({
    ...host,
    documentUrl: (path, scripts) => folderAddress(path, scripts) + (target.anchor === undefined ? '' : `#${target.anchor}`),
    // paths in the document's text open in the panel too: whole ones, and those from a folder it does not tell
    decorate(page) {
      linkFileRefs(page);
      void linkRelativeRefs(page, target.path).then(finding.relight, (error) => console.warn("A document's paths were not linked", error));
    },
    text(path) {
      const pending = reading ?? host.text(path);
      void pending.then((reply) => {
        if (reply.ok) queueMicrotask(ready);
      });
      return pending;
    },
  });

  /**
   * A link to a file pressed in the page shown.
   * @param {string} address — as the link has it
   */
  const followAddress = (address) => {
    const page = file;
    if (page === undefined) return;
    void fileViews().then(
      ({ docLinkTarget }) => {
        const linked = pageLinkTarget(address, page.path, docLinkTarget);
        if (linked !== undefined && file === page) onLink(linked);
      },
      () => undefined, // the page was drawn by it: it is there
    );
  };
  // a page with its scripts on tells of the press itself. The browser knows whether there was one: a press in a frame counts
  // for the page around it, and an older browser does not say
  window.addEventListener('message', ({ source, data }) => {
    const isPageShown = source !== null && source === body.querySelector('iframe')?.contentWindow;
    const address = isPageShown && window.navigator.userActivation?.isActive !== false ? pressedAddressTold(data) : undefined;
    if (address !== undefined) followAddress(address);
  });

  /** What was drawn let go of: what still comes for it is for no one. */
  const release = () => {
    finding.over(undefined);
    drawing.unwrap?.();
    drawing.letGoOfPlace?.();
    drawing.view?.dispose();
    drawing = nothingDrawn();
    blameBeside.leave();
    names.leave();
    wrap.hidden = true;
    blame.hidden = true;
  };
  /** Changes left unsaved stay with the editor, for the next time the file is edited. */
  const stopEditing = () => {
    if (!isEdited) return;
    editor.leave();
    isEdited = false;
    body.classList.remove('editing');
  };

  /**
   * The buttons for what the file is and how it shows.
   * @param {FileKind} kind
   * @param {boolean} hasSource — besides its drawing
   */
  const dress = (kind, hasSource) => {
    const isText = kind !== 'image' && kind !== 'video' && kind !== 'pdf' && kind !== 'docx';
    copy.hidden = !isText;
    edit.hidden = !isText;
    edit.classList.toggle('on', isEdited);
    edit.title = isEdited ? 'Show the file' : 'Edit the file here';
    const other = mode === 'document' ? { icon: 'file-code', title: 'Show the source' } : { icon: 'file-text', title: 'Show as a document' };
    viewButton.hidden = isEdited || !hasSource;
    viewButton.replaceChildren(icon(other.icon));
    viewButton.title = other.title;
    viewButton.setAttribute('aria-label', other.title);
    scripts.hidden = isEdited || kind !== 'html' || mode !== 'document';
    scripts.classList.toggle('on', runsScripts);
    scripts.title = runsScripts ? "Stop the page's scripts" : "Run the page's scripts — in a sandbox, out of reach of this page";
    coloured = kind === 'pdf' || kind === 'docx' ? kind : undefined;
    showColours();
    // a page that runs its scripts is out of reach, and cannot be read
    finding.offer(!isEdited && kind !== 'image' && kind !== 'video' && !(kind === 'html' && mode === 'document' && runsScripts));
    onDress({ isText, isEdited });
  };

  /**
   * Has the file shown at the line where the fragment quoted under its link is in its text.
   * @param {FileTarget} linked
   * @param {import('../model/quoted-place.js').Quoted} quoted
   * @param {string} text
   */
  const aimAtQuoted = (linked, quoted, text) => {
    const place = placeOfQuoted(quoted, text);
    const target = atLine(linked, place.kind === 'moved' ? place.line : quoted.line);
    file = target;
    onPlaced(target, wordOf(place, quoted.line));
    return target;
  };

  /**
   * The file read and drawn.
   * @param {FileTarget} linked
   * @param {number} [scrollTop] where it is scrolled to once it is drawn, a video — the second it goes on from
   */
  const draw = (linked, scrollTop) => {
    drawings++;
    release();
    stopEditing();
    const mine = drawing;
    const { quoted } = linked;
    // the line it is to be drawn at is found in its text
    const reading = quoted === undefined ? undefined : host.text(linked.path);
    if (reading !== undefined) body.replaceChildren(h('div', { className: 'panel-message', text: 'Loading…' }));
    void Promise.all([fileViews(), reading]).then(
      ([{ domFinder, hasSource, kindOfPath, queryPattern, renderFile }, read]) => {
        if (drawing !== mine) return;
        const target = quoted !== undefined && read?.ok ? aimAtQuoted(linked, quoted, read.text) : linked;
        const kind = videoTypeOfPath(target.path) === undefined ? kindOfPath(target.path) : 'video';
        const view = (mode ??= firstMode(kind, target));
        dress(kind, kind !== 'video' && hasSource(kind));
        // on a touch screen a page's frame grows as tall as the page and the panel scrolls it: an iPhone scrolls no
        // frame in the sheet, the swipe going to the session behind it
        const frames = isByTouch() ? 'grow' : 'scroll';
        /** @param {import('file-views').DocumentView} [page] */
        const ready = (page) => {
          if (drawing !== mine) return;
          const scroll = page?.scroll ?? { get: () => body.scrollTop, set: (/** @type {number} */ top) => void (body.scrollTop = top) };
          mine.place = () => ({ view, scrollTop: scroll.get() });
          const isCode = body.querySelector('.fv-text > .fv-code') !== null;
          wrap.hidden = !isCode;
          blame.hidden = !isCode;
          pressBlame(false);
          if (isCode && recall(blameKey) === 'on') void showBlame(target);
          if (isCode && isWrapped) mine.unwrap = wrapFileLines(body, target);
          if (kind === 'markdown' && view === 'document') mine.letGoOfPlace = keepPlace(window, body);
          if (scrollTop !== undefined) scroll.set(scrollTop);
          const text = body.querySelector('.fv-code > code, .fv-markdown, .fv-docx');
          const finder = page?.finder ?? (text === null ? undefined : textFinder(domFinder, { text, scroller: body }));
          // a picture has no words, and a page may be one that the browser lets nobody read
          if (finder === undefined) finding.offer(false);
          else finding.over(searchedBy({ finder, queryPattern, root: page?.keys?.document.documentElement ?? body, scroll }));
        };
        body.scrollTop = 0;
        if (kind === 'video') {
          const player = createVideoPlayer(videoUrl(target.path), scrollTop ?? 0);
          mine.view = player;
          mine.place = () => ({ view, scrollTop: player.playedTo() });
          body.replaceChildren(player.element);
          return;
        }
        const drawn = renderFile(body, target, { view, scripts: runsScripts ? 'on' : 'off', frames }, hostFor(target, ready, reading));
        mine.view = drawn;
        if (kind === 'image') body.querySelector('img')?.addEventListener('load', () => ready(), { once: true });
        void drawn.document.then((page) => {
          if (page) ready(page);
          const inPage = page?.keys?.document.defaultView ?? undefined;
          if (inPage === undefined) return;
          onFileLinkPressed(inPage, followAddress);
          // where its reader goes in it must be heard of: led back to where they were before, they would lose their place
          if (callsListeners(inPage)) mine.letGoOfPlace = keepPlace(inPage);
          // its keys are heard there alone
          inPage.addEventListener('keydown', (event) => {
            if (drawing === mine && finding.hears(event)) event.preventDefault();
          });
        });
      },
      () => {
        if (drawing === mine) body.replaceChildren(h('div', { className: 'panel-message', text: `The file cannot be shown: ${whyPartIsMissing}.` }));
      },
    );
  };
  /** The file's text in the editor, at its line. @param {FileTarget} target */
  const startEditing = (target) => {
    release();
    const mine = drawing;
    isEdited = true;
    body.classList.add('editing');
    body.replaceChildren(editor.element);
    void editor.open(target);
    void fileViews().then(
      ({ hasSource, kindOfPath }) => {
        if (drawing !== mine) return;
        const kind = kindOfPath(target.path);
        dress(kind, hasSource(kind));
      },
      () => undefined, // the buttons stay as the file shown had them
    );
  };
  const redraw = () => {
    if (file !== undefined) draw(file);
  };

  viewButton.addEventListener('click', () => {
    mode = mode === 'document' ? 'source' : 'document';
    redraw();
  });
  scripts.addEventListener('click', () => {
    runsScripts = !runsScripts;
    redraw();
  });
  edit.addEventListener('click', () => {
    if (isEdited) redraw();
    else if (file !== undefined) startEditing(file);
  });
  copy.addEventListener('click', async () => {
    if (file === undefined) return;
    // the text edited, saved or not, else the file's as the viewer reads it
    const edited = editor.text();
    if (edited !== undefined) return copyTicked(copy, edited);
    const read = await readFile(file.path);
    if (read.ok) return copyTicked(copy, read.text);
    say(read.message);
  });

  return {
    looks: [finding.button, ...looks],
    copy,
    over: finding.element,
    under: [names.bar, blameBeside.card],
    show({ target, place, isEdited: wasEdited = false, runsScripts: ranScripts = false }) {
      file = target;
      mode = place?.view;
      runsScripts = ranScripts;
      if (wasEdited) startEditing(target);
      else draw(target, place?.scrollTop);
    },
    reload: redraw,
    leave() {
      file = undefined;
      release();
      stopEditing();
      undress();
    },
    reader: () => ({ place: drawing.place?.(), isEdited, runsScripts }),
    remakeEditor: () => void editor.remake(),
    hears: (event) => (isEdited ? isFindKey(event) && editor.find() : finding.hears(event)),
    closeFind: finding.close,
  };
}

/** @returns {Drawing} */
function nothingDrawn() {
  return { view: undefined, place: undefined, unwrap: undefined, letGoOfPlace: undefined };
}

/**
 * What the reader is told of the fragment quoted under a link; nothing where it is at the line linked.
 * @param {import('../model/quoted-place.js').QuotedPlace} place
 * @param {number} line — the one linked
 * @returns {string | undefined}
 */
function wordOf(place, line) {
  if (place.kind === 'there') return undefined;
  const where = place.kind === 'moved' ? `at line ${place.line} here` : 'not there';
  return `The fragment quoted from line ${line} is ${where}: another version of the file was quoted, or it has changed since.`;
}

/**
 * How a file opened shows first: a page linked at a line, its source there; a markdown document is read drawn — the feed
 * links it at a line mostly — its source, the line marked, a press away.
 * @param {FileKind} kind
 * @param {FileTarget} target
 * @returns {Mode}
 */
function firstMode(kind, target) {
  return target.line !== undefined && kind !== 'markdown' ? 'source' : 'document';
}
