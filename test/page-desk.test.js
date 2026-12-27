import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, prompt, session } from '../test-support/memory-viewer.js';
import { checkout, icons } from '../test-support/sessions.js';
import { stillHeld } from '../test-support/still-held.js';

const release = {
  name: 'Release',
  folder: '/home/ann/shop',
  notes: ['Ask Ben about the clock', 'Freeze on Friday'],
  pins: ['/home/ann/shop/CHANGELOG.md'],
};
const ideas = { name: 'Ideas', folder: '/home/ann', notes: ['A dark theme'], pins: ['/home/ann/ideas.txt'] };
const knows = { sessions: [checkout, icons], desks: [release, ideas] };

/** What the page shows of the desk beside the session. @param {Awaited<ReturnType<typeof openPage>>} page */
const desk = (page) => ({ name: page.texts('.desk-label').join(), notes: page.texts('.note-row-name'), pins: page.texts('.pin-name') });

test('A session opens with its desk beside it: its name, the notes, the files pinned', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  assert.deepEqual(desk(page), { name: 'Release', notes: ['Ask Ben about the clock', 'Freeze on Friday'], pins: ['CHANGELOG.md'] });
});

test('Beside a session stand its notes, the files pinned, what is flagged in it and its prompts, in that order', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  assert.deepEqual(page.texts('.outline .outline-title > span:first-child'), ['Notes', 'Pinned', 'Bookmarks', 'My prompts']);
});

test('Another desk taken up brings its notes and files in place of the others', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');

  assert.deepEqual(desk(page), { name: 'Ideas', notes: ['A dark theme'], pins: ['ideas.txt'] });
});

test('A desk read before another was taken up, told late, does not come back', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const reads = page.viewer.asked('GET /api/desk').length;
  page.viewer.hold('GET /api/desk');
  await page.isComeBackTo();
  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');

  await page.viewer.release('GET /api/desk');

  assert.equal(page.viewer.asked('GET /api/desk').length, reads + 1, 'nothing told late');
  assert.equal(desk(page).name, 'Ideas');
});

test('A desk the viewer does not make says why, the session staying at its own', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/desk', { ok: false, error: 'exists' }, { status: 409 });
  await page.press('Release');
  await page.press('Name of a new desk');
  await page.type('Ideas');

  await page.key('Enter');

  assert.deepEqual(page.viewer.asked('POST /api/desk').map(({ body }) => body), [{ session: checkout.id, action: 'create', name: 'Ideas' }]);
  assert.deepEqual(page.texts('.desk-told'), ['That folder has a desk of this name already.']);
  assert.equal(desk(page).name, 'Release');
});

test('The page of a login in place of the answers of the viewer takes nothing from the desk', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const before = desk(page);

  page.viewer.signsOut();
  await page.isComeBackTo();

  assert.deepEqual(desk(page), before);
});

test('Notes and pins of the desk before, told late, do not come back once another is taken up', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('GET /api/notes', { times: 1 });
  page.viewer.hold('GET /api/pins', { times: 1 });
  await page.isComeBackTo();
  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');
  const taken = desk(page);

  await page.viewer.release('GET /api/notes');
  await page.viewer.release('GET /api/pins');

  const theOther = { name: 'Ideas', notes: ['A dark theme'], pins: ['ideas.txt'] };
  assert.deepEqual([taken, desk(page)], [theOther, theOther]);
});

for (const { how, times, said } of [
  { how: 'the answer lost under way', times: 1, said: [] },
  { how: 'no answer coming, told again or not', times: 2, said: ['The viewer did not answer.'] },
]) {
  test(`Another desk taken up, ${how}, stands over its own notes and files`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    page.viewer.hold('POST /api/desk', { times });

    await page.press('Release');
    await page.press('/home/ann/.desks/Ideas.json');
    await page.passes(42_000);

    assert.deepEqual(page.texts('.desk-told'), said);
    assert.deepEqual(desk(page), { name: 'Ideas', notes: ['A dark theme'], pins: ['ideas.txt'] });
  });
}

test('The notes of another desk taken up, lost on their way, stand there soon after', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('GET /api/notes', { times: 1 });

  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');
  await page.passes(22_000);

  assert.deepEqual(desk(page), { name: 'Ideas', notes: ['A dark theme'], pins: ['ideas.txt'] });
});

test('Notes and pins read before a change, told late, do not undo it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('GET /api/notes');
  page.viewer.hold('GET /api/pins');
  await page.isComeBackTo();
  await page.press('Write a note');
  await page.press('Unpin CHANGELOG.md');

  await page.viewer.release('GET /api/notes');
  await page.viewer.release('GET /api/pins');

  assert.deepEqual(desk(page), { name: 'Release', notes: ['Untitled', 'Ask Ben about the clock', 'Freeze on Friday'], pins: [] });
});

test('A file pinned is listed by the name given it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('Name CHANGELOG.md in the list');
  await page.type('What is new');
  await page.key('Enter');
  const named = desk(page).pins;
  await page.reload();

  assert.deepEqual([named, desk(page).pins], [['What is new'], ['What is new']]);
});

test('The first file pinned, picked from those in the folder of the session, makes it a desk', async (t) => {
  const page = await openPage(t, { sessions: [icons], desks: [release], files: { '/home/ann/site/logo.svg': '' } }, { at: `#/${icons.id}` });
  const before = desk(page);

  await page.press('Pin a file or folder by its path');
  await page.press('/home/ann/site/logo.svg', { in: '.pins' });
  await page.key('Enter');

  assert.deepEqual(before, { name: 'No desk yet', notes: [], pins: [] });
  assert.deepEqual(desk(page), { name: 'site', notes: [], pins: ['logo.svg'] });
});

