import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createHerdrSidebar, createTabBar } = await import('../public/view/herdr-panel.js');
const { icon } = await import('../public/view/icons.js');
const { workspaceIcons } = await import('../public/model/tab-icon.js');
const { markHiddenGroups } = await import('../public/model/group-filter.js');
const { withTabLampsOff } = await import('../public/model/lamps.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);
beforeEach(() => window.document.body.replaceChildren());
// jsdom lays nothing out, so it has no scrolling; the tab bar scrolls the open tab into view
window.HTMLElement.prototype.scrollIntoView = () => undefined;
// nor media queries; the icon picker paints every emoji in the page's theme as it opens
window.matchMedia = () => /** @type {MediaQueryList} */ (/** @type {unknown} */ ({ matches: false }));

/**
 * @param {Partial<import('../public/model/herdr.js').HerdrPane> & { id: string }} pane
 * @returns {import('../public/model/herdr.js').HerdrPane}
 */
const paneOf = (pane) => ({ agent: 'claude', status: 'idle', title: undefined, session: undefined, size: undefined, activity: undefined, ...pane });

/** The workspace web: a tab left unnamed (herdr names it by its number), a named one with Codex, one with no title yet. */
const web = {
  id: 'w2',
  number: 2,
  label: 'web',
  status: /** @type {const} */ ('idle'),
  activeTab: 'w2:t1',
  tabs: [
    { id: 'w2:t1', number: 1, label: '1', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p1', title: 'Fix the flaky checkout test', session: 's1', activity: 5 })] },
    { id: 'w2:t2', number: 2, label: 'node-24', status: /** @type {const} */ ('working'), panes: [paneOf({ id: 'w2:p2', agent: 'codex', title: 'Upgrade to Node 24', activity: 9 })] },
    { id: 'w2:t3', number: 3, label: 'notes', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p3', session: 's3', activity: 1 })] },
  ],
};

/** A sidebar nobody opens a workspace from. @type {import('../public/view/herdr-panel.js').SidebarActions} */
const noActions = { createWorkspace: async () => ({ ok: false, error: 'failed' }), open: () => undefined, folders: () => [], foldersThere: async (folders) => folders, foldersOnDisk: async () => [], separator: () => '/', renameWorkspace: async () => ({ ok: false, error: 'failed' }), closeWorkspace: async () => ({ ok: false, error: 'failed' }), hideWorkspace: async () => ({ ok: false, error: 'failed' }), showWorkspace: async () => ({ ok: false, error: 'failed' }), setWorkspaceIcon: async () => ({ ok: false, error: 'failed' }), iconTags: async () => ({}), renameTab: async () => ({ ok: false, error: 'failed' }), closeTab: async () => ({ ok: false, error: 'failed' }), hidePane: async () => ({ ok: false, error: 'failed' }), showHidden: async () => ({ ok: false, error: 'failed' }), keptLit: () => false, keepLit: () => undefined, sessionOrder: { value: () => 'lamps', choose: () => undefined }, groupsShown: { value: () => ({ kind: 'all' }), choose: () => undefined }, recentIcons: () => [], recentTabs: () => [], moveToWorkspace: async () => ({ ok: false, error: 'failed' }), moveWorkspace: async () => ({ ok: false, error: 'failed' }), groupWorkspace: async () => ({ ok: false, error: 'failed' }), renameGroup: async () => ({ ok: false, error: 'failed' }), moveGroup: async () => ({ ok: false, error: 'failed' }), elementAt: () => undefined };

test('tabBar_Should_OfferSeparateGptStartOnlyWhenConfigured', async () => {
  const { bar, asked, click } = barAboveSession();
  click('.herdr-tab-new');
  assert.equal(bar.element.querySelector('.herdr-tab-new-gpt'), null);
  click('.herdr-tab-new-cancel');
  bar.render({ herdr: true, claudeGpt: true, workspaces: [web] }, { kind: 'session', id: 's1' }, new Map());
  click('.herdr-tab-new');
  const gpt = bar.element.querySelector('.herdr-tab-new-gpt');
  assert.ok(gpt instanceof window.HTMLButtonElement);
  assert.equal(gpt.querySelector('svg[role="img"]')?.getAttribute('aria-label'), 'Claude GPT');
  gpt.click();
  await settled();

  assert.deepEqual(asked, [['create', 'w2:t1', 'claude-gpt', undefined], ['open', '#/pane/w2:p9']]);
});

test('herdrSidebar_Should_StartWorkspaceWithGpt_WhenConfigured', async () => {
  const element = window.document.createElement('div');
  /** @type {import('../public/model/herdr.js').TabStart[]} */
  const started = [];
  const sidebar = createHerdrSidebar(element, { ...noActions, createWorkspace: async (label, folder, start) => { started.push(start); return { ok: true, target: '#/pane/w5:p1' }; } }, page.overlays);
  sidebar.render({ herdr: true, claudeGpt: true, workspaces: [web] }, undefined, '', new Map());
  sidebar.newButton.click();
  const gpt = element.querySelector('.herdr-new-gpt');
  assert.ok(gpt instanceof window.HTMLButtonElement);
  gpt.click();
  await settled();
  assert.deepEqual(started, ['claude-gpt']);
});
// A new tab, a new workspace, may start agy only where the viewer tells it has run: its button there, drawn with its mark
test('tabBar_And_herdrSidebar_Should_OfferAgyStart_OnlyWhereAgyIs', async () => {
  const { bar, asked, click } = barAboveSession();
  click('.herdr-tab-new');
  const before = bar.element.querySelector('.herdr-tab-new-agy');
  click('.herdr-tab-new-cancel');
  bar.render({ herdr: true, agy: true, workspaces: [web] }, { kind: 'session', id: 's1' }, new Map());
  click('.herdr-tab-new');
  const agy = bar.element.querySelector('.herdr-tab-new-agy');
  const mark = agy?.querySelector('svg[role="img"]')?.getAttribute('aria-label');
  if (agy instanceof window.HTMLButtonElement) agy.click();
  const element = window.document.createElement('div');
  /** @type {import('../public/model/herdr.js').TabStart[]} */
  const started = [];
  const sidebar = createHerdrSidebar(element, { ...noActions, createWorkspace: async (label, folder, start) => { started.push(start); return { ok: true, target: '#/pane/w5:p1' }; } }, page.overlays);
  sidebar.render({ herdr: true, agy: true, workspaces: [web] }, undefined, '', new Map());
  sidebar.newButton.click();
  const workspaceAgy = element.querySelector('.herdr-new-agy');
  if (workspaceAgy instanceof window.HTMLButtonElement) workspaceAgy.click();
  await settled();

  assert.deepEqual({ before, mark, asked, started }, { before: null, mark: 'Antigravity CLI', asked: [['create', 'w2:t1', 'agy', undefined], ['open', '#/pane/w2:p9']], started: ['agy'] });
});

/** Whether what a selector finds is there and shown. @param {ParentNode} view @param {string} selector */
const shownIn = (view, selector) => {
  const found = view.querySelector(selector);
  return found instanceof window.HTMLElement && !found.hidden;
};

/**
 * What Escapes leave shown, one after another — and how many of them found nothing to close: the page would have stopped
 * the agent, or put its side panel away.
 * @param {number} times
 * @param {() => Record<string, unknown>} shown
 */
function escapes(times, shown) {
  const before = page.agentStopped();
  const seen = Array.from({ length: times }, () => {
    page.escape();
    return shown();
  });
  return { seen, leftToPage: page.agentStopped() - before };
}

/** Lucide's icons a test picks from, with the words they are found by. */
const lucideTags = { star: ['favorite'], wallet: ['money', 'finance'], coins: ['finance'] };

// Many tabs are never named, so a session is told by its title: it is the row's first line, where it runs comes under it
test('herdrSidebar_Should_LeadSessionRowWithItsTitle_And_TellWorkspaceAndTabUnderIt', () => {
  const element = window.document.createElement('div');

  createHerdrSidebar(element, noActions, page.overlays).render({ herdr: true, workspaces: [web] }, undefined, '', new Map());

  assert.deepEqual(
    [...element.querySelectorAll('.herdr-tabs .herdr-tab-text')].map((text) => [...text.children].map((line) => line.textContent)),
    [
      ['Upgrade to Node 24', 'web · node-24 · codex'],
      ['Fix the flaky checkout test', 'web · s1'],
      ['notes', 'web'],
    ],
  );
});

/**
 * web after its tabs were dragged about: herdr keeps the number a tab was opened with, and names one nobody named by its
 * place — the unnamed tab 1 is second, so "2".
 */
const moved = {
  ...web,
  tabs: [
    { id: 'w2:t6', number: 6, label: 'main', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p6', session: 's6', activity: 2 })] },
    { id: 'w2:t1', number: 1, label: '2', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p1', title: 'Fix the flaky checkout test', session: 's1', activity: 5 })] },
  ],
};

// Above the open session the tabs of its workspace by their names alone — one nobody named, which herdr numbers by its
// place, by the session running in it — never by the numbers they were opened with
test('tabBar_Should_NameTabsByTheirNames_UnnamedOneByItsSession', () => {
  const chipsOf = (/** @type {import('../public/model/herdr.js').HerdrWorkspace} */ workspace) => {
    const { bar } = barAboveSession('s1', workspace);
    return [...bar.element.querySelectorAll('.herdr-chip')].map((chip) => chip.textContent);
  };

  assert.deepEqual([chipsOf(web), chipsOf(moved)], [['s1', 'node-24', 'notes'], ['main', 's1']]);
});

// A tab nobody named has no name to start naming it from, wherever it was moved: the box is empty above the session and
// in the sidebar alike
test('tabNaming_Should_StartFromEmptyBox_ForUnnamedTabMovedElsewhere', () => {
  /** @param {Element} view @param {string} selector */
  const valueOf = (view, selector) => {
    const box = view.querySelector(selector);
    return box instanceof window.HTMLInputElement ? box.value : 'no box';
  };
  const { bar, click } = barAboveSession('s1', moved);
  click('.herdr-chip.selected');
  click('.herdr-tab-rename');
  const aboveSession = valueOf(bar.element, 'input.herdr-tab-name');
  const { element, sidebar } = changingSidebar();
  sidebar.render({ herdr: true, workspaces: [moved] }, { kind: 'session', id: 's1' }, '', new Map());
  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-rename');

  assert.deepEqual([aboveSession, valueOf(element, 'input.herdr-row-name')], ['', '']);
});

/**
 * The tab bar above a session of web — s1, the unnamed tab 1, unless told — with naming, closing, opening tabs, the
 * workspace's naming and icon, the agents kept lit, and the addresses it goes to recorded; each succeeds, a new tab
 * opens as w2:p9.
 * @param {string} [session]
 * @param {import('../public/model/herdr.js').HerdrWorkspace} [workspace]
 * @param {{ copies: boolean, corner?: HTMLElement, recent?: readonly string[], elementAt?: (x: number, y: number) => Element | undefined, folders?: readonly string[], foldersThere?: boolean, lampsTurn?: boolean, renames?: boolean, closes?: boolean }} [herdr]
 *   - copies: herdr opens a tab's copy, as w2:p8; it does unless told; corner: what stands at the bar's end; recent: the
 *   icons put on tabs and workspaces last — none, unless told; elementAt: what the page shows at a point — nothing, unless
 *   told; folders: the folders worked in — none, unless told; foldersThere: whether a folder asked of a new tab is there
 *   — it is, unless told; lampsTurn: whether a tab's lamps turn off and on as asked — they do, unless told; renames:
 *   whether herdr renames a tab — it does, unless told; closes: whether it closes one — it does, unless told
 */
function barAboveSession(session = 's1', workspace = web, { copies, corner = document.createElement('div'), recent = [], elementAt = () => undefined, folders = [], foldersThere = true, lampsTurn = true, renames = true, closes = true } = { copies: true }) {
  /** @type {(string | undefined)[][]} */
  const asked = [];
  /** The panes whose agents are kept lit. */
  const kept = new Set();
  const bar = createTabBar({
    keptLit: (pane) => kept.has(pane.id),
    keepLit: (pane) => {
      asked.push(['keep', pane.id]);
      if (kept.has(pane.id)) kept.delete(pane.id);
      else kept.add(pane.id);
    },
    open: (target) => {
      asked.push(['open', target]);
    },
    create: async (beside, start, label, folder) => {
      asked.push(['create', beside, start, label, ...(folder === undefined ? [] : [folder])]);
      return folder === undefined || foldersThere ? { ok: true, target: '#/pane/w2:p9' } : { ok: false, error: 'no-folder' };
    },
    folders: () => folders,
    foldersThere: async (known) => known,
    foldersOnDisk: async () => [],
    separator: () => '/',
    duplicate: async (tab) => {
      asked.push(['duplicate', tab]);
      // herdr takes a moment to open a tab
      await settled();
      return copies ? { ok: true, target: '#/pane/w2:p8' } : { ok: false, error: 'failed' };
    },
    rename: async (tab, label) => {
      asked.push(['rename', tab, label]);
      return renames ? { ok: true } : { ok: false, error: 'failed' };
    },
    close: async (tab) => {
      asked.push(['close', tab]);
      return closes ? { ok: true } : { ok: false, error: 'failed' };
    },
    setLamps: async (tab, lamps) => {
      asked.push(['lamps', tab, lamps]);
      return lampsTurn ? { ok: true } : { ok: false, error: 'failed' };
    },
    move: async (tab, place) => {
      asked.push(['move', tab, String(place)]);
      return { ok: true };
    },
    moveToWorkspace: async (tab, workspace) => {
      asked.push(['to workspace', tab, workspace]);
      return { ok: true };
    },
    elementAt,
    renameWorkspace: async (id, label) => {
      asked.push(['rename workspace', id, label]);
      return { ok: true };
    },
    setWorkspaceIcon: async (id, icon) => {
      asked.push(['icon', id, icon ?? 'none']);
      return { ok: true };
    },
    iconTags: async () => lucideTags,
    corner,
    recentIcons: () => recent,
  }, page.overlays);
  window.document.body.append(bar.element);
  bar.render({ herdr: true, workspaces: [workspace] }, { kind: 'session', id: session }, new Map());
  /** @param {string} selector */
  const click = (selector) => {
    const button = bar.element.querySelector(selector);
    assert.ok(button instanceof window.HTMLElement, `no ${selector}`);
    button.click();
  };
  return { bar, asked, click };
}

/** Lets the bar's awaited calls finish. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// The open tab is named in its popup: Rename puts a box there in place of its buttons — empty for a tab nobody named —
// under the tab, which stays shown; Enter names it, Esc leaves it as it was
test('tabBar_Should_NameOpenTab_InItsPopup_WithEnter_And_LeaveItWithEscape', async () => {
  const { bar, asked, click } = barAboveSession();

  click('.herdr-chip.selected');
  click('.herdr-tab-rename');
  const box = bar.element.querySelector('input.herdr-tab-name');
  assert.ok(box instanceof window.HTMLInputElement);
  const popup = box.closest('.herdr-tab-actions');
  const naming = { inPopup: popup instanceof window.HTMLElement && !popup.hidden, tabShown: bar.element.querySelector('.herdr-chip.selected') !== null, buttons: popup?.querySelectorAll('.herdr-tab-item').length };
  const empty = box.value;
  box.value = 'checkout';
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await settled();
  click('.herdr-chip.selected');
  click('.herdr-tab-rename');
  page.escape();
  await settled();

  assert.deepEqual(
    { naming, empty, asked, boxes: bar.element.querySelectorAll('input.herdr-tab-name').length, popup: shownIn(bar.element, '.herdr-tab-actions') },
    { naming: { inPopup: true, tabShown: true, buttons: 0 }, empty: '', asked: [['rename', 'w2:t1', 'checkout']], boxes: 0, popup: false },
  );
});

/** web with its first tab named so, its session's id a real one's. @param {string} label */
const webWithIdOf = (label) => ({
  ...web,
  tabs: [{ id: 'w2:t1', number: 1, label, status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p1', session: '7d4e1b20-2222-4333-8444-955566667777' })] }, ...web.tabs.slice(1)],
});

// Naming the open tab, its session's id can go ahead of the name: the id on a button by the box, pressed, puts it there;
// a tab named so opens its box with the name alone, the button pressed, and the button let go names it without the id;
// a tab with no session has no such button
test('tabBar_Should_PutSessionsIdAheadOfName_WhileItsButtonIsPressed', async () => {
  /** @param {string} label @param {(box: HTMLInputElement, toggle: HTMLElement) => void} change */
  const named = async (label, change) => {
    const { bar, asked, click } = barAboveSession('7d4e1b20-2222-4333-8444-955566667777', webWithIdOf(label));
    click('.herdr-chip.selected');
    click('.herdr-tab-rename');
    const box = bar.element.querySelector('input.herdr-tab-name');
    const toggle = bar.element.querySelector('.herdr-tab-id-prefix');
    assert.ok(box instanceof window.HTMLInputElement && toggle instanceof window.HTMLElement);
    const opened = { box: box.value, id: toggle.textContent, pressed: toggle.getAttribute('aria-pressed') };
    change(box, toggle);
    box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
    await settled();
    return { opened, asked };
  };
  const plain = barAboveSession('s1', web);
  plain.bar.render({ herdr: true, workspaces: [web] }, { kind: 'pane', id: 'w2:p2' }, new Map());
  plain.click('.herdr-chip.selected');
  plain.click('.herdr-tab-rename');

  assert.deepEqual(
    {
      fresh: await named('1', (box, toggle) => {
        toggle.click();
        box.value = 'release';
      }),
      prefixed: await named('7d4e1b20 release', (box, toggle) => toggle.click()),
      noSession: plain.bar.element.querySelector('.herdr-tab-id-prefix') === null,
    },
    {
      fresh: { opened: { box: '', id: '7d4e1b20', pressed: 'false' }, asked: [['rename', 'w2:t1', '7d4e1b20 release']] },
      prefixed: { opened: { box: 'release', id: '7d4e1b20', pressed: 'true' }, asked: [['rename', 'w2:t1', 'release']] },
      noSession: true,
    },
  );
});

// F2 names the open tab as its Rename does — the page hands the key to the bar: the box in the tab's popup, shown at
// once, holds the tab's name; Enter names the tab in herdr
test('tabBar_Should_NameOpenTab_OnKey', async () => {
  const { bar, asked } = barAboveSession('s3');

  bar.nameOpenTab();
  const box = bar.element.querySelector('input.herdr-tab-name');
  assert.ok(box instanceof window.HTMLInputElement);
  const popup = box.closest('.herdr-tab-actions');
  const inPopup = popup instanceof window.HTMLElement && !popup.hidden;
  const named = box.value;
  box.value = 'docs';
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await settled();

  assert.deepEqual({ inPopup, named, boxes: bar.element.querySelectorAll('input.herdr-tab-name').length, asked }, { inPopup: true, named: 'notes', boxes: 0, asked: [['rename', 'w2:t3', 'docs']] });
});

// Alt+T opens a new tab's form beside the open tab as "+" does — the page hands the key to the bar: Enter there starts
// Claude Code beside it; while the open tab is being named, nothing opens
test('tabBar_Should_OpenNewTabForm_OnKey', async () => {
  const { bar, asked } = barAboveSession('s3');

  bar.addTabBeside();
  const box = bar.element.querySelector('input.herdr-tab-new-name');
  assert.ok(box instanceof window.HTMLInputElement, 'no form for a new tab');
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await settled();
  bar.nameOpenTab();
  bar.addTabBeside();
  const whileNaming = bar.element.querySelectorAll('input.herdr-tab-new-name').length;

  assert.deepEqual({ asked, whileNaming }, { asked: [['create', 'w2:t3', 'claude', undefined], ['open', '#/pane/w2:p9']], whileNaming: 0 });
});

// The open tab's buttons duplicate it too: herdr's copy of it opens — its session forked — and the page goes to it; a
// copy herdr did not open is told beside the buttons, the page staying where it is
test('tabBar_Should_DuplicateOpenTab_And_GoToItsCopy', async () => {
  const copied = barAboveSession('s3');
  const refused = barAboveSession('s3', web, { copies: false });

  for (const { click } of [copied, refused]) {
    click('.herdr-chip.selected');
    click('.herdr-tab-duplicate');
  }
  await settled();

  assert.deepEqual(
    { copied: copied.asked, refused: refused.asked, told: refused.bar.element.querySelector('.herdr-tab-failed')?.textContent },
    { copied: [['duplicate', 'w2:t3'], ['open', '#/pane/w2:p8']], refused: [['duplicate', 'w2:t3']], told: 'herdr did not open a copy.' },
  );
});

// herdr takes a moment over what a button asks of it — a copy of the tab, its icon changed, the tab closed: a press
// elsewhere and news of herdr's meanwhile leave the buttons, which tell when it came to nothing
for (const { what, ask, told } of [
  { what: 'opens a copy of it', ask: ['.herdr-tab-duplicate'], told: 'herdr did not open a copy.' },
  { what: 'changes its icon', ask: ['.herdr-tab-icon-pick', '.herdr-icon-at-hand button'], told: 'herdr did not change the icon.' },
  { what: 'closes it', ask: ['.herdr-tab-close', '.herdr-tab-confirm-close'], told: 'herdr did not close the tab.' },
]) {
  test(`A tab's buttons stay while herdr ${what}, to tell when it did not`, async () => {
    const { bar } = barAboveSession('s3', web, { copies: false, renames: false, closes: false });
    const popup = bar.element.querySelector('.herdr-tab-actions');
    assert.ok(popup instanceof window.HTMLElement);
    for (const selector of ['.herdr-chip.selected', ...ask]) page.press(window.document.querySelector(selector));

    page.press(window.document.body);
    bar.render({ herdr: true, workspaces: [{ ...web, label: 'shop' }] }, { kind: 'session', id: 's3' }, new Map());
    const meanwhile = !popup.hidden;
    await settled();
    const said = popup.querySelector('.herdr-tab-failed, .failed')?.textContent;
    page.press(window.document.body);

    assert.deepEqual({ meanwhile, said, left: popup.hidden }, { meanwhile: true, said: told, left: true });
  });
}

// The bar stands still while something is asked in it, and herdr nearly always has news by the time it is answered. Another
// button of the menu pressed instead does what it is for all the same
for (const [over, asked, items] of /** @type {readonly [string, readonly string[], Record<string, string>][]} */ ([
  ['the question whether to close it', ['.herdr-tab-close'], { Rename: '.herdr-tab-name', 'New tab beside': '.herdr-tab-new-name', Icon: '.herdr-icon-palette', Duplicate: '.herdr-tab-failed' }],
  ['the question once herdr did not close it', ['.herdr-tab-close', '.herdr-tab-confirm-close'], { Rename: '.herdr-tab-name' }],
  ['its icons', ['.herdr-tab-icon-pick'], { Rename: '.herdr-tab-name', Duplicate: '.herdr-tab-failed' }],
])) {
  for (const [item, shows] of Object.entries(items)) {
    test(`${item} pressed in a tab's menu over ${over} does what it is for, though herdr has news`, async () => {
      const { bar } = barAboveSession('s3', web, { copies: false, closes: false });
      const button = () => [...bar.element.querySelectorAll('.herdr-tab-item')].find((one) => one.querySelector('.herdr-tab-item-name')?.textContent === item);
      for (const selector of ['.herdr-chip.selected', ...asked]) page.press(bar.element.querySelector(selector));
      await settled();
      bar.render({ herdr: true, workspaces: [{ ...web, label: 'shop' }] }, { kind: 'session', id: 's3' }, new Map());

      await page.pressByHand(button());
      await settled();

      assert.deepEqual({ menu: shownIn(bar.element, '.herdr-tab-actions'), itsOwn: shownIn(window.document, shows) }, { menu: true, itsOwn: true });
    });
  }
}

// The open tab's buttons open a new tab beside it too, right after the one that duplicates it: the new tab's form in
// the popup in their place, as the strip's "+" opens it — Enter starts Claude Code beside the open tab
test('tabBar_Should_OpenNewTabForm_FromOpenTabsButtons_BesideDuplicate', async () => {
  const { bar, asked, click } = barAboveSession('s3');

  click('.herdr-chip.selected');
  const besideDuplicate = bar.element.querySelector('.herdr-tab-duplicate')?.nextElementSibling?.getAttribute('aria-label');
  click('.herdr-tab-add');
  const box = bar.element.querySelector('input.herdr-tab-new-name');
  assert.ok(box instanceof window.HTMLInputElement, 'no form for a new tab');
  const buttonsAway = bar.element.querySelector('.herdr-tab-duplicate') === null;
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await settled();

  assert.deepEqual({ besideDuplicate, buttonsAway, asked }, { besideDuplicate: 'New tab beside this one', buttonsAway: true, asked: [['create', 'w2:t3', 'claude', undefined], ['open', '#/pane/w2:p9']] });
});

// What the page puts in the bar's corner — how busy the computer is — stands at its right end, beside the strip the tabs
// and "+" scroll in, not over them, as the tabs are drawn again
test('tabBar_Should_PutCornerAtItsEnd_BesideTheStripOfTabsAndNewTab', () => {
  const corner = document.createElement('div');
  const { bar } = barAboveSession('s1', web, { copies: true, corner });
  bar.render({ herdr: true, workspaces: [moved] }, { kind: 'session', id: 's1' }, new Map());
  const strip = bar.element.querySelector('.herdr-tab-strip');

  assert.deepEqual(
    { cornerLast: bar.element.lastElementChild === corner, stripBeside: corner.previousElementSibling === strip, newTabLastInStrip: strip?.lastElementChild?.classList.contains('herdr-tab-new'), cornerInStrip: strip?.contains(corner) },
    { cornerLast: true, stripBeside: true, newTabLastInStrip: true, cornerInStrip: false },
  );
});

// While the open tab's closing is asked, F2 leaves the question as it is
test('tabBar_Should_LeaveClosingQuestion_OnKeyForNaming', () => {
  const { bar, click } = barAboveSession('s3');
  click('.herdr-chip.selected');
  click('.herdr-tab-close');

  bar.nameOpenTab();

  assert.deepEqual(
    { boxes: bar.element.querySelectorAll('input.herdr-tab-name').length, question: bar.element.querySelector('.herdr-tab-confirm-close') !== null },
    { boxes: 0, question: true },
  );
});

// Closing a tab stops what runs in it: × asks first, and only "Close" closes
test('tabBar_Should_CloseOpenTab_OnlyAfterItIsConfirmed', async () => {
  const { asked, click } = barAboveSession();

  click('.herdr-chip.selected');
  click('.herdr-tab-close');
  click('.herdr-tab-confirm-cancel');
  const closes = () => asked.filter(([kind]) => kind === 'close');
  const afterCancel = closes();
  click('.herdr-tab-close');
  click('.herdr-tab-confirm-close');
  await settled();

  assert.deepEqual({ afterCancel, closes: closes() }, { afterCancel: [], closes: [['close', 'w2:t1']] });
});

// Closing is asked right in the menu, in the Close item's place: the other items stay as they were around the question
test('tabBar_Should_AskClosing_InTheCloseItemsPlace_TheOtherItemsStaying', () => {
  const { bar, click } = barAboveSession('s3');
  click('.herdr-chip.selected');
  click('.herdr-tab-close');
  const popup = bar.element.querySelector('.herdr-tab-actions');

  assert.deepEqual(
    {
      shown: popup instanceof window.HTMLElement && !popup.hidden,
      items: [...(popup?.children ?? [])].map((child) => (child.querySelector('.herdr-tab-confirm-close') !== null ? 'question' : child.classList[1])),
    },
    { shown: true, items: ['herdr-tab-keep', 'herdr-tab-lamps', 'herdr-tab-icon-pick', 'herdr-tab-rename', 'herdr-tab-duplicate', 'herdr-tab-add', 'question'] },
  );
});

// Keep, or Escape, puts the Close item back in its place, the menu still open; the next Escape closes the menu. A press
// elsewhere closes the menu with the question in it, the tab kept
test('tabBar_Should_PutCloseItemBack_OnKeepOrEscape_TheMenuStillOpen', () => {
  const { bar, asked, click } = barAboveSession('s3');
  const menu = () => {
    const popup = bar.element.querySelector('.herdr-tab-actions');
    return { shown: shownIn(bar.element, '.herdr-tab-actions'), last: popup?.lastElementChild?.classList[1], asked: popup?.querySelector('.herdr-tab-confirm-close') !== null };
  };
  click('.herdr-chip.selected');
  click('.herdr-tab-close');
  // herdr has news meanwhile: the bar is drawn anew with them once the question is answered
  bar.render({ herdr: true, workspaces: [{ ...web, label: 'web shop' }] }, { kind: 'session', id: 's3' }, new Map());
  click('.herdr-tab-confirm-cancel');
  const afterKeep = menu();
  const focus = window.document.activeElement === bar.element.querySelector('.herdr-tab-close');
  click('.herdr-tab-close');
  const escaped = escapes(2, menu);
  click('.herdr-chip.selected');
  click('.herdr-tab-close');
  const asking = menu();
  page.press(window.document.body);

  const [back, away] = [{ shown: true, last: 'herdr-tab-close', asked: false }, { shown: false, last: 'herdr-tab-close', asked: false }];
  assert.deepEqual(
    { afterKeep, focus, escaped, asking, pressedElsewhere: menu(), asked },
    { afterKeep: back, focus: true, escaped: { seen: [back, away], leftToPage: 0 }, asking: { shown: true, last: 'herdr-tab-closing', asked: true }, pressedElsewhere: away, asked: [] },
  );
});

// The prompt's box may have the cursor by then, and Escape in it stops the agent: the question in the open menu is first
test('Escape puts away the question whether to close a tab before the prompt box has it', () => {
  const { bar, click } = barAboveSession('s3');
  const box = window.document.createElement('textarea');
  let stopped = 0;
  box.addEventListener('keydown', () => void (stopped += 1));
  window.document.body.append(box);
  click('.herdr-chip.selected');
  click('.herdr-tab-close');
  const now = () => ({ asked: bar.element.querySelector('.herdr-tab-closing') !== null, menu: shownIn(bar.element, '.herdr-tab-actions'), stopped });

  const seen = [1, 2, 3].map(() => {
    box.focus();
    page.escape();
    return now();
  });

  assert.deepEqual(seen, [{ asked: false, menu: true, stopped: 0 }, { asked: false, menu: false, stopped: 0 }, { asked: false, menu: false, stopped: 1 }]);
});

// The open tab is the button of what opens under it, whatever that is by now: pressed, it puts it away, and pressed again it
// shows its buttons
for (const [what, open] of /** @type {readonly [string, (bar: ReturnType<typeof barAboveSession>) => void][]} */ ([
  ['its name being typed', ({ bar }) => bar.nameOpenTab()],
  ["a new tab's form", ({ bar }) => bar.addTabBeside()],
  ['the question whether to close it', ({ click }) => ['.herdr-chip.selected', '.herdr-tab-close'].forEach(click)],
])) {
  test(`The open tab pressed puts away ${what}`, () => {
    const made = barAboveSession('s3');
    open(made);
    const { bar, asked } = made;
    const now = () => ({ shown: shownIn(bar.element, '.herdr-tab-actions'), buttons: bar.element.querySelectorAll('.herdr-tab-actions .herdr-tab-item').length > 1 });
    const chip = () => bar.element.querySelector('.herdr-chip.selected');

    page.press(chip());
    const pressed = now();
    page.press(chip());

    assert.deepEqual({ pressed: pressed.shown, again: now(), asked }, { pressed: false, again: { shown: true, buttons: true }, asked: [] });
  });
}

// herdr is looked at every few seconds: a name half typed stays in its box when the tabs come again, changed
test('tabBar_Should_KeepNameBeingTyped_When_TabsComeAgain', async () => {
  const { bar, asked, click } = barAboveSession();
  click('.herdr-chip.selected');
  click('.herdr-tab-rename');
  const box = bar.element.querySelector('input.herdr-tab-name');
  assert.ok(box instanceof window.HTMLInputElement);
  box.value = 'check';

  bar.render({ herdr: true, workspaces: [{ ...web, status: 'working' }] }, { kind: 'session', id: 's1' }, new Map());
  const stillShown = bar.element.contains(box);
  box.value += 'out';
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await settled();

  assert.deepEqual({ stillShown, asked }, { stillShown: true, asked: [['rename', 'w2:t1', 'checkout']] });
});

// A closed tab leaves the page in its workspace: on the tab after it, or before it when it was the last
test('tabBar_Should_OpenNeighbourTab_When_OpenTabIsClosed', async () => {
  const first = barAboveSession('s1');
  const last = barAboveSession('s3');

  for (const { click } of [first, last]) {
    click('.herdr-chip.selected');
  click('.herdr-tab-close');
    click('.herdr-tab-confirm-close');
  }
  await settled();

  assert.deepEqual([first.asked, last.asked], [
    [['close', 'w2:t1'], ['open', '#/pane/w2:p2']],
    [['close', 'w2:t3'], ['open', '#/pane/w2:p2']],
  ]);
});

// The open tab's buttons stay out of the way: a second click on the open tab shows them in a popup under it — out of
// the strip the tabs scroll in, each button named, the key that does the same beside it — the next click puts it away,
// as a press elsewhere does, or Escape, which goes no further: not to the page's, which stops Claude
test('tabBar_Should_ShowOpenTabsButtons_InPopupUnderIt_WhenItIsClickedAgain', () => {
  const { bar, click } = barAboveSession('s3');
  const popup = () => bar.element.querySelector('.herdr-tab-actions');
  const shown = () => shownIn(bar.element, '.herdr-tab-actions');

  const before = shown();
  click('.herdr-chip.selected');
  const opened = {
    shown: shown(),
    inStrip: bar.element.querySelector('.herdr-tab-strip')?.contains(popup()),
    named: [...(popup()?.querySelectorAll('button') ?? [])].map((one) => [one.querySelector('.herdr-tab-item-name')?.textContent, one.querySelector('.herdr-tab-item-key')?.textContent]),
  };
  click('.herdr-chip.selected');
  const clickedAgain = shown();
  click('.herdr-chip.selected');
  window.document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
  const pressedElsewhere = shown();
  page.press(bar.element.querySelector('.herdr-chip.selected'));
  const escaped = escapes(1, () => ({ shown: shown() }));

  assert.deepEqual(
    { before, opened, clickedAgain, pressedElsewhere, escaped },
    {
      before: false,
      opened: {
        shown: true,
        inStrip: false,
        named: [
          ['Keep its lamp lit', 'Ctrl+Q'],
          ['Turn its lamps off', undefined],
          ['Icon', undefined],
          ['Rename', 'F2'],
          ['Duplicate', undefined],
          ['New tab beside', 'Alt+T'],
          ['Close', undefined],
        ],
      },
      clickedAgain: false,
      pressedElsewhere: false,
      escaped: { seen: [{ shown: false }], leftToPage: 0 },
    },
  );
});

// The open tab's buttons keep its agent's lamp lit, to come back to later, as the session's row in the sidebar does —
// pressed while lit, they let it go out; a tab with no agent in it, a terminal, has nothing to keep lit
test('tabBar_Should_KeepOpenTabsAgentLit_FromItsButtons', () => {
  const { bar, asked, click } = barAboveSession('s3');
  const keep = () => bar.element.querySelector('.herdr-tab-keep');

  click('.herdr-chip.selected');
  click('.herdr-tab-keep');
  const lit = keep()?.getAttribute('aria-pressed');
  click('.herdr-tab-keep');
  const out = keep()?.getAttribute('aria-pressed');
  const shell = { ...web, id: 'w5', activeTab: 'w5:t1', tabs: [{ id: 'w5:t1', number: 1, label: 'shell', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w5:p1', agent: undefined })] }] };
  bar.render({ herdr: true, workspaces: [shell] }, { kind: 'pane', id: 'w5:p1' }, new Map());
  click('.herdr-chip.selected');

  assert.deepEqual({ asked, lit, out, inShell: keep() }, { asked: [['keep', 'w2:p3'], ['keep', 'w2:p3']], lit: 'true', out: 'false', inShell: null });
});

/** web with the lamps of its tab notes off, as the page draws it, and its agent at work. */
const webNotesUnlit = withTabLampsOff({
  herdr: true,
  workspaces: [{ ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t3' ? { ...tab, lamps: 'off', status: 'working', panes: [paneOf({ id: 'w2:p3', session: 's3', status: 'working', activity: 1 })] } : tab)) }],
});

// The open tab's buttons turn all its lamps off, and, off, on again; off, they offer no lamp to keep lit. A terminal's
// tab has them too: an agent may start in it
test('tabBar_Should_TurnOpenTabsLampsOffAndOn_FromItsButtons', async () => {
  const { bar, asked, click } = barAboveSession('s3');
  const named = () => bar.element.querySelector('.herdr-tab-lamps .herdr-tab-item-name')?.textContent;

  click('.herdr-chip.selected');
  const lit = named();
  click('.herdr-tab-lamps');
  await settled();
  bar.render(webNotesUnlit, { kind: 'session', id: 's3' }, new Map());
  const off = { named: named(), keep: bar.element.querySelector('.herdr-tab-keep'), lamp: bar.element.querySelector('.herdr-chip.selected .herdr-status')?.getAttribute('data-status') };
  click('.herdr-tab-lamps');
  await settled();
  const shell = { ...web, id: 'w5', activeTab: 'w5:t1', tabs: [{ id: 'w5:t1', number: 1, label: 'shell', status: /** @type {const} */ ('unknown'), panes: [paneOf({ id: 'w5:p1', agent: undefined, status: 'unknown' })] }] };
  bar.render({ herdr: true, workspaces: [shell] }, { kind: 'pane', id: 'w5:p1' }, new Map());

  assert.deepEqual({ lit, off, inShell: named(), asked }, { lit: 'Turn its lamps off', off: { named: 'Turn its lamps on', keep: null, lamp: 'idle' }, inShell: 'Turn its lamps off', asked: [['lamps', 'w2:t3', 'off'], ['lamps', 'w2:t3', 'on']] });
});

// Lamps the viewer did not turn off — out of reach — are told of beside the tab's buttons, to be asked for again
test('tabBar_Should_TellLampsNotTurnedOff', async () => {
  const { bar, asked, click } = barAboveSession('s3', web, { copies: true, lampsTurn: false });
  const told = () => [...bar.element.querySelectorAll('.herdr-tab-failed')].map((one) => one.textContent);

  click('.herdr-chip.selected');
  const before = told();
  click('.herdr-tab-lamps');
  await settled();
  click('.herdr-tab-lamps');
  await settled();

  assert.deepEqual({ before, after: told(), asked: asked.length }, { before: [], after: ['Its lamps stayed as they were.'], asked: 2 });
});

// "+" opens a tab beside the open one, under the name typed for it — a terminal, or Claude Code — and the page goes to
// it; with no name herdr numbers it; Cancel opens nothing
test('tabBar_Should_OpenNewNamedTabWithTerminalClaudeOrCodex_And_GoToIt', async () => {
  const { bar, asked, click } = barAboveSession();
  /** @param {string} value */
  const name = (value) => {
    const box = bar.element.querySelector('input.herdr-tab-new-name');
    assert.ok(box instanceof window.HTMLInputElement);
    box.value = value;
  };

  click('.herdr-tab-new');
  click('.herdr-tab-new-cancel');
  click('.herdr-tab-new');
  name('  slow  tests ');
  click('.herdr-tab-new-claude');
  await settled();
  click('.herdr-tab-new');
  name('');
  click('.herdr-tab-new-shell');
  await settled();
  click('.herdr-tab-new');
  name('review');
  click('.herdr-tab-new-codex');
  await settled();

  assert.deepEqual(asked, [['create', 'w2:t1', 'claude', 'slow tests'], ['open', '#/pane/w2:p9'], ['create', 'w2:t1', 'shell', undefined], ['open', '#/pane/w2:p9'], ['create', 'w2:t1', 'codex', 'review'], ['open', '#/pane/w2:p9']]);
});

/** web, its first tab in D:/dev/shop. */
const inShop = { ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t1' ? { ...tab, folder: 'D:/dev/shop' } : tab)) };
/** The new tab's folder box, over the page — none while it is put away. */
const tabFolderBox = () => window.document.querySelector('.herdr-tab-folder input');
/** @param {string} value */
const typeTabFolder = (value) => {
  const box = tabFolderBox();
  assert.ok(box instanceof window.HTMLInputElement, 'no folder box');
  box.value = value;
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
};

// The new tab's folder button opens a box over the page holding the open tab's folder, the folders worked in under it —
// those it holds; what is typed narrows them, one picked goes into the box; the tab opens in the folder picked, the box
// put away
test('tabBar_Should_OpenNewTabInFolderPicked_FromFolderButton', async () => {
  const { bar, asked, click } = barAboveSession('s1', inShop, { copies: true, folders: ['D:/dev/billing', 'D:/dev/shop/api'] });
  const offered = () => [...window.document.querySelectorAll('.herdr-tab-folder .herdr-new-folders button')].map((one) => one.textContent);

  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  await settled();
  const openedBox = tabFolderBox();
  const opened = { folder: openedBox instanceof window.HTMLInputElement ? openedBox.value : undefined, offered: offered() };
  typeTabFolder('bill');
  const narrowed = offered();
  [...window.document.querySelectorAll('.herdr-tab-folder .herdr-new-folders button')].find((one) => one.textContent === 'D:/dev/billing')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  click('.herdr-tab-new-shell');
  await settled();

  assert.deepEqual(
    { opened, narrowed, asked, box: tabFolderBox() },
    { opened: { folder: 'D:/dev/shop', offered: ['D:/dev/shop/api'] }, narrowed: ['D:/dev/billing'], asked: [['create', 'w2:t1', 'shell', undefined, 'D:/dev/billing'], ['open', '#/pane/w2:p9']], box: null },
  );
});

// The folder box left as it opened asks for no folder: the tab opens in the open one's; Escape there puts it away, what
// was typed dropped; a folder that is not there opens no tab — the bar says so, its choices kept to put it right
test('tabBar_Should_AskNoFolderOfItsOwn_UnlessOneTyped_AndSayWhenItIsNotThere', async () => {
  const { bar, asked, click } = barAboveSession('s1', inShop, { copies: true, foldersThere: false });

  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  click('.herdr-tab-new-shell');
  await settled();
  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  typeTabFolder('D:/dev/elsewhere');
  page.escape();
  const putAway = { box: tabFolderBox() === null, form: bar.element.querySelector('.herdr-tab-new-name') === window.document.activeElement };
  click('.herdr-tab-new-shell');
  await settled();
  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  typeTabFolder('D:/nowhere');
  click('.herdr-tab-new-claude');
  await settled();
  const failed = bar.element.querySelector('.herdr-tab-new-failed');

  assert.deepEqual(
    { asked, putAway, told: failed instanceof window.HTMLElement && !failed.hidden ? failed.textContent : undefined, choicesKept: bar.element.querySelector('.herdr-tab-new-claude') !== null },
    {
      asked: [['create', 'w2:t1', 'shell', undefined], ['open', '#/pane/w2:p9'], ['create', 'w2:t1', 'shell', undefined], ['open', '#/pane/w2:p9'], ['create', 'w2:t1', 'claude', undefined, 'D:/nowhere']],
      putAway: { box: true, form: true },
      told: 'No folder D:/nowhere',
      choicesKept: true,
    },
  );
  click('.herdr-tab-new-cancel');
});

// A workspace's rows take its colour — its own row and the rows of the sessions running in it — set apart from another
// workspace's
test('herdrSidebar_Should_TintWorkspaceAndItsSessions_WithWorkspaceColour', () => {
  const element = window.document.createElement('div');
  const api = { ...web, id: 'w3', number: 3, label: 'api', activeTab: 'w3:t1', tabs: [{ id: 'w3:t1', number: 1, label: '1', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w3:p1', title: 'Add the endpoint', session: 's9', activity: 3 })] }] };

  createHerdrSidebar(element, noActions, page.overlays).render({ herdr: true, workspaces: [web, api] }, undefined, '', new Map());

  /** @param {Element} row */
  const hueOf = (row) => (row instanceof window.HTMLElement ? row.style.getPropertyValue('--workspace-hue') : '');
  const workspaces = new Map([...element.querySelectorAll('.herdr-workspace')].map((row) => [row.querySelector('.herdr-name')?.textContent, hueOf(row)]));
  const sessions = [...element.querySelectorAll('.herdr-tab')].map((row) => hueOf(row) === workspaces.get(row.querySelector('.herdr-tab-where')?.textContent?.split(' · ')[0]));
  assert.deepEqual({ apart: workspaces.get('web') !== workspaces.get('api') && workspaces.get('web') !== '', sessions }, { apart: true, sessions: [true, true, true, true] });
});

// "+" beside the search is an icon, not a row of its own: it opens the form at the top of the panel, right under the
// search, above the workspaces; a second press puts the form away
test('herdrSidebar_Should_OpenNewWorkspaceForm_AboveWorkspaces_FromIconBesideSearch', () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, noActions, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  const form = () => element.querySelector('.herdr-new-workspace');
  const before = { panel: element.textContent?.includes('New workspace'), expanded: sidebar.newButton.getAttribute('aria-expanded') };

  sidebar.newButton.click();
  const open = { first: element.querySelector(':scope > :not([hidden])') === form()?.parentElement, expanded: sidebar.newButton.getAttribute('aria-expanded') };
  sidebar.newButton.click();

  assert.deepEqual(
    { words: sidebar.newButton.textContent, label: sidebar.newButton.getAttribute('aria-label'), before, open, closed: { form: form(), expanded: sidebar.newButton.getAttribute('aria-expanded') } },
    { words: '', label: 'New workspace', before: { panel: false, expanded: 'false' }, open: { first: true, expanded: 'true' }, closed: { form: null, expanded: 'false' } },
  );
});

// The form asks for the folder first — the name follows it — the focus in it; the name under it
test('herdrSidebar_Should_AskNewWorkspacesFolderFirst', () => {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  const sidebar = createHerdrSidebar(element, noActions, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());

  sidebar.newButton.click();

  const boxes = [...element.querySelectorAll('.herdr-new-workspace input')].map((box) => box.className);
  const focused = window.document.activeElement?.className;
  element.remove();
  assert.deepEqual({ boxes, focused }, { boxes: ['herdr-new-folder', 'herdr-new-name'], focused: 'herdr-new-folder' });
});

// What to start in the new workspace, and Cancel, are icons named on hover, as in the new tab's choices: they fit on
// one line in a narrow sidebar; Cancel puts the form away
test('herdrSidebar_Should_OfferNewWorkspacesStartsAsIconsNamedOnHover_CancelPuttingFormAway', () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, noActions, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  sidebar.newButton.click();
  const looks = [...element.querySelectorAll('.herdr-new-actions button')].map((button) => ({ text: button.textContent, icon: button.querySelector('svg') !== null, title: button.getAttribute('title') }));
  const cancel = element.querySelector('.herdr-new-cancel');
  assert.ok(cancel instanceof window.HTMLButtonElement);

  cancel.click();

  assert.deepEqual(
    { looks, form: element.querySelector('.herdr-new-workspace') },
    {
      looks: [
        { text: '', icon: true, title: 'Terminal' },
        { text: '', icon: true, title: 'Claude Code (Enter)' },
        { text: '', icon: true, title: 'Codex' },
        { text: '', icon: true, title: 'Cancel (Esc)' },
      ],
      form: null,
    },
  );
});

// "+" opens a workspace: its name, its folder, a terminal or Claude Code in it — and the page goes there.
// A folder that is not there is said so and the form stays to be put right; a fresh look at herdr leaves it as it is
test('herdrSidebar_Should_OpenNewWorkspace_FromItsNameAndFolder', async () => {
  const element = window.document.createElement('div');
  /** @type {string[][]} */
  const asked = [];
  /** @type {string[]} */
  const opened = [];
  const sidebar = createHerdrSidebar(element, {
    createWorkspace: async (label, folder, start) => {
      asked.push([label, folder, start]);
      return folder === 'D:/nowhere' ? { ok: false, error: 'no-folder' } : { ok: true, target: '#/pane/w5:p1' };
    },
    open: (target) => opened.push(target),
    folders: () => [],
    foldersThere: async (folders) => folders,
    foldersOnDisk: async () => [],
    separator: () => '/',
    sessionOrder: { value: () => 'lamps', choose: () => undefined },
    groupsShown: { value: () => ({ kind: 'all' }), choose: () => undefined },
    renameWorkspace: async () => ({ ok: false, error: 'failed' }),
    closeWorkspace: async () => ({ ok: false, error: 'failed' }),
    hideWorkspace: async () => ({ ok: false, error: 'failed' }),
    showWorkspace: async () => ({ ok: false, error: 'failed' }),
    setWorkspaceIcon: async () => ({ ok: false, error: 'failed' }),
    iconTags: async () => ({}),
    renameTab: async () => ({ ok: false, error: 'failed' }),
    closeTab: async () => ({ ok: false, error: 'failed' }),
    hidePane: async () => ({ ok: false, error: 'failed' }),
    showHidden: async () => ({ ok: false, error: 'failed' }),
    keptLit: () => false,
    keepLit: () => undefined,
    recentIcons: () => [],
    recentTabs: () => [],
    moveToWorkspace: async () => ({ ok: false, error: 'failed' }),
    moveWorkspace: async () => ({ ok: false, error: 'failed' }),
    groupWorkspace: async () => ({ ok: false, error: 'failed' }),
    renameGroup: async () => ({ ok: false, error: 'failed' }),
    moveGroup: async () => ({ ok: false, error: 'failed' }),
    elementAt: () => undefined,
  }, page.overlays);
  const layout = { herdr: true, workspaces: [web] };
  sidebar.render(layout, undefined, '', new Map());
  /** @param {string} selector */
  const find = (selector) => {
    const found = element.querySelector(selector);
    assert.ok(found instanceof window.HTMLElement, selector);
    return found;
  };
  /** @param {string} selector @param {string} value */
  const fill = (selector, value) => {
    const box = find(selector);
    assert.ok(box instanceof window.HTMLInputElement);
    box.value = value;
  };
  const settle = () => new Promise((done) => setTimeout(done, 0));

  sidebar.newButton.click();
  fill('.herdr-new-name', 'billing');
  fill('.herdr-new-folder', 'D:/nowhere');
  find('.herdr-new-claude').click();
  await settle();
  const refused = find('.herdr-new-error').textContent;
  sidebar.render({ herdr: true, workspaces: [{ ...web, status: 'working' }] }, undefined, '', new Map());
  const kept = find('.herdr-new-name');
  fill('.herdr-new-folder', 'D:/dev/billing');
  find('.herdr-new-shell').click();
  await settle();
  const formGone = element.querySelector('.herdr-new-workspace') === null;
  sidebar.newButton.click();
  fill('.herdr-new-name', 'review');
  fill('.herdr-new-folder', 'D:/dev/review');
  find('.herdr-new-codex').click();
  await settle();

  assert.deepEqual(
    { asked, refused, kept: kept instanceof window.HTMLInputElement ? kept.value : undefined, opened, formGone },
    { asked: [['billing', 'D:/nowhere', 'claude'], ['billing', 'D:/dev/billing', 'shell'], ['review', 'D:/dev/review', 'codex']], refused: 'There is no such folder.', kept: 'billing', opened: ['#/pane/w5:p1', '#/pane/w5:p1'], formGone: true },
  );
});

// A folder that is not there is offered to be made: the press makes it and opens the workspace there as first asked —
// its name, what starts in it; one that cannot be made is said so; a folder typed anew takes the offer away
test('herdrSidebar_Should_OfferToMakeFolderThatIsNotThere_AndOpenWorkspaceInIt', async () => {
  const element = window.document.createElement('div');
  /** @type {string[][]} */
  const asked = [];
  /** @type {string[]} */
  const opened = [];
  const sidebar = createHerdrSidebar(element, {
    ...noActions,
    createWorkspace: async (label, folder, start, missing) => {
      asked.push([label, folder, start, missing]);
      if (missing === 'refuse') return { ok: false, error: 'no-folder' };
      return folder === 'D:/locked/notes' ? { ok: false, error: 'not-created' } : { ok: true, target: '#/pane/w5:p1' };
    },
    open: (target) => void opened.push(target),
  }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  /** @param {string} selector */
  const find = (selector) => {
    const found = element.querySelector(selector);
    assert.ok(found instanceof window.HTMLElement, selector);
    return found;
  };
  /** @param {string} name @param {string} folder @param {string} start */
  const ask = async (name, folder, start) => {
    if (element.querySelector('.herdr-new-workspace') === null) sidebar.newButton.click();
    for (const [selector, value] of /** @type {const} */ ([['.herdr-new-name', name], ['.herdr-new-folder', folder]])) {
      const box = find(selector);
      assert.ok(box instanceof window.HTMLInputElement);
      box.value = value;
    }
    find(start).click();
    await settled();
  };
  const offered = () => element.querySelector('.herdr-new-create:not([hidden])') !== null;
  const settled = () => new Promise((done) => setTimeout(done, 0));

  await ask('shop', 'D:/work/shop', '.herdr-new-claude');
  const offer = offered();
  find('.herdr-new-create').click();
  await settled();
  await ask('notes', 'D:/locked/notes', '.herdr-new-shell');
  find('.herdr-new-create').click();
  await settled();
  const notMade = { said: find('.herdr-new-error').textContent, offer: offered() };
  await ask('notes', 'D:/locked/notes', '.herdr-new-shell');
  const folder = find('.herdr-new-folder');
  assert.ok(folder instanceof window.HTMLInputElement);
  folder.value = 'D:/dev/notes';
  folder.dispatchEvent(new window.Event('input'));

  assert.deepEqual(
    { offer, opened, notMade, offerAfterTyping: offered(), asked },
    {
      offer: true,
      opened: ['#/pane/w5:p1'],
      notMade: { said: 'The folder could not be made.', offer: false },
      offerAfterTyping: false,
      asked: [
        ['shop', 'D:/work/shop', 'claude', 'refuse'],
        ['shop', 'D:/work/shop', 'claude', 'create'],
        ['notes', 'D:/locked/notes', 'shell', 'refuse'],
        ['notes', 'D:/locked/notes', 'shell', 'create'],
        ['notes', 'D:/locked/notes', 'shell', 'refuse'],
      ],
    },
  );
});

// Tabs that do not fit their strip scroll sideways in it under the mouse wheel; tabs that fit leave the wheel to the page
test('tabBar_Should_ScrollTabsSideways_WithMouseWheel_WhenTheyDoNotFit', () => {
  /** @param {number} scrollWidth */
  const wheelOver = (scrollWidth) => {
    const { bar } = barAboveSession();
    const strip = bar.element.querySelector('.herdr-tab-strip');
    assert.ok(strip instanceof window.HTMLElement, 'no strip of tabs');
    Object.defineProperty(strip, 'scrollWidth', { value: scrollWidth });
    Object.defineProperty(strip, 'clientWidth', { value: 300 });
    const wheel = new window.WheelEvent('wheel', { deltaY: 120, cancelable: true });
    strip.dispatchEvent(wheel);
    return { scrolled: strip.scrollLeft, pageKeepsWheel: !wheel.defaultPrevented };
  };

  assert.deepEqual([wheelOver(800), wheelOver(300)], [
    { scrolled: 120, pageKeepsWheel: false },
    { scrolled: 0, pageKeepsWheel: true },
  ]);
});

// What a new tab starts with is chosen with icons — a terminal; Claude Code and Codex by their own marks, as in the usage
// rows; cancel — each named on hover
test('tabBar_Should_OfferNewTabChoices_AsIconsNamedOnHover_TheAgentsByTheirMarks', () => {
  const { bar, click } = barAboveSession();

  click('.herdr-tab-new');

  assert.deepEqual(
    ['.herdr-tab-new-shell', '.herdr-tab-new-claude', '.herdr-tab-new-codex', '.herdr-tab-new-cancel'].map((selector) => {
      const button = bar.element.querySelector(selector);
      const drawn = button?.querySelector('svg');
      return { text: button?.textContent, drawn: drawn === null || drawn === undefined ? 'nothing' : (drawn.getAttribute('data-agent') ?? 'icon'), title: button?.getAttribute('title') };
    }),
    [
      { text: '', drawn: 'icon', title: 'Terminal' },
      { text: '', drawn: 'claude', title: 'Claude Code (Enter)' },
      { text: '', drawn: 'codex', title: 'Codex' },
      { text: '', drawn: 'icon', title: 'Cancel (Esc)' },
    ],
  );
});

// A tab gets an emoji icon ahead of its name — picked as it is named or opened — kept in its herdr label, so herdr
// shows it too
test('tabBar_Should_PutPickedIconAheadOfTabName_WhenNamingOrOpeningIt', async () => {
  const { bar, asked, click } = barAboveSession();
  /** @param {string} value */
  const type = (value) => {
    const box = bar.element.querySelector('input.herdr-tab-name');
    assert.ok(box instanceof window.HTMLInputElement);
    box.value = value;
    return box;
  };
  /** @param {string} icon */
  const pick = (icon) => {
    click('.herdr-tab-icon');
    const choice = [...bar.element.querySelectorAll('.herdr-icon-palette button')].find((button) => button.textContent === icon);
    assert.ok(choice instanceof window.HTMLElement, `no ${icon} to pick`);
    choice.click();
  };

  click('.herdr-chip.selected');
  click('.herdr-tab-rename');
  pick('🐞');
  type('checkout bug').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await settled();
  click('.herdr-tab-new');
  pick('🧪');
  type('tests');
  click('.herdr-tab-new-shell');
  await settled();

  assert.deepEqual(asked.filter(([what]) => what !== 'open'), [
    ['rename', 'w2:t1', '🐞 checkout bug'],
    ['create', 'w2:t1', 'shell', '🧪 tests'],
  ]);
});

// The click on the open tab that shows its buttons shows its icon among them, ahead of their name — a drawn smile, no
// text, while it has none: a press on it opens the icons at once, no naming first, and the one picked goes ahead of the tab's name in
// herdr, the name kept; ✕ takes the icon off
test('tabBar_Should_PickTabsIcon_FromItsButtons_NoNamingFirst', async () => {
  const withBug = { ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t3' ? { ...tab, label: '🐞 notes' } : tab)) };
  /** @param {import('../public/model/herdr.js').HerdrWorkspace} workspace @param {string} icon */
  const pickOn = async (workspace, icon) => {
    const { bar, asked, click } = barAboveSession('s3', workspace);
    window.document.body.append(bar.element);
    click('.herdr-chip.selected');
    const shown = bar.element.querySelector('.herdr-tab-icon-pick')?.firstElementChild?.textContent;
    click('.herdr-tab-icon-pick');
    const naming = bar.element.querySelector('input.herdr-tab-name') !== null;
    const choice = [...window.document.querySelectorAll('.herdr-icon-palette .herdr-icon-at-hand button')].find((button) => button.textContent === icon || button.getAttribute('aria-label') === icon);
    assert.ok(choice instanceof window.HTMLElement, `no ${icon} to pick`);
    choice.click();
    await settled();
    bar.element.remove();
    return { shown, naming, asked, left: window.document.querySelector('.herdr-icon-palette') === null };
  };

  const picked = await pickOn(web, '🐞');
  const takenOff = await pickOn(withBug, 'No icon');

  assert.deepEqual(
    { picked, takenOff },
    {
      picked: { shown: '', naming: false, asked: [['rename', 'w2:t3', '🐞 notes']], left: true },
      takenOff: { shown: '🐞', naming: false, asked: [['rename', 'w2:t3', 'notes']], left: true },
    },
  );
});

/**
 * A sidebar whose changes to workspaces and tabs are recorded and done.
 * @returns {{ element: HTMLElement, sidebar: ReturnType<typeof createHerdrSidebar>, changes: string[][] }}
 */
function changingSidebar() {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  /** @type {string[][]} */
  const changes = [];
  const done = (/** @type {string[]} */ change) => {
    changes.push(change);
    return Promise.resolve(/** @type {const} */ ({ ok: true }));
  };
  const sidebar = createHerdrSidebar(element, {
    ...noActions,
    renameWorkspace: (workspace, label) => done(['rename workspace', workspace, label]),
    closeWorkspace: (workspace) => done(['close workspace', workspace]),
    hideWorkspace: (workspace) => done(['hide workspace', workspace]),
    showWorkspace: (workspace) => done(['show workspace', workspace]),
    setWorkspaceIcon: (workspace, icon) => done(['icon', workspace, icon ?? 'none']),
    iconTags: async () => lucideTags,
    renameTab: (tab, label) => done(['rename tab', tab, label]),
    closeTab: (tab) => done(['close tab', tab]),
    hidePane: (pane) => done(['hide', pane]),
    showHidden: () => done(['show hidden']),
  }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  return { element, sidebar, changes };
}

/**
 * @param {HTMLElement} element
 * @param {string} selector
 */
function pressIn(element, selector) {
  const button = element.querySelector(selector);
  assert.ok(button instanceof window.HTMLElement, selector);
  button.click();
}

/**
 * Names what is in the box and presses Enter.
 * @param {HTMLElement} element
 * @param {string} name
 */
function nameIn(element, name) {
  const box = element.querySelector('input.herdr-row-name');
  assert.ok(box instanceof window.HTMLInputElement);
  const before = box.value;
  box.value = name;
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  return before;
}

/** A click on a row, as a finger or a mouse makes it; whether the page stayed where it was. */
const clickOn = (/** @type {HTMLElement} */ element, /** @type {string} */ selector) => {
  const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  element.querySelector(selector)?.dispatchEvent(click);
  return click.defaultPrevented;
};

// A click on the open workspace or the open session — a second click, the first opened it — shows its buttons, as an
// open tab has them: one names it — the box holding its name; an unnamed tab's is empty — the other closes it once the
// closing is confirmed; for a session that is its tab. A click on a row not open opens it, no buttons
test('herdrSidebar_Should_NameAndCloseOpenWorkspaceAndSession_FromButtonsShownOnSecondClick', async () => {
  const { element, sidebar, changes } = changingSidebar();
  const settle = () => new Promise((done) => setTimeout(done, 0));
  sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());
  const elsewhere = { stays: clickOn(element, '.herdr-tab:not(.selected)'), buttons: element.querySelector('.herdr-row-actions') !== null };

  const stays = clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  const workspaceName = nameIn(element, 'shop');
  await settle();
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-close');
  pressIn(element, '.herdr-row-confirm-close');
  await settle();
  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-rename');
  const tabName = nameIn(element, 'checkout');
  await settle();
  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-close');
  pressIn(element, '.herdr-row-confirm-close');
  await settle();

  assert.deepEqual({ elsewhere, stays, workspaceName, tabName, changes }, {
    elsewhere: { stays: false, buttons: false },
    stays: true,
    workspaceName: 'web',
    tabName: '',
    changes: [['rename workspace', 'w2', 'shop'], ['close workspace', 'w2'], ['rename tab', 'w2:t1', 'checkout'], ['close tab', 'w2:t1']],
  });
});

// Naming the open session's tab in the sidebar, its id can go ahead of the name too, from the button with the id on it
test('herdrSidebar_Should_PutSessionsIdAheadOfTabsName_WhileItsButtonIsPressed', async () => {
  const { element, sidebar, changes } = changingSidebar();
  const workspace = webWithIdOf('1');
  sidebar.render({ herdr: true, workspaces: [workspace] }, { kind: 'session', id: '7d4e1b20-2222-4333-8444-955566667777' }, '', new Map());

  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-row-id-prefix');
  nameIn(element, 'release');
  await new Promise((done) => setTimeout(done, 0));

  assert.deepEqual(changes, [['rename tab', 'w2:t1', '7d4e1b20 release']]);
});

// The open session's buttons keep its agent's lamp lit to come back to: pressed while it is kept, a press takes the mark
// off; a workspace has none — its agents are kept one by one
test('herdrSidebar_Should_KeepSessionsAgentLit_FromItsButtons', () => {
  const element = window.document.createElement('div');
  /** @type {Set<string>} */
  const kept = new Set();
  /** @type {string[]} */
  const toggled = [];
  const sidebar = createHerdrSidebar(element, { ...noActions, keptLit: (pane) => kept.has(pane.id), keepLit: (pane) => void toggled.push(pane.id) }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());
  /** @returns {string | null | undefined} — none: no such button */
  const keepShown = () => element.querySelector('.herdr-row-keep')?.getAttribute('aria-pressed');

  clickOn(element, '.herdr-workspace.selected');
  const workspace = keepShown();
  clickOn(element, '.herdr-workspace.selected');
  clickOn(element, '.herdr-tab.selected');
  const notKept = keepShown();
  pressIn(element, '.herdr-row-keep');
  kept.add('w2:p1');
  clickOn(element, '.herdr-tab.selected');
  const keptNow = keepShown();
  pressIn(element, '.herdr-row-keep');

  assert.deepEqual({ workspace, notKept, keptNow, toggled }, { workspace: undefined, notKept: 'false', keptNow: 'true', toggled: ['w2:p1', 'w2:p1'] });
});

// The session of a tab whose lamps are off is listed with its lamp out, and its buttons offer none to keep lit; at work,
// it is not offered to be hidden either: only an idle one is
test('herdrSidebar_Should_ShowSessionOfUnlitTabWithLampOut_And_OfferNeitherToKeepItLitNorToHideItAtWork', () => {
  const element = window.document.createElement('div');

  createHerdrSidebar(element, noActions, page.overlays).render(webNotesUnlit, { kind: 'session', id: 's3' }, '', new Map());
  const lamp = element.querySelector('.herdr-tab.selected .herdr-status')?.getAttribute('data-status');
  clickOn(element, '.herdr-tab.selected');
  const buttons = [...element.querySelectorAll('.herdr-row-actions button')].map((button) => button.className.replace('icon-button ', ''));

  assert.deepEqual({ lamp, buttons }, { lamp: 'idle', buttons: ['herdr-row-rename', 'herdr-row-close'] });
});

// The buttons go on another click on the row; while a name is being typed, a fresh look at herdr leaves the box as it
// is; Escape leaves the name as it was
test('herdrSidebar_Should_HideButtonsOnClick_And_KeepNameBox_WhileHerdrIsLookedAtAgain', () => {
  const { element, sidebar, changes } = changingSidebar();
  sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());
  clickOn(element, '.herdr-workspace.selected');
  clickOn(element, '.herdr-workspace.selected');
  const hidden = element.querySelector('.herdr-row-actions') === null;
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');

  sidebar.render({ herdr: true, workspaces: [{ ...web, status: 'working' }] }, { kind: 'session', id: 's1' }, '', new Map());
  const kept = element.querySelector('input.herdr-row-name') !== null;
  element.querySelector('input.herdr-row-name')?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  assert.deepEqual({ hidden, kept, after: element.querySelector('input.herdr-row-name'), changes }, { hidden: true, kept: true, after: null, changes: [] });
});

// The folder of a new workspace is picked from those the page offers — typed before, where sessions ran, the latest
// first — listed under its box, to tap on a phone too; what is typed there narrows them, however its slashes lean. A
// folder picked goes into the box, names the workspace while it has no name of its own, and leaves nothing more offered
test('herdrSidebar_Should_OfferFoldersForNewWorkspace_ListedUnderItsBox', async () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, { ...noActions, folders: () => ['D:/dev/billing', '/home/ann/notes', 'D:/dev/shop'] }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  sidebar.newButton.click();
  await settled();
  const folder = element.querySelector('.herdr-new-folder');
  const name = element.querySelector('.herdr-new-name');
  assert.ok(folder instanceof window.HTMLInputElement && name instanceof window.HTMLInputElement);
  const offered = () => [...element.querySelectorAll('.herdr-new-folders button:not([hidden])')].map((one) => one.textContent);

  const all = offered();
  folder.value = 'd:\\DEV';
  folder.dispatchEvent(new window.Event('input', { bubbles: true }));
  const narrowed = offered();
  [...element.querySelectorAll('.herdr-new-folders button')].find((one) => one.textContent === 'D:/dev/shop')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { all, narrowed, picked: { folder: folder.value, name: name.value }, after: offered() },
    { all: ['D:/dev/billing', '/home/ann/notes', 'D:/dev/shop'], narrowed: ['D:/dev/billing', 'D:/dev/shop'], picked: { folder: 'D:/dev/shop', name: 'shop' }, after: [] },
  );
});

// The folders worked in are read again as the box changes: those the page learns of while the form is open — the
// history of sessions come late — are offered too
test('herdrSidebar_Should_OfferFoldersWorkedIn_AsThePageLearnsOfThem', async () => {
  /** @type {readonly string[]} */
  let known = [];
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, { ...noActions, folders: () => known }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  sidebar.newButton.click();
  await settled();
  const folder = element.querySelector('.herdr-new-folder');
  assert.ok(folder instanceof window.HTMLInputElement);

  known = ['D:/dev/shop', 'D:/dev/billing'];
  folder.value = 'shop';
  folder.dispatchEvent(new window.Event('input', { bubbles: true }));

  assert.deepEqual([...element.querySelectorAll('.herdr-new-folders button')].map((one) => one.textContent), ['D:/dev/shop']);
});

// The folders worked in that are gone from the disk — moved, deleted — are not offered: the viewer is asked which of
// them are there as the form opens, and they are offered once it has told — a list shifting under a finger as they
// went would have the wrong one tapped
test('herdrSidebar_Should_OfferOnlyFoldersWorkedInStillOnDisk', async () => {
  /** @type {(readonly string[])[]} */
  const asked = [];
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, {
    ...noActions,
    folders: () => ['D:/dev/shop', 'D:/old/billing', 'D:/dev/notes'],
    foldersThere: async (folders) => {
      asked.push(folders);
      return ['D:/dev/shop', 'D:/dev/notes'];
    },
  }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  sidebar.newButton.click();
  const offered = () => [...element.querySelectorAll('.herdr-new-folders button')].map((one) => one.textContent);

  const untold = offered();
  await settled();

  assert.deepEqual(
    { asked, untold, told: offered() },
    { asked: [['D:/dev/shop', 'D:/old/billing', 'D:/dev/notes']], untold: [], told: ['D:/dev/shop', 'D:/dev/notes'] },
  );
});

// The viewer out of reach cannot tell which of the folders worked in are there: they are all offered
test('herdrSidebar_Should_OfferAllFoldersWorkedIn_WhenViewerCannotTellWhichAreThere', async () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, { ...noActions, folders: () => ['D:/dev/shop', 'D:/old/billing'], foldersThere: async () => undefined }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  sidebar.newButton.click();
  await settled();

  assert.deepEqual([...element.querySelectorAll('.herdr-new-folders button')].map((one) => one.textContent), ['D:/dev/shop', 'D:/old/billing']);
});

// After the folders worked in, those found on the disk for what is typed are offered — as the viewer's computer writes
// paths, its example in the empty box too; an answer for what was typed before, coming later, is dropped
test('herdrSidebar_Should_OfferFoldersFoundOnDisk_AfterThoseWorkedIn', async () => {
  /** @type {Map<string, (found: readonly string[]) => void>} */
  const answers = new Map();
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, {
    ...noActions,
    separator: () => '\\',
    folders: () => ['D:\\dev\\shop', 'D:\\dev\\billing'],
    foldersOnDisk: (typed) => new Promise((answer) => void answers.set(typed, answer)),
  }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  sidebar.newButton.click();
  const folder = element.querySelector('.herdr-new-folder');
  assert.ok(folder instanceof window.HTMLInputElement);
  const offered = () => [...element.querySelectorAll('.herdr-new-folders button:not([hidden])')].map((one) => one.textContent);
  /** @param {string} typed */
  const type = (typed) => {
    folder.value = typed;
    folder.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  type('D:/dev/s');
  type('D:/dev/sh');
  answers.get('D:/dev/sh')?.(['D:\\dev\\Shop', 'D:\\dev\\shopping']);
  await settled();
  const found = offered();
  answers.get('D:/dev/s')?.(['D:\\dev\\site']);
  await settled();

  assert.deepEqual(
    { example: folder.placeholder, found, late: offered() },
    { example: 'Folder: D:\\dev\\app or ~\\app', found: ['D:\\dev\\shop', 'D:\\dev\\shopping'], late: ['D:\\dev\\shop', 'D:\\dev\\shopping'] },
  );
});

/**
 * The new workspace's form, opened: its name and folder boxes, and choosing a folder as the page does — typed, or picked
 * from those offered.
 */
function newWorkspaceForm() {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, noActions, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, undefined, '', new Map());
  sidebar.newButton.click();
  const name = element.querySelector('.herdr-new-name');
  const folder = element.querySelector('.herdr-new-folder');
  assert.ok(name instanceof window.HTMLInputElement && folder instanceof window.HTMLInputElement);
  /** @param {HTMLInputElement} box @param {string} text */
  const type = (box, text) => {
    box.value = text;
    box.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  return { name, choose: (/** @type {string} */ path) => type(folder, path), typeName: (/** @type {string} */ text) => type(name, text) };
}

// A new workspace given no name is named after its folder as the folder is chosen, however the path is written
test('herdrSidebar_Should_NameNewWorkspaceAfterItsFolder_WhenNoNameIsGiven', () => {
  const form = newWorkspaceForm();
  const namedAfter = (/** @type {string} */ path) => {
    form.choose(path);
    return form.name.value;
  };

  assert.deepEqual([namedAfter('D:/dev/billing'), namedAfter('/home/ann/notes/'), namedAfter('D:\\dev\\shop')], ['billing', 'notes', 'shop']);
});

// A name typed for the new workspace stays as typed whatever folder is chosen; cleared, it follows the folder again
test('herdrSidebar_Should_KeepNameTypedForNewWorkspace_WhenFolderIsChosen', () => {
  const form = newWorkspaceForm();

  form.typeName('review');
  form.choose('D:/dev/billing');
  const typed = form.name.value;
  form.typeName('');
  form.choose('D:/dev/shop');

  assert.deepEqual({ typed, cleared: form.name.value }, { typed: 'review', cleared: 'shop' });
});

// An agent idle — its answer seen, or nothing done yet — has no drawing beside it; one at work has its robots
test('herdrSidebar_Should_DrawNothing_ForIdleAgents', () => {
  const element = window.document.createElement('div');
  const working = { ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t2' ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) } : tab)) };

  createHerdrSidebar(element, noActions, page.overlays).render({ herdr: true, workspaces: [working] }, undefined, '', new Map());

  const drawn = [...element.querySelectorAll('.herdr-status')].map((lamp) => `${lamp.getAttribute('data-status')}: ${lamp.querySelector('svg') === null ? 'nothing' : 'drawn'}`);
  assert.deepEqual(drawn, ['idle: nothing', 'working: drawn', 'idle: nothing', 'idle: nothing']);
});

// An agent that finished shows its answer ready — its workspace too — until it is seen
test('herdrSidebar_Should_LightReadyAnswer_UntilSeen', () => {
  const element = window.document.createElement('div');
  const finished = { ...web, status: /** @type {const} */ ('done'), tabs: web.tabs.map((tab, index) => (index === 0 ? { ...tab, status: /** @type {const} */ ('done'), panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) } : tab)) };
  const sidebar = createHerdrSidebar(element, noActions, page.overlays);
  const lamps = () => [...element.querySelectorAll('.herdr-status')].map((lamp) => lamp.getAttribute('data-status'));

  sidebar.render({ herdr: true, workspaces: [finished] }, undefined, '', new Map());
  const unseen = lamps();
  sidebar.render({ herdr: true, workspaces: [finished] }, undefined, '', new Map([['w2:p1', 5]]));

  assert.deepEqual({ unseen, seen: lamps() }, { unseen: ['ready', 'ready', 'idle', 'idle'], seen: ['idle', 'idle', 'idle', 'idle'] });
});

// An agent at work shows its robots' story, not a lamp
test('herdrSidebar_Should_ShowRobotsStoryAtWork', () => {
  const element = window.document.createElement('div');
  const busy = { ...web, tabs: web.tabs.map((tab, index) => (index === 1 ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) } : tab)) };

  createHerdrSidebar(element, noActions, page.overlays).render({ herdr: true, workspaces: [busy] }, undefined, '', new Map());

  assert.deepEqual(
    [...element.querySelectorAll('.herdr-tabs .herdr-status')].map((lamp) => `${lamp.getAttribute('data-status')}:${lamp.querySelector('svg.robots') === null ? 'lamp' : 'robot'}`),
    ['working:robot', 'idle:lamp', 'idle:lamp'],
  );
});

// The tab switcher's row is the list's own: its session's title, its workspace's colour, and its robots going on with
// their story from where the list's are — not from the start, as a row drawn anew would
test('herdrSidebar_Should_DrawSwitcherRow_WithRobotsGoingOnFromList', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const element = window.document.createElement('div');
  const [first, second, third] = web.tabs;
  assert.ok(first !== undefined && second !== undefined && third !== undefined);
  const atWork = { ...second, panes: second.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) };
  const busy = { ...web, tabs: [first, atWork, third] };
  const pane = atWork.panes[0];
  assert.ok(pane !== undefined);
  const sidebar = createHerdrSidebar(element, noActions, page.overlays);
  sidebar.render({ herdr: true, workspaces: [busy] }, undefined, '', new Map());
  t.mock.timers.tick(4000);

  const row = sidebar.rowOf({ workspace: busy, tab: atWork, pane }, new Map());

  const robots = row.querySelector('svg.robots');
  assert.deepEqual(
    { title: row.querySelector('.herdr-tab-title')?.textContent, tinted: row.classList.contains('tinted'), elapsed: robots instanceof window.SVGElement ? robots.style.getPropertyValue('--elapsed') : undefined },
    { title: 'Upgrade to Node 24', tinted: true, elapsed: '4000ms' },
  );
});

// A workspace's agents at work all show its story — the workspace's own, by its name — so a session tells its project
test('herdrSidebar_Should_ShowWorkspacesOwnStoryForEachOfItsAgents', () => {
  const element = window.document.createElement('div');
  const busy = { ...web, status: /** @type {const} */ ('working'), tabs: web.tabs.map((tab) => ({ ...tab, status: /** @type {const} */ ('working'), panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) })) };

  createHerdrSidebar(element, noActions, page.overlays).render({ herdr: true, workspaces: [busy] }, undefined, '', new Map());

  const stories = [...element.querySelectorAll('svg.robots')].map((robots) => [...robots.classList].find((name) => name.startsWith('story-')));
  assert.deepEqual({ count: stories.length, distinct: [...new Set(stories)].length }, { count: 4, distinct: 1 });
});

// An agent that finished, its answer not seen, shows a robot at rest rather than a lamp
// The sessions' order is chosen at the head of their list: their lamps lit first, or the latest change first alone —
// the button names the order shown; a press goes to the other, and the list follows it at once
test('herdrSidebar_Should_SwitchSessionsOrder_BetweenLampsFirstAndLatestChangeFirst', () => {
  /** @type {import('../public/model/herdr.js').SessionOrder} */
  let order = 'lamps';
  /** @type {string[]} */
  const chosen = [];
  const element = window.document.createElement('div');
  const finished = { ...web, tabs: web.tabs.map((tab, index) => (index === 0 ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) } : tab)) };
  const sidebar = createHerdrSidebar(element, {
    ...noActions,
    sessionOrder: {
      value: () => order,
      choose: (next) => {
        chosen.push(next);
        order = next;
      },
    },
  }, page.overlays);
  const shown = () => ({ order: element.querySelector('.herdr-order')?.textContent, lamps: [...element.querySelectorAll('.herdr-tabs .herdr-status')].map((lamp) => lamp.getAttribute('data-status')) });

  sidebar.render({ herdr: true, workspaces: [finished] }, undefined, '', new Map());
  const lampsFirst = shown();
  element.querySelector('.herdr-order')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { lampsFirst, latestFirst: shown(), chosen },
    {
      lampsFirst: { order: 'Lamps first', lamps: ['ready', 'idle', 'idle'] },
      latestFirst: { order: 'Latest first', lamps: ['idle', 'ready', 'idle'] },
      chosen: ['activity'],
    },
  );
});

test('herdrSidebar_Should_ShowRobotAtRest_WhenAnswerIsReady', () => {
  const element = window.document.createElement('div');
  const finished = { ...web, tabs: web.tabs.map((tab, index) => (index === 0 ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) } : tab)) };

  createHerdrSidebar(element, noActions, page.overlays).render({ herdr: true, workspaces: [finished] }, undefined, '', new Map());

  assert.deepEqual(
    [...element.querySelectorAll('.herdr-tabs .herdr-status')].map((lamp) => `${lamp.getAttribute('data-status')}:${lamp.querySelector('svg.rests') === null ? 'lamp' : 'rest'}`),
    ['ready:rest', 'idle:lamp', 'idle:lamp'],
  );
});

// A finished agent's face has its workspace's joke beside it, by the workspace's number: the second's is a joint
test('herdrSidebar_Should_ShowWorkspacesJokeBesideFaceAtRest', () => {
  const element = window.document.createElement('div');
  /** @param {import('../public/model/herdr.js').HerdrWorkspace} workspace */
  const done = (workspace) => ({ ...workspace, status: /** @type {const} */ ('done'), tabs: workspace.tabs.map((tab) => ({ ...tab, status: /** @type {const} */ ('done'), panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) })) });
  const fourth = { ...web, id: 'w4', number: 4, label: 'api', tabs: web.tabs.map((tab) => ({ ...tab, id: tab.id.replace('w2', 'w4'), panes: tab.panes.map((one) => ({ ...one, id: one.id.replace('w2', 'w4'), session: undefined })) })) };

  createHerdrSidebar(element, noActions, page.overlays).render({ herdr: true, workspaces: [done(web), done(fourth)] }, undefined, '', new Map());

  const jokes = [...element.querySelectorAll('.herdr-workspace svg.rests')].map((face) => [...face.classList].find((name) => name.startsWith('joke-')));
  assert.deepEqual(jokes, ['joke-joint', 'joke-popper']);
});

// A workspace's icon is shown left of its name — the name without the emoji its user put ahead of it — and left of each
// session of it
test('herdrSidebar_Should_ShowWorkspacesIcon_LeftOfItsNameAndOfItsSessions', () => {
  const element = window.document.createElement('div');

  createHerdrSidebar(element, noActions, page.overlays).render({ herdr: true, workspaces: [{ ...web, label: '🦊 web', icon: '🦊' }] }, undefined, '', new Map());

  assert.deepEqual(
    {
      workspace: [...(element.querySelector('.herdr-workspace')?.children ?? [])].slice(0, 3).map((part) => part.textContent),
      sessions: [...element.querySelectorAll('.herdr-tab')].map((row) => row.firstElementChild?.textContent),
      where: element.querySelector('.herdr-tab-where')?.textContent?.split(' · ')[0],
    },
    { workspace: ['2', '🦊', 'web'], sessions: ['🦊', '🦊', '🦊'], where: 'web' },
  );
});

// A workspace's icon is picked by hand as it is named: kept ahead of its name in herdr
test('herdrSidebar_Should_PickWorkspacesIconByHand_AsItIsNamed', async () => {
  const { element, sidebar, changes } = changingSidebar();
  sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-icon-picker > button');
  pressIn(element, '.herdr-icon-at-hand > button');
  nameIn(element, 'shop');
  await new Promise((done) => setTimeout(done, 0));

  assert.deepEqual(changes, [['rename workspace', 'w2', `${workspaceIcons[0]} shop`]]);
});

// The emoji at hand are those put on tabs and workspaces last, the latest first, ahead of the usual ones — a
// workspace's in the sidebar, a new tab's in the tab bar; Lucide's icons stay in their own tab
test('iconPickers_Should_HaveIconsUsedLastAtHand_TheLatestFirst', () => {
  const recent = ['🍉', 'lucide:wallet@green', '🦊'];
  const element = window.document.createElement('div');
  createHerdrSidebar(element, { ...noActions, recentIcons: () => recent }, page.overlays).render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-icon-picker > button');
  const { bar, click } = barAboveSession('s1', web, { copies: true, recent });
  click('.herdr-tab-new');
  click('.herdr-icon-picker > button');
  /** The first ones at hand. @param {Element} root */
  const atHand = (root) => [...root.querySelectorAll('.herdr-icon-at-hand > button')].slice(0, 3).map((button) => button.textContent);

  assert.deepEqual({ workspace: atHand(element), tab: atHand(bar.element) }, { workspace: ['🍉', '🦊', '🐙'], tab: ['🍉', '🦊', '🚀'] });
});

/** The workspace web with an icon of its own, ahead of its name. */
const webWithIcon = { ...web, label: '🐙 web', icon: '🐙' };

// A click on the open workspace's icon — a second click, the first opened it — opens the icon picker at once, no naming
// first, the page staying where it is; the icon picked there is the workspace's: an emoji goes ahead of its name in herdr
test('herdrSidebar_Should_PickOpenWorkspacesIcon_FromClickOnIt', async () => {
  const { element, sidebar, changes } = changingSidebar();
  sidebar.render({ herdr: true, workspaces: [webWithIcon] }, undefined, '', new Map());
  const first = { stays: clickOn(element, '.herdr-workspace .workspace-icon'), picker: shownIn(window.document, '.herdr-icon-palette') };
  sidebar.render({ herdr: true, workspaces: [webWithIcon] }, { kind: 'session', id: 's1' }, '', new Map());

  const stays = clickOn(element, '.herdr-workspace.selected .workspace-icon');
  pressIn(window.document.body, '.herdr-icon-at-hand > button');
  await new Promise((done) => setTimeout(done, 0));

  assert.deepEqual({ first, stays, changes }, { first: { stays: false, picker: false }, stays: true, changes: [['rename workspace', 'w2', '🦊 web']] });
});

// The icons opened from a workspace's icon go away on Escape or on a press elsewhere, the workspace as it was; a press in
// them — a search being typed — keeps them
test('herdrSidebar_Should_PutIconsOpenedFromWorkspacesIconAway_OnEscapeOrPressElsewhere', () => {
  const { element, sidebar, changes } = changingSidebar();
  sidebar.render({ herdr: true, workspaces: [webWithIcon] }, { kind: 'session', id: 's1' }, '', new Map());
  const opened = () => shownIn(window.document, '.herdr-icon-palette');

  clickOn(element, '.herdr-workspace.selected .workspace-icon');
  // the keys go to them
  const focus = window.document.querySelector('.herdr-icon-palette')?.contains(window.document.activeElement);
  const escaped = escapes(1, () => ({ opened: opened() }));
  clickOn(element, '.herdr-workspace.selected .workspace-icon');
  page.press(window.document.querySelector('.herdr-icon-at-hand'));
  const afterPressIn = opened();
  page.press(window.document.body);

  assert.deepEqual(
    { focus, escaped, afterPressIn, afterPressElsewhere: opened(), changes },
    { focus: true, escaped: { seen: [{ opened: false }], leftToPage: 0 }, afterPressIn: true, afterPressElsewhere: false, changes: [] },
  );
});

// Lamps at work waver each in its own time — its own pace and moment, the same for it each time it is drawn — not all
// at once
test('herdrSidebar_Should_GiveEachLampAtWorkItsOwnTime', () => {
  const element = window.document.createElement('div');
  const working = { ...web, tabs: web.tabs.map((tab) => ({ ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) })) };
  const sidebar = createHerdrSidebar(element, noActions, page.overlays);
  /** @returns {string[]} */
  const times = () => [...element.querySelectorAll('.herdr-tab .herdr-status[data-status="working"]')].map((lamp) => (lamp instanceof window.HTMLElement ? `${lamp.style.getPropertyValue('--waver-delay')} ${lamp.style.getPropertyValue('--waver-duration')}` : ''));

  sidebar.render({ herdr: true, workspaces: [working] }, undefined, '', new Map());
  const first = times();
  sidebar.render({ herdr: true, workspaces: [working] }, undefined, 'x', new Map());
  sidebar.render({ herdr: true, workspaces: [working] }, undefined, '', new Map());

  assert.deepEqual({ distinct: new Set(first).size, again: times(), set: first.every((time) => /^-[\d.]+s [\d.]+s$/.test(time)) }, { distinct: 3, again: first, set: true });
});

// The lists stand still while the icons are open, and herdr's news wait: another row pressed is a link all the same
test("Another row pressed over a workspace's icons leads to its session or terminal, though herdr has news", () => {
  const { element, sidebar } = changingSidebar();
  const draw = (/** @type {string} */ label) => sidebar.render({ herdr: true, workspaces: [{ ...webWithIcon, label }] }, { kind: 'session', id: 's1' }, '', new Map());
  /** @type {string | null | undefined} */
  let ledTo;
  draw('web');
  page.press(element.querySelector('.herdr-workspace.selected .workspace-icon'));
  draw('shop');
  window.document.addEventListener('click', ({ target }) => void (ledTo = target instanceof window.Element ? target.closest('a')?.getAttribute('href') : undefined), { once: true });

  page.press(element.querySelector('.herdr-tab:not(.selected)'));

  assert.deepEqual({ ledTo, icons: shownIn(window.document, '.herdr-icon-palette'), workspace: element.querySelector('.herdr-name')?.textContent }, { ledTo: '#/pane/w2:p2', icons: false, workspace: 'shop' });
});

// A workspace's icon from Lucide is drawn from Lucide's sprite, in its colour
test('herdrSidebar_Should_DrawWorkspacesLucideIcon_InItsColour', () => {
  const element = window.document.createElement('div');

  createHerdrSidebar(element, noActions, page.overlays).render({ herdr: true, workspaces: [{ ...web, icon: 'lucide:wallet@green' }] }, undefined, '', new Map());

  const drawn = element.querySelector('.herdr-workspace .workspace-icon svg.lucide-icon');
  assert.deepEqual({ use: drawn?.querySelector('use')?.getAttribute('href'), color: drawn?.getAttribute('data-color') }, { use: '#lucide-wallet', color: 'green' });
});

// One of Lucide's icons is picked for a workspace as it is named, found by its words — "finance" finds a wallet — and
// kept for it by the viewer: herdr's name of it holds no emoji then
test('herdrSidebar_Should_PickLucideIconForWorkspace_FoundByItsWords', async () => {
  const { element, sidebar, changes } = changingSidebar();
  const settle = () => new Promise((done) => setTimeout(done, 0));
  sidebar.render({ herdr: true, workspaces: [{ ...web, label: '🦊 web', icon: '🦊' }] }, { kind: 'session', id: 's1' }, '', new Map());

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-icon-picker > button');
  pressIn(element, '.herdr-icon-tab[data-tab="icons"]');
  await settle();
  const search = element.querySelector('.herdr-icon-search');
  assert.ok(search instanceof window.HTMLInputElement);
  search.value = 'finance';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  const found = [...element.querySelectorAll('.herdr-icon-grid > button')].filter((one) => !one.hasAttribute('hidden')).map((one) => one.getAttribute('data-name'));
  pressIn(element, '.herdr-icon-grid > button:not([hidden])');
  nameIn(element, 'shop');
  await settle();

  assert.deepEqual({ found, changes }, { found: ['wallet', 'coins'], changes: [['rename workspace', 'w2', 'shop'], ['icon', 'w2', 'lucide:wallet']] });
});

// The open session idle — its agent not at work, its answer seen — is hidden from the list from its buttons, shown on a
// second click, until its agent changes state; one at work has none to hide it
test('herdrSidebar_Should_HideOpenIdleSession_FromItsButtons', async () => {
  const { element, sidebar, changes } = changingSidebar();
  const working = { ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t2' ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) } : tab)) };
  sidebar.render({ herdr: true, workspaces: [working] }, { kind: 'session', id: 's1' }, '', new Map());

  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-hide');
  await new Promise((done) => setTimeout(done, 0));
  sidebar.render({ herdr: true, workspaces: [working] }, { kind: 'pane', id: 'w2:p2' }, '', new Map());
  clickOn(element, '.herdr-tab.selected');
  const atWork = element.querySelector('.herdr-row-hide') !== null;

  assert.deepEqual({ changes, atWork }, { changes: [['hide', 'w2:p1']], atWork: false });
});

/** The workspace shop: one tab, its session idle. */
const shop = {
  id: 'w3',
  number: 3,
  label: 'shop',
  status: /** @type {const} */ ('idle'),
  activeTab: 'w3:t1',
  tabs: [{ id: 'w3:t1', number: 1, label: 'cart', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w3:p1', session: 's9', activity: 2 })] }],
};

// The open workspace is hidden from the list from its buttons, shown on a second click, and stays open: the list's end
// tells how many are hidden, its press shows them under it, dimmed, and a hidden one's buttons show it in the list again
test('herdrSidebar_Should_HideOpenWorkspace_AndShowHiddenOnesUnderListsEnd', async () => {
  const { element, sidebar, changes } = changingSidebar();
  const settle = () => new Promise((done) => setTimeout(done, 0));
  const names = () => [...element.querySelectorAll('.herdr-workspace')].map((row) => `${row.querySelector('.herdr-name')?.textContent}${row.classList.contains('herdr-workspace-hidden') ? ' (hidden)' : ''}`);
  sidebar.render({ herdr: true, workspaces: [web, shop] }, { kind: 'session', id: 's1' }, '', new Map());
  const noneHidden = element.querySelector('.herdr-workspaces-hidden') === null;

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-hide');
  await settle();
  sidebar.render({ herdr: true, workspaces: [{ ...web, hidden: /** @type {const} */ (true) }, shop] }, { kind: 'session', id: 's1' }, '', new Map());
  const listed = names();
  const told = element.querySelector('.herdr-workspaces-hidden')?.textContent;
  pressIn(element, '.herdr-workspaces-hidden');
  const opened = names();
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-show');
  await settle();

  assert.deepEqual({ noneHidden, listed, told, opened, changes }, { noneHidden: true, listed: ['shop'], told: '1 hidden', opened: ['shop', 'web (hidden)'], changes: [['hide workspace', 'w2'], ['show workspace', 'w2']] });
});

// The sessions hidden are left out of the list; its head tells how many, and its button shows them again
test('herdrSidebar_Should_LeaveHiddenSessionsOut_And_ShowThemAgainFromListsHead', async () => {
  const { element, sidebar, changes } = changingSidebar();
  const noneHidden = element.querySelector('.herdr-hidden-show') === null;
  const hiding = { ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t3' ? { ...tab, panes: tab.panes.map((one) => ({ ...one, hidden: /** @type {const} */ (true) })) } : tab)) };
  sidebar.render({ herdr: true, workspaces: [hiding] }, undefined, '', new Map());

  const listed = [...element.querySelectorAll('.herdr-tab')].map((row) => row.getAttribute('href'));
  const shown = element.querySelector('.herdr-hidden-show')?.textContent;
  pressIn(element, '.herdr-hidden-show');
  await new Promise((done) => setTimeout(done, 0));

  assert.deepEqual({ noneHidden, listed, shown, changes }, { noneHidden: true, listed: ['#/pane/w2:p2', '#/s1'], shown: '1 hidden', changes: [['show hidden']] });
});

// On a phone a press on a workspace's row in the sidebar goes to the workspace: its icon is picked from the icon at the
// head of its tabs, over the open session — a press opens the icons, the one picked is the workspace's at once: an emoji
// goes ahead of its name in herdr; a press elsewhere puts them away, nothing picked
test('tabBar_Should_PickWorkspacesIcon_FromItsIconAtTheHeadOfItsTabs', async () => {
  const { bar, asked, click } = barAboveSession('s1', webWithIcon);
  window.document.body.append(bar.element);

  click('.herdr-chip-icon');
  const opened = window.document.querySelector('.herdr-icon-palette') !== null;
  page.press(window.document.body);
  const away = window.document.querySelector('.herdr-icon-palette') === null;
  click('.herdr-chip-icon');
  window.document.querySelector('.herdr-icon-at-hand > button')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await settled();
  bar.element.remove();

  assert.deepEqual({ opened, away, asked, left: window.document.querySelector('.herdr-icon-palette') === null }, { opened: true, away: true, asked: [['rename workspace', 'w2', '🦊 web']], left: true });
});

/**
 * The tab bar laid out as a browser would — jsdom lays nothing out: its tabs side by side, 100px apart, each 80px wide
 * from 50px — with a pointer that presses, moves and lets go over it.
 * @param {ReturnType<typeof barAboveSession>['bar']} bar
 */
function laidOut(bar) {
  window.document.body.append(bar.element);
  const box = (/** @type {number} */ left, /** @type {number} */ width) => () => ({ left, right: left + width, width, top: 0, bottom: 30, height: 30, x: left, y: 0, toJSON: () => undefined });
  Object.defineProperty(bar.element, 'getBoundingClientRect', { value: box(0, 1000) });
  /** The tabs as they stand now — the bar draws them anew once a move is done — each at its place. */
  const layOut = () => [...bar.element.querySelectorAll('.herdr-chip')].forEach((chip, at) => Object.defineProperty(chip, 'getBoundingClientRect', { value: box(50 + 100 * at, 80), configurable: true }));
  layOut();
  const chip = (/** @type {string} */ text) => {
    const found = [...bar.element.querySelectorAll('.herdr-chip')].find((one) => one.textContent === text);
    assert.ok(found instanceof window.HTMLElement, `no tab ${text}`);
    return found;
  };
  /** @param {string} type @param {EventTarget} at @param {number} x @param {string} pointerType */
  const pointer = (type, at, x, pointerType) => at.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0, pointerId: 1, pointerType, isPrimary: true }));
  return {
    chip,
    layOut,
    order: () => [...bar.element.querySelectorAll('.herdr-chip')].map((one) => one.textContent),
    press: (/** @type {string} */ text, /** @type {number} */ x, pointerType = 'mouse') => pointer('pointerdown', chip(text), x, pointerType),
    move: (/** @type {number} */ x, pointerType = 'mouse') => pointer('pointermove', window, x, pointerType),
    release: (/** @type {number} */ x, pointerType = 'mouse') => pointer('pointerup', window, x, pointerType),
    /** A click on the tab, as the browser makes one after its button is let go. */
    click: (/** @type {string} */ text) => chip(text).dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })),
  };
}

