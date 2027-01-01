import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

// DOMPurify binds to window on import (through file-views), so the DOM is set up before the panel loads.
const { window } = new JSDOM('<!doctype html><html><body><main id="layout"><aside id="panel" hidden></aside></main></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage, NodeFilter: window.NodeFilter, Text: window.Text, Element: window.Element, HTMLAnchorElement: window.HTMLAnchorElement });
/** jsdom has no media queries. @param {(query: string) => boolean} holds */
const setScreen = (holds) => {
  window.matchMedia = (query) => /** @type {MediaQueryList} */ (/** @type {unknown} */ ({ matches: holds(query), addEventListener: () => undefined, removeEventListener: () => undefined }));
  globalThis.matchMedia = window.matchMedia;
};
/** The page's theme is light, it is wide, and used by a mouse. */
const usualScreen = () => setScreen(() => false);
usualScreen();
// nor a layout: nothing is ever resized
const noResizes = class { observe() {} disconnect() {} };
for (const page of [globalThis, window]) Reflect.set(page, 'ResizeObserver', noResizes);
// and nothing scrolls
const noScroll = () => undefined;
window.Element.prototype.scrollIntoView = noScroll;
// CodeMirror, in which the versions of a changed file are compared, looks for the DOM as it draws, and is told that its lines are nowhere
Object.assign(globalThis, { MutationObserver: window.MutationObserver, Window: window.Window });
/** @type {Map<number, ReturnType<typeof setTimeout>>} */
const frames = new Map();
window.requestAnimationFrame = (/** @type {FrameRequestCallback} */ draw) => {
  const frame = frames.size + 1;
  frames.set(frame, setTimeout(() => draw(performance.now()), 0));
  return frame;
};
window.cancelAnimationFrame = (/** @type {number} */ frame) => clearTimeout(frames.get(frame));
const { createFilePanel } = await import('../public/view/file-panel.js');
const { pageAround } = await import('../test-support/around-view.js');
const around = pageAround(window);
// what a test before left open goes with its panel, which no key is for any more, and what it had the browser remember
beforeEach(() => {
  window.document.dispatchEvent(new window.Event('pointerdown'));
  window.document.body.replaceChildren();
  window.localStorage.clear();
  // a text is nowhere, unless a test says where
  Object.assign(window.Range.prototype, { getClientRects: () => [], getBoundingClientRect: () => new window.DOMRect() });
});
const { icon } = await import('../public/view/icons.js');
const { lookUpName } = await import('../public/model/name-lookup.js');
const { nameAt } = await import('../public/model/code-name.js');
// file-views, which the panel asks for the first time it shows a file, loaded here once: in the tests as in the page, a
// file shown is drawn a moment after it is opened
await import('file-views');
/** Lets the panel draw the file opened: file-views comes to it a moment after. */
const drawn = () => new Promise((done) => setTimeout(done, 0));
/** Lets what the viewer is asked for come, and what waits for it be done. */
const settled = () => new Promise((done) => setTimeout(done, 10));

/** @typedef {import('../public/view/editor-opener.js').EditorOpener} EditorOpener */

/** A viewer without an editor. @type {EditorOpener} */
const noEditor = { reach: async () => 'none', check: async () => 'none', open: async () => ({ ok: false, error: 'no-editor' }) };

/** @typedef {import('../public/model/project.js').Match} Match */

/** A project whose files neither download nor upload. @type {import('../public/view/project-view.js').Transfer} */
const noTransfer = { address: () => '', upload: async () => ({ ok: false, error: 'failed' }) };

/** What the viewer's language servers say of a name: by default there are none. @type {{ says: unknown }} */
const languageServer = { says: { ok: false, error: 'no-server' } };

/**
 * What a test gives the panel of its page; what it does not give is not there.
 * @typedef {object} PanelPage
 * @property {EditorOpener} editor - the editor of the viewer's computer
 * @property {readonly Match[]} lines - the lines the project's search finds a name among
 * @property {Promise<import('../public/view/file-panel.js').OpenInVsCode | undefined>} vscode - VS Code run by the viewer
 * @property {import('../public/view/file-panel.js').FileManager} fileManager - the computer's; the browser is elsewhere
 * @property {() => void} onOpen - something is opened in it from outside
 * @property {() => void} onDocs - its documents changed, or it was opened or put away
 * @property {(id: string, session: string) => void} openKeptNote - a note kept, opened by the page
 * @property {import('../public/view/file-panel.js').PanelParts['changes']} changes - a branch's changes kept, asked for again: by
 *   default none are known
 * @property {import('../public/view/pin-button.js').PinFiles} pins - the files pinned beside the open session: by default
 *   no session is open to pin a file beside
 * @property {import('../public/view/file-editor.js').MakeEditor} markdownEditor - the notes' editor over a markdown file
 * @property {import('../public/view/file-panel.js').PanelParts['computers']} computers - by default every file is on the
 *   viewer's own
 */

/**
 * The panel as app.js creates it, in a page of its own; a file's project is D:/dev/shop.
 * @param {Partial<PanelPage>} [page]
 */
function filePanel({
  editor = noEditor,
  lines = [],
  vscode = Promise.resolve(undefined),
  fileManager = { places: { known: async () => 'none', find: async () => 'none' }, show: () => undefined },
  onOpen = () => undefined,
  onDocs = () => undefined,
  openKeptNote = () => undefined,
  changes = () => undefined,
  pins = { scopesOf: () => undefined, pin: async () => 'pinned', unpin: () => undefined },
  markdownEditor = async () => {
    throw new Error('this test gives no editor for a markdown file');
  },
  computers = { nameOf: () => undefined, answers: async () => true },
} = {}) {
  /** @param {import('../public/model/project.js').SearchQuery} query @returns {Promise<import('../public/model/project.js').SearchFound>} */
  const searched = async (query) => ({ ok: true, root: 'D:/dev/shop', matches: lines.filter((line) => line.text.includes(query.text)), more: false });
  const layout = window.document.createElement('main');
  const panel = window.document.createElement('aside');
  panel.hidden = true;
  layout.append(panel);
  window.document.body.append(layout);
  const files = createFilePanel({
    onOpen,
    onDocs,
    markdownEditor,
    notesEngine: { title: () => 'Edit notes as blocks, as Notion does (Milkdown)', switch: () => undefined },
    openKeptNote,
    changes,
    panel,
    layout,
    editor,
    vscode,
    pins,
    fileManager,
    computers,
    // a folder linked: a project of its own, with one file in it
    folder: (root) => ({ root, listFolder: async (path) => ({ ok: true, path, entries: [{ name: 'logo.svg', kind: 'file' }], more: false }), search: async () => undefined, lookUp: async () => undefined, links: async () => undefined, transfer: noTransfer }),
    // an icon that tells what it was asked for
    iconOf: (name, kind, open) => Object.assign(window.document.createElement('span'), { className: 'file-icon', title: `${kind}:${name}${open ? ':open' : ''}` }),
    project: () => ({
      root: 'D:/dev/shop',
      listFolder: async (path) => ({ ok: true, path, entries: [], more: false }),
      search: async (query) => searched(query),
      lookUp: (asked) => lookUpName({ askServer: async () => languageServer.says, search: searched }, asked),
      transfer: noTransfer,
      // limits.ts imports clock.ts and express, and app.ts imports it
      links: async () => ({
        ok: true,
        imports: [
          { line: 1, spec: './clock', path: 'D:/dev/shop/src/clock.ts' },
          { line: 2, spec: 'express', path: undefined },
          // a type import of the same file further on: listed once
          { line: 9, spec: './clock', path: 'D:/dev/shop/src/clock.ts' },
        ],
        importedBy: [{ path: 'D:/dev/shop/src/app.ts', line: 3, text: "import { allow } from './limits';" }],
        more: false,
      }),
    }),
  }, around.overlays);
  /** Opens the file a link in the feed points at. @param {string} path */
  const open = (path) => files.open({ path, line: undefined, endLine: undefined });
  /** The path of the picture the panel shows. */
  const shownPicture = () => {
    const image = panel.querySelector('.panel-body img');
    return image instanceof window.HTMLImageElement ? new URL(image.src).searchParams.get('path') : undefined;
  };
  return { panel, files, open, shownPicture };
}

/** The shop's files: two at the top of its folder. @type {import('../public/view/file-panel.js').ProjectSource} */
const shop = {
  root: 'D:/dev/shop',
  listFolder: async (path) => ({ ok: true, path, entries: path === 'D:/dev/shop' ? [{ name: 'README.md', kind: 'file' }, { name: 'limits.ts', kind: 'file' }] : [], more: false }),
  search: async () => undefined,
  lookUp: async () => undefined,
  transfer: noTransfer,
};
/**
 * A branch of the shop that changed these files: two lines were put in at the top of each, and are not committed yet.
 * @param {readonly string[]} own
 * @param {Readonly<Record<string, readonly string[]>>} [others] - what the branches of other work trees changed, by their names: the
 *   session works in these
 * @returns {import('../public/view/branch-review.js').ChangesSource}
 */
const changesIn = (own, others = {}) => ({
  key: `session:${own.join()}`,
  trees: async () => [...Object.keys(others).map((branch) => treeOf(branch)), { ...treeOf('feat'), isOwn: true }],
  load: async ({ folder }) => changedIn(folder === undefined ? 'feat' : (folder.split('/').at(-1) ?? ''), folder === undefined ? own : (others[folder.split('/').at(-1) ?? ''] ?? [])),
  loadVersions: async (_asked, { path }) => ({ ok: true, before: `the end of ${path}\n`, after: `one\ntwo\nthe end of ${path}\n`, isNow: true }),
  loadBlame: async () => undefined,
  loadCommit: async () => undefined,
  mark: async () => true,
  chooseParent: async () => true,
});
/** Such changes over a viewer slow to answer: each of its answers comes once it is let go. @param {readonly string[]} own */
const slowChangesIn = (own) => {
  const source = changesIn(own);
  /** @type {(() => void)[]} */
  const answers = [];
  /** @type {typeof source.load} */
  const load = async (asked) => {
    await new Promise((done) => answers.push(() => done(undefined)));
    return source.load(asked);
  };
  return { source: { ...source, load }, answers };
};
/** The work tree of a branch. @param {string} branch */
const treeOf = (branch) => ({ folder: `D:/dev/${branch}`, branch, repository: 'shop', isOwn: false, at: undefined });
/** @param {string} branch @param {readonly string[]} paths @returns {Extract<import('../public/model/branch-changes.js').BranchChanges, { ok: true }>} */
const changedIn = (branch, paths) => ({
  ok: true,
  root: branch === 'feat' ? 'D:/dev/shop' : `D:/dev/${branch}`,
  branch,
  isCheckedOut: true,
  mode: 'own',
  starts: [{ branch, parent: 'main', sha: 'a'.repeat(40), how: 'made-from' }],
  since: branch,
  after: undefined,
  base: { name: 'main', sha: 'a'.repeat(40), how: 'made-from' },
  commits: [],
  files: paths.map((path) => ({ path, oldPath: undefined, status: 'modified', added: 2, removed: 0, mark: path, edits: [{ commit: undefined, path, oldPath: path, from: 'b'.repeat(40), to: 'c'.repeat(40), isSubmodule: false }] })),
  branches: ['main', branch],
  viewed: [],
});
/** A branch that changed the shop's README. */
const shopChanges = changesIn(['README.md']);
/** A note as the page shows it in the panel. @param {string} id @param {() => Promise<void>} [reload] */
const noteShown = (id, reload = async () => undefined) => ({
  id,
  session: 'a1c2a10b-1111-4222-8333-000000000001',
  element: Object.assign(window.document.createElement('div'), { textContent: `What note ${id} says` }),
  actions: window.document.createElement('span'),
  name: () => `Note ${id}`,
  reload,
  /** @returns {string | undefined} */
  summary: () => undefined,
  save: () => undefined,
  remakeEditor: () => undefined, dispose: () => undefined,
});
/** A link's target. @param {string} path @param {number} [line] */
const at = (path, line) => ({ path, line, endLine: undefined });

/** Presses what the selector finds in the panel, and lets the panel draw. @param {HTMLElement} panel @param {string} selector */
async function press(panel, selector) {
  const button = panel.querySelector(selector);
  assert.ok(button instanceof window.HTMLElement && button.closest('[hidden]') === null, `no ${selector} to press`);
  button.click();
  await settled();
}

/**
 * What the panel shows and leads back to, and which document it says that is.
 * @param {{ panel: HTMLElement, files: import('../public/view/file-panel.js').FilePanel }} shown
 */
function standing({ panel, files }) {
  const back = panel.querySelector('.panel-back');
  return {
    title: panel.hidden ? undefined : panel.querySelector('.panel-name')?.textContent,
    back: back?.hasAttribute('hidden') ? undefined : back?.textContent,
    beside: panel.querySelector('.panel-side:not([hidden]) .project') !== null,
    document: files.shownDocs()[0],
    kept: files.docs().map((doc) => doc.key),
  };
}

/** The panel's body, which scrolls what it shows. @param {HTMLElement} panel */
function bodyOf(panel) {
  const body = panel.querySelector('.panel-body');
  assert.ok(body instanceof window.HTMLElement);
  return body;
}

/** @param {string} path */
async function openedAt(path) {
  const { panel, open } = filePanel();
  open(path);
  await drawn();
  return panel;
}

// A picture linked from the feed is shown as the picture, not refused as a file that is not text
test('filePanel_Should_ShowPicture_When_LinkedFileIsImage', async () => {
  const panel = await openedAt('D:/dev/x/docs/mobile.png');

  const image = panel.querySelector('.panel-body img');
  assert.ok(image instanceof window.HTMLImageElement);
  const source = new URL(image.src);
  assert.deepEqual({ address: source.pathname, path: source.searchParams.get('path') }, { address: '/api/file/image', path: 'D:/dev/x/docs/mobile.png' });
});

// A picture that does not load — gone, too large, not a picture inside — leaves a word instead of a broken image
test('filePanel_Should_SayPictureIsNotShown_When_ItDoesNotLoad', async () => {
  const panel = await openedAt('D:/dev/x/docs/gone.png');
  const image = panel.querySelector('.panel-body img');
  assert.ok(image);

  image.dispatchEvent(new window.Event('error'));

  assert.deepEqual(
    [...panel.querySelectorAll('.panel-body > *')].map((node) => node.className),
    ['fv-message'],
  );
});

// A picture that fails only after another file was opened leaves that file in the panel
test('filePanel_Should_KeepFileOpenedLater_When_EarlierPictureFails', async () => {
  const { panel, open, shownPicture } = filePanel();
  open('D:/dev/x/docs/gone.png');
  await drawn();
  const earlier = panel.querySelector('.panel-body img');
  assert.ok(earlier);
  open('D:/dev/x/docs/screenshot.png');
  await drawn();

  earlier.dispatchEvent(new window.Event('error'));

  assert.equal(shownPicture(), 'D:/dev/x/docs/screenshot.png');
});

/** The video that the panel plays. @param {HTMLElement} panel */
function playerIn(panel) {
  const player = panel.querySelector('.panel-body video');
  assert.ok(player instanceof window.HTMLVideoElement, 'no video in the panel');
  return player;
}

// A video linked from the feed plays in the panel, not refused as a file that is not text; there is no text of it to copy or edit
test('A video opened in the panel plays there, in the page on an iPhone too', async () => {
  const panel = await openedAt('D:/dev/x/docs/demo.mp4');

  const player = playerIn(panel);
  const source = new URL(player.src);
  assert.deepEqual({ address: source.pathname, path: source.searchParams.get('path') }, { address: '/api/file/video', path: 'D:/dev/x/docs/demo.mp4' });
  assert.deepEqual([player.controls, player.hasAttribute('playsinline')], [true, true]);
  assert.deepEqual(['.panel-copy', '.panel-edit', '.panel-links', '.panel-view-toggle'].filter((button) => panel.querySelector(button)?.closest('[hidden]') === null), []);
});

// The file is gone, or its picture is packed in a way this browser does not know
test('A video that does not play leaves a word in its place', async () => {
  const panel = await openedAt('D:/dev/x/docs/gone.mp4');

  playerIn(panel).dispatchEvent(new window.Event('error'));

  assert.deepEqual([...panel.querySelectorAll('.panel-body > *')].map((node) => node.className), ['panel-message']);
});

// A <video> taken off the page is heard on, and holds its connection to the viewer, until it is given nothing to load
test('A video left is let go of, whether the panel is put away or shows another file', async (t) => {
  /** The videos the browser was told to load anew, and what. @type {[player: Element, address: string | null][]} */
  const loaded = [];
  t.mock.method(window.HTMLMediaElement.prototype, 'load', /** @this {HTMLMediaElement} */ function load() {
    loaded.push([this, this.getAttribute('src')]);
  });
  const { panel, files, open } = filePanel();
  open('D:/dev/x/docs/demo.mp4');
  await drawn();
  const first = playerIn(panel);
  open('D:/dev/x/docs/mobile.png');
  await drawn();
  open('D:/dev/x/docs/demo.mp4');
  await drawn();
  const second = playerIn(panel);
  files.close();

  assert.deepEqual(loaded, [[first, null], [second, null]]);
});

// As a document opens again where its reader was
test('A video put away goes on from where it was, and ↻ plays it from its beginning', async () => {
  const { panel, files } = filePanel();
  files.open(at('D:/dev/x/docs/demo.mp4'));
  await drawn();
  playerIn(panel).currentTime = 754.5;
  files.close();
  files.reopen();
  await drawn();
  const reopened = playerIn(panel).currentTime;
  await press(panel, '.panel-reload');

  assert.deepEqual({ reopened, loadedAnew: playerIn(panel).currentTime }, { reopened: 754.5, loadedAnew: 0 });
});

// A file's text may come late, or the word that its path is a folder's
test('What comes for a file only once something else was opened changes nothing', async () => {
  /** @param {object} reply — to the file opened first @param {(shown: ReturnType<typeof filePanel>) => void} openSince */
  const after = async (reply, openSince) => {
    /** @type {(value?: unknown) => void} */
    let come = () => undefined;
    const late = new Promise((resolve) => {
      come = resolve;
    });
    globalThis.fetch = async (/** @type {string | URL | Request} */ address) => {
      const isLate = new URL(String(address), 'http://localhost/').searchParams.get('path') === 'slow.txt';
      if (isLate) await late;
      return new Response(JSON.stringify(isLate ? reply : { ok: true, content: 'quick text', version: 'v1' }));
    };
    const shown = filePanel();
    shown.open('slow.txt');
    await settled();
    openSince(shown);
    await settled();
    come();
    await settled();
    return [standing(shown).title, (shown.panel.querySelector('.fv-code code') ?? bodyOf(shown.panel).firstElementChild)?.textContent];
  };
  const text = { ok: true, content: 'slow text', version: 'v1' };
  const folder = { ok: false, error: 'not-a-file' };

  assert.deepEqual(
    [await after(text, ({ open }) => open('quick.txt')), await after(text, ({ files }) => files.showNote(noteShown('n1'))), await after(folder, ({ files }) => files.showNote(noteShown('n1')))],
    [['quick.txt', 'quick text'], ['Note n1', 'What note n1 says'], ['Note n1', 'What note n1 says']],
  );
});

// A file opens in the editor at its marked line from a browser on the viewer's computer; one elsewhere gets no button;
// one not known yet finds out on the press, and the button goes if the browser is elsewhere
test('filePanel_Should_OpenFileInEditorAtItsLine_OnViewersComputerOnly', async () => {
  /** @type {(string | number)[][]} */
  const opened = [];
  /** @param {import('../public/model/machine.js').EditorReach} reach @param {import('../public/model/machine.js').EditorReach} checked @returns {EditorOpener} */
  const editor = (reach, checked) => ({
    reach: async () => reach,
    check: async () => checked,
    open: async (path, line) => {
      opened.push([path, line]);
      return { ok: true };
    },
  });
  const panels = [editor('same', 'same'), editor('elsewhere', 'elsewhere'), editor('unknown', 'elsewhere'), editor('unknown', 'same')].map((one) => filePanel({ editor: one }));
  for (const { files } of panels) files.open({ path: 'D:/dev/x/App.cs', line: 21, endLine: undefined });
  const settle = () => new Promise((done) => setTimeout(done, 10));
  /** @param {HTMLElement} panel */
  const buttonOf = (panel) => {
    const button = panel.querySelector('.panel-editor');
    assert.ok(button instanceof window.HTMLButtonElement);
    return button;
  };
  const shown = () => panels.map(({ panel }) => !buttonOf(panel).hidden);
  await settle();
  const before = shown();

  for (const at of [0, 2, 3]) buttonOf(panels[at]?.panel ?? window.document.body).click();
  await settle();

  assert.deepEqual({ before, after: shown(), opened }, { before: [true, false, true, true], after: [true, false, false, true], opened: [['D:/dev/x/App.cs', 21], ['D:/dev/x/App.cs', 21]] });
});

// A browser that keeps the page from this computer's apps keeps the button: a press says where to let the page in — over
// the file, not in it, where a file scrolled down would hide it — and the next press, the page let in, opens the file
test('filePanel_Should_TellHowToLetPageIn_When_BrowserKeepsItFromThisComputersApps', async () => {
  /** @type {import('../public/model/machine.js').EditorReach[]} */
  const checks = ['blocked', 'same'];
  /** @type {(string | number)[][]} */
  const opened = [];
  const { panel, files } = filePanel({
    editor: {
      reach: async () => 'unknown',
      check: async () => checks.shift() ?? 'none',
      open: async (path, line) => {
        opened.push([path, line]);
        return { ok: true };
      },
    },
  });
  files.open({ path: 'D:/dev/x/App.cs', line: 21, endLine: undefined });
  const settle = () => new Promise((done) => setTimeout(done, 10));
  await settle();
  const button = panel.querySelector('.panel-editor');
  assert.ok(button instanceof window.HTMLButtonElement);

  button.click();
  await settle();
  const note = panel.querySelector('.panel-note:not([hidden])');
  const told = { shown: !button.hidden, inFile: note?.closest('.panel-body') !== null, letIn: note?.textContent?.includes('Apps on device') };
  button.click();
  await settle();

  assert.deepEqual({ told, opened }, { told: { shown: true, inFile: false, letIn: true }, opened: [['D:/dev/x/App.cs', 21]] });
});

// A file opens in VS Code in the browser at its line when the viewer runs VS Code — from any browser, it is reached
// through the viewer; a viewer without it shows no button, nor does a list in place of a file
// The file open shows in its folder in the computer's file manager, picked out — from a browser on the viewer's
// computer; one elsewhere has no such button, nor does a list in place of a file
test('filePanel_Should_ShowFileInItsFolder_FromBrowserOnViewersComputer', async () => {
  /** @type {string[]} */
  const shown = [];
  /** @param {import('../public/model/machine.js').EditorReach} place @returns {import('../public/view/file-panel.js').FileManager} */
  const at = (place) => ({ places: { known: async () => place, find: async () => place }, show: (path) => void shown.push(path) });
  const here = filePanel({ fileManager: at('same') });
  const away = filePanel({ fileManager: at('elsewhere') });
  for (const { files } of [here, away]) files.open({ path: 'D:/dev/x/App.cs', line: 21, endLine: undefined });
  await settled();
  /** @param {HTMLElement} panel */
  const buttonOf = (panel) => {
    const button = panel.querySelector('.panel-folder');
    assert.ok(button instanceof window.HTMLButtonElement);
    return button;
  };
  /** @param {Element | null} element — shown unless it or a box it is in is hidden */
  const visible = (element) => element !== null && element.closest('[hidden]') === null;
  const before = [here, away].map(({ panel }) => visible(buttonOf(panel)));

  buttonOf(here.panel).click();
  await settled();
  here.files.showFolder('D:/dev/x/');

  assert.deepEqual({ before, shown, overList: visible(buttonOf(here.panel)) }, { before: [true, false], shown: ['D:/dev/x/App.cs'], overList: false });
});

test('filePanel_Should_OpenFileInVsCodeAtItsLine_When_ViewerRunsIt', async () => {
  /** @type {(string | number | undefined)[][]} */
  const opened = [];
  const withVsCode = filePanel({ vscode: Promise.resolve((path, line) => void opened.push([path, line])) });
  const without = filePanel();
  for (const { files } of [withVsCode, without]) files.open({ path: 'D:/dev/x/App.cs', line: 21, endLine: undefined });
  await settled();
  /** @param {HTMLElement} panel */
  const buttonOf = (panel) => {
    const button = panel.querySelector('.panel-vscode');
    assert.ok(button instanceof window.HTMLButtonElement);
    return button;
  };
  const shown = [withVsCode, without].map(({ panel }) => !buttonOf(panel).hidden);

  buttonOf(withVsCode.panel).click();
  withVsCode.files.showFolder('D:/dev/x/');

  assert.deepEqual({ shown, opened, overList: !buttonOf(withVsCode.panel).hidden }, { shown: [true, false], opened: [['D:/dev/x/App.cs', 21]], overList: false });
});

/**
 * The viewer's answers to /api/file: the text of each file by its path.
 * @param {Record<string, string>} texts
 */
function serveTexts(texts) {
  globalThis.fetch = async (/** @type {string | URL | Request} */ address) => {
    const path = new URL(String(address), 'http://localhost/').searchParams.get('path') ?? '';
    const content = texts[path];
    return new Response(JSON.stringify(content === undefined ? { ok: false, error: 'not-found' } : { ok: true, content, version: 'v1' }));
  };
}
test('The file panel remembers wrapping across files and reloads without changing the text or its links', async () => {
  const text = 'Read https://example.com/guide and the instructions below.\n\n  Keep these spaces.';
  serveTexts({ 'guide.txt': text, 'events.log': 'One long event' });
  const first = await openedAt('guide.txt');
  const wrap = first.querySelector('.panel-tools .panel-edit + button[aria-label="Wrap long lines"]');
  assert.ok(wrap instanceof window.HTMLButtonElement && !wrap.hidden, 'Wrap beside Edit');
  assert.equal(wrap.getAttribute('aria-pressed'), 'false');
  wrap.click();

  assert.equal(wrap.getAttribute('aria-pressed'), 'true');
  assert.ok(first.querySelector('.panel-body.wrap-lines'));
  assert.equal(first.querySelector('.fv-code code')?.textContent, text);
  assert.equal(first.querySelector('.fv-code a')?.getAttribute('href'), 'https://example.com/guide');
  const reopened = await openedAt('events.log');
  const kept = reopened.querySelector('[aria-label="Wrap long lines"]');
  assert.ok(kept instanceof window.HTMLButtonElement && !kept.hidden);
  assert.equal(kept.getAttribute('aria-pressed'), 'true');
  kept.click();
  assert.equal(reopened.querySelector('.panel-body.wrap-lines'), null);
  assert.equal((await openedAt('guide.txt')).querySelector('[aria-label="Wrap long lines"]')?.getAttribute('aria-pressed'), 'false');
});

test('Wrapping long lines keeps numbers and the linked range aligned, then restores the flat view', async (t) => {
  serveTexts({ 'guide.txt': 'A long first line\nSecond\nThird\nFourth' });
  const { files, panel } = filePanel();
  files.open({ path: 'guide.txt', line: 2, endLine: 3 });
  await drawn();
  const body = panel.querySelector('.panel-body');
  const code = panel.querySelector('.fv-code code');
  const wrap = panel.querySelector('.panel-wrap');
  const mark = panel.querySelector('.fv-line-mark');
  assert.ok(body && code instanceof window.HTMLElement && wrap instanceof window.HTMLButtonElement && mark instanceof window.HTMLElement);

  // jsdom has no layout. The first line occupies three rows, the rest one each.
  Object.defineProperty(body, 'clientHeight', { value: 240 });
  code.style.lineHeight = '20px';
  window.Range.prototype.getBoundingClientRect = function () {
    const preceding = this.startContainer.textContent?.slice(0, this.startOffset).split('\n').length;
    return new window.DOMRect(0, preceding === 1 ? 40 : preceding === 2 ? 60 : 80, 0, 15);
  };
  t.after(() => void Reflect.deleteProperty(window.Range.prototype, 'getBoundingClientRect'));
  const shown = () => ({ numbers: body.querySelector('.fv-gutter')?.textContent, top: mark.style.top, height: mark.style.height });
  const original = shown();
  wrap.click();
  assert.deepEqual(shown(), { numbers: '1\n\n\n2\n3\n4', top: '60px', height: '40px' });
  wrap.click();
  assert.deepEqual(shown(), original);
});

const rounding = { sha: 'b'.repeat(40), author: 'Ben', time: Date.parse('2026-04-02T11:30:00Z'), subject: 'Round the total', path: 'src/cart.js', oldPath: 'src/basket.js' };
const adding = { sha: 'a'.repeat(40), author: 'Ann', time: Date.parse('2025-03-01T10:00:00Z'), subject: 'Add the cart', path: 'src/cart.js' };

/**
 * The viewer's answers about files in git: each one's text and its blame — none for a file git has no history of — and
 * the commit behind a line, by its sha.
 * @param {Record<string, { content: string, runs?: readonly { line: number, count: number, commit?: string }[], madeBy?: string }>} files -
 *   madeBy: who made both commits, if one person did
 * @param {Record<string, { message: string, rows: readonly object[] }>} [commits]
 */
function serveBlamed(files, commits = {}) {
  globalThis.fetch = async (/** @type {string | URL | Request} */ address) => {
    const url = new URL(String(address), 'http://localhost/');
    const file = files[url.searchParams.get('path') ?? ''];
    /** @type {Record<string, () => object>} */
    const replies = {
      '/api/file': () => (file === undefined ? { ok: false, error: 'not-found' } : { ok: true, content: file.content, version: 'v1' }),
      '/api/file/blame': () => (file?.runs === undefined ? { ok: false, error: 'no-history' } : { ok: true, commits: [adding, rounding].map((commit) => ({ ...commit, author: file.madeBy ?? commit.author })), runs: file.runs }),
      // git finds what a commit that renamed the file changed in it by both its names
      '/api/file/commit': () => (url.searchParams.get('commit') === rounding.sha && url.searchParams.get('old') !== rounding.oldPath ? { ok: false, error: 'not-found' } : { ok: true, binary: false, ...commits[url.searchParams.get('commit') ?? ''] }),
    };
    return new Response(JSON.stringify(replies[url.pathname]?.() ?? { ok: false }));
  };
}

/** git at work on a blame of long.js, for as long as it is held: the others' are answered at once. */
function holdBlame() {
  const answer = globalThis.fetch;
  let release = () => {};
  const held = new Promise((done) => {
    release = () => done(undefined);
  });
  globalThis.fetch = async (address, init) => {
    if (/blame.*long/.test(String(address))) await held;
    return answer(address, init);
  };
  return release;
}

/** @param {HTMLElement} panel */
function blameButton(panel) {
  const button = panel.querySelector('.panel-tools .panel-blame');
  assert.ok(button instanceof window.HTMLButtonElement, 'no Blame button');
  return button;
}

/** Who stands beside the code, and beside how many lines, from the first. @param {HTMLElement} panel */
const blamed = (panel) => [...panel.querySelectorAll('.fv-code .blame-run')].map((run) => `${run.querySelector('.blame-author')?.textContent} ×${run instanceof window.HTMLElement ? run.style.getPropertyValue('--lines') : ''}`);

// Blame, pressed over code, puts who last changed each line beside it — nobody yet, for lines not committed — and takes
// it away on the next press
test('filePanel_Should_ShowWhoLastChangedEachLine_WhenBlameIsPressed_AndHideItOnTheNext', async () => {
  serveBlamed({ 'D:/dev/x/cart.js': { content: 'one\ntwo\nthree\nfour\n', runs: [{ line: 1, count: 1, commit: adding.sha }, { line: 2, count: 2, commit: rounding.sha }, { line: 4, count: 1 }] } });
  const panel = await openedAt('D:/dev/x/cart.js');
  const button = blameButton(panel);
  const before = { hidden: button.hidden, pressed: button.getAttribute('aria-pressed'), blamed: blamed(panel) };

  button.click();
  await settled();
  const shown = { pressed: button.getAttribute('aria-pressed'), blamed: blamed(panel) };
  button.click();

  assert.deepEqual({ before, shown, after: { pressed: button.getAttribute('aria-pressed'), blamed: blamed(panel) } }, {
    before: { hidden: false, pressed: 'false', blamed: [] },
    shown: { pressed: 'true', blamed: ['Ann ×1', 'Ben ×2', 'Not committed yet ×1'] },
    after: { pressed: 'false', blamed: [] },
  });
});

// The newer a commit among those of the file, the stronger the colour of its lines: what changed lately is seen at a
// glance
test('filePanel_Should_ColourLinesByHowLatelyTheyChanged', async () => {
  serveBlamed({ 'D:/dev/x/cart.js': { content: 'one\ntwo\nthree\n', runs: [{ line: 1, count: 1, commit: adding.sha }, { line: 2, count: 1, commit: rounding.sha }, { line: 3, count: 1, commit: adding.sha }] } });
  const panel = await openedAt('D:/dev/x/cart.js');

  blameButton(panel).click();
  await settled();

  assert.deepEqual([...panel.querySelectorAll('.blame-run')].map((run) => run instanceof window.HTMLElement && run.style.getPropertyValue('--fresh')), ['0', '1', '0']);
});

test('Where one person made every commit of a file its lines are told by what the commits were for: the name would be the same beside all of them', async () => {
  serveBlamed({ 'D:/dev/x/cart.js': { content: 'one\ntwo\nthree\n', runs: [{ line: 1, count: 1, commit: adding.sha }, { line: 2, count: 1, commit: rounding.sha }, { line: 3, count: 1 }], madeBy: 'Ann' } });
  const panel = await openedAt('D:/dev/x/cart.js');

  blameButton(panel).click();
  await settled();

  assert.deepEqual([...panel.querySelectorAll('.blame-run')].map((run) => run.firstElementChild?.textContent), ['Add the cart', 'Round the total', 'Not committed yet']);
});

/** What the panel says of a button pressed. @param {HTMLElement} panel */
const saidIn = (panel) => {
  const note = panel.querySelector('.panel-note');
  return note instanceof window.HTMLElement && !note.hidden ? note.textContent : undefined;
};

// Blame shown once shows beside the files opened after, in a page loaded anew too, until it is pressed off; a file git
// has no history of opens without it, and without a word
test('filePanel_Should_KeepBlameForFilesOpenedAfter_And_StaySilentOverFileWithoutHistory', async () => {
  const runs = [{ line: 1, count: 1, commit: adding.sha }];
  serveBlamed({ 'D:/dev/x/cart.js': { content: 'one\n', runs }, 'D:/dev/x/draft.js': { content: 'one\n' }, 'D:/dev/x/total.js': { content: 'one\n', runs } });
  const first = await openedAt('D:/dev/x/cart.js');
  blameButton(first).click();
  await settled();

  const { panel, open } = filePanel();
  /** @param {string} path */
  const opened = async (path) => {
    open(path);
    await settled();
    return { blamed: blamed(panel), pressed: blameButton(panel).getAttribute('aria-pressed'), said: saidIn(panel) };
  };

  assert.deepEqual({ draft: await opened('D:/dev/x/draft.js'), total: await opened('D:/dev/x/total.js') }, {
    draft: { blamed: [], pressed: 'false', said: undefined },
    total: { blamed: ['Ann ×1'], pressed: 'true', said: undefined },
  });
});

// Pressed over a file there is no blame for, the button tells why, and stays off
test('filePanel_Should_TellWhyThereIsNoBlame_WhenPressedOverSuchFile', async () => {
  serveBlamed({ 'D:/dev/x/draft.js': { content: 'one\n' } });
  const panel = await openedAt('D:/dev/x/draft.js');

  blameButton(panel).click();
  await settled();

  assert.match(saidIn(panel) ?? 'nothing said', /not committed/);
  assert.equal(blameButton(panel).getAttribute('aria-pressed'), 'false');
});

test('What was said of a button goes once the file is read again: it may be so no more', async () => {
  serveBlamed({ 'D:/dev/x/draft.js': { content: 'one\n' } });
  const panel = await openedAt('D:/dev/x/draft.js');
  blameButton(panel).click();
  await settled();
  const said = saidIn(panel);
  await press(panel, '.panel-reload');

  assert.deepEqual([typeof said, saidIn(panel)], ['string', undefined]);
});

// git takes its time over a long history: once another file is open it is not waited for, and its answer that comes all the
// same is not put beside that one's code, and says nothing
test('filePanel_Should_DropBlameThatComesOnceAnotherFileIsOpen', async () => {
  serveBlamed({ 'D:/dev/x/long.js': { content: 'one\n', runs: [{ line: 1, count: 1, commit: adding.sha }] }, 'D:/dev/x/draft.js': { content: 'one\n' } });
  const release = holdBlame();
  const answer = globalThis.fetch;
  /** Whether git still works for it, as the viewer sees. */
  let isWaitedFor = true;
  globalThis.fetch = async (address, init) => {
    if (/blame.*long/.test(String(address))) init?.signal?.addEventListener('abort', () => (isWaitedFor = false));
    return answer(address, init);
  };
  const { panel, open } = filePanel();
  open('D:/dev/x/long.js');
  await settled();
  blameButton(panel).click();

  open('D:/dev/x/draft.js');
  await settled();
  release();
  await settled();

  assert.equal(isWaitedFor, false);
  assert.deepEqual({ blamed: blamed(panel), pressed: blameButton(panel).getAttribute('aria-pressed'), said: saidIn(panel) }, { blamed: [], pressed: 'false', said: undefined });
});

/** The commit shown under the code, if one is. @param {HTMLElement} panel */
function shownCommit(panel) {
  const card = panel.querySelector('.blame-card');
  if (!(card instanceof window.HTMLElement) || card.hidden) return undefined;
  const textOf = (/** @type {string} */ part) => card.querySelector(part)?.textContent;
  return { sha: textOf('.blame-card-sha'), author: textOf('.blame-card-author'), subject: textOf('.blame-card-subject'), rest: textOf('.blame-card-rest'), lines: [...card.querySelectorAll('table.diff tr')].map((row) => `${row.className} ${row.querySelector('.line')?.textContent}`) };
}

/** The lines of one author pressed. @param {HTMLElement} panel @param {string} author */
function pressLinesOf(panel, author) {
  const run = [...panel.querySelectorAll('.blame-run')].find((one) => one.querySelector('.blame-author')?.textContent === author);
  assert.ok(run instanceof window.HTMLButtonElement, `no lines of ${author} to press`);
  run.click();
}

// A press on a commit's lines shows it under the code — why the lines are as they are: its whole message, and what it
// changed in the file; another press on them puts it away
test('filePanel_Should_ShowCommitBehindLines_WhenTheyArePressed_AndPutItAwayOnTheNext', async () => {
  serveBlamed(
    { 'D:/dev/x/cart.js': { content: 'one\ntwo, rounded\n', runs: [{ line: 1, count: 1, commit: adding.sha }, { line: 2, count: 1, commit: rounding.sha }] } },
    { [rounding.sha]: { message: 'Round the total\nonce, away from zero.\n\nA cent was lost on every line.', rows: [{ kind: 'del', oldNo: 2, text: 'two' }, { kind: 'add', newNo: 2, text: 'two, rounded' }] } },
  );
  const panel = await openedAt('D:/dev/x/cart.js');
  blameButton(panel).click();
  await settled();

  pressLinesOf(panel, 'Ben');
  await settled();
  const shown = shownCommit(panel);
  pressLinesOf(panel, 'Ben');

  assert.deepEqual({ shown, after: shownCommit(panel) }, {
    shown: { sha: 'bbbbbbb', author: 'Ben', subject: 'Round the total', rest: 'once, away from zero.\n\nA cent was lost on every line.', lines: ['del two', 'add two, rounded'] },
    after: undefined,
  });
});

test('The commit behind lines goes with their file', async (t) => {
  serveBlamed({ 'D:/dev/x/cart.js': { content: 'one\n', runs: [{ line: 1, count: 1, commit: rounding.sha }] }, 'D:/dev/x/tax.js': { content: 'two\n', runs: [] } }, { [rounding.sha]: { message: 'Round the total', rows: [] } });
  const { panel, files, open } = filePanel();
  t.after(files.close);
  open('D:/dev/x/cart.js');
  await settled();
  blameButton(panel).click();
  await settled();
  pressLinesOf(panel, 'Ben');
  await settled();
  const shown = shownCommit(panel)?.subject;

  open('D:/dev/x/tax.js');
  await settled();

  assert.deepEqual([shown, shownCommit(panel)], ['Round the total', undefined]);
});

// The commit takes the panel's bottom, where the lines pressed may be: they are brought back in sight once it is drawn
test('filePanel_Should_KeepLinesPressedInSight_WhenCommitComesUnderThem', async (t) => {
  serveBlamed({ 'D:/dev/x/cart.js': { content: 'one\ntwo\n', runs: [{ line: 1, count: 1, commit: adding.sha }, { line: 2, count: 1, commit: rounding.sha }] } }, { [rounding.sha]: { message: 'Round the total', rows: [] } });
  /** @type {string[]} */
  const shownAgain = [];
  Reflect.set(window.Element.prototype, 'scrollIntoView', /** @this {Element} */ function () {
    shownAgain.push(`${this.textContent}, the commit under them: ${shownCommit(panel)?.subject}`);
  });
  t.after(() => void Reflect.set(window.Element.prototype, 'scrollIntoView', noScroll));
  const panel = await openedAt('D:/dev/x/cart.js');
  blameButton(panel).click();
  await settled();

  pressLinesOf(panel, 'Ben');
  await settled();

  assert.deepEqual(shownAgain, ['Ben, the commit under them: Round the total']);
});

// Escape puts the commit under the code away and leaves the file open: the page, which would close the panel, has something
// to do only at the next one. A press elsewhere — on the code the commit is about — leaves the commit
test('filePanel_Should_PutAwayCommitAlone_OnEscape', async (t) => {
  serveBlamed({ 'D:/dev/x/cart.js': { content: 'one\n', runs: [{ line: 1, count: 1, commit: rounding.sha }] } }, { [rounding.sha]: { message: 'Round the total', rows: [] } });
  const { panel, files, open } = filePanel();
  t.after(files.close);
  open('D:/dev/x/cart.js');
  await settled();
  blameButton(panel).click();
  await settled();
  pressLinesOf(panel, 'Ben');
  await settled();
  const before = around.agentStopped();
  const now = () => ({ commit: shownCommit(panel)?.subject, lit: panel.querySelector('.blame-run.chosen') !== null, panel: files.isOpen(), leftToPage: around.agentStopped() - before });

  around.press(panel.querySelector('.fv-code'));
  const pressedElsewhere = now();
  around.escape(window.document.body);
  const once = now();
  around.escape(window.document.body);

  const shown = { commit: 'Round the total', lit: true, panel: true, leftToPage: 0 };
  assert.deepEqual(
    { pressedElsewhere, once, twice: now() },
    { pressedElsewhere: shown, once: { ...shown, commit: undefined, lit: false }, twice: { ...shown, commit: undefined, lit: false, leftToPage: 1 } },
  );
});

// git takes seconds over a long history: the column is there meanwhile, saying so — a quick answer comes without it
test('filePanel_Should_SayGitIsAtWork_WhenBlameTakesLong', async () => {
  serveBlamed({ 'D:/dev/x/long.js': { content: 'one\n', runs: [{ line: 1, count: 1, commit: adding.sha }] } });
  const release = holdBlame();
  const panel = await openedAt('D:/dev/x/long.js');
  const column = () => panel.querySelector('.fv-code .blame')?.textContent;

  blameButton(panel).click();
  await settled();
  const atOnce = column();
  await new Promise((done) => setTimeout(done, 400));
  const meanwhile = column();
  release();
  await settled();

  assert.equal(atOnce, undefined);
  assert.match(meanwhile ?? 'nothing', /Reading/);
  assert.deepEqual(blamed(panel), ['Ann ×1']);
});

// Long lines wrapped take more rows than one: those who changed them stand beside all of their rows, or all below would
// stand beside lines of others; not wrapped, a line is one row again
test('filePanel_Should_KeepBlameBesideItsLines_WhenLongLinesAreWrapped', async (t) => {
  serveBlamed({ 'D:/dev/x/terms.txt': { content: 'A long first line\nSecond\nThird\nFourth', runs: [{ line: 1, count: 1, commit: adding.sha }, { line: 2, count: 2, commit: rounding.sha }, { line: 4, count: 1 }] } });
  /** @type {(() => void)[]} */
  const resized = [];
  Reflect.set(globalThis, 'ResizeObserver', class {
    /** @param {() => void} align */
    constructor(align) {
      resized.push(align);
    }
    observe() {}
    disconnect() {}
  });
  // jsdom has no layout. Wrapped, the first line takes three rows of the six, the rest one each.
  window.Range.prototype.getBoundingClientRect = function () {
    const preceding = this.startContainer.textContent?.slice(0, this.startOffset).split('\n').length ?? 0;
    return new window.DOMRect(0, 20 * (preceding + 1), 0, 15);
  };
  t.after(() => {
    Reflect.set(globalThis, 'ResizeObserver', noResizes);
    Reflect.deleteProperty(window.Range.prototype, 'getBoundingClientRect');
  });
  const panel = await openedAt('D:/dev/x/terms.txt');
  const code = panel.querySelector('.fv-code code');
  const wrap = panel.querySelector('.panel-wrap');
  assert.ok(code instanceof window.HTMLElement && wrap instanceof window.HTMLButtonElement);
  code.style.lineHeight = '20px';
  Object.defineProperty(code, 'offsetHeight', { value: 120 });
  blameButton(panel).click();
  await settled();
  const heights = () => {
    for (const align of resized) align();
    return [...panel.querySelectorAll('.blame-run')].map((run) => run instanceof window.HTMLElement && run.style.height);
  };

  wrap.click();
  const wrapped = heights();
  wrap.click();

  assert.deepEqual({ wrapped, flat: heights() }, { wrapped: ['60px', '40px', '20px'], flat: ['', '', ''] });
});

// The column beside wrapped lines leaves them less room, and those above take more rows: the line read stays where it is
test('filePanel_Should_KeepLineReadInPlace_WhenBlameComesBesideWrappedLines', async (t) => {
  serveBlamed({ 'D:/dev/x/terms.txt': { content: 'A long first line\nSecond\nThird\nFourth', runs: [{ line: 1, count: 4, commit: adding.sha }] } });
  const panel = await openedAt('D:/dev/x/terms.txt');
  const body = panel.querySelector('.panel-body');
  const code = panel.querySelector('.fv-code code');
  const wrap = panel.querySelector('.panel-wrap');
  assert.ok(body && code instanceof window.HTMLElement && wrap instanceof window.HTMLButtonElement);
  // jsdom has no layout. Wrapped, the first line takes three rows, with the blame beside it five; the rest one each.
  Object.defineProperty(body, 'clientHeight', { value: 60 });
  code.style.lineHeight = '20px';
  window.Range.prototype.getBoundingClientRect = function () {
    const preceding = this.startContainer.textContent?.slice(0, this.startOffset).split('\n').length ?? 0;
    return new window.DOMRect(0, 20 * (preceding + (body.classList.contains('blamed') ? 3 : 1)), 0, 15);
  };
  t.after(() => void Reflect.deleteProperty(window.Range.prototype, 'getBoundingClientRect'));
  wrap.click();
  body.scrollTop = 80; // the third line at the top

  blameButton(panel).click();
  await settled();
  const beside = body.scrollTop;
  blameButton(panel).click();

  assert.deepEqual({ beside, without: body.scrollTop }, { beside: 120, without: 80 });
});

// A document's diagram fits the panel, drawn smaller when it is wider (style.css): a click shows it at its own size,
// scrolling sideways, and the next one fits it again
test('filePanel_Should_ShowDiagramAtItsOwnSizeOnClick_AndFitItAgainOnTheNext', async () => {
  Object.assign(globalThis, { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer, SVGSVGElement: window.SVGSVGElement, HTMLElement: window.HTMLElement, HTMLImageElement: window.HTMLImageElement, HTMLScriptElement: window.HTMLScriptElement });
  Reflect.set(window, 'mermaid', { initialize() {}, render: async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 400"><text>wide</text></svg>' }) });
  serveTexts({ 'D:/dev/x/flow.md': '# Flow\n\n```mermaid\nflowchart LR\n  A --> B\n```\n' });
  const { panel, open } = filePanel();
  open('D:/dev/x/flow.md');
  await settled();
  const diagram = panel.querySelector('.panel-body .fv-diagram');
  const ownSize = () => diagram?.classList.contains('natural-size');

  diagram?.querySelector('img')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const once = ownSize();
  diagram?.querySelector('img')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  Reflect.deleteProperty(window, 'mermaid');

  assert.deepEqual({ drawn: diagram !== null, once, twice: ownSize() }, { drawn: true, once: true, twice: false });
});

// A markdown document opens drawn as a document, its pictures from the viewer and its links to files opening in the
// panel — a link written as a link and a path in its text alike — a page on the web left to the browser
test('filePanel_Should_DrawMarkdownDocument_WithItsLinksToFilesOpeningInPanel', async () => {
  serveTexts({ 'D:/dev/x/docs/README.md': '# Guide\n\n![shot](img/shot.png)\n\nSee [the app](../src/App.cs#L12), D:/dev/x/notes.md:3 and [the site](https://example.com).\n' });
  const { panel, open } = filePanel();

  open('D:/dev/x/docs/README.md');
  await settled();

  const doc = panel.querySelector('.panel-body .fv-markdown');
  const image = doc?.querySelector('img');
  const links = [...(doc?.querySelectorAll('a') ?? [])].map((link) => ({ text: link.textContent, path: link.getAttribute('data-path'), line: link.getAttribute('data-line'), panel: link.classList.contains('file-link') }));
  assert.deepEqual(
    { picture: image instanceof window.HTMLImageElement ? new URL(image.src).searchParams.get('path') : undefined, links },
    {
      picture: 'D:/dev/x/docs/img/shot.png',
      links: [
        { text: 'the app', path: 'D:/dev/x/src/App.cs', line: '12', panel: true },
        { text: 'D:/dev/x/notes.md:3', path: 'D:/dev/x/notes.md', line: '3', panel: true },
        { text: 'the site', path: null, line: null, panel: false },
      ],
    },
  );
});

// A markdown file opens drawn as a document even from a link to a line of it — as the feed's links mostly are; the
// view's one button over the panel — named for the view it switches to — shows its text, the linked line marked, and
// pressed again the drawn document
test('filePanel_Should_OpenMarkdownLinkedAtLineAsDocument_And_ShowItsSourceAtThatLine', async () => {
  serveTexts({ 'D:/dev/x/notes.md': '# Notes\n\nfirst\n\nsecond\n' });
  const { panel, files } = filePanel();
  const shown = () => ({ source: panel.querySelector('.panel-body .fv-code') !== null, document: panel.querySelector('.panel-body .fv-markdown') !== null, mark: panel.querySelector('.panel-body .fv-line-mark') !== null, button: panel.querySelector('.panel-view-toggle')?.getAttribute('title') });
  const press = () => {
    const button = panel.querySelector('.panel-view-toggle');
    assert.ok(button instanceof window.HTMLButtonElement, 'no button for the view');
    button.click();
  };

  files.open({ path: 'D:/dev/x/notes.md', line: 5, endLine: undefined });
  await settled();
  const atLine = shown();
  press();
  await settled();
  const source = shown();
  press();
  await settled();

  assert.deepEqual({ atLine, source, back: shown() }, {
    atLine: { source: false, document: true, mark: false, button: 'Show the source' },
    source: { source: true, document: false, mark: true, button: 'Show as a document' },
    back: { source: false, document: true, mark: false, button: 'Show the source' },
  });
});

// A page opens drawn in a frame from its folder, in a sandbox that runs none of its scripts; the button over the
// panel runs them — in an origin of its own, out of reach of the viewer's page — and the source is a button away. The
// next page runs none again
test('filePanel_Should_DrawPageInSandboxedFrame_And_RunScriptsOnlyWhenAsked', async () => {
  serveTexts({ 'D:/dev/x/site/page.html': '<p>hi</p>\n', 'D:/dev/x/site/next.html': '<p>next</p>\n' });
  const { panel, open } = filePanel();
  const frame = () => {
    const found = panel.querySelector('.panel-body iframe');
    return found === null ? undefined : { sandbox: found.getAttribute('sandbox'), src: found.getAttribute('src') };
  };
  /** @param {string} selector */
  const press = (selector) => {
    const button = panel.querySelector(selector);
    assert.ok(button instanceof window.HTMLButtonElement, selector);
    button.click();
  };
  const folder = Buffer.from('D:/dev/x/site').toString('base64url');

  open('D:/dev/x/site/page.html');
  await settled();
  const quiet = frame();
  press('.panel-scripts');
  await settled();
  const running = frame();
  press('.panel-view-toggle');
  await settled();
  const source = panel.querySelector('.panel-body .fv-code code')?.textContent;
  open('D:/dev/x/site/next.html');
  await settled();

  assert.deepEqual(
    { quiet, running, source, next: frame() },
    {
      next: { sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox', src: `/api/folder/${folder}/next.html` },
      quiet: { sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox', src: `/api/folder/${folder}/page.html` },
      running: { sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox', src: `/api/folder/${folder}/page.html?scripts=1` },
      source: '<p>hi</p>',
    },
  );
});

/**
 * The page in the panel's frame, as a browser has loaded it: jsdom asks for no frame's address.
 * @param {HTMLElement} panel
 * @param {string} html
 * @param {Readonly<Record<string, unknown>>} [ofBrowser] - what its window has that jsdom's has not
 */
async function loadedPage(panel, html, ofBrowser = { ResizeObserver: noResizes }) {
  const frame = panel.querySelector('.panel-body iframe');
  assert.ok(frame instanceof window.HTMLIFrameElement && frame.contentDocument !== null, 'a page in the panel');
  Object.assign(frame.contentWindow ?? {}, ofBrowser);
  frame.contentDocument.write(html);
  frame.contentDocument.close();
  frame.dispatchEvent(new window.Event('load'));
  await settled();
  return frame.contentDocument;
}
/** Presses a link of the page's; whether the browser is left to go there. @param {Document} page @param {string} label */
async function pressLink(page, label) {
  const link = [...page.querySelectorAll('a')].find((one) => one.textContent === label);
  assert.ok(link !== undefined, `no link "${label}"`);
  const inside = [...link.querySelectorAll('*')].at(-1) ?? link;
  const left = inside.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await settled();
  return left;
}

// A browser opens no file:/// address from a page of the web, and says nothing of it: a report's links to the code it
// tells of were dead. The code opens as from any other document, with all the panel does with code, and Back leads to
// the page
test('A link to a file in a page opens the file in the panel, at its line, and Back leads to the page', async () => {
  serveTexts({ 'D:/dev/shop/src/limits.ts': 'export const rate = 10;\nexport const burst = 20;\n', 'D:/dev/shop/src/Мой файл.ts': 'export {};\n' });
  const { panel, open } = filePanel();
  const state = () => ({
    path: panel.querySelector('.panel-path')?.textContent,
    line: panel.querySelector('.panel-line')?.textContent,
    code: panel.querySelector('.panel-body .fv-code') !== null,
    back: panel.querySelector('.panel-back:not([hidden])')?.textContent,
  });
  const opens = async (/** @type {string} */ address) => {
    open('D:/dev/shop/docs/report.html');
    await settled();
    const page = await loadedPage(panel, `<a href="${address}"><code>limits</code></a>`);
    const left = await pressLink(page, 'limits');
    return { left, ...state() };
  };
  const limits = { left: false, path: 'D:/dev/shop/src/limits.ts', code: true, back: '← report.html' };

  assert.deepEqual(await opens('file:///D:/dev/shop/src/limits.ts#L2'), { ...limits, line: 'line 2' });
  assert.deepEqual(await opens('file:///D:/dev/shop/src/%D0%9C%D0%BE%D0%B9%20%D1%84%D0%B0%D0%B9%D0%BB.ts'), { ...limits, path: 'D:/dev/shop/src/Мой файл.ts', line: '' });
  assert.deepEqual(await opens('../src/limits.ts#L2'), { ...limits, line: 'line 2' });
  assert.deepEqual(await opens('D:\\dev\\shop\\src\\limits.ts'), { ...limits, line: '' });

  await press(panel, '.panel-back');
  assert.deepEqual([state().path, panel.querySelector('.panel-body iframe') !== null], ['D:/dev/shop/docs/report.html', true]);
});

// Safari calls nobody's listener in a page whose scripts are off, the viewer's own neither
test('A link to a file in a page opens the file where the browser calls no listener in the page', async () => {
  serveTexts({ 'D:/dev/shop/src/limits.ts': 'export const rate = 10;\nexport const burst = 20;\n' });
  const { panel, open } = filePanel();
  const opens = async (/** @type {string} */ label) => {
    open('D:/dev/shop/docs/report.html');
    await settled();
    const frame = panel.querySelector('.panel-body iframe');
    assert.ok(frame instanceof window.HTMLIFrameElement && frame.contentDocument !== null);
    Object.assign(frame.contentDocument, { addEventListener: () => undefined });
    const page = await loadedPage(panel, `<a href="../src/limits.ts#L2"><code>limits</code></a> <a href="file:///D:/dev/shop/src/limits.ts">plain</a>
      <a href="#end">end</a> <details><summary><a>more</a></summary></details>`);
    await pressLink(page, label);
    return [panel.querySelector('.panel-path')?.textContent, panel.querySelector('.panel-line')?.textContent, page.body.textContent?.replace(/\s+/g, ' ')];
  };
  const words = 'limits plain end more';

  assert.deepEqual(await opens('limits'), ['D:/dev/shop/src/limits.ts', 'line 2', words]);
  assert.deepEqual(await opens('plain'), ['D:/dev/shop/src/limits.ts', '', words]);
  assert.deepEqual(await opens('end'), ['D:/dev/shop/docs/report.html', '', words]);
  assert.deepEqual(await opens('more'), ['D:/dev/shop/docs/report.html', '', words]);
});

test('A link to a place in another page opens that page at the place', async () => {
  serveTexts({});
  const { panel, open } = filePanel();
  for (const address of ['prices/next.html#%D1%86%D0%B5%D0%BD%D1%8B', 'file:///D:/dev/shop/docs/prices/next.html#%D1%86%D0%B5%D0%BD%D1%8B']) {
    open('D:/dev/shop/docs/report.html');
    await settled();
    await pressLink(await loadedPage(panel, `<a href="${address}">prices</a>`), 'prices');

    const frame = panel.querySelector('.panel-body iframe')?.getAttribute('src');
    assert.equal(frame, `/api/folder/${Buffer.from('D:/dev/shop/docs/prices').toString('base64url')}/next.html#%D1%86%D0%B5%D0%BD%D1%8B`, address);
  }
});

/** A page with its scripts on tells of a link pressed in it. @param {HTMLElement} panel @param {string} address @param {MessageEventSource | null} [source] */
async function tellOfLink(panel, address, source = panel.querySelector('iframe')?.contentWindow ?? null) {
  window.dispatchEvent(new window.MessageEvent('message', { data: { agentLampboard: 'file-link', address }, source }));
  await settled();
}

// The browser lets nobody read a page with scripts: a script that the viewer adds to it tells of the press
test('A link to a file in a page with its scripts on opens the file, and Back leads to the page with them on', async () => {
  serveTexts({ 'D:/dev/shop/src/limits.ts': 'export const rate = 10;\nexport const burst = 20;\n' });
  const { panel, open } = filePanel();
  const shown = () => ({
    path: panel.querySelector('.panel-path')?.textContent,
    line: panel.querySelector('.panel-line')?.textContent,
    scripts: panel.querySelector('iframe')?.getAttribute('src')?.endsWith('?scripts=1'),
  });
  open('D:/dev/shop/docs/report.html');
  await settled();
  await press(panel, '.panel-scripts');

  await tellOfLink(panel, '../src/limits.ts#L2', window.document.body.appendChild(window.document.createElement('iframe')).contentWindow);
  const toldByAnother = shown();
  await tellOfLink(panel, '../src/limits.ts#L2');
  const { scripts: _, ...opened } = shown();
  await press(panel, '.panel-back');

  const page = { path: 'D:/dev/shop/docs/report.html', line: '', scripts: true };
  assert.deepEqual({ toldByAnother, opened, back: shown() }, {
    toldByAnother: page,
    opened: { path: 'D:/dev/shop/src/limits.ts', line: 'line 2' },
    back: page,
  });
});

// Safari tells of no scrolling in a page whose scripts are off, but does tell of its size: led back to where it was read as it
// was opened, the page would jump there
test('A page in which the browser calls no listener is scrolled nowhere as it is made narrower', async () => {
  serveTexts({});
  const scrolled = [];
  for (const isHeard of [true, false]) {
    const { panel, open } = filePanel();
    open('D:/dev/shop/docs/report.html');
    await settled();
    const [frame] = panel.querySelectorAll('iframe');
    const page = frame?.contentWindow;
    assert.ok(frame && page);
    if (!isHeard) Object.assign(page.document, { addEventListener: () => undefined });
    let observed = 0;
    await loadedPage(panel, '<p>The word is read</p>', { ResizeObserver: class { observe() { observed += 1; } disconnect() {} } });
    scrolled.push(observed);
  }

  assert.deepEqual(scrolled, [1, 0], 'what is laid out anew is watched where its reader can be followed alone');
});

// A page that runs its scripts could otherwise take its reader from file to file
test("A page's script leads to no file unless its reader has pressed something", async (t) => {
  serveTexts({});
  const { panel, open } = filePanel();
  Object.defineProperty(window.navigator, 'userActivation', { configurable: true, value: { isActive: false } });
  t.after(() => Reflect.deleteProperty(window.navigator, 'userActivation'));
  open('D:/dev/shop/docs/report.html');
  await settled();
  await press(panel, '.panel-scripts');

  await tellOfLink(panel, '../src/limits.ts');

  assert.equal(panel.querySelector('.panel-path')?.textContent, 'D:/dev/shop/docs/report.html');
});

/** The leaves of the panel: what each shows, the one on top first, and whether another lies over it. @param {HTMLElement} panel */
function leavesOf(panel) {
  if (panel.hidden) return [];
  const isPaired = panel.classList.contains('paired');
  return [...panel.querySelectorAll('.panel-main')].map((leaf) => {
    const name = leaf.querySelector('.panel-name')?.textContent;
    return leaf.classList.contains('under') && !isPaired ? `(${name})` : name;
  });
}
/** A button of the leaf that shows a file of this name. @param {HTMLElement} panel @param {string} name @param {string} selector */
async function pressOn(panel, name, selector) {
  const leaf = [...panel.querySelectorAll('.panel-main')].find((one) => one.querySelector('.panel-name')?.textContent === name);
  assert.ok(leaf instanceof window.HTMLElement, `no leaf shows ${name}`);
  await press(leaf, selector);
}
const review = {
  'D:/dev/shop/review.md': '# Review\n\n[limits](src/limits.ts#L2), [clock](src/clock.ts), [rules](rules.md)\n',
  'D:/dev/shop/rules.md': '# Rules\n\n[clock](src/clock.ts)\n',
  'D:/dev/shop/src/limits.ts': "import { now } from './clock';\nexport const rate = 10;\n",
  'D:/dev/shop/src/clock.ts': 'export const now = () => 0;\n',
};
/** A review open in the panel, and a press on a link in it. @param {Partial<PanelPage>} [page] */
async function reviewOpen(page) {
  serveTexts(review);
  const shown = filePanel(page);
  shown.open('D:/dev/shop/review.md');
  await settled();
  const { panel } = shown;
  /** @param {string} label @param {string} [of] - the name of the document it is in */
  const link = async (label, of = 'review.md') => {
    const leaf = [...panel.querySelectorAll('.panel-main')].find((one) => one.querySelector('.panel-name')?.textContent === of);
    const found = [...(leaf?.querySelectorAll('a.file-link') ?? [])].find((one) => one.textContent === label);
    assert.ok(found, `no link "${label}" in ${of}`);
    found.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settled();
  };
  return { ...shown, link };
}

// Its reader is in the midst of a review, some lines of it folded out, and looks at the code it tells of
test('Code opened from a document lies over it, and × closes the code alone: the document is there as it was left', async () => {
  const { panel, files, link } = await reviewOpen();
  const document = panel.querySelector('.fv-markdown');
  bodyOf(panel).scrollTop = 310;

  await link('limits');
  const opened = leavesOf(panel);
  await press(panel, '.panel-close');
  const closed = { leaves: leavesOf(panel), isTheSame: panel.querySelector('.fv-markdown') === document, readTo: bodyOf(panel).scrollTop, kept: files.docs().map((doc) => doc.name) };
  await press(panel, '.panel-close');

  assert.deepEqual(opened, ['limits.ts', '(review.md)']);
  assert.deepEqual(closed, { leaves: ['review.md'], isTheSame: true, readTo: 310, kept: ['review.md'] });
  assert.deepEqual([leavesOf(panel), files.docs()], [[], []]);
});

// Loaded anew it would come with its theme, its filters, all that its reader pressed in it, as at first
test('A page stays loaded under the code opened from it, its scripts running', async () => {
  serveTexts({ 'D:/dev/shop/src/limits.ts': 'export const rate = 10;\n' });
  const { panel, open } = filePanel();
  open('D:/dev/shop/docs/report.html');
  await settled();
  await press(panel, '.panel-scripts');
  const frame = panel.querySelector('iframe');

  await tellOfLink(panel, '../src/limits.ts');
  const under = panel.querySelector('iframe');
  await press(panel, '.panel-close');
  const shown = panel.querySelector('iframe');
  await press(panel, '.panel-close');

  assert.deepEqual([frame !== null, under === frame, shown === frame], [true, true, true]);
  assert.equal(panel.querySelector('iframe'), null, 'a page closed runs on out of sight');
});

test('What the code led to, by a name in it and by its links, lies over the document as well, and goes with one ×', async (t) => {
  t.after(() => void (languageServer.says = { ok: false, error: 'no-server' }));
  const { panel, link } = await reviewOpen();
  await link('limits');

  await press(panel, '.panel-links');
  const links = leavesOf(panel);
  await press(panel, '.links-row');
  const imported = leavesOf(panel);
  await press(panel, '.panel-close');

  assert.deepEqual([links, imported, leavesOf(panel)], [['Links', '(review.md)'], ['clock.ts', '(review.md)'], ['review.md']]);
});

test('Put away, the code goes under the feed and the document shows; the next time the document goes, too', async () => {
  const { panel, files, link } = await reviewOpen();
  await link('limits');
  const cards = () => files.docs().map((doc) => doc.name).filter((name) => !leavesOf(panel).includes(name));

  await press(panel, '.panel-put-away');
  const once = [leavesOf(panel), cards()];
  files.putAway();
  const twice = [leavesOf(panel), cards()];
  files.showDoc('file:D:/dev/shop/review.md');
  await settled();
  await link('limits');
  files.close();

  assert.deepEqual([once, twice, leavesOf(panel)], [[['review.md'], ['limits.ts']], [[], ['review.md', 'limits.ts']], []]);
});

test('A document and the code opened from it stand side by side once their reader wants so, and for the next one too', async () => {
  const { panel, files, link } = await reviewOpen();
  const document = panel.querySelector('.fv-markdown');
  await link('limits');

  await press(panel, '.panel-pair');
  const paired = [leavesOf(panel), files.shownDocs()];
  await link('clock');
  const next = leavesOf(panel);
  await press(panel, '.panel-close');
  const closed = leavesOf(panel);
  await link('limits');
  const again = leavesOf(panel);
  await press(panel, '.panel-pair');

  const [reviewKey, limitsKey] = ['file:D:/dev/shop/review.md', 'file:D:/dev/shop/src/limits.ts'];
  assert.deepEqual([paired, next, closed, again, leavesOf(panel)], [[['limits.ts', 'review.md'], [limitsKey, reviewKey]], ['clock.ts', 'review.md'], ['review.md'], ['limits.ts', 'review.md'], ['limits.ts', '(review.md)']]);
  assert.equal(panel.querySelector('.fv-markdown'), document, 'the document was drawn anew');
});

test('A document opened from a document stands beside it, and beside what it opens itself in its turn', async () => {
  const { panel, link } = await reviewOpen();
  await link('rules');
  await press(panel, '.panel-pair');
  const rules = leavesOf(panel);

  await link('clock', 'rules.md');
  const code = leavesOf(panel);
  await press(panel, '.panel-close');
  const back = leavesOf(panel);
  await press(panel, '.panel-close');

  assert.deepEqual([rules, code, back, leavesOf(panel)], [['rules.md', 'review.md'], ['clock.ts', 'rules.md'], ['rules.md', 'review.md'], ['review.md']]);
});

test('The document closed beside the code leaves the code alone; put away, it is kept', async () => {
  const kept = [];
  for (const button of ['.panel-close', '.panel-put-away']) {
    window.localStorage.clear();
    const { panel, files, link } = await reviewOpen();
    await link('limits');
    await press(panel, '.panel-pair');

    await pressOn(panel, 'review.md', button);

    assert.deepEqual([leavesOf(panel), panel.querySelector('.panel-back')?.hasAttribute('hidden')], [['limits.ts'], true]);
    kept.push(files.docs().map((doc) => doc.name));
  }
  assert.deepEqual(kept, [['limits.ts'], ['limits.ts', 'review.md']]);
});

test('The way to stand side by side is offered over what lies over something alone', async () => {
  const { panel, open, link } = await reviewOpen();
  const offered = () => panel.querySelector('.panel-pair')?.hasAttribute('hidden') === false;
  const overNothing = offered();
  await link('limits');
  const overDocument = offered();
  open('D:/dev/shop/src/clock.ts');
  await settled();

  assert.deepEqual([overNothing, overDocument, offered()], [false, true, false]);
});

// Typed in a document, words not saved yet are nowhere but in its editor
test('A document left in its editor by a link stays in it under what the link opened, its words not saved yet', async () => {
  let made = 0;
  const editor = editorAt('Review');
  const { panel, files } = await reviewOpen({ markdownEditor: async (host, options) => ((made += 1), { ...(await editor.make(host, options)), text: () => '# Review, half written' }) });
  await press(panel, '.panel-edit');

  files.follow(at('D:/dev/shop/src/limits.ts'));
  await settled();
  const over = leavesOf(panel);
  await press(panel, '.panel-close');

  assert.deepEqual([over, leavesOf(panel), made, panel.querySelector('.code-edit-status')?.textContent], [['limits.ts', '(review.md)'], ['review.md'], 1, 'Unsaved changes']);
});

// Edited over a document it was on the one leaf, opened by itself it is on the other
test('A file left with words not saved has them wherever on the panel it is edited again', async () => {
  /** @type {string[]} */
  const texts = [];
  /** @type {import('../public/view/file-editor.js').MakeEditor} */
  const markdownEditor = async (host, options) => {
    texts.push(options.text);
    return { ...(await editorAt('Rules').make(host, options)), text: () => `${options.text}more` };
  };
  const { panel, open, link } = await reviewOpen({ markdownEditor });
  await link('rules');
  await press(panel, '.panel-edit');
  await press(panel, '.panel-put-away');
  await press(panel, '.panel-close');

  open('D:/dev/shop/rules.md');
  await settled();
  await press(panel, '.panel-edit');

  const text = review['D:/dev/shop/rules.md'];
  assert.deepEqual(texts, [text, `${text}more`]);
});

// Esc and the keys that scroll go where the cursor is, and a page in a frame would keep them
test('The cursor goes from a document to what a link in it opened, and is left where it is as anything else opens', async () => {
  const { panel, open, link } = await reviewOpen();
  const box = window.document.body.appendChild(window.document.createElement('textarea'));
  box.focus();
  await link('limits');
  const typing = window.document.activeElement === box;
  await press(panel, '.panel-close');

  const inDocument = panel.querySelector('.panel-body a.file-link');
  assert.ok(inDocument instanceof window.HTMLElement);
  inDocument.focus();
  await link('limits');
  const followed = window.document.activeElement === bodyOf(panel);
  box.focus();
  open('D:/dev/shop/src/clock.ts');
  await settled();

  assert.deepEqual([typing, followed, window.document.activeElement === box], [true, true, true]);
});

// Taken for a file, an address of a site that the page was saved from would open as one that is not there
test('What a page links on the web, or within itself, is left to the browser', async () => {
  serveTexts({});
  const { panel, open } = filePanel();
  const opened = async (/** @type {string} */ html) => {
    open('D:/dev/shop/docs/report.html');
    await settled();
    const left = await pressLink(await loadedPage(panel, html), 'there');
    return left && panel.querySelector('.panel-path')?.textContent === 'D:/dev/shop/docs/report.html';
  };

  for (const address of ['#method', '', '?tab=2', 'https://example.com/limits.ts', '//example.com/limits.ts', 'http://localhost/guide', 'mailto:ann@example.com']) {
    assert.equal(await opened(`<a href="${address}">there</a>`), true, address);
  }
  assert.equal(await opened('<base href="https://example.com/docs/"><a href="limits.ts">there</a>'), true, 'a page whose addresses start from a site');
});

// Windows signs in to whatever computer such a path names, with the user's name and the hash of their password: a page
// from anywhere is not to have it done
test("A page's link to another computer's share opens nothing", async () => {
  serveTexts({});
  const { panel, open } = filePanel();
  for (const address of ['file:////evil.example/share/a.txt', 'file:///%5C%5Cevil.example/share/a.txt', '%5C%5Cevil.example%5Cshare%5Ca.txt']) {
    open('/shop/docs/report.html');
    await settled();
    await pressLink(await loadedPage(panel, `<a href="${address}">there</a>`), 'there');
    assert.equal(panel.querySelector('.panel-path')?.textContent, '/shop/docs/report.html', address);
  }
});

test('A page linked at a line of it opens as its source, there', async () => {
  serveTexts({ 'D:/dev/x/site/page.html': '<p>\nhi\n</p>\n' });
  const { panel, files } = filePanel();

  files.open(at('D:/dev/x/site/page.html', 2));
  await settled();

  assert.deepEqual([panel.querySelector('.panel-body iframe'), panel.querySelector('.panel-body .fv-line-mark') !== null], [null, true]);
});

// On a touch screen a page's frame grows as tall as the page and the panel scrolls it, as it scrolls a markdown
// document: an iPhone scrolls no frame in the sheet, the swipe going to the session behind it. With a mouse the frame
// scrolls the page itself
test('filePanel_Should_LetPagesFrameGrow_OnTouchScreen_PanelScrollingIt', async (t) => {
  serveTexts({ 'D:/dev/x/site/page.html': '<p>hi</p>\n' });
  const grows = async (/** @type {boolean} */ touch) => {
    setScreen((query) => touch && query === '(pointer: coarse)');
    t.after(usualScreen);
    const { panel, open } = filePanel();
    open('D:/dev/x/site/page.html');
    await settled();
    return panel.querySelector('.panel-body > .fv-document')?.classList.contains('fv-grows');
  };

  assert.deepEqual({ mouse: await grows(false), touch: await grows(true) }, { mouse: false, touch: true });
});

/** What the panel shows of a branch's changes: the title, what it is of, the list beside it, what Back leads to. @param {HTMLElement} panel */
const reviewed = (panel) => ({
  title: [panel.querySelector('.panel-name')?.textContent, panel.querySelector('.panel-path-text')?.textContent],
  beside: panel.querySelector('.panel-side:not([hidden]) .changes') !== null,
  marked: panel.querySelector('.change-row.selected .change-name')?.textContent,
  back: panel.querySelector('.panel-back:not([hidden])')?.textContent,
});

test("The branch's changes are a list in the panel; a file pressed there shows what was changed in it, the list beside it; and the file itself opens from there", async () => {
  serveTexts({ 'D:/dev/shop/src/limits.ts': 'one\ntwo\nthe end of src/limits.ts\n' });
  const { panel, files } = filePanel();
  files.showChanges(changesIn(['src/limits.ts', 'src/rate.ts']));
  await settled();
  const list = reviewed(panel);
  await press(panel, '.change[data-file="src/limits.ts"]');
  const change = { ...reviewed(panel), compared: [...panel.querySelectorAll('.change-host .cm-after .cm-changedLine')].map((line) => line.textContent) };
  await press(panel, '.change-next');
  const next = reviewed(panel);
  await press(panel, '.change-previous');
  await press(panel, '.change-open-file');
  const file = reviewed(panel);
  await press(panel, '.panel-back');

  const limits = { title: ['limits.ts', 'src/limits.ts'], beside: true, marked: 'limits.ts', back: '← Changes' };
  assert.deepEqual(
    { list, change, next, file, back: reviewed(panel) },
    {
      list: { title: ['Branch changes', 'feat since main'], beside: false, marked: undefined, back: undefined },
      change: { ...limits, compared: ['one', 'two'] },
      next: { title: ['rate.ts', 'src/rate.ts'], beside: true, marked: 'rate.ts', back: '← Changes' },
      file: { title: ['limits.ts', 'D:/dev/shop/src/limits.ts'], beside: true, marked: 'limits.ts', back: '← ± limits.ts' },
      back: limits,
    },
  );
});

test('Another work tree of the session, chosen over the files or beside the session, has what its branch changed shown, a file of it to begin with', async (t) => {
  const { panel, files } = filePanel();
  t.mock.method(panel, 'getBoundingClientRect', () => new window.DOMRect(0, 0, 1400, 900));
  const source = changesIn(['src/limits.ts'], { fix: ['src/clock.ts', 'src/rate.ts'], old: ['src/old.ts'] });
  files.showChanges(source);
  await settled();
  const field = panel.querySelector('select[aria-label="Work tree"]');
  assert.ok(field instanceof window.HTMLSelectElement);
  const seen = [[reviewed(panel).title[0], field.value]];
  field.value = 'D:/dev/old';
  field.dispatchEvent(new window.Event('change', { bubbles: true }));
  await settled();
  seen.push([reviewed(panel).title[0], field.value]);
  files.showChanges(source, { ...treeOf('feat'), isOwn: true });
  await settled();
  seen.push([reviewed(panel).title[0], field.value]);
  window.localStorage.clear();

  assert.deepEqual(seen, [['clock.ts', 'D:/dev/fix'], ['old.ts', 'D:/dev/old'], ['limits.ts', 'D:/dev/feat']]);
});

test("Over a folder's files a button leads to what the branch checked out there changed, and Back to them; with no branch there is none", async () => {
  const { panel, files } = filePanel();
  files.showProject({ ...shop, ofBranch: { name: async () => 'feat', changes: changesIn(['src/limits.ts']) } });
  await settled();
  await press(panel, '.project-changes');
  const changes = reviewed(panel);
  await press(panel, '.panel-back');
  const back = panel.querySelector('.project-tree') !== null;
  files.showProject({ ...shop, root: 'D:/plain', ofBranch: { name: async () => undefined, changes: changesIn([]) } });
  await settled();
  const button = panel.querySelector('.project-changes');

  assert.deepEqual({ changes: [changes.title[0], changes.back], back, plain: button instanceof window.HTMLElement && button.hidden }, { changes: ['Branch changes', '← Files'], back: true, plain: true });
});

test('A name in a change leads to the change of the file it is defined in, or to the file itself if the branch did not change that', async () => {
  serveTexts({ 'D:/dev/shop/src/clock.ts': 'export function clock() {}\n' });
  const { panel, files } = filePanel({
    lines: [
      { path: 'D:/dev/shop/src/rate.ts', line: 2, column: 17, text: 'export function two() {}' },
      { path: 'D:/dev/shop/src/clock.ts', line: 1, column: 17, text: 'export function one() {}' },
    ],
  });
  files.showChanges(changesIn(['src/limits.ts', 'src/rate.ts']));
  await settled();
  /** Goes from the name on this line of the change shown. @param {string} name */
  const goFrom = async (name) => {
    const line = [...panel.querySelectorAll('.change-host .cm-after .cm-line')].find((one) => one.textContent === name);
    const editor = line?.closest('.cm-content');
    assert.ok(line && editor, `no line “${name}”`);
    const { EditorView } = await import('@codemirror/view');
    const view = EditorView.findFromDOM(/** @type {HTMLElement} */ (editor));
    view?.dispatch({ selection: { anchor: view.posAtDOM(line) } });
    editor.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'F12', code: 'F12', keyCode: 123, bubbles: true, cancelable: true }));
    await settled();
  };
  await press(panel, '.change[data-file="src/limits.ts"]');
  await goFrom('two');
  const changed = reviewed(panel);
  const come = panel.querySelector('.change-host .cm-after .cm-lineComeTo')?.textContent;
  await press(panel, '.panel-back');
  await goFrom('one');

  assert.deepEqual(
    { changed: [changed.title, changed.marked, changed.back, come], file: [reviewed(panel).title, reviewed(panel).back] },
    { changed: [['rate.ts', 'src/rate.ts'], 'rate.ts', '← ± limits.ts', 'two'], file: [['clock.ts', 'D:/dev/shop/src/clock.ts'], '← ± limits.ts'] },
  );
});

test('The changes come back as they were left; and where there is room for both, with a file to begin with: the one left to view, or the one shown last', async (t) => {
  const { panel, files } = filePanel();
  const source = changesIn(['src/limits.ts', 'src/rate.ts']);
  files.showChanges(source);
  await settled();
  const narrow = reviewed(panel).title[0];
  await press(panel, '.change-folder');
  files.close();
  t.mock.method(panel, 'getBoundingClientRect', () => new window.DOMRect(0, 0, 1400, 900));
  files.showChanges(source);
  await settled();
  const wide = [reviewed(panel).title[0], panel.querySelectorAll('.change-row').length];
  await press(panel, '.change-next');
  files.close();
  files.showChanges(source);
  await settled();

  assert.deepEqual({ narrow, wide, again: reviewed(panel).title[0] }, { narrow: 'Branch changes', wide: ['limits.ts', 3], again: 'rate.ts' });
});

test('The changes take the whole window when asked, as long as they are gone through; Esc gives it back before it closes them', async () => {
  const { panel, files } = filePanel();
  files.showChanges(shopChanges);
  await settled();
  const isWhole = () => panel.classList.contains('whole');
  const before = isWhole();
  await press(panel, '.panel-whole');
  await press(panel, '.change[data-file="README.md"]');
  const asked = isWhole();
  files.showNote(noteShown('n1'));
  await settled();
  const note = [isWhole(), panel.querySelector('.panel-whole')?.hasAttribute('hidden')];
  files.showChanges(shopChanges);
  await settled();
  const again = isWhole();
  files.putAway();
  const given = [isWhole(), files.isOpen()];
  files.putAway();

  assert.deepEqual({ before, asked, note, again, given, closed: files.isOpen() }, { before: false, asked: true, note: [false, true], again: true, given: [false, true], closed: false });
});

test('The changes have the buttons of a window: to put it away, to have it whole or back, to close it; and Esc is told over the one that it stands for', async () => {
  const { panel, files } = filePanel();
  files.showChanges(shopChanges);
  await settled();
  const buttons = () => [...panel.querySelectorAll('.panel-head > button:not([hidden])')].map((one) => `${one.classList[1]}${one.getAttribute('title')?.includes('(Esc)') === true ? ' (Esc)' : ''}`);
  const inPanel = buttons();
  await press(panel, '.panel-whole');

  assert.deepEqual({ inPanel, whole: buttons() }, { inPanel: ['panel-put-away (Esc)', 'panel-whole', 'panel-close'], whole: ['panel-put-away', 'panel-whole (Esc)', 'panel-close'] });
});

test('The changes are put away by a button beside ×, and are shown again at once as they were left, in the whole window too; × closes them for good', async () => {
  const { panel, files } = filePanel();
  files.showChanges(changesIn(['src/limits.ts', 'src/rate.ts']));
  await settled();
  await press(panel, '.panel-whole');
  await press(panel, '.change[data-file="src/rate.ts"]');
  const seen = () => ({ title: reviewed(panel).title[0], beside: reviewed(panel).beside, isWhole: panel.classList.contains('whole'), kept: files.docs().map(({ kind, name }) => [kind, name]) });
  const left = seen();
  await press(panel, '.panel-put-away');
  const away = [files.isOpen(), files.docs().map(({ kind, name }) => [kind, name]), files.shownDocs()];
  files.showDoc(files.docs()[0]?.key ?? '');
  const again = seen();
  await settled();
  await press(panel, '.panel-close');

  const shown = { title: 'rate.ts', beside: true, isWhole: true, kept: [['changes', 'feat']] };
  assert.deepEqual({ left, away, again, closed: [files.isOpen(), files.docs()] }, { left: shown, away: [false, [['changes', 'feat']], []], again: shown, closed: [false, []] });
});

test("The changes put away come back as they were left by the button they are opened by, too, though those of another session were shown since; a work tree pressed has its own shown", async () => {
  const { panel, files } = filePanel();
  const source = changesIn(['src/limits.ts', 'src/rate.ts'], { fix: ['src/clock.ts'] });
  files.showChanges(source, { ...treeOf('feat'), isOwn: true });
  await settled();
  await press(panel, '.change[data-file="src/rate.ts"]');
  await press(panel, '.panel-put-away');
  files.showChanges(shopChanges);
  await settled();
  files.showChanges(source);
  const back = reviewed(panel).title[0];
  await press(panel, '.panel-put-away');
  files.showChanges(source, treeOf('fix'));
  await settled();
  window.localStorage.clear();

  assert.deepEqual({ back, tree: reviewed(panel).title, cards: files.docs().map(({ name }) => name) }, { back: 'rate.ts', tree: ['Branch changes', 'fix since main'], cards: ['fix', 'feat'] });
});

test('Put away as the branch is being read, the changes are read on: come back to meanwhile they are waited for, and after that they are there at once, with a file to begin with', async (t) => {
  const { panel, files } = filePanel();
  t.mock.method(panel, 'getBoundingClientRect', () => new window.DOMRect(0, 0, 1400, 900));
  const { source, answers } = slowChangesIn(['src/limits.ts', 'src/rate.ts']);
  const comeBack = () => files.showDoc(files.docs()[0]?.key ?? '');
  files.showChanges(source);
  await settled();
  await press(panel, '.panel-put-away');
  comeBack();
  await settled();
  const meanwhile = [answers.length, panel.querySelector('.changes-none')?.textContent];
  await press(panel, '.panel-put-away');
  answers[0]?.();
  await settled();
  comeBack();

  assert.deepEqual({ meanwhile, after: reviewed(panel).title[0] }, { meanwhile: [1, 'Reading the branch…'], after: 'limits.ts' });
});

test('The card of changes put away as they are being read tells that they are, and has the name of the branch as soon as they are read', async () => {
  /** What the dock was told of the cards, the latest last. @type {unknown[]} */
  const told = [];
  const { panel, files } = filePanel({ onDocs: () => void told.push(files.docs().map(({ name, isReading }) => [name, isReading])) });
  const { source, answers } = slowChangesIn(['src/limits.ts']);
  files.showChanges(source);
  await settled();
  await press(panel, '.panel-put-away');
  const meanwhile = told.at(-1);
  answers[0]?.();
  await settled();

  assert.deepEqual({ meanwhile, read: told.at(-1) }, { meanwhile: [['Branch changes', true]], read: [['feat', false]] });
});

test('The list of the changes, put away before a file was picked in it, comes back at the place it was gone through to', async () => {
  const { panel, files } = filePanel();
  files.showChanges(changesIn(['src/limits.ts', 'src/rate.ts']));
  await settled();
  bodyOf(panel).scrollTop = 300;
  await press(panel, '.panel-put-away');
  files.showDoc(files.docs()[0]?.key ?? '');
  await settled();

  assert.deepEqual([reviewed(panel).title[0], bodyOf(panel).scrollTop], ['Branch changes', 300]);
});

test('The changes put away are there on a page opened anew, and open at the file they were left at, or in their list if the branch does not change it any more', async () => {
  const source = changesIn(['src/limits.ts', 'src/rate.ts']);
  const before = filePanel();
  before.files.showChanges(source);
  await settled();
  await press(before.panel, '.change[data-file="src/rate.ts"]');
  await press(before.panel, '.panel-put-away');
  /** Opened by their card on a page anew, the branch having changed these files by then. @param {readonly string[]} paths */
  const anew = async (paths) => {
    const { panel, files } = filePanel({ changes: (of) => (of === source.key ? { ...changesIn(paths), key: of } : undefined) });
    const cards = files.docs().map(({ kind, name }) => [kind, name]);
    files.showDoc(files.docs()[0]?.key ?? '');
    await settled();
    return { cards, title: reviewed(panel).title[0], beside: reviewed(panel).beside };
  };

  const cards = [['changes', 'feat']];
  assert.deepEqual([await anew(['src/limits.ts', 'src/rate.ts']), await anew(['src/limits.ts'])], [{ cards, title: 'rate.ts', beside: true }, { cards, title: 'Branch changes', beside: false }]);
});

test('In the whole window the files stand beside the change, and are hidden there apart from how they stand in the panel: each as the reader left it, the next time too', async () => {
  const opened = async () => {
    const { panel, files } = filePanel();
    files.showChanges(changesIn(['src/limits.ts', 'src/rate.ts']));
    await settled();
    await press(panel, '.change[data-file="src/limits.ts"]');
    const state = () => `${panel.classList.contains('whole') ? 'window' : 'panel'}, ${panel.classList.contains('tree-hidden') ? 'alone' : 'with the files'}`;
    return { panel, files, state };
  };
  const { panel, files, state } = await opened();
  const seen = [state()];
  for (const button of ['.panel-whole', '.panel-tree', '.change-next']) {
    await press(panel, button);
    seen.push(state());
  }
  files.putAway();
  seen.push(state());
  await press(panel, '.panel-whole');
  const later = await opened();
  const left = later.state();
  await press(later.panel, '.panel-tree');

  assert.deepEqual({ seen, left, shown: later.state() }, { seen: ['panel, with the files', 'window, with the files', 'window, alone', 'window, alone', 'panel, with the files'], left: 'window, alone', shown: 'window, with the files' });
});

test('The files are as wide in the whole window as they were made there, and in the panel as they were made in it, the next time too', (t) => {
  const made = () => {
    const { panel } = filePanel();
    const side = panel.querySelector('.panel-side');
    assert.ok(side);
    t.mock.method(panel, 'getBoundingClientRect', () => new window.DOMRect(0, 0, 1600, 900));
    t.mock.method(side, 'getBoundingClientRect', () => new window.DOMRect(0, 0, 300, 900));
    /** The edge between the files and the one shown, moved by a key. @param {string} edge @param {string} key */
    const move = (edge, key) => panel.querySelector(`.side-resizer${edge}`)?.dispatchEvent(new window.KeyboardEvent('keydown', { key }));
    const widths = () => ['--side-width', '--window-side-width'].map((width) => panel.style.getPropertyValue(width));
    return { move, widths };
  };
  const { move, widths } = made();
  move('.of-window', 'ArrowRight');
  const inWindow = widths();
  move('.of-panel', 'ArrowLeft');

  assert.deepEqual({ inWindow, inBoth: widths(), later: made().widths() }, { inWindow: ['', '316px'], inBoth: ['284px', '316px'], later: ['284px', '316px'] });
});

// A long path scrolled sideways — the mouse selecting it past its end — keeps its place while its file is shown again at
// another line; another file's path starts at its beginning
test('filePanel_Should_ShowAnotherFilesPath_FromItsBeginning', () => {
  const { panel, files } = filePanel();
  files.open({ path: 'D:/dev/shop/src/checkout/limits/rules.ts', line: 3, endLine: undefined });
  const path = panel.querySelector('.panel-path-text');
  assert.ok(path instanceof window.HTMLElement);
  path.scrollLeft = 120;

  files.open({ path: 'D:/dev/shop/src/checkout/limits/rules.ts', line: 9, endLine: undefined });
  const sameFile = path.scrollLeft;
  files.open({ path: 'D:/dev/shop/src/checkout/limits/prices.ts', line: undefined, endLine: undefined });

  assert.deepEqual({ sameFile, another: path.scrollLeft }, { sameFile: 120, another: 0 });
});

// A note opened from its name among the notes shows in the panel in place of a file, marked as a note, under its name,
// when it was written under that; the note changed — renamed here or on another device — its title shows the name it
// has now; ↻ reads the note again, not a file
test('filePanel_Should_ShowNoteOpenedFromItsName_UnderItsNameAsItIsNow', async () => {
  const { panel, files } = filePanel();
  const shown = window.document.createElement('div');
  shown.className = 'note-panel';
  const named = { now: 'Plan for the week' };
  const note = { ...noteShown('n2'), element: shown, name: () => named.now, summary: () => 'Written 27 Oct 2026, 09:05' };
  const title = () => [panel.querySelector('.panel-name')?.textContent, panel.querySelector('.panel-path')?.textContent];

  files.showNote(note);
  await new Promise((done) => setTimeout(done, 0));
  const first = title();
  named.now = 'Week plan';
  await files.listChanged(note);

  assert.deepEqual(
    {
      first,
      renamed: title(),
      marked: panel.querySelector('.panel-icon')?.innerHTML === icon('note').outerHTML,
      reload: panel.querySelector('.panel-reload')?.getAttribute('title'),
      shown: panel.querySelector('.panel-body > .note-panel') === shown,
      open: !panel.hidden,
    },
    { first: ['Plan for the week', 'Written 27 Oct 2026, 09:05'], renamed: ['Week plan', 'Written 27 Oct 2026, 09:05'], marked: true, reload: 'Reload', shown: true, open: true },
  );
});

// A note's own buttons show in the panel's head, in one row with its own, before ↻; a file opened in its place shows
// none of them
test('filePanel_Should_ShowNotesButtonsInItsHeadBeforeReload_AndNoneForAFile', async () => {
  const { panel, files } = filePanel();
  const actions = window.document.createElement('span');
  actions.append(Object.assign(window.document.createElement('button'), { className: 'note-panel-edit' }));
  const head = panel.querySelector('.panel-head');
  /** The head's buttons shown, of the note's ✎ and ↻, in their order. */
  const shown = () => [...(head?.querySelectorAll('.note-panel-edit, .panel-reload') ?? [])].filter((one) => one.closest('[hidden]') === null).map((one) => (one.classList.contains('panel-reload') ? '↻' : '✎'));

  files.showNote({ ...noteShown('n1'), actions });
  await new Promise((done) => setTimeout(done, 0));
  const note = shown();
  files.open({ path: 'D:/dev/shop/src/limits.ts', line: undefined, endLine: undefined });

  assert.deepEqual({ note, file: shown() }, { note: ['✎', '↻'], file: ['↻'] });
});

// A text file — code, a document's source, a table — is edited in the panel; a picture, a PDF, a Word document is not
test('filePanel_Should_OfferEditingOfTextFilesOnly', async () => {
  const offered = await Promise.all(
    ['D:/dev/x/src/limits.ts', 'D:/dev/x/README.md', 'D:/dev/x/orders.csv', 'D:/dev/x/docs/mobile.png', 'D:/dev/x/docs/spec.pdf', 'D:/dev/x/docs/spec.docx'].map(async (path) => {
      const button = (await openedAt(path)).querySelector('.panel-edit');
      return button instanceof window.HTMLButtonElement && !button.hidden;
    }),
  );

  assert.deepEqual(offered, [true, true, true, false, false, false]);
});

// The project's files in place of a file: its folder's tree, a file opened from it in the panel, and the way back to
// the tree as it was left — named for what it leads back to
test('filePanel_Should_ShowProjectFiles_And_GoBackToThemFromFileOpenedThere', async () => {
  const { panel, files } = filePanel();
  const title = () => [panel.querySelector('.panel-name')?.textContent, panel.querySelector('.panel-path')?.textContent];
  files.showProject(shop);
  await new Promise((done) => setTimeout(done, 0));
  const shownFiles = title();
  const listed = panel.querySelector('.panel-body .project');

  panel.querySelector('.project-entry')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const shownFile = title();
  const back = panel.querySelector('.panel-back');
  const backSays = back?.textContent;
  back?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { shownFiles, shownFile, backSays, back: title(), sameList: panel.querySelector('.panel-body .project') === listed },
    { shownFiles: ['Files', 'D:/dev/shop'], shownFile: ['README.md', 'D:/dev/shop/README.md'], backSays: '← Files', back: ['Files', 'D:/dev/shop'], sameList: true },
  );
});

// A folder opened by its path is listed without what leads out of the folders given to browse; the project of a session in
// the same folder, with it
test('A folder opened by its path does not take the place of the same folder as a project, nor the project its place', async () => {
  const { panel, files } = filePanel();
  /** @param {readonly string[]} names @returns {(path: string) => Promise<import('../public/model/project.js').FolderListing>} */
  const listing = (names) => async (path) => ({ ok: true, path, entries: path === 'D:/dev' ? names.map((name) => ({ name, kind: 'folder' })) : [], more: false });
  const parts = { root: 'D:/dev', search: async () => undefined, lookUp: async () => undefined, transfer: noTransfer };
  const project = { ...parts, listFolder: listing(['archive', 'shop']) };
  const browsed = { ...parts, listFolder: listing(['shop']), key: 'browse' };
  /** @param {import('../public/view/file-panel.js').ProjectSource} source */
  const shown = async (source) => {
    files.showProject(source);
    await new Promise((done) => setTimeout(done, 0));
    return { tree: panel.querySelector('.panel-body .project'), names: [...panel.querySelectorAll('.project-entry')].map((row) => row.textContent) };
  };

  const looks = [await shown(project), await shown(browsed), await shown({ ...browsed }), await shown(project)];

  assert.deepEqual({ names: looks.map((look) => look.names), asLeft: looks[1]?.tree === looks[2]?.tree }, { names: [['archive', 'shop'], ['shop'], ['shop'], ['archive', 'shop']], asLeft: true });
});

/** The files of a project with a name to go from: a function of limits.ts used in app.ts, twice. */
const shopFiles = {
  'D:/dev/shop/src/app.ts': "import { allow } from './limits';\n\nexport function start(count) {\n  if (allow(count)) run();\n  return allow(1);\n}\n",
  'D:/dev/shop/src/limits.ts': '// Limits\n\nexport function allow(count: number): boolean {\n  return count < 10;\n}\n',
};
/** Their lines, as a search gives them. */
const shopLines = Object.entries(shopFiles).flatMap(([path, text]) => text.split('\n').map((line, index) => ({ path, line: index + 1, column: 1, text: line })));

/**
 * A panel showing a file of the shop, the mouse over a name in its code — jsdom, with no layout, told where that is.
 * @param {import('node:test').TestContext} t
 * @param {{ path?: string, lines?: readonly Match[] }} [how]
 */
async function codeShown(t, { path = 'D:/dev/shop/src/app.ts', lines = shopLines } = {}) {
  serveTexts(shopFiles);
  const { panel, files, open } = filePanel({ lines });
  open(path);
  await settled();
  t.after(() => {
    Reflect.deleteProperty(window.document, 'caretPositionFromPoint');
    Reflect.deleteProperty(window.Range.prototype, 'getClientRects');
    window.document.getSelection()?.removeAllRanges();
  });
  /** The place in the code's text of a word on a line, a character into it. @param {string} word @param {number} line */
  const place = (word, line) => {
    const code = panel.querySelector('.fv-code > code');
    assert.ok(code);
    const before = (code.textContent ?? '').split('\n').slice(0, line - 1).join('\n').length + (line === 1 ? 0 : 1);
    let left = (code.textContent ?? '').indexOf(word, before) + 1;
    const walk = window.document.createTreeWalker(code, window.NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
      const length = node.textContent?.length ?? 0;
      if (left <= length) return { node, offset: left };
      left -= length;
    }
    throw new Error(`no ${word} on line ${line}`);
  };
  /**
   * A mouse's event over a word on a line — or, away, beside it.
   * @param {string} type @param {string} word @param {number} line @param {MouseEventInit & { away?: boolean }} [init]
   */
  const mouse = (type, word, line, { away = false, ...init } = {}) => {
    const { node, offset } = place(word, line);
    Reflect.set(window.document, 'caretPositionFromPoint', () => ({ offsetNode: node, offset }));
    Reflect.set(window.Range.prototype, 'getClientRects', () => (away ? [] : [new window.DOMRect(0, 0, 100, 20)]));
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10, ...init });
    node.parentElement?.dispatchEvent(event);
    return event;
  };
  /** A word on a line clicked into, or selected. @param {string} word @param {number} line @param {'caret' | 'selected'} [how] */
  const put = (word, line, how = 'caret') => {
    const { node, offset } = place(word, line);
    const selection = window.document.getSelection();
    if (how === 'caret') selection?.collapse(node, offset);
    else selection?.setBaseAndExtent(node, offset - 1, node, offset - 1 + word.length);
  };
  /** @param {string} key @param {KeyboardEventInit} [init] */
  const press = async (key, init) => {
    const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    window.document.body.dispatchEvent(event);
    await settled();
    return event;
  };
  const back = () => {
    const button = panel.querySelector('.panel-back');
    assert.ok(button instanceof window.HTMLButtonElement);
    return button;
  };
  /** What the panel shows: its title, the line marked; a name's places, as its sections tell them. */
  const shown = () => ({
    title: [panel.querySelector('.panel-name')?.textContent, panel.querySelector('.panel-line')?.textContent].filter((one) => one !== '').join(' '),
    back: back().hidden ? undefined : back().textContent,
  });
  const sections = () => [...panel.querySelectorAll('.project-section')].map((one) => [one.querySelector('.project-section-title')?.textContent, ...[...one.querySelectorAll('.project-match')].map((match) => match.getAttribute('title')?.slice('D:/dev/shop/src/'.length))]);
  const goBack = async () => {
    back().click();
    await settled();
  };
  return { panel, files, mouse, put, press, shown, sections, goBack };
}

