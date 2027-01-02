// @ts-check
// The page put together: what there is on it, what each part is given of the others, and who is told what. What a part does is
// in its own file. The address names what is shown: a session, #/<id>, or the terminal of a herdr pane, #/pane/<id>.
// A part that needs one made further down is given a function that looks for it, called only once that one is there.
import { afterLook } from './model/after-look.js';
import { parseSkills } from './model/command-suggest.js';
import { askerNames } from './model/composer.js';
import { parseComputersNow } from './model/computers.js';
import { feedTraits } from './model/feed-traits.js';
import { placeOf, sideLinks } from './model/herdr.js';
import { whereItRan } from './model/history.js';
import { folderOf, whereItRuns } from './model/opened.js';
import { addressOf, openedAt, sessionAddress } from './model/page-address.js';
import { projectOfFile } from './model/project.js';
import { noteOpened, parseRecent, switcherEntries } from './model/recent-tabs.js';
import { afterDrawing } from './view/after-drawing.js';
import { askViewer, tellViewer, viewerBackEvent } from './view/ask-viewer.js';
import { createBookmarkStore, moveLocalBookmarksToServer } from './view/bookmark-store.js';
import { createChime } from './view/chime.js';
import { commandOf } from './view/command-mentions.js';
import { createComposer } from './view/composer-view.js';
import { askForMachine, createComputer } from './view/computer.js';
import { createDiagnostics } from './view/diagnostics.js';
import { createDocDock } from './view/doc-dock.js';
import { byId, h, isByTouch, isNarrow } from './view/dom.js';
import { createDrawers } from './view/drawers.js';
import { watchCloseSwipe, watchEdgeSwipe, watchTableScroll } from './view/edge-swipe.js';
import { stepEndlessAnimations } from './view/endless-animations.js';
import { createFeedColumn } from './view/feed-column.js';
import { createBrowserFeedHub } from './view/feed-hub.js';
import { createFeedKeeper } from './view/feed-keeper.js';
import { createFileIcons } from './view/file-icons.js';
import { fileLinkTarget } from './view/file-links.js';
import { createFilePanel } from './view/file-panel.js';
import { createFolders } from './view/folder-offers.js';
import { createHarnessView } from './view/harness-view.js';
import { createHeads } from './view/heads.js';
import { createHerdrCatchUp } from './view/herdr-catch-up.js';
import { paneFacts } from './view/herdr-sidebar.js';
import { createHistoryView, linkToEarlier } from './view/history-view.js';
import { createListCatchUp } from './view/list-catch-up.js';
import { listenForCopies } from './view/markdown-copy.js';
import { createNotesEditing } from './view/note-editor.js';
import { createNotices } from './view/notices.js';
import { keepPageToOpen, openOfflineStore } from './view/offline-store.js';
import { createOtherComputers } from './view/other-computers.js';
import { createOutlines } from './view/outline-view.js';
import { createOverlays } from './view/overlays.js';
import { createPageAddress, isHomeScreenApp, runsAsApp } from './view/page-address.js';
import { createPageState } from './view/page-state.js';
import { createPathOpener } from './view/path-opener.js';
import { createPhrases } from './view/phrase-bar.js';
import { showPicturesPressed } from './view/picture.js';
import { pointText } from './view/point-replies.js';
import { pollWhileShown } from './view/polling.js';
import { createPromptBoxes } from './view/prompt-box.js';
import { recall, remember } from './view/remembered.js';
import { revalidatedPoll } from './view/revalidated-polls.js';
import { createRewindDialog } from './view/rewind-dialog.js';
import { createDesks } from './view/session-desk.js';
import { harnessOf } from './view/session-harness.js';
import { createSessionRelay } from './view/session-relay.js';
import { mountSession, openSubagentTranscript } from './view/session-view.js';
import { createSettings } from './view/settings.js';
import { createSidebar } from './view/sidebar.js';
import { createSystemMeters, systemEveryMs } from './view/system-meters.js';
import { createTabBar } from './view/tab-bar.js';
import { createTabSwitcher } from './view/tab-switcher.js';
import { createTasksView } from './view/tasks-view.js';
import { createTerminals } from './view/terminal-view.js';
import { createUsageRows } from './view/usage-rows.js';
import { browsedProjectAt, changesByKey, changesOf, lookAt, projectAt, workTreesOf } from './view/viewer-files.js';
import { createVoiceDock } from './view/voice.js';
import { createWorkTreesView } from './view/work-trees-view.js';
import { lockPageZoom } from './view/zoom-lock.js';

