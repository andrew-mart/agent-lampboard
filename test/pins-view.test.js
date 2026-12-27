import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// the icons are drawn as their module loads: the DOM is set up first
Object.assign(globalThis, { window, document: window.document });
const { createPinsView } = await import('../public/view/pins-view.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);

const spec = { path: 'D:\\dev\\shop\\docs\\spec.md', at: '2026-10-28T09:00:00.000Z' };
const design = { path: 'D:\\dev\\shop\\docs\\design.pdf', at: '2026-10-28T09:05:00.000Z' };

/**
 * The pinned files' section in a page, what it asks for recorded; a path pinned by hand comes to these outcomes in turn;
 * the disk holds D:\\dev\\shop\\ with docs in it, and spec.md in docs.
 * @param {readonly (import('../public/view/pins-store.js').PinOutcome | Promise<import('../public/view/pins-store.js').PinOutcome>)[]} outcomes
 * @param {string} [start] - the path to pin starts at: the session's project folder; none — the session's folder unknown
 */
function pinsShown(outcomes = [], start = undefined) {
  /** @type {string[][]} */
  const asked = [];
  const left = [...outcomes];
  const view = createPinsView({
    open: (path) => void asked.push(['open', path]),
    openFolder: (path) => void asked.push(['open folder', path]),
    unpin: (path) => void asked.push(['unpin', path]),
    pinPath: async (scope, path) => {
      asked.push(['pin', scope, path]);
      return left.shift() ?? 'failed';
    },
    rename: (path, name) => void asked.push(['rename', path, name]),
    move: (path, place) => void asked.push(['move', path, String(place)]),
    pathsOnDisk: async (typed) => {
      asked.push(['offers', typed]);
      if (typed === 'D:\\dev\\shop\\') return [{ path: 'D:\\dev\\shop\\docs\\', name: 'docs', kind: 'folder' }];
      if (typed === 'D:\\dev\\shop\\docs\\') return [{ path: 'D:\\dev\\shop\\docs\\spec.md', name: 'spec.md', kind: 'file' }];
      return [];
    },
    iconOf: (name) => Object.assign(window.document.createElement('span'), { className: 'file-icon', title: name }),
    startPath: () => start,
  }, page.overlays);
  window.document.body.replaceChildren(view.element);
  /** @param {string} selector */
  const element = (selector) => {
    const found = view.element.querySelector(selector);
    assert.ok(found instanceof window.HTMLElement, `no ${selector}`);
    return found;
  };
  const settled = () => new Promise((done) => setTimeout(done, 0));
  return { view, asked, element, settled };
}

// The files pinned beside the session, first those pinned to it, then its project's, each once — named, and marked by
// where it is pinned; a click opens one, × unpins it; with none pinned the section says how one is pinned
test('pinsView_Should_ListPinnedFilesOnce_MarkedByWhereTheyArePinned_OpeningAndUnpinningThem', () => {
  const { view, asked } = pinsShown();

  view.show({ folder: [spec], session: [design, spec] });
  const rows = [...view.element.querySelectorAll('.pin-row')].map((row) => [row.querySelector('.pin-name')?.textContent, row.querySelector('.pin-scope')?.textContent]);
  view.element.querySelectorAll('.pin-open')[1]?.dispatchEvent(new window.MouseEvent('click'));
  view.element.querySelectorAll('.pin-remove')[0]?.dispatchEvent(new window.MouseEvent('click'));
  view.show({ folder: [], session: [] });

  assert.deepEqual(
    { rows, asked, none: [view.element.hidden, view.element.querySelectorAll('.pin-row').length, view.element.querySelector('.pins-empty') !== null] },
    {
      rows: [
        ['design.pdf', 'session'],
        ['spec.md', 'session · desk'],
      ],
      asked: [
        ['open', spec.path],
        ['unpin', design.path],
      ],
      none: [false, 0, true],
    },
  );
});

// A folder pinned is listed as one — marked a folder, by its own name, without a file's icon — and a click shows its
// files
test('pinsView_Should_ListPinnedFolder_ShowingItsFilesAtClick', () => {
  const { view, asked, element } = pinsShown();

  view.show({ folder: [], session: [{ path: 'D:\\dev\\shop\\docs', at: '2026-10-28T09:10:00.000Z', kind: 'folder' }] });
  const row = element('.pin-row');
  const drawn = { folder: row.classList.contains('folder'), name: row.querySelector('.pin-name')?.textContent, fileIcon: row.querySelector('.file-icon') !== null };
  element('.pin-open').click();

  assert.deepEqual({ drawn, asked }, { drawn: { folder: true, name: 'docs', fileIcon: false }, asked: [['open folder', 'D:\\dev\\shop\\docs']] });
});

// A file is pinned by its path too: + over the list asks for it — the spaces and quotes around a path pasted in left out
// — and where to pin it, the project or this session; with no file there it says why and asks on, pinned it asks no more
test('pinsView_Should_PinFileByItsPath_ToProjectOrSession_TellingWhyNot', async () => {
  const { view, asked, element, settled } = pinsShown(['not-found', 'pinned']);
  view.show({ folder: [], session: [] });

  element('.pins-add').click();
  const field = element('input.pins-path');
  assert.ok(field instanceof window.HTMLInputElement);
  field.value = '  "D:\\dev\\shop\\docs\\api.md"  ';
  element('.pins-to-session').click();
  await settled();
  const told = view.element.querySelector('.pins-told')?.textContent;
  field.value = 'D:\\dev\\shop\\docs\\spec.md';
  field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await settled();

  assert.deepEqual(
    { asked, told, asking: view.element.querySelector('input.pins-path') !== null },
    {
      asked: [
        ['pin', 'session', 'D:\\dev\\shop\\docs\\api.md'],
        ['pin', 'folder', 'D:\\dev\\shop\\docs\\spec.md'],
      ],
      told: 'Nothing there: no file or folder.',
      asking: false,
    },
  );
});

// Put away while the viewer looks for the file, and asked for again: the first path is pinned once the next is being typed
test('A path pinned late leaves the next one asked for', async () => {
  /** @type {(outcome: import('../public/view/pins-store.js').PinOutcome) => void} */
  let answer = () => undefined;
  const { view, element, settled } = pinsShown([new Promise((resolve) => (answer = resolve))]);
  view.show({ folder: [], session: [] });
  const field = () => {
    const found = element('input.pins-path');
    assert.ok(found instanceof window.HTMLInputElement);
    return found;
  };
  page.press(element('.pins-add'));
  field().value = spec.path;
  field().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  page.escape();
  page.press(element('.pins-add'));
  field().value = design.path;

  answer('pinned');
  await settled();

  assert.equal(field().value, design.path);
});

// The path typed to pin is offered on from the disk under the field: a folder picked goes in the field and offers what
// is in it, a file picked goes in the field whole, to be pinned
test('pinsView_Should_OfferPathsOnDisk_ToPin_FolderByFolder', async () => {
  const { view, asked, element, settled } = pinsShown();
  view.show({ folder: [], session: [] });
  element('.pins-add').click();
  const field = element('input.pins-path');
  assert.ok(field instanceof window.HTMLInputElement);
  const offered = () => [...view.element.querySelectorAll('.pins-offers button')].map((one) => one.textContent);
  /** @param {string} name */
  const pick = (name) => [...view.element.querySelectorAll('.pins-offers button')].find((one) => one.textContent === name)?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  field.value = 'D:\\dev\\shop\\';
  field.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settled();
  const inShop = offered();
  pick('docs');
  await settled();
  const inDocs = { field: field.value, offered: offered() };
  pick('spec.md');
  await settled();

  assert.deepEqual(
    { inShop, inDocs, picked: { field: field.value, offered: offered() }, asked: asked.filter(([what]) => what === 'offers') },
    {
      inShop: ['docs'],
      inDocs: { field: 'D:\\dev\\shop\\docs\\', offered: ['spec.md'] },
      picked: { field: 'D:\\dev\\shop\\docs\\spec.md', offered: [] },
      asked: [
        ['offers', 'D:\\dev\\shop\\'],
        ['offers', 'D:\\dev\\shop\\docs\\'],
      ],
    },
  );
});

// The path to pin starts at the session's project folder — what is in it offered at once, the cursor after it; with the
// session's folder unknown it starts empty
test('pinsView_Should_StartPathToPinAtProjectFolder_OfferingWhatIsInIt', async () => {
  /** @param {string | undefined} start */
  const opened = async (start) => {
    const shown = pinsShown([], start);
    shown.view.show({ folder: [], session: [] });
    shown.element('.pins-add').click();
    await shown.settled();
    const field = shown.element('input.pins-path');
    assert.ok(field instanceof window.HTMLInputElement);
    return { field: field.value, cursor: field.selectionStart, offered: [...shown.view.element.querySelectorAll('.pins-offers button')].map((one) => one.textContent), asked: shown.asked };
  };

  assert.deepEqual([await opened('D:\\dev\\shop\\'), await opened(undefined)], [
    { field: 'D:\\dev\\shop\\', cursor: 12, offered: ['docs'], asked: [['offers', 'D:\\dev\\shop\\']] },
    { field: '', cursor: 0, offered: [], asked: [] },
  ]);
});

// A pinned file is named in the list as one likes, the file's own name left as it is: ✎ on its row gives a field — the
// name given, else empty with the file's name in it greyed — Enter or ✓ keeps the name, Esc or ✕ leaves it
test('pinsView_Should_NamePinnedFileInList_FileNameUnchanged', () => {
  const { view, asked, element } = pinsShown();
  view.show({ folder: [spec], session: [] });

  element('.pin-rename').click();
  const field = element('input.pin-name-field');
  assert.ok(field instanceof window.HTMLInputElement);
  const offered = [field.value, field.placeholder];
  field.value = 'Leave it';
  page.escape();
  // a browser takes the focus from the field as it goes
  field.dispatchEvent(new window.FocusEvent('blur'));
  element('.pin-rename').click();
  element('input.pin-name-field');
  const named = element('input.pin-name-field');
  assert.ok(named instanceof window.HTMLInputElement);
  named.value = 'Spec v2';
  named.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  view.show({ folder: [{ ...spec, name: 'Spec v2' }], session: [] });

  assert.deepEqual(
    { offered, asked, label: view.element.querySelector('.pin-name')?.textContent, leftToPage: page.agentStopped() },
    { offered: ['', 'spec.md'], asked: [['rename', spec.path, 'Spec v2']], label: 'Spec v2', leftToPage: 0 },
  );
});

// Its user goes on to something else: a name half typed is kept, as the focus lost keeps any
test('A press elsewhere keeps the name typed for a pin', () => {
  const { view, asked, element } = pinsShown();
  view.show({ folder: [spec], session: [] });
  element('.pin-rename').click();
  Object.assign(element('input.pin-name-field'), { value: 'Spec v2' });

  page.press(window.document.body);

  assert.deepEqual({ asked, naming: view.element.querySelector('input.pin-name-field') }, { asked: [['rename', spec.path, 'Spec v2']], naming: null });
});

// Pressed, the two would take the focus from the field, and what loses the focus is kept
test('The name typed for a pin is left by ✕ and kept by ✓', () => {
  const { view, asked, element } = pinsShown();
  view.show({ folder: [spec], session: [] });
  /** @param {string} name @param {string} button @returns {Element | null} — the field, if it is there still */
  const typedThenPressed = (name, button) => {
    element('.pin-rename').click();
    Object.assign(element('input.pin-name-field'), { value: name });
    page.press(element(button));
    return view.element.querySelector('input.pin-name-field');
  };

  const fields = [typedThenPressed('Leave it', '.note-leave-edit'), typedThenPressed('Spec v2', '.note-keep-edit')];

  assert.deepEqual({ asked, fields }, { asked: [['rename', spec.path, 'Spec v2']], fields: [null, null] });
});

// The list is drawn anew as the name's field closes, and the pencil pressed for it is gone
test('The focus goes back to the pencil of the pin whose name was asked for, by Escape and by Enter', () => {
  const { view, element } = pinsShown();
  view.show({ folder: [design, spec], session: [] });
  const askName = () => page.press(view.element.querySelectorAll('.pin-rename')[1]);
  const focused = () => window.document.activeElement?.getAttribute('aria-label');

  askName();
  page.escape();
  const byEscape = focused();
  askName();
  element('input.pin-name-field').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

  assert.deepEqual([byEscape, focused()], ['Name spec.md in the list', 'Name spec.md in the list']);
});

// The path asked for is put away by Escape wherever the focus is — on the + that opened it, in Safari on nothing — and the
// agent at work goes on; a press elsewhere leaves it, what is typed in it kept
test('Escape closes the path to pin and nothing else, its cross as well, a press elsewhere leaves it', () => {
  const { view, asked, element } = pinsShown();
  view.show({ folder: [], session: [] });
  const field = () => view.element.querySelector('input.pins-path');
  const before = page.agentStopped();

  page.press(element('.pins-add'));
  Object.assign(field() ?? {}, { value: '/srv/shop' });
  page.press(window.document.body);
  const kept = field() instanceof window.HTMLInputElement ? field()?.closest('[hidden]') === null : undefined;
  const told = element('.pins-add').getAttribute('aria-expanded');
  page.escape(window.document.body);
  const onPage = field();
  page.press(element('.pins-add'));
  page.escape();
  const inIt = field();
  const focus = window.document.activeElement === element('.pins-add');
  page.press(element('.pins-add'));
  page.press(element('.pins-leave'));

  assert.deepEqual(
    { kept, told, onPage, inIt, focus, byCross: field(), leftToPage: page.agentStopped() - before, asked },
    { kept: true, told: 'true', onPage: null, inIt: null, focus: true, byCross: null, leftToPage: 0, asked: [] },
  );
});

// A pin is dragged by its row to another place in the list: the place it is let go at told — between the rows as they
// stood — the click that ends the drag opening nothing; let go where it was, or a mouse moved a pixel or two, nothing
test('pinsView_Should_MovePinDraggedByItsRowToAnotherPlace', () => {
  const { view, asked } = pinsShown();
  const readme = { path: 'D:\\dev\\shop\\README.md', at: '2026-10-28T09:10:00.000Z' };
  view.show({ session: [spec], folder: [design, readme] });
  /** The rows as drawn now, laid out 40px apart — a drag let go where it was draws them anew. */
  const laidOut = () => {
    const rows = [...view.element.querySelectorAll('.pin-row')].filter((row) => row instanceof window.HTMLElement);
    rows.forEach((row, at) => Object.defineProperty(row, 'getBoundingClientRect', { value: () => ({ top: 40 * at, bottom: 40 * at + 30, height: 30, left: 0, right: 200, width: 200, x: 0, y: 40 * at, toJSON: () => undefined }), configurable: true }));
    return rows;
  };
  /** @param {string} type @param {EventTarget} at @param {number} y */
  const pointer = (type, at, y) => at.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: 20, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  /** @param {Element} from @param {number} y @param {readonly number[]} path */
  const drag = (from, y, path) => {
    pointer('pointerdown', from, y);
    for (const step of path) pointer('pointermove', window, step);
    pointer('pointerup', window, path.at(-1) ?? y);
  };
  /** @param {number} at */
  const rowAt = (at) => {
    const row = laidOut()[at];
    assert.ok(row !== undefined);
    return row;
  };

  drag(rowAt(0), 15, [17]);
  drag(rowAt(0), 15, [30, 25]);
  const opening = rowAt(2).querySelector('.pin-open');
  assert.ok(opening instanceof window.HTMLElement);
  drag(opening, 95, [80, 5]);
  opening.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  assert.deepEqual(asked, [['move', readme.path, '0']]);
});
