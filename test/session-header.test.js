import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
/** A screen the tests narrow and widen: wide unless told; jsdom has no media queries of its own. */
const screen = { narrow: false };
/** @type {((event: { matches: boolean }) => void)[]} */
const screenListeners = [];
window.matchMedia = (/** @type {string} */ query) =>
  /** @type {MediaQueryList} */ (
    /** @type {unknown} */ ({
      matches: screen.narrow,
      media: query,
      addEventListener: (/** @type {string} */ _, /** @type {(event: { matches: boolean }) => void} */ listener) => void screenListeners.push(listener),
      removeEventListener: (/** @type {string} */ _, /** @type {(event: { matches: boolean }) => void} */ listener) => void screenListeners.splice(screenListeners.indexOf(listener), 1),
    })
  );
const { createPaneHeader, createSessionHeader } = await import('../public/view/session-header.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);

/** What both headers have around them: nothing, unless told. */
const bare = () => ({ currentBranch: async () => undefined, leading: window.document.createElement('div'), navigation: [], folds: [], tools: [], rare: [], rareOpeners: [], details: [] });

/**
 * A session's header, with no folder or branch known yet, unless told.
 * @param {import('node:test').TestContext} t
 * @param {Partial<Parameters<typeof createSessionHeader>[0]>} [parts]
 */
function headerOf(t, parts = {}) {
  const header = createSessionHeader({ sessionId: '675eea90-5475-430f-ad4a-86e0de5c27cb', agent: 'claude', place: { title: undefined, cwd: undefined }, ...bare(), chips: [], typeCommand: async () => true, openHarness: undefined, ...parts }, page.overlays);
  t.after(header.dispose);
  return header;
}

/**
 * The header over a terminal.
 * @param {import('node:test').TestContext} t
 * @param {Partial<Parameters<typeof createPaneHeader>[0]>} parts
 */
function paneHeaderOf(t, parts) {
  const header = createPaneHeader({ paneId: 'w2:p4', title: 'web · deploy', folder: 'D:\\web', status: 'unknown', ...bare(), going: window.document.createElement('span'), ...parts }, page.overlays);
  t.after(header.dispose);
  return header;
}

// On a narrow screen the buttons used less there fold into the view menu, as its first group — the words of what they do
// beside them, as the view buttons have — and come back to their places, in their order, once the screen is wide; one of
// them pressed in the menu puts the menu away, as what it opens takes the screen
test('sessionHeader_Should_FoldLessUsedButtonsIntoViewMenu_OnNarrowScreen_AndBackOnWide', (t) => {
  /** @param {string} name */
  const button = (name) => {
    const made = window.document.createElement('button');
    made.dataset.name = name;
    return made;
  };
  /** @param {HTMLElement[]} buttons */
  const group = (...buttons) => {
    const made = window.document.createElement('span');
    made.append(...buttons);
    return made;
  };
  const outline = button('outline');
  const history = button('history');
  const changes = button('changes');
  const files = button('files');
  const herdr = button('herdr');
  const keep = button('keep');
  const vscode = button('vscode');
  const activity = button('activity');
  const header = headerOf(t, { navigation: [group(outline, history, changes, files), group(herdr, keep, vscode)], folds: [history, changes, herdr, vscode], tools: [group(activity)] });
  const shown = () => {
    const all = [...header.element.querySelectorAll('button[data-name]')].filter((one) => one instanceof window.HTMLElement);
    return { row: all.filter((one) => one.closest('.head-tools') === null).map((one) => one.dataset.name), menu: all.filter((one) => one.closest('.head-tools') !== null).map((one) => one.dataset.name) };
  };
  /** @param {boolean} narrow */
  const make = (narrow) => {
    screen.narrow = narrow;
    for (const listener of [...screenListeners]) listener({ matches: narrow });
  };

  const wide = shown();
  make(true);
  const narrow = shown();
  header.element.querySelector('.head-more')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  history.click();
  const menuOpen = header.element.querySelector('.head-tools.open') !== null;
  make(false);

  assert.deepEqual(
    { wide, narrow, menuOpen, wideAgain: shown() },
    {
      wide: { row: ['outline', 'history', 'changes', 'files', 'herdr', 'keep', 'vscode'], menu: ['activity'] },
      narrow: { row: ['outline', 'files', 'keep'], menu: ['history', 'changes', 'herdr', 'vscode', 'activity'] },
      menuOpen: false,
      wideAgain: { row: ['outline', 'history', 'changes', 'files', 'herdr', 'keep', 'vscode'], menu: ['activity'] },
    },
  );
});

test('sessionHeader_Should_ShowGptModelAndItsReportedContextWindow', (t) => {
  const header = headerOf(t);

  header.onMeta({ title: 'Fix checkout', model: 'gpt-6-sol', contextTokens: 420_000, contextWindow: 1_050_000, effort: 'high' });

  assert.equal(window.document.title, 'Fix checkout — Agent Lampboard');
  assert.match(header.element.querySelector('.fact-model')?.textContent ?? '', /gpt-6-sol/);
  assert.equal(header.element.querySelector('.fact-context')?.textContent, '420k/1.05M');
  assert.equal(header.element.querySelector('.fact-context')?.getAttribute('data-level'), 'calm');

  header.onMeta({ model: 'gpt-6-sol', contextTokens: 0, contextWindow: 1_050_000 });
  assert.equal(header.element.querySelector('.fact-context')?.getAttribute('title'), 'Context: 0 of 1.05M — 1.05M left');
});

test('The context among the facts of a session leads to what it consists of, before the first answer too, the details staying closed', (t) => {
  let opened = 0;
  const header = headerOf(t, { openHarness: () => void (opened += 1) });
  const details = header.element.querySelector('.head-details');
  assert.ok(details instanceof window.HTMLElement);
  const press = () => {
    const context = header.element.querySelector('.head-facts .fact-context');
    page.press(context);
    return [context?.tagName, context?.textContent, context?.getAttribute('data-level')];
  };

  const before = press();
  header.onMeta({ model: 'gpt-6-sol', contextTokens: 420_000, contextWindow: 1_050_000 });
  const after = press();

  assert.deepEqual([before, after], [['BUTTON', 'Context', null], ['BUTTON', '420k/1.05M', 'calm']]);
  assert.deepEqual([opened, details.hidden], [2, true]);
});

// The session's id is in view at a glance — its first eight characters, as a commit's short hash — and in full in the
// details
test('sessionHeader_Should_ShowSessionId_ShortAmongFacts_InFullInDetails', (t) => {
  const header = headerOf(t);

  assert.equal(header.element.querySelector('.head-facts .fact-session')?.textContent, '675eea90');
  assert.match(header.element.querySelector('.head-details')?.textContent ?? '', /675eea90-5475-430f-ad4a-86e0de5c27cb/);
});

// Rows the page adds to the details — what the session can be asked to do there, such as restarting it — stay at
// their end, the same, as the details are drawn anew with the session's facts
test('sessionHeader_Should_KeepRowsOfThePagesOwnInDetails_AsTheyAreDrawnAnew', (t) => {
  const row = window.document.createElement('div');
  const header = headerOf(t, { details: [row] });
  const last = () => header.element.querySelector('.head-details')?.lastElementChild;

  const first = last() === row;
  header.onMeta({ model: 'claude-opus-5-5', costUsd: 1.5 });

  assert.deepEqual([first, last() === row], [true, true]);
});

// The id is copied in full from the details — for `claude --resume`, or to name the session elsewhere
test('sessionHeader_Should_CopyWholeSessionId_FromDetails', async (t) => {
  /** @type {string[]} */
  const copied = [];
  Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (/** @type {string} */ text) => void copied.push(text) }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis.navigator, 'clipboard'));
  const header = headerOf(t);

  const copy = header.element.querySelector('.head-details button[aria-label="Copy the session id"]');
  assert.ok(copy instanceof window.HTMLButtonElement);
  copy.click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(copied, ['675eea90-5475-430f-ad4a-86e0de5c27cb']);
});

