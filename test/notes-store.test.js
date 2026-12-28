import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord } from '../public/model/narrow.js';
import { changeNotes, markOf, parseNoteChange } from '../public/model/notes.js';
import { createNotesStore } from '../public/view/notes-store.js';
import { unsavedEvent } from '../public/view/viewer-store.js';
import { createViewerByHand, openBarePage } from '../test-support/viewer-by-hand.js';

/**
 * The files of two desks, the one that the session of a test is at, and another; and that of the first once it was moved. Each
 * test has its own, as it has a session of its own: a change it leaves unanswered waits for the next store of the same ones.
 * @param {import('node:test').TestContext} t
 */
const desksOf = (t) => ({
  release: `/home/ann/${t.name}/.desks/Release.json`,
  ideas: `/home/ann/${t.name}/.desks/Ideas.json`,
  moved: `/home/ann/${t.name}/next/.desks/Release.json`,
});

/**
 * A store over a viewer that keeps these notes on the desk of the session, and the notes it shows each time, by their texts.
 * @param {import('node:test').TestContext} t @param {readonly import('../public/model/notes.js').Note[]} notes
 * @param {(desk: string | undefined) => void} [onDesk]
 */
async function storeOver(t, notes, onDesk = () => {}) {
  openBarePage(t);
  const viewer = createViewerByHand();
  /** @type {string[][]} */
  const shown = [];
  const { release } = desksOf(t);
  const store = createNotesStore(t.name, (notes) => shown.push(notes.map((note) => note.text)), onDesk);
  let kept = { desk: release, notes };
  await viewer.next('GET /api/notes').answer(kept);
  /** What the viewer is told next, made at the desk it was made at, and answered. */
  const nextMade = async () => {
    const request = viewer.next('POST /api/notes');
    const { desk, change } = request.body;
    const read = parseNoteChange(change);
    assert.ok(isRecord(change) && read !== undefined, 'The viewer cannot read it');
    if (desk === kept.desk) isChangedElsewhere(read);
    await request.answer(kept);
    return { desk, change };
  };
  const nextChange = async () => (await nextMade()).change;
  /** @param {import('../public/model/notes.js').NoteChange} change */
  const isChangedElsewhere = (change) => {
    kept = { ...kept, notes: changeNotes(kept.notes, change) };
  };
  /** Another session takes one up. @param {string} desk @param {readonly import('../public/model/notes.js').Note[]} notes */
  const isAtAnotherDesk = (desk, notes) => {
    kept = { desk, notes };
  };
  return { store, shown, viewer, nextMade, nextChange, isChangedElsewhere, isAtAnotherDesk };
}

/** @param {string} text @param {string} at */
const note = (text, at) => ({ id: at, text, at, shown: /** @type {const} */ ('inline') });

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
  // the second time by a login in the place of the viewer
  const readInVain = [store.history(), store.history()];
  await viewer.next('GET /api/notes/history').fail();
  await viewer.next('GET /api/notes/history').answer({ error: 'login' });

  assert.deepEqual(await Promise.all(readInVain), [undefined, undefined]);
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
  ['not known to be moved, a login answering for the viewer', { json: { error: 'login' }, status: 200 }, 'no-answer'],
])) {
  test(`A note put on another desk is ${how}: the notes are read again whatever came of it`, async (t) => {
    const { release, ideas } = desksOf(t);
    const { store, shown, viewer } = await storeOver(t, [note('# Plan', '1')]);

    const moving = store.toDesk('1', ideas);
    await new Promise((done) => setImmediate(done));
    const asked = viewer.next('POST /api/notes/move');
    if (answer === undefined) t.mock.timers.tick(21_000);
    else await asked.answer(answer.json, answer.status);
    const came = await moving;
    await viewer.next('GET /api/notes').answer({ desk: release, notes: [note('# Ideas', '2')] });

    assert.deepEqual([asked.body, came], [{ session: t.name, id: '1', desk: release, to: ideas }, outcome]);
    assert.deepEqual(shown.at(-1), ['# Ideas']);
  });
}

test('A note is put on another desk only once the viewer has what was written in it', async (t) => {
  const { ideas } = desksOf(t);
  const { store, viewer, nextChange } = await storeOver(t, [note('# Plan', '1')]);
  typedOn(store, '1', '# Plan', '# Plan\n- more');

  const moving = store.toDesk('1', ideas);
  await new Promise((done) => setImmediate(done));
  const meanwhile = viewer.waiting();
  await nextChange();
  await viewer.next('POST /api/notes/move').answer([]);

  assert.deepEqual([meanwhile, await moving], [['POST /api/notes'], 'moved']);
});

/**
 * The changes told for a desk, in their order: those of two desks go each by themselves.
 * @param {string} at @param {readonly { desk: unknown, change: Record<string, unknown> }[]} told
 */
