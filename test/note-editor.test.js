import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// DOMPurify and the icons look for the DOM as their modules load: it is set up first
Object.assign(globalThis, { window, document: window.document, NodeFilter: window.NodeFilter, Text: window.Text });
const { createNoteEditor } = await import('../public/view/note-editor.js');

/** @typedef {import('../public/view/note-editor.js').MountOptions} MountOptions */

/**
 * A note's editor over a box to type in, in place of CodeMirror: what is saved, what it was mounted as, recorded. What is
 * typed is undone and done again as an editor does it, back to the text it was made with, or last given. Beside the box
 * stands a field of its own, as the cell of a table and the code of a block have, gone as the cursor leaves it. Let go of,
 * the editor has no text any more, and the cursor is said to have left it.
 * @param {string} text
 * @param {{ isSlow: boolean }} [line] - isSlow: an editor is loaded only once the test lets it, by letIn
 */
function editorOver(text, { isSlow } = { isSlow: false }) {
  /** @type {string[]} */
  const saved = [];
  /** What each was written over. @type {string[]} */
  const writtenOver = [];
  /** @type {string[]} */
  const mounted = [];
  /** The editors being loaded on a slow line, each let in, or lost, by its call. @type {{ letIn: () => void, lose: () => void }[]} */
  const loading = [];
  /** @type {HTMLTextAreaElement | undefined} */
  let box;
  /** @type {HTMLInputElement | undefined} */
  let cell;
  /** @type {MountOptions | undefined} */
  let options;
  /** The box's text before each typing, the latest last; and before each undoing. */
  /** @type {string[]} */
  const done = [];
  /** @type {string[]} */
  const undone = [];
  /** @param {string[]} from @param {string[]} to */
  const step = (from, to) => {
    const back = from.pop();
    if (box === undefined || back === undefined) return;
    to.push(box.value);
    box.value = back;
    options?.onChange();
  };
  const editor = createNoteEditor({
    text,
    shown: 'preview',
    placeholder: 'Write here',
    save: ({ text, over }) => {
      saved.push(text);
      writtenOver.push(over);
    },
    onOpen: () => undefined,
    mount: async (host, given) => {
      options = given;
      mounted.push(`${given.shown}: ${given.text}`);
      const area = window.document.createElement('textarea');
      area.value = given.text;
      const field = window.document.createElement('input');
      field.addEventListener('blur', () => field.remove());
      host.replaceChildren(area, field);
      if (isSlow) await new Promise((come, fail) => void loading.push({ letIn: () => come(undefined), lose: () => fail(new TypeError('Failed to fetch dynamically imported module')) }));
      box = area;
      cell = field;
      done.length = 0;
      undone.length = 0;
      return {
        text: () => area.value,
        replace: (next) => {
          area.value = next;
          done.length = 0;
          undone.length = 0;
        },
        focus: () => area.focus(),
        undo: () => step(done, undone),
        redo: () => step(undone, done),
        canUndo: () => done.length > 0,
        canRedo: () => undone.length > 0,
        dispose() {
          area.value = '';
          area.dispatchEvent(new window.FocusEvent('blur'));
          area.remove();
        },
      };
    },
  });
  window.document.body.replaceChildren(editor.element);
  /** @param {string} next */
  const type = (next) => {
    if (box === undefined || options === undefined) throw new Error('not mounted yet');
    box.focus();
    done.push(box.value);
    undone.length = 0;
    box.value = next;
    options.onChange();
  };
  /** The editor asked for as the first, second… comes at last. @param {number} nth */
  const letIn = async (nth) => {
    loading[nth]?.letIn();
    await mounting();
  };
  /** …or does not come after all. @param {number} nth */
  const lose = async (nth) => {
    loading[nth]?.lose();
    await mounting();
  };
  const leave = () => box?.blur();
  /** The cursor put into the field beside the box, and out of it. */
  const goIntoCell = () => cell?.focus();
  const leaveCell = () => cell?.blur();
  const shown = () => box?.value;
  const hasCursor = () => box !== undefined && window.document.activeElement === box;
  return { editor, saved, writtenOver, mounted, letIn, lose, type, leave, goIntoCell, leaveCell, shown, hasCursor };
}

/** The editor made: its making's promises settled — setImmediate, not the timers a test may have taken over. */
const mounting = () => new Promise((done) => setImmediate(done));