// Ctrl and a click on a name in the code go to its definition, at its line; the way back leads to the code as it was
// left. A click alone, and one beside the name, go nowhere
test('filePanel_Should_GoToDefinition_OnCtrlClickOnName_AndBackToWhereItWas', async (t) => {
  const page = await codeShown(t);
  const body = page.panel.querySelector('.panel-body');
  assert.ok(body);
  body.scrollTop = 40;

  page.mouse('click', 'allow', 4);
  page.mouse('click', 'allow', 4, { ctrlKey: true, away: true });
  await settled();
  const stayed = page.shown();
  page.mouse('click', 'allow', 4, { ctrlKey: true });
  await settled();
  const gone = page.shown();
  await page.goBack();

  assert.deepEqual({ stayed, gone, returned: { ...page.shown(), scrollTop: body.scrollTop } }, { stayed: { title: 'app.ts', back: undefined }, gone: { title: 'limits.ts line 3', back: '← app.ts' }, returned: { title: 'app.ts', back: undefined, scrollTop: 40 } });
});

// Shift+F12 on a word clicked into lists its definition and its uses; one of them opened, the way back leads to the list,
// and from it to the code the name was in. A use opened from beside a file comes in its place, the way back the same
test('filePanel_Should_ListUses_OnShiftF12_TheWayBackLeadingThroughListToCode', async (t) => {
  const page = await codeShown(t);
  /** @param {string} place */
  const choose = async (place) => {
    const match = [...page.panel.querySelectorAll('.project-match')].find((one) => one.getAttribute('title') === `D:/dev/shop/src/${place}`);
    assert.ok(match instanceof window.HTMLButtonElement, `no ${place} listed`);
    match.click();
    await settled();
  };

  page.put('allow', 5);
  await page.press('F12', { shiftKey: true });
  const listed = { ...page.shown(), sections: page.sections() };
  await choose('app.ts:4');
  await choose('app.ts:5');
  const opened = page.shown();
  await page.goBack();
  const again = { ...page.shown(), sections: page.sections().length };
  await page.goBack();

  assert.deepEqual(
    { listed, opened, again, code: page.shown() },
    {
      listed: { title: 'Files', back: '← app.ts', sections: [['Definition', 'limits.ts:3'], ['Uses', 'app.ts:1', 'app.ts:4', 'app.ts:5']] },
      opened: { title: 'app.ts line 5', back: '← Files' },
      again: { title: 'Files', back: '← app.ts', sections: 2 },
      code: { title: 'app.ts', back: undefined },
    },
  );
});