const toldAt = (at, told) => told.filter(({ desk }) => desk === at).map(({ change }) => change);

// Another session of the folder takes the other desk up, on another device, while the changes wait
test('What is changed of the notes is told with the desk that shows them, and shows on no other', async (t) => {
  const { release, ideas } = desksOf(t);
  const { store, shown, nextMade, isAtAnotherDesk } = await storeOver(t, [note('# Plan', '1')]);
  store.add('# Rent', 'inline', '');
  typedOn(store, '1', '# Plan', '# Plan\n- more');
  store.rename('1', 'Week');
  isAtAnotherDesk(ideas, [note('# Theme', '2')]);

  const told = [await nextMade()];
  const byThen = shown.at(-1);
  store.setShown('2', 'panel');
  for (let left = 3; left > 0; left -= 1) told.push(await nextMade());

  assert.deepEqual([toldAt(release, told), toldAt(ideas, told)].map((made) => made.map(({ action }) => action)), [['add', 'edit', 'name'], ['show']]);
  assert.deepEqual([byThen, shown.at(-1)], [['# Theme'], ['# Theme']]);
});

// Over a slow line a note may be written before the notes are there, and be told once more after another desk was taken up
test('A note written before the page was told any desk is told for the one that shows it, as soon as that is known', async (t) => {
  const { release } = desksOf(t);
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createNotesStore(t.name, () => {}, () => {});
  const reading = viewer.next('GET /api/notes');
  store.add('# Rent', 'inline', '');
  const first = viewer.next('POST /api/notes');
  await reading.answer({ desk: release, notes: [] });
  await first.fail();

  t.mock.timers.tick(2000);

  assert.deepEqual([first.body.desk, viewer.next('POST /api/notes').body.desk], [undefined, release]);
});

// The note leaves the list as another desk is told, and its editor, let go of, tells what was typed in it last
test('The last words typed in a note that has left the list are told for the desk it was on', async (t) => {
  const { release, ideas } = desksOf(t);
  const { store, nextMade, isAtAnotherDesk } = await storeOver(t, [note('# Plan', '1')]);
  const added = store.add('# Rent', 'inline', '');
  store.setShown('1', 'panel');
  isAtAnotherDesk(ideas, []);
  await nextMade();

  typedOn(store, '1', '# Plan', '# Plan\n- more');
  typedOn(store, added, '# Rent', '# Rent a room');
  const told = [await nextMade(), await nextMade(), await nextMade()];

  assert.deepEqual(told.map(({ desk, change }) => [desk, change.action, change.id]), [[release, 'show', '1'], [release, 'edit', '1'], [release, 'edit', added]]);
});

// The side panel has the note of a visit long over. On another device note and session have gone over to the other desk since
test('Words written in a note by way of a list let go of are told for the desk that has the note by now', async (t) => {
  const { ideas } = desksOf(t);
  const { store, viewer } = await storeOver(t, [note('# Plan', '1')]);
  store.dispose();
  createNotesStore(t.name, () => {}, () => {});
  await viewer.next('GET /api/notes').answer({ desk: ideas, notes: [note('# Plan', '1')] });

  typedOn(store, '1', '# Plan', '# Plan\n- more');

  assert.equal(viewer.next('POST /api/notes').body.desk, ideas);
});

test('A note is put on another desk from the one it is on, though its session has left that by the time its words are saved', async (t) => {
  const { release, ideas } = desksOf(t);
  const { store, viewer, nextMade, isAtAnotherDesk } = await storeOver(t, [note('# Plan', '1')]);
  typedOn(store, '1', '# Plan', '# Plan\n- more');
  isAtAnotherDesk(ideas, []);

  void store.toDesk('1', '/home/ann/.desks/Old.json');
  await nextMade();

  assert.equal(viewer.next('POST /api/notes/move').body.desk, release);
});

test('A note of a desk that was left is put on another one only once what was written in it is saved there', async (t) => {
  const { release, ideas } = desksOf(t);
  const { store, viewer, nextMade, isAtAnotherDesk } = await storeOver(t, [note('# Plan', '1')]);
  store.setShown('1', 'panel');
  typedOn(store, '1', '# Plan', '# Plan\n- more');
  isAtAnotherDesk(ideas, []);
  await nextMade();

  void store.toDesk('1', '/home/ann/.desks/Old.json');
  await new Promise((done) => setImmediate(done));
  const meanwhile = viewer.waiting();
  const { desk } = await nextMade();

  assert.deepEqual([meanwhile, desk, viewer.waiting()], [['POST /api/notes'], release, ['POST /api/notes/move']]);
});