// A tab is dragged with the mouse to another place among the tabs: it goes there at once and herdr is asked to move it —
// the place counted between the tabs as they stood; the click the drag ends with does nothing — the open tab's buttons
// stay away; a tab let go where it was moves nowhere
test('tabBar_Should_MoveTabDraggedWithMouse_ToWhereItIsLetGo', async () => {
  const { bar, asked } = barAboveSession();
  const tabs = laidOut(bar);

  tabs.press('s1', 90);
  tabs.move(200);
  tabs.move(360);
  tabs.release(360);
  tabs.click('s1');
  const dropped = { order: tabs.order(), buttons: bar.element.querySelector('.herdr-tab-actions:not([hidden])') !== null };
  await settled();
  tabs.layOut();
  tabs.press('node-24', 190);
  tabs.move(205);
  tabs.release(205);
  await settled();

  assert.deepEqual({ dropped, asked }, { dropped: { order: ['node-24', 'notes', 's1'], buttons: false }, asked: [['move', 'w2:t1', '3']] });
});

/**
 * The sidebar's rows of workspaces web (w2) and recipes (w3), as a drag reaches them: recipes' past x 2000, web's past
 * x 3000 — nothing between the bar and them.
 */
function workspaceRowsAt() {
  const row = (/** @type {string} */ id) => Object.assign(window.document.createElement('a'), { className: 'herdr-workspace' });
  const [recipes, own] = [row('w3'), row('w2')];
  recipes.dataset.workspace = 'w3';
  own.dataset.workspace = 'w2';
  window.document.body.append(recipes, own);
  return { recipes, own, elementAt: (/** @type {number} */ x) => (x >= 3000 ? own : x >= 2000 ? recipes : undefined) };
}

