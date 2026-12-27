import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// DOMPurify and the icons look for the DOM as their modules load: it is set up first
Object.assign(globalThis, { window, document: window.document, NodeFilter: window.NodeFilter, Text: window.Text });
const { createNotePanel } = await import('../public/view/note-panel.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);
const { icon } = await import('../public/view/icons.js');

/** @typedef {import('../public/model/notes.js').Note} Note */
/** @typedef {import('../public/model/notes.js').FileCreated} FileCreated */
/** @typedef {import('../public/view/note-editor.js').NoteShownAs} NoteShownAs */

/** @type {Note} */
const plan = { id: 'n3', text: '# Plan\n- **check** the build', at: '2026-10-27T09:05:00.000Z', shown: 'panel' };

/**
 * A note open in the side panel over an editor standing in for CodeMirror; its changes recorded, the note as the page has
 * it now changeable.
 */
function noteOpen() {
  /** @type {string[][]} */
  const asked = [];
  /** @type {{ now: Note | undefined }} */
  const kept = { now: plan };
  /** @type {NoteShownAs} */
  let shownAs = 'preview';
  const editor = {
    element: Object.assign(window.document.createElement('div'), { className: 'note-editor' }),
    // its ↶ and ↷
    buttons: { undo: Object.assign(window.document.createElement('button'), { className: 'note-undo' }), redo: Object.assign(window.document.createElement('button'), { className: 'note-redo' }) },
    /** @type {string[]} */
    shownTexts: [],
    /** What is typed in it, as it tells it. @type {(text: string) => void} */
    type: () => undefined,
    focused: false,
    disposed: false,
    // the note's text as typed now
    text: () => '# Plan\n- **check** the build\n- ship it',
    /** @param {string} text */
    show: (text) => void editor.shownTexts.push(text),
    save: () => undefined,
    focus: () => void (editor.focused = true),
    remake: () => undefined,
    shown: () => shownAs,
    /** @param {NoteShownAs} next */
    setShown: (next) => void (shownAs = next),
    dispose: () => void (editor.disposed = true),
  };
  /** The notes' editor, as the viewer's setting has it. */
  const engine = { now: 'live' };
  /** How the viewer answers the note saved to a file, each time in turn. @type {(FileCreated | Promise<FileCreated>)[]} */
  const fileReplies = [];
  /** The desks around but the session's, and whether the viewer moves the note to the one picked. */
  const desks = {
    /** @type {import('../public/model/desks.js').DeskRef[]} */
    others: [
      { path: 'D:\\dev\\shop\\.desks\\Next task.json', name: 'Next task', folder: 'D:\\dev\\shop' },
      { path: 'D:\\dev\\shop\\release\\.desks\\release.json', name: 'release', folder: 'D:\\dev\\shop\\release' },
    ],
    moves: true,
  };
  const panel = createNotePanel({
    toFile: {
      path: () => 'D:\\dev\\shop\\Plan.md',
      create: async (path, content, replace) => {
        asked.push(['create', path, content, String(replace)]);
        return fileReplies.shift() ?? { ok: false, error: 'failed' };
      },
    },
    engine: {
      title: () => (engine.now === 'live' ? 'Edit notes as blocks' : 'Edit notes with a live preview'),
      switch: () => {
        asked.push(['engine']);
        engine.now = engine.now === 'live' ? 'blocks' : 'live';
      },
    },
    note: () => kept.now,
    edit: (id, { text, over }) => void asked.push(['edit', id, text, over]),
    rename: (id, name) => void asked.push(['rename', id, name]),
    remove: (id) => void asked.push(['remove', id]),
    leave: () => void asked.push(['leave']),
    // the desks around but the session's: the next task's, and the release's
    toDesk: {
      others: () => desks.others,
      move: async (path) => {
        asked.push(['to desk', path]);
        return desks.moves ? 'moved' : 'refused';
      },
    },
    editorOf: ({ text, save }) => {
      editor.element.textContent = text;
      editor.type = (typed) => save({ text: typed, over: text });
      return editor;
    },
  }, page.overlays);
  // its buttons in the side panel's head, above it
  window.document.body.replaceChildren(panel.actions, panel.element);
  /** @param {string} selector */
  const element = (selector) => {
    const found = window.document.body.querySelector(selector);
    assert.ok(found instanceof window.HTMLElement, `no ${selector}`);
    return found;
  };
  const field = () => {
    const found = element('input.note-panel-name');
    assert.ok(found instanceof window.HTMLInputElement);
    return found;
  };
  return { panel, asked, kept, editor, element, field, fileReplies, desks };
}

// The note opened shows in its editor, always there to be typed in — what is typed saved as its text — titled by its
// name, its first line while it has none
test('notePanel_Should_ShowNoteInItsEditor_SavingWhatIsTyped', () => {
  const { panel, asked, editor } = noteOpen();

  editor.type('# Plan\n- check the build and the deploy');

  assert.deepEqual({ title: panel.name(), shown: editor.element.textContent, asked }, { title: 'Plan', shown: plan.text, asked: [['edit', 'n3', '# Plan\n- check the build and the deploy', plan.text]] });
});

// The note is named in a field above it: its first line there, while it has no name; the name is saved a second after
// the typing stops — at once on Enter, which goes on to the note, or when the field is left
test('notePanel_Should_NameNoteInFieldAboveIt_SavedAsItIsTyped', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { asked, editor, field } = noteOpen();
  const offered = [field().value, field().placeholder];

  field().value = 'Week';
  field().dispatchEvent(new window.Event('input', { bubbles: true }));
  t.mock.timers.tick(900);
  const typing = [...asked];
  t.mock.timers.tick(100);
  field().value = 'Week plan';
  field().dispatchEvent(new window.Event('input', { bubbles: true }));
  field().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  field().value = 'Week plan, v2';
  field().dispatchEvent(new window.Event('input', { bubbles: true }));
  field().dispatchEvent(new window.FocusEvent('blur'));

  assert.deepEqual(
    { offered, typing, asked, onToNote: editor.focused },
    { offered: ['Plan', ''], typing: [], asked: [['rename', 'n3', 'Week'], ['rename', 'n3', 'Week plan'], ['rename', 'n3', 'Week plan, v2']], onToNote: true },
  );
});

