import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, prompt, session } from '../test-support/memory-viewer.js';
import { atIdeas, atRelease, desk, failsAt, ideas, isMendedAt, knows, losesNextNote, release } from '../test-support/desks.js';
import { checkout, icons } from '../test-support/sessions.js';
import { stillHeld } from '../test-support/still-held.js';

/** @typedef {import('../test-support/desks.js').Page} Page */
/** @typedef {import('../test-support/desks.js').Viewer} Viewer */

test('A session opens with its desk beside it: its name, the notes, the files pinned', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  assert.deepEqual(desk(page), { name: 'Release', notes: ['Ask Ben about the clock', 'Freeze on Friday'], pins: ['CHANGELOG.md'] });
});

test('A session opened asks for its desk once, though the notes of that are there before its name', async (t) => {
  const page = await openPage(t, knows, {});
  page.viewer.hold('GET /api/desk');
  await page.open(checkout);
  const before = desk(page);

  await page.viewer.release('GET /api/desk');

  assert.deepEqual([before.notes, desk(page).name, page.viewer.asked('GET /api/desk').length], [['Ask Ben about the clock', 'Freeze on Friday'], 'Release', 1]);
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

// Whatever the viewer answers of the notes or of the pins names the desk
for (const { how, hears } of [
  { how: 'a file is unpinned', hears: (/** @type {Page} */ page) => page.press('Unpin CHANGELOG.md') },
  {
    how: 'a note cannot be written at the one before',
    hears: async (/** @type {Page} */ page) => {
      await page.viewer.breaksDesk('Release');
      await page.press('Write a note');
    },
  },
  {
    how: 'its notes come that were lost on their way',
    hears: async (/** @type {Page} */ page) => {
      await page.passes(22_000);
    },
  },
]) {
  test(`Another desk taken up elsewhere is there whole as soon as ${how}: its name, its notes and its files`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    page.viewer.hold('GET /api/notes', { times: 1 });
    await page.isComeBackTo();
    await page.viewer.deskIsTakenUpElsewhere(checkout, atIdeas);

    await hears(page);

    assert.deepEqual(desk(page), { name: 'Ideas', notes: ['A dark theme'], pins: ['ideas.txt'] });
  });
}

test('Of another desk taken up elsewhere the notes are read once as its files say so, and those not again, though its name comes late', async (t) => {
  const pins = ['/home/ann/shop/CHANGELOG.md', '/home/ann/shop/todo.md'];
  const page = await openPage(t, { ...knows, desks: [{ ...release, pins }, ideas] }, { at: `#/${checkout.id}` });
  const asked = () => ['GET /api/notes', 'GET /api/pins'].map((request) => page.viewer.asked(request).length);
  await page.viewer.deskIsTakenUpElsewhere(checkout, atIdeas);
  page.viewer.hold('GET /api/desk');
  page.viewer.hold('GET /api/notes');
  const [notesBefore = 0, pinsBefore = 0] = asked();

  await page.press('Unpin CHANGELOG.md');
  await page.viewer.release('GET /api/notes');
  await page.press('Unpin ideas.txt');
  await page.viewer.release('GET /api/desk');

  assert.deepEqual([asked(), desk(page)], [[notesBefore + 1, pinsBefore], { name: 'Ideas', notes: ['A dark theme'], pins: [] }]);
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

test('A note written as soon as another desk is taken up is on that one, though the notes of that are not there yet', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Release');
  page.viewer.hold('GET /api/notes');
  await page.press(atIdeas);

  await page.press('Write a note');
  await page.type('Count the icons');
  await page.passes(2000);
  await page.viewer.release('GET /api/notes');

  assert.deepEqual([desk(page).notes, page.texts('.panel-name'), page.texts('.unsaved-notice')], [['Count the icons', 'A dark theme'], ['Count the icons'], []]);
});

test('A note of the desk before opens no more once another one is taken up, though it stands there until the notes of that have come', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('GET /api/notes');
  await page.press('Release');
  await page.press(atIdeas);

  await page.press('Freeze on Friday');
  const opened = page.texts('.panel-name');
  await page.viewer.release('GET /api/notes');

  assert.deepEqual([opened, page.texts('.panel-name'), desk(page).notes], [[], [], ['A dark theme']]);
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

test('With a desk there, what is written at it does not have the desk read anew', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const reads = page.viewer.asked('GET /api/desk').length;

  await page.press('Write a note');
  await page.press('Unpin CHANGELOG.md');

  assert.deepEqual([page.viewer.asked('POST /api/notes').length, page.viewer.asked('POST /api/pins').length, page.viewer.asked('GET /api/desk').length], [1, 1, reads]);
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

// Told later, it would be made at a desk that the session has left, and its reader be told so
test('What was changed at a desk is told before another one is taken up', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('POST /api/notes');
  await page.press('Write a note');
  await page.press('Release');
  await page.press(atIdeas);
  const meanwhile = page.viewer.asked('POST /api/desk').length;

  await page.viewer.release('POST /api/notes');

  assert.deepEqual([meanwhile, desk(page).name], [0, 'Ideas']);
});

const cannotWrite = 'Not saved yet: the viewer cannot write it, its log says why';

test('Words the viewer cannot write are said to wait for that, not for its answer, and are saved once it can', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  failsAt(page.viewer, 'POST /api/notes');
  await page.press('Write a note');
  await page.type('Book the room');
  await page.passes(60_000);
  const waiting = [desk(page).notes, page.texts('.unsaved-notice')];

  isMendedAt(page.viewer, 'POST /api/notes');
  await page.passes(31_000);

  assert.deepEqual(waiting, [['Book the room', 'Ask Ben about the clock', 'Freeze on Friday'], [cannotWrite]]);
  assert.deepEqual([desk(page).notes, page.texts('.unsaved-notice')], [waiting[0], []]);
});

for (const { how, becomes, answers, says } of [
  {
    how: 'the viewer cannot write',
    becomes: (/** @type {Viewer} */ viewer) => ['POST /api/notes', 'POST /api/pins'].forEach((request) => failsAt(viewer, request)),
    answers: (/** @type {Viewer} */ viewer) => ['POST /api/notes', 'POST /api/pins'].forEach((request) => isMendedAt(viewer, request)),
    says: [cannotWrite],
  },
  { how: 'was lost under way', becomes: losesNextNote, answers: () => undefined, says: ['Not saved yet: the viewer does not answer'] },
]) {
  test(`What was changed at a desk and ${how} keeps nobody from another one, and is where it was made as soon as the viewer has it`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    becomes(page.viewer);
    await page.press('Write a note');
    await page.type('Book the room');
    await page.passes(1000);
    await page.press('Unpin CHANGELOG.md');

    await page.press('Release');
    await page.press(atIdeas);
    await page.passes(20_000);
    const taken = [desk(page), page.texts('.desk-told'), page.texts('.unsaved-notice')];
    answers(page.viewer);
    await page.passes(31_000);
    const said = page.texts('.unsaved-notice');
    await page.press('Ideas');
    await page.press(atRelease);

    assert.deepEqual([taken, said], [[{ name: 'Ideas', notes: ['A dark theme'], pins: ['ideas.txt'] }, [], says], [hasLeft]]);
    assert.deepEqual(desk(page), { name: 'Release', notes: ['Book the room', 'Ask Ben about the clock', 'Freeze on Friday'], pins: [] });
  });
}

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

test('A file pinned opens in the side panel, a folder pinned with what is in it', async (t) => {
  const pins = ['/home/ann/shop/CHANGELOG.md', '/home/ann/shop/src/'];
  const files = { '/home/ann/shop/CHANGELOG.md': 'Faster checkout.', '/home/ann/shop/src/clock.ts': '' };
  const page = await openPage(t, { sessions: [checkout], desks: [{ ...release, pins }], files }, { at: `#/${checkout.id}` });

  await page.press('CHANGELOG.md');
  const file = page.texts('.panel-body');
  await page.press('src');

  assert.deepEqual([file, page.texts('.project-entry')], [['Faster checkout.'], ['clock.ts']]);
});

/** Why a desk cannot be read, in the words of the viewer. @param {string} file */
const whyNot = (file) => `Cannot read the desk in ${file}: it is not valid JSON; fix or remove the file`;

test('A desk that cannot be read says which it is and why where its notes would stand, and that its file was left as it was', async (t) => {
  const page = await openPage(t, { ...knows, desks: [{ ...release, isBroken: true }, ideas] }, { at: `#/${checkout.id}` });

  assert.deepEqual(page.texts('.desk-trouble > *'), [
    'The desk Release cannot be read',
    whyNot('/home/ann/shop/.desks/Release.json'),
    'Nothing in its file was changed. Notes written and files pinned meanwhile wait here, and go there once it can be read.',
  ]);
  assert.deepEqual([desk(page).name, page.texts('.notes .outline-empty')], ['Release', []]);
});

test('A note written at a desk that cannot be read waits there, and is on it beside its own once the file is mended', async (t) => {
  const page = await openPage(t, { ...knows, desks: [{ ...release, isBroken: true }] }, { at: `#/${checkout.id}` });
  await page.press('Write a note');
  await page.type('Count the icons');
  await page.passes(5000);
  const waiting = { ...desk(page), isTold: page.texts('.desk-trouble').length };

  await page.viewer.mendsDesk('Release');
  await page.passes(60_000);

  assert.deepEqual(waiting, { name: 'Release', notes: ['Count the icons'], pins: [], isTold: 1 });
  assert.deepEqual(desk(page), { name: 'Release', notes: ['Count the icons', 'Ask Ben about the clock', 'Freeze on Friday'], pins: ['CHANGELOG.md'] });
  assert.deepEqual(page.texts('.desk-trouble'), []);
});

for (const { where, takesUpIdeas } of [
  {
    where: 'elsewhere',
    takesUpIdeas: async (/** @type {Page} */ page) => {
      await page.viewer.deskIsTakenUpElsewhere(checkout, atIdeas);
      await page.isComeBackTo();
    },
  },
  {
    where: 'here',
    takesUpIdeas: async (/** @type {Page} */ page) => {
      await page.press('Release');
      await page.press(atIdeas);
    },
  },
]) {
  test(`What is written and pinned at a desk that could not be read since the page was opened goes there once it can, though another one was taken up ${where} meanwhile`, async (t) => {
    const files = { '/home/ann/shop/README.md': 'A shop.' };
    const page = await openPage(t, { ...knows, desks: [{ ...release, isBroken: true }, ideas], files }, { at: `#/${checkout.id}` });
    await page.press('Pin a file or folder by its path');
    await page.type('README.md');
    await page.press('To the desk');
    await page.press('Write a note');
    await page.type('Count the icons');
    await page.passes(2000);
    const waiting = desk(page);
    await takesUpIdeas(page);
    const meanwhile = [desk(page), page.texts('.unsaved-notice')];

    await page.viewer.mendsDesk('Release');
    await page.passes(60_000);
    const [taken, said] = [desk(page), page.texts('.unsaved-notice')];
    await page.isComeBackTo();
    await page.press('Ideas');
    await page.press(atRelease);

    const atOther = { name: 'Ideas', notes: ['A dark theme'], pins: ['ideas.txt'] };
    assert.deepEqual([waiting, meanwhile], [{ name: 'Release', notes: ['Count the icons'], pins: ['README.md'] }, [atOther, [cannotWrite]]]);
    assert.deepEqual([taken, said.length], [atOther, 1]);
    assert.match(said.join(), /^What you (wrote|pinned) is on the desk “Release”, which this session has left\.$/, 'whichever went last');
    assert.deepEqual(desk(page), { name: 'Release', notes: ['Count the icons', 'Ask Ben about the clock', 'Freeze on Friday'], pins: ['README.md', 'CHANGELOG.md'] });
  });
}

test('Another desk taken up elsewhere that cannot be read is said to be that as soon as the page hears of it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.viewer.deskIsTakenUpElsewhere(checkout, atIdeas);
  await page.viewer.breaksDesk('Ideas');

  await page.press('Unpin CHANGELOG.md');

  assert.deepEqual([desk(page), page.texts('.desk-trouble > *')[1]], [{ name: 'Ideas', notes: [], pins: [] }, whyNot(atIdeas)]);
});