/**
 * The sessions, herdr's workspaces and tabs, the answers seen and kept: the viewer tells the page over its stream when
 * they change (server/changes.js), and they are asked for then — and this often anyway, in case a word of it went
 * unheard. They were asked about every three or four seconds, most of a page's requests at rest.
 */
const toldEveryMs = 60_000;
/** The account's usage is asked about this often: it is read anew at most with every reply of Claude. */
const usageEveryMs = 60_000;

// ---------- What the page stands on: its browser, its state, the viewer

// before anything is drawn that blinks
stepEndlessAnimations(window);

const layout = byId('layout', HTMLElement);
const main = byId('main', HTMLElement);
const isFromHomeScreen = isHomeScreenApp();
const isApp = runsAsApp();
/** What is open over the page, and in what order: Escape closes the one opened last. */
const overlays = createOverlays();
/** Of the view. One that resizes the feed keeps the reader at the message they were at. */
const settings = createSettings((change) => column.keepPlace(change));
/** Where the browser keeps what was opened lately, for Ctrl+Tab. */
const recentTabsKey = 'viewer.recentTabs';
/** What the page knows and what is chosen on it: whatever shows it is drawn from here. */
const state = createPageState({
  opened: openedAt(location.hash),
  recentTabs: parseRecent(recall(recentTabsKey)),
  isInSight: document.visibilityState === 'visible',
});
/** The sessions' feeds, and what changed on the viewer, over one stream: a browser opens few connections to it. */
const feedHub = createBrowserFeedHub({ isApp, openSession: () => session?.id });
/** What can be read out of the viewer's reach, its computer off: the list and the feeds saved. */
const offline = openOfflineStore();
const listCatchUp = createListCatchUp({
  page: window,
  everyMs: toldEveryMs,
  saved: offline,
  tell: state.change,
  caughtUp() {
    void feedKeeper.keepUp(state.now().sessions, (id) => column.feedOf(id) !== undefined);
    followLatest();
  },
});
/** The copies of the feeds, to show at once and to read out of reach. */
const feedKeeper = createFeedKeeper({
  open: feedHub.open,
  store: offline,
  // on a phone or a tablet seldom: each copy is read from the browser's store and written back whole in the page's own thread
  everyMs: isByTouch() ? 5 * 60_000 : 60_000,
  tell: state.change,
});
/** herdr as the page has it, and what the page has done there. */
const herdr = createHerdrCatchUp({ page: window, state, everyMs: toldEveryMs });
createNotices(state);

// ---------- Where the page is, and what slides in over it on a phone

// In the iPhone's home-screen app another session takes the place of the one shown, with no page to go back to: the
// swipe from the left edge — Back there, which at times leaves the page frozen under a picture of the one before — is
// the page's own, and opens the session list.
const pages = isFromHomeScreen ? 'replaced' : 'kept';
const drawers = createDrawers({ root: document.documentElement, backdrop: byId('drawer-backdrop', HTMLElement), history, pages });
// a session or a herdr row chosen in the list makes way for it, the one shown too
drawers.closeOnLinksIn(byId('sidebar', HTMLElement));
const address = createPageAddress({ page: window, history: pages, drawers });
address.followLinksIn(document);
/** Whether a phone shows a session, nothing slid in over it: a swipe from an edge slides in what is there. */
const swipeOpens = () => isNarrow() && document.documentElement.dataset.view === 'session' && !drawers.isOpen();
watchTableScroll(window);
watchEdgeSwipe(window, {
  fromLeft: () => {
    if (swipeOpens()) drawers.toggle('sessions');
  },
  // the outline: the notes, the files pinned, the bookmarks, the prompts — and again, the outline open, the document the
  // side panel showed last, a file or a note
  fromRight: () => {
    if (swipeOpens()) drawers.toggle('outline');
    else if (drawers.shown() === 'outline') filePanel.reopen();
  },
});
/** Which side a drawer slid in from, and goes back to. */
const sides = /** @type {const} */ ({ sessions: 'left', outline: 'right' });
watchCloseSwipe(window, {
  side: () => {
    const shown = isNarrow() ? drawers.shown() : undefined;
    return shown && sides[shown];
  },
  close: drawers.close,
});