// A tab dragged off the bar onto another workspace in the sidebar goes there: the workspace lit while the tab is over it,
// herdr asked to move it there, the bar's tabs as they stood; over its own workspace it is not let go there, nor moved
// among the tabs
test('tabBar_Should_MoveTabDraggedOntoAnotherWorkspace', async () => {
  const rows = workspaceRowsAt();
  const { bar, asked } = barAboveSession('s1', web, { copies: true, elementAt: rows.elementAt });
  const tabs = laidOut(bar);

  tabs.press('s1', 90);
  tabs.move(200);
  tabs.move(2100);
  const lit = { recipes: rows.recipes.classList.contains('drop-into'), own: rows.own.classList.contains('drop-into') };
  tabs.release(2100);
  await settled();
  tabs.layOut();
  tabs.press('node-24', 190);
  tabs.move(260);
  tabs.move(3100);
  const ownLit = rows.own.classList.contains('drop-into');
  tabs.release(3100);
  await settled();

  assert.deepEqual(
    { lit, ownLit, asked, order: tabs.order(), stillLit: [rows.recipes, rows.own].some((one) => one.classList.contains('drop-into')) },
    { lit: { recipes: true, own: false }, ownLit: false, asked: [['to workspace', 'w2:t1', 'w3']], order: ['s1', 'node-24', 'notes'], stillLit: false },
  );
});