test('A note being written stays open as its session turns out to be at another desk that cannot be read, and has all that is typed', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.viewer.deskIsTakenUpElsewhere(checkout, atIdeas);
  await page.viewer.breaksDesk('Ideas');

  await page.press('Write a note');
  await page.type('Tell Ann. ');
  await page.passes(2000);
  const heard = desk(page).name;
  await page.type('And Ben. ');
  await page.passes(2000);
  await page.viewer.deskIsTakenUpElsewhere(checkout, atRelease);
  await page.isComeBackTo();

  assert.deepEqual([heard, desk(page).notes], ['Ideas', ['Tell Ann. And Ben.', 'Ask Ben about the clock', 'Freeze on Friday']]);
});

// On another device its session is taken to another desk, and a merge leaves its marks in the file of that
test('What was changed at a desk is made there once, though the one that its session is at by then cannot be read: it undoes nothing changed there since', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.viewer.deskIsTakenUpElsewhere(checkout, atIdeas);
  await page.viewer.breaksDesk('Ideas');
  await page.press('Name — its first line names the note if none');
  await page.type('!');
  await page.key('Enter');

  await page.viewer.noteIsChangedElsewhere(checkout, { action: 'name', id: 'Release-1', name: 'Dates' }, atRelease);
  await page.passes(60_000);
  const said = page.texts('.unsaved-notice');
  await page.viewer.deskIsTakenUpElsewhere(checkout, atRelease);
  await page.isComeBackTo();

  assert.deepEqual([said, desk(page).notes], [[], ['Ask Ben about the clock', 'Dates']]);
});