test('A file to pin is picked from the folder of the desk, though the session runs in one under it', async (t) => {
  const page = await openPage(t, { sessions: [checkout], desks: [ideas], files: { '/home/ann/plans.txt': '' } }, { at: `#/${checkout.id}` });

  await page.press('Pin a file or folder by its path');
  await page.press('/home/ann/plans.txt', { in: '.pins' });
  await page.key('Enter');

  assert.deepEqual(desk(page).pins, ['plans.txt', 'ideas.txt']);
});

test('A file pinned to a session alone stands beside that one only, one on the desk beside every session at it', async (t) => {
  const another = session({ title: 'Write more tests', cwd: '/home/ann/shop', minutesAgo: 30 });
  const page = await openPage(t, { ...knows, sessions: [checkout, another], files: { '/home/ann/shop/todo.md': '' } }, { at: `#/${checkout.id}` });

  await page.press('Pin a file or folder by its path');
  await page.press('/home/ann/shop/todo.md', { in: '.pins' });
  await page.press('To this session');
  const own = desk(page).pins;
  await page.open(another);

  assert.deepEqual([own, desk(page).pins], [['todo.md', 'CHANGELOG.md'], ['CHANGELOG.md']]);
});

test('A path with nothing there is not pinned, and says so', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('Pin a file or folder by its path');
  await page.type('CHANGES.md');
  await page.key('Enter');

  assert.deepEqual(page.texts('.pins-told'), ['Nothing there: no file or folder.']);
  assert.deepEqual(desk(page).pins, ['CHANGELOG.md']);
});

test('A file of another computer that is away is not pinned, and says so where it was to be, once', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/pins', { ok: false, error: 'computer-away' }, { status: 502 });

  await page.press('Pin a file or folder by its path');
  await page.type('README.md');
  await page.press('To this session');

  assert.deepEqual([page.texts('.pins-told'), page.texts('.unsaved-notice'), desk(page).pins], [['The computer it is on does not answer.'], [], ['CHANGELOG.md']]);
});

test('A note put away stands under any session, over a reload too, and opens again in the session it is of, once', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  /** The session shown, the note in the side panel, and the one put away. */
  const where = () => [page.title(), page.texts('.panel-name').join(), page.texts('.doc-card').join()];
  const note = 'Ask Ben about the clock';

  await page.press(note);
  const opened = where();
  await page.key('Escape');
  await page.reload();
  await page.press(`Open ${note}`);
  const openedAgain = where();
  await page.key('Escape');
  await page.open(icons);
  await page.reload();
  const elsewhere = where();
  await page.press(`Open ${note}`);
  const itsOwn = where();
  // its notes are read anew then: it stays where it was put
  await page.key('Escape');
  await page.isComeBackTo();

  const [inPanel, underIt] = [[checkout.title, note, ''], [checkout.title, '', note]];
  assert.deepEqual([opened, openedAgain], [inPanel, inPanel]);
  assert.deepEqual([elsewhere, itsOwn, where()], [[icons.title, '', note], inPanel, underIt]);
});

for (const { where, open } of [
  { where: 'in its session', open: checkout },
  { where: 'under another session', open: icons },
]) {
  test(`A note put away and removed since the page was left goes from the dock as its card is pressed ${where}`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    await page.press('Freeze on Friday');
    await page.key('Escape');
    await page.open(open);
    await page.viewer.noteIsChangedElsewhere(checkout, { action: 'remove', id: 'Release-1' });
    await page.reload();
    const cards = page.texts('.doc-card');

    await page.press('Open Freeze on Friday');

    assert.deepEqual([cards, page.title(), page.texts('.panel-name'), page.texts('.doc-card')], [['Freeze on Friday'], checkout.title, [], []]);
  });
}

test('A note put away opens once the notes of its session are read, its card pressed before that', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.key('Escape');
  page.viewer.hold('GET /api/notes');
  await page.reload();

  await page.press('Open Freeze on Friday');
  const waiting = [page.texts('.panel-name'), page.texts('.doc-card')];
  await page.viewer.release('GET /api/notes');

  assert.deepEqual([waiting, page.texts('.panel-name')], [[[], ['Freeze on Friday']], ['Freeze on Friday']]);
});

test('A note put away opens beside the session shown, if that is at the same desk, though it was opened from another', async (t) => {
  const another = session({ title: 'Write more tests', cwd: '/home/ann/shop', minutesAgo: 30 });
  const page = await openPage(t, { ...knows, sessions: [checkout, another] }, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.key('Escape');
  await page.open(another);
  await page.reload();

  await page.press('Open Freeze on Friday');

  assert.deepEqual([page.title(), page.texts('.panel-name')], [another.title, ['Freeze on Friday']]);
});

test('With a desk there, what is written at it does not have the desk read anew', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const reads = page.viewer.asked('GET /api/desk').length;

  await page.press('Write a note');
  await page.press('Unpin CHANGELOG.md');

  assert.deepEqual([page.viewer.asked('POST /api/notes').length, page.viewer.asked('POST /api/pins').length, page.viewer.asked('GET /api/desk').length], [1, 1, reads]);
});

test('A note is saved as it is written, and listed by its first line', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('Write a note');
  await page.type('Book the room');
  await page.passes(2000);
  const written = [desk(page).notes, page.texts('.unsaved-notice')];
  await page.reload();

  assert.deepEqual([written, desk(page).notes], [[['Book the room', 'Ask Ben about the clock', 'Freeze on Friday'], []], ['Book the room', 'Ask Ben about the clock', 'Freeze on Friday']]);
});