// ---------- The viewer's computer

/** What the viewer says of itself: whether it has an editor, whether it runs VS Code, how its computer parts a path. */
const machine = askForMachine();
/** That computer: what is opened there, its power. */
const computer = createComputer(machine);
/** How busy it is, in the corner of the tabs' row. */
const systemMeters = createSystemMeters(overlays);
/** The folders there to open a new workspace or a new tab in. */
const folders = createFolders(machine, () => state.now().history);
/** The others whose files open here. */
const otherComputers = createOtherComputers(machine, async () => parseComputersNow(await askViewer('/api/computers')));

// ---------- The side panel: files, notes, lists

const iconOf = createFileIcons();
/** What the notes are written in, and the markdown files in the panel. */
const notesEditing = createNotesEditing(settings, { open: (file) => filePanel.open(file), follow: (file) => filePanel.follow(file) });
/** The desks beside the sessions: their notes, the files pinned. */
const desks = createDesks({
  panel: () => filePanel,
  editing: notesEditing,
  iconOf,
  separator: folders.separator,
  goTo: (id) => address.go(sessionAddress(id)),
}, overlays);
const filePanel = createFilePanel({
  panel: byId('file-panel', HTMLElement),
  layout,
  onOpen: drawers.close,
  onDocs: () => docsChanged(),
  openKeptNote: desks.openNote,
  changes: changesByKey,
  // the open session's folder when the file is in it, else the file's own folder
  project: (path) => projectAt(projectOfFile(path, session?.folder())),
  folder: projectAt,
  markdownEditor: notesEditing.markdownFile,
  notesEngine: notesEditing.engine,
  ...computer.file,
  computers: otherComputers,
  pins: desks.pins,
  iconOf,
}, overlays);
/** The documents the panel showed, put away under the feed as cards to open again, in any session. */
const dock = createDocDock({
  docs: filePanel.docs,
  open: filePanel.showDoc,
  close: filePanel.forgetDoc,
  iconOf: (name) => iconOf(name, 'file', false),
});
/** The conversations of the open session's tab and the tabs closed, for the panel. */
const historyView = createHistoryView({
  open: (id) => {
    address.go(sessionAddress(id));
    makeWay();
  },
  reopen: async (id) => {
    const lead = address.willLead();
    const opened = await herdr.carryOut('reopenSession', { session: id });
    if (opened.ok && lead(sessionAddress(id))) makeWay();
    return opened;
  },
  now: () => Date.now(),
});
/** What the open session works with, and what its context consists of, for the panel. */
const harnessView = createHarnessView(overlays);
/** What is gone to from the panel shows: on a narrow screen the panel covers it. */
function makeWay() {
  if (isNarrow()) filePanel.close();
}

// ---------- What a session is shown by

/** What stands over a session, and over a terminal. */
const heads = createHeads({
  state,
  herdr,
  settings,
  computer,
  panel: filePanel,
  history: historyView,
  toggleDrawer: drawers.toggle,
  address,
}, overlays);
const outlines = createOutlines({ layout, onJump: drawers.close });
/** What the prompt boxes of the sessions hold, whichever of them is shown. */
const boxes = createPromptBoxes({
  onTaken: (id, text, lastInFeed) => {
    // it shows in the feed at once, as sent, until the agent writes it down
    column.feedOf(id)?.view.expectPrompt(text, lastInFeed);
    phrases.onSent();
  },
  onGivenBack: (id, words) => column.feedOf(id)?.view.forgetGivenBack(words),
  lastInFeed: (id) => column.feedOf(id)?.view.lastPrompt(),
  willLead: address.willLead,
});
/** Those sent most, over whichever box is shown. */
const phrases = createPhrases(settings);
const voices = createVoiceDock({
  placeOf: (id) => whereItRuns({ kind: 'session', id }, state.now().layout),
  onChange: (calls) => state.change({ calls }),
}, overlays);
const rewindDialog = createRewindDialog({
  // like the terminal, the message rewound to comes back into the box of its session, to be edited and sent again
  onDone: (id, { says, prompt }) => {
    const box = boxes.of(id);
    box.say(says, 'ok');
    if (prompt !== undefined) box.giveBack(prompt);
    box.poke();
  },
}, overlays);

