import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement });
const { createEditedFiles, createFileEditor } = await import('../public/view/file-editor.js');
const { nameAt } = await import('../public/model/code-name.js');

/**
 * @typedef {{ text: string, line: number | undefined, typed: (text: string) => void, look: (intent: import('../public/model/name-lookup.js').NameIntent) => void }} FakeEditor
 *   — typed: as the user types the whole text over; look: as the editor's own key does
 */

/** Fails once the page no longer waits for what it asked, as a browser's fetch does. @param {AbortSignal | null | undefined} signal */
const givenUp = (signal) => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));

/** What the notes' switch says it does, as the page names it, by the editor chosen now. */
const switchTitles = { live: 'Edit notes as blocks, as Notion does (Milkdown)', blocks: 'Edit notes with a live preview, as Obsidian does (CodeMirror)' };

/**
 * A viewer serving files from a map of path → text, each with its version — the text's count of writes — and the
 * panel's editor over it, an editor that keeps its text as typed, with a code's tools unless told it edits prose. The
 * notes' editor is the live preview until switched, as the page switches it: the choice changed, the file being edited
 * made anew.
 * @param {Record<string, string>} files
 * @param {{ tools?: 'code' | 'prose', isSlow?: boolean, edited?: import('../public/view/file-editor.js').EditedFiles }} [kind] - isSlow:
 *   an editor is loaded only once the test lets it, by letIn; edited: the files being edited in another of the panel's editors too
 */