const toBlocks = 'Edit notes as blocks, as Notion does (Milkdown)';

// Milkdown tells of a key a moment after the last one, and of nothing once the cursor is elsewhere
for (const { how, leave } of [
  { how: 'the cursor put elsewhere', leave: (/** @type {Page} */ page) => page.press('Name — its first line names the note if none') },
  { how: 'closed for good', leave: (/** @type {Page} */ page) => page.press('Close', { in: '.panel-head' }) },
  { how: 'shown as its source', leave: (/** @type {Page} */ page) => page.press('Show its markdown as typed', { in: '.file-panel' }) },
]) {
  test(`A note written in blocks has the last word written, ${how} right after it`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    await page.press('Freeze on Friday');
    await page.press(toBlocks, { in: '.file-panel' });
    await page.press('Freeze on Friday', { in: '.note-panel' });

    await page.type('Tell Ann. ');
    await leave(page);
    await page.passes(2000);
    await page.reload();

    assert.deepEqual(desk(page).notes, ['Ask Ben about the clock', 'Tell Ann. Freeze on Friday']);
  });
}

test('The page closed right after a key in a note written in blocks, its user is asked, and no more once the note is saved', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.press(toBlocks, { in: '.file-panel' });
  await page.press('Freeze on Friday', { in: '.note-panel' });
  const read = await page.isAskedBeforeClosing();

  await page.type('Tell Ann. ');
  const written = await page.isAskedBeforeClosing();
  await page.passes(2000);

  assert.deepEqual([read, written, await page.isAskedBeforeClosing()], [false, true, false]);
});

// A page stays open for days, and many a session is looked at
test('Nothing that stood beside a session is held once the session is left', async (t) => {
  const page = await openPage(t, knows, {});
  /** @type {WeakRef<object>[]} */
  const left = [];
  const visit = async (/** @type {import('../test-support/memory-viewer.js').Session} */ session) => {
    await page.open(session);
    const notes = document.querySelector('.outline .notes');
    assert.ok(notes !== null);
    left.push(new WeakRef(notes));
  };
  for (const session of [checkout, icons, checkout]) await visit(session);

  await page.open(icons);
  await page.passes(3000);

  assert.equal(await stillHeld(left), 0);
});

/** @typedef {Awaited<ReturnType<typeof openPage>>} Page */
/** @typedef {Page['viewer']} Viewer */
/**
 * The next change of the notes lost under way, as a phone loses what its page asks with the browser put away: it never
 * reaches the viewer, and neither ends nor fails.
 * @param {Viewer} viewer
 */
const losesNextNote = (viewer) => {
  viewer.answers('POST /api/notes', undefined, { times: 1 });
  viewer.hold('POST /api/notes', { times: 1 });
};

/** @type {readonly [string, (viewer: Viewer) => unknown][]} */
const unheard = [
  ['with the viewer out of reach', (viewer) => viewer.leaves()],
  ['the first request of it lost under way', losesNextNote],
];
for (const [how, becomes] of unheard) {
  test(`A note written ${how} stays as it is written, and is with the viewer once that answers`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    const written = ['Book the room', 'Ask Ben about the clock', 'Freeze on Friday'];

    await becomes(page.viewer);
    await page.press('Write a note');
    await page.passes(25_000);
    await page.type('Book the room');
    await page.passes(5000);
    const meanwhile = desk(page).notes;
    await page.open(icons);
    await page.open(checkout);
    const openedAgain = desk(page).notes;
    await page.viewer.comesBack();
    await page.reload();

    assert.deepEqual([meanwhile, openedAgain, desk(page).notes], [written, written, written]);
  });
}

// An agent writes of a file by its path from the home folder, the page opens it by that, and the viewer pins it by its whole one
test('A file opened by its path from the home folder is shown to be pinned in the side panel, and is unpinned there', async (t) => {
  const plan = session({ title: 'Plan it', cwd: '/home/ann/shop', minutesAgo: 1, said: [prompt('Plan it'), answer('It is all in ~/plans/release.md now.')] });
  const page = await openPage(t, { sessions: [plan], desks: [release], files: { '/home/ann/plans/release.md': 'Freeze on Friday' } }, { at: `#/${plan.id}` });
  await page.press('~/plans/release.md');

  await page.press('Pin the file release.md beside the session, in its outline');
  await page.press('To the desk');
  const pinned = desk(page).pins;
  await page.press('Unpin the file release.md — pinned to the desk');

  assert.deepEqual([pinned, desk(page).pins], [['release.md', 'CHANGELOG.md'], ['CHANGELOG.md']]);
});

/** The files of the desks. */
const [atRelease, atIdeas] = ['/home/ann/shop/.desks/Release.json', '/home/ann/.desks/Ideas.json'];
const hasLeft = 'What you wrote is on the desk “Release”, which this session has left.';