/**
 * A session's feed: it goes on for as long as the page keeps it, shown or out of sight, while its head, its outline and its
 * box are made anew each time it is shown.
 * @param {string} id
 * @param {import('./model/composer.js').Agent} agent
 * @param {import('./view/session-view.js').ReadingPlace | undefined} startAt
 */
function mountFeed(id, agent, startAt) {
  const scroller = h('div', { className: 'scroller' });
  const bookmarks = createBookmarkStore(id);
  /** What the feed tells, passed on to what shows it now. */
  const relay = createSessionRelay();
  const { sendQueue, takeBackQueue } = boxes.of(id);
  const view = mountSession({
    scroller,
    sessionId: id,
    program: askerNames[agent],
    bookmarks,
    // the check beside each bookmark flag hidden, as its user asked: the checks kept stay on the viewer (/api/checks),
    // shown again once the feed is given their store (check-store.js)
    checks: undefined,
    onRewind: (prompt) => rewindDialog.open(id, prompt, agent),
    queue: { sendNow: sendQueue, takeBack: takeBackQueue },
    startAt,
    openFeed: feedHub.open,
    // a skill that an answer names is made a button as its slash commands are, once the viewer tells the session's
    // (server/commands.js)
    ...(feedTraits[agent].namesSkills ? { skills: askViewer('/api/commands', { session: id }).then(parseSkills) } : {}),
    keeping: {
      load: () => feedKeeper.read(id),
      save: (feed) => void feedKeeper.save(id, feed),
      online: () => state.now().isInReach,
    },
    listener: relay.listener,
  });
  scroller.append(view.element);
  const dispose = () => {
    view.dispose();
    bookmarks.dispose();
    scroller.remove();
  };
  return { scroller, view, bookmarks, relay, agent, dispose };
}

// ---------- The sidebar and the tabs

const tabSwitcher = createTabSwitcher({
  entries: () => switcherEntries(state.now().recentTabs, state.now().lit),
  open: (opened) => address.go(addressOf(opened)),
  rowOf: (entry) => sidebar.rowOf(paneFacts(entry, state.now().seen)),
}, overlays);
document.body.append(tabSwitcher.element);
/** A file or folder opened by its path, in the folders the viewer was given for it (--browse). */
const pathOpener = createPathOpener({
  folders: machine.then(({ browse }) => browse),
  foldersElsewhere: otherComputers.browse,
  look: lookAt,
  openFile: filePanel.open,
  openFolder: (path) => filePanel.showProject(browsedProjectAt(path)),
  iconOf,
}, overlays);
const sidebar = createSidebar({ layout, state, herdr, folders, address, pathButton: pathOpener.button }, overlays);
// after the table of the open tabs (sidebar.js), which is after the switcher: open at once, the later one lies over the others
document.body.append(pathOpener.element);
const tabBar = createTabBar({
  carryOut: herdr.carryOut,
  nameAnew: herdr.nameAnew,
  address,
  folders,
  toggleKept: herdr.toggleKept,
  corner: systemMeters.element,
}, overlays);

// ---------- What is open

/** Where a feed, or a terminal, is shown. */
const column = createFeedColumn({
  main,
  tabs: tabBar.element,
  calls: voices.element,
  state,
  mount: mountFeed,
  go: address.go,
  hold: feedHub.hold,
  canSwipe: swipeOpens,
  isApp,
});

/**
 * The session open, and what the keys and the presses on the page do in it; none while a terminal is open, or nothing yet.
 * @type {{
 *   id: string,
 *   folder: () => string | undefined,
 *   stop: () => void,
 *   step: (direction: 'previous' | 'next') => void,
 *   answerPoint: (point: string) => void,
 *   putCommand: (command: string) => void,
 *   isBegun: () => boolean,
 *   close: () => void,
 * } | undefined}
 */
let session;
/** The herdr pane whose terminal is open instead. @type {{ id: string, isBegun: () => boolean, close: () => void } | undefined} */
let terminal;