function editing(files, { tools = 'code', isSlow = false, edited = createEditedFiles() } = {}) {
  /** @type {'live' | 'blocks'} */
  let notes = 'live';
  /** The notes' editor each editor was made in, in turn. @type {('live' | 'blocks')[]} */
  const madeIn = [];
  /** @type {Map<string, { text: string, version: number }>} */
  const disk = new Map(Object.entries(files).map(([path, text]) => [path, { text, version: 1 }]));
  /** @type {{ body: { path: string, content: string, version: string }, headers: HeadersInit | undefined }[]} */
  const saves = [];
  /** @type {FakeEditor | undefined} */
  let editor;
  /** Every editor made, and whether it was let go of. @type {{ text: string, disposed: boolean }[]} */
  const madeEditors = [];
  /** The editor's cursor, in its text. */
  let cursor = 0;
  /** The editors being loaded on a slow line, each let in, or lost, by its call. @type {{ letIn: () => void, lose: () => void }[]} */
  const loading = [];
  /** What the viewer waits for before it writes a file it is told to, and before it answers with one it has read. */
  const slowly = { writes: Promise.resolve(), reads: Promise.resolve() };
  /** The names looked up in the project: what for, and where each stands. @type {unknown[][]} */
  const named = [];
  /** @param {unknown} body @param {number} [status] */
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (url, init) => {
    const address = new URL(String(url), 'http://localhost/');
    if (address.pathname === '/api/file') {
      const file = disk.get(address.searchParams.get('path') ?? '');
      await slowly.reads;
      return file === undefined ? reply({ ok: false, error: 'not-found' }, 404) : reply({ ok: true, content: file.text, version: `v${file.version}` });
    }
    const body = JSON.parse(String(init?.body));
    saves.push({ body, headers: init?.headers });
    await Promise.race([slowly.writes, givenUp(init?.signal)]);
    const file = disk.get(body.path);
    if (file === undefined) return reply({ ok: false, error: 'not-found' }, 404);
    if (body.version !== `v${file.version}`) return reply({ ok: false, error: 'changed', content: file.text, version: `v${file.version}` }, 409);
    disk.set(body.path, { text: body.content, version: file.version + 1 });
    return reply({ ok: true, version: `v${file.version + 1}` });
  };
  const files_ = createFileEditor({
    files: edited,
    onName: (intent, place) => named.push([intent, place]),
    notesEngine: {
      title: () => switchTitles[notes],
      switch: () => {
        notes = notes === 'live' ? 'blocks' : 'live';
        void files_.remake();
      },
    },
    makeEditor: async (host, { text, line, onChange, onLook }) => {
      madeIn.push(notes);
      // as the markdown's editor does, before it is there itself: once its own module has come, and that may be slow too
      const box = document.createElement('div');
      box.className = 'editor-box';
      box.dataset.nth = String(madeIn.length - 1);
      host.replaceChildren(box);
      if (isSlow) await new Promise((come, fail) => void loading.push({ letIn: () => come(undefined), lose: () => fail(new TypeError('Failed to fetch dynamically imported module')) }));
      host.replaceChildren(box);
      const made = {
        text,
        line,
        look: onLook,
        /** @param {string} typed */
        typed: (typed) => {
          made.text = typed;
          onChange();
        },
      };
      editor = made;
      const kept = { text, disposed: false };
      madeEditors.push(kept);
      return { tools, text: () => made.text, replace: (value) => (made.text = value), nameAtCursor: () => nameAt(made.text, cursor), search: () => undefined, undo: () => undefined, redo: () => undefined, focus: () => undefined, dispose: () => (kept.disposed = true) };
    },
  });
  document.body.replaceChildren(files_.element);
  /** @param {string} label */
  const press = (label) => {
    const button = [...files_.element.querySelectorAll('button')].find((one) => one.textContent === label || one.title === label);
    assert.ok(button instanceof window.HTMLButtonElement, `no button ${label}`);
    button.click();
  };
  const status = () => files_.element.querySelector('.code-edit-status')?.textContent ?? '';
  /** Lets the page's promises settle — setImmediate, not the timers a test may have taken over. */
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  /** The editor asked for as the first, second… comes at last. @param {number} nth */
  const letIn = async (nth) => {
    loading[nth]?.letIn();
    await settle();
  };
  /** …or does not come after all. @param {number} nth */
  const lose = async (nth) => {
    loading[nth]?.lose();
    await settle();
  };
  /** The files written, or read, slowly from now on, until what is given back is called. @param {'writes' | 'reads'} what */
  const hold = (what) => {
    /** @type {() => void} */
    let letGo = () => undefined;
    slowly[what] = new Promise((resolve) => {
      letGo = resolve;
    });
    return async () => {
      letGo();
      await settle();
    };
  };
  /** The cursor put into a word, or — with none — at the text's end. @param {string | undefined} word */
  const cursorOn = (word) => {
    const text = editor?.text ?? '';
    cursor = word === undefined ? text.length : text.indexOf(word) + 1;
  };
  const says = () => files_.element.querySelector('.code-edit-note:not([hidden])')?.textContent ?? '';
  /** Which editors are on the page: the first asked for is 0. */
  const inSight = () => [...files_.element.querySelectorAll('.editor-box')].map((box) => (box instanceof HTMLElement ? Number(box.dataset.nth) : undefined));
  return { files: files_, disk, saves, editor: () => editor, editors: () => madeEditors, madeIn, press, status, says, inSight, settle, letIn, lose, hold, named, cursorOn };
}

// The panel has two leaves, each with an editor of its own
test('A file gone on with in another editor stays there as the one before is left, with what was typed in it', async () => {
  const edited = createEditedFiles();
  const target = { path: 'D:/dev/shop/notes.md', line: undefined, endLine: undefined };
  const disk = { [target.path]: 'Buy milk' };
  const [first, second] = [editing(disk, { edited }), editing(disk, { edited })];
  await first.files.open(target);
  first.editor()?.typed('Buy milk and bread');

  await second.files.open(target);
  const goneOnWith = second.editor()?.text;
  first.files.leave();
  second.editor()?.typed('Buy bread');

  assert.deepEqual([goneOnWith, second.editors().map(({ disposed }) => disposed), second.files.text()], ['Buy milk and bread', [false], 'Buy bread']);
});

