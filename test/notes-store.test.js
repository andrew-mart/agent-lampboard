import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord } from '../public/model/narrow.js';
import { changeNotes, parseNoteChange } from '../public/model/notes.js';
import { createNotesStore } from '../public/view/notes-store.js';
import { createViewerByHand, openBarePage } from '../test-support/viewer-by-hand.js';

/**
 * A store over a viewer that keeps these notes, and the notes it shows each time, by their texts.
 * @param {import('node:test').TestContext} t @param {readonly import('../public/model/notes.js').Note[]} notes
 */
async function storeOver(t, notes, onDeskWrite = () => {}) {
  openBarePage(t);
  const viewer = createViewerByHand();
  /** @type {string[][]} */
  const shown = [];
  // a session of its own: a change a test leaves unanswered waits for the next store of the same one
  const store = createNotesStore(t.name, (notes) => shown.push(notes.map((note) => note.text)), onDeskWrite);
  await viewer.next('GET /api/notes').answer(notes);
  let kept = notes;
  /** What the viewer is told next, made and answered. */
  const nextChange = async () => {
    const request = viewer.next('POST /api/notes');
    const { change } = request.body;
    const read = parseNoteChange(change);
    assert.ok(isRecord(change) && read !== undefined, 'The viewer cannot read it');
    kept = changeNotes(kept, read);
    await request.answer(kept);
    return change;
  };
  return { store, shown, viewer, nextChange };
}

/** @param {string} text @param {string} at */
const note = (text, at) => ({ id: at, text, at, shown: /** @type {const} */ ('inline') });

test('only a confirmed note change calls for a desk refresh', async (t) => {
  let writes = 0;
  const { store, viewer, nextChange } = await storeOver(t, [], () => { writes++; });
  store.add('Plan', 'inline', '');
  assert.equal(writes, 0);
  await nextChange();
  store.add('Ideas', 'inline', '');
  await viewer.next('POST /api/notes').fail();
  assert.equal(writes, 1);
});

