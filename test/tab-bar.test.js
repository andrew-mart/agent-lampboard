import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { barAboveSession, drawnFrom, escapes, failed, moved, narrowedShop, openOfHerdrs, page, paneOf, settled, shownIn, web, webNotesUnlit, webWithIcon, webWithIdOf, window } from '../test-support/herdr-views.js';

beforeEach(() => window.document.body.replaceChildren());

/** herdr's reply to a new tab asked for in a folder that is not there. @param {{ folder?: string }} parts */
const unlessInAFolder = ({ folder }) => (folder === undefined ? { ok: true, target: '#/pane/w2:p9' } : { ok: false, error: 'no-folder' });

test('tabBar_Should_OfferSeparateGptStartOnlyWhenConfigured', async () => {
  const { bar, asked, click } = barAboveSession();
  click('.herdr-tab-new');
  assert.equal(bar.element.querySelector('.herdr-tab-new-gpt'), null);
  click('.herdr-tab-new-cancel');
  bar.show(drawnFrom({ herdr: true, claudeGpt: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
  click('.herdr-tab-new');
  const gpt = bar.element.querySelector('.herdr-tab-new-gpt');
  assert.ok(gpt instanceof window.HTMLButtonElement);
  assert.equal(gpt.querySelector('svg[role="img"]')?.getAttribute('aria-label'), 'Claude GPT');
  gpt.click();
  await settled();

  assert.deepEqual(asked, [['createTab', { tab: 'w2:t1', start: 'claude-gpt' }], ['open', '#/pane/w2:p9']]);
});

// Above the open session the tabs of its workspace by their names alone — one nobody named, which herdr numbers by its
// place, by the session running in it — never by the numbers they were opened with
test('tabBar_Should_NameTabsByTheirNames_UnnamedOneByItsSession', () => {
  const chipsOf = (/** @type {import('../public/model/herdr.js').HerdrWorkspace} */ workspace) => {
    const { bar } = barAboveSession('s1', workspace);
    return [...bar.element.querySelectorAll('.herdr-chip')].map((chip) => chip.textContent);
  };

  assert.deepEqual([chipsOf(web), chipsOf(moved)], [['s1', 'node-24', 'notes'], ['main', 's1']]);
});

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
    { naming: { inPopup: true, tabShown: true, buttons: 0 }, empty: '', asked: [['renameTab', { tab: 'w2:t1', label: 'checkout' }]], boxes: 0, popup: false },
  );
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
  plain.bar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'pane', id: 'w2:p2' } }));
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
      fresh: { opened: { box: '', id: '7d4e1b20', pressed: 'false' }, asked: [['renameTab', { tab: 'w2:t1', label: '7d4e1b20 release' }]] },
      prefixed: { opened: { box: 'release', id: '7d4e1b20', pressed: 'true' }, asked: [['renameTab', { tab: 'w2:t1', label: 'release' }]] },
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

  assert.deepEqual({ inPopup, named, boxes: bar.element.querySelectorAll('input.herdr-tab-name').length, asked }, { inPopup: true, named: 'notes', boxes: 0, asked: [['renameTab', { tab: 'w2:t3', label: 'docs' }]] });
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

  assert.deepEqual({ asked, whileNaming }, { asked: [['createTab', { tab: 'w2:t3', start: 'claude' }], ['open', '#/pane/w2:p9']], whileNaming: 0 });
});

