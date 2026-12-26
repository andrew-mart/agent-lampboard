import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord } from '../public/model/narrow.js';
import { changeNotes, markOf, parseNoteChange } from '../public/model/notes.js';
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
  /** @param {import('../public/model/notes.js').NoteChange} change */
  const isChangedElsewhere = (change) => {
    kept = changeNotes(kept, change);
  };
  return { store, shown, viewer, nextChange, isChangedElsewhere };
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
  return isRecord(sent) && typeof sent.at === 'string' ? sent.at : 'no time';
}
/** The id it was given, whatever it is. @param {unknown} sent */
function idOf(sent) {
  return isRecord(sent) && typeof sent.id === 'string' ? sent.id : 'no id';
}

// A note is written under a name; one written with its name left blank goes without one
test('notesStore_Should_SendNoteName_WithNoteWritten', async (t) => {
  const { store, nextChange } = await storeOver(t, []);

  const id = store.add('# Ideas', 'panel', 'Backlog');
  const named = (await nextChange()).note;
  const other = store.add('# Plan', 'panel', ' ');
  const unnamed = (await nextChange()).note;

  assert.deepEqual(
    [named, unnamed],
    [
      { id, text: '# Ideas', at: isoOf(named), shown: 'panel', name: 'Backlog' },
      { id: other, text: '# Plan', at: isoOf(unnamed), shown: 'panel' },
    ],
  );
  assert.notEqual(other, id);
});

test('Words written in a note are told with a mark of what they were written over, and the note they become if that is gone', async (t) => {
  const { store, nextChange } = await storeOver(t, [{ ...note('- rent', '1'), shown: 'panel', name: 'Week plan' }]);

  store.edit('1', { text: '- rent a room', over: '- rent' });
  const { apart, ...told } = await nextChange();
  store.edit('gone', { text: 'Call Ben back', over: 'Call Ben' });
  const { apart: ofOneGone } = await nextChange();

  assert.deepEqual(told, { action: 'edit', id: '1', text: '- rent a room', over: markOf('- rent') });
  assert.deepEqual(apart, { id: idOf(apart), at: isoOf(apart), shown: 'panel', name: 'Week plan' });
  assert.deepEqual(ofOneGone, { id: idOf(ofOneGone), at: isoOf(ofOneGone), shown: 'inline' });
  assert.equal(new Set(['1', 'gone', 'no id', idOf(apart), idOf(ofOneGone)]).size, 5);
});

/**
 * A note typed on: each text is written over the one before it.
 * @param {ReturnType<typeof createNotesStore>} store @param {string} id @param {...string} texts — the first is what the note says
 */
function typedOn(store, id, ...texts) {
  for (const [at, text] of texts.entries()) {
    const over = texts[at - 1];
    if (over !== undefined) store.edit(id, { text, over });
  }
}
/** Of a change told, the note's id, its text and the mark of what it was written over. @param {Record<string, unknown>} told */
const written = ({ id, text, over }) => [id, text, over];

// Its whole text goes with each pause in the typing: over a slow line, or with the viewer away, they would pile up
test('A note written on while a change of it waits is told as it stands by then, not text by text', async (t) => {
  // the second one says what the first has come to by then
  const { store, viewer, nextChange } = await storeOver(t, [note('# Plan', '1'), note('# Plan\n- rent a room, soon', '2')]);

  typedOn(store, '1', '# Plan', '# Plan\n- rent', '# Plan\n- rent a room', '# Plan\n- rent a room, soon');
  typedOn(store, '2', '# Plan\n- rent a room, soon', '# Ideas');
  typedOn(store, '1', '# Plan\n- rent a room, soon', '# Plan\n- done');
  const told = [];
  while (viewer.waiting().length > 0) told.push(await nextChange());

  assert.deepEqual(told.map(written), [
    ['1', '# Plan\n- rent', markOf('# Plan')],
    ['1', '# Plan\n- rent a room, soon', markOf('# Plan\n- rent')],
    ['2', '# Ideas', markOf('# Plan\n- rent a room, soon')],
    ['1', '# Plan\n- done', markOf('# Plan\n- rent a room, soon')],
  ]);
});

// The answer to a change before them brings the note as it was written on elsewhere, and its reader goes on from that
test('Of two texts of a note that wait, the later one written over something else, each is told', async (t) => {
  const { store, shown, viewer, nextChange, isChangedElsewhere } = await storeOver(t, [note('Plan', '1'), note('Ideas', '2')]);
  store.setShown('2', 'panel');
  store.setShown('2', 'inline');
  store.edit('1', { text: 'Plan, rent', over: 'Plan' });
  isChangedElsewhere({ action: 'edit', id: '1', text: 'Plan, done' });
  await nextChange();

  store.edit('1', { text: 'Plan, done, Ben', over: 'Plan, done' });
  while (viewer.waiting().length > 0) await nextChange();

  assert.deepEqual(shown.at(-1), ['Plan, rent', 'Plan, done, Ben', 'Ideas']);
});

// A long log pasted into a note is more than the viewer takes: what was written before it is not lost with it
test('Of the texts of a note told as one and refused, the one before the last is told then, and what was changed after it', async (t) => {
  const { store, shown, viewer, nextChange } = await storeOver(t, [note('# Plan', '1')]);
  typedOn(store, '1', '# Plan', '# Plan\n- rent', '# Plan\n- rent a room', '# Plan\n- rent a room\n…and a long log');
  store.rename('1', 'Week plan');

  await nextChange();
  await viewer.next('POST /api/notes').answer({ ok: false, error: 'Too long' }, 413);
  const taken = shown.at(-1);
  const [text, name] = [(await nextChange()).text, (await nextChange()).name];

  assert.deepEqual([taken, text, name, viewer.waiting()], [['# Plan\n- rent a room'], '# Plan\n- rent a room', 'Week plan', []]);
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

test('A note renamed as its new name is typed is told the last of the names that wait, and its name alone', async (t) => {
  const { store, viewer, nextChange } = await storeOver(t, [note('# Plan', '1')]);

  typedOn(store, '1', '# Plan', '# Plan\n- more');
  store.rename('1', 'Week');
  store.rename('1', 'Week plan');
  await nextChange();
  const told = await nextChange();

  assert.deepEqual([told, viewer.waiting()], [{ action: 'name', id: '1', name: 'Week plan' }, []]);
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
  typedOn(store, '1', '# Plan', '# Plan\n- more');

  const moving = store.toDesk('1', '/home/ann/.desks/Ideas.json');
  await new Promise((done) => setImmediate(done));
  const meanwhile = viewer.waiting();
  await nextChange();
  await viewer.next('POST /api/notes/move').answer([]);

  assert.deepEqual([meanwhile, await moving], [['POST /api/notes'], 'moved']);
});