// A session's row in the sidebar dragged onto another workspace takes its tab there; the sessions stay in their order,
// no place among them marked while it is over them
test('herdrSidebar_Should_MoveSessionsTabDraggedOntoAnotherWorkspace', async () => {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  /** @type {string[][]} */
  const moved = [];
  const recipes = { ...web, id: 'w3', number: 3, label: 'recipes', activeTab: 'w3:t1', tabs: [{ id: 'w3:t1', number: 1, label: 'soups', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w3:p1', session: 's9' })] }] };
  /** @type {HTMLElement | undefined} */
  let target;
  const sidebar = createHerdrSidebar(element, {
    ...noActions,
    moveToWorkspace: async (tab, workspace) => {
      moved.push([tab, workspace]);
      return { ok: true };
    },
    elementAt: (x) => (x >= 2000 ? target : undefined),
  }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web, recipes] }, undefined, '', new Map());
  const recipesRow = element.querySelector('.herdr-workspace[data-workspace="w3"]');
  assert.ok(recipesRow instanceof window.HTMLElement, 'no row for recipes');
  target = recipesRow;
  const row = [...element.querySelectorAll('.herdr-tabs .herdr-tab')].find((one) => one.textContent?.includes('Fix the flaky checkout test'));
  assert.ok(row instanceof window.HTMLElement, 'no row for the session');
  const pointer = (/** @type {string} */ type, /** @type {EventTarget} */ at, /** @type {number} */ x) => at.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  const order = () => [...element.querySelectorAll('.herdr-tabs .herdr-tab')].map((one) => one.querySelector('.herdr-tab-title')?.textContent);
  const before = order();

  pointer('pointerdown', row, 50);
  pointer('pointermove', window, 70);
  const marked = element.querySelector('.drop-before, .drop-after') !== null;
  pointer('pointermove', window, 2100);
  const lit = recipesRow.classList.contains('drop-into');
  pointer('pointerup', window, 2100);
  await settled();

  assert.deepEqual({ marked, lit, moved, order: order() }, { marked: false, lit: true, moved: [['w2:t1', 'w3']], order: before });
});

// On a phone a swipe across the tabs scrolls them: a tab is dragged once a finger rests on it a moment
test('tabBar_Should_DragTabUnderFinger_OnlyAfterItRestsOnIt', async () => {
  const { bar, asked } = barAboveSession();
  const tabs = laidOut(bar);

  tabs.press('notes', 290, 'touch');
  tabs.move(150, 'touch');
  tabs.release(150, 'touch');
  const swiped = [...asked];
  tabs.press('notes', 290, 'touch');
  await new Promise((resolve) => setTimeout(resolve, 400));
  tabs.move(60, 'touch');
  tabs.release(60, 'touch');
  await settled();

  assert.deepEqual({ swiped, asked }, { swiped: [], asked: [['move', 'w2:t3', '0']] });
});

// Another session opened: the rows stay as they are — their robots go on — only which one is open moves, and its
// workspace's row goes to its tab, the one opened there last
test('herdrSidebar_Should_MoveWhatIsOpen_AndTabItsWorkspaceGoesTo_KeepingRowsAsTheyAre', () => {
  const element = window.document.createElement('div');
  /** @type {import('../public/model/herdr.js').Opened} */
  let opened = { kind: 'session', id: 's1' };
  const sidebar = createHerdrSidebar(element, { ...noActions, recentTabs: () => [opened] }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, opened, '', new Map());
  const rowsBefore = [...element.querySelectorAll('.herdr-workspace, .herdr-tab')];

  opened = { kind: 'session', id: 's3' };
  sidebar.render({ herdr: true, workspaces: [web] }, opened, '', new Map());
  const rowsAfter = [...element.querySelectorAll('.herdr-workspace, .herdr-tab')];

  assert.deepEqual(
    { same: rowsAfter.length === rowsBefore.length && rowsAfter.every((row, at) => row === rowsBefore[at]), open: rowsAfter.filter((row) => row.classList.contains('selected')).map((row) => row.getAttribute('href')) },
    { same: true, open: ['#/s3', '#/s3'] },
  );
});

test('The strip plus and Alt+T use the same new-tab popup as the tab menu, outside the scrolling strip', () => {
  const { bar, click } = barAboveSession('s3');
  for (const open of [() => click('.herdr-tab-new'), () => bar.addTabBeside()]) {
    open();
    const field = bar.element.querySelector('input.herdr-tab-new-name');
    assert.ok(field instanceof window.HTMLInputElement);
    assert.ok(field.closest('.herdr-tab-actions:not([hidden])'));
    assert.equal(field.closest('.herdr-tab-strip'), null);
    click('.herdr-tab-new-cancel');
    assert.equal(bar.element.querySelector('.herdr-tab-actions:not([hidden])'), null);
  }
});

test('Session rows show the active or muted microphone alongside the agent status', () => {
  const sidebar = document.createElement('div');
  const list = createHerdrSidebar(sidebar, noActions, page.overlays);
  const { bar } = barAboveSession('s1');
  for (const voice of /** @type {const} */ (['live', 'muted'])) {
    const pane = paneOf({ id: 'w2:p1', session: 's1', agent: 'codex', status: 'working', voice });
    const tab = { id: 'w2:t1', number: 1, label: 'Review', status: pane.status, panes: [pane] };
    const workspace = { ...web, tabs: [tab] };
    const layout = { herdr: true, workspaces: [workspace] };
    const opened = { kind: /** @type {const} */ ('session'), id: 's1' };
    list.render(layout, opened, '', new Map());
    bar.render(layout, opened, new Map());
    const switcher = list.rowOf({ workspace, tab, pane }, new Map());
    const glyph = icon(voice === 'live' ? 'mic' : 'micOff');
    for (const row of [sidebar.querySelector('.herdr-tab'), switcher, bar.element.querySelector('.herdr-chip'), sidebar.querySelector('.herdr-workspace')]) {
      const indicator = row?.querySelector('.voice-lamp');
      assert.ok(indicator);
      assert.ok(indicator.querySelector('.icon')?.isEqualNode(glyph), 'Expected the microphone icon for ' + voice);
      assert.equal(indicator.getAttribute('aria-label'), voice === 'live' ? 'Voice mode · microphone on' : 'Voice mode · microphone muted');
    }
    assert.equal(sidebar.querySelector('.herdr-tab .herdr-status')?.getAttribute('data-status'), 'working');
  }
});

test('Tabs keep their agent lamp and show a separate voice lamp for each connected microphone, including muted calls', () => {
  const { bar } = barAboveSession('s1');
  const sidebar = document.createElement('div');
  const list = createHerdrSidebar(sidebar, noActions, page.overlays);
  const opened = { kind: /** @type {const} */ ('session'), id: 's1' };
  const show = (/** @type {boolean} */ enabled) => {
    const tabs = web.tabs.map((tab, index) => ({
      ...tab, panes: tab.panes.map((pane) => ({ ...pane, agent: 'codex', session: 's' + (index + 1),
        ...(enabled && index < 2 ? { voice: index === 0 ? /** @type {const} */ ('muted') : /** @type {const} */ ('live') } : {}) })),
    }));
    const layout = { herdr: true, workspaces: [{ ...web, tabs }] };
    bar.render(layout, opened, new Map());
    list.render(layout, opened, '', new Map());
  };
  show(true);
  const chips = [...bar.element.querySelectorAll('.herdr-chip')];
  assert.deepEqual(chips.map((chip) => chip.querySelector('.voice-lamp')?.getAttribute('data-voice')), ['muted', 'live', undefined]);
  assert.equal(chips[1]?.querySelector('.herdr-status')?.getAttribute('data-status'), 'working');
  assert.equal(sidebar.querySelector('.herdr-tab[href="#/s1"] .voice-lamp')?.getAttribute('data-voice'), 'muted');
  show(false);
  assert.equal(bar.element.querySelector('.voice-lamp'), null);
  assert.equal(sidebar.querySelector('.voice-lamp'), null);
});

test('Clicking outside the new tab form dismisses it without creating a tab or closing it during folder and icon selection', () => {
  const { bar, asked, click } = barAboveSession('s3');
  const outside = window.document.createElement('main');
  window.document.body.replaceChildren(bar.element, outside);
  const openFromMenu = () => {
    click('.herdr-chip.selected');
    click('.herdr-tab-add');
  };
  const form = () => bar.element.querySelector('.herdr-tab-new-name');
  for (const open of [() => click('.herdr-tab-new'), () => bar.addTabBeside(), openFromMenu]) {
    open();
    const field = form();
    assert.ok(field instanceof window.HTMLInputElement);
    field.value = 'Review';
    field.click();
    click('.herdr-tab-icon');
    click('.herdr-icon-palette button');
    click('.herdr-tab-new-folder');
    const folder = tabFolderBox();
    assert.ok(folder instanceof window.HTMLInputElement);
    folder.click();
    assert.equal(form(), field);
    assert.equal(field.value, 'Review');

    page.press(outside);
    assert.equal(form(), null);
    assert.equal(tabFolderBox(), null);
    assert.equal(bar.element.querySelector('.herdr-tab-actions:not([hidden])'), null);
  }
  assert.deepEqual(asked, []);
  window.document.body.replaceChildren();
});

/** A workspace of five tabs, every other one outside the folder the lists are narrowed to; each named by its letter. */
const narrowedShop = {
  ...web,
  id: 'w7',
  label: 'shop',
  tabs: ['a', 'b', 'c', 'd', 'e'].map((name, at) => ({ id: `w7:${name}`, number: at + 1, label: name, status: /** @type {const} */ ('idle'), ...(at % 2 === 0 ? {} : { outside: /** @type {const} */ (true) }), panes: [paneOf({ id: `w7:p${name}`, session: `s-${name}`, activity: at })] })),
};

// The lists narrowed to a folder: the bar has its tabs alone, and the open one wherever it is; a tab dragged among them
// goes between the same tabs in herdr, which has the others too; closing goes to the next one shown
test('The tab bar narrowed to a folder moves and closes tabs among those shown', async () => {
  const { bar, asked } = barAboveSession('s-a', narrowedShop);
  const tabs = laidOut(bar);
  assert.deepEqual(tabs.order(), ['a', 'c', 'e']);

  tabs.press('a', 90);
  tabs.move(200);
  tabs.move(360);
  tabs.release(360);
  await settled();
  tabs.layOut();
  tabs.press('e', 290);
  tabs.move(200);
  tabs.move(140);
  tabs.release(140);
  await settled();
  assert.deepEqual(asked, [['move', 'w7:a', '5'], ['move', 'w7:e', '2']]);

  const closing = barAboveSession('s-a', narrowedShop);
  for (const press of ['.herdr-chip.selected', '.herdr-tab-close', '.herdr-tab-confirm-close']) closing.click(press);
  await settled();
  assert.deepEqual(closing.asked, [['close', 'w7:a'], ['open', '#/s-c']]);
  assert.deepEqual(laidOut(barAboveSession('s-b', narrowedShop).bar).order(), ['a', 'b', 'c', 'e'], 'the open tab is there though outside');
});

test('The sidebar narrowed to a folder lists its workspaces, their status in it, and its sessions alone', () => {
  const element = window.document.createElement('div');
  const trips = { ...web, id: 'w8', number: 8, label: 'trips', tabs: [{ id: 'w8:t1', number: 1, label: 'may', status: /** @type {const} */ ('blocked'), outside: /** @type {const} */ (true), panes: [paneOf({ id: 'w8:p1', status: 'blocked', session: 's-may' })] }] };
  createHerdrSidebar(element, { ...noActions, recentTabs: () => [{ kind: 'session', id: 's-b' }, { kind: 'session', id: 's-c' }] }, page.overlays).render({ herdr: true, workspaces: [{ ...narrowedShop, status: 'blocked' }, trips] }, undefined, '', new Map());

  assert.deepEqual(
    [...element.querySelectorAll('.herdr-workspace')].map((row) => [row.querySelector('.herdr-name')?.textContent, row.getAttribute('href'), row.querySelector('.herdr-status')?.getAttribute('data-status')]),
    [['shop', '#/s-c', 'idle']],
  );
  assert.deepEqual([...element.querySelectorAll('.herdr-tab')].map((row) => row.getAttribute('href')), ['#/s-e', '#/s-c', '#/s-a']);
  assert.match(element.querySelector('.herdr-tabs-head')?.textContent ?? '', /^Sessions · 3/);
});

// A workspace dragged in the sidebar goes to another place among them: the place told to herdr counts the ones left out of
// the list too — hidden by their user, or with nothing in the folder the lists are narrowed to; the ones hidden, shown at
// the list's end, are not dragged themselves
test('A workspace dragged in the sidebar moves among all herdr has, those left out of the list counted', async () => {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  /** @type {[string, number][]} */
  const moved = [];
  const sidebar = createHerdrSidebar(element, { ...noActions, moveWorkspace: async (workspace, place) => { moved.push([workspace, place]); return { ok: true }; } }, page.overlays);
  /** @param {string} id @param {Partial<import('../public/model/herdr.js').HerdrWorkspace>} [more] */
  const workspace = (id, more = {}) => ({ ...web, id, label: id, tabs: [{ id: `${id}:t1`, number: 1, label: 'one', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: `${id}:p1` })] }], ...more });
  sidebar.render({ herdr: true, workspaces: [workspace('a'), workspace('b', { hidden: true }), workspace('c'), workspace('d', { hidden: true })] }, undefined, '', new Map());
  element.querySelector('.herdr-workspaces-hidden')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const rows = () => [...element.querySelectorAll('.herdr-workspace')].filter((row) => row instanceof window.HTMLElement);
  assert.deepEqual(rows().map((row) => row.dataset.workspace), ['a', 'c', 'b', 'd']);
  /** Drags a row to a height, each row 30px tall, one under another. @param {string} id @param {number} to */
  const drag = async (id, to) => {
    rows().forEach((row, at) => Object.defineProperty(row, 'getBoundingClientRect', { value: () => ({ top: 30 * at, height: 30, bottom: 30 * at + 30, left: 0, right: 200, width: 200 }), configurable: true }));
    const at = rows().findIndex((row) => row.dataset.workspace === id);
    /** @param {string} type @param {EventTarget | undefined} on @param {number} y */
    const pointer = (type, on, y) => on?.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: 50, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    pointer('pointerdown', rows()[at], 30 * at + 5);
    pointer('pointermove', window, (30 * at + 5 + to) / 2);
    pointer('pointermove', window, to);
    pointer('pointerup', window, to);
    await settled();
  };

  await drag('a', 200);
  await drag('c', 2);
  await drag('b', 2);

  element.remove();
  assert.deepEqual(moved, [['a', 3], ['c', 0]]);
});