// From another device, or another session of the folder, another desk is taken up meanwhile, with the same file pinned
test('What was changed at a desk out of reach is changed there, though its session is at another one by then', async (t) => {
  const page = await openPage(t, { ...knows, desks: [release, { ...ideas, pins: ['/home/ann/ideas.txt', '/home/ann/shop/CHANGELOG.md'] }] }, { at: `#/${checkout.id}` });
  await page.viewer.leaves();
  await page.press('Write a note');
  await page.type('Book the room');
  await page.passes(2000);
  await page.press('Unpin CHANGELOG.md');
  await page.viewer.deskIsTakenUpElsewhere(checkout, atIdeas);

  await page.viewer.comesBack();
  assert.deepEqual(desk(page), { name: 'Ideas', notes: ['A dark theme'], pins: ['ideas.txt', 'CHANGELOG.md'] });
  assert.deepEqual(page.texts('.unsaved-notice'), [hasLeft]);

  await page.press('Ideas');
  await page.press(atRelease);
  assert.deepEqual(desk(page), { name: 'Release', notes: ['Book the room', 'Ask Ben about the clock', 'Freeze on Friday'], pins: [] });
});

// The answer to the first words brings the notes of the other desk, and the note goes from the page with the last ones unsaved
for (const { where, opens, note } of [
  { where: 'beside the session', opens: 'Show the note in full here', note: '.note' },
  { where: 'in the side panel', opens: 'Freeze on Friday', note: '.note-panel' },
]) {
  test(`All that is typed in a note ${where} is in it, though its session is at another desk by the time the viewer hears of it`, async (t) => {
    const page = await openPage(t, { ...knows, desks: [{ ...release, notes: ['Freeze on Friday'] }, ideas] }, { at: `#/${checkout.id}` });
    await page.press(opens);
    await page.press('Freeze on Friday', { in: note });
    await page.viewer.deskIsTakenUpElsewhere(checkout, atIdeas);
    page.viewer.hold('POST /api/notes', { times: 1 });
    await page.type('Tell Ann. ');
    await page.passes(2000);
    await page.type('And Ben. ');

    await page.viewer.release('POST /api/notes');
    assert.deepEqual([desk(page), page.texts(note)], [{ name: 'Ideas', notes: ['A dark theme'], pins: ['ideas.txt'] }, []]);

    await page.press('Ideas');
    await page.press(atRelease);
    assert.deepEqual([...desk(page).notes, ...page.texts('.note .cm-content')], ['Tell Ann. And Ben.']);
  });
}

const isUnsaved = 'What was changed at this desk is not saved yet. Try again once it is.';

test('Another desk is taken up only once the viewer has the note written at this one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  losesNextNote(page.viewer);
  await page.press('Write a note');
  await page.type('Book the room');
  await page.passes(2000);

  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');
  await page.passes(25_000);
  assert.deepEqual([page.texts('.desk-told'), desk(page).name], [[isUnsaved], 'Release']);

  await page.press('/home/ann/.desks/Ideas.json');
  const taken = desk(page);
  await page.press('Ideas');
  await page.press('/home/ann/shop/.desks/Release.json');
  assert.deepEqual([taken.name, taken.notes], ['Ideas', ['A dark theme']]);
  assert.deepEqual(desk(page).notes, ['Book the room', 'Ask Ben about the clock', 'Freeze on Friday']);
});

/** The viewer fails at a request, as at a desk whose file a merge has left its marks in. @param {Viewer} viewer @param {string} request */
const failsAt = (viewer, request) => viewer.answers(request, undefined, { status: 500 });
/** It answers again by itself. @param {Viewer} viewer @param {string} request */
const isMendedAt = (viewer, request) => viewer.answers(request, undefined, { times: 0 });
const cannotWrite = 'Not saved yet: the viewer cannot write it, its log says why';

test('Words the viewer cannot write are said to wait for that, not for its answer, and are saved once it can', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  failsAt(page.viewer, 'POST /api/notes');
  await page.press('Write a note');
  await page.type('Book the room');
  await page.passes(60_000);
  const waiting = [desk(page).notes, page.texts('.unsaved-notice')];

  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');
  const kept = [desk(page).name, page.texts('.desk-told')];
  isMendedAt(page.viewer, 'POST /api/notes');
  await page.passes(31_000);
  const saved = page.texts('.unsaved-notice');
  await page.press('/home/ann/.desks/Ideas.json');

  assert.deepEqual(waiting, [['Book the room', 'Ask Ben about the clock', 'Freeze on Friday'], [cannotWrite]]);
  assert.deepEqual([kept, saved, desk(page).name], [['Release', [isUnsaved]], [], 'Ideas']);
});

// It answers with 200, and in JSON, as the viewer does
test('What a login answers in the place of the viewer saves no note, and takes none away', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  for (const request of ['GET /api/desk', 'GET /api/notes', 'POST /api/notes', 'GET /api/pins', 'POST /api/pins']) page.viewer.answers(request, { error: 'login' });
  await page.press('Write a note');
  await page.type('Book the room');
  await page.passes(2000);
  await page.press('Unpin CHANGELOG.md');
  await page.isComeBackTo();
  const meanwhile = [desk(page), page.texts('.unsaved-notice')];

  for (const request of ['GET /api/desk', 'GET /api/notes', 'POST /api/notes', 'GET /api/pins', 'POST /api/pins']) isMendedAt(page.viewer, request);
  await page.passes(31_000);
  const saved = page.texts('.unsaved-notice');
  await page.reload();

  const changed = { name: 'Release', notes: ['Book the room', 'Ask Ben about the clock', 'Freeze on Friday'], pins: [] };
  assert.deepEqual([meanwhile, saved, desk(page)], [[changed, ['Not saved yet: the viewer does not answer']], [], changed]);
});