// A file opened for editing shows its text at the line asked for; what is typed is saved from the viewer's page with
// the version read, and the next save goes on from the version saved
test('fileEditor_Should_SaveTypedTextOverVersionRead_AndNextSaveFromVersionSaved', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n' });
  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: 1, endLine: undefined });

  const shown = { text: page.editor()?.text, line: page.editor()?.line };
  page.editor()?.typed('export const perSecond = 20;\n');
  page.press('Save');
  await page.settle();
  const afterFirst = page.status();
  page.editor()?.typed('export const perSecond = 30;\n');
  page.press('Save');
  await page.settle();

  assert.deepEqual(
    { shown, saves: page.saves, afterFirst, disk: page.disk.get('D:/dev/shop/limits.ts') },
    {
      shown: { text: 'export const perSecond = 10;\n', line: 1 },
      saves: [
        { body: { path: 'D:/dev/shop/limits.ts', content: 'export const perSecond = 20;\n', version: 'v1' }, headers: { 'Content-Type': 'application/json', 'X-Viewer': '1' } },
        { body: { path: 'D:/dev/shop/limits.ts', content: 'export const perSecond = 30;\n', version: 'v2' }, headers: { 'Content-Type': 'application/json', 'X-Viewer': '1' } },
      ],
      afterFirst: 'Saved',
      disk: { text: 'export const perSecond = 30;\n', version: 3 },
    },
  );
});

/** Whether there is something to save, by the button for it. @param {ReturnType<typeof editing>} page */
const isToSave = (page) => {
  const save = [...page.files.element.querySelectorAll('button')].find((one) => one.textContent === 'Save');
  assert.ok(save instanceof window.HTMLButtonElement);
  return !save.disabled;
};

test('A file only opened has nothing to save, until something is typed in it', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'one' }, { isSlow: true });
  void page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  await page.settle();
  const now = () => [isToSave(page), page.status()];
  const opening = now();
  await page.letIn(0);
  const opened = now();

  page.editor()?.typed('one, two');

  assert.deepEqual([opening, opened, now()], [[false, 'Opening…'], [false, ''], [true, 'Unsaved changes']]);
});

// The notes' editor switched over a markdown file being edited — its button over the text — makes the file anew in the
// editor switched to, its text as it was: typed and not saved, it stays to save over the version read; untouched, there is
// nothing to save
test('fileEditor_Should_MakeProseAnewInNotesEditorSwitchedTo_KeepingWhatIsTypedAndWhatIsSaved', async () => {
  const typedInto = editing({ 'D:/dev/shop/plan.md': '* one\n' }, { tools: 'prose' });
  await typedInto.files.open({ path: 'D:/dev/shop/plan.md', line: undefined, endLine: undefined });
  typedInto.editor()?.typed('* one\n* two\n');

  typedInto.press(switchTitles.live);
  await typedInto.settle();
  const switched = { madeIn: typedInto.madeIn, firstLetGo: typedInto.editors()[0]?.disposed, text: typedInto.editor()?.text, status: typedInto.status() };
  typedInto.press('Save');
  await typedInto.settle();
  const untouched = editing({ 'D:/dev/shop/plan.md': '* one\n' }, { tools: 'prose' });
  await untouched.files.open({ path: 'D:/dev/shop/plan.md', line: undefined, endLine: undefined });
  untouched.press(switchTitles.live);
  await untouched.settle();

  assert.deepEqual(
    { switched, saved: typedInto.saves.map(({ body }) => body), untouched: { text: untouched.editor()?.text, status: untouched.status(), isToSave: isToSave(untouched) } },
    {
      switched: { madeIn: ['live', 'blocks'], firstLetGo: true, text: '* one\n* two\n', status: 'Unsaved changes' },
      saved: [{ path: 'D:/dev/shop/plan.md', content: '* one\n* two\n', version: 'v1' }],
      untouched: { text: '* one\n', status: '', isToSave: false },
    },
  );
});

test('Typed back to what the file says, a text has nothing to save once the typing stops', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = editing({ 'D:/dev/shop/limits.ts': 'one' });
  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  page.editor()?.typed('one, two');
  t.mock.timers.tick(1000);
  const typed = [isToSave(page), page.status()];

  page.editor()?.typed('one');
  t.mock.timers.tick(1000);

  assert.deepEqual([typed, [isToSave(page), page.status()]], [[true, 'Unsaved changes'], [false, '']]);
});