/** Workspaces in groups — notes in none, api and web in Work, trips in Home — with what the sidebar asks to change recorded, and the groups chosen to be shown. */
function groupedSidebar() {
  const element = window.document.createElement('div');
  window.document.body.replaceChildren(element);
  /** @type {(string | number | undefined)[][]} */
  const changes = [];
  /** @param {(string | number | undefined)[]} change @returns {Promise<import('../public/model/herdr.js').TabChange>} */
  const done = async (...change) => {
    changes.push(change);
    return { ok: true };
  };
  /** @type {import('../public/model/group-filter.js').GroupsShown} */
  let shown = { kind: 'all' };
  const groupsShown = {
    value: () => shown,
    /** @param {import('../public/model/group-filter.js').GroupsShown} next */
    choose: (next) => {
      shown = next;
      draw();
    },
  };
  const sidebar = createHerdrSidebar(element, { ...noActions, groupsShown, moveWorkspace: (id, place) => done('move', id, place), groupWorkspace: (id, group) => done('group', id, group), renameGroup: (name, to) => done('rename group', name, to), moveGroup: (name, before) => done('move group', name, before) }, page.overlays);
  /** @param {string} id @param {string} [group] */
  const workspace = (id, group) => ({ ...web, id, label: id, ...(group === undefined ? {} : { group }), tabs: [{ id: `${id}:t1`, number: 1, label: 'one', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: `${id}:p1` })] }] });
  const layout = { herdr: true, groups: ['Home', 'Work'], workspaces: [workspace('api', 'Work'), workspace('notes'), workspace('trips', 'Home'), workspace('web', 'Work')] };
  /** @param {string} [openedPane] */
  const draw = (openedPane) => sidebar.render(markHiddenGroups(layout, shown), openedPane === undefined ? undefined : { kind: 'pane', id: openedPane }, '', new Map());
  draw();
  const rows = () => [...element.querySelectorAll('.herdr-group, .herdr-workspace')].filter((row) => row instanceof window.HTMLElement);
  const names = () => rows().map((row) => (row.classList.contains('herdr-group') ? `[${row.textContent}]` : String(row.dataset.workspace)));
  /** Drags a row to the top of another — past the last one's end, none named — each 30px tall, one under another. @param {string} from @param {string} [to] */
  const drag = async (from, to) => {
    rows().forEach((row, at) => Object.defineProperty(row, 'getBoundingClientRect', { value: () => ({ top: 30 * at, height: 30, bottom: 30 * at + 30, left: 0, right: 200, width: 200 }), configurable: true }));
    const at = names().indexOf(from);
    const y = to === undefined ? 30 * rows().length + 5 : 30 * names().indexOf(to) + 2;
    /** @param {string} type @param {EventTarget | undefined} on @param {number} clientY */
    const pointer = (type, on, clientY) => on?.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: 50, clientY, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    pointer('pointerdown', rows()[at], 30 * at + 15);
    pointer('pointermove', window, (30 * at + 15 + y) / 2);
    pointer('pointermove', window, y);
    pointer('pointerup', window, y);
    await settled();
  };
  /** @param {string} selector @param {string} value @param {string} key */
  const type = async (selector, value, key) => {
    const box = element.querySelector(selector);
    assert.ok(box instanceof window.HTMLInputElement, selector);
    box.value = value;
    box.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await settled();
  };
  /** Presses a button of a group's head. @param {string} head @param {string} selector */
  const pressOn = (head, selector) => pressIn(rows()[names().indexOf(head)] ?? element, selector);
  return { element, changes, draw, names, drag, type, pressOn, shown: groupsShown.value };
}

