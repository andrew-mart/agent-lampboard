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

/**
 * A session's header, with no folder or branch known yet and nothing around it.
 * @param {string} sessionId
 * @param {import('../public/model/composer.js').Agent} [agent]
 */
const headerOf = (sessionId, agent = 'claude') => createSessionHeader({ sessionId, agent, place: undefined, currentBranch: async () => undefined, tables: { value: () => 'default', choose: () => undefined }, leading: window.document.createElement('div'), navigation: [], folds: [], tools: [], rare: [], rareOpeners: [], details: [] }, page.overlays);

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
  const header = createSessionHeader({ agent: 'claude', sessionId: '0d3f9a2c-1b7e-4c55-9e0a-6f2d8b41c7e3', place: undefined, currentBranch: async () => undefined, tables: { value: () => 'default', choose: () => undefined }, leading: window.document.createElement('div'), navigation: [group(outline, history, changes, files), group(herdr, keep, vscode)], folds: [history, changes, herdr, vscode], tools: [group(activity)], rare: [], rareOpeners: [], details: [] }, page.overlays);
  t.after(header.dispose);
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
  const header = headerOf('0d3f9a2c-1b7e-4c55-9e0a-6f2d8b41c7e3');
  t.after(header.dispose);

  header.onMeta({ title: 'Fix checkout', model: 'gpt-6-sol', contextTokens: 420_000, contextWindow: 1_050_000, effort: 'high' });

  assert.equal(window.document.title, 'Fix checkout — Agent Lampboard');
  assert.match(header.element.querySelector('.fact-model')?.textContent ?? '', /gpt-6-sol/);
  assert.equal(header.element.querySelector('.fact-context')?.textContent, '420k/1.05M');
  assert.equal(header.element.querySelector('.fact-context')?.getAttribute('data-level'), 'calm');

  header.onMeta({ model: 'gpt-6-sol', contextTokens: 0, contextWindow: 1_050_000 });
  assert.equal(header.element.querySelector('.fact-context')?.getAttribute('title'), 'Context: 0 of 1.05M — 1.05M left');
});

// The session's id is in view at a glance — its first eight characters, as a commit's short hash — and in full in the
// details
test('sessionHeader_Should_ShowSessionId_ShortAmongFacts_InFullInDetails', (t) => {
  const header = headerOf('675eea90-5475-430f-ad4a-86e0de5c27cb');
  t.after(header.dispose);

  assert.equal(header.element.querySelector('.head-facts .fact-session')?.textContent, '675eea90');
  assert.match(header.element.querySelector('.head-details')?.textContent ?? '', /675eea90-5475-430f-ad4a-86e0de5c27cb/);
});