test('The page closed less than a second after the last key of a name, its user is asked, and the name is saved meanwhile', () => {
  const { asked, field } = noteOpen();
  const isAsked = () => !window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }));

  field().value = 'Week plan';
  field().dispatchEvent(new window.Event('input', { bubbles: true }));

  assert.deepEqual([isAsked(), asked, isAsked()], [true, [['rename', 'n3', 'Week plan']], false]);
});

// While the note has no name, the field holds its first line — its first heading, as a note mostly starts — as the name,
// following it as the note is typed or comes again, and the first line left as it stands saves no name; a name typed over
// it is the note's own, the first line changing under it; the field emptied gives the note no name, its first line back
test('notePanel_Should_FillNameWithFirstLine_FollowingItUntilNamedByHand', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { panel, asked, editor, field, kept } = noteOpen();
  /** @param {string} value */
  const type = (value) => {
    field().value = value;
    field().dispatchEvent(new window.Event('input', { bubbles: true }));
    field().dispatchEvent(new window.FocusEvent('blur'));
    return field().value;
  };

  editor.type('# Release plan\n- check the build');
  const typedInNote = field().value;
  kept.now = { ...plan, text: '## Release on **Friday**' };
  await panel.reload();
  const cameAgain = field().value;
  const leftAsItStands = type('Release on Friday');
  const named = type('Friday');
  editor.type('# Release moved to Monday');
  const namedThen = field().value;
  const emptied = type('');

  assert.deepEqual(
    { typedInNote, cameAgain, leftAsItStands, named, namedThen, emptied, renamed: asked.filter(([what]) => what === 'rename') },
    {
      typedInNote: 'Release plan',
      cameAgain: 'Release on Friday',
      leftAsItStands: 'Release on Friday',
      named: 'Friday',
      namedThen: 'Friday',
      emptied: 'Release moved to Monday',
      renamed: [
        ['rename', 'n3', 'Friday'],
        ['rename', 'n3', ''],
      ],
    },
  );
});