test('The workspaces stand in the sidebar by their groups, each under its name', () => {
  assert.deepEqual(groupedSidebar().names(), ['[Home]', 'trips', '[Work]', 'api', 'web', '[No group]', 'notes']);
});

// The workspaces in no group are one more group here. Shown alone, a group has nothing to be hidden from: its button
// brings the others back
test("A group is shown alone from its head, and the others again by the same button", () => {
  const { element, names, pressOn, shown } = groupedSidebar();
  pressOn('[Work]', '.herdr-group-only');
  assert.deepEqual([names(), shown()], [['[Work]', 'api', 'web'], { kind: 'only', group: 'Work' }]);
  assert.deepEqual([element.querySelector('.herdr-group-only')?.getAttribute('aria-pressed'), element.querySelector('.herdr-group-hide')], ['true', null]);

  pressOn('[Work]', '.herdr-group-only');
  assert.deepEqual([names().length, shown()], [7, { kind: 'all' }]);

  pressOn('[No group]', '.herdr-group-only');
  assert.deepEqual(names(), ['[No group]', 'notes']);
});

test('Groups are hidden from their heads, one after another', () => {
  const { changes, names, pressOn, shown } = groupedSidebar();
  pressOn('[Home]', '.herdr-group-hide');
  assert.deepEqual(names(), ['[Work]', 'api', 'web', '[No group]', 'notes']);
  pressOn('[No group]', '.herdr-group-hide');
  assert.deepEqual([names(), shown()], [['[Work]', 'api', 'web'], { kind: 'without', groups: ['Home', undefined] }]);
  assert.deepEqual(changes, [], 'herdr and the groups themselves stay as they are');
});

