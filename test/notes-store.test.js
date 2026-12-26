import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord } from '../public/model/narrow.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

// the store listens for the window's focus; nothing else of a page is needed
Object.assign(globalThis, { window: new EventTarget() });
const { createNotesStore } = await import('../public/view/notes-store.js');

/** A store whose requests wait until answered by hand, and the notes it shows each time, by their texts. */
function storeAnsweredByHand(onDeskWrite = () => {}) {
  const viewer = createViewerByHand();
  /** @type {string[][]} */
  const shown = [];
  const store = createNotesStore('s1', (notes) => shown.push(notes.map((note) => note.text)), onDeskWrite);
  /** What the viewer was told next, not answered. */
  const nextChange = () => {
    const { change } = viewer.next('POST /api/notes').body;
    assert.ok(isRecord(change));
    return change;
  };
  return { store, shown, viewer, nextChange, list: viewer.next('GET /api/notes') };
}

/** @param {string} text @param {string} at */
const note = (text, at) => ({ id: at, text, at, shown: /** @type {const} */ ('inline') });

test('only a confirmed note change calls for a desk refresh', async () => {
  let writes = 0;
  const { store, viewer, list } = storeAnsweredByHand(() => { writes++; });
  await list.answer([]);
  store.add('Plan', 'inline', '');
  assert.equal(writes, 0);
  await viewer.next('POST /api/notes').answer([note('Plan', '1')]);
  store.add('Ideas', 'inline', '');
  await viewer.next('POST /api/notes').fail();
  assert.equal(writes, 1);
});

// A note written the way asked — set apart from the start — is the one whose id comes back; a step undone shows at
// once, the server told the change that undoes it; the history is read as the server keeps it
test('notesStore_Should_AddNoteTheWayAsked_UndoStepAtOnce_AndReadHistory', async () => {
  const { store, shown, viewer, nextChange, list } = storeAnsweredByHand();
  const plan = note('# Plan', '1');
  const removed = { id: 's1', at: '2026-10-27T10:00:00.000Z', action: 'remove', before: plan };
  await list.answer([]);

  const id = store.add('# Ideas', 'panel', '');
  const added = nextChange();
  store.undo({ ...removed, action: 'remove', after: undefined });
  const undone = nextChange();
  const reading = store.history();
  await viewer.next('GET /api/notes/history').answer([removed, { id: 's0', action: 'fly' }]);
  const readInVain = store.history();
  await viewer.next('GET /api/notes/history').fail();

  assert.equal(await readInVain, undefined);
  assert.deepEqual(
    { added, undone, shown: shown.slice(1), history: (await reading)?.map((step) => step.id) },
    {
      added: { action: 'add', note: { id, text: '# Ideas', at: isoOf(added.note), shown: 'panel' } },
      undone: { action: 'put', note: plan },
      shown: [['# Ideas'], ['# Ideas', '# Plan']],
      history: ['s1'],
    },
  );
});

/** The time a note sent was stamped with, whatever it is. @param {unknown} sent */
function isoOf(sent) {
  return sent !== null && typeof sent === 'object' && 'at' in sent && typeof sent.at === 'string' ? sent.at : 'no time';
}

// A note is written under a name, or named and renamed as it is edited: the name goes to the server with the change; a
// note written with its name left blank goes without one
test('notesStore_Should_SendNoteName_WithNoteWrittenOrEdited', async () => {
  const { store, nextChange, list } = storeAnsweredByHand();
  await list.answer([]);

  const id = store.add('# Ideas', 'panel', 'Backlog');
  const added = nextChange().note;
  store.edit(id, '# Ideas\n- more', 'Ideas backlog');
  const edited = nextChange();
  const other = store.add('# Plan', 'panel', ' ');
  const unnamed = nextChange().note;

  assert.notEqual(other, id);
  assert.deepEqual(
    { added, edited, unnamed: unnamed !== null && typeof unnamed === 'object' && 'name' in unnamed },
    { added: { id, text: '# Ideas', at: isoOf(added), shown: 'panel', name: 'Backlog' }, edited: { action: 'edit', id, text: '# Ideas\n- more', name: 'Ideas backlog' }, unnamed: false },
  );
});

// A note moved shows in its new place at once — before the one it is let go before, or last — the server told the move
test('notesStore_Should_ShowNoteMovedAtOnce_AndTellServer', async () => {
  const { store, shown, nextChange, list } = storeAnsweredByHand();
  await list.answer([note('# Plan', '3'), note('# Ideas', '2'), note('# Deploy', '1')]);

  store.move('3', '1');
  const before = nextChange();
  store.move('2', undefined);
  const last = nextChange();

  assert.deepEqual(
    { shown: shown.slice(-2), before, last },
    { shown: [['# Ideas', '# Plan', '# Deploy'], ['# Plan', '# Deploy', '# Ideas']], before: { action: 'move', id: '3', before: '1' }, last: { action: 'move', id: '2' } },
  );
});

// A note renamed — in the field above it — keeps its text as it stands, typed into since, the name going with it; a note
// removed meanwhile is renamed nothing
test('notesStore_Should_RenameNote_KeepingItsTextAsItStands', async () => {
  const { store, viewer, nextChange, list } = storeAnsweredByHand();
  await list.answer([note('# Plan', '1')]);

  store.edit('1', '# Plan\n- more');
  nextChange();
  store.rename('1', 'Week plan');
  const renamed = nextChange();
  store.rename('9', 'Gone');

  assert.deepEqual(renamed, { action: 'edit', id: '1', text: '# Plan\n- more', name: 'Week plan' });
  assert.deepEqual(viewer.waiting(), []);
});
