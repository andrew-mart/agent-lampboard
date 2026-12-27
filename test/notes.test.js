import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeNotes, changesFrom, markOf, noteFilePath, noteName, noteTitle, notesFolderOf, parseNoteChange, parseNotes } from '../public/model/notes.js';

/** @typedef {import('../public/model/notes.js').Note} Note */

/** @type {Note} */
const older = { id: 'n1', text: '**TODO** check the build', at: '2026-10-27T09:00:00.000Z', shown: 'inline' };
/** @type {Note} */
const newer = { id: 'n2', text: 'idea: `herdr tab focus`', at: '2026-10-27T09:05:00.000Z', shown: 'panel' };

// A note is shown inline in the outline unless it is set apart — listed by its name, opening in the side panel: one
// kept before notes could be set apart, or with a way not known, inline
test('parseNotes_Should_ShowNoteInline_UnlessSetApart', () => {
  const { shown, ...kept } = older;

  assert.deepEqual(
    parseNotes([kept, { ...newer, shown: 'panel' }, { ...older, id: 'n3', shown: 'sideways' }]).map((note) => [note.id, note.shown]),
    [
      ['n1', 'inline'],
      ['n2', 'panel'],
      ['n3', 'inline'],
    ],
  );
});

// A note with no words is a note: written empty, to be filled in, it is kept; one with no text at all is no note
test('parseNotes_Should_KeepNoteWithNoWords_AndDropOneWithNoText', () => {
  const { text: _none, ...textless } = older;

  assert.deepEqual(
    parseNotes([{ ...older, text: '' }, { ...newer, text: ' \n ' }, { ...textless, id: 'n3' }, { ...older, id: 'n4', text: 42 }]).map((note) => [note.id, note.text]),
    [
      ['n1', ''],
      ['n2', ' \n '],
    ],
  );
});

// The latest note written comes first; the same one twice is kept once — two devices sending one change must not double
// it; an edit keeps when the note was written; a note emptied by an edit stays, empty — the bin removes a note; an edit
// or a removal of a note removed on another device changes nothing
test('changeNotes_Should_KeepLatestFirst_AddOnce_EditKeepingWhen_AndKeepNoteEmptied', () => {
  const added = changeNotes(changeNotes([older], { action: 'add', note: newer }), { action: 'add', note: newer });
  const edited = changeNotes(added, { action: 'edit', id: 'n1', text: '**TODO** check the build and the deploy' });

  assert.deepEqual(
    {
      added,
      edited,
      emptied: changeNotes(added, { action: 'edit', id: 'n2', text: ' \n ' }),
      removed: changeNotes(added, { action: 'remove', id: 'n1' }),
      gone: [changeNotes(added, { action: 'edit', id: 'n9', text: 'x' }), changeNotes(added, { action: 'remove', id: 'n9' })],
    },
    {
      added: [newer, older],
      edited: [newer, { ...older, text: '**TODO** check the build and the deploy' }],
      emptied: [{ ...newer, text: ' \n ' }, older],
      removed: [newer],
      gone: [[newer, older], [newer, older]],
    },
  );
});

// A note is set apart — or brought back inline — where it is in the list; one removed meanwhile changes nothing
test('changeNotes_Should_SetNoteApartOrBackInline_InItsPlace', () => {
  assert.deepEqual(
    [
      changeNotes([newer, older], { action: 'show', id: 'n1', shown: 'panel' }),
      changeNotes([newer, older], { action: 'show', id: 'n2', shown: 'inline' }),
      changeNotes([newer, older], { action: 'show', id: 'n9', shown: 'panel' }),
    ],
    [
      [newer, { ...older, shown: 'panel' }],
      [{ ...newer, shown: 'inline' }, older],
      [newer, older],
    ],
  );
});

// A note put back as it was — after its removal, or over the text an edit gave it — takes its place by when it was
// written, once
test('changeNotes_Should_PutNoteBackAsItWas_InItsPlace', () => {
  assert.deepEqual(
    [
      changeNotes([newer], { action: 'put', note: older }),
      changeNotes([newer, { ...older, text: 'later text', shown: 'panel' }], { action: 'put', note: older }),
    ],
    [
      [newer, older],
      [newer, older],
    ],
  );
});