// F12 goes to the definition, Ctrl+F12 to what implements the name; on the definition itself there is nowhere to go, and
// where it is used shows. The keys are the browser's while no name in the code is chosen, or a field is typed in
test('filePanel_Should_GoFromNameChosen_ByF12_LeavingKeyAloneOtherwise', async (t) => {
  const page = await codeShown(t);
  const idle = await page.press('F12');
  page.put('allow', 4, 'selected');
  const field = window.document.createElement('textarea');
  window.document.body.append(field);
  t.after(() => field.remove());
  const typed = new window.KeyboardEvent('keydown', { key: 'F12', bubbles: true, cancelable: true });
  field.dispatchEvent(typed);
  await settled();
  const stayed = page.shown().title;

  const pressed = await page.press('F12');
  const definition = page.shown().title;
  page.put('allow', 3);
  await page.press('F12');
  const atDefinition = page.shown().title;
  await page.goBack();
  await page.goBack();
  page.put('allow', 4);
  await page.press('F12', { ctrlKey: true });

  assert.deepEqual(
    { taken: [idle, typed, pressed].map((event) => event.defaultPrevented), stayed, definition, atDefinition, implementation: page.shown().title },
    { taken: [false, false, true], stayed: 'app.ts', definition: 'limits.ts line 3', atDefinition: 'Files', implementation: 'limits.ts line 3' },
  );
});

