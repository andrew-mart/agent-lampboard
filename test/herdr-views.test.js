import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { barAboveSession, changingSidebar, clickOn, createHerdrSidebar, drawnFrom, escapes, failed, groupedSidebar, moved, nameIn, openOfHerdrs, page, paneFacts, paneOf, partsOfViews, pressIn, settled, shownIn, web, webWithIdOf, window } from '../test-support/herdr-views.js';

const { icon } = await import('../public/view/icons.js');
const { workspaceHue } = await import('../public/model/workspace-color.js');
beforeEach(() => window.document.body.replaceChildren());

test('herdrSidebar_Should_StartWorkspaceWithGpt_WhenConfigured', async () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, claudeGpt: true, workspaces: [web] }));
  sidebar.newButton.click();
  const gpt = element.querySelector('.herdr-new-gpt');
  assert.ok(gpt instanceof window.HTMLButtonElement);
  gpt.click();
  await settled();
  assert.deepEqual(asked[0], ['createWorkspace', { label: '', folder: '', start: 'claude-gpt', create: false }]);
});

// A new tab, a new workspace, may start agy only where the viewer tells it has run: its button there, drawn with its mark
test('tabBar_And_herdrSidebar_Should_OfferAgyStart_OnlyWhereAgyIs', async () => {
  const { bar, asked, click } = barAboveSession();
  click('.herdr-tab-new');
  const before = bar.element.querySelector('.herdr-tab-new-agy');
  click('.herdr-tab-new-cancel');
  bar.show(drawnFrom({ herdr: true, agy: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
  click('.herdr-tab-new');
  const agy = bar.element.querySelector('.herdr-tab-new-agy');
  const mark = agy?.querySelector('svg[role="img"]')?.getAttribute('aria-label');
  if (agy instanceof window.HTMLButtonElement) agy.click();
  const { element, sidebar, asked: ofSidebar } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, agy: true, workspaces: [web] }));
  sidebar.newButton.click();
  const workspaceAgy = element.querySelector('.herdr-new-agy');
  if (workspaceAgy instanceof window.HTMLButtonElement) workspaceAgy.click();
  await settled();

  assert.deepEqual({ before, mark, asked: asked[0], ofSidebar: ofSidebar[0] }, { before: null, mark: 'Antigravity CLI', asked: ['createTab', { tab: 'w2:t1', start: 'agy' }], ofSidebar: ['createWorkspace', { label: '', folder: '', start: 'agy', create: false }] });
});

/** The forms with a folder to open in, over a computer that writes paths with backslashes. */
const forms = {
  'a new workspace': () => {
    const { element, sidebar, asked } = changingSidebar({ folders: { separator: () => '\\' } });
    sidebar.newButton.click();
    return { box: element.querySelector('.herdr-new-folder'), start: () => pressIn(element, '.herdr-new-shell'), asked };
  },
  'a new tab': () => {
    const { bar, asked, click } = barAboveSession('s1', web, { folders: { separator: () => '\\' } });
    click('.herdr-tab-new');
    click('.herdr-tab-new-folder');
    return { box: window.document.querySelector('.herdr-tab-folder input'), start: () => pressIn(bar.element, '.herdr-tab-new-shell'), asked };
  },
};
for (const [what, open] of Object.entries(forms)) {
  test(`The folder typed for ${what} goes to herdr as the computer writes paths, and is remembered so`, async () => {
    const { box, start, asked } = open();
    assert.ok(box instanceof window.HTMLInputElement);

    box.value = ' D:/dev//shop/ ';
    start();
    await settled();

    const [[, sent] = [], remembered] = asked;
    assert.deepEqual([Reflect.get(Object(sent), 'folder'), remembered], ['D:\\dev\\shop', ['remember', 'D:\\dev\\shop']]);
  });
}

for (const [what, open] of /** @type {readonly [string, () => { name: Element | null, asked: import('../test-support/herdr-views.js').Asked[] }][]} */ ([
  ['a new workspace', () => {
    const { element, sidebar, asked } = changingSidebar();
    sidebar.newButton.click();
    return { name: element.querySelector('.herdr-new-name'), asked };
  }],
  ['a new tab', () => {
    const { bar, asked, click } = barAboveSession();
    click('.herdr-tab-new');
    return { name: bar.element.querySelector('.herdr-tab-new-name'), asked };
  }],
])) {
  test(`Enter pressed again while ${what} is being opened asks for no other`, async () => {
    const { name, asked } = open();

    for (let press = 0; press < 2; press++) name?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settled();

    assert.deepEqual(asked.filter(([asks]) => asks.startsWith('create')).map(([, parts]) => Reflect.get(Object(parts), 'start')), ['claude']);
  });
}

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
  sidebar.show(drawnFrom({ herdr: true, workspaces: [moved] }, { opened: { kind: 'session', id: 's1' } }));
  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-rename');

  assert.deepEqual([aboveSession, valueOf(element, 'input.herdr-row-name')], ['', '']);
});

