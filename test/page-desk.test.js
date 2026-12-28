import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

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

test('Another desk taken up, the answer lost under way, stands over its own notes and files', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('POST /api/desk');

  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');
  await page.passes(20_000);

  assert.deepEqual(page.texts('.desk-told'), ['The viewer did not answer.']);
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

test('A note put away stands under any session, over a reload too, and opens again in the session it is of', async (t) => {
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

  assert.deepEqual([opened, openedAgain], [[checkout.title, note, ''], [checkout.title, note, '']]);
  assert.deepEqual([elsewhere, where()], [[icons.title, '', note], [checkout.title, note, '']]);
});

test('A note is saved as it is written, and listed by its first line', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('Write a note');
  await page.type('Book the room');
  await page.passes(2000);
  const written = desk(page).notes;
  await page.reload();

  assert.deepEqual([written, desk(page).notes], Array(2).fill(['Book the room', 'Ask Ben about the clock', 'Freeze on Friday']));
});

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

test('A note moved to another desk leaves this one, and stands on that one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('Freeze on Friday');
  await page.press('Move the note to another desk');
  await page.press('/home/ann/.desks/Ideas.json', { in: '.note-desks' });
  const left = [desk(page).notes, page.texts('.panel-name')];
  await page.press('Release');
  await page.press('/home/ann/.desks/Ideas.json');

  assert.deepEqual([left, desk(page).notes], [[['Ask Ben about the clock'], []], ['Freeze on Friday', 'A dark theme']]);
});

test('A note the viewer does not move stays on its desk, and says so', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/notes/move', { ok: false, error: 'no-desk' }, { status: 404 });

  await page.press('Freeze on Friday');
  await page.press('Move the note to another desk');
  await page.press('/home/ann/.desks/Ideas.json', { in: '.note-desks' });

  assert.deepEqual(page.texts('.note-desk-told'), ['The note was not moved: that desk may be gone.']);
  assert.deepEqual(desk(page).notes, ['Ask Ben about the clock', 'Freeze on Friday']);
});

test('A change of the notes is undone from their history', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Freeze on Friday');
  await page.press('Remove the note');
  await page.press('Remove the note');

  await page.press("The notes' changes");
  const steps = page.texts('.notes-step-head > :not(time)');
  await page.press('Undo it');

  assert.deepEqual(steps, ['Removed', 'Freeze on Friday', '']);
  assert.deepEqual(desk(page).notes.toSorted(), ['Ask Ben about the clock', 'Freeze on Friday']);
});

test("A note is saved to a file in the session's folder, named as the note is", async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const path = '/home/ann/shop/Freeze on Friday.md';
  page.viewer.answers('POST /api/file/create', { ok: true, path });

  await page.press('Freeze on Friday');
  await page.press('Save the note to a file');
  await page.press('Save');

  assert.deepEqual(page.viewer.asked('POST /api/file/create').map(({ body }) => body), [{ path, content: 'Freeze on Friday', replace: false }]);
  assert.deepEqual(page.texts('.note-file-told'), [`Saved to ${path}`]);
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
