import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { barAboveSession, changingSidebar, clickOn, drawnFrom, failed, moved, nameIn, openOfHerdrs, page, pressIn, settled, shownIn, web, webWithIcon, webWithIdOf, window } from '../test-support/herdr-views.js';

const { workspaceHue } = await import('../public/model/workspace-color.js');
beforeEach(() => window.document.body.replaceChildren());

/**
 * @typedef {object} Naming
 * @property {HTMLElement} view
 * @property {string} box - where the name is typed
 * @property {() => void} news - herdr has some, and the view is told
 * @property {() => unknown[]} renamed - what is asked once the name is kept
 */

/** The names typed in the sidebar and over the session, each as it is before. */
const namings = /** @type {readonly { what: string, before: string, start: () => Naming }[]} */ ([
  {
    what: "a workspace's name",
    before: 'web',
    start: () => {
      const { element, sidebar, asked } = changingSidebar();
      const draw = (/** @type {'idle' | 'working'} */ status) => sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, status }] }, { opened: { kind: 'session', id: 's1' } }));
      draw('idle');
      clickOn(element, '.herdr-workspace.selected');
      pressIn(element, '.herdr-row-rename');
      return { view: element, box: '.herdr-row-name', news: () => draw('working'), renamed: () => asked };
    },
  },
  {
    what: "a tab's name",
    before: 'notes',
    start: () => {
      const { bar, asked } = barAboveSession('s3');
      bar.nameOpenTab();
      const news = () => bar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, status: 'working' }] }, { opened: { kind: 'session', id: 's3' } }));
      return { view: bar.element, box: '.herdr-tab-name', news, renamed: () => asked };
    },
  },
  {
    what: "a group's name",
    before: 'Work',
    start: () => {
      const { element, sidebar, asked } = changingSidebar();
      const draw = (/** @type {'idle' | 'working'} */ status) => sidebar.show(drawnFrom({ herdr: true, groups: ['Work'], workspaces: [{ ...web, status, group: 'Work' }] }));
      draw('idle');
      pressIn(element, '.herdr-group-label');
      return { view: element, box: '.herdr-group-name', news: () => draw('working'), renamed: () => asked };
    },
  },
]);

for (const { what, before, start } of namings) {
  test(`${what[0]?.toUpperCase()}${what.slice(1)} is typed at once, over the one it had`, () => {
    const { view, box } = start();
    const field = view.querySelector(box);
    assert.ok(field instanceof window.HTMLInputElement);

    assert.deepEqual({ cursor: window.document.activeElement === field, over: field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) }, { cursor: true, over: before });
  });

  // herdr is looked at every few seconds
  test(`${what[0]?.toUpperCase()}${what.slice(1)} half typed stays in its box while herdr has news`, () => {
    const { view, box, news } = start();
    const field = view.querySelector(box);

    news();

    assert.ok(field !== null && view.querySelector(box) === field);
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

/** The open session s1 is in a tab nobody named: its box is empty. */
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

/** The open workspace being named, herdr answering when it is told to. */
function namingAtSlowHerdr() {
  /** @type {(reply: unknown) => void} */
  let answer = () => undefined;
  const { element, sidebar, asked } = changingSidebar({ replies: { renameWorkspace: () => new Promise((resolve) => (answer = resolve)) } });
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  return {
    element,
    asked,
    box: () => element.querySelector('.herdr-row-name'),
    /** @param {unknown} reply — none: the viewer did not answer */
    herdrAnswers: async (reply) => {
      answer(reply);
      await settled();
    },
  };
}

// herdr takes a moment to rename: a click elsewhere meanwhile leaves the box, and Enter asks no second time. The box tells
// that the name was not taken, and it is typed on there, or left by a click as before
for (const { what, reply, told } of [
  { what: 'was not taken', reply: { ok: false, error: 'failed' }, told: 'herdr did not rename it.' },
  { what: 'may be taken, nothing being heard of it', reply: undefined, told: 'The viewer did not answer: it may be done all the same.' },
]) {
  test(`A name on its way to herdr stays to tell that it ${what}, and is sent anew`, async () => {
    const { element, asked, box, herdrAnswers } = namingAtSlowHerdr();
    const elsewhere = window.document.createElement('button');
    window.document.body.append(elsewhere);

    nameIn(element, 'shop');
    nameIn(element, 'shop');
    page.press(elsewhere);
    const onItsWay = box() !== null;
    await herdrAnswers(reply);
    const refused = { told: box()?.getAttribute('title'), marked: box()?.classList.contains('failed'), cursor: window.document.activeElement === box() };
    nameIn(element, 'web shop');
    await herdrAnswers(reply);
    page.press(window.document.body);

    assert.deepEqual({ onItsWay, refused, asked, left: box() }, { onItsWay: true, refused: { told, marked: true, cursor: true }, asked: [['renameWorkspace', { workspace: 'w2', label: 'shop' }], ['renameWorkspace', { workspace: 'w2', label: 'web shop' }]], left: null });
  });
}

test('A name left on its way to herdr is not come back to when herdr does not take it', async () => {
  const { element, box, herdrAnswers } = namingAtSlowHerdr();
  nameIn(element, 'shop');
  page.escape();
  const before = page.agentStopped();

  await herdrAnswers({ ok: false, error: 'failed' });
  page.escape();

  assert.deepEqual({ box: box(), open: openOfHerdrs(), page: [...window.document.body.children], leftToPage: page.agentStopped() - before }, { box: null, open: 0, page: [element], leftToPage: 1 });
});

// A tab nobody named has no name to start naming it from, wherever it was moved: the box is empty above the session and
// in the sidebar alike
test('A tab nobody named is named from an empty box in both views, wherever it was moved', () => {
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
    { what: "its session's id goes ahead of the words", label: '1', idPressed: 1, typed: () => 'release', named: ['7d4e1b20 release'] },
    { what: "its session's id put ahead of no words names it", label: '1', idPressed: 1, named: ['7d4e1b20'] },
    { what: "its session's id let go of, it is named by its words", label: '7d4e1b20 release', idPressed: 1, named: ['release'] },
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

  test(`A name with its session's id ahead opens ${where} with its words alone in the box, the id's button pressed`, () => {
    const { view, box, id } = start('7d4e1b20 release');
    const [name, button] = [view.querySelector(box), view.querySelector(id)];

    assert.deepEqual([name instanceof window.HTMLInputElement && name.value, button?.textContent, button?.getAttribute('aria-pressed')], ['release', '7d4e1b20', 'true']);
  });
}

test('A tab with no session running in it has no id to put ahead of its name', () => {
  const { bar } = barAboveSession();
  bar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'pane', id: 'w2:p2' } }));

  bar.nameOpenTab();

  assert.deepEqual([shownIn(bar.element, '.herdr-tab-name'), bar.element.querySelector('.herdr-tab-id-prefix')], [true, null]);
});

test('A workspace named anew keeps the emoji ahead of its name, no icon picked', async () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIcon] }, { opened: { kind: 'session', id: 's1' } }));

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  const typedOver = nameIn(element, 'shop');
  await settled();

  assert.deepEqual({ typedOver, asked }, { typedOver: 'web', asked: [['renameWorkspace', { workspace: 'w2', label: '🐙 shop' }]] });
});

test("A workspace's name cleared stays as it was, an icon picked with it too", () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIcon] }, { opened: { kind: 'session', id: 's1' } }));

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-icon-picker > button');
  pressIn(element, '.herdr-icon-at-hand > button');
  nameIn(element, ' ');

  assert.deepEqual([element.querySelector('.herdr-row-name'), asked], [null, []]);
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