// The emoji at hand are those put on tabs and workspaces last, the latest first, ahead of the usual ones — a
// workspace's in the sidebar, a new tab's in the tab bar; Lucide's icons stay in their own tab
test('iconPickers_Should_HaveIconsUsedLastAtHand_TheLatestFirst', () => {
  const now = drawnFrom({ herdr: true, recentIcons: ['🍉', 'lucide:wallet@green', '🦊'], workspaces: [web] }, { opened: { kind: 'session', id: 's1' } });
  const element = window.document.createElement('div');
  createHerdrSidebar(element, partsOfViews(), page.overlays).show(now);
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-icon-picker > button');
  const { bar, click } = barAboveSession();
  bar.show(now);
  click('.herdr-tab-new');
  click('.herdr-icon-picker > button');
  /** The first ones at hand. @param {Element} root */
  const atHand = (root) => [...root.querySelectorAll('.herdr-icon-at-hand > button')].slice(0, 3).map((button) => button.textContent);

  assert.deepEqual({ workspace: atHand(element), tab: atHand(bar.element) }, { workspace: ['🍉', '🦊', '🐙'], tab: ['🍉', '🦊', '🚀'] });
});

test('Session rows show the active or muted microphone alongside the agent status', () => {
  const sidebar = document.createElement('div');
  const list = createHerdrSidebar(sidebar, partsOfViews(), page.overlays);
  const { bar } = barAboveSession('s1');
  for (const voice of /** @type {const} */ (['live', 'muted'])) {
    const pane = paneOf({ id: 'w2:p1', session: 's1', agent: 'codex', status: 'working', voice });
    const tab = { id: 'w2:t1', number: 1, label: 'Review', status: pane.status, panes: [pane] };
    const workspace = { ...web, tabs: [tab] };
    const layout = { herdr: true, workspaces: [workspace] };
    const opened = { kind: /** @type {const} */ ('session'), id: 's1' };
    list.show(drawnFrom(layout, { opened }));
    bar.show(drawnFrom(layout, { opened }));
    const switcher = list.rowOf(paneFacts({ workspace, tab, pane }, new Map()));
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
  const list = createHerdrSidebar(sidebar, partsOfViews(), page.overlays);
  const opened = { kind: /** @type {const} */ ('session'), id: 's1' };
  const show = (/** @type {boolean} */ enabled) => {
    const tabs = web.tabs.map((tab, index) => ({
      ...tab, panes: tab.panes.map((pane) => ({ ...pane, agent: 'codex', session: 's' + (index + 1),
        ...(enabled && index < 2 ? { voice: index === 0 ? /** @type {const} */ ('muted') : /** @type {const} */ ('live') } : {}) })),
    }));
    const layout = { herdr: true, workspaces: [{ ...web, tabs }] };
    bar.show(drawnFrom(layout, { opened }));
    list.show(drawnFrom(layout, { opened }));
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

// The icons opened as a workspace or a tab is named, or a new tab filled in: Escape closes them alone, the focus back in
// the name's box, and the next one leaves the name or the form
for (const [what, open] of /** @type {readonly [string, () => { view: HTMLElement, name: string }][]} */ ([
  ["a workspace's name", () => {
    const { element, sidebar } = changingSidebar();
    sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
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
      const { element, sidebar, asked } = changingSidebar();
      sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
      clickOn(element, '.herdr-workspace.selected');
      pressIn(element, '.herdr-row-rename');
      return { view: element, box: '.herdr-row-name', renamed: () => asked };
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
      const { element, asked } = groupedSidebar();
      pressIn(element, '.herdr-group-label');
      return { view: element, box: '.herdr-group-name', renamed: () => asked };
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
  /** @type {(outcome: import('../public/model/herdr-commands.js').Done) => void} */
  let answer = () => undefined;
  const { element, sidebar, asked } = changingSidebar({ replies: { renameWorkspace: () => new Promise((resolve) => (answer = resolve)) } });
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  return {
    element,
    asked,
    box: () => element.querySelector('.herdr-row-name'),
    /** @param {import('../public/model/herdr-commands.js').Done} outcome */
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

  assert.deepEqual({ onItsWay, refused, asked, left: box() }, { onItsWay: true, refused: { told: 'herdr did not rename it.', marked: true, cursor: true }, asked: [['renameWorkspace', { workspace: 'w2', label: 'shop' }], ['renameWorkspace', { workspace: 'w2', label: 'web shop' }]], left: null });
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
for (const { what, start } of [...namings, { what: 'the empty name of a tab', start: namingUnnamedTab }]) {
  test(`Enter on ${what} left as it was leaves it, herdr not asked`, () => {
    const { view, box, renamed } = start();

    view.querySelector(box)?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

    assert.deepEqual({ box: view.querySelector(box), renamed: renamed() }, { box: null, renamed: [] });
  });
}

/** The open tab, its session's id 7d4e1b20…, being named in either view, by what it is called now; named: what herdr is asked to call it. */
const tabNamings = {
  'over the session': (/** @type {string} */ label) => {
    const { bar, asked } = barAboveSession('7d4e1b20-2222-4333-8444-955566667777', webWithIdOf(label));
    bar.nameOpenTab();
    return { view: bar.element, box: '.herdr-tab-name', id: '.herdr-tab-id-prefix', named: () => asked.map(([, parts]) => Reflect.get(Object(parts), 'label')) };
  },
  'in the sidebar': (/** @type {string} */ label) => {
    const { element, sidebar, asked } = changingSidebar();
    sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIdOf(label)] }, { opened: { kind: 'session', id: '7d4e1b20-2222-4333-8444-955566667777' } }));
    clickOn(element, '.herdr-tab.selected');
    pressIn(element, '.herdr-row-rename');
    return { view: element, box: '.herdr-row-name', id: '.herdr-row-id-prefix', named: () => asked.map(([, parts]) => Reflect.get(Object(parts), 'label')) };
  },
};
for (const [where, start] of Object.entries(tabNamings)) {
  for (const { what, label, idPressed = 0, typed, named } of /** @type {readonly { what: string, label: string, idPressed?: number, typed?: (name: string) => string, named: string[] }[]} */ ([
    { what: "its session's id put ahead of no words names it", label: '1', idPressed: 1, named: ['7d4e1b20'] },
    { what: "the words after its session's id cleared, the id names it", label: '7d4e1b20 release', typed: () => '', named: ['7d4e1b20'] },
    { what: 'named by the id alone and left as it was, it is not named anew', label: '7d4e1b20', named: [] },
    { what: 'the id pressed and let go of again, it is not named anew', label: 'release', idPressed: 2, named: [] },
    { what: 'left as it was, an emoji after its id, it is not named anew', label: '7d4e1b20 🚀 launch', named: [] },
    { what: 'spaces typed around its name do not name it anew', label: 'release', typed: (name) => ` ${name} `, named: [] },
    { what: 'nor do spaces ahead of its icon and among its words', label: '🐞 7d4e1b20 two words', typed: (name) => ` ${name.replaceAll(' ', '  ')}`, named: [] },
    { what: 'an emoji typed ahead of its words goes ahead of its id as well', label: '7d4e1b20 release', typed: () => '🚀 launch', named: ['🚀 7d4e1b20 launch'] },
    { what: 'cleared, its name stays', label: 'release', typed: () => ' ', named: [] },
  ])) {
    test(`A tab's name typed ${where}: ${what}`, async () => {
      const naming = start(label);
      const box = naming.view.querySelector(naming.box);
      assert.ok(box instanceof window.HTMLInputElement);

      for (let press = 0; press < idPressed; press++) pressIn(naming.view, naming.id);
      if (typed !== undefined) box.value = typed(box.value);
      box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await settled();

      assert.deepEqual({ named: naming.named(), box: naming.view.querySelector(naming.box) }, { named, box: null });
    });
  }
}

for (const [where, start] of Object.entries(tabNamings)) {
  test(`The session's id pressed ahead of a name ${where} leaves the cursor in the name, which is typed on`, () => {
    const { view, box, id } = start('release');

    page.press(view.querySelector(id));

    assert.deepEqual({ pressed: view.querySelector(id)?.getAttribute('aria-pressed'), cursor: window.document.activeElement === view.querySelector(box) }, { pressed: 'true', cursor: true });
  });
}

/**
 * The open workspace's icons opened to pick from in either view, no naming first; name: the workspace's as the view shows it
 * once herdr has it named shop.
 */
const workspaceIconsOpened = {
  'at the head of its tabs': (/** @type {string} */ label, /** @type {import('../test-support/herdr-views.js').Told} */ told) => {
    const { bar, asked, click } = barAboveSession('s1', { ...web, label, icon: '🐙' }, told);
    click('.herdr-chip-icon');
    const name = () => {
      bar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, label: 'shop' }] }, { opened: { kind: 'session', id: 's1' } }));
      // after its icon
      return bar.element.querySelector('.herdr-chip-workspace')?.lastChild?.textContent;
    };
    return { asked, name };
  },
  'in its row': (/** @type {string} */ label, /** @type {import('../test-support/herdr-views.js').Told} */ told) => {
    const { element, sidebar, asked } = changingSidebar(told);
    const draw = (/** @type {import('../public/model/herdr.js').HerdrWorkspace} */ workspace) => sidebar.show(drawnFrom({ herdr: true, workspaces: [workspace] }, { opened: { kind: 'session', id: 's1' } }));
    draw({ ...web, label, icon: '🐙' });
    clickOn(element, '.herdr-workspace.selected .workspace-icon');
    const name = () => {
      draw({ ...web, label: 'shop' });
      return element.querySelector('.herdr-name')?.textContent;
    };
    return { asked, name };
  },
};
for (const [where, open] of Object.entries(workspaceIconsOpened)) {
  for (const { what, label = '🐙 web', pick, replies = {}, asked: changes } of /** @type {readonly { what: string, label?: string, pick: string, replies?: import('../test-support/herdr-views.js').Told['replies'], asked: unknown[] }[]} */ ([
    { what: 'an emoji goes ahead of its name', label: 'web', pick: '.herdr-icon-at-hand > button', asked: [['renameWorkspace', { workspace: 'w2', label: '🦊 web' }]] },
    { what: "one of Lucide's is kept for it, its name left without the emoji", pick: '[data-name="wallet"]', asked: [['renameWorkspace', { workspace: 'w2', label: 'web' }], ['setWorkspaceIcon', { workspace: 'w2', icon: 'lucide:wallet' }]] },
    { what: 'none is kept as none', label: 'web', pick: '.herdr-icon-none', asked: [['setWorkspaceIcon', { workspace: 'w2', icon: null }]] },
    { what: 'nothing is kept for one that herdr did not name', pick: '[data-name="wallet"]', replies: { renameWorkspace: failed }, asked: [['renameWorkspace', { workspace: 'w2', label: 'web' }]] },
  ])) {
    test(`A workspace's icon picked ${where}: ${what}, and the view follows herdr again`, async () => {
      const { asked, name } = open(label, { replies });
      const icons = window.document.querySelector('.herdr-icon-palette');
      assert.ok(icons instanceof window.HTMLElement);
      const hue = icons.style.getPropertyValue('--workspace-hue');
      pressIn(icons, '.herdr-icon-tab[data-tab="icons"]');
      await settled();

      pressIn(icons, pick);
      const meanwhile = name();
      await settled();

      assert.deepEqual({ asked, icons: openOfHerdrs(), hue }, { asked: changes, icons: 0, hue: String(workspaceHue(label)) });
      assert.deepEqual([meanwhile, name()], ['web', 'shop']);
    });
  }
}

/** The open tab asked about in either view, whether to close it, herdr answering when it is told to: its button that closes it. */
const tabClosings = {
  'over the session': (/** @type {import('../test-support/herdr-views.js').Told} */ told) => {
    const { bar, asked, click } = barAboveSession('s3', web, told);
    for (const button of ['.herdr-chip.selected', '.herdr-tab-close']) click(button);
    return { view: bar.element, yes: '.herdr-tab-confirm-close', refused: 'herdr did not close the tab.', asked };
  },
  'in the sidebar': (/** @type {import('../test-support/herdr-views.js').Told} */ told) => {
    const { element, sidebar, asked } = changingSidebar(told);
    sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's3' } }));
    clickOn(element, '.herdr-tab.selected');
    pressIn(element, '.herdr-row-close');
    return { view: element, yes: '.herdr-row-confirm-close', refused: 'herdr did not close it.', asked };
  },
};
for (const [where, start] of Object.entries(tabClosings)) {
  test(`A tab closed ${where} is closed once at a time, and what herdr did not close can be asked for again`, async () => {
    /** @type {(outcome: import('../public/model/herdr-commands.js').Done) => void} */
    let answer = () => undefined;
    const { view, yes, refused, asked } = start({ replies: { closeTab: () => new Promise((resolve) => (answer = resolve)) } });
    const closes = () => asked.filter(([what]) => what === 'closeTab').length;
    const focus = window.document.activeElement === view.querySelector(yes);

    pressIn(view, yes);
    pressIn(view, yes);
    page.press(window.document.body);
    const onItsWay = { closes: closes(), asking: view.querySelector(yes) !== null };
    answer({ ok: false, error: 'failed' });
    await settled();
    const told = { refused: view.textContent?.includes(refused), asking: view.querySelector(yes) !== null };
    pressIn(view, yes);
    const again = closes();
    answer({ ok: true });
    await settled();

    assert.deepEqual({ focus, onItsWay, told, again, asking: view.querySelector(yes) }, { focus: true, onItsWay: { closes: 1, asking: true }, told: { refused: true, asking: true }, again: 2, asking: null });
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
