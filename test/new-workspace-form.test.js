import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { changingSidebar, createHerdrSidebar, drawnFrom, escapes, page, partsOfViews, pressIn, settled, web, window } from '../test-support/herdr-views.js';

beforeEach(() => window.document.body.replaceChildren());

// "+" beside the search is an icon, not a row of its own: it opens the form at the top of the panel, right under the
// search, above the workspaces; a second press puts the form away
test('The + beside the search opens the form of a new workspace above the workspaces, and puts it away', () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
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
test('A new workspace is asked its folder first', () => {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));

  sidebar.newButton.click();

  const boxes = [...element.querySelectorAll('.herdr-new-workspace input')].map((box) => box.className);
  const focused = window.document.activeElement?.className;
  element.remove();
  assert.deepEqual({ boxes, focused }, { boxes: ['herdr-new-folder', 'herdr-new-name'], focused: 'herdr-new-folder' });
});

// "+" opens a workspace: its name, its folder, a terminal or Claude Code in it — and the page goes there.
// A folder that is not there is said so and the form stays to be put right; a fresh look at herdr leaves it as it is
test('A new workspace opens by its name in its folder, and the page goes there; one refused is put right in the form', async () => {
  const element = window.document.body.appendChild(window.document.createElement('div'));
  /** @param {{ folder: string }} parts */
  const createWorkspace = ({ folder }) => (folder === 'D:/nowhere' ? { ok: false, error: 'no-folder' } : { ok: true, target: '#/pane/w5:p1' });
  const { asked, ...parts } = partsOfViews({ replies: { createWorkspace } });
  const sidebar = createHerdrSidebar(element, parts, page.overlays);
  const layout = { herdr: true, workspaces: [web] };
  sidebar.show(drawnFrom(layout));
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
  sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, status: 'working' }] }));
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
    { asked, refused, kept: kept instanceof window.HTMLInputElement ? kept.value : undefined, formGone },
    {
      asked: [
        ['createWorkspace', { label: 'billing', folder: 'D:/nowhere', start: 'claude', create: false }],
        ['createWorkspace', { label: 'billing', folder: 'D:/dev/billing', start: 'shell', create: false }],
        ['remember', 'D:/dev/billing'],
        ['open', '#/pane/w5:p1'],
        ['createWorkspace', { label: 'review', folder: 'D:/dev/review', start: 'codex', create: false }],
        ['remember', 'D:/dev/review'],
        ['open', '#/pane/w5:p1'],
      ],
      refused: 'There is no such folder.',
      kept: 'billing',
      formGone: true,
    },
  );
});

// A folder that is not there is offered to be made: the press makes it and opens the workspace there as first asked —
// its name, what starts in it; one that cannot be made is said so; a folder typed anew takes the offer away
test('A folder that is not there is offered to be made, and the workspace opened in it as first asked', async () => {
  const element = window.document.body.appendChild(window.document.createElement('div'));
  /** @param {{ folder: string, create: boolean }} parts */
  const createWorkspace = ({ folder, create }) => {
    if (!create) return { ok: false, error: 'no-folder' };
    return folder === 'D:/locked/notes' ? { ok: false, error: 'not-created' } : { ok: true, target: '#/pane/w5:p1' };
  };
  const { asked, ...parts } = partsOfViews({ replies: { createWorkspace } });
  const sidebar = createHerdrSidebar(element, parts, page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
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
    { offer, notMade, offerAfterTyping: offered(), asked },
    {
      offer: true,
      notMade: { said: 'The folder could not be made.', offer: false },
      offerAfterTyping: false,
      asked: [
        ['createWorkspace', { label: 'shop', folder: 'D:/work/shop', start: 'claude', create: false }],
        ['createWorkspace', { label: 'shop', folder: 'D:/work/shop', start: 'claude', create: true }],
        ['remember', 'D:/work/shop'],
        ['open', '#/pane/w5:p1'],
        ['createWorkspace', { label: 'notes', folder: 'D:/locked/notes', start: 'shell', create: false }],
        ['createWorkspace', { label: 'notes', folder: 'D:/locked/notes', start: 'shell', create: true }],
        ['createWorkspace', { label: 'notes', folder: 'D:/locked/notes', start: 'shell', create: false }],
      ],
    },
  );
});

/**
 * The new workspace's form, opened: its name and folder boxes, and choosing a folder as the page does — typed, or picked
 * from those offered.
 */
function newWorkspaceForm() {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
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
test('A new workspace given no name is named after its folder', () => {
  const form = newWorkspaceForm();
  const namedAfter = (/** @type {string} */ path) => {
    form.choose(path);
    return form.name.value;
  };

  assert.deepEqual([namedAfter('D:/dev/billing'), namedAfter('/home/ann/notes/'), namedAfter('D:\\dev\\shop')], ['billing', 'notes', 'shop']);
});

// A name typed for the new workspace stays as typed whatever folder is chosen; cleared, it follows the folder again
test('A name typed for a new workspace stays whatever folder is chosen', () => {
  const form = newWorkspaceForm();

  form.typeName('review');
  form.choose('D:/dev/billing');
  const typed = form.name.value;
  form.typeName('');
  form.choose('D:/dev/shop');

  assert.deepEqual({ typed, cleared: form.name.value }, { typed: 'review', cleared: 'shop' });
});

test('Why a workspace was not opened is told until it is asked for again, the cursor where it is to be put right', async () => {
  /** @type {((reply: unknown) => void)[]} */
  const answers = [];
  const { element, sidebar } = changingSidebar({ replies: { createWorkspace: () => new Promise((resolve) => void answers.push(resolve)) } });
  const now = () => ({ told: element.querySelector('.herdr-new-error')?.textContent, waits: element.querySelector('.herdr-new-workspace.sending') !== null, cursor: window.document.activeElement?.getAttribute('aria-label') });
  sidebar.newButton.click();
  const seen = [];

  for (const error of ['empty', 'failed']) {
    pressIn(element, '.herdr-new-shell');
    seen.push(now());
    answers.at(-1)?.({ ok: false, error });
    await settled();
    seen.push(now());
  }

  const [name, folder] = ['Name of the new workspace', 'Folder of the new workspace'];
  assert.deepEqual(seen, [
    { told: '', waits: true, cursor: folder },
    { told: 'Name the workspace.', waits: false, cursor: name },
    { told: '', waits: true, cursor: name },
    { told: 'herdr did not open the workspace.', waits: false, cursor: folder },
  ]);
});

test('Cancel puts the form of a new workspace away, opening none', () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.newButton.click();

  pressIn(element, '.herdr-new-cancel');

  assert.deepEqual({ form: element.querySelector('.herdr-new-workspace'), asked }, { form: null, asked: [] });
});

test("Enter on one of the new workspace's buttons is that button's, and starts nothing else", () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.newButton.click();

  element.querySelector('.herdr-new-codex')?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

  assert.deepEqual(asked, []);
});

test('A letter typed in the form of a new workspace opens nothing', () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.newButton.click();

  for (const box of element.querySelectorAll('.herdr-new-workspace input')) box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'a', bubbles: true }));

  assert.deepEqual(asked, []);
});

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