// The note coming again — changed on another device — is shown to its editor, its name in the field; a note removed —
// here or elsewhere — is left at once, once, its buttons gone
test('notePanel_Should_ShowNoteAsItCameAgain_AndLeaveItOnceItIsGone', async () => {
  const { panel, kept, editor, field, asked } = noteOpen();
  kept.now = { ...plan, text: '# Plan from the phone', name: 'Phone plan' };
  await panel.reload();
  const named = field().value;
  kept.now = undefined;
  await panel.reload();
  await panel.reload();

  assert.deepEqual(
    { shown: editor.shownTexts, named, title: panel.name(), left: asked.filter(([what]) => what === 'leave').length, buttons: panel.actions.children.length },
    { shown: ['# Plan from the phone'], named: 'Phone plan', title: 'Note', left: 1, buttons: 0 },
  );
});

test('A note let go of right after its name was typed has that name, and its editor goes with it', () => {
  const { panel, editor, field, asked } = noteOpen();
  field().value = 'Week plan';
  field().dispatchEvent(new window.Event('input', { bubbles: true }));

  panel.dispose();

  assert.deepEqual([asked, editor.disposed], [[['rename', 'n3', 'Week plan']], true]);
});

test('A name being typed stays as the note comes again under another, and is saved', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { panel, kept, asked, field } = noteOpen();
  field().focus();
  // the space before its next word too
  field().value = 'Week ';
  field().dispatchEvent(new window.Event('input', { bubbles: true }));

  kept.now = { ...plan, name: 'Phone plan' };
  await panel.reload();
  t.mock.timers.tick(1000);

  assert.deepEqual([field().value, asked], ['Week ', [['rename', 'n3', 'Week']]]);
});

// The note's buttons are its own, for the side panel's head beside ↻ and ×: its editor's ↶ and ↷, the notes' editor
// switched, its source — the fallback — pressed while it shows, to a file, to another desk, and the bin; the body is its
// name and the note alone
test('notePanel_Should_GiveItsButtonsForPanelHead_UndoRedoEditorSourceAndBin', () => {
  const { panel, editor, element } = noteOpen();
  const buttons = () => [...panel.actions.querySelectorAll('button')].map((one) => [...one.classList].find((name) => name.startsWith('note-')));

  const shown = buttons();
  element('.note-source').click();
  const asSource = [editor.shown(), element('.note-source').getAttribute('aria-pressed')];

  assert.deepEqual(
    { shown, asSource, code: element('.note-source').innerHTML === icon('code').outerHTML, inBody: panel.element.querySelectorAll('button').length },
    { shown: ['note-undo', 'note-redo', 'note-engine', 'note-source', 'note-to-file', 'note-to-desk', 'note-panel-remove'], asSource: ['source', 'true'], code: true, inBody: 0 },
  );
});

// The notes' editor — a live preview, as Obsidian has it, or blocks, as Notion has them — is switched where a note is
// edited: its button says what a press does, and says it anew once pressed
test('notePanel_Should_SwitchNotesEditor_FromItsButton', () => {
  const { asked, element } = noteOpen();

  const before = element('.note-engine').title;
  element('.note-engine').click();

  assert.deepEqual({ before, after: element('.note-engine').title, asked }, { before: 'Edit notes as blocks', after: 'Edit notes with a live preview', asked: [['engine']] });
});