test('Another desk is taken up only once the viewer has what was unpinned from this one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  failsAt(page.viewer, 'POST /api/pins');
  await page.press('Unpin CHANGELOG.md');

  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');
  const unsaved = [page.texts('.desk-told'), desk(page).name];
  isMendedAt(page.viewer, 'POST /api/pins');
  await page.press('/home/ann/.desks/Ideas.json');
  const taken = desk(page).name;
  await page.press('Ideas');
  await page.press('/home/ann/shop/.desks/Release.json');

  assert.deepEqual([unsaved, taken, desk(page).name, desk(page).pins], [[[isUnsaved], 'Release'], 'Ideas', 'Release', []]);
});

test('Out of reach first, and then failing, the viewer is said to do the one and then the other', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.viewer.leaves();
  await page.press('Write a note');
  const away = page.texts('.unsaved-notice');
  failsAt(page.viewer, 'POST /api/notes');

  await page.viewer.comesBack();

  assert.deepEqual([away, page.texts('.unsaved-notice')], [['Not saved yet: the viewer does not answer'], [cannotWrite]]);
});

test('A desk the viewer cannot take up, or put a note on, is said to be that', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  failsAt(page.viewer, 'POST /api/desk');
  failsAt(page.viewer, 'POST /api/notes/move');

  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');
  await page.press('Freeze on Friday');
  await page.press('Move the note to another desk');
  await page.press('/home/ann/.desks/Ideas.json', { in: '.note-desks' });

  const cannot = 'The viewer could not do it: its log says why.';
  assert.deepEqual([page.texts('.desk-told'), page.texts('.note-desk-told')], [[cannot], [cannot]]);
});

test('A note is moved to another desk only once what was written in it is saved', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  failsAt(page.viewer, 'POST /api/notes');
  await page.press('Freeze on Friday');
  await page.press('Freeze on Friday', { in: '.note-panel' });
  await page.type('Tell Ann. ');

  await page.press('Move the note to another desk');
  await page.press('/home/ann/.desks/Ideas.json', { in: '.note-desks' });

  assert.deepEqual([page.texts('.note-desk-told'), page.viewer.asked('POST /api/notes/move')], [['What was written in it is not saved yet. Try again once it is.'], []]);
});

// The panel goes on showing a note as its session is left
test('Words written in the side panel are in the note beside the session too, though it was left and come back to', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.open(icons);
  await page.open(checkout);

  await page.press('Freeze on Friday', { in: '.note-panel' });
  await page.type('Tell Ann. ');
  await page.passes(2000);

  assert.deepEqual(desk(page).notes, ['Ask Ben about the clock', 'Tell Ann.']);
});

// It stands on the screen all the same: what its reader does with it there has to show
for (const { how, act } of [
  { how: 'removed', act: ['Remove the note', 'Remove the note'] },
  { how: 'moved to another desk', act: ['Move the note to another desk', '/home/ann/.desks/Ideas.json'] },
]) {
  test(`A note ${how} in the side panel once its session was left is gone from there`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    await page.press('Freeze on Friday');
    await page.open(icons);

    for (const name of act) await page.press(name, { in: '.file-panel' });

    assert.deepEqual([page.title(), page.texts('.panel-name'), page.texts('.doc-card')], [icons.title, [], []]);
  });
}

test('A note in the side panel shows what becomes of it on another device, though its session was left and come back to', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.open(icons);
  await page.open(checkout);

  await page.viewer.noteIsChangedElsewhere(checkout, { action: 'edit', id: 'Release-1', text: 'Freeze on Monday' });
  await page.isComeBackTo();
  const written = [page.texts('.panel-name'), page.texts('.note-panel .cm-content')];
  await page.viewer.noteIsChangedElsewhere(checkout, { action: 'remove', id: 'Release-1' });
  await page.isComeBackTo();

  assert.deepEqual([written, page.texts('.panel-name')], [[['Freeze on Monday'], ['Freeze on Monday']], []]);
});

// So many documents and more are kept, and the note is none of them any more; Back leads to it still
test('A note gone back to past eight files has what was written in it on another device meanwhile', async (t) => {
  const chapters = [1, 2, 3, 4, 5, 6, 7, 8];
  const link = (/** @type {number} */ at) => `Go on to [chapter ${at}](/home/ann/shop/${at}.md)`;
  const files = Object.fromEntries(chapters.map((at) => [`/home/ann/shop/${at}.md`, link(at + 1)]));
  const page = await openPage(t, { sessions: [checkout], desks: [{ ...release, notes: [link(1)] }], files }, { at: `#/${checkout.id}` });
  await page.press('Go on to chapter 1');
  await page.follow('chapter 1', { in: '.file-panel' });
  for (const at of chapters.slice(1)) await page.press(`chapter ${at}`, { in: '.panel-body' });

  await page.viewer.noteIsChangedElsewhere(checkout, { action: 'edit', id: 'Release-0', text: 'Freeze on Monday' });
  await page.isComeBackTo();
  for (const _chapter of chapters) await page.press(page.texts('.panel-back').join());

  assert.deepEqual([page.texts('.panel-name'), page.texts('.note-panel .cm-content')], [['Freeze on Monday'], ['Freeze on Monday']]);
});