/** All that stands around the feed shown is let go of, or the terminal itself: something else is to be shown. */
function leave() {
  session?.close();
  session = undefined;
  terminal?.close();
  terminal = undefined;
}

/** @param {string} id */
function openSession(id) {
  if (session?.id === id) return;
  const feed = column.take(id);
  leave();
  const { view, agent } = feed;
  const box = boxes.of(id);
  const folder = () => folderOf({ kind: 'session', id }, state.now());
  // the notes, the files pinned and the branches worked on stand over the flags and the prompts
  const desk = desks.beside(id, folder);
  const branches = createWorkTreesView((tree) => filePanel.showChanges(changesOf({ kind: 'session', id }), tree));
  const outline = outlines.beside(feed, [...desk.elements, branches.element]);
  const composer = createComposer(box, {
    agent,
    voices,
    mayTakeCursor: address.mayTakeCursor,
    phrases,
    // a dialog in the terminal — /mcp sent opened it: the slash commands sent may never be written down
    onDialog: view.forgetSentCommands,
    onAtPrompt: (at) => {
      if (!feedTraits[agent].writesStops) view.agentAtPrompt(at);
    },
    placeOf: () => whereItRan(id, state.now()),
  });
  // nothing tells what agy's model is sent
  const harness = agent === 'agy' ? undefined : harnessOf(id, { feed: view, box, makeWay, changed: () => void filePanel.listChanged(harnessView) });
  harnessView.follow(harness?.source);
  void filePanel.listChanged(harnessView);
  const head = heads.overSession(id, {
    feed,
    typeCommand: box.typeCommand,
    openers: [composer.clearCli, composer.voiceOptions].filter((button) => button !== undefined),
    openHarness: harness && (() => filePanel.showHarness(harnessView)),
  });
  const tasks = createTasksView({
    // the same list again comes back with nothing in it
    askForTasks: revalidatedPoll(`/api/tasks?session=${id}`, (tasks) => tasks),
    askForOutput: (task, from, patience) => askViewer('/api/tasks/output', { session: id, task, from }, patience),
    openSubagent: (toolUseId, holder, signal) => {
      void openSubagentTranscript({ sessionId: id, program: askerNames[agent], toolUseId, holder, openFeed: feedHub.open, signal });
    },
  });
  column.showFeed(id, feed, {
    head: head.element,
    under: [tasks.element, dock.element, composer.element, tabSwitcher.grip],
    beside: outline.elements,
  });

  // What the box and the tasks show is asked for as the session's status changes — a turn begun or ended, the feed back —
  // not every few seconds; what the box shows also as herdr's tabs change: a dialog open in the terminal makes its pane
  // wait. They ask now and then anyway.
  const stopHearing = feedHub.onChanged((topics) => {
    if (topics === 'all' || topics.includes('herdr')) box.poke();
  });
  // where it works it tells by what it does: asked for as its turns begin and end too, and now and then
  const workTrees = pollWhileShown(window, {
    ask: workTreesOf(id),
    told: (now) => now && state.change({ workTrees: now }),
    everyMs: toldEveryMs,
    first: 'now',
  });
  /** @type {import('./view/session-view.js').SessionStatus | undefined} */
  let statusBefore;
  // what the feed told while it was out of sight, or before, comes first
  feed.relay.attach({
    onMeta(meta) {
      head.onMeta(meta);
      harness?.onMeta(meta);
    },
    onStatus(status) {
      head.onStatus(status);
      if (statusBefore !== undefined && status !== statusBefore) {
        box.poke();
        tasks.poke();
        workTrees.poke();
      }
      statusBefore = status;
      outline.onStatus(status);
    },
    onPrompt: outline.onPrompt,
    onEarlierPrompts: outline.onEarlierPrompts,
    onReset: outline.onReset,
  });
  // the conversation its tab went on from, over the feed, once the list has it
  const letGo = state.watch(['history', 'sessions', 'minute'], (now) => view.setLead(linkToEarlier(id, now)));
  const letGoOfBranches = state.watch(['workTrees', 'minute'], (now) => branches.show(now.workTrees, Date.now()));
  session = {
    id,
    folder,
    stop: box.stop,
    step: outline.step,
    answerPoint: composer.answerPoint,
    putCommand: composer.putCommand,
    isBegun: composer.isBegun,
    close() {
      letGo();
      letGoOfBranches();
      workTrees.stop();
      state.change({ workTrees: [] });
      stopHearing();
      feed.relay.detach();
      harness?.dispose();
      harnessView.follow(undefined);
      head.dispose();
      composer.dispose();
      tasks.dispose();
      outline.dispose();
      desk.dispose();
    },
  };
  state.change({ shown: { kind: 'session', id, agent } });
}