// A note written the way asked — set apart from the start — is the one whose id comes back; a step undone shows at
// once, the server told the change that undoes it; the history is read as the server keeps it
test('notesStore_Should_AddNoteTheWayAsked_UndoStepAtOnce_AndReadHistory', async (t) => {
  const { store, shown, viewer, nextChange } = await storeOver(t, []);
  const plan = note('# Plan', '1');
  const removed = { id: 's1', at: '2026-10-27T10:00:00.000Z', action: 'remove', before: plan };

  const id = store.add('# Ideas', 'panel', '');
  store.undo({ ...removed, action: 'remove', after: undefined });
  const atOnce = shown.slice(1);
  const added = await nextChange();
  const undone = await nextChange();
  const reading = store.history();
  await viewer.next('GET /api/notes/history').answer([removed, { id: 's0', action: 'fly' }]);
  const readInVain = store.history();
  await viewer.next('GET /api/notes/history').fail();

  assert.equal(await readInVain, undefined);
  assert.deepEqual(
    { added, undone, shown: atOnce, history: (await reading)?.map((step) => step.id) },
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
test('notesStore_Should_SendNoteName_WithNoteWrittenOrEdited', async (t) => {
  const { store, nextChange } = await storeOver(t, []);

  const id = store.add('# Ideas', 'panel', 'Backlog');
  const added = (await nextChange()).note;
  store.edit(id, '# Ideas\n- more', 'Ideas backlog');
  const edited = await nextChange();
  const other = store.add('# Plan', 'panel', ' ');
  const unnamed = (await nextChange()).note;

  assert.notEqual(other, id);
  assert.deepEqual(
    { added, edited, unnamed: unnamed !== null && typeof unnamed === 'object' && 'name' in unnamed },
    { added: { id, text: '# Ideas', at: isoOf(added), shown: 'panel', name: 'Backlog' }, edited: { action: 'edit', id, text: '# Ideas\n- more', name: 'Ideas backlog' }, unnamed: false },
  );
});

// Its whole text goes with each pause in the typing: over a slow line, or with the viewer away, they would pile up
test('A note written on while a change of it waits is told as it stands by then, not text by text', async (t) => {
  const { store, viewer, nextChange } = await storeOver(t, [note('# Plan', '1'), note('# Ideas', '2')]);

  store.edit('1', '# Plan\n- rent');
  store.edit('1', '# Plan\n- rent a room', 'Week plan');
  store.edit('1', '# Plan\n- rent a room, soon');
  store.edit('2', '# Ideas\n- more');
  store.edit('1', '# Plan\n- done');
  const told = [];
  while (viewer.waiting().length > 0) told.push(await nextChange());

  assert.deepEqual(told, [
    { action: 'edit', id: '1', text: '# Plan\n- rent' },
    { action: 'edit', id: '1', text: '# Plan\n- rent a room, soon', name: 'Week plan' },
    { action: 'edit', id: '2', text: '# Ideas\n- more' },
    { action: 'edit', id: '1', text: '# Plan\n- done' },
  ]);
});

// A long log pasted into a note is more than the viewer takes: what was written before it is not lost with it
test('Of the texts of a note told as one and refused, the one before the last is told then', async (t) => {
  const { store, shown, viewer, nextChange } = await storeOver(t, [note('# Plan', '1')]);
  store.edit('1', '# Plan\n- rent');
  store.edit('1', '# Plan\n- rent a room');
  store.edit('1', '# Plan\n- rent a room\n…and a long log');

  await nextChange();
  await viewer.next('POST /api/notes').answer({ ok: false, error: 'Too long' }, 413);
  const taken = shown.at(-1);
  const told = await nextChange();

  assert.deepEqual([taken, told.text, viewer.waiting()], [['# Plan\n- rent a room'], '# Plan\n- rent a room', []]);
});

// A note moved shows in its new place at once — before the one it is let go before, or last — the server told the move
test('notesStore_Should_ShowNoteMovedAtOnce_AndTellServer', async (t) => {
  const { store, shown, nextChange } = await storeOver(t, [note('# Plan', '3'), note('# Ideas', '2'), note('# Deploy', '1')]);

  store.move('3', '1');
  store.move('2', undefined);
  const atOnce = shown.slice(-2);
  const before = await nextChange();
  const last = await nextChange();

  assert.deepEqual(
    { shown: atOnce, before, last },
    { shown: [['# Ideas', '# Plan', '# Deploy'], ['# Plan', '# Deploy', '# Ideas']], before: { action: 'move', id: '3', before: '1' }, last: { action: 'move', id: '2' } },
  );
});

// A note renamed — in the field above it — keeps its text as it stands, typed into since, the name going with it; a note
// removed meanwhile is renamed nothing
test('notesStore_Should_RenameNote_KeepingItsTextAsItStands', async (t) => {
  const { store, viewer, nextChange } = await storeOver(t, [note('# Plan', '1')]);

  store.edit('1', '# Plan\n- more');
  store.rename('1', 'Week plan');
  await nextChange();
  const renamed = await nextChange();
  store.rename('9', 'Gone');

  assert.deepEqual(renamed, { action: 'edit', id: '1', text: '# Plan\n- more', name: 'Week plan' });
  assert.deepEqual(viewer.waiting(), []);
});

for (const [how, answer, outcome] of /** @type {const} */ ([
  ['moved', { json: [], status: 200 }, 'moved'],
  ['not moved, its desk gone', { json: { ok: false, error: 'no-desk' }, status: 404 }, 'refused'],
  // it may have been moved all the same
  ['not known to be moved, no answer coming', undefined, 'no-answer'],
])) {
  test(`A note put on another desk is ${how}: the notes are read again whatever came of it`, async (t) => {
    const { store, shown, viewer } = await storeOver(t, [note('# Plan', '1')]);

    const moving = store.toDesk('1', '/home/ann/.desks/Ideas.json');
    await new Promise((done) => setImmediate(done));
    const asked = viewer.next('POST /api/notes/move');
    if (answer === undefined) t.mock.timers.tick(21_000);
    else await asked.answer(answer.json, answer.status);
    const came = await moving;
    await viewer.next('GET /api/notes').answer([note('# Ideas', '2')]);

    assert.deepEqual([asked.body, came], [{ session: t.name, id: '1', to: '/home/ann/.desks/Ideas.json' }, outcome]);
    assert.deepEqual(shown.at(-1), ['# Ideas']);
  });
}

test('A note is put on another desk only once the viewer has what was written in it', async (t) => {
  const { store, viewer, nextChange } = await storeOver(t, [note('# Plan', '1')]);
  store.edit('1', '# Plan\n- more');

  const moving = store.toDesk('1', '/home/ann/.desks/Ideas.json');
  await new Promise((done) => setImmediate(done));
  const meanwhile = viewer.waiting();
  await nextChange();
  await viewer.next('POST /api/notes/move').answer([]);

  assert.deepEqual([meanwhile, await moving], [['POST /api/notes'], 'moved']);
});