for (const [notes, editor] of [['live', 'a live preview'], ['blocks', 'blocks']]) {
  for (const { how, opens, goes } of [
    { how: 'closed for good', opens: 'Freeze on Friday', goes: (/** @type {Page} */ page) => page.press('Close', { in: '.panel-head' }) },
    { how: 'opened once more, the older one', opens: 'Freeze on Friday', goes: (/** @type {Page} */ page) => page.press('Freeze on Friday', { in: '.outline' }) },
    { how: 'left with its session, shown in full there,', opens: 'Show the note in full here', goes: (/** @type {Page} */ page) => page.open(icons) },
  ]) {
    test(`The editor of a note ${how} goes from the page, ${editor}`, async (t) => {
      const kept = { localStorage: { 'viewer.notes': notes ?? '' } };
      const page = await openPage(t, { sessions: [checkout, icons], desks: [{ ...release, notes: ['Freeze on Friday'] }] }, { at: `#/${checkout.id}`, kept });
      const before = page.editors();
      await page.press(opens);
      const opened = page.editors() - before;

      await goes(page);

      assert.ok(opened > 0);
      assert.equal(page.editors() - before, how.startsWith('opened') ? opened : 0);
    });
  }
}

test('Notes put away leave the dock as they are removed on another device, not only the one opened last', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  for (const note of release.notes) await page.press(note, { in: '.outline' });
  await page.key('Escape');
  const cards = page.texts('.doc-card');

  for (const id of ['Release-0', 'Release-1']) await page.viewer.noteIsChangedElsewhere(checkout, { action: 'remove', id });
  await page.isComeBackTo();

  assert.deepEqual([cards, page.texts('.doc-card')], [['Freeze on Friday', 'Ask Ben about the clock'], []]);
});

// Neither text takes the place of the other: whoever wrote it would not know
for (const { how, change, others } of /** @type {const} */ ([
  { how: 'written on', change: { action: 'edit', id: 'Release-1', text: 'Freeze on Monday' }, others: ['Ask Ben about the clock', 'Freeze on Monday'] },
  { how: 'removed', change: { action: 'remove', id: 'Release-1' }, others: ['Ask Ben about the clock'] },
])) {
  test(`Words written out of reach in a note ${how} meanwhile on another device are a note of their own, which the page says`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    await page.press('Freeze on Friday');
    await page.press('Freeze on Friday', { in: '.note-panel' });
    await page.viewer.leaves();
    await page.type('Tell Ann. ');
    await page.passes(2000);
    await page.type('And Ben. ');
    await page.passes(2000);
    await page.viewer.noteIsChangedElsewhere(checkout, change);

    await page.viewer.comesBack();

    // listed by its first line, the words typed over it
    assert.deepEqual(desk(page).notes, ['Tell Ann. And Ben.', ...others]);
    assert.deepEqual(page.texts('.unsaved-notice'), ['The note was changed meanwhile: what you wrote is a note of its own.']);
  });
}

// What is typed is saved a second later: once the note is gone from the desk, it would be words of a note that is not there
for (const { how, shows, note, act, here, there, comesBack = false } of [
  { how: 'removed beside the session', shows: 'Show the note in full here', note: '.note', act: ['Remove the note', 'Remove the note'], here: [], there: ['A dark theme'] },
  { how: 'removed in the side panel', shows: 'Freeze on Friday', note: '.note-panel', act: ['Remove the note', 'Remove the note'], here: [], there: ['A dark theme'] },
  { how: 'moved to another desk', shows: 'Freeze on Friday', note: '.note-panel', act: ['Move the note to another desk', '/home/ann/.desks/Ideas.json'], here: [], there: ['Tell Ann.', 'A dark theme'] },
  { how: 'left at its desk', shows: 'Freeze on Friday', note: '.note-panel', act: ['Release', '/home/ann/.desks/Ideas.json'], here: ['Tell Ann.'], there: ['A dark theme'] },
  { how: 'left at its desk, its session come back to since it was opened,', shows: 'Freeze on Friday', note: '.note-panel', comesBack: true, act: ['Release', '/home/ann/.desks/Ideas.json'], here: ['Tell Ann.'], there: ['A dark theme'] },
  { how: 'left at its desk, shown in full there,', shows: 'Show the note in full here', note: '.note', act: ['Release', '/home/ann/.desks/Ideas.json'], here: ['Tell Ann.'], there: ['A dark theme'] },
]) {
  test(`A note ${how} right after its last change has that change, and nothing of it is left behind`, async (t) => {
    const page = await openPage(t, { sessions: [checkout, icons], desks: [{ ...release, notes: ['Freeze on Friday'] }, ideas] }, { at: `#/${checkout.id}` });
    /** The notes at a desk, taken up for that: those listed, and those in full. @param {string} name @param {string} folder */
    const notesAt = async (name, folder) => {
      if (desk(page).name !== name) {
        await page.press(desk(page).name);
        await page.press(`${folder}/.desks/${name}.json`);
      }
      return [...desk(page).notes, ...page.texts('.note .cm-content')];
    };
    await page.press(shows);
    if (comesBack) for (const session of [icons, checkout]) await page.open(session);
    await page.press('Freeze on Friday', { in: note });
    await page.type('Tell Ann. ');
    await page.passes(2000);
    await page.press('Undo');
    await page.passes(2000);
    // the cursor goes elsewhere: the note is not left once more as its button is pressed
    await page.press("Search the sessions by title, folder or the start of a session's id");
    await page.press('Redo');

    for (const name of act) await page.press(name);
    await page.passes(2000);
    const said = page.texts('.unsaved-notice');
    await page.reload();

    assert.deepEqual([said, await notesAt('Ideas', '/home/ann'), await notesAt('Release', '/home/ann/shop')], [[], there, here]);
  });
}

test('A note named in the side panel is listed by that name, and removed there leaves the list and the panel', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('Freeze on Friday');
  await page.press('Name — its first line names the note if none');
  await page.type('!');
  await page.key('Enter');
  const named = [desk(page).notes, page.texts('.panel-name')];
  await page.press('Remove the note');
  await page.press('Remove the note');

  assert.deepEqual(named, [['Ask Ben about the clock', 'Freeze on Friday!'], ['Freeze on Friday!']]);
  assert.deepEqual([desk(page).notes, page.texts('.panel-name')], [['Ask Ben about the clock'], []]);
});