// Each save goes over the version of the file that the one before it made: sent before that is known, it would be refused
test('Saved again before the viewer has answered, a file is written as it was at the press once that save is over, not with what is typed since', async () => {
  const path = 'D:/dev/shop/limits.ts';
  const page = editing({ [path]: 'one' });
  await page.files.open({ path, line: undefined, endLine: undefined });
  /** @param {string} text @param {string} since — what is typed after the press */
  const save = async (text, since) => {
    page.editor()?.typed(text);
    page.press('Save');
    page.editor()?.typed(since);
    await page.settle();
  };

  const letFirst = page.hold('writes');
  await save('one, two', 'one, two, th');
  await save('one, two, three', 'one, two, three, fo');
  const letSecond = page.hold('writes');
  await letFirst();
  await save('one, two, three, four', 'one, two, three, four, fi');
  await letSecond();

  assert.deepEqual(page.saves.map(({ body }) => body.content), ['one, two', 'one, two, three', 'one, two, three, four']);
  assert.deepEqual([page.files.text(), page.status(), isToSave(page), page.says()], ['one, two, three, four, fi', 'Unsaved changes', true, '']);
});

test('A file saved and left is read anew as it is opened again', async () => {
  const target = { path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined };
  const page = editing({ [target.path]: 'one' });
  await page.files.open(target);
  page.editor()?.typed('one, two');
  page.press('Save');
  await page.settle();
  page.files.leave();
  page.disk.set(target.path, { text: 'one, two, says the session', version: 3 });

  await page.files.open(target);

  assert.deepEqual([page.editor()?.text, isToSave(page)], ['one, two, says the session', false]);
  assert.deepEqual(page.editors().map(({ disposed }) => disposed), [true, false]);
});

for (const { what, during, typed } of [
  { what: 'typed in a file once it was saved', during: false, typed: 'one, two, three' },
  { what: 'undone in a file as it is being saved', during: true, typed: 'one' },
]) {
  test(`What is ${what} is kept as the file is left`, async () => {
    const target = { path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined };
    const page = editing({ [target.path]: 'one' });
    await page.files.open(target);
    page.editor()?.typed('one, two');
    const letWrite = page.hold('writes');
    page.press('Save');
    await page.settle();
    if (!during) await letWrite();

    page.editor()?.typed(typed);
    page.files.leave();
    await letWrite();
    await page.files.open(target);

    assert.deepEqual([page.disk.get(target.path)?.text, page.editor()?.text, page.status()], ['one, two', typed, 'Unsaved changes']);
  });
}

// A phone loses a request under way as its browser is put away: such a one neither ends nor fails
test('A save lost on its way is given up after a while, and the file can be saved again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const path = 'D:/dev/shop/limits.ts';
  const page = editing({ [path]: 'one' });
  await page.files.open({ path, line: undefined, endLine: undefined });
  page.hold('writes');
  page.editor()?.typed('one, two');
  page.press('Save');
  await page.settle();
  t.mock.timers.tick(1000);
  const waiting = page.status();

  t.mock.timers.tick(20_000);
  await page.settle();
  const givenUpOn = [page.status(), page.files.element.querySelector('.code-edit-note')?.textContent, isToSave(page)];
  page.press('Save');
  await page.settle();

  assert.deepEqual([waiting, givenUpOn, page.saves.length], ['Saving…', ['Unsaved changes', 'Not saved: the viewer did not answer.', true], 2]);
});