test('What is pinned to a session alone stands beside a desk that cannot be read, and so does what is pinned to it then', async (t) => {
  const files = { '/home/ann/shop/todo.md': '', '/home/ann/shop/README.md': '' };
  const page = await openPage(t, { ...knows, files }, { at: `#/${checkout.id}` });
  /** @param {string} name */
  const pinToSession = async (name) => {
    await page.press('Pin a file or folder by its path');
    await page.type(name);
    await page.press('To this session');
  };
  await pinToSession('todo.md');
  await page.viewer.breaksDesk('Release');
  await page.isComeBackTo();
  const asItBroke = desk(page).pins;

  await page.reload();
  const opened = desk(page).pins;
  await pinToSession('README.md');
  await page.passes(60_000);
  const [pinned, said] = [desk(page).pins, [...page.texts('.pins-told'), ...page.texts('.unsaved-notice')]];
  await page.viewer.mendsDesk('Release');
  await page.passes(60_000);

  assert.deepEqual([asItBroke, opened, pinned, said], [['todo.md', 'CHANGELOG.md'], ['todo.md'], ['README.md', 'todo.md'], []]);
  assert.deepEqual(desk(page).pins, ['README.md', 'todo.md', 'CHANGELOG.md']);
});

test('A desk that can be read again shows what is on it, nothing written there meanwhile', async (t) => {
  const page = await openPage(t, { ...knows, desks: [{ ...release, isBroken: true }] }, { at: `#/${checkout.id}` });

  await page.viewer.mendsDesk('Release');
  await page.passes(60_000);

  assert.deepEqual([desk(page), page.texts('.desk-trouble')], [{ name: 'Release', notes: ['Ask Ben about the clock', 'Freeze on Friday'], pins: ['CHANGELOG.md'] }, []]);
});