// A note is saved to a file: its button offers the file in the session's folder, under the note's name; Save writes the
// note as it is typed now; a file there already is not written over until "Replace it" says so; the panel says where
// the note went
test('notePanel_Should_SaveNoteToFile_ReplacingOneThereOnlyWhenTold', async () => {
  const { asked, element, fileReplies } = noteOpen();
  fileReplies.push({ ok: false, error: 'exists' }, { ok: true, path: 'D:\\dev\\shop\\Plan.md' });
  const settled = () => new Promise((done) => setTimeout(done, 0));
  const path = () => {
    const found = element('input.note-file-path');
    assert.ok(found instanceof window.HTMLInputElement);
    return found.value;
  };

  element('.note-to-file').click();
  const offered = path();
  element('.note-file-save').click();
  await settled();
  const there = element('.note-file-there').textContent;
  element('.note-file-replace').click();
  const replacing = element('.note-file-told').textContent;
  await settled();

  assert.deepEqual(
    { offered, there, replacing, saved: element('.note-file-told').textContent, asked: asked.filter(([what]) => what === 'create') },
    {
      offered: 'D:\\dev\\shop\\Plan.md',
      there: 'A file is there already.',
      replacing: '',
      saved: 'Saved to D:\\dev\\shop\\Plan.md',
      asked: [
        ['create', 'D:\\dev\\shop\\Plan.md', '# Plan\n- **check** the build\n- ship it', 'false'],
        ['create', 'D:\\dev\\shop\\Plan.md', '# Plan\n- **check** the build\n- ship it', 'true'],
      ],
    },
  );
});

/** Lets the answers of the viewer come. */
const answered = () => new Promise((done) => setTimeout(done, 0));