// At another one a note that was removed would come back there
test('The history is that of the desk shown, and a step of it is undone there, though the session has gone on to another one', async (t) => {
  const { release, ideas } = desksOf(t);
  const { store, viewer } = await storeOver(t, [note('# Plan', '1')]);
  const reading = store.history();
  const asked = viewer.next('GET /api/notes/history');
  await asked.answer([{ id: 's1', at: '2026-10-27T10:00:00.000Z', action: 'remove', before: note('# Rent', '2') }]);
  const [removal] = (await reading) ?? [];
  assert.ok(removal !== undefined);
  store.reload(ideas);

  store.undo(removal);

  const { desk, change } = viewer.next('POST /api/notes').body;
  assert.deepEqual([asked.query, desk, change], [{ session: t.name, desk: release }, release, { action: 'put', note: note('# Rent', '2') }]);
});

test('Of a note on two desks, what waits to be told for the one is not lost in what is told for the other', async (t) => {
  const { release, ideas } = desksOf(t);
  const { store, nextMade, isAtAnotherDesk } = await storeOver(t, [note('# Plan', '1')]);
  store.setShown('1', 'panel');
  store.rename('1', 'Week');
  store.setShown('1', 'inline');
  store.rename('1', 'Week plan');
  isAtAnotherDesk(ideas, [note('# Plan', '1')]);
  await nextMade();

  store.rename('1', 'Plan of the week');
  const told = [];
  for (let left = 4; left > 0; left -= 1) told.push(await nextMade());

  assert.deepEqual([toldAt(release, told), toldAt(ideas, told)].map((made) => made.map(({ name }) => name)), [['Week', undefined, 'Week plan'], ['Plan of the week']]);
});

test('The page is told at which desk the session is by each answer that names one, though it tells no notes, and by no other', async (t) => {
  const { release, ideas } = desksOf(t);
  /** @type {(string | undefined)[]} */
  const at = [];
  const { store, viewer } = await storeOver(t, [note('# Plan', '1')], (desk) => at.push(desk));
  /** @param {Parameters<import('../test-support/viewer-by-hand.js').Unanswered['answer']>} answer */
  const heardAfter = async (...answer) => {
    at.length = 0;
    store.rename('1', `Week ${answer.length}`);
    await viewer.next('POST /api/notes').answer(...answer);
    return [...at];
  };

  const read = [...at];
  const [made, refused, failed] = [await heardAfter({ desk: release, notes: [] }), await heardAfter({ ok: false, error: 'Too long' }, 413), await heardAfter({ ok: false, error: 'viewer-failed', desk: ideas }, 500)];

  assert.deepEqual([read, made, refused, failed], [[release], [release], [], [ideas]]);
});

/** What the page is told of the store meanwhile. @param {import('node:test').TestContext} t */
function saidOnPage(t) {
  /** @type {string[]} */
  const said = [];
  const listener = (/** @type {Event} */ event) => event instanceof CustomEvent && said.push(event.detail.where);
  window.addEventListener(unsavedEvent, listener);
  t.after(() => window.removeEventListener(unsavedEvent, listener));
  return said;
}
const left = 'What you wrote is on the desk “Release”, which this session has left.';
const apart = 'The note was changed meanwhile: what you wrote is a note of its own.';
for (const { how, change, by, said } of /** @type {const} */ ([
  { how: 'a note added at a desk that was left', change: 'add', by: { desk: 'ideas', notes: [] }, said: [left] },
  { how: 'words written at a desk that was left', change: 'edit', by: { desk: 'ideas', notes: [] }, said: [left] },
  { how: 'a name given at a desk that was left', change: 'name', by: { desk: 'ideas', notes: [] }, said: [] },
  { how: 'a note added at a desk that was moved', change: 'add', by: { desk: 'moved', notes: ['itself', '1'] }, said: [] },
  { how: 'words written at a desk that was moved', change: 'edit', by: { desk: 'moved', notes: ['1'] }, said: [] },
  { how: 'words written in a note changed meanwhile', change: 'edit', by: { desk: 'release', notes: ['itself', '1'] }, said: [apart] },
  { how: 'words written at a desk that is gone', change: 'edit', by: { desk: 'ideas', notes: ['itself'] }, said: [apart] },
])) {
  test(`Of ${how} the page is told ${said.length === 0 ? 'nothing' : 'where it is'}`, async (t) => {
    const { store, viewer } = await storeOver(t, [note('# Plan', '1')]);
    const where = saidOnPage(t);
    if (change === 'add') store.add('# Rent', 'inline', '');
    else if (change === 'edit') typedOn(store, '1', '# Plan', '# Plan\n- more');
    else store.rename('1', 'Week');
    const request = viewer.next('POST /api/notes');
    const told = isRecord(request.body.change) ? request.body.change : {};
    /** The note that is told: itself is the one that the change brought. @param {string} id */
    const noteBy = (id) => ({ ...note('# Rent', '1'), id: id === 'itself' ? idOf(change === 'add' ? told.note : told.apart) : id });

    await request.answer({ desk: desksOf(t)[by.desk], notes: by.notes.map(noteBy) });

    assert.deepEqual(where, said);
  });
}