// A note may be named by hand, and is listed by that name, else by its first line, as it is again once its name is blank. A
// page loaded before a name was told by itself tells it with the text
test('changeNotes_Should_NameNoteByHand_AndKeepName_When_ItsTextIsEdited', () => {
  const named = changeNotes([newer, older], { action: 'name', id: 'n1', name: ' Build checks ' });
  const edited = changeNotes(named, { action: 'edit', id: 'n1', text: '**TODO** check the deploy' });
  const unnamed = changeNotes(edited, { action: 'name', id: 'n1', name: ' ' });
  const namedWithText = changeNotes([older], { action: 'edit', id: 'n1', text: older.text, name: 'Build checks' });

  assert.deepEqual([named, edited, unnamed, namedWithText].map((notes) => notes.map(noteName)), [
    ['idea: herdr tab focus', 'Build checks'],
    ['idea: herdr tab focus', 'Build checks'],
    ['idea: herdr tab focus', 'TODO check the deploy'],
    ['Build checks'],
  ]);
  assert.deepEqual([named.at(-1)?.text, unnamed.at(-1)], [older.text, { ...older, text: '**TODO** check the deploy' }]);
});

/**
 * Notes by their ids and words, and the note the words were first written in, where that was another.
 * @param {...[id: string, text: string, writtenIn?: string]} kept
 * @returns {readonly Note[]}
 */
const notesOf = (...kept) => kept.map(([id, text, writtenIn]) => ({ id, text, at: older.at, shown: 'inline', ...(writtenIn === undefined ? {} : { writtenIn }) }));

// Nobody's text is written over unseen: the words of whoever comes second go into a note of their own, and those written after
// them there too. What is told once more, its answer lost, is there already
for (const { how, over, text, notes, become } of [
  { how: 'that says what they were written over take its place', over: 'Plan', text: 'Plan, rent', notes: notesOf(['n1', 'Plan'], ['n2', 'Plan']), become: notesOf(['n1', 'Plan, rent'], ['n2', 'Plan']) },
  { how: 'written on elsewhere are a note of their own', over: 'Plan', text: 'Plan, rent', notes: notesOf(['n1', 'Plan, done'], ['n2', 'Plan']), become: notesOf(['new', 'Plan, rent', 'n1'], ['n1', 'Plan, done'], ['n2', 'Plan']) },
  { how: 'removed elsewhere are a note of their own', over: 'Plan', text: 'Plan, rent', notes: notesOf(['n2', 'Plan']), become: notesOf(['new', 'Plan, rent', 'n1'], ['n2', 'Plan']) },
  { how: 'go where those before them went', over: 'Plan, rent', text: 'Plan, rent, Ann', notes: notesOf(['a', 'Plan, rent', 'n1'], ['n1', 'Plan, done']), become: notesOf(['a', 'Plan, rent, Ann', 'n1'], ['n1', 'Plan, done']) },
  { how: 'are a note of their own again, those before them written on elsewhere too', over: 'Plan, rent', text: 'Plan, rent, Ann', notes: notesOf(['a', 'Plan, no rent', 'n1'], ['n1', 'Plan, done']), become: notesOf(['new', 'Plan, rent, Ann', 'n1'], ['a', 'Plan, no rent', 'n1'], ['n1', 'Plan, done']) },
  { how: 'that says them already change nothing', over: 'Plan', text: 'Plan, rent', notes: notesOf(['n1', 'Plan, rent'], ['a', 'Plan', 'n1']), become: notesOf(['n1', 'Plan, rent'], ['a', 'Plan', 'n1']) },
  { how: 'change nothing where they are a note of their own already', over: 'Plan', text: 'Plan, rent', notes: notesOf(['a', 'Plan, rent', 'n1'], ['n1', 'Plan, done']), become: notesOf(['a', 'Plan, rent', 'n1'], ['n1', 'Plan, done']) },
]) {
  test(`Words written in a note ${how}`, () => {
    const change = /** @type {const} */ ({ action: 'edit', id: 'n1', text, over: markOf(over), apart: { id: 'new', at: older.at, shown: 'inline' } });

    assert.deepEqual(changeNotes(notes, change), become);
  });
}