// The folder is copied whole from the details, beside it — a session's and a terminal's alike
test('headers_Should_CopyWholeFolder_FromDetails', async (t) => {
  /** @type {string[]} */
  const copied = [];
  Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (/** @type {string} */ text) => void copied.push(text) }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis.navigator, 'clipboard'));
  const session = headerOf(t, { place: { title: undefined, cwd: 'D:/dev/shop' } });
  const pane = paneHeaderOf(t, { folder: 'D:\\web\\api' });

  for (const header of [session, pane]) {
    const copy = header.element.querySelector('.head-details button[aria-label="Copy the folder"]');
    assert.ok(copy instanceof window.HTMLButtonElement, 'no copy beside the folder');
    copy.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  assert.deepEqual(copied, ['D:/dev/shop', 'D:\\web\\api']);
});

// Beside the id, a reference to the session naming its agent is copied — for a session of another agent to be told of
// it: "claude code <id>", "codex <id>", "agy <id>"
test('sessionHeader_Should_CopyReferenceNamingSessionsAgent_FromDetails', async (t) => {
  /** @type {string[]} */
  const copied = [];
  Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (/** @type {string} */ text) => void copied.push(text) }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis.navigator, 'clipboard'));
  /** @type {readonly import('../public/model/composer.js').Agent[]} */
  const agents = ['claude', 'codex', 'agy'];

  for (const agent of agents) {
    const header = headerOf(t, { agent });
    const copy = header.element.querySelector('.head-details button[aria-label="Copy a reference to this session for another agent"]');
    assert.ok(copy instanceof window.HTMLButtonElement, `no reference button for ${agent}`);
    copy.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  assert.deepEqual(copied, ['claude code 675eea90-5475-430f-ad4a-86e0de5c27cb', 'codex 675eea90-5475-430f-ad4a-86e0de5c27cb', 'agy 675eea90-5475-430f-ad4a-86e0de5c27cb']);
});