// The open workspace's buttons, shown by a second click, have one for its group: the groups there are, a new one named, or
// none; Escape puts the choice away with nothing changed
test('A workspace is put in a group from its row, in one there is, in a new one or in none', async () => {
  const { element, changes, draw, type } = groupedSidebar();
  const choices = () => [...element.querySelectorAll('.herdr-group-choice')].map((one) => `${one.textContent}${one.getAttribute('aria-pressed') === 'true' ? ' (now)' : ''}`);
  const open = () => {
    draw('api:p1');
    clickOn(element, '.herdr-workspace.selected');
    pressIn(element, '.herdr-row-group');
  };

  open();
  assert.deepEqual(choices(), ['Home', 'Work (now)', 'No group']);
  pressIn(element, '.herdr-group-choice');
  await settled();
  assert.equal(element.querySelector('.herdr-group-pick'), null);
  open();
  pressIn(element, '.herdr-group-choice:last-of-type');
  await settled();
  open();
  await type('.herdr-group-new', 'Side projects', 'Enter');
  open();
  await type('.herdr-group-new', 'Not this', 'Escape');

  assert.equal(element.querySelector('.herdr-group-pick'), null);
  assert.deepEqual(changes, [['group', 'api', 'Home'], ['group', 'api', undefined], ['group', 'api', 'Side projects']]);
});

// The groups go with the row's buttons once one is picked, and the focus was on one of them: it goes to the row. A press among
// them is no press elsewhere
for (const [how, put] of /** @type {readonly [string, (sidebar: ReturnType<typeof groupedSidebar>) => unknown][]} */ ([
  ['picked', ({ element }) => page.press(element.querySelector('.herdr-group-choice'))],
  ['named in the box pressed', ({ element, type }) => {
    page.press(element.querySelector('.herdr-group-new'));
    return type('.herdr-group-new', 'Side projects', 'Enter');
  }],
])) {
  test(`The focus goes to a workspace's row once its group is ${how}`, async () => {
    const sidebar = groupedSidebar();
    sidebar.draw('api:p1');
    for (const selector of ['.herdr-workspace.selected', '.herdr-row-group']) page.press(sidebar.element.querySelector(selector));

    await put(sidebar);
    await settled();

    const row = sidebar.element.querySelector('.herdr-workspace.selected');
    assert.deepEqual({ groups: sidebar.element.querySelector('.herdr-group-pick'), focus: row !== null && window.document.activeElement === row }, { groups: null, focus: true });
  });
}

test("A group's name pressed is renamed in place", async () => {
  const { element, changes, names, type } = groupedSidebar();
  pressIn(element, '.herdr-group-label');
  await type('.herdr-group-name', 'House', 'Enter');
  pressIn(element, '.herdr-group-label');
  await type('.herdr-group-name', 'Other', 'Escape');
  assert.deepEqual([changes, names()], [[['rename group', 'Home', 'House']], ['[Home]', 'trips', '[Work]', 'api', 'web', '[No group]', 'notes']]);
});

// herdr's order: api, notes, trips, web. A workspace let go under a group's name joins the group, and stands in herdr
// beside its neighbour there; let go in its own group it only moves; a group's name takes its group along, the head of
// those in none stays
test('Dragging puts a workspace in the group it is let go in, and moves a group by its name', async () => {
  const { changes, drag } = groupedSidebar();
  await drag('notes', 'trips');
  await drag('web', 'api');
  await drag('trips', 'notes');
  await drag('[No group]', '[Home]');
  await drag('[Work]', '[Home]');
  await drag('[Home]');

  assert.deepEqual(changes, [
    ['group', 'notes', 'Home'],
    ['move', 'web', 0],
    ['move', 'trips', 1],
    ['group', 'trips', undefined],
    ['move group', 'Work', 'Home'],
    ['move group', 'Home', undefined],
  ]);
});

// Whatever is open in the sidebar's rows closes on one Escape, wherever the focus is, and the page has nothing left to do:
// the agent at work goes on, a file open beside stays open. The focus goes back to the row, drawn anew by then
for (const [what, steps] of /** @type {const} */ ([
  ["the open row's buttons", ['.herdr-workspace.selected']],
  ["the question whether to close a session's tab", ['.herdr-tab.selected', '.herdr-row-close']],
  ["a workspace's name being typed", ['.herdr-workspace.selected', '.herdr-row-rename']],
  ['the groups to put a workspace in', ['.herdr-workspace.selected', '.herdr-row-group']],
])) {
  test(`Escape closes ${what} in the sidebar and leaves the page as it is`, () => {
    const { element, sidebar, changes } = changingSidebar();
    sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());
    const isOpen = () => element.querySelector('.herdr-row-actions, .herdr-row-name, .herdr-group-pick') !== null;
    const open = () => {
      for (const step of steps) page.press(element.querySelector(step));
      return isOpen();
    };

    const opened = open();
    const inIt = escapes(1, () => ({ open: isOpen(), focus: window.document.activeElement === element.querySelector(steps[0]) }));
    open();
    const before = page.agentStopped();
    page.escape(window.document.body);

    assert.deepEqual(
      { opened, inIt, onPage: { open: isOpen(), leftToPage: page.agentStopped() - before }, changes },
      { opened: true, inIt: { seen: [{ open: false, focus: true }], leftToPage: 0 }, onPage: { open: false, leftToPage: 0 }, changes: [] },
    );
  });
}

test("The open row's buttons go as another session is opened, whose Escape is its own", () => {
  const { element, sidebar } = changingSidebar();
  const open = (/** @type {string} */ id) => sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id }, '', new Map());
  open('s1');
  page.press(element.querySelector('.herdr-tab.selected'));
  const before = page.agentStopped();

  open('s3');
  page.escape(window.document.body);

  assert.deepEqual(
    { buttons: element.querySelector('.herdr-row-actions'), open: [...element.querySelectorAll('.herdr-tab.selected')].map((row) => row.getAttribute('href')), leftToPage: page.agentStopped() - before },
    { buttons: null, open: ['#/s3'], leftToPage: 1 },
  );
});

// herdr is looked at every few seconds: with nothing new there the buttons stay
test("herdr's news put the open row's buttons away without taking the focus from the page", () => {
  const { element, sidebar } = changingSidebar();
  const draw = (/** @type {string} */ label) => sidebar.render({ herdr: true, workspaces: [{ ...web, label }] }, { kind: 'session', id: 's1' }, '', new Map());
  const areThere = () => element.querySelector('.herdr-row-actions') !== null;
  draw('web');
  page.press(element.querySelector('.herdr-tab.selected'));
  page.press(window.document.body);

  draw('web');
  const withNothingNew = areThere();
  draw('shop');

  assert.deepEqual({ withNothingNew, withNews: areThere(), focus: window.document.activeElement === window.document.body }, { withNothingNew: true, withNews: false, focus: true });
});

// What a row offers is a word on the way, not a menu over the page: a press elsewhere leaves it. The groups to put it in are
// a list as any other, and go
test("A press elsewhere leaves the open row's buttons and what they ask, and puts away the groups", () => {
  const { element, sidebar, changes } = changingSidebar();
  sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());
  const seen = (/** @type {string} */ selector) => element.querySelector(selector) !== null;
  page.press(element.querySelector('.herdr-tab.selected'));
  page.press(window.document.body);
  const buttons = seen('.herdr-row-close');
  page.press(element.querySelector('.herdr-row-close'));
  page.press(window.document.body);
  const question = seen('.herdr-row-confirm-close');
  page.press(element.querySelector('.herdr-row-confirm-cancel'));
  const kept = !seen('.herdr-row-dressed');
  page.press(element.querySelector('.herdr-workspace.selected'));
  page.press(element.querySelector('.herdr-row-group'));
  const groups = seen('.herdr-group-pick');
  page.press(window.document.body);

  assert.deepEqual({ buttons, question, kept, groups, after: seen('.herdr-group-pick'), changes }, { buttons: true, question: true, kept: true, groups: true, after: false, changes: [] });
});

// The row's buttons are gone with the lists once one of them has done what it is for, or herdr's news have the lists drawn
// anew under them: the focus was on them, and goes to the row in its place
for (const [what, act] of /** @type {readonly [string, (row: { element: HTMLElement, news: () => void }) => void][]} */ ([
  ['its agent is kept lit', ({ element }) => page.press(element.querySelector('.herdr-row-keep'))],
  ['it is hidden', ({ element }) => page.press(element.querySelector('.herdr-row-hide'))],
  ['its tab is closed', ({ element }) => ['.herdr-row-close', '.herdr-row-confirm-close'].forEach((button) => page.press(element.querySelector(button)))],
  ['herdr has news', ({ element, news }) => {
    const button = element.querySelector('.herdr-row-rename');
    if (button instanceof window.HTMLElement) button.focus();
    news();
  }],
])) {
  test(`The focus goes from the open row's buttons to the row as ${what}`, async () => {
    const { element, sidebar } = changingSidebar();
    const draw = (/** @type {string} */ label) => sidebar.render({ herdr: true, workspaces: [{ ...web, label }] }, { kind: 'session', id: 's1' }, '', new Map());
    draw('web');
    page.press(element.querySelector('.herdr-tab.selected'));

    act({ element, news: () => draw('shop') });
    await settled();

    const row = element.querySelector('.herdr-tab.selected');
    assert.deepEqual({ buttons: element.querySelector('.herdr-row-actions'), focus: row !== null && window.document.activeElement === row }, { buttons: null, focus: true });
  });
}

test('Escape closes the form of a new workspace and leaves the page as it is, a press elsewhere leaves the form', () => {
  const { element, sidebar } = changingSidebar();
  window.document.body.append(sidebar.newButton);
  const now = () => ({ form: element.querySelector('.herdr-new-workspace') !== null, told: sidebar.newButton.getAttribute('aria-expanded') });

  page.press(sidebar.newButton);
  const escaped = escapes(1, now);
  const focus = window.document.activeElement === sidebar.newButton;
  page.press(sidebar.newButton);
  page.press(window.document.body);
  const pressedElsewhere = now();

  const away = { seen: [{ form: false, told: 'false' }], leftToPage: 0 };
  assert.deepEqual({ escaped, focus, pressedElsewhere, escapedThen: escapes(1, now) }, { escaped: away, focus: true, pressedElsewhere: { form: true, told: 'true' }, escapedThen: away });
});

test("Escape leaves a group's name as it was, and the page as it is", () => {
  const { element, names } = groupedSidebar();
  const before = names();

  page.press(element.querySelector('.herdr-group-label'));
  const typing = element.querySelector('.herdr-group-name') !== null;
  const escaped = escapes(1, () => ({ typing: element.querySelector('.herdr-group-name') !== null, focus: window.document.activeElement === element.querySelector('.herdr-group-label') }));

  assert.deepEqual({ typing, escaped, names: names() }, { typing: true, escaped: { seen: [{ typing: false, focus: true }], leftToPage: 0 }, names: before });
});

// The bar is drawn anew as a name typed in it is left: the focus goes to the open tab as drawn then, or back to the
// prompt's box, in which F2 was pressed
test("The focus goes back where it was as a tab's name is left", () => {
  const { bar } = barAboveSession('s3');
  const box = window.document.createElement('textarea');
  window.document.body.append(box);
  const tab = () => bar.element.querySelector('.herdr-chip.selected');

  page.press(tab());
  page.press(bar.element.querySelector('.herdr-tab-rename'));
  page.escape();
  const fromTab = window.document.activeElement === tab();
  box.focus();
  bar.nameOpenTab();
  page.escape();

  assert.deepEqual({ fromTab, fromBox: window.document.activeElement === box }, { fromTab: true, fromBox: true });
});

// The icons opened as a workspace or a tab is named, or a new tab filled in: Escape closes them alone, the focus back in
// the name's box, and the next one leaves the name or the form
for (const [what, open] of /** @type {readonly [string, () => { view: HTMLElement, name: string }][]} */ ([
  ["a workspace's name", () => {
    const { element, sidebar } = changingSidebar();
    sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());
    clickOn(element, '.herdr-workspace.selected');
    pressIn(element, '.herdr-row-rename');
    return { view: element, name: '.herdr-row-name' };
  }],
  ["a tab's name", () => {
    const { bar } = barAboveSession('s3');
    bar.nameOpenTab();
    return { view: bar.element, name: '.herdr-tab-name' };
  }],
  ["a new tab's form", () => {
    const { bar } = barAboveSession('s3');
    bar.addTabBeside();
    return { view: bar.element, name: '.herdr-tab-new-name' };
  }],
])) {
  test(`Escape closes the icons opened from ${what} first, then the box`, () => {
    const { view, name } = open();
    const now = () => ({ icons: shownIn(view, '.herdr-icon-palette'), box: view.querySelector(name) !== null, focus: view.querySelector(name)?.contains(window.document.activeElement) ?? false });

    pressIn(view, '.herdr-icon-picker > button');
    const opened = now();
    const escaped = escapes(2, now);

    assert.deepEqual(
      { opened, escaped },
      { opened: { icons: true, box: true, focus: true }, escaped: { seen: [{ icons: false, box: true, focus: true }, { icons: false, box: false, focus: false }], leftToPage: 0 } },
    );
  });
}