// A name with no definition in the project — a library's — leaves the code where it is, and says so
test('filePanel_Should_SayThereIsNoDefinition_StayingInTheCode', async (t) => {
  const page = await codeShown(t);

  page.mouse('click', 'run', 4, { ctrlKey: true });
  await settled();
  const stayed = { ...page.shown(), said: saidIn(page.panel)?.startsWith('No definition of “run” found') };
  page.files.open(at('D:/dev/shop/src/limits.ts'));

  assert.deepEqual({ stayed, saidOfTheNext: saidIn(page.panel) }, { stayed: { title: 'app.ts', back: undefined, said: true }, saidOfTheNext: undefined });
});

// Why there is none is told by what the language server said: it is reading the project still, and may know in a moment;
// or it does not know the name — a library's, while the project's packages are not restored
test('filePanel_Should_TellWhatToDo_WhenLanguageServerHasNoDefinition', async (t) => {
  t.after(() => void (languageServer.says = { ok: false, error: 'no-server' }));
  const page = await codeShown(t);
  /** @param {unknown} says */
  const said = async (says) => {
    languageServer.says = says;
    page.mouse('click', 'run', 4, { ctrlKey: true });
    await settled();
    return page.panel.querySelector('.panel-note')?.textContent ?? '';
  };

  assert.match(await said({ ok: false, error: 'loading' }), /still reading the project: try again in a moment/);
  assert.match(await said({ ok: true, root: 'D:/dev/shop', definitions: [], implementations: [], uses: [], more: false }), /once the project's packages are restored/);
});

// The right button on a name has the same in a menu the arrows go through, and copies the name; Esc puts the menu away, not the panel. Beside a
// name, on a word of the language, with Shift, and over lines selected the menu is the browser's
test('filePanel_Should_OfferNamesWaysInMenu_OnRightButton', async (t) => {
  const page = await codeShown(t);
  /** @type {string[]} */
  const copied = [];
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (/** @type {string} */ text) => copied.push(text) } }, configurable: true });
  let reached = 0;
  const onKey = (/** @type {KeyboardEvent} */ event) => (reached += event.key === 'Escape' ? 0 : 1);
  window.document.addEventListener('keydown', onKey);
  t.after(() => window.document.removeEventListener('keydown', onKey));
  const leftToPage = around.agentStopped();
  const items = () => [...window.document.querySelectorAll('.context-menu [role=menuitem]')];
  const names = () => items().map((one) => one.textContent);
  /** @param {string} name */
  const choose = async (name) => {
    const item = items().find((one) => one.textContent?.startsWith(name));
    assert.ok(item instanceof window.HTMLButtonElement, `no ${name}`);
    item.click();
    await settled();
  };

  const browsers = [page.mouse('contextmenu', 'allow', 4, { away: true }), page.mouse('contextmenu', 'export', 3), page.mouse('contextmenu', 'allow', 4, { shiftKey: true })].map((event) => event.defaultPrevented);
  const none = items().length;
  const own = page.mouse('contextmenu', 'allow', 4).defaultPrevented;
  const offered = names();
  const focused = [window.document.activeElement?.textContent];
  for (const key of ['ArrowDown', 'ArrowUp', 'ArrowUp']) {
    await page.press(key);
    focused.push(window.document.activeElement?.textContent);
  }
  await page.press('Escape');
  const closed = { items: items().length, leftToPage: around.agentStopped() - leftToPage, arrowsHeard: reached };
  page.mouse('contextmenu', 'allow', 4);
  await choose('Copy');
  page.mouse('contextmenu', 'allow', 4);
  await choose('Go to definition');

  assert.deepEqual(
    { browsers, none, own, offered, focused, closed, copied, gone: page.shown(), left: items().length },
    {
      browsers: [false, false, false],
      none: 0,
      own: true,
      offered: ['Go to definitionF12', 'Go to implementationsCtrl+F12', 'Find usesShift+F12', 'Copy'],
      focused: ['Go to definitionF12', 'Go to implementationsCtrl+F12', 'Go to definitionF12', 'Copy'],
      closed: { items: 0, leftToPage: 0, arrowsHeard: 0 },
      copied: ['allow'],
      gone: { title: 'limits.ts line 3', back: '← app.ts' },
      left: 0,
    },
  );
});