// What is typed is saved a second after the typing stops — not on each key — and at once when the note is left;
// nothing is saved when nothing changed
test('noteEditor_Should_SaveSecondAfterTypingStops_AndAtOnceWhenLeft', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { saved, type, leave } = editorOver('# Plan');
  await mounting();

  type('# Plan\n- o');
  t.mock.timers.tick(600);
  type('# Plan\n- one');
  t.mock.timers.tick(900);
  const typing = [...saved];
  t.mock.timers.tick(100);
  const paused = [...saved];
  type('# Plan\n- one\n- two');
  leave();
  leave();

  assert.deepEqual({ typing, paused, saved }, { typing: [], paused: ['# Plan\n- one'], saved: ['# Plan\n- one', '# Plan\n- one\n- two'] });
});

/** Whether the browser asks its user first, the page being closed now. */
const isAskedBeforeClosing = () => !window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }));

test('The page closed less than a second after the last key, its user is asked, and what is typed is saved meanwhile', async () => {
  const { saved, type } = editorOver('# Plan');
  await mounting();

  const untouched = isAskedBeforeClosing();
  type('# Plan\n- one');
  const typed = isAskedBeforeClosing();
  type('# Plan\n- one\n- two');
  type('# Plan\n- one');
  const typedBack = isAskedBeforeClosing();

  assert.deepEqual([untouched, typed, typedBack, saved], [false, true, false, ['# Plan\n- one']]);
});

// A phone's browser ends a page put away without a word to it
test('The page put out of sight, what is typed is saved at once', async () => {
  const { saved, type } = editorOver('# Plan');
  await mounting();

  type('# Plan\n- one');
  window.document.dispatchEvent(new window.Event('visibilitychange'));

  assert.deepEqual(saved, ['# Plan\n- one']);
});

// By that the viewer tells whether the note was written on elsewhere meanwhile
test('What is typed is saved with what it was written over: what was saved last, or shown as the note came again', async () => {
  const { editor, saved, writtenOver, type, leave } = editorOver('# Plan');
  await mounting();

  type('# Plan, rent');
  leave();
  type('# Plan, rent, Ann');
  // come again while it is typed in, it is not shown
  editor.show('# Plan, done');
  leave();
  editor.show('# Plan, done');
  type('# Plan, done, Ben');
  leave();

  assert.deepEqual([saved, writtenOver], [
    ['# Plan, rent', '# Plan, rent, Ann', '# Plan, done, Ben'],
    ['# Plan', '# Plan, rent', '# Plan, done'],
  ]);
});

// ↶ undoes what was typed, ↷ does it again — what the note then says saved as what is typed is, whether or not the
// editor told of it; each is there to press only while there is something to undo, or to do again
test('noteEditor_Should_UndoAndRedoWhatWasTyped_ByItsButtons_SavingWhatNoteThenSays', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { editor, saved, type, shown } = editorOver('# Plan');
  await mounting();
  const { undo, redo } = editor.buttons;
  const pressable = () => [undo.disabled ? '' : 'undo', redo.disabled ? '' : 'redo'].join('|');

  const opened = pressable();
  type('# Plan\n- one');
  t.mock.timers.tick(1000);
  const typed = pressable();
  undo.click();
  t.mock.timers.tick(1000);
  const undone = { text: shown(), pressable: pressable() };
  redo.click();
  t.mock.timers.tick(1000);
  const redone = { text: shown(), pressable: pressable() };

  assert.deepEqual(
    { opened, typed, undone, redone, saved },
    { opened: '|', typed: 'undo|', undone: { text: '# Plan', pressable: '|redo' }, redone: { text: '# Plan\n- one', pressable: 'undo|' }, saved: ['# Plan\n- one', '# Plan', '# Plan\n- one'] },
  );
});

// ↶ and ↷ pressed take no focus: the cursor stays where it was in the note, on a phone the keyboard stays up
test('noteEditor_Should_LeaveCursorInNote_WhenItsButtonsArePressed', async () => {
  const { editor } = editorOver('# Plan');
  await mounting();

  const kept = [editor.buttons.undo, editor.buttons.redo].map((button) => !button.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true })));

  assert.deepEqual(kept, [true, true]);
});