test('What comes of saving a file is not said over the next one', async () => {
  const [limits, clock] = ['limits.ts', 'clock.ts'].map((name) => ({ path: `D:/dev/shop/${name}`, line: undefined, endLine: undefined }));
  assert.ok(limits !== undefined && clock !== undefined);
  const page = editing({ [limits.path]: 'one', [clock.path]: 'now' });
  await page.files.open(limits);
  const letFirst = page.hold('writes');
  for (const text of ['one, two', 'one, two, three']) {
    page.editor()?.typed(text);
    page.press('Save');
    await page.settle();
  }
  const letSecond = page.hold('writes');

  await page.files.open(clock);
  const said = [page.status()];
  for (const letGo of [letFirst, letSecond]) {
    await letGo();
    said.push(page.status());
  }

  assert.deepEqual([said, page.disk.get(limits.path)?.text], [['', '', ''], 'one, two, three']);
});

test('A file being opened says so until it is there, though another one was typed in just before', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = editing({ 'D:/dev/shop/limits.ts': 'one', 'D:/dev/shop/clock.ts': 'now' }, { isSlow: true });
  void page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  await page.settle();
  await page.letIn(0);
  page.editor()?.typed('one, two');

  void page.files.open({ path: 'D:/dev/shop/clock.ts', line: undefined, endLine: undefined });
  await page.settle();
  t.mock.timers.tick(1000);

  assert.equal(page.status(), 'Opening…');
});

// Opened again at once, it may be read before it is written, and that be told after
for (const { when, isWritten } of [
  { when: 'once that is over', isWritten: true },
  { when: 'before that is over', isWritten: false },
]) {
  test(`Left while its save is on its way, a file opened again ${when} is as it was saved, with nothing to save in it`, async () => {
    const target = { path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined };
    const page = editing({ [target.path]: 'one' });
    await page.files.open(target);
    const letWrite = page.hold('writes');
    page.editor()?.typed('one, two');
    page.press('Save');
    await page.settle();
    page.files.leave();
    if (isWritten) await letWrite();
    const letRead = page.hold('reads');

    void page.files.open(target);
    await page.settle();
    await letWrite();
    await letRead();

    assert.deepEqual([page.editor()?.text, isToSave(page), page.status()], ['one, two', false, '']);
  });
}

// A page open since before an update of the viewer is refused what it has not loaded yet
const missing = 'The editor could not load: the viewer is out of reach, or was updated since this page was opened.';

test('A file whose editor does not come says why, and the words left unsaved in it are there once one does', async () => {
  const target = { path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined };
  const page = editing({ [target.path]: 'one' }, { isSlow: true });
  const open = async () => {
    void page.files.open(target);
    await page.settle();
  };
  await open();
  await page.letIn(0);
  page.editor()?.typed('one, two');

  await open();
  await page.lose(1);
  const refused = [page.says(), page.status(), isToSave(page)];
  await open();
  await page.letIn(2);

  assert.deepEqual([refused, page.editor()?.text, page.says()], [[missing, '', false], 'one, two', '']);
});

/** A markdown file in the live preview, the other editor of the notes on its way to it. */
const switching = async () => {
  const path = 'D:/dev/shop/plan.md';
  const page = editing({ [path]: '- one\n' }, { tools: 'prose', isSlow: true });
  void page.files.open({ path, line: undefined, endLine: undefined });
  await page.settle();
  await page.letIn(0);
  page.press(switchTitles.live);
  await page.settle();
  return page;
};

test('A markdown file goes on in the editor it is in, to be typed in and saved, when the one switched to does not come', async () => {
  const page = await switching();
  page.editor()?.typed('- one\n- two\n');

  await page.lose(1);
  const said = [page.says(), page.status()];
  page.press('Save');
  await page.settle();

  assert.deepEqual([said, page.inSight(), page.editors().map(({ disposed }) => disposed)], [[missing, 'Unsaved changes'], [0], [false]]);
  assert.equal(page.disk.get('D:/dev/shop/plan.md')?.text, '- one\n- two\n');
});

test('What is typed while the editor switched to is on its way is in that once it has come', async () => {
  const page = await switching();
  page.editor()?.typed('- one\n- two\n');
  const before = page.inSight();

  await page.letIn(1);

  assert.deepEqual([before, page.inSight(), page.editors().map(({ disposed }) => disposed)], [[0], [1], [true, false]]);
  assert.deepEqual([page.madeIn, page.editor()?.text, page.status()], [['live', 'blocks'], '- one\n- two\n', 'Unsaved changes']);
});