test('A desk that cannot be read is marked among those around, and says why once pressed: neither the session nor a note goes there', async (t) => {
  const page = await openPage(t, { ...knows, desks: [release, { ...ideas, isBroken: true }] }, { at: `#/${checkout.id}` });
  const why = whyNot('/home/ann/.desks/Ideas.json');

  await page.press('Release');
  const marked = page.texts('.desk-row:has(.icon) .desk-row-name');
  await page.press('Ideas', { in: '.desk-list' });
  const said = page.texts('.desk-told');
  await page.press('Ask Ben about the clock');
  await page.press('Move the note to another desk');
  const markedForNote = page.texts('.note-desk-row:has(.icon) .note-desk-name');
  await page.press('Ideas', { in: '.note-desks' });

  assert.deepEqual([marked, said, markedForNote, page.texts('.note-desk-told')], [['Ideas'], [why], ['Ideas'], [why]]);
  assert.deepEqual([...page.viewer.asked('POST /api/desk'), ...page.viewer.asked('POST /api/notes/move')], []);
});

// The line comes back, and the answer to the first of them names the desk by its new place before the others are told
test('What was written and pinned out of reach stands as it was all the while it is told, the note open in the side panel too, though their desk was moved elsewhere meanwhile', async (t) => {
  const page = await openPage(t, { ...knows, files: { '/home/ann/shop/todo.md': '' } }, { at: `#/${checkout.id}` });
  await page.viewer.leaves();
  await page.press('Pin a file or folder by its path');
  await page.type('todo.md');
  await page.press('To the desk');
  await page.press('Unpin CHANGELOG.md');
  for (const words of ['One', 'Two', 'Three']) {
    await page.press('Write a note');
    await page.type(words);
    await page.passes(1500);
  }
  await page.viewer.deskIsMovedElsewhere(checkout, '/home/ann/site');
  const shown = () => ({ ...desk(page), open: page.texts('.panel-name') });
  const written = { name: 'Release', notes: ['Three', 'Two', 'One', 'Ask Ben about the clock', 'Freeze on Friday'], pins: ['todo.md'], open: ['Three'] };
  /** What stood there at any moment. @type {Set<string>} */
  const stood = new Set([JSON.stringify(shown())]);
  new window.MutationObserver(() => stood.add(JSON.stringify(shown()))).observe(document.body, { subtree: true, childList: true, characterData: true });

  await page.viewer.comesBack();
  await page.passes(60_000);

  assert.deepEqual([[...stood].map((one) => JSON.parse(one)), page.texts('.unsaved-notice')], [[written], []]);
  assert.deepEqual([...new Set(page.viewer.asked('POST /api/notes').map(({ body }) => body.desk))], [atRelease, '/home/ann/site/.desks/Release.json']);
});