// The view buttons used rarely — the theme, the agents' lamps — stand behind ⋯ even on a wide screen, as the last group
// of its menu, ⋯ at the end of the row; the others stay in the row
test('sessionHeader_Should_KeepRarelyUsedToolsBehindMenu_EvenOnWideScreen', (t) => {
  screen.narrow = false;
  /** @param {string} name */
  const button = (name) => Object.assign(window.document.createElement('button'), { className: 'icon-button', textContent: name });
  const activity = window.document.createElement('span');
  activity.append(button('activity'));
  const header = headerOf(t, { tools: [activity], rare: [button('lamps'), button('theme')] });
  const actions = header.element.querySelector('.head-actions');
  assert.ok(actions instanceof window.HTMLElement);

  header.element.querySelector('.head-more')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    {
      rare: [...header.element.querySelectorAll('.head-tools > .head-rare:last-child button')].map((one) => one.textContent),
      last: actions.lastElementChild?.classList.contains('head-more'),
      open: header.element.querySelector('.head-tools.open') !== null,
    },
    { rare: ['lamps', 'theme'], last: true, open: true },
  );
});

// A button used rarely that opens something elsewhere — VS Code, another window — stands behind ⋯ too, first in its last
// group; pressed, it puts the menu away, as a setting pressed there does not
test('sessionHeader_Should_PutMenuAway_WhenRareButtonOpeningElsewhereIsPressed', (t) => {
  screen.narrow = false;
  /** @param {string} name */
  const button = (name) => Object.assign(window.document.createElement('button'), { className: 'icon-button', textContent: name });
  const vscode = button('vscode');
  const theme = button('theme');
  const header = headerOf(t, { rare: [theme], rareOpeners: [vscode] });
  const open = () => header.element.querySelector('.head-tools.open') !== null;
  const more = () => header.element.querySelector('.head-more')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  more();
  theme.click();
  const afterSetting = open();
  vscode.click();

  assert.deepEqual(
    { rare: [...header.element.querySelectorAll('.head-rare button')].map((one) => one.textContent), afterSetting, afterOpener: open() },
    { rare: ['vscode', 'theme'], afterSetting: true, afterOpener: false },
  );
});

// Escape puts the view menu away, and the agent at work goes on; so does a press outside, but not one on a setting in it
// What the button opens takes the cursor and gives it back: to a button in a menu put away it could not
test('The view menu is put away, the cursor at its button, as one of its buttons opens something', (t) => {
  const opener = window.document.createElement('button');
  /** @type {Element | null} */
  let cursorThen = null;
  opener.addEventListener('click', () => (cursorThen = window.document.activeElement));
  const header = headerOf(t, { rareOpeners: [opener] });
  window.document.body.append(header.element);
  t.after(() => header.element.remove());
  const more = header.element.querySelector('.head-more');

  page.press(more);
  page.press(opener);

  assert.ok(more !== null && cursorThen === more);
});