// A finger has neither keys nor a right button: a word it selects in the code brings the same as buttons under it
test('filePanel_Should_OfferNamesWaysUnderCode_ForWordSelectedByFinger', async (t) => {
  const page = await codeShown(t);
  const bar = page.panel.querySelector('.names-bar');
  assert.ok(bar instanceof window.HTMLElement);
  const select = async () => {
    page.put('allow', 4, 'selected');
    window.document.dispatchEvent(new window.Event('selectionchange'));
    await settled();
  };

  await select();
  const byMouse = bar.hidden;
  const touch = new window.Event('pointerdown', { bubbles: true });
  Reflect.set(touch, 'pointerType', 'touch');
  page.panel.querySelector('.fv-code')?.dispatchEvent(touch);
  await select();
  const byFinger = { hidden: bar.hidden, text: bar.textContent };
  [...bar.querySelectorAll('button')].find((one) => one.textContent === 'Definition')?.click();
  await settled();

  assert.deepEqual({ byMouse, byFinger, gone: page.shown().title, after: bar.hidden }, { byMouse: true, byFinger: { hidden: false, text: 'allowDefinitionImplementationsUses' }, gone: 'limits.ts line 3', after: true });
});

// A code file's links: what it imports — a package's import leading to no file — and what imports it; an import opens
// its file, with the way back to the links
test('filePanel_Should_ShowFilesLinks_And_OpenImportedFile', async () => {
  const { panel, open } = filePanel();
  open('D:/dev/shop/src/limits.ts');
  await drawn();
  const button = panel.querySelector('.panel-links');
  assert.ok(button instanceof window.HTMLButtonElement && !button.hidden);

  button.click();
  await new Promise((done) => setTimeout(done, 0));
  const shown = {
    title: panel.querySelector('.panel-name')?.textContent,
    sections: [...panel.querySelectorAll('.links-section')].map((section) => ({
      title: section.querySelector('.project-section-title')?.textContent,
      rows: [...section.querySelectorAll('.links-row')].map((row) => row.textContent),
    })),
  };
  const clock = [...panel.querySelectorAll('.links-row')].find((row) => row.textContent?.includes('clock'));
  assert.ok(clock instanceof window.HTMLElement);
  clock.click();

  assert.deepEqual(
    { shown, opened: panel.querySelector('.panel-name')?.textContent, back: panel.querySelector('.panel-back')?.textContent },
    {
      shown: {
        title: 'Links',
        sections: [
          { title: 'Imports', rows: ['1./clocksrc/clock.ts', '2expresspackage'] },
          { title: 'Imported by', rows: ["src/app.ts3import { allow } from './limits';"] },
        ],
      },
      opened: 'clock.ts',
      back: '← Links',
    },
  );
});