// The editor made anew — shown the other way — or given the note as it came again has nothing to undo: ↶ is not there to
// press, as if the note were just opened
test('noteEditor_Should_HaveNothingToUndo_OnceMadeAnew_OrGivenNoteAsItCameAgain', async () => {
  const { editor, type, leave } = editorOver('# Plan');
  await mounting();
  const { undo } = editor.buttons;

  type('# Plan\n- one');
  editor.setShown('source');
  await mounting();
  const madeAnew = undo.disabled;
  type('# Plan\n- one\n- two');
  leave();
  editor.show('# Plan from the phone');
  const cameAgain = undo.disabled;

  assert.deepEqual({ madeAnew, cameAgain }, { madeAnew: true, cameAgain: true });
});

// The note coming again — changed on another device — shows its text while it is not being edited; while it is, what is
// typed stays, not to be taken away
test('noteEditor_Should_ShowNoteAsItCameAgain_UnlessBeingEdited', async () => {
  const { editor, type, leave, shown } = editorOver('# Plan');
  await mounting();

  editor.show('# Plan from the phone');
  const idle = shown();
  type('# Plan, typed here');
  editor.show('# Plan from the phone, again');
  const typing = shown();
  leave();

  assert.deepEqual({ idle, typing }, { idle: '# Plan from the phone', typing: '# Plan, typed here' });
});

// The words went into a note of their own then: here they would hide what the note says
test('A note come again while it was typed in is shown as it came once it is left', async () => {
  const { editor, saved, type, leave, shown } = editorOver('# Plan');
  await mounting();
  type('# Plan, rent');
  editor.save();

  editor.show('# Plan, done');
  const typedIn = shown();
  leave();
  await mounting();

  assert.deepEqual([typedIn, shown(), saved], ['# Plan, rent', '# Plan, done', ['# Plan, rent']]);
});

// Each save of it is answered with all the notes, that one as it was saved too
test('A note told again as it was saved can still be undone, and what is undone stays though it comes again as it was', async () => {
  const { editor, type, leave, shown } = editorOver('# Plan');
  await mounting();
  type('# Plan, rent');
  leave();

  editor.show('# Plan, rent');
  editor.buttons.undo.click();
  const undone = shown();
  editor.show('# Plan, done');

  assert.deepEqual([undone, shown()], ['# Plan', '# Plan']);
});

test('A note come again waits as long as the cursor is in any field of the note, and is there once it is out of all of them', async () => {
  const { editor, saved, type, goIntoCell, leaveCell, shown } = editorOver('# Plan');
  await mounting();
  type('# Plan, rent');

  goIntoCell();
  const goneInto = [...saved];
  editor.save();
  editor.show('# Plan, done');
  const waiting = shown();
  leaveCell();
  await mounting();

  assert.deepEqual([goneInto, waiting, shown()], [[], '# Plan, rent', '# Plan, done']);
});

test('The cursor asked for while the editor is made, or in it as another one is chosen, is in the one that comes', async () => {
  const { editor, letIn, hasCursor } = editorOver('# Plan', { isSlow: true });
  await mounting();
  editor.focus();
  await letIn(0);
  const asked = hasCursor();

  editor.remake();
  await mounting();
  const waiting = hasCursor();
  await letIn(1);

  assert.deepEqual([asked, waiting, hasCursor()], [true, true, true]);
});

test('A note left with words just typed goes on showing them', async () => {
  const { saved, type, leave, shown } = editorOver('# Plan');
  await mounting();

  type('# Plan, rent');
  leave();
  leave();

  assert.deepEqual([shown(), saved], ['# Plan, rent', ['# Plan, rent']]);
});

// An editor takes a while to load, and meanwhile the note may be written on another device
for (const { how, makes, nth } of [
  { how: 'the first time', makes: () => undefined, nth: 0 },
  { how: 'anew, another one chosen', makes: (/** @type {import('../public/view/note-editor.js').NoteEditor} */ editor) => editor.remake(), nth: 1 },
]) {
  test(`A note come again while its editor is made ${how} stands in it as it came, and is typed over as that`, async () => {
    const { editor, letIn, writtenOver, type, leave, shown } = editorOver('# Plan', { isSlow: true });
    await mounting();
    if (nth > 0) await letIn(0);
    makes(editor);
    await mounting();

    editor.show('# Plan, done');
    await letIn(nth);
    const opened = shown();
    type('# Plan, done, Ann');
    leave();

    assert.deepEqual([opened, writtenOver], ['# Plan, done', ['# Plan, done']]);
  });
}