// The open tab's buttons duplicate it too: herdr's copy of it opens — its session forked — and the page goes to it; a
// copy herdr did not open is told beside the buttons, the page staying where it is
test('tabBar_Should_DuplicateOpenTab_And_GoToItsCopy', async () => {
  const copied = barAboveSession('s3');
  const refused = barAboveSession('s3', web, { replies: { duplicateTab: failed } });

  for (const { click } of [copied, refused]) {
    click('.herdr-chip.selected');
    click('.herdr-tab-duplicate');
  }
  await settled();

  assert.deepEqual(
    { copied: copied.asked, refused: refused.asked, told: refused.bar.element.querySelector('.herdr-tab-failed')?.textContent },
    { copied: [['duplicateTab', { tab: 'w2:t3' }], ['open', '#/pane/w2:p9']], refused: [['duplicateTab', { tab: 'w2:t3' }]], told: 'herdr did not open a copy.' },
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
    const { bar } = barAboveSession('s3', web, { replies: { duplicateTab: failed, renameTab: failed, closeTab: failed } });
    const popup = bar.element.querySelector('.herdr-tab-actions');
    assert.ok(popup instanceof window.HTMLElement);
    for (const selector of ['.herdr-chip.selected', ...ask]) page.press(window.document.querySelector(selector));

    page.press(window.document.body);
    bar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, label: 'shop' }] }, { opened: { kind: 'session', id: 's3' } }));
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
      const { bar } = barAboveSession('s3', web, { replies: { closeTab: failed, duplicateTab: () => settled().then(() => failed) } });
      const button = () => [...bar.element.querySelectorAll('.herdr-tab-item')].find((one) => one.querySelector('.herdr-tab-item-name')?.textContent === item);
      for (const selector of ['.herdr-chip.selected', ...asked]) page.press(bar.element.querySelector(selector));
      await settled();
      bar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, label: 'shop' }] }, { opened: { kind: 'session', id: 's3' } }));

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

  assert.deepEqual({ besideDuplicate, buttonsAway, asked }, { besideDuplicate: 'New tab beside this one', buttonsAway: true, asked: [['createTab', { tab: 'w2:t3', start: 'claude' }], ['open', '#/pane/w2:p9']] });
});

// What the page puts in the bar's corner — how busy the computer is — stands at its right end, beside the strip the tabs
// and "+" scroll in, not over them, as the tabs are drawn again
test('tabBar_Should_PutCornerAtItsEnd_BesideTheStripOfTabsAndNewTab', () => {
  const corner = document.createElement('div');
  const { bar } = barAboveSession('s1', web, { corner });
  bar.show(drawnFrom({ herdr: true, workspaces: [moved] }, { opened: { kind: 'session', id: 's1' } }));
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
  const closes = () => asked.filter(([what]) => what === 'closeTab');
  const afterCancel = closes();
  click('.herdr-tab-close');
  click('.herdr-tab-confirm-close');
  await settled();

  assert.deepEqual({ afterCancel, closes: closes() }, { afterCancel: [], closes: [['closeTab', { tab: 'w2:t1' }]] });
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
  bar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, label: 'web shop' }] }, { opened: { kind: 'session', id: 's3' } }));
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

  bar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, status: 'working' }] }, { opened: { kind: 'session', id: 's1' } }));
  const stillShown = bar.element.contains(box);
  box.value += 'out';
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await settled();

  assert.deepEqual({ stillShown, asked }, { stillShown: true, asked: [['renameTab', { tab: 'w2:t1', label: 'checkout' }]] });
});