// A desk is at two places for a moment as it is moved, or a note goes to a desk that has it from an earlier time. Both texts are
// kept where they cannot be brought together, as those of two devices are
for (const { how, before, now, notes, become } of [
  { how: 'added there come along, in their order', before: notesOf(['n1', 'Plan']), now: notesOf(['n3', 'Rent'], ['n2', 'Food'], ['n1', 'Plan']), notes: notesOf(['n4', 'Ann'], ['n1', 'Plan']), become: notesOf(['n3', 'Rent'], ['n2', 'Food'], ['n4', 'Ann'], ['n1', 'Plan']) },
  { how: 'removed there go', before: notesOf(['n1', 'Plan'], ['n2', 'Food']), now: notesOf(['n2', 'Food']), notes: notesOf(['n2', 'Food'], ['n1', 'Plan']), become: notesOf(['n2', 'Food']) },
  { how: 'written on there say so', before: notesOf(['n1', 'Plan']), now: notesOf(['n1', 'Plan, rent']), notes: notesOf(['n1', 'Plan'], ['n2', 'Food']), become: notesOf(['n1', 'Plan, rent'], ['n2', 'Food']) },
  { how: 'written on here stay as they are', before: notesOf(['n1', 'Plan']), now: notesOf(['n1', 'Plan']), notes: notesOf(['n1', 'Plan, done']), become: notesOf(['n1', 'Plan, done']) },
  { how: 'written on at both have a note for each', before: notesOf(['n1', 'Plan']), now: notesOf(['n1', 'Plan, rent']), notes: notesOf(['n1', 'Plan, done']), become: notesOf(['new', 'Plan, rent', 'n1'], ['n1', 'Plan, done']) },
  { how: 'removed there and written on here stay', before: notesOf(['n1', 'Plan']), now: [], notes: notesOf(['n1', 'Plan, done']), become: notesOf(['n1', 'Plan, done']) },
  { how: 'removed here and written on there are notes of their own', before: notesOf(['n1', 'Plan']), now: notesOf(['n1', 'Plan, rent']), notes: [], become: notesOf(['new', 'Plan, rent', 'n1']) },
  { how: 'that are here from an earlier time have a note for each text', before: [], now: notesOf(['n1', 'Plan, rent'], ['n2', 'Food']), notes: notesOf(['n1', 'Plan'], ['n2', 'Food']), become: notesOf(['new', 'Plan, rent', 'n1'], ['n1', 'Plan'], ['n2', 'Food']) },
]) {
  test(`Of what was changed on another list, notes ${how}`, () => {
    const known = [...notes, ...now].map(({ id }) => id);

    const changed = changesFrom(notes, { before, now }).reduce(changeNotes, notes);

    assert.deepEqual(changed.map((note) => (known.includes(note.id) ? note : { ...note, id: 'new' })), become);
  });
}

test('A note named or set apart on another list is so here, whatever it says by now', () => {
  const [writtenOn, named] = [{ ...older, text: 'The build is checked' }, { ...older, name: 'Build', shown: /** @type {const} */ ('panel') }];

  const changes = changesFrom([writtenOn], { before: [older], now: [named] });

  assert.deepEqual(changes.reduce(changeNotes, [writtenOn]), [{ ...named, text: 'The build is checked' }]);
});

test('The note that words were first written in is kept with them', () => {
  const [apart, other] = notesOf(['a', 'Plan, rent', 'n1'], ['n1', 'Plan, done']);

  assert.deepEqual(parseNotes([apart, { ...other, writtenIn: 7 }]), [apart, other]);
});