// A file opened from the project's files shows beside them: the tree stays on the left, the file on the right, the one
// opened marked in the tree; another file from the tree takes its place; the way back to the files leaves the file
test('filePanel_Should_ShowFileBesideProjectsTree_TreeStaying', async () => {
  const { panel, files } = filePanel();
  files.showProject(shop);
  await new Promise((done) => setTimeout(done, 0));
  /** @param {string} label */
  const row = (label) => [...panel.querySelectorAll('.project-entry')].find((one) => one.textContent === label);
  const state = () => ({
    split: panel.classList.contains('split'),
    tree: panel.querySelector('.panel-side .project') !== null,
    file: panel.querySelector('.panel-name')?.textContent,
    marked: [...panel.querySelectorAll('.project-entry.selected')].map((one) => one.textContent),
  });

  row('README.md')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const first = state();
  row('limits.ts')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const second = state();
  panel.querySelector('.panel-back')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { first, second, back: state() },
    {
      first: { split: true, tree: true, file: 'README.md', marked: ['README.md'] },
      second: { split: true, tree: true, file: 'limits.ts', marked: ['limits.ts'] },
      back: { split: false, tree: false, file: 'Files', marked: ['limits.ts'] },
    },
  );
});

// A project's download and upload stand in the panel's head, by its reload and pin — kept there while a file opened from
// the tree shows beside it, going by that file; a file shown alone has none
test('filePanel_Should_KeepProjectsDownloadAndUploadInHead_WhileItsTreeIsBeside', async () => {
  const { panel, files, open } = filePanel();
  files.showProject(shop);
  await drawn();
  const inHead = () => {
    const slot = panel.querySelector('.panel-head .panel-list-actions');
    return slot instanceof window.HTMLElement && !slot.hidden && slot.querySelector('.project-download') !== null && slot.querySelector('.project-upload') !== null;
  };

  const listed = inHead();
  [...panel.querySelectorAll('.project-entry')].find((one) => one.textContent === 'README.md')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await drawn();
  const beside = inHead();
  files.close();
  open('D:/dev/x/notes.md');
  await drawn();

  assert.deepEqual({ listed, beside, alone: inHead() }, { listed: true, beside: true, alone: false });
});

// Beside the project's files a file can take the whole panel: a button hides the files and shows them again; the files'
// list itself has no such button
test('filePanel_Should_HideProjectsTreeBesideFile_AndShowItAgain', async () => {
  const { panel, files } = filePanel();
  files.showProject(shop);
  await new Promise((done) => setTimeout(done, 0));
  const toggle = () => panel.querySelector('.panel-tree');
  const state = () => ({ offered: toggle() instanceof window.HTMLElement && !toggle()?.hasAttribute('hidden'), treeHidden: panel.classList.contains('tree-hidden') });
  const listed = state();

  [...panel.querySelectorAll('.project-entry')].find((one) => one.textContent === 'README.md')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const beside = state();
  toggle()?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const hidden = state();
  toggle()?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { listed, beside, hidden, shown: state() },
    {
      listed: { offered: false, treeHidden: false },
      beside: { offered: true, treeHidden: false },
      hidden: { offered: true, treeHidden: true },
      shown: { offered: true, treeHidden: false },
    },
  );
});

// A link to a folder opens its files: one written as a folder — its slash at the end — at once, one that turns out to be
// a folder once the viewer says so; neither is a document to keep among the others
test('filePanel_Should_ShowFolderLinkedAsItsFiles', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, error: 'not-a-file' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  try {
    const { panel, open, files } = filePanel();
    const title = () => [panel.querySelector('.panel-name')?.textContent, panel.querySelector('.panel-path')?.textContent, panel.querySelector('.project-entry')?.textContent];

    open('D:/Downloads/puzzle/unpacked/');
    await new Promise((done) => setTimeout(done, 0));
    const slashed = title();
    open('D:/Downloads/puzzle/assets');
    await new Promise((done) => setTimeout(done, 20));

    assert.deepEqual({ slashed, plain: title(), documents: files.docs() }, { slashed: ['Files', 'D:/Downloads/puzzle/unpacked', 'logo.svg'], plain: ['Files', 'D:/Downloads/puzzle/assets', 'logo.svg'], documents: [] });
  } finally {
    globalThis.fetch = realFetch;
  }
});

// The pin over the panel is there over a folder's files too, a session open: pressed, it pins the folder — as the
// viewer keeps it, without the slash it was written with — where it is chosen
test('filePanel_Should_PinFolderShownAsItsFiles', async () => {
  /** @type {string[][]} */
  const pinned = [];
  const { panel, files } = filePanel({
    pins: {
      scopesOf: () => [],
      pin: async (path, scope) => {
        pinned.push([path, scope]);
        return 'pinned';
      },
      unpin: () => undefined,
    },
  });

  files.showFolder('D:/dev/x/');
  await drawn();
  const slot = panel.querySelector('.panel-pin-slot');
  const pin = panel.querySelector('.panel-pin');
  assert.ok(slot instanceof window.HTMLElement && pin instanceof window.HTMLButtonElement);
  const shown = { hidden: slot.hidden, title: pin.title };
  pin.click();
  panel.querySelector('.panel-pin-to-session')?.dispatchEvent(new window.MouseEvent('click'));
  await drawn();
  files.open(at('D:/dev/x/notes.txt'));

  assert.deepEqual(
    { shown, pinned, overFile: pin.title },
    { shown: { hidden: false, title: 'Pin the folder x beside the session, in its outline' }, pinned: [['D:/dev/x', 'session']], overFile: 'Pin the file notes.txt beside the session, in its outline' },
  );
});

// The pin over a project's files pins what is chosen in its tree, as the download beside the search gives it: a folder
// clicked there — named so in the pin's title — else the project's own folder
test('filePanel_Should_PinFolderChosenInTree', async () => {
  /** @type {string[][]} */
  const pinned = [];
  const { panel, files } = filePanel({
    pins: {
      scopesOf: () => [],
      pin: async (path, scope) => {
        pinned.push([path, scope]);
        return 'pinned';
      },
      unpin: () => undefined,
    },
  });
  files.showProject({
    root: 'D:/dev/shop',
    listFolder: async (path) => ({ ok: true, path, entries: path === 'D:/dev/shop' ? [{ name: 'specs', kind: 'folder' }] : [], more: false }),
    search: async () => undefined, lookUp: async () => undefined,
    transfer: noTransfer,
  });
  await drawn();
  const pin = panel.querySelector('.panel-pin');
  const specs = panel.querySelector('.project-entry[data-kind="folder"]');
  assert.ok(pin instanceof window.HTMLButtonElement && specs instanceof window.HTMLButtonElement);
  const before = pin.title;

  specs.click();
  await drawn();
  const chosen = pin.title;
  pin.click();
  panel.querySelector('.panel-pin-to-folder')?.dispatchEvent(new window.MouseEvent('click'));
  await drawn();

  assert.deepEqual(
    { before, chosen, pinned },
    { before: 'Pin the folder shop beside the session, in its outline', chosen: 'Pin the folder specs beside the session, in its outline', pinned: [['D:/dev/shop/specs', 'folder']] },
  );
});


// The documents put away outlive the page: a panel made anew — the page reloaded — holds the same ones, the latest
// first, as this browser kept them; a file opens again where it was, a note is opened again by the page, in the session
// it was opened from; one closed for good is kept no longer
test('filePanel_Should_KeepDocumentsPutAway_OverReload_FileOpenedAgain_NoteByThePage', async () => {
  const before = filePanel();
  before.files.open({ path: 'D:/dev/shop/src/limits.ts', line: 42, endLine: undefined });
  before.files.showNote({ ...noteShown('n3'), name: () => 'Plan for the week' });
  before.files.close();
  /** @type {string[][]} */
  const notesOpened = [];

  const after = filePanel({ openKeptNote: (id, session) => void notesOpened.push([id, session]) });
  /** @param {ReturnType<typeof filePanel>} one */
  const docs = (one) => one.files.docs().map((doc) => `${doc.kind} ${doc.name}`);
  const restored = docs(after);
  after.files.showDoc(after.files.docs().find((doc) => doc.kind === 'note')?.key ?? '');
  after.files.showDoc(after.files.docs().find((doc) => doc.kind === 'file')?.key ?? '');
  const fileShown = after.panel.querySelector('.panel-path')?.textContent;
  after.files.forgetDoc(after.files.docs().find((doc) => doc.kind === 'note')?.key ?? '');

  assert.deepEqual(
    { restored, notesOpened, fileShown, keptAfterClosing: docs(filePanel()) },
    { restored: ['note Plan for the week', 'file limits.ts'], notesOpened: [['n3', 'a1c2a10b-1111-4222-8333-000000000001']], fileShown: 'D:/dev/shop/src/limits.ts', keptAfterClosing: ['file limits.ts'] },
  );
});

// The panel closed keeps what it showed last: reopened — a phone's second swipe from the right edge — it shows it again,
// a file or a note; with nothing shown yet, nothing reopens
test('filePanel_Should_ReopenWhatItShowedLast', async () => {
  const fresh = filePanel();
  const nothing = fresh.files.reopen();
  const { panel, files } = filePanel();
  const shown = window.document.createElement('div');
  shown.className = 'note-panel';
  const note = { ...noteShown('n3'), element: shown };

  files.open({ path: 'D:/dev/shop/src/limits.ts', line: 42, endLine: undefined });
  files.close();
  const file = [files.reopen(), panel.hidden, panel.querySelector('.panel-path')?.textContent];
  files.showNote(note);
  files.close();
  const reopenedNote = [files.reopen(), panel.hidden, panel.querySelector('.panel-body > .note-panel') === shown];

  assert.deepEqual({ nothing, file, reopenedNote }, { nothing: false, file: [true, false, 'D:/dev/shop/src/limits.ts'], reopenedNote: [true, false, true] });
});

// A PDF or a Word document shows dimmed for the dark theme — a PDF's pages inverted, a Word document's paper dark
// (style.css) — and in its own colours on a press, which this browser keeps for the documents of that kind opened after,
// each kind its own; other files have no such button
test('filePanel_Should_ShowDocumentInItsOwnColoursOnPress_KeptForDocumentsOfItsKind', async () => {
  /** @param {Element} panel */
  const ownColours = (panel) => panel.querySelector('.panel-body')?.classList.contains('own-colours');
  const { panel, open } = filePanel();
  open('D:/dev/x/docs/spec.pdf');
  await drawn();
  const before = ownColours(panel);
  const button = panel.querySelector('.panel-dim');
  assert.ok(button instanceof window.HTMLButtonElement);

  button.click();
  const after = ownColours(panel);
  open('D:/dev/x/docs/terms.docx');
  await drawn();

  const offered = await Promise.all(
    ['D:/dev/x/docs/plan.pdf', 'D:/dev/x/docs/terms.docx', 'D:/dev/x/src/limits.ts', 'D:/dev/x/docs/mobile.png'].map(async (path) => {
      const shown = (await openedAt(path)).querySelector('.panel-dim');
      return shown instanceof window.HTMLButtonElement && !shown.hidden;
    }),
  );
  assert.deepEqual(
    { before, after, word: ownColours(panel), laterPdf: ownColours(await openedAt('D:/dev/x/docs/plan.pdf')), offered },
    { before: false, after: true, word: false, laterPdf: true, offered: [true, true, false, false] },
  );
});

// The button at the end of the head copies the file's text; the small one beside the path copies the path; a file with
// no text to copy — a PDF, a picture — has no such button
test('filePanel_Should_CopyFilesTextFromHead_AndItsPathFromBesideIt', async (t) => {
  serveTexts({ 'D:/dev/x/src/limits.ts': 'export const perSecond = 10;\n' });
  /** @type {string[]} */
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (/** @type {string} */ text) => void copied.push(text) }, configurable: true });
  t.after(() => Reflect.deleteProperty(navigator, 'clipboard'));
  const { panel, open } = filePanel();
  open('D:/dev/x/src/limits.ts');
  await settled();
  /** @param {string} selector */
  const press = (selector) => {
    const button = panel.querySelector(selector);
    assert.ok(button instanceof window.HTMLButtonElement, `no ${selector}`);
    button.click();
  };

  press('.panel-copy');
  await settled();
  press('.panel-path-copy');
  await settled();

  const offered = await Promise.all(
    ['D:/dev/x/docs/spec.pdf', 'D:/dev/x/docs/mobile.png'].map(async (path) => {
      const button = (await openedAt(path)).querySelector('.panel-copy');
      return button instanceof window.HTMLButtonElement && !button.hidden;
    }),
  );
  assert.deepEqual({ copied, offered }, { copied: ['export const perSecond = 10;\n', 'D:/dev/x/src/limits.ts'], offered: [false, false] });
});

// A document is put away by the button beside × — Esc too — kept to open again from the dock: none is shown then; a list
// in the panel — History — is not a document to put away; × closes the document for good
test('filePanel_Should_PutDocumentAwayByItsButton_KeptToOpenAgain_CrossClosingItForGood', () => {
  const { panel, files } = filePanel();
  const putAway = () => {
    const button = panel.querySelector('.panel-put-away');
    assert.ok(button instanceof window.HTMLButtonElement);
    return button;
  };
  const docs = () => files.docs().map((doc) => doc.key);
  files.open({ path: 'D:/dev/shop/src/limits.ts', line: undefined, endLine: undefined });
  const open = { offered: !putAway().hidden, shown: files.shownDocs()[0] };

  const room = () => panel.parentElement?.classList.contains('with-panel');
  const roomWhileOpen = room();
  putAway().click();
  const away = { hidden: panel.hidden, room: room(), docs: docs(), shown: files.shownDocs()[0] };
  files.showHistory({ element: window.document.createElement('div'), reload: async () => undefined, summary: () => undefined });
  const list = { offered: !putAway().hidden, shown: files.shownDocs()[0] };
  files.showDoc('file:D:/dev/shop/src/limits.ts');
  const again = files.shownDocs()[0];
  panel.querySelector('.panel-close')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { open, roomWhileOpen, away, list, again, closed: { hidden: panel.hidden, docs: docs() } },
    {
      open: { offered: true, shown: 'file:D:/dev/shop/src/limits.ts' },
      roomWhileOpen: true,
      away: { hidden: true, room: false, docs: ['file:D:/dev/shop/src/limits.ts'], shown: undefined },
      list: { offered: false, shown: undefined },
      again: 'file:D:/dev/shop/src/limits.ts',
      closed: { hidden: true, docs: [] },
    },
  );
});

// A path from the root, as Linux and macOS have them, through a folder named as a language is
test('A file linked in a document is the very file, one document with it opened otherwise', async () => {
  serveTexts({ '/shop/C#/README.md': '# Shop\n\nSee [prices](prices.md).\n', '/shop/C#/prices.md': '# Prices\n' });
  const { panel, files, open } = filePanel();
  open('/shop/C#/prices.md');
  await settled();
  open('/shop/C#/README.md');
  await settled();
  const address = panel.querySelector('.panel-body a.file-link')?.getAttribute('href');

  await press(panel, '.panel-body a.file-link');

  assert.deepEqual(
    { address, path: panel.querySelector('.panel-path')?.textContent, documents: files.docs().map((doc) => doc.key) },
    { address: 'file:///shop/C%23/prices.md', path: '/shop/C#/prices.md', documents: ['file:/shop/C#/prices.md', 'file:/shop/C#/README.md'] },
  );
});

// Following a link inside a document opens the linked document with a Back button to the one left; a chain of links
// unwinds step by step until Back hides again
test('filePanel_Should_GoBackThroughLinkedDocuments_When_FollowingLinksInsidePanel', async () => {
  serveTexts({
    'D:/dev/x/docs/README.md': '# Guide\n\nSee [Architecture](arch.md).\n',
    'D:/dev/x/docs/arch.md': '# Architecture\n\nSee [limits](../src/limits.ts#L7).\n',
    'D:/dev/x/src/limits.ts': 'export const rate = 10;\n',
  });
  const { panel, open } = filePanel();
  const state = () => {
    const back = panel.querySelector('.panel-back');
    assert.ok(back instanceof window.HTMLButtonElement);
    return {
      name: panel.querySelector('.panel-name')?.textContent,
      line: panel.querySelector('.panel-line')?.textContent,
      back: back.hidden ? undefined : { text: back.textContent, title: back.title, toDoc: back.classList.contains('to-doc') },
    };
  };
  /** @param {string} label */
  const clickLink = (label) => {
    const link = [...panel.querySelectorAll('.panel-body a.file-link')].find((one) => one.textContent === label);
    assert.ok(link instanceof window.HTMLAnchorElement, `no link "${label}"`);
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  };
  const clickBack = () => {
    const back = panel.querySelector('.panel-back');
    assert.ok(back instanceof window.HTMLButtonElement);
    back.click();
  };

  open('D:/dev/x/docs/README.md');
  await settled();
  const atReadme = state();

  clickLink('Architecture');
  await settled();
  const atArch = state();

  clickLink('limits');
  await settled();
  const atLimits = state();

  clickBack();
  await settled();
  const backToArch = state();

  clickBack();
  await settled();
  const backToReadme = state();

  assert.deepEqual(
    { atReadme, atArch, atLimits, backToArch, backToReadme },
    {
      atReadme: { name: 'README.md', line: '', back: undefined },
      atArch: { name: 'arch.md', line: '', back: { text: '← README.md', title: 'Back to D:/dev/x/docs/README.md', toDoc: true } },
      atLimits: { name: 'limits.ts', line: 'line 7', back: { text: '← arch.md', title: 'Back to D:/dev/x/docs/arch.md', toDoc: true } },
      backToArch: { name: 'arch.md', line: '', back: { text: '← README.md', title: 'Back to D:/dev/x/docs/README.md', toDoc: true } },
      backToReadme: { name: 'README.md', line: '', back: undefined },
    },
  );
});

// A path in a document from a folder the document does not tell — src/limits.ts:7 — is a link once the viewer finds its
// file, asked once for them all, with the whole paths the document names; it opens the file at its line, the way back
// kept. A path the viewer finds no file by stays text, as code in a block does
test('A path in a document opens the file the viewer finds by it, at its line', async () => {
  serveTexts({
    'D:/papers/brief.md': '# Review\n\nThe code is in `D:/dev/shop`.\n\n`src/limits.ts:7`\n\n```ts\nread("src/clock.ts");\n```\n\nSee src/limits.ts and docs/gone.md, and/or ask.\n',
    'D:/dev/shop/src/limits.ts': 'export const rate = 10;\n',
  });
  const texts = globalThis.fetch;
  /** @type {unknown[]} */
  const asked = [];
  globalThis.fetch = async (address, init) => {
    if (address !== '/api/paths/in-document') return texts(address, init);
    asked.push(JSON.parse(String(init?.body)));
    return Response.json({ files: [{ path: 'src/limits.ts', file: 'D:/dev/shop/src/limits.ts' }] });
  };
  const { panel, open } = filePanel();

  open('D:/papers/brief.md');
  await settled();
  const links = [...panel.querySelectorAll('.panel-body a')].map((link) => [link.textContent, link.getAttribute('data-path'), link.getAttribute('data-line')]);
  const prose = panel.querySelector('.panel-body .fv-markdown > p:last-child')?.textContent;
  panel.querySelector('.panel-body a[data-line]')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await settled();

  assert.deepEqual(
    { asked, links, prose, opened: ['.panel-name', '.panel-line', '.panel-back'].map((part) => panel.querySelector(part)?.textContent) },
    {
      asked: [{ document: 'D:/papers/brief.md', paths: ['src/limits.ts', 'docs/gone.md'], folders: ['D:/dev/shop'] }],
      links: [
        ['D:/dev/shop', 'D:/dev/shop', null],
        ['src/limits.ts:7', 'D:/dev/shop/src/limits.ts', '7'],
        ['src/limits.ts', 'D:/dev/shop/src/limits.ts', null],
      ],
      prose: 'See src/limits.ts and docs/gone.md, and/or ask.',
      opened: ['limits.ts', 'line 7', '← brief.md'],
    },
  );
});

// A whole path through a folder with spaces is one link to its end once the viewer finds the file, though the words after
// its first space look like a path from a folder not told
test('A whole path with spaces in a document stays one link to its end', async () => {
  const whole = 'D:/work/20261016 - checkout move/docs/catalog.md';
  serveTexts({ 'D:/papers/brief.md': `See ${whole}, then ask.\n` });
  const texts = globalThis.fetch;
  globalThis.fetch = async (address, init) => {
    if (address === '/api/paths/existing') return Response.json({ existing: [whole] });
    return address === '/api/paths/in-document' ? Response.json({ files: [] }) : texts(address, init);
  };

  const panel = await openedAt('D:/papers/brief.md');
  await settled();

  assert.deepEqual([...panel.querySelectorAll('.panel-body a')].map((link) => [link.textContent, link.getAttribute('data-path')]), [[whole, whole]]);
});