// A closed tab leaves the page in its workspace: on the tab after it, or before it when it was the last
test('tabBar_Should_OpenNeighbourTab_When_OpenTabIsClosed', async () => {
  /** @type {import('../public/model/herdr.js').HerdrWorkspace} */
  const three = { ...web, tabs: ['a', 'b', 'c'].map((name, at) => ({ id: `w2:${name}`, number: at + 1, label: name, status: 'idle', panes: [paneOf({ id: `w2:p${name}`, session: `s-${name}` })] })) };
  const goesTo = [];

  for (const name of ['a', 'b', 'c']) {
    const { asked, click } = barAboveSession(`s-${name}`, three);
    for (const button of ['.herdr-chip.selected', '.herdr-tab-close', '.herdr-tab-confirm-close']) click(button);
    await settled();
    goesTo.push(asked);
  }

  assert.deepEqual(goesTo, [
    [['closeTab', { tab: 'w2:a' }], ['open', '#/s-b']],
    [['closeTab', { tab: 'w2:b' }], ['open', '#/s-c']],
    [['closeTab', { tab: 'w2:c' }], ['open', '#/s-b']],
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
    // on hover as much as to a screen reader, at least
    told: [...(popup()?.querySelectorAll('button') ?? [])].every((one) => one.title.startsWith(one.getAttribute('aria-label') ?? 'nothing')),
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
        told: true,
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
  bar.show(drawnFrom({ herdr: true, workspaces: [shell] }, { opened: { kind: 'pane', id: 'w5:p1' } }));
  click('.herdr-chip.selected');

  assert.deepEqual({ asked, lit, out, inShell: keep() }, { asked: [['keep', 'w2:p3'], ['keep', 'w2:p3']], lit: 'true', out: 'false', inShell: null });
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
  bar.show(drawnFrom(webNotesUnlit, { opened: { kind: 'session', id: 's3' } }));
  const off = { named: named(), keep: bar.element.querySelector('.herdr-tab-keep'), lamp: bar.element.querySelector('.herdr-chip.selected .herdr-status')?.getAttribute('data-status') };
  click('.herdr-tab-lamps');
  await settled();
  const shell = { ...web, id: 'w5', activeTab: 'w5:t1', tabs: [{ id: 'w5:t1', number: 1, label: 'shell', status: /** @type {const} */ ('unknown'), panes: [paneOf({ id: 'w5:p1', agent: undefined, status: 'unknown' })] }] };
  bar.show(drawnFrom({ herdr: true, workspaces: [shell] }, { opened: { kind: 'pane', id: 'w5:p1' } }));

  assert.deepEqual({ lit, off, inShell: named(), asked }, { lit: 'Turn its lamps off', off: { named: 'Turn its lamps on', keep: null, lamp: 'idle' }, inShell: 'Turn its lamps off', asked: [['setTabLamps', { tab: 'w2:t3', lamps: 'off' }], ['setTabLamps', { tab: 'w2:t3', lamps: 'on' }]] });
});

test("The open tab's menu, put away while herdr opens its copy, does not open again over the wait", async () => {
  const { bar, click } = barAboveSession('s3', web, { replies: { duplicateTab: () => new Promise(() => undefined) } });
  for (const button of ['.herdr-chip.selected', '.herdr-tab-duplicate', '.herdr-chip.selected']) click(button);
  const away = shownIn(bar.element, '.herdr-tab-actions');

  click('.herdr-chip.selected');

  assert.deepEqual([away, shownIn(bar.element, '.herdr-tab-actions')], [false, false]);
});

// Lamps the viewer did not turn off — out of reach — are told of beside the tab's buttons, to be asked for again
test('tabBar_Should_TellLampsNotTurnedOff', async () => {
  const { bar, asked, click } = barAboveSession('s3', web, { replies: { setTabLamps: failed } });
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

  assert.deepEqual(asked, [['createTab', { tab: 'w2:t1', start: 'claude', label: 'slow tests' }], ['open', '#/pane/w2:p9'], ['createTab', { tab: 'w2:t1', start: 'shell' }], ['open', '#/pane/w2:p9'], ['createTab', { tab: 'w2:t1', start: 'codex', label: 'review' }], ['open', '#/pane/w2:p9']]);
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
  const { bar, asked, click } = barAboveSession('s1', inShop, { folders: { workedIn: () => ['D:/dev/billing', 'D:/dev/shop/api'] } });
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
    { opened: { folder: 'D:/dev/shop', offered: ['D:/dev/shop/api'] }, narrowed: ['D:/dev/billing'], asked: [['createTab', { tab: 'w2:t1', start: 'shell', folder: 'D:/dev/billing' }], ['remember', 'D:/dev/billing'], ['open', '#/pane/w2:p9']], box: null },
  );
});

test('The folder typed for a new tab stands in its box as that is opened again, its button telling of it', () => {
  const { bar, click } = barAboveSession('s1', inShop);
  const told = () => {
    const button = bar.element.querySelector('.herdr-tab-new-folder');
    return [button?.getAttribute('aria-pressed'), button?.getAttribute('aria-label')];
  };
  click('.herdr-tab-new');
  const before = told();

  click('.herdr-tab-new-folder');
  typeTabFolder('D:/dev/billing');
  click('.herdr-tab-new-folder');
  const after = told();
  click('.herdr-tab-new-folder');

  const box = tabFolderBox();
  assert.deepEqual([before, after], [['false', "Opens in the open tab's folder, D:/dev/shop: another from here"], ['true', 'Opens in D:/dev/billing']]);
  assert.equal(box instanceof window.HTMLInputElement ? box.value : undefined, 'D:/dev/billing');
});

// The folder box left as it opened asks for no folder: the tab opens in the open one's; Escape there puts it away, what
// was typed dropped; a folder that is not there opens no tab — the bar says so, its choices kept to put it right
test('tabBar_Should_AskNoFolderOfItsOwn_UnlessOneTyped_AndSayWhenItIsNotThere', async () => {
  const { bar, asked, click } = barAboveSession('s1', inShop, { replies: { createTab: unlessInAFolder } });

  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  click('.herdr-tab-new-shell');
  await settled();
  click('.herdr-tab-new');
  page.press(bar.element.querySelector('.herdr-tab-new-folder'));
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
      asked: [['createTab', { tab: 'w2:t1', start: 'shell' }], ['open', '#/pane/w2:p9'], ['createTab', { tab: 'w2:t1', start: 'shell' }], ['open', '#/pane/w2:p9'], ['createTab', { tab: 'w2:t1', start: 'claude', folder: 'D:/nowhere' }]],
      putAway: { box: true, form: true },
      told: 'No folder D:/nowhere',
      choicesKept: true,
    },
  );
  click('.herdr-tab-new-cancel');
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
    ['renameTab', { tab: 'w2:t1', label: '🐞 checkout bug' }],
    ['createTab', { tab: 'w2:t1', start: 'shell', label: '🧪 tests' }],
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
      picked: { shown: '', naming: false, asked: [['renameTab', { tab: 'w2:t3', label: '🐞 notes' }]], left: true },
      takenOff: { shown: '🐞', naming: false, asked: [['renameTab', { tab: 'w2:t3', label: 'notes' }]], left: true },
    },
  );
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

  assert.deepEqual({ opened, away, asked, left: window.document.querySelector('.herdr-icon-palette') === null }, { opened: true, away: true, asked: [['renameWorkspace', { workspace: 'w2', label: '🦊 web' }]], left: true });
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

  assert.deepEqual({ dropped, asked }, { dropped: { order: ['node-24', 'notes', 's1'], buttons: false }, asked: [['moveTab', { tab: 'w2:t1', place: 3 }]] });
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
  window.document.elementFromPoint = (x) => (x >= 3000 ? own : x >= 2000 ? recipes : null);
  return { recipes, own };
}