test('Escape or a press outside closes the view menu, the agent going on', (t) => {
  screen.narrow = false;
  const theme = Object.assign(window.document.createElement('button'), { textContent: 'theme' });
  const header = headerOf(t, { rare: [theme] });
  window.document.body.append(header.element);
  t.after(() => header.element.remove());
  const more = header.element.querySelector('.head-more');
  const now = () => ({ open: header.element.querySelector('.head-tools.open') !== null, told: more?.getAttribute('aria-expanded'), agentStopped: page.agentStopped() });

  page.press(more);
  page.press(theme);
  const opened = now();
  page.escape();
  const escaped = now();
  page.press(more);
  page.press(window.document.body);

  assert.deepEqual(
    { opened, escaped, pressed: now() },
    { opened: { open: true, told: 'true', agentStopped: 0 }, escaped: { open: false, told: 'false', agentStopped: 0 }, pressed: { open: false, told: 'false', agentStopped: 0 } },
  );
});

// The session wrote something — a checkout among it, maybe: the header asks for the branch at once, not at its time
test('The branch is asked for as the session is opened, and again as its turn begins or ends', async (t) => {
  let asked = 0;
  const header = headerOf(t, { currentBranch: async () => ((asked += 1), 'main') });
  const settled = () => new Promise((resolve) => setTimeout(resolve, 10));
  await settled();
  /** @type {number[]} */
  const times = [];

  for (const status of /** @type {const} */ (['idle', 'idle', 'working', 'idle'])) {
    header.onStatus(status);
    await settled();
    times.push(asked);
  }

  assert.deepEqual(times, [1, 1, 2, 3]);
});

test('The branch is asked for at once in the folder a session has moved to, and not for a title alone', async (t) => {
  let asked = 0;
  const header = headerOf(t, { place: { title: 'Fix checkout', cwd: 'D:/dev/shop' }, currentBranch: async () => ((asked += 1), 'main') });
  const settled = () => new Promise((resolve) => setTimeout(resolve, 10));
  await settled();
  /** @type {number[]} */
  const times = [asked];

  for (const place of [{ title: 'Fix the checkout', cwd: 'D:/dev/shop' }, { title: 'Fix the checkout', cwd: 'D:/dev/api' }]) {
    header.showPlace(place);
    await settled();
    times.push(asked);
  }

  assert.deepEqual([times, header.element.querySelector('.title')?.textContent], [[1, 1, 2], 'Fix the checkout']);
});