// Following a link from a note open in the panel leads back to that note; if the note is removed meanwhile, the way
// back to it goes too
test('filePanel_Should_ReturnToNote_When_FollowingLinkFromNote_UnlessForgotten', async () => {
  serveTexts({ 'D:/dev/shop/limits.ts': 'export const rate = 10;\n' });
  const { panel, files } = filePanel();
  const noteElement = window.document.createElement('div');
  noteElement.className = 'note-panel';
  const noteActions = window.document.createElement('span');
  noteActions.append(Object.assign(window.document.createElement('button'), { className: 'note-panel-edit' }));
  const note = { ...noteShown('n1'), element: noteElement, actions: noteActions, name: () => 'Plan for the week', summary: () => 'Written today' };
  const backButton = () => {
    const button = panel.querySelector('.panel-back');
    assert.ok(button instanceof window.HTMLButtonElement);
    return button;
  };

  files.showNote(note);
  files.follow({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  await settled();
  const onFile = {
    name: panel.querySelector('.panel-name')?.textContent,
    back: backButton().hidden ? undefined : { text: backButton().textContent, title: backButton().title, toDoc: backButton().classList.contains('to-doc') },
  };

  backButton().click();
  const backOnNote = {
    name: panel.querySelector('.panel-name')?.textContent,
    sameElement: panel.querySelector('.panel-body > .note-panel') === noteElement,
    hasAction: panel.querySelector('.panel-list-actions .note-panel-edit') !== null,
    shownDoc: files.shownDocs()[0],
    backHidden: backButton().hidden,
  };

  files.follow({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  files.forgetDoc('note:n1');
  const afterForget = { backHidden: backButton().hidden, fileStillShown: panel.querySelector('.panel-name')?.textContent };

  assert.deepEqual(
    { onFile, backOnNote, afterForget },
    {
      onFile: { name: 'limits.ts', back: { text: '← Plan for the week', title: 'Back to Plan for the week', toDoc: true } },
      backOnNote: { name: 'Plan for the week', sameElement: true, hasAction: true, shownDoc: 'note:n1', backHidden: true },
      afterForget: { backHidden: true, fileStillShown: 'limits.ts' },
    },
  );
});

// Following a link to a folder from a document — written with a trailing slash or discovered as a folder by the server —
// keeps the Back button to the document above the folder's listing
test('filePanel_Should_ReturnToDocument_When_FollowingLinkToFolder', async (t) => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (/** @type {string | URL | Request} */ address) => {
    const path = new URL(String(address), 'http://localhost/').searchParams.get('path') ?? '';
    if (path === 'D:/dev/x/README.md') return new Response(JSON.stringify({ ok: true, content: '# Guide\n', version: 'v1' }));
    if (path === 'D:/dev/x/assets') return new Response(JSON.stringify({ ok: false, error: 'not-a-file' }), { status: 400 });
    return new Response(JSON.stringify({ ok: false, error: 'not-found' }), { status: 404 });
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const { panel, open, files } = filePanel();
  const state = () => {
    const back = panel.querySelector('.panel-back');
    assert.ok(back instanceof window.HTMLButtonElement);
    return {
      name: panel.querySelector('.panel-name')?.textContent,
      path: panel.querySelector('.panel-path')?.textContent,
      back: back.hidden ? undefined : { text: back.textContent, toDoc: back.classList.contains('to-doc') },
    };
  };
  const clickBack = () => {
    const back = panel.querySelector('.panel-back');
    assert.ok(back instanceof window.HTMLButtonElement);
    back.click();
  };

  open('D:/dev/x/README.md');
  await settled();
  files.follow({ path: 'D:/dev/x/sub/', line: undefined, endLine: undefined });
  await settled();
  const slashedFolder = state();
  clickBack();
  await settled();
  const backFromSlashed = state();

  files.follow({ path: 'D:/dev/x/assets', line: undefined, endLine: undefined });
  await settled();
  const plainFolder = state();
  clickBack();
  await settled();
  const backFromPlain = state();

  assert.deepEqual(
    { slashedFolder, backFromSlashed, plainFolder, backFromPlain },
    {
      slashedFolder: { name: 'Files', path: 'D:/dev/x/sub', back: { text: '← README.md', toDoc: true } },
      backFromSlashed: { name: 'README.md', path: 'D:/dev/x/README.md', back: undefined },
      plainFolder: { name: 'Files', path: 'D:/dev/x/assets', back: { text: '← README.md', toDoc: true } },
      backFromPlain: { name: 'README.md', path: 'D:/dev/x/README.md', back: undefined },
    },
  );
});

// Two documents further on, one is let go of, to be drawn anew once Back leads to it: as a document or as its source, where
// it was scrolled to
test('filePanel_Should_RestoreViewModeAndScroll_When_GoingBackToDocument', async () => {
  serveTexts({ 'D:/dev/x/notes.md': '# Notes\n', 'D:/dev/x/other.md': '# Other\n', 'D:/dev/x/third.md': '# Third\n' });
  const { panel, open, files } = filePanel();
  /** Two links on from notes.md, read to there, and back again. @param {number} readTo */
  const thereAndBack = async (readTo) => {
    bodyOf(panel).scrollTop = readTo;
    for (const path of ['D:/dev/x/other.md', 'D:/dev/x/third.md']) {
      files.follow({ path, line: undefined, endLine: undefined });
      await settled();
    }
    for (const _step of [1, 2]) await press(panel, '.panel-back');
    const body = bodyOf(panel);
    return { document: body.querySelector('.fv-markdown') !== null, source: body.querySelector('.fv-code') !== null, scrollTop: body.scrollTop };
  };
  open('D:/dev/x/notes.md');
  await settled();

  const backToDoc = await thereAndBack(310);
  await press(panel, '.panel-view-toggle');
  const backToSource = await thereAndBack(240);

  assert.deepEqual(
    { backToDoc, backToSource },
    {
      backToDoc: { document: true, source: false, scrollTop: 310 },
      backToSource: { document: false, source: true, scrollTop: 240 },
    },
  );
});

test('Putting a file away keeps its reading position and source view in the dock across a reload', async () => {
  const path = 'D:/dev/x/notes.md';
  serveTexts({ [path]: '# Notes\n\nA long document\n' });
  const before = filePanel();
  before.open(path);
  await settled();
  before.panel.querySelector('.panel-view-toggle')?.dispatchEvent(new window.MouseEvent('click'));
  await settled();
  const body = before.panel.querySelector('.panel-body');
  assert.ok(body instanceof window.HTMLElement && body.querySelector('.fv-code'));
  body.scrollTop = 640;
  before.panel.querySelector('.panel-put-away')?.dispatchEvent(new window.MouseEvent('click'));
  assert.equal(before.panel.hidden, true);

  const after = filePanel();
  assert.ok(after.files.reopen());
  await settled();
  const restored = after.panel.querySelector('.panel-body');
  assert.ok(restored instanceof window.HTMLElement);
  assert.deepEqual([restored.scrollTop, !!restored.querySelector('.fv-code')], [640, true]);
});

test('Putting a file away again before it loads preserves the last reading position', async () => {
  const path = 'D:/dev/x/slow.md';
  serveTexts({ [path]: '# Slow' });
  const { files, panel, open } = filePanel();
  const body = panel.querySelector('.panel-body');
  assert.ok(body instanceof window.HTMLElement);
  open(path);
  await settled();
  body.scrollTop = 810;
  files.close();

  const fetchText = globalThis.fetch;
  /** @type {() => void} */
  let finish = () => {};
  const waiting = new Promise((done) => { finish = () => done(undefined); });
  globalThis.fetch = async (...args) => {
    await waiting;
    return fetchText(...args);
  };
  files.reopen();
  await settled();
  body.scrollTop = 0; // The loading message is shorter than the viewport.
  files.close();
  finish();
  globalThis.fetch = fetchText;
  files.reopen();
  await settled();
  assert.equal(body.scrollTop, 810);
});

/** What an answer quotes of a file, two lines of it, and the link over them. */
const quotedLimits = {
  path: 'D:/dev/shop/src/limits.ts',
  line: 12,
  endLine: 13,
  quoted: { line: 12, lines: [{ number: 12, code: 'export const perMinute = 60;' }, { number: 13, code: 'export const perHour = 900;' }] },
};
/** The code a file is open at: the lines told over it, those marked in it, and what is said of them. @param {HTMLElement} panel */
function openAt(panel) {
  const lines = panel.querySelector('.fv-code > code')?.textContent?.split('\n') ?? [];
  const mark = panel.querySelector('.fv-line-mark');
  assert.ok(mark instanceof window.HTMLElement, 'no line is marked');
  // a line is 20 px high, and there are 10 px over the first (file-views)
  const from = (parseInt(mark.style.top) - 10) / 20;
  return { told: panel.querySelector('.panel-line')?.textContent, marked: lines.slice(from, from + parseInt(mark.style.height) / 20), said: panel.querySelector('.panel-note:not([hidden])')?.textContent };
}

test('Code quoted from other lines of a file is marked where it is in it, and the editor opens there', async () => {
  serveTexts({ [quotedLimits.path]: '// How much a customer may ask\n\nexport const perMinute = 60;\nexport const perHour = 900;\n' });
  /** @type {(string | number)[][]} */
  const opened = [];
  const { panel, files } = filePanel({
    editor: {
      reach: async () => 'same',
      check: async () => 'same',
      open: async (path, line) => {
        opened.push([path, line]);
        return { ok: true };
      },
    },
  });

  files.open(quotedLimits);
  await settled();
  const { told, marked } = openAt(panel);
  await press(panel, '.panel-editor');

  assert.deepEqual({ told, marked, opened }, { told: 'lines 3–4', marked: ['export const perMinute = 60;', 'export const perHour = 900;'], opened: [[quotedLimits.path, 3]] });
});

test('✎ gives the text to edit at the line where what was quoted of it is', async () => {
  serveTexts({ 'D:/dev/shop/rules.md': '# Rules\n\nAsk no more than sixty times a minute.\n' });
  /** @type {(number | undefined)[]} */
  const lines = [];
  const { panel, files } = filePanel({
    markdownEditor: async (host, options) => {
      lines.push(options.line);
      return editorAt('Rules').make(host, options);
    },
  });
  files.open({ path: 'D:/dev/shop/rules.md', line: 9, endLine: undefined, quoted: { line: 9, lines: [{ number: 9, code: 'Ask no more than sixty times a minute.' }] } });
  await settled();

  await press(panel, '.panel-edit');

  assert.deepEqual(lines, [3]);
});

test('↻ looks for the code quoted anew: at its lines by then nothing is said of it, and once it is in the file no more that is said', async () => {
  const [perMinute, perHour] = quotedLimits.quoted.lines.map(({ code }) => code);
  const texts = { [quotedLimits.path]: `${perMinute}\n${perHour}\n` };
  serveTexts(texts);
  const { panel, files } = filePanel();
  files.open(quotedLimits);
  await settled();
  const moved = openAt(panel);

  texts[quotedLimits.path] = `${'\n'.repeat(11)}${perMinute}\n${perHour}\n`;
  await press(panel, '.panel-reload');
  const there = openAt(panel);
  texts[quotedLimits.path] = 'export const perDay = 9000;\n'.repeat(20);
  await press(panel, '.panel-reload');
  const missing = openAt(panel);

  assert.deepEqual([moved.told, there.told, missing.told], ['lines 1–2', 'lines 12–13', 'lines 12–13']);
  assert.match(moved.said ?? '', /from line 12 is at line 1 /);
  assert.equal(there.said, undefined);
  assert.match(missing.said ?? '', /from line 12 is not there/);
});

test('A page opened anew has a file at the lines where the code quoted was found, though it was not put away before', async () => {
  serveTexts({ [quotedLimits.path]: quotedLimits.quoted.lines.map(({ code }) => code).join('\n') });
  filePanel().files.open(quotedLimits);
  await settled();

  const { panel, files } = filePanel();
  files.reopen();
  await settled();

  assert.deepEqual(openAt(panel), { told: 'lines 1–2', marked: ['export const perMinute = 60;', 'export const perHour = 900;'], said: undefined });
});

test('Code quoted in a document under the heading that links it opens where it is in its file, as from an answer', async () => {
  serveTexts({ 'D:/dev/shop/audit.md': '# Audit\n\n### D:/dev/shop/src/limits.ts:12\n\n```ts\n12  export const perHour = 900;\n```\n', [quotedLimits.path]: 'export const perMinute = 60;\nexport const perHour = 900;\n' });
  const { panel, open } = filePanel();
  open('D:/dev/shop/audit.md');
  await settled();

  await press(panel, 'h3 a.file-link');

  const { told, marked } = openAt(panel);
  assert.deepEqual({ told, marked }, { told: 'line 2', marked: ['export const perHour = 900;'] });
});

// On a phone the panel is opened from what is slid in over the session, which is to make way for it
test('Whatever is opened in the panel from outside is told before it shows; a link followed within it is not, nor the way back', async () => {
  serveTexts({ 'D:/dev/shop/README.md': '# Shop\n' });
  let opened = 0;
  const { panel, files } = filePanel({ onOpen: () => void (opened += 1) });
  /** @type {(() => unknown)[]} */
  const ways = [
    () => files.open(at('D:/dev/shop/README.md')),
    () => files.showChanges(shopChanges),
    () => files.showHistory(noteShown('history')),
    () => files.showNote(noteShown('n1')),
    () => files.showNotesHistory(noteShown('steps')),
    () => files.showProject(shop),
    () => files.showFolder('D:/dev/shop/docs/'),
    () => files.showDoc('note:n1'),
    () => files.reopen(),
  ];
  const told = [];
  for (const way of ways) {
    way();
    told.push(opened);
    await settled();
  }

  files.follow(at('D:/dev/shop/README.md'));
  await settled();
  await press(panel, '.panel-back');

  // the note shown last is the one reopened: it is there, and what may cover it is told all the same
  assert.deepEqual([told, opened], [[1, 2, 3, 4, 5, 6, 7, 8, 9], 9]);
});

// Gone back to the list a file was opened from, the panel shows the list: the file is put away among the documents, and
// × closes the list, not the file for good
test('A list gone back to is what the panel shows, the file opened from it put away, and × closes the list alone', async () => {
  serveTexts({ 'D:/dev/shop/README.md': '# Shop\n' });
  /** What the dock was told is shown, the latest last. @type {string[]} */
  const told = [];
  const shown = filePanel({ onDocs: () => void told.push(shown.files.shownDocs()[0] ?? 'no document') });
  const { panel, files } = shown;
  files.showProject(shop);
  await settled();
  await press(panel, '.project-entry');

  await press(panel, '.panel-back');
  const list = { ...standing(shown), offeredToPutAway: !panel.querySelector('.panel-put-away')?.hasAttribute('hidden'), dockTold: told.at(-1) };
  await press(panel, '.panel-close');

  const readme = 'file:D:/dev/shop/README.md';
  assert.deepEqual(
    { list, closed: standing(shown) },
    {
      list: { title: 'Files', back: undefined, beside: false, document: undefined, kept: [readme], offeredToPutAway: false, dockTold: 'no document' },
      closed: { title: undefined, back: undefined, beside: false, document: undefined, kept: [readme] },
    },
  );
});

test('A list opens from its beginning; going back to it leaves the file at the place it was read, and finds the list at its own', async () => {
  serveTexts({ 'D:/dev/shop/README.md': '# Shop\n\nA long document\n', 'D:/dev/x/other.md': '# Other\n' });
  const { panel, files, open } = filePanel();
  const body = bodyOf(panel);
  open('D:/dev/x/other.md');
  await settled();
  body.scrollTop = 900;
  files.showChanges(shopChanges);
  await settled();
  const opened = body.scrollTop;
  body.scrollTop = 300;
  await press(panel, '.change[data-file="README.md"]');
  const { back } = standing({ panel, files });
  await press(panel, '.change-open-file');
  body.scrollTop = 640;

  await press(panel, '.panel-back');
  await press(panel, '.panel-back');
  const list = body.scrollTop;
  body.scrollTop = 120;
  files.close();
  files.showDoc('file:D:/dev/shop/README.md');
  await settled();

  assert.deepEqual({ opened, back, list, file: body.scrollTop }, { opened: 0, back: '← Changes', list: 300, file: 640 });
});

test("Back from a name's uses to the code it was in leads to it as it was, beside the project's files", async (t) => {
  const page = await codeShown(t, { path: 'D:/dev/shop/src/limits.ts' });
  page.files.showProject({ ...shop, listFolder: async (path) => ({ ok: true, path, entries: [{ name: 'src/app.ts', kind: 'file' }], more: false }) });
  await settled();
  await press(page.panel, '.project-entry');

  page.put('allow', 4);
  await page.press('F12', { shiftKey: true });
  const uses = standing(page);
  await press(page.panel, '.panel-back');
  const code = standing(page);
  const files = { searched: page.panel.querySelector('.panel-side .project-found')?.closest('[hidden]') === null, tree: page.panel.querySelector('.panel-side .project-tree')?.hasAttribute('hidden') === false };

  assert.deepEqual(
    { uses: [uses.title, uses.back, uses.beside], code: [code.title, code.back, code.beside], files },
    { uses: ['Files', '← app.ts', false], code: ['app.ts', '← Files', true], files: { searched: false, tree: true } },
  );
});

// Beside the project's files a way back to them alone is not needed, and style.css leaves it out. One that leads further is
// marked, and shows: it leads to a file, or to the uses of a name and through them to the code
test("Beside the project's files Back is marked once it leads to more than them", async (t) => {
  const page = await codeShown(t);
  const back = () => [standing(page).beside, standing(page).back, page.panel.querySelector('.panel-back')?.classList.contains('to-doc')];
  page.files.showProject({ ...shop, listFolder: async (path) => ({ ok: true, path, entries: [{ name: 'src/app.ts', kind: 'file' }], more: false }) });
  await settled();
  await press(page.panel, '.project-entry');
  const toFiles = back();

  page.put('allow', 4);
  await page.press('F12', { shiftKey: true });
  await press(page.panel, '.project-match');
  const toUses = back();
  page.files.follow(at('D:/dev/shop/src/app.ts'));

  assert.deepEqual({ toFiles, toUses, toFile: back() }, { toFiles: [true, '← Files', false], toUses: [true, '← Files', true], toFile: [true, '← limits.ts', true] });
});

// The dock's cards close documents while another is read
test('Closing the card of another document leaves the one shown as it is: read to where it was, or being edited', async () => {
  serveTexts({ 'D:/dev/x/a.md': '# A\n', 'D:/dev/x/b.md': '# B\n', 'D:/dev/x/c.md': '# C\n' });
  const { panel, files, open } = filePanel({ markdownEditor: editorAt('C').make });
  for (const path of ['D:/dev/x/a.md', 'D:/dev/x/b.md', 'D:/dev/x/c.md']) {
    open(path);
    await settled();
  }
  const body = bodyOf(panel);
  body.scrollTop = 640;

  files.forgetDoc('file:D:/dev/x/a.md');
  await settled();
  const read = body.scrollTop;
  await press(panel, '.panel-edit');
  files.forgetDoc('file:D:/dev/x/b.md');
  await settled();

  assert.deepEqual({ read, edited: body.querySelector('.code-edit') !== null, kept: files.docs().map((doc) => doc.key) }, { read: 640, edited: true, kept: ['file:D:/dev/x/c.md'] });
});

test('A link followed in the history of the notes leads back to the history', async () => {
  serveTexts({ 'D:/dev/shop/limits.ts': 'export const rate = 10;\n' });
  const { panel, files } = filePanel();
  const history = window.document.createElement('div');
  history.innerHTML = '<a class="file-link" data-path="D:/dev/shop/limits.ts">limits.ts</a>';
  files.showNotesHistory({ element: history, reload: async () => undefined, summary: () => undefined });
  await settled();

  await press(panel, 'a.file-link');
  const file = standing({ panel, files });
  await press(panel, '.panel-back');

  assert.deepEqual([file.title, file.back, standing({ panel, files }).title], ['limits.ts', '← Notes history', 'Notes history']);
});

test('A list changed elsewhere is read anew as long as it is shown or Back leads to it, and no more once it is closed', async () => {
  serveTexts({ 'D:/dev/shop/limits.ts': 'export const rate = 10;\n' });
  const { panel, files } = filePanel();
  let readings = 0;
  /** What comes of a change: how often the history was read by then. */
  const changed = async () => {
    await files.listChanged(history);
    return readings;
  };
  const history = { element: window.document.createElement('div'), reload: async () => void (readings += 1), summary: () => undefined };
  files.showNotesHistory(history);
  await settled();

  const shown = await changed();
  files.follow(at('D:/dev/shop/limits.ts'));
  await settled();
  const behind = await changed();
  await press(panel, '.panel-back');
  files.close();

  assert.deepEqual([shown, behind, await changed()], [2, 3, 3]);
});

// A note put away and removed since — on another device — is found gone as its card is opened: nothing is left of it, no
// empty note in the panel, no card
test('A note removed since it was put away goes from the documents once its card is opened, the panel staying closed', async () => {
  const shown = filePanel();
  const note = { removed: false };
  // read again and gone, a note has the panel leave it (note-panel.js)
  shown.files.showNote(
    noteShown('n1', async () => {
      if (note.removed) shown.files.forgetDoc('note:n1');
    }),
  );
  shown.files.close();
  note.removed = true;

  shown.files.showDoc('note:n1');
  await settled();

  assert.deepEqual(standing(shown), { title: undefined, back: undefined, beside: false, document: undefined, kept: [] });
});

test('A document opened again while it is on the screen stays where it was read', async () => {
  serveTexts({ 'D:/dev/x/guide.md': '# Guide\n' });
  const { panel, files, open } = filePanel();
  const body = bodyOf(panel);
  open('D:/dev/x/guide.md');
  await settled();
  body.scrollTop = 640;

  files.reopen();
  await settled();
  const file = body.scrollTop;
  files.showNote(noteShown('n1'));
  body.scrollTop = 515;
  // its name pressed again among the notes: the page draws the note anew
  files.showNote(noteShown('n1'));

  assert.deepEqual({ file, note: body.scrollTop }, { file: 640, note: 515 });
});

test('Over a list the head has none of the buttons of the file shown before it, but to read it again and to close', async () => {
  serveTexts({ 'D:/dev/x/limits.ts': 'export const rate = 10;\n', 'D:/dev/x/page.html': '<p>hi</p>\n' });
  const { panel, files, open } = filePanel();
  const buttons = () => [...panel.querySelectorAll('.panel-head button')].filter((one) => one.closest('[hidden]') === null).map((one) => one.getAttribute('title'));
  /** @type {(string | null)[][]} */
  const overList = [];

  for (const path of ['D:/dev/x/spec.pdf', 'D:/dev/x/limits.ts', 'D:/dev/x/page.html']) {
    open(path);
    await settled();
    files.showHistory({ element: window.document.createElement('div'), reload: async () => undefined, summary: () => undefined });
    overList.push(buttons());
  }

  assert.deepEqual(overList, [['Reload', 'Close'], ['Reload', 'Close'], ['Reload', 'Close']]);
});

test("A file opened from the feed comes beside the project's files in place of the one there, Back leading to them alone", async () => {
  serveTexts({ 'D:/dev/shop/README.md': '# Shop\n', 'D:/dev/shop/arch.md': '# Architecture\n', 'D:/dev/x/other.md': '# Other\n' });
  const shown = filePanel();
  shown.files.showProject(shop);
  await settled();
  await press(shown.panel, '.project-entry');
  shown.files.follow(at('D:/dev/shop/arch.md'));
  await settled();

  shown.open('D:/dev/x/other.md');
  await settled();
  const { title, back, beside } = standing(shown);

  assert.deepEqual({ title, back, beside }, { title: 'other.md', back: '← Files', beside: true });
});

// What a file is, file-views tells, which comes a moment after the first file of a page is opened
test('↻ pressed before a file is drawn draws it as it was opened: at its line, or as it was left', async () => {
  serveTexts({ 'D:/dev/x/page.html': '<p>\nhi\n</p>\n' });
  const linked = filePanel();
  /** @param {HTMLElement} panel */
  const drawnAs = (panel) => [panel.querySelector('.panel-body iframe'), panel.querySelector('.panel-body .fv-code') !== null];
  linked.files.open(at('D:/dev/x/page.html', 2));
  await press(linked.panel, '.panel-reload');
  const atLine = drawnAs(linked.panel);
  linked.files.close();
  // the page loaded anew, the file opened from its card
  const again = filePanel();
  again.files.reopen();
  await press(again.panel, '.panel-reload');

  assert.deepEqual([atLine, drawnAs(again.panel)], [[null, true], [null, true]]);
});

test('↻ reads again what is shown, a list or a file', async () => {
  const path = 'D:/dev/x/build.log';
  const texts = { [path]: 'first run' };
  serveTexts(texts);
  const { panel, files, open } = filePanel();
  const list = { read: 0 };
  files.showHistory({ element: window.document.createElement('div'), reload: async () => void list.read++, summary: () => undefined });
  await settled();
  const opened = list.read;

  await press(panel, '.panel-reload');
  open(path);
  await settled();
  texts[path] = 'second run';
  await press(panel, '.panel-reload');

  assert.deepEqual({ opened, again: list.read, file: panel.querySelector('.fv-code code')?.textContent }, { opened: 1, again: 2, file: 'second run' });
});

test('A name found only once the reader went on to another file leaves them there', async (t) => {
  t.after(() => void (languageServer.says = { ok: false, error: 'no-server' }));
  const page = await codeShown(t);
  /** @type {(says: unknown) => void} */
  let answer = () => undefined;
  languageServer.says = new Promise((resolve) => {
    answer = resolve;
  });
  page.mouse('click', 'allow', 4, { ctrlKey: true });
  page.files.open(at('D:/dev/shop/src/limits.ts'));
  await settled();

  answer({ ok: false, error: 'no-server' });
  await settled();

  assert.deepEqual(page.shown(), { title: 'limits.ts', back: undefined });
});

/** The notes' editor over a markdown file, its cursor on a word of the text. @param {string} word */
function editorAt(word) {
  /** The lines the text was opened at, in turn. @type {(number | undefined)[]} */
  const openedAt = [];
  const keys = { look: (/** @type {import('../public/model/name-lookup.js').NameIntent} */ _intent) => {} };
  /** @type {import('../public/view/file-editor.js').MakeEditor} */
  const make = async (_host, { text, line, onLook }) => {
    openedAt.push(line);
    keys.look = onLook;
    const nothing = () => undefined;
    return { tools: 'code', text: () => text, replace: nothing, nameAtCursor: () => nameAt(text, text.indexOf(word)), search: nothing, undo: nothing, redo: nothing, focus: nothing, dispose: nothing };
  };
  return { make, openedAt, keys };
}

// From the text being edited a name is gone from as from the code shown: Back leads into the text again, at the name,
// though the file was opened at another line; the file shows then as it does, not as the one gone to did
test('Back from a name gone from in a text being edited leads into the text again, at the name', async () => {
  serveTexts({ ...shopFiles, 'D:/dev/shop/notes.md': '# Limits\n\nWhat may pass:\nsee allow in the code\n' });
  const editor = editorAt('allow');
  const shown = filePanel({ lines: shopLines, markdownEditor: editor.make });
  shown.files.open(at('D:/dev/shop/notes.md', 2));
  await settled();
  await press(shown.panel, '.panel-edit');

  editor.keys.look('definition');
  await settled();
  const gone = standing(shown);
  await press(shown.panel, '.panel-back');
  const back = [standing(shown).title, shown.panel.querySelector('.panel-line')?.textContent];
  const edited = shown.panel.querySelector('.panel-body .code-edit') !== null;
  await press(shown.panel, '.panel-edit');

  assert.deepEqual(
    { gone: [gone.title, gone.back], back, edited, openedAt: editor.openedAt, drawn: shown.panel.querySelector('.panel-body .fv-markdown') !== null },
    { gone: ['limits.ts', '← notes.md'], back: ['notes.md', 'line 4'], edited: true, openedAt: [2, 4], drawn: true },
  );
});

test('✎ gives the text to edit in place of the file, with no ↻ and no other view of it, and pressed again shows the file', async () => {
  serveTexts({ 'D:/dev/shop/notes.md': '# Limits\n' });
  const { panel, files, open } = filePanel({ markdownEditor: editorAt('Limits').make });
  open('D:/dev/shop/notes.md');
  await settled();
  const now = () => ({
    edited: panel.querySelector('.panel-body .code-edit') !== null,
    drawn: panel.querySelector('.panel-body .fv-markdown') !== null,
    offered: ['.panel-reload', '.panel-view-toggle', '.panel-copy'].filter((selector) => !panel.querySelector(selector)?.hasAttribute('hidden')),
  });
  const before = now();

  await press(panel, '.panel-edit');
  const editing = now();
  await press(panel, '.panel-edit');
  const after = now();
  await press(panel, '.panel-edit');
  files.showHistory({ element: window.document.createElement('div'), reload: async () => undefined, summary: () => undefined });

  const drawn = { edited: false, drawn: true, offered: ['.panel-reload', '.panel-view-toggle', '.panel-copy'] };
  assert.deepEqual(
    { before, editing, after, editedOverList: bodyOf(panel).classList.contains('editing') },
    { before: drawn, editing: { edited: true, drawn: false, offered: ['.panel-copy'] }, after: drawn, editedOverList: false },
  );
});

// A link to the very file shown leads nowhere further; a name does, down the same file: Back leads up to where it was
test('A name defined at the line its file was opened at leads there, and Back to where the name was', async (t) => {
  const path = 'D:/dev/shop/src/rates.ts';
  const text = 'export function rate() {\n  return 10;\n}\n\nexport const twice = () => rate() * 2;\n';
  const page = await codeShown(t, { lines: text.split('\n').map((line, index) => ({ path, line: index + 1, column: 1, text: line })) });
  serveTexts({ [path]: text });
  page.files.open(at(path, 1));
  await settled();
  bodyOf(page.panel).scrollTop = 400;

  page.mouse('click', 'rate', 5, { ctrlKey: true });
  await settled();
  const gone = page.shown();
  await page.goBack();

  assert.deepEqual({ gone, back: page.shown(), scrollTop: bodyOf(page.panel).scrollTop }, { gone: { title: 'rates.ts line 1', back: '← rates.ts' }, back: { title: 'rates.ts line 1', back: undefined }, scrollTop: 400 });
});

test('The text being edited is what is copied, saved or not, and of the next file its own', async (t) => {
  serveTexts({ 'D:/dev/shop/notes.md': '# Limits\n', 'D:/dev/shop/next.md': '# Next\n' });
  /** @type {string[]} */
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (/** @type {string} */ text) => void copied.push(text) }, configurable: true });
  t.after(() => Reflect.deleteProperty(navigator, 'clipboard'));
  const editor = editorAt('Limits');
  const { panel, open } = filePanel({ markdownEditor: async (host, options) => ({ ...(await editor.make(host, options)), text: () => '# Limits, typed over' }) });
  open('D:/dev/shop/notes.md');
  await settled();
  await press(panel, '.panel-edit');

  await press(panel, '.panel-copy');
  open('D:/dev/shop/next.md');
  await settled();
  await press(panel, '.panel-copy');

  assert.deepEqual(copied, ['# Limits, typed over', '# Next\n']);
});

test("A project's files are shown again as they were left, though the panel was put away since", async () => {
  const { panel, files } = filePanel();
  const shown = () => panel.querySelector('.panel-body > .project');
  files.showProject(shop);
  await settled();
  const left = shown();
  files.close();

  files.showProject(shop);
  const again = shown();
  files.showFolder('D:/dev/other/');

  assert.deepEqual({ again: again === left, another: shown() === left }, { again: true, another: false });
});

/** The files from the root are on the server, those from a drive on the viewer's own computer. */
const nameOf = (/** @type {string} */ path) => (path.startsWith('/') ? 'server' : undefined);

/** The words of an element in sight. @param {HTMLElement} panel @param {string} selector */
const inSight = (panel, selector) => {
  const element = panel.querySelector(selector);
  return element === null || element.closest('[hidden]') !== null ? undefined : element.textContent;
};

// The viewer's editor, its VS Code and its file manager are on the viewer's computer, and the file is not
test("A file on another computer says which, and has no buttons to open it on the viewer's own", async () => {
  const { panel, files, open } = filePanel({
    editor: { reach: async () => 'same', check: async () => 'same', open: async () => ({ ok: true }) },
    vscode: Promise.resolve(() => undefined),
    fileManager: { places: { known: async () => 'same', find: async () => 'same' }, show: () => undefined },
    computers: { nameOf, answers: async () => true },
  });
  const seen = async () => {
    await settled();
    return { computer: inSight(panel, '.panel-computer'), buttons: ['.panel-editor', '.panel-vscode', '.panel-folder'].filter((button) => inSight(panel, button) !== undefined) };
  };

  open('D:/dev/shop/app.ts');
  const here = await seen();
  open('/srv/shop/app.ts');
  const there = await seen();
  open('D:/dev/shop/app.ts');
  const hereAgain = await seen();
  files.showFolder('/srv/shop/');
  const folderThere = await seen();
  files.showFolder('D:/dev/shop/');
  const folderHere = await seen();

  const own = { computer: undefined, buttons: ['.panel-editor', '.panel-vscode', '.panel-folder'] };
  assert.deepEqual([here, there, hereAgain], [own, { computer: 'server', buttons: [] }, own]);
  assert.deepEqual([folderThere, folderHere], [{ computer: 'server', buttons: [] }, { computer: undefined, buttons: [] }]);
});

// The file's own message tells only that it did not come; a computer asleep, or a tunnel down, is not the file's fault
test('A file on a computer that does not answer says so over it, until it is read again with the computer back', async () => {
  let isAwake = false;
  const { panel, open } = filePanel({ computers: { nameOf, answers: async () => isAwake } });

  open('/srv/shop/app.ts');
  await settled();
  const asleep = inSight(panel, '.panel-away');
  isAwake = true;
  await press(panel, '.panel-reload');

  assert.match(asleep ?? '', /server/);
  assert.equal(inSight(panel, '.panel-away'), undefined);
});

test('That a computer does not answer is not said over a file opened meanwhile', async () => {
  const { panel, open } = filePanel({ computers: { nameOf, answers: async () => false } });

  open('/srv/shop/app.ts');
  open('D:/dev/shop/app.ts');
  await settled();

  assert.equal(inSight(panel, '.panel-away'), undefined);
});

for (const { where, isNarrow, goesDown } of [{ where: 'On a phone', isNarrow: true, goesDown: 'translateY(40px)' }, { where: 'On a wide screen', isNarrow: false, goesDown: '' }]) {
  test(`${where} the panel ${isNarrow ? 'goes down with the finger that pulls its top, and back up' : 'stays in its place'} if it was not pulled far`, (t) => {
    setScreen(() => isNarrow);
    t.after(usualScreen);
    const { panel, files } = filePanel();
    files.showProject(shop);
    const top = panel.querySelector('.panel-top');
    /** @param {string} type @param {number} [clientY] */
    const touch = (type, clientY) => void top?.dispatchEvent(Object.assign(new window.Event(type), { touches: clientY === undefined ? [] : [{ clientX: 0, clientY }] }));

    touch('touchstart', 100);
    touch('touchmove', 140);
    const pulled = panel.style.transform;
    touch('touchend');

    assert.deepEqual([pulled, panel.style.transform, files.isOpen()], [goesDown, '', true]);
  });
}

// ---------- Finding in what the panel shows (find-bar.js)

/** What a browser lights matches with. jsdom has none of it. */
const highlighting = () => ({
  CSS: { highlights: new Map() },
  Highlight: class extends Set {
    /** @param {readonly Range[]} ranges */
    constructor(...ranges) {
      super(ranges);
      this.priority = 0;
    }
  },
});
Object.assign(window, highlighting());
/** The texts lit as matches in a window: by default the page's own. @param {object} [page] @returns {string[]} */
const litIn = (page = window) => [...(Reflect.get(page, 'CSS').highlights.get('fv-find') ?? [])].map(String);
/** The one of them that is come to. @returns {string[]} */
const litCurrent = () => [...(Reflect.get(window, 'CSS').highlights.get('fv-find-current') ?? [])].map(String);

/** The find bar of a leaf, the top one unless told. @param {HTMLElement} panel @param {string} [name] - of the file the leaf shows */
function finding(panel, name) {
  const leaf = [...panel.querySelectorAll('.panel-main')].find((one) => name === undefined || one.querySelector('.panel-name')?.textContent === name);
  const bar = leaf?.querySelector('.find-bar');
  const field = bar?.querySelector('input');
  assert.ok(bar instanceof window.HTMLElement && field instanceof window.HTMLInputElement);
  return {
    isOpen: () => !bar.hidden,
    says: () => bar.querySelector('[role="status"]')?.textContent,
    /** @param {string} query */
    async type(query) {
      field.value = query;
      field.dispatchEvent(new window.Event('input', { bubbles: true }));
      await settled();
    },
  };
}
/**
 * A key pressed with Ctrl where the cursor is; whether the browser was kept from doing anything of its own on it.
 * @param {string} key @param {Document} [page]
 */
async function pressCtrl(key, page = window.document) {
  const event = new window.KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true });
  (page.activeElement ?? page.body).dispatchEvent(event);
  await settled();
  return event.defaultPrevented;
}