const terminals = createTerminals({ mayTakeCursor: address.mayTakeCursor });
/** The terminal of a herdr pane — a shell, nvim, another agent — in place of a session. @param {string} id */
function openTerminal(id) {
  if (terminal?.id === id) return;
  leave();
  const pane = () => placeOf(state.now().layout, { kind: 'pane', id })?.pane;
  const view = terminals.mount({ pane: id, size: pane()?.size });
  const head = heads.overTerminal(id);
  column.showTerminal(view.element, head.element);
  // one opened before the page heard from herdr has its size only then
  const letGo = state.watch(['layout'], () => {
    const size = pane()?.size;
    if (size !== undefined) view.resize(size);
  });
  terminal = {
    id,
    isBegun: view.isBegun,
    close() {
      letGo();
      view.dispose();
      head.dispose();
    },
  };
  state.change({ shown: { kind: 'pane', id, session: pane()?.session } });
}

/**
 * What is open, as the tab it is in has it: a Codex side conversation open in its thread's tab shows that tab's row, as the
 * thread does.
 * @param {Pick<import('./view/page-state.js').PageNow, 'lit' | 'opened'>} now
 * @returns {import('./model/herdr.js').Opened | undefined}
 */
function openInTab({ lit, opened }) {
  const thread = opened?.kind === 'session' ? sideLinks(lit, opened.id, undefined).thread : undefined;
  return thread === undefined ? opened : { kind: 'session', id: thread };
}

/** What the address of the page names is opened. */
function openAddressed() {
  const opened = openedAt(location.hash);
  const { lit } = state.now();
  const inTab = openInTab({ lit, opened });
  // what belongs to another goes first: a dialog open still would keep the cursor from the box of this one
  overlays.pageShows([opened?.id, inTab && placeOf(lit, inTab)?.tab.id]);
  if (opened?.kind === 'session') openSession(opened.id);
  else if (opened?.kind === 'pane') openTerminal(opened.id);
  // A narrow screen shows the session list while the address names no session — going back to it shows the list
  // again, the session stays open behind it — and the session or terminal otherwise.
  document.documentElement.dataset.view = opened === undefined ? 'list' : 'session';
  if (opened === undefined) return state.change({ opened });
  const recentTabs = noteOpened(state.now().recentTabs, opened);
  state.change({ opened, recentTabs });
  remember(recentTabsKey, JSON.stringify(recentTabs));
}
window.addEventListener('hashchange', () => {
  drawers.arrive();
  // the list slides away at once, and the session chosen is put together once the page has drawn that — not the page
  // standing still under the list until it is
  afterDrawing(window, openAddressed);
});

/** The page goes to the session written to last, if its user has it follow that. */
function followLatest() {
  const { isFollowing, latest } = state.now();
  if (!isFollowing || latest === undefined || latest.id === session?.id) return;
  // what its reader is typing is meant for the session before
  address.goByItself(sessionAddress(latest.id), { withCursor: false });
}

// ---------- Who is told what