// Over a pane's terminal the header shows its name, folder, git branch and agent status — hiding status for a plain
// shell, poking for the branch once the folder becomes known or changes — keeps custom detail rows at the end, and
// folds navigation buttons into the view menu on a narrow screen just as a session's header does
test('paneHeader_Should_ShowTitleFolderBranchStatusAndDetails_AndFoldToolsOnNarrowScreen', async (t) => {
  screen.narrow = false;
  /** @param {string} name */
  const button = (name) => {
    const made = window.document.createElement('button');
    made.dataset.name = name;
    return made;
  };
  const history = button('history');
  const files = button('files');
  const vscode = button('vscode');
  const nav = window.document.createElement('span');
  nav.append(history, files);
  const systemRow = window.document.createElement('div');
  let branch = /** @type {string | undefined} */ (undefined);
  let branchCalls = 0;
  const header = paneHeaderOf(t, {
    paneId: 'w2:p1',
    title: 'w2:p1',
    folder: undefined,
    currentBranch: async () => {
      branchCalls += 1;
      return branch;
    },
    navigation: [nav],
    folds: [history],
    rareOpeners: [vscode],
    details: [systemRow],
  });
  await new Promise((resolve) => setTimeout(resolve, 10));

  const statusEl = header.element.querySelector('.status');
  assert.ok(statusEl instanceof window.HTMLElement);
  const initial = {
    title: header.element.querySelector('.title')?.textContent,
    statusHidden: statusEl.hidden,
    facts: header.element.querySelector('.head-facts')?.textContent,
    branchCalls,
  };

  branch = 'feat/terminal-head';
  header.update({ title: 'web · shell', folder: 'D:\\dev\\shop', status: 'working' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const afterUpdate = {
    title: header.element.querySelector('.title')?.textContent,
    docTitle: window.document.title,
    statusHidden: statusEl.hidden,
    statusKind: statusEl.dataset.status,
    folderChip: header.element.querySelector('.fact-folder')?.textContent,
    branchChip: header.element.querySelector('.fact-branch')?.textContent,
    branchCalls,
    detailsLastIsSystem: header.element.querySelector('.head-details')?.lastElementChild === systemRow,
    detailsHasPane: (header.element.querySelector('.head-details')?.textContent ?? '').includes('w2:p1'),
  };

  header.update({ title: 'web · shell', folder: 'D:\\dev\\shop', status: 'done' });
  const whenDone = { statusHidden: statusEl.hidden, statusKind: statusEl.dataset.status, branchCalls };

  screen.narrow = true;
  for (const listener of [...screenListeners]) listener({ matches: true });
  const foldedInMenu = history.closest('.head-tools') !== null && files.closest('.head-tools') === null;
  screen.narrow = false;
  for (const listener of [...screenListeners]) listener({ matches: false });

  assert.deepEqual(
    { initial, afterUpdate, whenDone, foldedInMenu },
    {
      initial: { title: 'w2:p1', statusHidden: true, facts: 'w2:p1', branchCalls: 1 },
      afterUpdate: {
        title: 'web · shell',
        docTitle: 'web · shell — Agent Lampboard',
        statusHidden: false,
        statusKind: 'working',
        folderChip: 'shop',
        branchChip: 'feat/terminal-head',
        branchCalls: 2,
        detailsLastIsSystem: true,
        detailsHasPane: true,
      },
      whenDone: { statusHidden: false, statusKind: 'idle', branchCalls: 2 },
      foldedInMenu: true,
    },
  );
});

// Over a terminal the header keeps what the page gives it to go on — Continue, for a tab with nothing running in it —
// in the line of its facts, after them, as its facts are drawn anew
test('paneHeader_Should_KeepContinueInLineOfItsFacts', (t) => {
  const going = window.document.createElement('span');
  const header = paneHeaderOf(t, { going });
  const last = () => header.element.querySelector('.head-facts')?.lastElementChild === going;

  const drawn = last();
  header.update({ title: 'web · deploy', folder: 'D:\\web\\api', status: 'unknown' });

  assert.deepEqual({ drawn, drawnAgain: last() }, { drawn: true, drawnAgain: true });
});

/** The session of the headers here in a tab of herdr, run by an agent. @param {'claude' | 'codex' | 'agy'} agent @returns {import('../public/model/herdr.js').HerdrLayout} */
const runBy = (agent) => {
  const pane = { id: 'w2:p1', agent, status: /** @type {const} */ ('idle'), title: undefined, session: '675eea90-5475-430f-ad4a-86e0de5c27cb', size: undefined, activity: undefined };
  const tab = { id: 'w2:t1', number: 1, label: 'shop', status: /** @type {const} */ ('idle'), panes: [pane] };
  return { herdr: true, workspaces: [{ id: 'w2', number: 1, label: 'web', status: 'idle', activeTab: 'w2:t1', tabs: [tab] }] };
};

// The choice stands in the place of the name, and what opens at a press on it lies in the header, never clipped by the line of
// the facts. The press opens no details, and puts away those that are open: on a phone they would lie over each other
test('While its agent runs in herdr the model among the facts of a session can be chosen, a press on it leaving the details closed', (t) => {
  const header = headerOf(t, { agent: 'agy' });
  const details = header.element.querySelector('.head-details');
  assert.ok(details instanceof window.HTMLElement);
  const models = () => [...header.element.querySelectorAll('.head-facts .fact-model')].map((model) => `${model.tagName} ${model.textContent}`);
  const press = (/** @type {string} */ selector) => page.press(header.element.querySelector(`.head-facts ${selector}`));
  header.onMeta({ model: 'Gemini 4 Neon', effort: 'high' });
  const named = models();

  header.showRunning(runBy('agy'));
  const chosen = models();
  press('.fact-session');
  const opened = !details.hidden;
  press('.fact-model');
  const open = header.element.querySelector(':scope > .agy-model-popover:not([hidden])') !== null;
  header.dispose();

  assert.deepEqual([named, chosen], [['SPAN Gemini 4 Neonhigh'], ['BUTTON Gemini 4 Neonhigh']]);
  assert.deepEqual([opened, details.hidden, open], [true, true, true]);
  assert.equal(header.element.querySelector('.agy-model-popover:not([hidden])'), null, 'let go of, it is open still');
});

test('The view menu goes as the models are opened, for them to be seen', (t) => {
  const header = headerOf(t, { agent: 'agy' });
  header.showRunning(runBy('agy'));
  const isMenuOpen = () => header.element.querySelector('.head-tools.open') !== null;
  header.element.querySelector('.head-more')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const before = isMenuOpen();

  // by the keyboard: a press outside the menu closes it by itself
  header.element.querySelector('.fact-model')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual([before, isMenuOpen()], [true, false]);
});