test('Shown the other way while its editor is still being made, a note stays so, whichever of the two editors comes first', async () => {
  const { editor, letIn } = editorOver('# Plan', { isSlow: true });
  await mounting();
  editor.setShown('source');
  await mounting();

  await letIn(1);
  await letIn(0);

  assert.deepEqual([...editor.element.querySelectorAll('.note-editor-host')].map(({ className }) => className), ['note-editor-host source']);
});

// A page open since before an update of the viewer is refused what it has not loaded yet
test('A note whose editor does not come is shown as it reads, and says why; made anew it is there once one comes', async () => {
  const { editor, letIn, lose, shown } = editorOver('# Plan', { isSlow: true });
  const said = () => editor.element.querySelector('.note-editor-missing')?.textContent;
  await mounting();
  await lose(0);
  const missing = [said(), editor.element.querySelector('h1')?.textContent];

  editor.remake();
  await mounting();
  await letIn(1);

  assert.deepEqual([missing, said(), shown()], [['The editor could not load: the viewer is out of reach, or was updated since this page was opened.', 'Plan'], undefined, '# Plan']);
});

test('A note stays in the editor it is in, to be typed in, when the one switched to does not come', async () => {
  const { editor, saved, letIn, lose, type, leave, shown } = editorOver('# Plan', { isSlow: true });
  await mounting();
  await letIn(0);
  editor.setShown('source');
  await mounting();
  await letIn(1);
  editor.setShown('preview');
  await mounting();
  type('# Plan\n- one');

  await lose(2);
  type('# Plan\n- one\n- two');
  leave();

  assert.deepEqual([editor.shown(), shown(), saved], ['source', '# Plan\n- one\n- two', ['# Plan\n- one\n- two']]);
  assert.deepEqual([...editor.element.children].map(({ className }) => className), ['note-editor-host source']);
});

test('What is typed in a note while its other editor is on its way is saved, and is in that once it has come', async () => {
  const { editor, saved, mounted, letIn, type, shown } = editorOver('# Plan', { isSlow: true });
  await mounting();
  await letIn(0);
  editor.setShown('source');
  await mounting();
  type('# Plan\n- one');

  await letIn(1);

  assert.deepEqual([mounted, shown(), editor.shown(), saved], [['preview: # Plan', 'source: # Plan'], '# Plan\n- one', 'source', ['# Plan\n- one']]);
});

// Shown as its source — the fallback — and back as it reads: the editor made anew each time with the text as it stands,
// what was typed meanwhile saved first
test('noteEditor_Should_ShowSourceAndBack_CarryingTextAsItStands', async () => {
  const { editor, saved, mounted, type } = editorOver('# Plan');
  await mounting();

  type('# Plan\n- one');
  editor.setShown('source');
  await mounting();
  editor.setShown('source');
  await mounting();
  editor.setShown('preview');
  await mounting();

  assert.deepEqual({ mounted, saved, now: editor.shown() }, { mounted: ['preview: # Plan', 'source: # Plan\n- one', 'preview: # Plan\n- one'], saved: ['# Plan\n- one'], now: 'preview' });
});

// The editor let go of — its note closed, the notes drawn anew — saves what was typed; one let go of before it was made
// leaves nothing behind
test('noteEditor_Should_SaveWhatWasTypedWhenLetGo_AndLeaveNothingWhenLetGoBeforeMade', async () => {
  const typed = editorOver('# Plan');
  await mounting();
  typed.type('# Plan\n- one');
  typed.editor.dispose();
  const early = editorOver('# Ideas');
  early.editor.dispose();
  await mounting();

  assert.deepEqual({ saved: typed.saved, left: early.editor.element.children.length }, { saved: ['# Plan\n- one'], left: 0 });
});

// The editor chosen in the settings changed, the note's editor is made anew — the one chosen now — with the text as it
// stands, what was typed saved first, shown as it was: as it reads, or as its source
test('noteEditor_Should_RemakeEditor_WithTextAsItStands', async () => {
  const { editor, saved, mounted, type } = editorOver('# Plan');
  await mounting();

  type('# Plan\n- one');
  editor.remake();
  await mounting();

  assert.deepEqual({ mounted, saved, now: editor.shown() }, { mounted: ['preview: # Plan', 'preview: # Plan\n- one'], saved: ['# Plan\n- one'], now: 'preview' });
});