document.addEventListener('visibilitychange', () => state.change({ isInSight: document.visibilityState === 'visible' }));
state.watch(['isFollowing', 'withSdk'], followLatest);
state.watch(['isHerdrThere'], ({ isHerdrThere }) => {
  // what only herdr has — its tabs' history — shows with it
  document.documentElement.toggleAttribute('data-herdr', isHerdrThere);
});
state.watch(['lit', 'opened', 'isInSight'], ({ lit, opened, isInSight }) => {
  const inTab = isInSight ? openInTab({ lit, opened }) : undefined;
  herdr.showsTab(inTab && placeOf(lit, inTab)?.tab.id);
});
// how long ago each was opened goes on with the minutes
state.watch(['lit', 'opened', 'seen', 'names', 'lastOpened', 'minute'], ({ lit, opened, seen, names, lastOpened }) => tabBar.show({ lit, seen, names, lastOpened, opened: openInTab({ lit, opened }) }));
state.watch(['history', 'sessions', 'layout', 'shown', 'minute'], historyView.show);
state.watch(['layout'], ({ layout }) => voices.update(layout));
// what follows from what herdr and the list tell now
state.watch(['layout', 'sessions', 'shown'], (now, before) => {
  if (before === undefined) return;
  const { hasFinished, goTo, isOfAnotherAgent } = afterLook(before, now);
  if (hasFinished) chimeIfOn();
  if (isOfAnotherAgent && session !== undefined) {
    // its box, rewinds and hints as whose the list tells it is now
    const { id } = session;
    leave();
    openSession(id);
  }
  if (goTo === undefined) return;
  if (session !== undefined) {
    // what was sent to it and not written down never will be
    column.feedOf(session.id)?.view.forgetSent();
    // the history of its tab tells it as the one before: out of sight too, for the viewer may be gone once the page is come back to
    void herdr.lookAtHistory();
  }
  // what is half written, in its box or on a terminal's line, stays with the one before: its other half would be a prompt of
  // its own in the next one's
  address.goByItself(sessionAddress(goTo), { withCursor: (session ?? terminal)?.isBegun() !== true });
});

// The prompts that wait go — those of the sessions not shown too, and those that a page closed out of the viewer's reach left in the
// browser: an agent that asked something may have been answered, whether herdr shows anything of it or not
state.watch(['layout', 'minute'], boxes.sendWaiting);

/**
 * The documents of the side panel changed, or it was opened or put away: those put away are in the dock, and how busy the
 * computer is gives way in the corner of the tabs while the panel shows one.
 */
function docsChanged() {
  const shown = filePanel.shownDocs();
  dock.show(shown);
  systemMeters.giveWay(shown.length > 0);
}
// those put away before a reload, kept by this browser
docsChanged();
// the notes' editor switched — behind ⋯, over a note, over a markdown file: what the side panel has goes over to it, the
// file being edited and its notes
settings.onChange('notes', () => {
  filePanel.notesEditorChanged();
  desks.remakeEditors();
});

/**
 * When an agent finishes a turn, while the page is open. Its audio is made a while after the page opens: a first press, a
 * swipe begun, is not to be held up by it.
 */
const chime = createChime(document, { audio: () => new AudioContext(), idle: (then) => void setTimeout(then, 3000) });
/** Muted behind ⋯, on this device. */
const isChimeOn = () => settings.get('sound') === 'on';
function chimeIfOn() {
  if (isChimeOn()) chime.play();
}

/** What keeps this device's page slow, measured here while turned on behind ⋯, sent to the viewer to write down. */
const diagnostics = createDiagnostics({
  everyMs: 15_000,
  send: (report) => void tellViewer('/api/diagnostics', report, { keepalive: true }),
});
settings.onChange('diagnostics', () => diagnostics.turn(settings.get('diagnostics') === 'on'));

// whoever is to hear of a setting is told how it is now
settings.applyAll();

// ---------- Presses and keys, wherever on the page

/** @param {string} what — its selector @param {(pressed: Element, event: MouseEvent) => void} act */
function onPressOf(what, act) {
  document.addEventListener('click', (event) => {
    const pressed = event.target instanceof Element ? event.target.closest(what) : null;
    if (pressed !== null) act(pressed, event);
  });
}
// turned on, it chimes once: what it sounds like, as loud as it will be
onPressOf('[data-setting="sound"]', chimeIfOn);
// Files open in the side panel, not in the browser; links inside the panel's own document are followed by the panel itself
onPressOf('a.file-link', (link, event) => {
  const target = event.defaultPrevented ? undefined : fileLinkTarget(link);
  if (target === undefined) return;
  event.preventDefault();
  filePanel.open(target);
});
// A picture — in the feed, or attached in the prompt box — shows over the whole page
showPicturesPressed(overlays);
// A 👉 of an answer: what it points at goes into the prompt box, for the answer to be written under it
onPressOf('button.point-reply', (point) => session?.answerPoint(pointText(point)));
// A command an answer names goes into the prompt box, to be sent from there
onPressOf('button.command-mention', (mention) => {
  const command = commandOf(mention);
  if (command !== undefined) session?.putCommand(command);
});
// A part of an answer copies as markdown, as the answer was written: on Ctrl+Shift+C, and on Ctrl+C when the reader asks.
listenForCopies(document, () => (settings.get('copy') === 'markdown' ? 'markdown' : 'plain'));
// On a touch screen the page keeps its scale: a pinch does not zoom it; a double tap does not, nor a tap in a field
// (style.css). A computer's trackpad, Safari's pinch on a Mac, still zooms.
if (matchMedia('(any-pointer: coarse)').matches) lockPageZoom(document);