/** A note about to be saved to a file: what is said of it, and what the viewer was asked to write. */
function noteToFile() {
  const { asked, element, fileReplies } = noteOpen();
  element('.note-to-file').click();
  const path = element('input.note-file-path');
  assert.ok(path instanceof window.HTMLInputElement);
  return {
    fileReplies,
    save: () => element('.note-file-save').click(),
    enter: () => path.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    /** @param {string} next */
    typePath(next) {
      path.value = next;
      path.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    says: () => element('.note-file-told').textContent,
    written: () => asked.filter(([what]) => what === 'create').map(([, to, , replace]) => `${to}${replace === 'true' ? ', in place of the one there' : ''}`),
  };
}
const askedWhether = 'A file is there already.Replace it';

test('Its path changed before the viewer says that a file is there, a note is not offered to replace the other one', async () => {
  const { fileReplies, save, typePath, says, written } = noteToFile();
  /** The answers to come, each given by its call. @type {(() => void)[]} */
  const answers = [];
  for (let nth = 0; nth < 2; nth += 1) fileReplies.push(new Promise((resolve) => void answers.push(() => resolve({ ok: false, error: 'exists' }))));
  save();

  typePath('D:\\dev\\shop\\Release.md');
  save();
  answers[0]?.();
  await answered();
  const late = says();
  // the other one is on its way still
  save();
  answers[1]?.();
  await answered();

  assert.deepEqual([late, says(), written()], ['', askedWhether, ['D:\\dev\\shop\\Plan.md', 'D:\\dev\\shop\\Release.md']]);
});

test('Its path changed before the viewer says that it is saved, a note says all the same where it is', async () => {
  const { fileReplies, save, typePath, says } = noteToFile();
  fileReplies.push({ ok: true, path: 'D:\\dev\\shop\\Plan.md' });
  save();

  typePath('D:\\dev\\shop\\Release.md');
  await answered();

  assert.equal(says(), 'Saved to D:\\dev\\shop\\Plan.md');
});

test('Its path changed once it is asked whether to replace the file there, the question goes with the path', async () => {
  const { fileReplies, save, typePath, says } = noteToFile();
  fileReplies.push({ ok: false, error: 'exists' });
  save();
  await answered();
  const asked = says();

  typePath('D:\\dev\\shop\\Release.md');

  assert.deepEqual([asked, says()], [askedWhether, '']);
});

test('Enter pressed twice saves a note to its file once, and does not ask whether to replace that one', async () => {
  const { fileReplies, enter, says, written } = noteToFile();
  fileReplies.push({ ok: true, path: 'D:\\dev\\shop\\Plan.md' }, { ok: false, error: 'exists' });

  enter();
  enter();
  await answered();

  assert.deepEqual([says(), written()], ['Saved to D:\\dev\\shop\\Plan.md', ['D:\\dev\\shop\\Plan.md']]);
});

test('The path to save the note to is put away by its cross, or by its button again', () => {
  const { asked, element } = noteOpen();
  const button = element('.note-to-file');
  const now = () => ({ open: element('.note-file').closest('[hidden]') === null, told: button.getAttribute('aria-expanded') });

  page.press(button);
  const opened = now();
  page.press(element('.note-file-cancel'));
  const crossed = now();
  page.press(button);
  page.press(button);

  const away = { open: false, told: 'false' };
  assert.deepEqual({ opened, crossed, pressedAgain: now(), asked }, { opened: { open: true, told: 'true' }, crossed: away, pressedAgain: away, asked: [] });
});

// The bin — not the panel's × — asks first: ✕ keeps the note, ✓ removes it, and either way there is nothing more to ask
test('notePanel_Should_RemoveNoteOnceConfirmed', () => {
  const { asked, element } = noteOpen();
  const bin = element('.note-panel-remove').innerHTML === icon('trash').outerHTML;

  element('.note-panel-remove').click();
  element('.note-keep').click();
  element('.note-panel-remove').click();
  element('.note-confirm-remove').click();

  assert.deepEqual({ bin, asked, asks: window.document.querySelector('.note-confirm-remove') }, { bin: true, asked: [['remove', 'n3']], asks: null });
});

// A note goes to another desk from its buttons: the desks around but the session's listed under its name, the one
// picked taking it — gone from this desk, the panel leaves it then; a move refused is told, and with no other desk around
// the list says how to make one
test('notePanel_Should_MoveNoteToAnotherDesk_PickedAmongThoseAround', async () => {
  const { asked, element, desks } = noteOpen();
  const settled = () => new Promise((done) => setTimeout(done, 0));
  const rows = () => [...window.document.querySelectorAll('.note-desk-row')].map((row) => row.querySelector('.note-desk-name')?.textContent);

  element('.note-to-desk').click();
  const listed = rows();
  desks.moves = false;
  [...window.document.querySelectorAll('.note-desk-row')][1]?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await settled();
  const refused = element('.note-desk-told').textContent;
  desks.others = [];
  element('.note-to-desk').click();
  element('.note-to-desk').click();
  const none = { rows: rows(), told: element('.note-desk-told').textContent };

  assert.deepEqual(
    { listed, asked: asked.filter(([what]) => what === 'to desk'), refused, none },
    {
      listed: ['Next task', 'release'],
      asked: [['to desk', 'D:\\dev\\shop\\release\\.desks\\release.json']],
      refused: 'The note was not moved: that desk may be gone.',
      none: { rows: [], told: 'No other desk around: make one over the notes first.' },
    },
  );
});

// What a button of the note opens — the file to save it to, the desks to move it to, the question whether to remove it —
// Escape closes alone, wherever the focus is: the note stays open in the panel, which the page would put away. A press
// elsewhere, in the note's text, leaves the file and the desks, and keeps a note asked about
for (const [what, button, inIt, { told, stays }] of /** @type {const} */ ([
  ['the file to save the note to', '.note-to-file', '.note-file-path', { told: 'true', stays: true }],
  ['the desks to move the note to', '.note-to-desk', '.note-desk-row', { told: 'true', stays: true }],
  // the question takes the place of its button
  ['the question whether to remove the note', '.note-panel-remove', '.note-confirm-remove', { told: undefined, stays: false }],
])) {
  test(`Escape closes ${what} and leaves the note open`, () => {
    const { asked, element, editor } = noteOpen();
    const before = page.agentStopped();
    const isOpen = () => {
      const found = window.document.querySelector(inIt);
      return found !== null && found.closest('[hidden]') === null;
    };

    page.press(element(button));
    const expanded = window.document.querySelector(button)?.getAttribute('aria-expanded');
    page.press(editor.element);
    const pressedElsewhere = isOpen();
    if (!pressedElsewhere) page.press(element(button));
    page.escape(window.document.body);
    const onPage = isOpen();
    page.press(element(button));
    element(inIt).focus();
    page.escape();

    assert.deepEqual(
      { expanded, pressedElsewhere, onPage, inIt: isOpen(), focus: window.document.activeElement === element(button), leftToPage: page.agentStopped() - before, asked },
      { expanded: told, pressedElsewhere: stays, onPage: false, inIt: false, focus: true, leftToPage: 0, asked: [] },
    );
  });
}
