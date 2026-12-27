import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement });
const { createFileEditor } = await import('../public/view/file-editor.js');
const { nameAt } = await import('../public/model/code-name.js');

/**
 * @typedef {{ text: string, line: number | undefined, typed: (text: string) => void, look: (intent: import('../public/model/name-lookup.js').NameIntent) => void }} FakeEditor
 *   — typed: as the user types the whole text over; look: as the editor's own key does
 */

/** What the notes' switch says it does, as the page names it, by the editor chosen now. */
const switchTitles = { live: 'Edit notes as blocks, as Notion does (Milkdown)', blocks: 'Edit notes with a live preview, as Obsidian does (CodeMirror)' };

/**
 * A viewer serving files from a map of path → text, each with its version — the text's count of writes — and the
 * panel's editor over it, an editor that keeps its text as typed — written its own way as it takes the file, by the
 * notes' editor chosen, unless told not to — with a code's tools, unless told it edits prose. The notes' editor is the
 * live preview until switched, as the page switches it: the choice changed, the file being edited made anew.
 * @param {Record<string, string>} files
 * @param {{ writes: (text: string, notes: 'live' | 'blocks') => string, tools: 'code' | 'prose' }} [kind]
 */
function editing(files, { writes, tools } = { writes: (same) => same, tools: 'code' }) {
  /** @type {'live' | 'blocks'} */
  let notes = 'live';
  /** The notes' editor each editor was made in, in turn. @type {('live' | 'blocks')[]} */
  const madeIn = [];
  /** @type {Map<string, { text: string, version: number }>} */
  const disk = new Map(Object.entries(files).map(([path, text]) => [path, { text, version: 1 }]));
  /** @type {unknown[]} */
  const saves = [];
  let doesEditorCome = true;
  /** @type {FakeEditor | undefined} */
  let editor;
  /** Every editor made, and whether it was let go of. @type {{ text: string, disposed: boolean }[]} */
  const madeEditors = [];
  /** The editor's cursor, in its text. */
  let cursor = 0;
  /** The names looked up in the project: what for, and where each stands. @type {unknown[][]} */
  const named = [];
  /** @param {unknown} body @param {number} [status] */
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (url, init) => {
    const address = new URL(String(url), 'http://localhost/');
    if (address.pathname === '/api/file') {
      const file = disk.get(address.searchParams.get('path') ?? '');
      return file === undefined ? reply({ ok: false, error: 'not-found' }, 404) : reply({ ok: true, content: file.text, version: `v${file.version}` });
    }
    const body = JSON.parse(String(init?.body));
    saves.push({ body, headers: init?.headers });
    const file = disk.get(body.path);
    if (file === undefined) return reply({ ok: false, error: 'not-found' }, 404);
    if (body.version !== `v${file.version}`) return reply({ ok: false, error: 'changed', content: file.text, version: `v${file.version}` }, 409);
    disk.set(body.path, { text: body.content, version: file.version + 1 });
    return reply({ ok: true, version: `v${file.version + 1}` });
  };
  const files_ = createFileEditor({
    onName: (intent, place) => named.push([intent, place]),
    notesEngine: {
      title: () => switchTitles[notes],
      switch: () => {
        notes = notes === 'live' ? 'blocks' : 'live';
        void files_.remake();
      },
    },
    makeEditor: async (_host, { text, line, onChange, onLook }) => {
      if (!doesEditorCome) throw new TypeError('Failed to fetch dynamically imported module');
      madeIn.push(notes);
      const made = {
        text: writes(text, notes),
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
  /** Lets the page's promises settle. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** The cursor put into a word, or — with none — at the text's end. @param {string | undefined} word */
  const cursorOn = (word) => {
    const text = editor?.text ?? '';
    cursor = word === undefined ? text.length : text.indexOf(word) + 1;
  };
  const says = () => files_.element.querySelector('.code-edit-note:not([hidden])')?.textContent ?? '';
  /** Whether the module of an editor comes, one asked for from now on. @param {boolean} does */
  const editorComes = (does) => void (doesEditorCome = does);
  return { files: files_, disk, saves, editor: () => editor, editors: () => madeEditors, madeIn, press, status, says, settle, named, cursorOn, editorComes };
}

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

// A markdown file in the notes' editor written its own way — Milkdown's list marks — is the file unchanged as it opens:
// nothing to save, nothing written over it, until it is typed into; then it is saved as the editor writes it
test('fileEditor_Should_TakeFileAsTheEditorWritesIt_ForUnchanged_UntilTypedInto', async () => {
  const page = editing({ 'D:/dev/shop/plan.md': '* one\n' }, { writes: (taken) => taken.replaceAll('* ', '- '), tools: 'prose' });
  await page.files.open({ path: 'D:/dev/shop/plan.md', line: undefined, endLine: undefined });
  const save = [...page.files.element.querySelectorAll('button')].find((one) => one.textContent === 'Save');
  assert.ok(save instanceof window.HTMLButtonElement);

  const opened = { status: page.status(), saving: !save.disabled };
  page.editor()?.typed('- one\n- two\n');
  page.press('Save');
  await page.settle();

  assert.deepEqual(
    { opened, saved: page.saves.map((one) => (one instanceof Object && 'body' in one ? one.body : one)) },
    { opened: { status: '', saving: false }, saved: [{ path: 'D:/dev/shop/plan.md', content: '- one\n- two\n', version: 'v1' }] },
  );
});

// The notes' editor switched over a markdown file being edited — its button over the text — makes the file anew in the
// editor switched to, its text as it was: typed and not saved, it stays to save over the version read; untouched, it is
// the file as the new editor writes it, nothing to save
test('fileEditor_Should_MakeProseAnewInNotesEditorSwitchedTo_KeepingWhatIsTypedAndWhatIsSaved', async () => {
  /** Milkdown writes a list's marks its own way. @param {string} taken @param {'live' | 'blocks'} notes */
  const writes = (taken, notes) => (notes === 'blocks' ? taken.replaceAll('* ', '- ') : taken);
  const typedInto = editing({ 'D:/dev/shop/plan.md': '* one\n' }, { writes, tools: 'prose' });
  await typedInto.files.open({ path: 'D:/dev/shop/plan.md', line: undefined, endLine: undefined });
  typedInto.editor()?.typed('* one\n* two\n');

  typedInto.press(switchTitles.live);
  await typedInto.settle();
  const switched = { madeIn: typedInto.madeIn, firstLetGo: typedInto.editors()[0]?.disposed, text: typedInto.editor()?.text, status: typedInto.status() };
  typedInto.press('Save');
  await typedInto.settle();
  const untouched = editing({ 'D:/dev/shop/plan.md': '* one\n' }, { writes, tools: 'prose' });
  await untouched.files.open({ path: 'D:/dev/shop/plan.md', line: undefined, endLine: undefined });
  untouched.press(switchTitles.live);
  await untouched.settle();
  const save = [...untouched.files.element.querySelectorAll('button')].find((one) => one.textContent === 'Save');

  assert.deepEqual(
    { switched, saved: typedInto.saves.map((one) => (one instanceof Object && 'body' in one ? one.body : one)), untouched: { text: untouched.editor()?.text, status: untouched.status(), saving: save instanceof window.HTMLButtonElement && !save.disabled } },
    {
      switched: { madeIn: ['live', 'blocks'], firstLetGo: true, text: '- one\n- two\n', status: 'Unsaved changes' },
      saved: [{ path: 'D:/dev/shop/plan.md', content: '- one\n- two\n', version: 'v1' }],
      untouched: { text: '- one\n', status: '', saving: false },
    },
  );
});

// A file of prose — markdown in the notes' editor — has no code's tools over it: no finding and replacing, no
// definitions or uses to look for; its Save, ↶ and ↷ stay, and the notes' editor's switch is there — not over code
test('fileEditor_Should_LeaveCodesToolsOut_ForProse_AndOfferNotesEditorsSwitch', async () => {
  const code = editing({ 'D:/dev/shop/limits.ts': 'export const perSecond = 10;\n' });
  await code.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  const prose = editing({ 'D:/dev/shop/plan.md': '- one\n' }, { writes: (same) => same, tools: 'prose' });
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

// A page open since before an update of the viewer is refused what it has not loaded yet
const missing = 'The editor could not load: the viewer is out of reach, or was updated since this page was opened.';

test('An editor that does not come says why, and a text left unsaved before is there once it does', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'one\n', 'D:/dev/shop/other.ts': 'other\n' });
  const open = (/** @type {string} */ path) => page.files.open({ path, line: undefined, endLine: undefined });
  await open('D:/dev/shop/limits.ts');
  page.editor()?.typed('one, two\n');
  page.editorComes(false);
  await open('D:/dev/shop/limits.ts');
  const refused = [page.status(), page.says()];
  page.editorComes(true);

  await open('D:/dev/shop/other.ts');
  await open('D:/dev/shop/limits.ts');

  assert.deepEqual([refused, page.editor()?.text, page.says()], [['', missing], 'one, two\n', '']);
});

test('A markdown file goes on in the editor it is in, with all that is typed, when the one switched to does not come', async () => {
  const page = editing({ 'D:/dev/shop/plan.md': '- one\n' }, { writes: (same) => same, tools: 'prose' });
  await page.files.open({ path: 'D:/dev/shop/plan.md', line: undefined, endLine: undefined });
  page.editor()?.typed('- one\n- two\n');
  page.editorComes(false);

  page.press(switchTitles.live);
  await page.settle();
  const said = page.says();
  page.press('Save');
  await page.settle();

  assert.deepEqual([said, page.editors()[0]?.disposed, page.files.text(), page.disk.get('D:/dev/shop/plan.md')?.text], [missing, false, '- one\n- two\n', '- one\n- two\n']);
});

test('What is typed while the editor switched to is on its way is in it once it has come', async () => {
  const page = editing({ 'D:/dev/shop/plan.md': '- one\n' }, { writes: (same) => same, tools: 'prose' });
  await page.files.open({ path: 'D:/dev/shop/plan.md', line: undefined, endLine: undefined });
  const first = page.editor();

  page.press(switchTitles.live);
  first?.typed('- one\n- two\n');
  await page.settle();

  assert.deepEqual([page.madeIn, page.editor()?.text, page.status()], [['live', 'blocks'], '- one\n- two\n', 'Unsaved changes']);
});

test('A text left unsaved, come back to and saved, is not put over the file again', async () => {
  const page = editing({ 'D:/dev/shop/limits.ts': 'one\n' });
  const open = () => page.files.open({ path: 'D:/dev/shop/limits.ts', line: undefined, endLine: undefined });
  await open();
  page.editor()?.typed('two\n');
  await open();
  page.press('Save');
  await page.settle();
  page.disk.set('D:/dev/shop/limits.ts', { text: 'three\n', version: 5 });

  await open();

  assert.equal(page.editor()?.text, 'three\n');
});