// Rows the page adds to the details — what the session can be asked to do there, such as restarting it — stay at
// their end, the same, as the details are drawn anew with the session's facts
test('sessionHeader_Should_KeepRowsOfThePagesOwnInDetails_AsTheyAreDrawnAnew', (t) => {
  const row = window.document.createElement('div');
  const header = createSessionHeader({ agent: 'claude', sessionId: '675eea90-5475-430f-ad4a-86e0de5c27cb', place: undefined, currentBranch: async () => undefined, tables: { value: () => 'default', choose: () => undefined }, leading: window.document.createElement('div'), navigation: [], folds: [], tools: [], rare: [], rareOpeners: [], details: [row] }, page.overlays);
  t.after(header.dispose);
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
  const header = headerOf('675eea90-5475-430f-ad4a-86e0de5c27cb');
  t.after(header.dispose);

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
  const session = createSessionHeader({ agent: 'claude', sessionId: '675eea90-5475-430f-ad4a-86e0de5c27cb', place: { title: undefined, cwd: 'D:/dev/shop' }, currentBranch: async () => undefined, tables: { value: () => 'default', choose: () => undefined }, leading: window.document.createElement('div'), navigation: [], folds: [], tools: [], rare: [], rareOpeners: [], details: [] }, page.overlays);
  t.after(session.dispose);
  const pane = createPaneHeader({ paneId: 'w2:p4', title: 'web · deploy', folder: 'D:\\web\\api', status: 'unknown', currentBranch: async () => undefined, leading: window.document.createElement('div'), navigation: [], folds: [], tools: [], rare: [], rareOpeners: [], details: [], going: window.document.createElement('span') }, page.overlays);
  t.after(pane.dispose);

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
    const header = headerOf('675eea90-5475-430f-ad4a-86e0de5c27cb', agent);
    t.after(header.dispose);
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
  const header = createSessionHeader({ agent: 'claude', sessionId: '0d3f9a2c-1b7e-4c55-9e0a-6f2d8b41c7e3', place: undefined, currentBranch: async () => undefined, tables: { value: () => 'default', choose: () => undefined }, leading: window.document.createElement('div'), navigation: [], folds: [], tools: [activity], rare: [button('lamps'), button('theme')], rareOpeners: [], details: [] }, page.overlays);
  t.after(header.dispose);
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
  const header = createSessionHeader({ agent: 'claude', sessionId: '0d3f9a2c-1b7e-4c55-9e0a-6f2d8b41c7e3', place: undefined, currentBranch: async () => undefined, tables: { value: () => 'default', choose: () => undefined }, leading: window.document.createElement('div'), navigation: [], folds: [], tools: [], rare: [theme], rareOpeners: [vscode], details: [] }, page.overlays);
  t.after(header.dispose);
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
test('Escape or a press outside closes the view menu, the agent going on', (t) => {
  screen.narrow = false;
  const theme = Object.assign(window.document.createElement('button'), { textContent: 'theme' });
  const header = createSessionHeader(
    {
      agent: 'claude',
      sessionId: '0d3f9a2c-1b7e-4c55-9e0a-6f2d8b41c7e3',
      place: undefined,
      currentBranch: async () => undefined,
      tables: { value: () => 'default', choose: () => undefined },
      leading: window.document.createElement('div'),
      navigation: [],
      folds: [],
      tools: [],
      rare: [theme],
      rareOpeners: [],
      details: [],
    },
    page.overlays,
  );
  window.document.body.append(header.element);
  t.after(() => {
    header.dispose();
    header.element.remove();
  });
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
test('sessionHeader_Should_AskForTheBranchAtOnce_WhenPoked', async () => {
  let asked = 0;
  const header = createSessionHeader({ agent: 'claude', sessionId: '3f2c9a50-1111-4222-8333-944455556666', place: undefined, currentBranch: async () => (asked++, 'main'), tables: { value: () => 'default', choose: () => undefined }, leading: window.document.createElement('div'), navigation: [], folds: [], tools: [], rare: [], rareOpeners: [], details: [] }, page.overlays);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const atStart = asked;

  header.pokeBranch();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const poked = asked;
  header.dispose();

  assert.deepEqual({ atStart, poked }, { atStart: 1, poked: 2 });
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
  const header = createPaneHeader({
    paneId: 'w2:p1',
    title: 'w2:p1',
    folder: undefined,
    status: 'unknown',
    currentBranch: async () => {
      branchCalls += 1;
      return branch;
    },
    leading: window.document.createElement('div'),
    navigation: [nav],
    folds: [history],
    tools: [],
    rare: [],
    rareOpeners: [vscode],
    details: [systemRow],
    going: window.document.createElement('span'),
  }, page.overlays);
  t.after(header.dispose);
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
  const header = createPaneHeader({
    paneId: 'w2:p4',
    title: 'web · deploy',
    folder: 'D:\\web',
    status: 'unknown',
    currentBranch: async () => undefined,
    leading: window.document.createElement('div'),
    navigation: [],
    folds: [],
    tools: [],
    rare: [],
    rareOpeners: [],
    details: [],
    going,
  }, page.overlays);
  t.after(header.dispose);
  const last = () => header.element.querySelector('.head-facts')?.lastElementChild === going;

  const drawn = last();
  header.update({ title: 'web · deploy', folder: 'D:\\web\\api', status: 'unknown' });

  assert.deepEqual({ drawn, drawnAgain: last() }, { drawn: true, drawnAgain: true });
});

// When a session provides an interactive model picker (agy), its trigger replaces the read-only model chip in the
// facts bar while active — without opening details on click — and its popover mounts directly in the header so it is
// never clipped by the facts bar
test('sessionHeader_Should_MountInteractiveModelTriggerInFactsSlot_WithoutTogglingDetails', (t) => {
  const trigger = window.document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'fact fact-model fact-model-pick';
  trigger.textContent = 'Gemini 4 Neon';
  trigger.hidden = true;
  let triggerClicks = 0;
  trigger.addEventListener('click', () => {
    triggerClicks += 1;
  });
  const panel = window.document.createElement('div');
  panel.className = 'agy-model-popover';
  panel.hidden = true;

  const header = createSessionHeader({
    sessionId: '675eea90-5475-430f-ad4a-86e0de5c27cb',
    agent: 'agy',
    place: undefined,
    currentBranch: async () => undefined,
    tables: { value: () => 'default', choose: () => undefined },
    leading: window.document.createElement('div'),
    navigation: [],
    folds: [],
    tools: [],
    rare: [],
    rareOpeners: [],
    details: [],
    modelControl: { trigger, panel },
  }, page.overlays);
  t.after(header.dispose);

  header.onMeta({ model: 'Gemini 4 Neon', effort: 'high' });
  const whileHidden = {
    modelChips: header.element.querySelectorAll('.head-facts .fact-model').length,
    isSpan: header.element.querySelector('.head-facts .fact-model')?.tagName === 'SPAN',
  };

  trigger.hidden = false;
  header.refresh();
  const detailsEl = header.element.querySelector('.head-details');
  assert.ok(detailsEl instanceof window.HTMLElement);

  // Clicking the interactive model chip fires its own click without expanding details
  trigger.click();
  const afterTriggerClick = {
    modelChips: header.element.querySelectorAll('.head-facts .fact-model').length,
    triggerInFacts: header.element.querySelector('.head-facts .fact-model') === trigger,
    panelParentIsHeader: panel.parentElement === header.element,
    triggerClicks,
    detailsOpen: !detailsEl.hidden,
  };

  // Clicking another fact chip opens details, and closeDetails folds it back
  header.element.querySelector('.head-facts .fact-session')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const afterOtherFactClick = !detailsEl.hidden;
  header.closeDetails();
  const afterCloseDetails = !detailsEl.hidden;

  assert.deepEqual(
    { whileHidden, afterTriggerClick, afterOtherFactClick, afterCloseDetails },
    {
      whileHidden: { modelChips: 1, isSpan: true },
      afterTriggerClick: {
        modelChips: 1,
        triggerInFacts: true,
        panelParentIsHeader: true,
        triggerClicks: 1,
        detailsOpen: false,
      },
      afterOtherFactClick: true,
      afterCloseDetails: false,
    },
  );
});

/**
 * The computer's power buttons in a menu, with the browser's dialogs and requests in the test's hands.
 * @param {import('node:test').TestContext} t
 * @param {Partial<import('../public/model/machine.js').Machine>} offered
 * @param {() => Promise<Response>} answer
 */
async function powerMenu(t, offered, answer) {
  const { powerButtons } = await import('../public/view/session-header.js');
  const viewer = { instance: 'current', port: 7788, editor: false, vscode: false, separator: /** @type {const} */ ('/'), browse: [], computers: [] };
  const menu = window.document.createElement('div');
  menu.append(powerButtons(Promise.resolve({ ...viewer, ...offered })));
  /** @type {unknown[]} */
  const requests = [];
  /** @type {string[]} */
  const alerts = [];
  const { confirm, alert } = window;
  const { fetch } = globalThis;
  t.after(() => { globalThis.fetch = fetch; Object.assign(window, { confirm, alert }); });
  globalThis.fetch = async (url, init) => {
    requests.push([url, init?.method, new Headers(init?.headers).get('X-Viewer'), JSON.parse(String(init?.body))]);
    return answer();
  };
  window.alert = (text) => void alerts.push(String(text));
  await settled();
  return { requests, alerts, buttons: [...menu.querySelectorAll('button')], menu };
}

/** Lets what the page started on its own come to its end. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('The menu offers only what the viewer may do with its computer', async (t) => {
  const answer = async () => new Response('{"ok":true}');
  const labels = async (/** @type {Partial<import('../public/model/machine.js').Machine>} */ offered) => (await powerMenu(t, offered, answer)).buttons.map((one) => one.textContent);
  assert.deepEqual(await labels({ sleep: 'Desk', hibernate: 'Desk' }), ['Put Desk to sleep…', 'Hibernate Desk…']);
  assert.deepEqual(await labels({ hibernate: 'Desk' }), ['Hibernate Desk…']);
  assert.equal((await powerMenu(t, {}, answer)).menu.childElementCount, 0);
});

for (const [index, action] of ['sleep', 'hibernate'].entries()) {
  test(`The menu asks before the single request to ${action}`, async (t) => {
    const { buttons, requests } = await powerMenu(t, { sleep: 'Desk', hibernate: 'Desk' }, async () => new Response('{"ok":true}'));
    window.confirm = () => false;
    buttons[index]?.click();
    assert.deepEqual(requests, []);
    window.confirm = (text) => String(text).includes('Desk');
    buttons[index]?.click();
    buttons[index]?.click();
    assert.deepEqual(requests, [[`/api/${action}`, 'POST', '1', { instance: 'current', confirm: true }]]);
  });
}

// A computer that fell asleep takes the connection with it: the request then ends in nothing, or in the gateway's error page
test('The menu tells only of a computer that stayed awake, not of the connection lost with one that fell asleep', async (t) => {
  /** @type {readonly (readonly [string, () => Promise<Response>, number])[]} */
  const ends = [
    ['refused', async () => new Response('{"ok":false}', { status: 503 }), 1],
    ['connection lost', async () => { throw new TypeError('Failed to fetch'); }, 0],
    ['gateway timeout', async () => new Response('<h1>A timeout occurred</h1>', { status: 524 }), 0],
    ['woken up', async () => new Response('{"ok":true}'), 0],
  ];
  for (const [name, answer, told] of ends) {
    const { buttons, alerts } = await powerMenu(t, { sleep: 'Desk' }, answer);
    window.confirm = () => true;
    buttons[0]?.click();
    await settled();
    assert.equal(alerts.length, told, name);
    assert.equal(buttons[0]?.disabled, false, name);
  }
});