// A name comes and goes with its note — in the server's file, in a note added or an edit sent by the page — without the
// spaces around it; a blank name, or one of another kind, is none
test('parseNotes_And_parseNoteChange_Should_CarryNoteName', () => {
  assert.deepEqual(
    {
      stored: parseNotes([{ ...older, name: ' Build checks ' }, { ...newer, name: '  ' }, { ...newer, id: 'n4', name: 7 }]),
      added: parseNoteChange({ action: 'add', note: { ...newer, name: 'Ideas' } }),
      edited: parseNoteChange({ action: 'edit', id: 'n1', text: 'new text', name: 'Build checks' }),
    },
    {
      stored: [{ ...older, name: 'Build checks' }, newer, { ...newer, id: 'n4' }],
      added: { action: 'add', note: { ...newer, name: 'Ideas' } },
      edited: { action: 'edit', id: 'n1', text: 'new text', name: 'Build checks' },
    },
  );
});

// The notes stand in the order they are put in: a note moved goes before the one it is let go before — with none, last —
// and stays there; a note added comes first and one put back as it was takes its place by when it was written, both
// leaving the others where they were moved to; a move of a note removed meanwhile changes nothing
test('changeNotes_Should_MoveNoteBeforeAnother_AndKeepTheOrderMovedTo', () => {
  /** @param {string} id @param {string} at @returns {Note} */
  const noteAt = (id, at) => ({ id, text: id, at: `2026-10-27T09:${at}:00.000Z`, shown: 'inline' });
  const [n1, n2, n3, n4] = [noteAt('n1', '00'), noteAt('n2', '05'), noteAt('n3', '10'), noteAt('n4', '15')];
  const moved = changeNotes([n3, n2, n1], { action: 'move', id: 'n3', before: 'n1' });
  const last = changeNotes(moved, { action: 'move', id: 'n2' });
  const added = changeNotes(last, { action: 'add', note: n4 });
  const putBack = changeNotes(changeNotes(added, { action: 'remove', id: 'n3' }), { action: 'put', note: n3 });
  const ids = (/** @type {readonly Note[]} */ notes) => notes.map((note) => note.id).join(' ');

  assert.deepEqual(
    { moved: ids(moved), last: ids(last), added: ids(added), putBack: ids(putBack), gone: ids(changeNotes(last, { action: 'move', id: 'n9', before: 'n1' })) },
    { moved: 'n2 n3 n1', last: 'n3 n1 n2', added: 'n4 n3 n1 n2', putBack: 'n4 n3 n1 n2', gone: 'n3 n1 n2' },
  );
});

// A change the page sends, read as it is or not at all
test('parseNoteChange_Should_ReadOnlyWellFormedChanges', () => {
  assert.deepEqual(
    [
      parseNoteChange({ action: 'add', note: older }),
      parseNoteChange({ action: 'edit', id: 'n1', text: 'new text' }),
      parseNoteChange({ action: 'edit', id: 'n1', text: 'new text', over: '2a9f', apart: { id: 'n9', at: older.at, shown: 'panel', name: 'Plan' } }),
      parseNoteChange({ action: 'edit', id: 'n1', text: 'new text', over: '2a9f', apart: { id: 'n9' } }),
      parseNoteChange({ action: 'edit', id: 'n1', text: 'new text', over: 7, apart: { id: 'n9', at: older.at, shown: 'panel' } }),
      parseNoteChange({ action: 'name', id: 'n1', name: 'Build checks' }),
      parseNoteChange({ action: 'name', id: 'n1' }),
      parseNoteChange({ action: 'remove', id: 'n1' }),
      parseNoteChange({ action: 'show', id: 'n1', shown: 'panel' }),
      parseNoteChange({ action: 'show', id: 'n1', shown: 'sideways' }),
      parseNoteChange({ action: 'put', note: older }),
      parseNoteChange({ action: 'put', note: { id: 'n1' } }),
      parseNoteChange({ action: 'add', note: { ...older, text: 42 } }),
      parseNoteChange({ action: 'edit', id: 'n1' }),
      parseNoteChange({ action: 'move', id: 'n1', before: 'n2' }),
      parseNoteChange({ action: 'move', id: 'n1' }),
      parseNoteChange({ action: 'move', before: 'n2' }),
      parseNoteChange({ action: 'drop', id: 'n1' }),
      parseNoteChange('add'),
    ],
    [
      { action: 'add', note: older },
      { action: 'edit', id: 'n1', text: 'new text' },
      { action: 'edit', id: 'n1', text: 'new text', over: '2a9f', apart: { id: 'n9', at: older.at, shown: 'panel', name: 'Plan' } },
      undefined,
      undefined,
      { action: 'name', id: 'n1', name: 'Build checks' },
      undefined,
      { action: 'remove', id: 'n1' },
      { action: 'show', id: 'n1', shown: 'panel' },
      undefined,
      { action: 'put', note: older },
      undefined,
      undefined,
      undefined,
      { action: 'move', id: 'n1', before: 'n2' },
      { action: 'move', id: 'n1' },
      undefined,
      undefined,
      undefined,
    ],
  );
});