// A tab dragged off the bar onto another workspace in the sidebar goes there: the workspace lit while the tab is over it,
// herdr asked to move it there, the bar's tabs as they stood; over its own workspace it is not let go there, nor moved
// among the tabs
test('tabBar_Should_MoveTabDraggedOntoAnotherWorkspace', async () => {
  const rows = workspaceRowsAt();
  const { bar, asked } = barAboveSession();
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
    { lit: { recipes: true, own: false }, ownLit: false, asked: [['moveTabToWorkspace', { tab: 'w2:t1', workspace: 'w3' }]], order: ['s1', 'node-24', 'notes'], stillLit: false },
  );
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

  assert.deepEqual({ swiped, asked }, { swiped: [], asked: [['moveTab', { tab: 'w2:t3', place: 0 }]] });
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
  assert.deepEqual(asked, [['moveTab', { tab: 'w7:a', place: 5 }], ['moveTab', { tab: 'w7:e', place: 2 }]]);

  const closing = barAboveSession('s-a', narrowedShop);
  for (const press of ['.herdr-chip.selected', '.herdr-tab-close', '.herdr-tab-confirm-close']) closing.click(press);
  await settled();
  assert.deepEqual(closing.asked, [['closeTab', { tab: 'w7:a' }], ['open', '#/s-c']]);
  assert.deepEqual(laidOut(barAboveSession('s-b', narrowedShop).bar).order(), ['a', 'b', 'c', 'e'], 'the open tab is there though outside');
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
// taken, come to no click. While herdr opens the tab a click outside leaves the form as well, none of its buttons to be
// pressed: it may say why it did not
test("A new tab's form stays while the page is scrolled and while the tab is being opened", async () => {
  const { bar, click } = barAboveSession('s1', web, { replies: { createTab: unlessInAFolder } });
  const form = () => bar.element.querySelector('.herdr-tab-new-name') !== null;
  const told = () => bar.element.querySelector('.herdr-tab-new-failed')?.textContent;
  const pressable = () => new Set([...bar.element.querySelectorAll('.herdr-tab-confirm button')].map((button) => !button.hasAttribute('disabled')));

  click('.herdr-tab-new');
  window.document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
  const scrolled = form();
  click('.herdr-tab-new-folder');
  typeTabFolder('D:/nowhere');
  click('.herdr-tab-new-shell');
  page.press(window.document.body);
  const whileOpening = { form: form(), pressable: pressable() };
  await settled();
  const refused = { form: form(), pressable: pressable(), told: told() };
  page.press(window.document.body);

  assert.deepEqual(
    { scrolled, whileOpening, refused, pressedAfter: form() },
    { scrolled: true, whileOpening: { form: true, pressable: new Set([false]) }, refused: { form: true, pressable: new Set([true]), told: 'No folder D:/nowhere' }, pressedAfter: false },
  );
});

test('A form of a new tab left while herdr opens the tab is not come back to when it does not', async () => {
  const { bar, click } = barAboveSession('s1', web, { replies: { createTab: unlessInAFolder } });
  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  typeTabFolder('D:/nowhere');
  click('.herdr-tab-new-shell');

  page.escape(window.document.body);
  await settled();

  assert.deepEqual({ popup: shownIn(bar.element, '.herdr-tab-actions'), form: bar.element.querySelector('.herdr-tab-new-name') }, { popup: false, form: null });
});

test('The question whether to close a tab, left on its way to herdr, is not come back to when herdr does not close it', async () => {
  const { bar, asked, click } = barAboveSession('s3', web, { replies: { closeTab: failed } });
  click('.herdr-chip.selected');
  click('.herdr-tab-close');
  click('.herdr-tab-confirm-close');

  page.escape(window.document.body);
  await settled();

  assert.deepEqual({ asked, questions: window.document.querySelectorAll('.herdr-tab-closing').length, menu: shownIn(bar.element, '.herdr-tab-actions') }, { asked: [['closeTab', { tab: 'w2:t3' }]], questions: 0, menu: true });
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

    bar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, tabs: web.tabs.slice(1) }] }, { opened: { kind: 'session', id: 's3' } }));
    const meanwhile = tabs();
    leave();
    await settled();

    assert.deepEqual({ meanwhile, after: tabs() }, { meanwhile: 3, after: 2 });
  });
}

test("What herdr did not do for one tab is not told in another tab's menu", async () => {
  const { bar, click } = barAboveSession('s3', web, { replies: { setTabLamps: failed } });
  click('.herdr-chip.selected');
  click('.herdr-tab-lamps');

  bar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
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
// herdr's news draw the bar anew under the open menu: it stays, at the tab as drawn now, whose press is its own still. On
// another tab the menu is gone
test("The open tab's menu stays open as the bar is drawn anew, and goes with the tab", () => {
  const { bar } = barAboveSession('s3');
  const chip = () => bar.element.querySelector('.herdr-chip.selected');
  const now = () => ({ shown: shownIn(bar.element, '.herdr-tab-actions'), told: chip()?.getAttribute('aria-expanded') ?? 'false' });
  /** @param {string} session */
  const drawnAnew = (session) => {
    bar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, status: 'working', label: `web ${session}` }] }, { opened: { kind: 'session', id: session } }));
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