test('A note named keeps what was written in it on another device meanwhile', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.viewer.noteIsChangedElsewhere(checkout, { action: 'edit', id: 'Release-1', text: 'Freeze on Friday, says Ann' });

  await page.press('Name — its first line names the note if none');
  await page.type('!');
  await page.key('Enter');
  await page.reload();
  await page.press('Freeze on Friday!');

  assert.deepEqual(page.texts('.note-panel .cm-content'), ['Freeze on Friday, says Ann']);
});

test('A note shown in full stands so beside the session, over a reload too, and is removed there', async (t) => {
  const page = await openPage(t, { sessions: [checkout], desks: [{ ...release, notes: ['Freeze on Friday'] }] }, { at: `#/${checkout.id}` });
  /** The notes listed by their names, and those in full. */
  const notes = () => [desk(page).notes, page.texts('.note .cm-content')];

  await page.press('Show the note in full here');
  const inFull = notes();
  await page.reload();
  const reloaded = notes();
  await page.press('Remove the note');
  await page.press('Remove the note');

  assert.deepEqual([inFull, reloaded, notes()], [[[], ['Freeze on Friday']], [[], ['Freeze on Friday']], [[], []]]);
});

test('A note moved to another desk leaves this one, and stands on that one, to be moved back', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  /** The desks the note open can be moved to. */
  const offered = async () => {
    await page.press('Move the note to another desk');
    return page.texts('.note-desk-name');
  };

  await page.press('Freeze on Friday');
  const others = await offered();
  await page.press('/home/ann/.desks/Ideas.json', { in: '.note-desks' });
  const left = [desk(page).notes, page.texts('.panel-name')];
  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');
  const there = desk(page).notes;
  await page.press('Freeze on Friday');

  assert.deepEqual([left, there], [[['Ask Ben about the clock'], []], ['Freeze on Friday', 'A dark theme']]);
  assert.deepEqual([others, await offered()], [['Ideas'], ['Release']]);
});

test('A note the viewer does not move stays on its desk, and says so', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/notes/move', undefined, { status: 404 });

  await page.press('Freeze on Friday');
  await page.press('Move the note to another desk');
  await page.press('/home/ann/.desks/Ideas.json', { in: '.note-desks' });

  assert.deepEqual(page.texts('.note-desk-told'), ['The note was not moved: that desk may be gone.']);
  assert.deepEqual(desk(page).notes, ['Ask Ben about the clock', 'Freeze on Friday']);
});

test('A note moved to another desk, the answer lost under way, leaves its panel; one that did not go stays, and says so', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const shows = () => [desk(page).notes, page.texts('.panel-name'), page.texts('.note-desk-told')];
  const move = async () => {
    await page.press('Move the note to another desk');
    await page.press('/home/ann/.desks/Ideas.json', { in: '.note-desks' });
    await page.passes(21_000);
  };
  page.viewer.answers('POST /api/notes/move', undefined, { times: 1 });
  page.viewer.hold('POST /api/notes/move');
  await page.press('Freeze on Friday');

  await move();
  const stays = shows();
  await page.press('Move the note to another desk');
  await move();

  assert.deepEqual(stays, [['Ask Ben about the clock', 'Freeze on Friday'], ['Freeze on Friday'], ['The viewer did not answer.']]);
  assert.deepEqual(shows(), [['Ask Ben about the clock'], [], []]);
});

test('A change of the notes is undone from their history, whichever of the readings of it is answered last', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.press('Remove the note');
  await page.press('Remove the note');

  await page.press("The notes' changes");
  const steps = () => page.texts('.notes-step-head > span');
  const removed = steps();
  // asked for as the change shows, and again once the viewer has made it
  page.viewer.hold('GET /api/notes/history', { times: 1 });
  await page.press('Undo it');
  await page.viewer.release('GET /api/notes/history');

  assert.deepEqual([removed, steps()], [['Removed', 'Freeze on Friday'], ['Put back', 'Freeze on Friday', 'Removed', 'Freeze on Friday']]);
  assert.deepEqual(desk(page).notes.toSorted(), ['Ask Ben about the clock', 'Freeze on Friday']);
});

test('A change undone from the history of the notes is listed there, though their session was left', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.press('Remove the note');
  await page.press('Remove the note');
  await page.press("The notes' changes");
  await page.open(icons);

  await page.press('Undo it');

  assert.deepEqual(page.texts('.notes-step-what'), ['Put back', 'Removed']);
});

test('The history of the notes is read once as a change of them shows and once as the viewer has it, however often its session was opened, and not for another session', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press("The notes' changes");
  for (const session of [icons, checkout, icons, checkout, icons]) await page.open(session);
  /** How often it is read for a note shown another way. @param {string} note */
  const readingsFor = async (note) => {
    const before = page.viewer.asked('GET /api/notes/history').length;
    await page.press('Show the note in full here', { in: `[data-id="${note}"]` });
    return page.viewer.asked('GET /api/notes/history').length - before;
  };

  const elsewhere = await readingsFor('Ideas-0');
  await page.open(checkout);

  assert.deepEqual([elsewhere, await readingsFor('Release-0')], [0, 2]);
});