test('A document is looked through for words across its formatting, and its source for what is written there', async () => {
  serveTexts({ 'D:/dev/shop/limits.md': '# Limits\n\nThe **rate** limit is ten.\n\n```\nrate limit = 10\n```\n' });
  const { panel, open } = filePanel();
  open('D:/dev/shop/limits.md');
  await settled();
  await press(panel, '.panel-find');
  const { type, says } = finding(panel);

  await type('rate limit');
  const document = { lit: litIn(), says: says() };
  await press(panel, '.panel-view-toggle');
  const source = { lit: litIn(), says: says() };
  await press(panel, '.panel-close');

  assert.deepEqual([document, source, litIn()], [{ lit: ['rate limit', 'rate limit'], says: '1 of 2' }, { lit: ['rate limit'], says: '1 of 1' }, []]);
});

test('The button to find is over every file with words in it: none over a picture, over a page with its scripts on, which cannot be read, or over the text edited', async () => {
  serveTexts({ 'D:/dev/x/page.html': '<p>hi</p>\n', 'D:/dev/x/app.ts': 'export {};\n' });
  const { panel, open } = filePanel();
  const isOffered = () => panel.querySelector('.panel-find:not([hidden])') !== null;
  /** @type {Record<string, boolean>} */
  const offered = {};
  for (const name of ['app.ts', 'scan.pdf', 'letter.docx', 'shot.png', 'demo.mp4', 'page.html']) {
    open(`D:/dev/x/${name}`);
    await settled();
    offered[name] = isOffered();
  }
  await press(panel, '.panel-scripts');
  offered['page.html, its scripts on'] = isOffered();
  await press(panel, '.panel-view-toggle');
  offered['its source'] = isOffered();
  await press(panel, '.panel-edit');
  offered['its source edited'] = isOffered();

  assert.deepEqual(offered, { 'app.ts': true, 'scan.pdf': true, 'letter.docx': true, 'shot.png': false, 'demo.mp4': false, 'page.html': true, 'page.html, its scripts on': false, 'its source': true, 'its source edited': false });
});

test('Ctrl+F finds in the document opened or pressed last; pressed elsewhere on the page, or writing there, its reader has the search of the browser', async () => {
  serveTexts(review);
  const { panel, open } = filePanel();
  const feed = window.document.body.appendChild(window.document.createElement('article'));
  const box = window.document.body.appendChild(window.document.createElement('textarea'));
  /** @type {Record<string, boolean>} */
  const found = {};
  const pressFind = async (/** @type {string} */ when) => {
    const isKept = await pressCtrl('f');
    found[when] = finding(panel).isOpen();
    assert.equal(isKept, found[when], `${when}: the browser's own search`);
    around.escape();
  };
  open('D:/dev/shop/review.md');
  await settled();
  await pressFind('opened');
  around.press(feed, { takesFocus: false });
  await pressFind('the feed pressed');
  around.press(panel.querySelector('.fv-markdown'), { takesFocus: false });
  await pressFind('the document pressed');
  box.focus();
  await pressFind('writing');
  box.blur();
  await pressFind('no more writing');
  await press(panel, '.panel-close');
  await pressFind('closed');

  assert.deepEqual(found, { opened: true, 'the feed pressed': false, 'the document pressed': true, writing: false, 'no more writing': true, closed: false });
});

test('Ctrl+F pressed in a page finds in that page, F3 goes on to the next match, and the keys of the page stay its own', async () => {
  serveTexts({});
  const { panel, open } = filePanel();
  open('D:/dev/shop/docs/report.html');
  await settled();
  const light = highlighting();
  const page = await loadedPage(panel, '<p>Ten a second</p><p>Ten more</p>', { ResizeObserver: noResizes, ...light });
  // laid out by nobody, as the page around it
  Object.assign(Reflect.get(page.defaultView ?? {}, 'Element').prototype, { scrollIntoView: noScroll });
  Object.assign(Reflect.get(page.defaultView ?? {}, 'Range').prototype, { getBoundingClientRect: () => new window.DOMRect() });

  const isOther = await pressCtrl('g', page);
  const isKept = await pressCtrl('f', page);
  const { type, says, isOpen } = finding(panel);
  const opened = isOpen();
  await type('ten');
  const first = says();
  page.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'F3', bubbles: true, cancelable: true }));
  await settled();

  assert.deepEqual([isOther, isKept, opened, litIn(light), first, says()], [false, true, true, ['Ten', 'Ten'], '1 of 2', '2 of 2']);
});

test('With two documents side by side Ctrl+F finds in the one pressed last, and the search over the other closes', async () => {
  const { panel, link } = await reviewOpen();
  await link('limits');
  await press(panel, '.panel-pair');
  await pressCtrl('f');
  const code = finding(panel, 'limits.ts');
  await code.type('rate');
  const overCode = { code: code.isOpen(), lit: litIn() };

  const document = panel.querySelector('.fv-markdown');
  around.press(document, { takesFocus: false });
  await pressCtrl('f');
  const review = finding(panel, 'review.md');
  await review.type('clock');

  assert.deepEqual([overCode, { code: code.isOpen(), review: review.isOpen(), lit: litIn() }], [{ code: true, lit: ['rate'] }, { code: false, review: true, lit: ['clock'] }]);
});

test('The matches stay lit, the same one come to, as long lines are wrapped: the text is in other pieces then', async (t) => {
  serveTexts({ 'D:/dev/x/build.log': `${'one step more\n'.repeat(400)}needle one\n${'one step more\n'.repeat(400)}needle two\n` });
  const { panel, open } = filePanel();
  open('D:/dev/x/build.log');
  await settled();
  Object.defineProperty(bodyOf(panel), 'clientHeight', { value: 240 });
  await press(panel, '.panel-find');
  const { type, says } = finding(panel);
  await type('needle');
  panel.querySelector('.find-bar input')?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await settled();

  await press(panel, '.panel-wrap');

  assert.deepEqual([litIn(), litCurrent(), says()], [['needle', 'needle'], ['needle'], '2 of 2']);
});

test('A match far along a line that is not wrapped is scrolled to sideways; for the next one, at its beginning, the line is scrolled back', async () => {
  const far = 'x'.repeat(200);
  serveTexts({ 'D:/dev/x/build.log': `${far} needle\nneedle\n` });
  const { panel, open } = filePanel();
  open('D:/dev/x/build.log');
  await settled();
  const body = bodyOf(panel);
  // jsdom has no layout: a letter is 10px wide, a view 600
  Object.defineProperties(body, { clientWidth: { value: 600 }, scrollWidth: { value: 2070 } });
  body.getBoundingClientRect = () => new window.DOMRect(0, 0, 600, 400);
  window.Range.prototype.getBoundingClientRect = function () {
    const before = this.startContainer.textContent?.slice(0, this.startOffset).split('\n').at(-1) ?? '';
    return new window.DOMRect(before.length * 10 - body.scrollLeft, 0, 60, 15);
  };
  await press(panel, '.panel-find');

  await finding(panel).type('needle');
  const atFar = body.scrollLeft;
  await press(panel, '.find-next');

  assert.deepEqual([atFar, body.scrollLeft], [1740, 0]);
});

test('Over a page that the browser lets nobody read, its scripts off, the button to find goes once that is known', async () => {
  const { panel, open } = filePanel();
  open('D:/dev/shop/docs/report.html');
  await settled();
  const isOffered = () => panel.querySelector('.panel-find:not([hidden])') !== null;
  const loading = isOffered();
  const frame = panel.querySelector('.panel-body iframe');
  assert.ok(frame);
  Object.defineProperty(frame, 'contentWindow', { get: () => { throw new Error('a page of another origin'); } });

  frame.dispatchEvent(new window.Event('load'));
  await settled();

  assert.deepEqual([loading, isOffered()], [true, false]);
});

// To measure where a match is in a log of 5 MB takes a browser a millisecond, and a letter is in it 300 000 times
test('In a long log read to its end the match to begin with is found at once: not each one before it is measured', async () => {
  serveTexts({ 'D:/dev/x/build.log': 'one more step\n'.repeat(2000) });
  const { panel, open } = filePanel();
  open('D:/dev/x/build.log');
  await settled();
  const body = bodyOf(panel);
  body.getBoundingClientRect = () => new window.DOMRect(0, 0, 600, 400);
  let measured = 0;
  window.Range.prototype.getBoundingClientRect = function () {
    measured += 1;
    const line = (this.startContainer.textContent?.slice(0, this.startOffset).split('\n').length ?? 0) - 1;
    return new window.DOMRect(0, line * 20 - body.scrollTop, 40, 20);
  };
  body.scrollTop = 1500 * 20;
  await press(panel, '.panel-find');

  await finding(panel).type('step');

  assert.equal(finding(panel).says(), '1501 of 2000');
  assert.ok(measured < 50, `${measured} measured`);
});

test('Over a file being edited Ctrl+F opens the search of its editor, though the cursor is not in the text', async () => {
  serveTexts({ 'D:/dev/x/app.ts': 'export {};\n' });
  const { panel, open } = filePanel();
  open('D:/dev/x/app.ts');
  await settled();
  await press(panel, '.panel-edit');
  for (let turn = 0; turn < 100 && panel.querySelector('.cm-editor') === null; turn += 1) await settled();

  const isKept = await pressCtrl('f');

  assert.deepEqual([isKept, panel.querySelector('.cm-search') !== null, finding(panel).isOpen()], [true, true, false]);
});

test('The matches stay lit as the paths in a document become links, which the viewer is asked about first', async () => {
  serveTexts({ 'D:/papers/brief.md': 'See src/limits.ts for the limits.\n' });
  const texts = globalThis.fetch;
  /** @type {() => void} */
  let answer = () => undefined;
  const asked = new Promise((done) => (answer = () => done(undefined)));
  globalThis.fetch = async (address, init) => {
    if (address !== '/api/paths/in-document') return texts(address, init);
    await asked;
    return Response.json({ files: [{ path: 'src/limits.ts', file: 'D:/dev/shop/src/limits.ts' }] });
  };
  const panel = await openedAt('D:/papers/brief.md');
  await press(panel, '.panel-find');
  await finding(panel).type('limits');

  answer();
  await settled();

  assert.equal(panel.querySelector('.panel-body a.file-link')?.textContent, 'src/limits.ts');
  assert.deepEqual([litIn(), litCurrent()], [['limits', 'limits'], ['limits']]);
});