test("The notes' editor switched there and back while it is on its way, a markdown file is in the one chosen last", async () => {
  const page = await switching();
  page.press(switchTitles.live);
  await page.settle();

  await page.letIn(2);
  await page.letIn(1);

  assert.deepEqual([page.madeIn.at(-1), page.inSight(), page.editors().map(({ disposed }) => disposed)], ['live', [2], [true, false, true]]);
});

test('A file opened after the editor of another was switched is in the place of that one', async () => {
  const page = await switching();
  await page.letIn(1);

  void page.files.open({ path: 'D:/dev/shop/plan.md', line: undefined, endLine: undefined });
  await page.settle();
  await page.letIn(2);

  assert.deepEqual(page.inSight(), [2]);
});

test('An editor that comes once another file is opened leaves the editor of that one in its place', async () => {
  const page = editing({ 'D:/dev/shop/plan.md': '# Plan', 'D:/dev/shop/clock.ts': 'now' }, { isSlow: true });
  for (const path of ['D:/dev/shop/plan.md', 'D:/dev/shop/clock.ts']) {
    void page.files.open({ path, line: undefined, endLine: undefined });
    await page.settle();
  }
  await page.letIn(1);
  const before = page.inSight();

  await page.letIn(0);

  assert.deepEqual([before, page.inSight()], [[1], [1]]);
});

test('An editor that does not come once another file is opened is nothing to say over that one', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'one', 'D:/dev/shop/clock.ts': 'now' }, { isSlow: true });
  for (const path of ['D:/dev/shop/limits.ts', 'D:/dev/shop/clock.ts']) {
    void page.files.open({ path, line: undefined, endLine: undefined });
    await page.settle();
  }

  await page.lose(0);
  await page.letIn(1);

  assert.deepEqual([page.says(), page.editor()?.text], ['', 'now']);
});

test("Code being edited stays in its editor as the notes' editor is switched elsewhere", async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'one' });
  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });

  await page.files.remake();

  assert.deepEqual(page.editors().map(({ disposed }) => disposed), [false]);
});

// A file of prose — markdown in the notes' editor — has no code's tools over it: no finding and replacing, no
// definitions or uses to look for; its Save, ↶ and ↷ stay, and the notes' editor's switch is there — not over code
test('fileEditor_Should_LeaveCodesToolsOut_ForProse_AndOfferNotesEditorsSwitch', async () => {
  const code = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n' });
  await code.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  const prose = editing({ 'D:/dev/shop/plan.md': '- one\n' }, { tools: 'prose' });
  await prose.files.open({ path: 'D:/dev/shop/plan.md', line: undefined, endLine: undefined });
  /** @param {ReturnType<typeof editing>} page */
  const tools = (page) => [...page.files.element.querySelectorAll('.code-edit-bar button')].flatMap((one) => (one instanceof window.HTMLButtonElement && !one.hidden ? [one.title] : []));

  assert.deepEqual(
    { code: tools(code), prose: tools(prose) },
    { code: ['Save (Ctrl+S)', 'Undo', 'Redo', 'Find and replace (Ctrl+F)', 'Go to definition (F12)', 'Go to implementations (Ctrl+F12)', 'Find uses (Shift+F12)'], prose: ['Save (Ctrl+S)', 'Undo', 'Redo', 'Edit notes as blocks, as Notion does (Milkdown)'] },
  );
});