/** @param {Event} event @param {string} places */
const isIn = ({ target }, places) => target instanceof Element && target.closest(places) !== null;
const heldWithOthers = /** @type {const} */ (['altKey', 'ctrlKey', 'shiftKey', 'metaKey']);
/** @param {KeyboardEvent} event @param {typeof heldWithOthers[number]} held */
const isHeldAlone = (event, held) => heldWithOthers.every((key) => event[key] === (key === held));
document.addEventListener('keydown', (event) => {
  // Esc closes one thing at a press: what is open over the page, a drawer, what the side panel shows — first what lies over a
  // document there, then that. With nothing else to close it stops the agent, as in its terminal; a field of its own keeps
  // its Esc
  if (event.key === 'Escape' && !overlays.handleEscape(event)) {
    if (drawers.isOpen()) drawers.close();
    else if (filePanel.isOpen()) filePanel.putAway();
    else if (!isIn(event, 'input, textarea, select, [contenteditable]')) session?.stop();
  }
  // Alt+↑ and Alt+↓ go to the prompt before, and to the next
  if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    event.preventDefault();
    session?.step(event.key === 'ArrowUp' ? 'previous' : 'next');
  }
  // These the prompt's box has no use for, a terminal's programs have. The letters go by the place of their keys: Alt+Е is
  // Alt+T, Ctrl+Й is Ctrl+Q
  if (isIn(event, '.terminal-view')) return;
  /** @type {(() => void) | undefined} */
  let act;
  // F2 names the open tab
  if (event.key === 'F2') act = tabBar.nameOpenTab;
  // Alt+T opens a new tab beside it
  else if (event.code === 'KeyT' && isHeldAlone(event, 'altKey')) act = tabBar.addTabBeside;
  // Ctrl+Q, one hand at the keyboard's left, keeps the open agent's lamp lit to come back to, or lets it go out
  else if (event.code === 'KeyQ' && isHeldAlone(event, 'ctrlKey')) act = herdr.toggleKeptOpen;
  if (act === undefined) return;
  event.preventDefault();
  act();
});

// ---------- Under way

// nothing is known of herdr yet
herdr.changed('all');
void openFirst();
feedHub.onChanged((topics) => {
  if (topics === 'all') window.dispatchEvent(new Event(viewerBackEvent));
  // out of sight — a tab behind others — the page asks no more, but for the chime: herdr's agents are asked for as they
  // change, while it is on
  const herdrChanged = topics === 'all' || topics.includes('herdr');
  if (herdrChanged && document.visibilityState === 'hidden' && isChimeOn()) void herdr.look();
  herdr.changed(topics);
});
pollWhileShown(window, { ask: createUsageRows().refresh, everyMs: usageEveryMs, first: 'now' });
pollWhileShown(window, { ask: systemMeters.read, told: systemMeters.show, everyMs: systemEveryMs, first: 'now' });
keepPageToOpen(state);

/**
 * Opens what the address names, and from then on keeps up with the list of sessions. A session opens from the list: from the
 * copy the browser has at once, else as the viewer has told its own, or does not answer.
 */
async function openFirst() {
  // the bookmarks the browser kept before they moved to the server go there before a session opens
  await moveLocalBookmarksToServer();
  if (await listCatchUp.restore()) openAddressed();
  feedHub.onChanged((topics, observed) => {
    if (topics === 'all' || topics.includes('sessions')) listCatchUp.changed(observed);
  });
  await listCatchUp.look();
  openAddressed();
}