/** Which editor the notes stand in: those beside the session, and the one in the side panel. @param {Awaited<ReturnType<typeof openPage>>} page */
const editors = (page) => ['.outline', '.file-panel'].map((place) => ({ live: page.texts(`${place} .cm-editor`).length, blocks: page.texts(`${place} .milkdown`).length }));

test('The other editor of the notes takes its place in the notes beside the session and in the side panel', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Show the note in full here', { in: '[data-id="Release-0"]' });
  await page.press('Freeze on Friday');
  const before = editors(page);

  await page.press(toBlocks, { in: '.file-panel' });

  const [live, blocks] = [{ live: 1, blocks: 0 }, { live: 0, blocks: 1 }];
  assert.deepEqual([before, editors(page)], [[live, live], [blocks, blocks]]);
});

test('The source of a note is shown in the one editor that has it, whichever is chosen for the notes', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.press(toBlocks, { in: '.file-panel' });

  await page.press('Show its markdown as typed', { in: '.file-panel' });

  assert.deepEqual(editors(page)[1], { live: 1, blocks: 0 });
});

test('The other editor of the notes takes its place over a note in the side panel, though its session was left', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.open(icons);

  await page.press(toBlocks, { in: '.file-panel' });

  assert.deepEqual(editors(page)[1], { live: 0, blocks: 1 });
});

test('The other editor of the notes takes its place in a markdown file being edited too, the words in it kept', async (t) => {
  const page = await openPage(t, { ...knows, files: { '/home/ann/shop/README.md': 'A shop.' } }, { at: `#/${checkout.id}` });
  await page.press("The project's files");
  await page.press('README.md');
  await page.press('Edit the file here');
  const before = editors(page)[1];

  await page.press(toBlocks, { in: '.session-head' });

  assert.deepEqual([before, editors(page)[1]], [{ live: 1, blocks: 0 }, { live: 0, blocks: 1 }]);
  assert.deepEqual(page.texts('.file-panel .milkdown p'), ['A shop.']);
});

test("A note is saved to a file in the session's folder, named as the note is; one there is replaced once its user says so", async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.press('Save the note to a file');
  /** What the page says of it, each time. @type {string[]} */
  const says = [];

  for (const button of ['Save', 'Save', 'Replace it']) {
    await page.press(button);
    says.push(page.texts('.note-file-told').join());
  }
  await page.press("The project's files");
  await page.press('Freeze on Friday.md');

  const saved = 'Saved to /home/ann/shop/Freeze on Friday.md';
  assert.deepEqual(says, [saved, 'A file is there already. Replace it', saved]);
  assert.deepEqual(page.texts('.panel-body'), ['Freeze on Friday']);
});

/** A page with a note open that has links in it, in full beside the session or in the side panel. @param {import('node:test').TestContext} t @param {string} how */
async function openNoteWithLinks(t, how) {
  const links = 'Links\n\nSee /home/ann/shop/README.md, [the plan](/home/ann/shop/PLAN.md), [the docs](https://example.com/docs), <mailto:ben@example.com> and [the script](javascript:run)';
  const files = { '/home/ann/shop/README.md': 'A shop.', '/home/ann/shop/PLAN.md': 'Freeze on Friday.', '/home/ann/shop/CHANGELOG.md': 'Faster checkout.' };
  const page = await openPage(t, { sessions: [checkout], desks: [{ ...release, notes: [links] }], files }, { at: `#/${checkout.id}` });
  // what the side panel shows already is no way back from a link beside the session
  await page.press('CHANGELOG.md');
  await page.press(how);
  return page;
}

for (const { where, how, place, wayBack } of [
  { where: 'beside the session', how: 'Show the note in full here', place: '.outline', wayBack: [] },
  { where: 'in the side panel', how: 'Links', place: '.file-panel', wayBack: ['← Links'] },
]) {
  for (const { named, link, says } of [
    { named: 'by its path', link: '/home/ann/shop/README.md', says: 'A shop.' },
    { named: 'by a link', link: 'the plan', says: 'Freeze on Friday.' },
  ]) {
    test(`A file named ${named} in a note ${where} opens in the side panel by Ctrl+click, ${wayBack.length === 0 ? 'nothing behind it' : 'the note a step back'}`, async (t) => {
      const page = await openNoteWithLinks(t, how);

      await page.follow(link, { in: place });

      assert.deepEqual([page.texts('.panel-body'), page.texts('.panel-back')], [[says], wayBack]);
    });
  }
}

test('A link in a note opens by Ctrl+click in a tab of its own if it is to a page or a letter, and nowhere else', async (t) => {
  const page = await openNoteWithLinks(t, 'Show the note in full here');

  for (const link of ['the docs', 'mailto:ben@example.com', 'the script']) await page.follow(link, { in: '.outline' });

  assert.deepEqual([page.openedBeside(), page.texts('.panel-name')], [['https://example.com/docs', 'mailto:ben@example.com'], ['CHANGELOG.md']]);
});

test('A file pinned opens in the side panel, a folder pinned with what is in it', async (t) => {
  const pins = ['/home/ann/shop/CHANGELOG.md', '/home/ann/shop/src/'];
  const files = { '/home/ann/shop/CHANGELOG.md': 'Faster checkout.', '/home/ann/shop/src/clock.ts': '' };
  const page = await openPage(t, { sessions: [checkout], desks: [{ ...release, pins }], files }, { at: `#/${checkout.id}` });

  await page.press('CHANGELOG.md');
  const file = page.texts('.panel-body');
  await page.press('src');

  assert.deepEqual([file, page.texts('.project-entry')], [['Faster checkout.'], ['clock.ts']]);
});