// A file written meanwhile is not saved over: the panel says so, and taking the file's text puts it in the editor —
// nothing left unsaved — or keeping one's own saves it over the file with the next save
test('fileEditor_Should_OfferFilesTextOrOwn_When_FileChangedSinceRead', async () => {
  /** @param {'Take the file’s' | 'Keep mine'} choice */
  const choose = async (choice) => {
    const page = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n' });
    await page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
    page.disk.set('D:/dev/shop/limits.ts', { text: 'export const perSecond = 15;\n', version: 2 });
    page.editor()?.typed('export const perSecond = 20;\n');
    page.press('Save');
    await page.settle();
    const said = page.files.element.querySelector('.code-edit-note span')?.textContent;
    page.press(choice);
    page.press('Save');
    await page.settle();
    return { said, editor: page.editor()?.text, disk: page.disk.get('D:/dev/shop/limits.ts')?.text, saves: page.saves.length };
  };

  assert.deepEqual(
    { taken: await choose('Take the file’s'), kept: await choose('Keep mine') },
    {
      taken: { said: 'The file changed since it was opened.', editor: 'export const perSecond = 15;\n', disk: 'export const perSecond = 15;\n', saves: 1 },
      kept: { said: 'The file changed since it was opened.', editor: 'export const perSecond = 20;\n', disk: 'export const perSecond = 20;\n', saves: 2 },
    },
  );
});

// Changes left unsaved — another file opened, the panel closed — are not lost: the file edited again shows them,
// unsaved, over the version they were made on
test('fileEditor_Should_KeepUnsavedChanges_When_LeftForAnotherFile', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n', 'D:/dev/shop/README.md': '# Shop\n' });
  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  page.editor()?.typed('export const perSecond = 20;\n');
  await page.files.open({ path: 'D:/dev/shop/README.md', line: undefined, endLine: undefined });
  page.files.leave();

  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  const shown = { text: page.editor()?.text, status: page.status() };
  page.press('Save');
  await page.settle();

  assert.deepEqual(
    { shown, saved: page.disk.get('D:/dev/shop/limits.ts') },
    { shown: { text: 'export const perSecond = 20;\n', status: 'Unsaved changes' }, saved: { text: 'export const perSecond = 20;\n', version: 2 } },
  );
});

test('Words left unsaved in a file that is gone since are in the editor all the same, which says that it is gone', async () => {
  const target = { path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined };
  const page = editing({ [target.path]: 'one' });
  await page.files.open(target);
  page.editor()?.typed('one, two');
  page.files.leave();
  page.disk.delete(target.path);

  await page.files.open(target);

  const said = page.files.element.querySelector('.code-edit-note')?.textContent;
  assert.deepEqual([page.files.text(), page.status(), said], ['one, two', 'Unsaved changes', 'File not found: it was deleted, renamed, or the path is not exact.']);
});

// An editor takes a while to load, and a file may be opened again meanwhile: at another line of it, say
test('A file opened twice over has the words left unsaved in it, and those written since, whichever opening is done last', async () => {
  const target = { path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined };
  const page = editing({ [target.path]: 'as it is on the disk' }, { isSlow: true });
  const open = async () => {
    void page.files.open(target);
    await page.settle();
  };
  await open();
  await page.letIn(0);
  page.editor()?.typed('mine');
  page.files.leave();

  await open();
  await open();
  await page.letIn(2);
  const opened = [page.editor()?.text, page.status()];
  page.editor()?.typed('mine, and more');
  page.files.leave();
  await page.letIn(1);
  await open();
  await page.letIn(3);

  assert.deepEqual([opened, page.editor()?.text], [['mine', 'Unsaved changes'], 'mine, and more']);
  assert.equal(page.editors().filter((one) => !one.disposed).length, 1);
});

// A name in the file — the word at the cursor — is looked up in the project, by a button or by the editor's own key, as it
// stands in the text typed so far; with no name at the cursor the editor says where to put it
test('fileEditor_Should_LookForNameAtCursor_InProject', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n' });
  const files = page.files;
  await files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  const text = '// Limits\nexport const perSecond = limits.read();\n';
  page.editor()?.typed(text);

  page.cursorOn('perSecond');
  page.press('Go to definition (F12)');
  page.press('Find uses (Shift+F12)');
  page.cursorOn('read');
  page.editor()?.look('implementations');
  page.cursorOn(undefined);
  page.press('Find uses (Shift+F12)');

  assert.deepEqual(
    { asked: page.named, said: files.element.querySelector('.code-edit-note span')?.textContent },
    {
      asked: [
        ['definition', { name: 'perSecond', path: 'D:/dev/shop/limits.ts', line: 2, column: 14, owner: 'own', role: 'any', text }],
        ['uses', { name: 'perSecond', path: 'D:/dev/shop/limits.ts', line: 2, column: 14, owner: 'own', role: 'any', text }],
        ['implementations', { name: 'read', path: 'D:/dev/shop/limits.ts', line: 2, column: 33, owner: 'other', role: 'any', text }],
      ],
      said: 'Put the cursor on a name first.',
    },
  );
});