// The viewer cannot write yet what waits there
test('What waits to be written at a desk stands there as soon as that is taken up again, though another session has moved it meanwhile', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  failsAt(page.viewer, 'POST /api/notes');
  await page.press('Write a note');
  await page.press('Release');
  await page.press(atIdeas);
  await page.viewer.deskIsTakenUpElsewhere(icons, atRelease);
  await page.viewer.deskIsMovedElsewhere(icons, '/home/ann/site');
  await page.isComeBackTo();

  await page.press('Ideas');
  await page.press('/home/ann/site/.desks/Release.json');

  assert.deepEqual(desk(page), { name: 'Release', notes: ['Untitled', 'Ask Ben about the clock', 'Freeze on Friday'], pins: ['CHANGELOG.md'] });
});

// Its name is on its way still, by the new place of its file, as another desk is refused
test('A note of a desk that was moved elsewhere opens though another one could not be taken up just then', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.viewer.deskIsMovedElsewhere(checkout, '/home/ann/site');
  page.viewer.hold('GET /api/desk');
  await page.press('Unpin CHANGELOG.md');
  page.viewer.answers('POST /api/desk', { ok: false, error: 'no-desk' }, { status: 404 });
  page.viewer.hold('GET /api/notes');
  await page.press('Release');
  await page.press(atIdeas);

  await page.press('Freeze on Friday');

  assert.deepEqual([page.texts('.desk-told'), page.texts('.note-panel .cm-content')], [['That desk is gone.'], ['Freeze on Friday']]);
});