// A session's notes are its project folder's: Claude Code's project — the folder it started in, as Claude Code names it,
// the same after a cd — and for Codex the folder it runs in, named the same way, so Claude Code and Codex in one folder
// share them; a Codex session with no folder known has none
test('notesFolderOf_Should_ShareFolder_AcrossSessionsAndAgents_AndStayAfterCd', () => {
  assert.deepEqual(
    [
      notesFolderOf({ agent: 'claude', project: 'D--dev-shop', cwd: 'D:\\dev\\shop' }),
      notesFolderOf({ agent: 'claude', project: 'D--dev-shop', cwd: 'D:\\dev\\shop\\server' }),
      notesFolderOf({ agent: 'codex', project: 'codex', cwd: 'D:\\dev\\shop' }),
      notesFolderOf({ agent: 'codex', project: 'codex', cwd: 'D:\\dev\\blog' }),
      notesFolderOf({ agent: 'codex', project: 'codex', cwd: undefined }),
    ],
    ['D--dev-shop', 'D--dev-shop', 'D--dev-shop', 'D--dev-blog', undefined],
  );
});

// A note listed by its name: its first line with words, as read — no markdown's marks: a heading's #, a list's bullet or
// number, a quote's >, emphasis, code's ticks, a link's address
test('noteTitle_Should_NameNoteByItsFirstLine_AsRead', () => {
  assert.deepEqual(
    [
      noteTitle('# Plan for the week\n- notes'),
      noteTitle('\n\n**TODO** check the `build`'),
      noteTitle('- [the spec](https://example.com/spec) first'),
      noteTitle('1. > _quoted_ idea'),
      noteTitle('   \n## \n plain text'),
    ],
    ['Plan for the week', 'TODO check the build', 'the spec first', 'quoted idea', 'plain text'],
  );
});

// A note saved to a file goes by default into the session's folder, named as the note is — its name, else its first
// line — a markdown file: what no file's name may hold left out, the folder's own separator kept; a note with no words
// is a Note.md
test('noteFilePath_Should_NameFileAsNoteIsNamed_InSessionsFolder', () => {
  /** @param {string} noteText @param {string} [name] @returns {Note} */
  const note = (noteText, name) => ({ id: 'n9', text: noteText, at: '2026-10-30T09:00:00.000Z', shown: 'panel', ...(name === undefined ? {} : { name }) });

  assert.deepEqual(
    [
      noteFilePath('D:\\dev\\shop\\', note('# Plan: Q3 / Q4?\n- one')),
      noteFilePath('/home/ann/shop', note('anything', 'Redis runbook')),
      noteFilePath('/home/ann/shop', note('', 'checklist.md')),
      noteFilePath('/home/ann/shop', note('')),
    ],
    ['D:\\dev\\shop\\Plan Q3 Q4.md', '/home/ann/shop/Redis runbook.md', '/home/ann/shop/checklist.md', '/home/ann/shop/Note.md'],
  );
});