// A file opened while another is still being opened takes its place: the first, read meanwhile, is not left editing
// under it
test('fileEditor_Should_EditOnlyTheFileOpenedLast_When_OpenedWhileAnotherOpens', async () => {
  const page = editing({ 'D:/dev/shop/a.ts': 'first', 'D:/dev/shop/b.ts': 'second' });

  await Promise.all([page.files.open({ path: 'D:/dev/shop/a.ts', line: undefined, endLine: undefined }), page.files.open({ path: 'D:/dev/shop/b.ts', line: undefined, endLine: undefined })]);
  await page.settle();

  assert.deepEqual(page.editors().filter((one) => !one.disposed).map((one) => one.text), ['second']);
});

// The text being edited — what is typed, saved or not — for the panel to copy; none once the file is left
test('fileEditor_Should_TellTextBeingEdited_NoneOnceLeft', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n' });
  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  page.editor()?.typed('export const perSecond = 20;\n');

  const typed = page.files.text();
  page.files.leave();

  assert.deepEqual([typed, page.files.text()], ['export const perSecond = 20;\n', undefined]);
});

test('A text the viewer fails to write is said to be that', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n' });
  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: 1, endLine: undefined });
  page.editor()?.typed('export const perSecond = 20;\n');
  globalThis.fetch = async () => new Response(null, { status: 500, headers: { 'X-Viewer-Build': '1a2b' } });

  page.press('Save');
  await page.settle();

  assert.equal(page.files.element.querySelector('.code-edit-note')?.textContent, 'Not saved: the viewer could not write it, its log says why.');
});

// A login in front of the viewer has run out: its page comes in place of the viewer's answers
test('A text that was not saved, and a file that did not open, say so when something else answers for the viewer', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n' });
  const said = () => page.files.element.querySelector('.code-edit-note')?.textContent;
  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: 1, endLine: undefined });
  page.editor()?.typed('export const perSecond = 20;\n');
  globalThis.fetch = async () => new Response('<!doctype html><title>Log in</title>');

  page.press('Save');
  await page.settle();
  const saving = [page.status(), said()];
  await page.files.open({ path: 'D:/dev/shop/clock.ts', line: 1, endLine: undefined });

  assert.deepEqual(saving, ['Unsaved changes', 'Not saved: the viewer did not answer.']);
  assert.deepEqual([page.status(), said()], ['', 'Could not get the file from the viewer.']);
});

test('Why a file did not open is not said over the next one', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'one' });
  await page.files.open({ path: 'D:/dev/shop/gone.ts', line: undefined, endLine: undefined });

  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });

  assert.equal(page.files.element.querySelector('.code-edit-note')?.textContent, '');
});

test('A file that does not open for editing says why, and so does a text the viewer does not save', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n' });
  const said = () => page.files.element.querySelector('.code-edit-note')?.textContent;
  await page.files.open({ path: 'D:/dev/shop/gone.ts', line: undefined, endLine: undefined });
  const notOpened = said();
  await page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  page.editor()?.typed('export const perSecond = 20;\n');
  globalThis.fetch = async () => Response.json({ ok: false, error: 'read-only' }, { status: 403 });

  page.press('Save');
  await page.settle();

  assert.deepEqual([notOpened, said()], ['File not found: it was deleted, renamed, or the path is not exact.', 'Not saved: the viewer may not write this file.']);
});