test('A note of a desk that was just moved here opens, and stays open once the notes have come from the new place', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Release');
  await page.press('Folder to move this desk to');
  await page.type('/home/ann/site');
  page.viewer.hold('GET /api/notes');
  await page.key('Enter');

  await page.press('Freeze on Friday');
  const opened = page.texts('.note-panel .cm-content');
  await page.viewer.release('GET /api/notes');

  assert.deepEqual([opened, page.texts('.note-panel .cm-content')], [['Freeze on Friday'], ['Freeze on Friday']]);
});

// Read while the desk was being moved, its name was told by the old place, and later than the move was
test('A note of a desk that was just moved here opens though the name of the desk is behind', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const before = { path: atRelease, name: 'Release', folder: '/home/ann/shop' };
  page.viewer.hold('POST /api/desk');
  await page.press('Release');
  await page.press('Folder to move this desk to');
  await page.type('/home/ann/site');
  await page.key('Enter');
  page.viewer.answers('GET /api/desk', { current: before, offered: [before] });
  await page.isComeBackTo();
  page.viewer.hold('GET /api/notes');

  await page.viewer.release('POST /api/desk');
  await page.press('Freeze on Friday');

  assert.deepEqual(page.texts('.note-panel .cm-content'), ['Freeze on Friday']);
});

/** The desk over the folders of both sessions, one note on it. */
const ofBoth = { name: 'Plans', folder: '/home/ann', notes: ['Freeze on Friday'] };

for (const { how, isOutOfReach } of [{ how: 'at once', isOutOfReach: false }, { how: 'with the viewer out of reach too', isOutOfReach: true }]) {
  test(`A note open in the side panel and one shown in full beside another session at the same desk are one: what is written in either shows in the other ${how}`, async (t) => {
    const page = await openPage(t, { sessions: [checkout, icons], desks: [ofBoth] }, { at: `#/${checkout.id}` });
    const [inPanel, besideSession] = ['.note-panel', '.note'];
    const shown = () => [inPanel, besideSession].map((place) => page.texts(`${place} .cm-content`).join());
    await page.press('Freeze on Friday');
    await page.open(icons);
    await page.press('Show the note in full here');
    if (isOutOfReach) await page.viewer.leaves();

    await page.press('Freeze on Friday', { in: besideSession });
    await page.type('Tell Ann. ');
    await page.passes(2000);
    const writtenBeside = shown();
    await page.press('Tell Ann.', { in: inPanel });
    await page.type('And Ben. ');
    await page.passes(2000);
    const writtenInPanel = shown();
    if (isOutOfReach) await page.viewer.comesBack();
    await page.reload();

    assert.deepEqual([writtenBeside, writtenInPanel], [['Tell Ann.', 'Tell Ann.'], ['And Ben.', 'And Ben.']]);
    assert.deepEqual([desk(page).notes, shown()[1]], [[], 'And Ben.'], 'one note still, for the viewer too');
  });
}

test('A note moved in the side panel to the desk of the session shown stands beside that at once, whichever it was opened at', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.open(icons);
  const before = desk(page);

  await page.press('Move the note to another desk');
  await page.press('/home/ann/.desks/Ideas.json', { in: '.note-desks' });

  assert.deepEqual([before.name, before.notes, desk(page).notes], ['Ideas', ['A dark theme'], ['Freeze on Friday', 'A dark theme']]);
});

test('Another desk taken up beside one session leaves the others at theirs: a note open from there stays, and is theirs still', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], desks: [ofBoth] }, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.open(icons);

  await page.press('Plans');
  await page.press('Name of a new desk');
  await page.type('Icons');
  await page.key('Enter');
  const taken = desk(page);
  await page.press('Freeze on Friday', { in: '.note-panel' });
  await page.type('Tell Ann. ');
  await page.passes(2000);
  const beside = desk(page).notes;
  await page.open(checkout);

  assert.deepEqual([taken, beside], [{ name: 'Icons', notes: [], pins: [] }, []]);
  assert.deepEqual([desk(page).name, desk(page).notes], ['Plans', ['Tell Ann.']]);
});