/** A name being typed in the sidebar or over the session: how it is started, its box, and what it asks once kept. */
const namings = /** @type {readonly { what: string, start: () => { view: HTMLElement, box: string, renamed: () => unknown[] } }[]} */ ([
  {
    what: "a workspace's name",
    start: () => {
      const { element, sidebar, changes } = changingSidebar();
      sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());
      clickOn(element, '.herdr-workspace.selected');
      pressIn(element, '.herdr-row-rename');
      return { view: element, box: '.herdr-row-name', renamed: () => changes };
    },
  },
  {
    what: "a tab's name",
    start: () => {
      const { bar, asked } = barAboveSession('s3');
      bar.nameOpenTab();
      return { view: bar.element, box: '.herdr-tab-name', renamed: () => asked };
    },
  },
  {
    what: "a group's name",
    start: () => {
      const { element, changes } = groupedSidebar();
      pressIn(element, '.herdr-group-label');
      return { view: element, box: '.herdr-group-name', renamed: () => changes };
    },
  },
]);

for (const { what, start } of namings) {
  test(`${what[0]?.toUpperCase()}${what.slice(1)} is typed at once, over the one it had`, () => {
    const { view, box } = start();
    const field = view.querySelector(box);
    assert.ok(field instanceof window.HTMLInputElement);

    assert.deepEqual({ cursor: window.document.activeElement === field, selected: [field.selectionStart, field.selectionEnd] }, { cursor: true, selected: [0, field.value.length] });
  });
}

// A click elsewhere leaves a name as it was. A scroll begun there — a finger put down, the scrollbar taken — comes to no
// click, and what is typed stays; so it does when the focus alone goes: to another window, or in Safari to nothing as a
// button is pressed
for (const { what, start } of namings) {
  test(`A click elsewhere leaves ${what} as it was, a scroll or the focus lost does not`, () => {
    const { view, box, renamed } = start();
    const field = view.querySelector(box);
    assert.ok(field instanceof window.HTMLInputElement);
    field.value = 'half typed';

    window.document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
    field.blur();
    const kept = view.querySelector(box) === field ? field.value : 'gone';
    page.press(window.document.body);

    assert.deepEqual({ kept, after: view.querySelector(box), renamed: renamed() }, { kept: 'half typed', after: null, renamed: [] });
  });
}

/** What stands open of herdr's, wherever it is in the page. */
const openOfHerdrs = () => [...window.document.querySelectorAll('.herdr-row-dressed, .herdr-group-name, .herdr-tab-name, .herdr-icon-palette')].filter((one) => one.closest('[hidden]') === null).length;

// The click that leaves a name has its list drawn anew on the way down, and goes on to a row, an icon or a group's name that
// is no more: nothing opens from it, the next Escape is the page's, and the lists follow herdr again
for (const [what, open, presses] of /** @type {const} */ ([
  ["a session's name", ['.herdr-tab.selected', '.herdr-row-rename'], { "the open workspace's row": '.herdr-workspace.selected', 'its icon': '.herdr-workspace.selected .workspace-icon', "a group's name": '.herdr-group-label' }],
  ["a workspace's name", ['.herdr-workspace.selected', '.herdr-row-rename'], { "the open session's row": '.herdr-tab.selected', "a group's name": '.herdr-group-label' }],
  ["a group's name", ['.herdr-group-label'], { "the open workspace's row": '.herdr-workspace.selected', 'its icon': '.herdr-workspace.selected .workspace-icon', "another group's name": '.herdr-group-label' }],
])) {
  for (const [on, pressed] of Object.entries(presses)) {
    test(`A press on ${on} leaves ${what}, and nothing opens`, () => {
      const element = window.document.createElement('div');
      window.document.body.append(element);
      const sidebar = createHerdrSidebar(element, noActions, page.overlays);
      const draw = (/** @type {string} */ label) => sidebar.render({ herdr: true, groups: ['Home', 'Work'], workspaces: [{ ...webWithIcon, label, group: 'Work' }, { ...web, id: 'w3', label: 'trips', tabs: [], group: 'Home' }] }, { kind: 'session', id: 's1' }, '', new Map());
      draw('🐙 web');
      for (const step of open) page.press(element.querySelector(step));
      const naming = openOfHerdrs();
      const before = page.agentStopped();

      page.press(element.querySelector(pressed));
      const left = openOfHerdrs();
      page.escape(window.document.body);
      draw('🐙 shop');

      assert.deepEqual(
        { naming, left, leftToPage: page.agentStopped() - before, follows: element.querySelector('.herdr-workspace.selected .herdr-name')?.textContent },
        { naming: 1, left: 0, leftToPage: 1, follows: 'shop' },
      );
    });
  }
}

test("A press on the bar's icon of the workspace leaves a tab's name and opens nothing", () => {
  const { bar } = barAboveSession('s1', webWithIcon);
  bar.nameOpenTab();
  const naming = openOfHerdrs();
  const before = page.agentStopped();

  page.press(bar.element.querySelector('.herdr-chip-icon'));
  const left = openOfHerdrs();
  page.escape(window.document.body);
  const leftToPage = page.agentStopped() - before;
  page.press(bar.element.querySelector('.herdr-chip-icon'));

  assert.deepEqual({ naming, left, leftToPage, pressedAgain: openOfHerdrs() }, { naming: 1, left: 0, leftToPage: 1, pressedAgain: 1 });
});

// The icon picker opened from a name's box is no elsewhere, wherever in it the press lands: on its tabs, in its search, on
// the ground between them — nor is the row or the popup the box stands in
for (const { what, start } of namings.slice(0, 2)) {
  test(`A press in the icon picker goes on with ${what}`, () => {
    const { view, box } = start();
    page.press(view.querySelector('.herdr-icon-picker > button'), { takesFocus: false });
    const palette = view.querySelector('.herdr-icon-palette');
    assert.ok(palette instanceof window.HTMLElement);

    for (const inIt of [palette, ...palette.querySelectorAll('.herdr-icon-tab')]) page.press(inIt, { takesFocus: false });
    const inPicker = { naming: view.querySelector(box) !== null, icons: !palette.hidden };
    page.press(view.querySelector(box)?.parentElement);

    assert.deepEqual(
      { inPicker, besideBox: { naming: view.querySelector(box) !== null, icons: !palette.hidden } },
      { inPicker: { naming: true, icons: true }, besideBox: { naming: true, icons: false } },
    );
  });
}

/** The open workspace being named, herdr answering when it is told to. */
function namingAtSlowHerdr() {
  /** @type {string[]} */
  const asked = [];
  /** @type {(outcome: import('../public/model/herdr.js').TabChange) => void} */
  let answer = () => undefined;
  const element = window.document.createElement('div');
  window.document.body.append(element);
  const renameWorkspace = (/** @type {string} */ _id, /** @type {string} */ label) => {
    asked.push(label);
    return new Promise((resolve) => (answer = resolve));
  };
  const sidebar = createHerdrSidebar(element, { ...noActions, renameWorkspace }, page.overlays);
  sidebar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, '', new Map());
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  return {
    element,
    asked,
    box: () => element.querySelector('.herdr-row-name'),
    /** @param {import('../public/model/herdr.js').TabChange} outcome */
    herdrAnswers: async (outcome) => {
      answer(outcome);
      await settled();
    },
  };
}

// herdr takes a moment to rename: a click elsewhere meanwhile leaves the box, and Enter asks no second time. The box tells
// that the name was not taken, and it is typed on there, or left by a click as before
test('A name on its way to herdr stays to tell that it was not taken, and is sent anew', async () => {
  const { element, asked, box, herdrAnswers } = namingAtSlowHerdr();
  const elsewhere = window.document.createElement('button');
  window.document.body.append(elsewhere);

  nameIn(element, 'shop');
  nameIn(element, 'shop');
  page.press(elsewhere);
  const onItsWay = box() !== null;
  await herdrAnswers({ ok: false, error: 'failed' });
  const refused = { told: box()?.getAttribute('title'), marked: box()?.classList.contains('failed'), cursor: window.document.activeElement === box() };
  nameIn(element, 'web shop');
  await herdrAnswers({ ok: false, error: 'failed' });
  page.press(window.document.body);

  assert.deepEqual({ onItsWay, refused, asked, left: box() }, { onItsWay: true, refused: { told: 'herdr did not rename it.', marked: true, cursor: true }, asked: ['shop', 'web shop'], left: null });
});

test('A name left on its way to herdr is not come back to when herdr does not take it', async () => {
  const { element, box, herdrAnswers } = namingAtSlowHerdr();
  nameIn(element, 'shop');
  page.escape();
  const before = page.agentStopped();

  await herdrAnswers({ ok: false, error: 'failed' });
  page.escape();

  assert.deepEqual({ box: box(), open: openOfHerdrs(), page: [...window.document.body.children], leftToPage: page.agentStopped() - before }, { box: null, open: 0, page: [element], leftToPage: 1 });
});

// The open session s1 is in a tab nobody named: its box is empty
const namingUnnamedTab = () => {
  const { bar, asked } = barAboveSession('s1');
  bar.nameOpenTab();
  return { view: bar.element, box: '.herdr-tab-name', renamed: () => asked };
};
for (const { what, start } of [...namings.filter(({ what }) => what !== "a tab's name"), { what: 'the empty name of a tab', start: namingUnnamedTab }]) {
  test(`Enter on ${what} left as it was leaves it, herdr not asked`, () => {
    const { view, box, renamed } = start();

    view.querySelector(box)?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

    assert.deepEqual({ box: view.querySelector(box), renamed: renamed() }, { box: null, renamed: [] });
  });
}

// An icon picked, or the button pressed again, puts the icons away, and the name is typed on, wherever the cursor was. A
// scroll begun beside them, a finger put down, leaves them
for (const { what, start } of namings.slice(0, 2)) {
  test(`The icons beside ${what} are put away by a pick or by their button, the cursor in the name`, () => {
    const { view, box } = start();
    const button = view.querySelector('.herdr-icon-picker > button');
    const now = () => ({ icons: shownIn(view, '.herdr-icon-palette'), told: button?.getAttribute('aria-expanded'), cursor: window.document.activeElement === view.querySelector(box) });
    /** Pressed with the cursor in none of it, as in Safari. @param {Element | null} element */
    const press = (element) => {
      if (window.document.activeElement instanceof window.HTMLElement) window.document.activeElement.blur();
      page.press(element);
    };

    press(button);
    window.document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
    const opened = now();
    press(view.querySelector('.herdr-icon-at-hand button'));
    const picked = now();
    press(button);
    press(button);

    const away = { icons: false, told: 'false', cursor: true };
    assert.deepEqual({ opened, picked, pressedAgain: now() }, { opened: { icons: true, told: 'true', cursor: true }, picked: away, pressedAgain: away });
  });
}

// The icons opened from the open tab's buttons go first too, the buttons staying as they were: one Escape for them, though
// their button was pressed twice
test("Escape closes the icons opened from a tab's buttons and leaves the buttons", () => {
  const { bar, asked } = barAboveSession('s3');
  const icons = () => shownIn(window.document, '.herdr-icon-palette');
  const now = () => ({ icons: icons(), buttons: shownIn(bar.element, '.herdr-tab-actions') });
  const item = () => bar.element.querySelector('.herdr-tab-icon-pick');

  page.press(bar.element.querySelector('.herdr-chip.selected'));
  page.press(item());
  page.press(item());
  const opened = now();
  const first = escapes(1, now);
  const focus = window.document.activeElement === item();
  const second = escapes(1, now);

  assert.deepEqual(
    { opened, first, focus, second, asked },
    { opened: { icons: true, buttons: true }, first: { seen: [{ icons: false, buttons: true }], leftToPage: 0 }, focus: true, second: { seen: [{ icons: false, buttons: false }], leftToPage: 0 }, asked: [] },
  );
});

// A new tab's form keeps what is typed in it while the page is scrolled: a finger put down outside it, the scrollbar
// taken, come to no click. While herdr opens the tab a click outside leaves the form as well: it may say why it did not
test("A new tab's form stays while the page is scrolled and while the tab is being opened", async () => {
  const { bar, click } = barAboveSession('s1', web, { copies: true, foldersThere: false });
  const form = () => bar.element.querySelector('.herdr-tab-new-name') !== null;
  const told = () => bar.element.querySelector('.herdr-tab-new-failed')?.textContent;

  click('.herdr-tab-new');
  window.document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
  const scrolled = form();
  click('.herdr-tab-new-folder');
  typeTabFolder('D:/nowhere');
  click('.herdr-tab-new-shell');
  page.press(window.document.body);
  const whileOpening = form();
  await settled();
  const refused = { form: form(), told: told() };
  page.press(window.document.body);

  assert.deepEqual(
    { scrolled, whileOpening, refused, pressedAfter: form() },
    { scrolled: true, whileOpening: true, refused: { form: true, told: 'No folder D:/nowhere' }, pressedAfter: false },
  );
});

test('A form of a new tab left while herdr opens the tab is not come back to when it does not', async () => {
  const { bar, click } = barAboveSession('s1', web, { copies: true, foldersThere: false });
  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  typeTabFolder('D:/nowhere');
  click('.herdr-tab-new-shell');

  page.escape(window.document.body);
  await settled();

  assert.deepEqual({ popup: shownIn(bar.element, '.herdr-tab-actions'), form: bar.element.querySelector('.herdr-tab-new-name') }, { popup: false, form: null });
});

test('The question whether to close a tab, left on its way to herdr, is not come back to when herdr does not close it', async () => {
  const { bar, asked, click } = barAboveSession('s3', web, { copies: true, closes: false });
  click('.herdr-chip.selected');
  click('.herdr-tab-close');
  click('.herdr-tab-confirm-close');

  page.escape(window.document.body);
  await settled();

  assert.deepEqual({ asked, questions: window.document.querySelectorAll('.herdr-tab-closing').length, menu: shownIn(bar.element, '.herdr-tab-actions') }, { asked: [['close', 'w2:t3']], questions: 0, menu: true });
});

// The bar stands still while something in it is being picked or asked, and follows herdr again once that is over
for (const [what, by, item, leave] of /** @type {const} */ ([
  ["a tab's icons", 'Escape', '.herdr-tab-icon-pick', () => void page.escape()],
  ["a tab's icons", 'a press elsewhere', '.herdr-tab-icon-pick', () => page.press(window.document.body)],
  ['the question whether to close a tab', 'a press elsewhere', '.herdr-tab-close', () => page.press(window.document.body)],
])) {
  test(`The bar follows herdr again once ${what} went by ${by}`, async () => {
    const { bar, click } = barAboveSession('s3');
    const tabs = () => bar.element.querySelectorAll('.herdr-chip').length;
    click('.herdr-chip.selected');
    click(item);

    bar.render({ herdr: true, workspaces: [{ ...web, tabs: web.tabs.slice(1) }] }, { kind: 'session', id: 's3' }, new Map());
    const meanwhile = tabs();
    leave();
    await settled();

    assert.deepEqual({ meanwhile, after: tabs() }, { meanwhile: 3, after: 2 });
  });
}

test("What herdr did not do for one tab is not told in another tab's menu", async () => {
  const { bar, click } = barAboveSession('s3', web, { copies: true, lampsTurn: false });
  click('.herdr-chip.selected');
  click('.herdr-tab-lamps');

  bar.render({ herdr: true, workspaces: [web] }, { kind: 'session', id: 's1' }, new Map());
  await settled();

  assert.equal(bar.element.querySelector('.herdr-tab-failed'), null);
});

// F2 names the tab, Alt+T opens one: typed in the folder's box they are the box's
test('A key pressed in the box of a new tab\'s folder is not the page\'s, but for Escape', () => {
  const { click } = barAboveSession();
  /** @type {string[]} */
  const heard = [];
  const hear = (/** @type {KeyboardEvent} */ event) => void heard.push(event.key);
  window.document.addEventListener('keydown', hear);
  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');

  for (const key of ['F2', 'Escape']) window.document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  window.document.removeEventListener('keydown', hear);

  assert.deepEqual(heard, ['Escape']);
});

// jsdom lays nothing out: the bar, its open tab and what opens there are given their places here
test("The open tab's menu, its icons and a new tab's folder open at what was pressed", (t) => {
  /** @type {Readonly<Record<string, { left: number, top: number, width: number, height: number }>>} */
  const places = {
    'herdr-tab-bar': { left: 200, top: 0, width: 700, height: 36 },
    'herdr-chip': { left: 340, top: 4, width: 90, height: 28 },
    'herdr-tab-actions': { left: 0, top: 0, width: 240, height: 280 },
    'herdr-tab-icon-pick': { left: 350, top: 400, width: 230, height: 30 },
    'herdr-tab-new-folder': { left: 420, top: 50, width: 30, height: 30 },
  };
  const was = window.Element.prototype.getBoundingClientRect;
  window.Element.prototype.getBoundingClientRect = function () {
    const { left, top, width, height } = places[Object.keys(places).find((name) => this.classList.contains(name)) ?? ''] ?? { left: 0, top: 0, width: 100, height: 50 };
    return new window.DOMRect(left, top, width, height);
  };
  t.after(() => void (window.Element.prototype.getBoundingClientRect = was));
  Object.assign(window, { innerWidth: 1200, innerHeight: 600 });
  const { bar, click } = barAboveSession('s3');
  /** @param {string} selector */
  const placeOf = (selector) => {
    const found = window.document.querySelector(selector);
    assert.ok(found instanceof window.HTMLElement);
    return [found.style.left, found.style.top || `bottom ${found.style.bottom}`];
  };

  click('.herdr-chip.selected');
  const menu = placeOf('.herdr-tab-actions')[0];
  click('.herdr-tab-icon-pick');
  // as tall as they get once every emoji is there, the icons have no room under the button
  const icons = placeOf('.herdr-icon-palette');
  page.escape();
  page.escape();
  bar.addTabBeside();
  click('.herdr-tab-new-folder');

  assert.deepEqual({ menu, icons, folder: placeOf('.herdr-tab-folder') }, { menu: '140px', icons: ['350px', 'bottom 204px'], folder: ['420px', '84px'] });
});

// herdr takes a moment to open a tab: Enter pressed twice, or held down, opens one
test('Enter pressed again while a new tab is being opened asks for no other', async () => {
  const { bar, asked, click } = barAboveSession();
  click('.herdr-tab-new');
  const name = bar.element.querySelector('.herdr-tab-new-name');

  for (let press = 0; press < 2; press++) name?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await settled();

  assert.deepEqual(asked, [['create', 'w2:t1', 'claude', undefined], ['open', '#/pane/w2:p9']]);
});

// herdr's news draw the bar anew under the open menu: it stays, at the tab as drawn now, whose press is its own still. On
// another tab the menu is gone
test("The open tab's menu stays open as the bar is drawn anew, and goes with the tab", () => {
  const { bar } = barAboveSession('s3');
  const chip = () => bar.element.querySelector('.herdr-chip.selected');
  const now = () => ({ shown: shownIn(bar.element, '.herdr-tab-actions'), told: chip()?.getAttribute('aria-expanded') ?? 'false' });
  /** @param {string} session */
  const drawnAnew = (session) => {
    bar.render({ herdr: true, workspaces: [{ ...web, status: 'working', label: `web ${session}` }] }, { kind: 'session', id: session }, new Map());
    return now();
  };

  page.press(chip());
  const kept = drawnAnew('s3');
  page.press(chip());
  const pressedAgain = now();
  page.press(chip());
  const elsewhere = drawnAnew('s1');

  assert.deepEqual(
    { kept, pressedAgain, elsewhere },
    { kept: { shown: true, told: 'true' }, pressedAgain: { shown: false, told: 'false' }, elsewhere: { shown: false, told: 'false' } },
  );
});
