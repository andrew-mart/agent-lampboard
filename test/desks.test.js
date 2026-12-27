import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { atEveryMoment, lockForReplacing } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { undoStep } from '../public/model/notes-history.js';
import { markOf } from '../public/model/notes.js';
import { createDeskFiles, deskPathIn } from '../server/desk-files.js';
import { createDesks } from '../server/desks.js';

/**
 * @typedef {import('../public/model/notes.js').Note} Note
 */

/** @param {string} id @param {string} text @returns {Note} */
const note = (id, text) => ({ id, text, at: '2026-10-31T09:00:00.000Z', shown: 'inline' });

/**
 * The desks of these sessions, in a folder of their own: acme, its billing-fix task folder, and the task's draft under it;
 * shop beside them. Each session's place — the folder it started in, the herdr workspace it runs in — as given; the
 * folders are there on the disk, but one gone from it.
 * @param {Record<string, { startedIn?: string, workspace?: string, gone?: boolean }>} sessions — the folders relative to
 *   the root
 */
function desksOf(sessions) {
  const root = tempDir('desks-');
  const folder = (/** @type {string} */ relativePath) => join(root, ...relativePath.split('/'));
  for (const { startedIn, gone } of Object.values(sessions)) if (startedIn !== undefined && gone !== true) mkdirSync(folder(startedIn), { recursive: true });
  const registry = join(root, 'state', 'desks.json');
  /** A viewer on these desks: each has its own. */
  const open = () =>
    createDesks({
      registry,
      files: createDeskFiles(),
      place: async (id) => {
        const known = sessions[id];
        return known === undefined ? undefined : { startedIn: known.startedIn === undefined ? undefined : folder(known.startedIn), workspace: known.workspace };
      },
    });
  const desks = open();
  /** @param {string} id */
  const notesOf = async (id) => (await desks.at(id)).notes.map((one) => one.text);
  /** @param {string} id */
  const deskOf = async (id) => (await desks.state(id)).current;
  return { desks, open, registry, folder, notesOf, deskOf };
}

// A herdr workspace's sessions share its desk wherever they started: the first note makes the desk in the folder that
// session started in, named after the workspace; a session outside herdr finds it from a folder under that one; a
// session elsewhere has none; one whose folder is not known, or gone from the disk, cannot make one — and the folder is
// not made again for it
test('desks_Should_GiveWorkspacesSessionsOneDesk_WhereverTheyStarted', async () => {
  const { desks, folder, notesOf, deskOf } = desksOf({
    task: { startedIn: 'acme/billing-fix', workspace: 'orders' },
    parent: { startedIn: 'acme', workspace: 'orders' },
    below: { startedIn: 'acme/billing-fix/draft' },
    elsewhere: { startedIn: 'shop' },
    nowhere: {},
    gone: { startedIn: 'deleted/long ago', gone: true },
  });

  await desks.changeNotes('task', { action: 'add', note: note('n1', 'Where the bug is') });
  const refused = await desks.changeNotes('nowhere', { action: 'add', note: note('n2', 'Lost') });
  const notMade = { note: await desks.changeNotes('gone', { action: 'add', note: note('n3', 'Lost too') }), desk: await desks.create('gone', 'Anything') };

  assert.deepEqual(
    {
      desk: await deskOf('parent'),
      seen: { task: await notesOf('task'), parent: await notesOf('parent'), below: await notesOf('below'), elsewhere: await notesOf('elsewhere') },
      refused,
      notMade,
      noFolderMade: existsSync(folder('deleted')),
    },
    {
      desk: { path: deskPathIn(folder('acme/billing-fix'), 'orders'), name: 'orders', folder: folder('acme/billing-fix') },
      seen: { task: ['Where the bug is'], parent: ['Where the bug is'], below: ['Where the bug is'], elsewhere: [] },
      refused: undefined,
      notMade: { note: undefined, desk: undefined },
      noFolderMade: false,
    },
  );
});

// A page out of reach goes on telling what was changed there. Meanwhile another session of the folder may take up another desk.
for (const { which, make } of [
  { which: 'its session made', make: async () => undefined },
  // it came with the project
  { which: 'its session found in its folder', make: (/** @type {string} */ folder) => createDeskFiles().make(deskPathIn(folder, 'release'), 'release') },
]) {
  test(`What is changed at the desk that ${which} is changed there, though that session is at another one by then`, async () => {
    const { desks, folder, deskOf } = desksOf({ task: { startedIn: 'acme' }, other: { startedIn: 'acme' } });
    const spec = { path: join(folder('acme'), 'spec.md'), at: '2026-10-31T09:01:00.000Z' };
    await make(folder('acme'));
    await desks.changeNotes('task', { action: 'add', note: note('n1', 'Where the bug is') });
    await desks.changePins('task', { action: 'add', pin: spec });
    const left = (await deskOf('task'))?.path;
    const next = (await desks.create('other', 'next'))?.path ?? '';
    await desks.changeNotes('other', { action: 'add', note: note('n2', 'What is next') });
    await desks.changePins('other', { action: 'add', pin: spec });

    const shown = await desks.changeNotes('task', { action: 'add', note: note('n3', 'It is the clock') }, left);
    await desks.changePins('task', { action: 'remove', path: spec.path }, left);

    const files = createDeskFiles();
    const on = async (/** @type {string} */ path) => {
      const desk = await files.read(path);
      return { notes: desk?.notes.map(({ text }) => text), pins: desk?.pins };
    };
    assert.deepEqual(await on(left ?? ''), { notes: ['It is the clock', 'Where the bug is'], pins: [] });
    assert.deepEqual(await on(next), { notes: ['What is next'], pins: [spec] });
    assert.ok(shown !== undefined && 'notes' in shown);
    assert.deepEqual([shown.path, shown.notes.map(({ text }) => text)], [next, ['What is next']]);
  });
}

test('A note is moved, the history told and a desk moved of the one that the page shows, though its session is at another by then', async () => {
  const { desks, folder, notesOf, deskOf } = desksOf({ task: { startedIn: 'acme' }, other: { startedIn: 'acme' } });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'Where the bug is') });
  const left = (await deskOf('task'))?.path;
  const next = (await desks.create('other', 'next'))?.path ?? '';
  mkdirSync(folder('shop'));

  const stays = await desks.moveNote('task', 'n1', next, left);
  const [onNext, { history }] = [await notesOf('task'), await desks.at('task', left)];
  assert.deepEqual([stays, onNext, history.map(({ action }) => action)], [[], ['Where the bug is'], ['remove', 'add']]);

  const at = deskPathIn(folder('shop'), 'acme');
  assert.deepEqual([await desks.move('task', folder('shop'), left), (await deskOf('task'))?.path], [{ ok: true, path: at }, at]);

  // a desk that is gone is none to move, nor is another one in its place
  rmSync(at);
  assert.deepEqual([await desks.move('task', folder('shop'), at), (await deskOf('task'))?.path], [{ ok: false, error: 'no-desk' }, next]);
});

// The words are to be somewhere; the same file may have been pinned on the session's desk all along
for (const { what, putThere } of [
  { what: 'gone', putThere: () => undefined },
  { what: 'one the session is not offered', putThere: (/** @type {string} */ path) => createDeskFiles().make(path, 'theirs') },
  { what: 'no desk at all', putThere: (/** @type {string} */ path) => writeFileSync(path, '{"theme":"dark"}') },
]) {
  test(`What was changed at a desk that is ${what} is left alone there: the words go on the session's own, and nothing is unpinned from that`, async () => {
    const { desks, folder } = desksOf({ task: { startedIn: 'acme' }, other: { startedIn: 'shop' } });
    const [spec, plan] = ['spec.md', 'plan.md'].map((name) => ({ path: join(folder('acme'), name), at: '2026-10-31T09:01:00.000Z' }));
    assert.ok(spec !== undefined && plan !== undefined);
    await desks.changePins('task', { action: 'add', pin: spec });
    const named = deskPathIn(folder('shop'), 'theirs');
    mkdirSync(join(folder('shop'), '.desks'));
    await putThere(named);
    const before = existsSync(named) && readFileSync(named, 'utf8');

    await desks.changeNotes('task', { action: 'add', note: note('n1', 'Where the bug is') }, named);
    await desks.changePins('task', { action: 'remove', path: spec.path }, named);
    const shown = await desks.changePins('task', { action: 'add', pin: plan }, named);

    assert.ok(shown !== undefined && 'notes' in shown);
    assert.deepEqual([shown.path, shown.notes.map(({ text }) => text), shown.pins], [deskPathIn(folder('acme'), 'acme'), ['Where the bug is'], [plan, spec]]);
    assert.equal(existsSync(named) && readFileSync(named, 'utf8'), before);
  });
}

// This session only found it in its folder, where another one made it. It may be moved on, or back, before the page is heard
test('What was changed at a desk that was moved since is changed where it is now', async () => {
  const { desks, folder, deskOf } = desksOf({ mover: { startedIn: 'acme', workspace: 'orders' }, task: { startedIn: 'acme' } });
  await desks.changeNotes('mover', { action: 'add', note: note('n1', 'Where the bug is') });
  const first = (await deskOf('task'))?.path ?? '';
  /** @type {unknown[]} */
  const become = [];
  for (const [at, place] of ['shop', 'blog', 'acme', 'shop'].entries()) {
    mkdirSync(folder(place), { recursive: true });
    await desks.move('mover', folder(place));

    await desks.changeNotes('task', { action: 'edit', id: 'n1', text: `Moved ${at + 1}` }, first);

    const { path, notes } = await desks.at('mover');
    become.push([path, notes.map(({ text }) => text)]);
  }

  const at = (/** @type {string} */ place) => deskPathIn(folder(place), 'orders');
  assert.deepEqual(become, [[at('shop'), ['Moved 1']], [at('blog'), ['Moved 2']], [at('acme'), ['Moved 3']], [at('shop'), ['Moved 4']]]);
  assert.equal(await deskOf('task'), undefined);
});

// Its session was at it for months, and twenty desks were taken up elsewhere since
for (const [whose, place] of /** @type {const} */ ([['a workspace', { startedIn: 'acme', workspace: 'orders' }], ['a folder', { startedIn: 'acme' }]])) {
  test(`The desk that the sessions of ${whose} have left is offered to them still, and what was changed there is changed there`, async () => {
    const { desks, folder, deskOf } = desksOf({ task: place, other: place, elsewhere: { startedIn: 'shop', workspace: 'shop' } });
    const old = deskPathIn(folder('notes'), 'old');
    mkdirSync(folder('notes'));
    await createDeskFiles().make(old, 'old');
    await desks.choose('task', old);
    for (let n = 1; n <= 20; n += 1) await desks.create('elsewhere', `shop ${n}`);
    const at = (await deskOf('task'))?.path;
    await desks.create('other', 'next');

    await desks.changeNotes('task', { action: 'add', note: note('n1', 'Where the bug is') }, at);

    const { offered } = await desks.state('task');
    assert.deepEqual([at, offered.slice(0, 3).map(({ name }) => name)], [old, ['next', 'old', 'shop 20']]);
    assert.deepEqual((await createDeskFiles().read(old))?.notes.map(({ text }) => text), ['Where the bug is']);
  });
}

// The desk is another workspace's by then, and not among those offered in this one
test('What was changed at the desk of a workspace is changed there, though its session is in another workspace by then', async () => {
  /** @type {Record<string, { startedIn: string, workspace: string }>} */
  const places = { task: { startedIn: 'acme', workspace: 'orders' }, elsewhere: { startedIn: 'shop', workspace: 'shop' } };
  const { desks, folder, deskOf } = desksOf(places);
  const old = deskPathIn(folder('notes'), 'old');
  mkdirSync(folder('notes'));
  await createDeskFiles().make(old, 'old');
  await desks.choose('task', old);
  for (let n = 1; n <= 20; n += 1) await desks.create('elsewhere', `shop ${n}`);
  places.task = { startedIn: 'acme', workspace: 'shop' };

  await desks.changeNotes('task', { action: 'add', note: note('n1', 'Where the bug is') }, old);

  assert.deepEqual([(await deskOf('task'))?.name, (await createDeskFiles().read(old))?.notes.length], ['shop 20', 1]);
});

// A desk keeps the files pinned on it, as its notes, and the notes' changes — the latest first
test('desks_Should_KeepPinsAndNotesHistory_OnTheDesk', async () => {
  const { desks, folder } = desksOf({ task: { startedIn: 'acme/billing-fix', workspace: 'orders' }, parent: { startedIn: 'acme', workspace: 'orders' } });
  const spec = { path: join(folder('acme/billing-fix'), 'spec.md'), at: '2026-10-31T09:01:00.000Z' };

  await desks.changePins('task', { action: 'add', pin: spec });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'Plan') });
  await desks.changeNotes('parent', { action: 'remove', id: 'n1' });

  assert.deepEqual(
    { pins: (await desks.at('parent')).pins, history: (await desks.at('task')).history.map((step) => step.action) },
    { pins: [spec], history: ['remove', 'add'] },
  );
});

// A new desk for the next piece of work becomes the workspace's — every session of it on the new one — in the folder the
// session started in; the desks around are offered — the folder's and its parents', those chosen before — and one
// chosen is the workspace's again
test('desks_Should_SwitchWorkspaceToDeskMadeOrChosen_OfferingDesksAround', async () => {
  const { desks, folder, notesOf, deskOf } = desksOf({ task: { startedIn: 'acme/billing-fix', workspace: 'orders' }, parent: { startedIn: 'acme', workspace: 'orders' } });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'First task') });
  const first = await deskOf('task');

  const made = await desks.create('parent', 'Second task');
  await desks.changeNotes('task', { action: 'add', note: note('n2', 'Second task notes') });
  const onNew = { task: await notesOf('task'), parent: await notesOf('parent') };
  const offered = (await desks.state('task')).offered.map((desk) => desk.name);
  const chosen = await desks.choose('parent', first?.path ?? '');

  assert.deepEqual(
    { made, onNew, offered, chosen, back: await notesOf('task') },
    {
      made: { path: deskPathIn(folder('acme'), 'Second task'), name: 'Second task', folder: folder('acme') },
      onNew: { task: ['Second task notes'], parent: ['Second task notes'] },
      offered: ['Second task', 'orders'],
      chosen: first,
      back: ['First task'],
    },
  );
});

// The desk moved to another folder — the right one, as it turned out — is still the workspace's, its notes and pinned
// files the same; another note moved from it to another desk is on that one alone
test('desks_Should_MoveDeskToAnotherFolder_AndNoteToAnotherDesk', async () => {
  const { desks, folder, notesOf, deskOf } = desksOf({ task: { startedIn: 'acme/billing-fix/draft', workspace: 'orders' }, next: { startedIn: 'shop', workspace: 'shop' } });
  const spec = { path: join(folder('acme/billing-fix/draft'), 'spec.md'), at: '2026-10-31T09:01:00.000Z' };
  await desks.changePins('task', { action: 'add', pin: spec });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'Keep here') });
  await desks.changeNotes('task', { action: 'add', note: note('n2', 'Take along') });
  await desks.changeNotes('next', { action: 'add', note: note('n3', 'Shop notes') });

  const moved = await desks.move('task', folder('acme/billing-fix'));
  const target = await deskOf('next');
  const left = await desks.moveNote('task', 'n2', target?.path ?? '');
  const ontoItsOwn = await desks.moveNote('task', 'n1', (await deskOf('task'))?.path ?? '');

  assert.deepEqual(
    { moved, current: await deskOf('task'), pins: (await desks.at('task')).pins, left: left?.map((one) => one.text), next: await notesOf('next'), ontoItsOwn, still: await notesOf('task') },
    {
      moved: { ok: true, path: deskPathIn(folder('acme/billing-fix'), 'orders') },
      current: { path: deskPathIn(folder('acme/billing-fix'), 'orders'), name: 'orders', folder: folder('acme/billing-fix') },
      pins: [spec],
      left: ['Keep here'],
      next: ['Take along', 'Shop notes'],
      ontoItsOwn: undefined,
      still: ['Keep here'],
    },
  );
});

/** Whether the file system takes two names for one that differ in case alone, as those of Windows and of a Mac do. @param {string} folder */
const isBlindToCase = (folder) => existsSync(folder) && existsSync(folder.toUpperCase()) && existsSync(folder.toLowerCase());

test('Of two folders whose names differ in case alone, each has the desk chosen for it', async (t) => {
  const { desks, folder, deskOf } = desksOf({ upper: { startedIn: 'App' }, lower: { startedIn: 'app' } });
  if (isBlindToCase(folder('App'))) return t.skip('these two are one folder here');

  await desks.create('upper', 'Release');
  await desks.create('lower', 'Ideas');

  assert.deepEqual([(await deskOf('upper'))?.name, (await deskOf('lower'))?.name], ['Release', 'Ideas']);
});

// They kept what is chosen for a folder under its path in one case, on Linux too.
test('The desk that an older version has as chosen for a folder is found, but not for a folder of another case', async (t) => {
  const { desks, registry, folder, deskOf } = desksOf({ session: { startedIn: 'App' }, other: { startedIn: 'shop' } });
  const [chosen, next] = [deskPathIn(folder('elsewhere'), 'Release'), deskPathIn(folder('elsewhere'), 'Next')];
  for (const [path, name] of [[chosen, 'Release'], [next, 'Next']]) await createDeskFiles().make(String(path), String(name));
  const older = folder('App').replaceAll('\\', '/').toLowerCase();
  mkdirSync(join(registry, '..'), { recursive: true });
  const keep = () => writeFileSync(registry, JSON.stringify({ workspaces: {}, folders: { [older]: chosen }, recent: [] }));
  keep();

  const found = (await deskOf('session'))?.name;
  await desks.choose('session', next);
  const kept = JSON.parse(readFileSync(registry, 'utf8'));

  assert.deepEqual([found, (await deskOf('session'))?.name, Object.values(kept.folders)], ['Release', 'Next', [next]]);
  assert.deepEqual(kept.recent, [next, chosen], 'the desk left is offered next');
  if (isBlindToCase(folder('App'))) return t.skip('there is no other folder of that path here');
  keep();
  mkdirSync(older, { recursive: true });
  assert.equal(await deskOf('session'), undefined);
});

// The name of a desk may be a link to a place that is not there now.
test('A name with no desk behind it is passed over, for the next desk or a new one', { timeout: 20_000 }, async (t) => {
  const { desks, folder, notesOf, deskOf } = desksOf({ plain: { startedIn: 'notes' } });
  mkdirSync(join(folder('notes'), '.desks'));
  const link = deskPathIn(folder('notes'), 'gone');
  try {
    symlinkSync(join(folder('notes'), 'not there.json'), link);
  } catch {
    return t.skip('this system makes no links here');
  }

  const none = await notesOf('plain');
  await desks.changeNotes('plain', { action: 'add', note: note('n1', 'Ideas') });

  assert.deepEqual([none, await notesOf('plain'), (await deskOf('plain'))?.name], [[], ['Ideas'], 'notes']);
});

// Its file goes with a branch, or is deleted by hand.
test('A desk chosen that is gone gives way to the one found in the folder, wherever that is moved', { timeout: 20_000 }, async () => {
  const { desks, folder, deskOf } = desksOf({ task: { startedIn: 'acme', workspace: 'orders' }, plain: { startedIn: 'acme' } });
  const [found, gone] = [deskPathIn(folder('acme'), 'release'), deskPathIn(folder('shop'), 'gone')];
  for (const path of [found, gone]) await createDeskFiles().make(path, 'made');
  for (const id of ['task', 'plain']) await desks.choose(id, gone);

  rmSync(gone);
  const instead = [(await deskOf('task'))?.path, (await deskOf('plain'))?.path];
  await desks.move('plain', folder('shop'));

  assert.deepEqual(instead, [found, found]);
  const moved = deskPathIn(folder('shop'), 'release');
  assert.deepEqual([(await deskOf('task'))?.path, (await deskOf('plain'))?.path], [moved, moved]);
});

test('A desk moved out of the way of its sessions is still found, by the workspace and the folder it is chosen for, and offered to others', async () => {
  const { desks, folder, deskOf } = desksOf({ task: { startedIn: 'acme/billing-fix', workspace: 'orders' }, plain: { startedIn: 'notes' }, other: { startedIn: 'elsewhere' } });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'Where the bug is') });
  await desks.changeNotes('plain', { action: 'add', note: note('n2', 'Ideas') });

  await desks.move('task', folder('shop'));
  await desks.move('plain', folder('shop'));

  const [orders, notes] = [deskPathIn(folder('shop'), 'orders'), deskPathIn(folder('shop'), 'notes')];
  assert.deepEqual([(await deskOf('task'))?.path, (await deskOf('plain'))?.path, (await desks.state('other')).offered.map((desk) => desk.path)], [orders, notes, [notes, orders]]);
});

// Every session that started in the folder or below it finds the desk there, while nothing else is chosen for it. The one
// that moves the desk has only found it too, whether in a workspace or in none. Another has chosen it.
test('A desk moved stays that of the session that moves it and of those it is chosen for, and nobody else is led there', async () => {
  for (const workspace of [{ workspace: 'shop' }, {}]) {
    const { desks, folder, deskOf, notesOf } = desksOf({
      mover: { startedIn: 'projects/shop', ...workspace },
      chooser: { startedIn: 'elsewhere', workspace: 'orders' },
      blog: { startedIn: 'projects/blog', workspace: 'blog' },
      plain: { startedIn: 'projects' },
    });
    const desk = deskPathIn(folder('projects'), 'release');
    await createDeskFiles().make(desk, 'release');
    await desks.choose('chooser', desk);

    await desks.move('mover', folder('projects/shop'));
    await desks.changeNotes('blog', { action: 'add', note: note('n1', 'About the blog') });

    const folders = await Promise.all(['mover', 'chooser', 'blog', 'plain'].map(async (id) => (await deskOf(id))?.folder));
    assert.deepEqual([folders, await notesOf('mover')], [[folder('projects/shop'), folder('projects/shop'), folder('projects/blog'), undefined], []]);
  }
});

// A page may know it by one of them still, and is to go on with it as the same desk
test('A desk is told with the files where it was before it was moved, though it cannot be read, but not with one where another desk is by now', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { desks, folder } = desksOf({ task: { startedIn: 'acme' } });
  const [first, second, third] = ['acme', 'shop', 'blog'].map((name) => deskPathIn(folder(name), 'release'));
  assert.ok(first && second && third);
  for (const name of ['shop', 'blog']) mkdirSync(folder(name));
  /** Where the desk is, and where it is told to have been: with what is on it, and among those offered. */
  const places = async () => {
    const [{ path, was }, state] = [await desks.own('task'), await desks.state('task')];
    assert.deepEqual([state.current?.path, state.was], [path, was]);
    return [path, was];
  };

  await desks.create('task', 'release');
  const made = await places();
  await desks.move('task', folder('shop'));
  const changed = await desks.changeNotes('task', { action: 'add', note: note('n1', 'Ask Ben') }, first);
  await desks.move('task', folder('blog'));
  writeFileSync(third, '<<<<<<< HEAD');
  const broken = await places();
  await createDeskFiles().make(first, 'release');
  const taken = await places();

  assert.deepEqual([made, [changed?.path, changed?.was]], [[first, undefined], [second, [first]]]);
  assert.deepEqual([broken, taken], [[third, [first, second]], [third, [second]]]);
});

test('A desk moved back to where it was is not told to have been there, but where it was meanwhile', async () => {
  const { desks, folder } = desksOf({ task: { startedIn: 'acme' }, other: { startedIn: 'shop' } });
  await desks.create('task', 'release');

  await desks.move('task', folder('shop'));
  await desks.move('task', folder('acme'));

  assert.deepEqual((await desks.at('task')).was, [deskPathIn(folder('shop'), 'release')]);
});

test('A desk is moved though one beside it is broken', async () => {
  const { desks, folder } = desksOf({ task: { startedIn: 'acme', workspace: 'orders' } });
  await desks.create('task', 'release');
  writeFileSync(deskPathIn(folder('acme'), 'broken'), '{"name":');

  assert.deepEqual(await desks.move('task', folder('shop')), { ok: true, path: deskPathIn(folder('shop'), 'release') });
});

// Another program may hold the file, as on Windows.
test('A desk whose file cannot go from the old place stays there for all its sessions, until it can', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { desks, folder, deskOf } = desksOf({ task: { startedIn: 'acme/billing-fix', workspace: 'orders' }, plain: { startedIn: 'acme/billing-fix' } });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'First') });
  const before = await deskOf('task');
  const letGo = lockForReplacing(t, deskPathIn(folder('acme/billing-fix'), 'orders'));

  await assert.rejects(desks.move('task', folder('shop')), /orders\.json/);
  letGo();

  assert.deepEqual([await deskOf('task'), await deskOf('plain')], [before, before]);
  assert.deepEqual(await desks.move('task', folder('shop')), { ok: true, path: deskPathIn(folder('shop'), 'orders') });
});

/** The desk of a session has one note. It is moved to the shop's folder, and a note is added on it. */
async function busyDesk({ inAnotherViewer = false } = {}) {
  const { desks, open, folder } = desksOf({ task: { startedIn: 'acme/billing-fix', workspace: 'orders' } });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'First') });
  const other = inAnotherViewer ? open() : desks;
  let isKept = false;
  return {
    desks,
    open,
    folder,
    move: () => desks.move('task', folder('shop')),
    /** Adds the note. Once that is answered, a viewer started on the desks just then has it. */
    async add() {
      await other.changeNotes('task', { action: 'add', note: note('n2', 'Meanwhile') });
      isKept = (await open().at('task')).notes.length === 2;
    },
    /** What the other viewer shows of the desk now. */
    shown: async () => ({ notes: (await other.at('task')).notes.map((one) => one.text).sort(), desk: (await other.state('task')).current?.name }),
    /** Whether the desk is at the new place with both notes, and nothing is at the old one. */
    isWhole: async () => {
      const [there, notes] = [(await desks.state('task')).current?.folder === folder('shop'), (await desks.at('task')).notes.length];
      return isKept && there && notes === 2 && !existsSync(deskPathIn(folder('acme/billing-fix'), 'orders'));
    },
  };
}

// The desk is moved on one device while a note is added on another, both through one viewer or each through its own.
test('A note added while its desk is moved is on the desk where it is then, and no desk stays at the old place', async (t) => {
  /**
   * @param {'move' | 'add'} work is begun first; the other is done in the middle of it
   * @param {boolean} inAnotherViewer
   */
  const brokenAt = async (work, inAnotherViewer) => {
    const moments = await atEveryMoment(t, async () => {
      const { move, add, isWhole } = await busyDesk({ inAnotherViewer });
      return { work: work === 'move' ? move : add, other: work === 'move' ? add : move, left: isWhole };
    }, { apart: inAnotherViewer });
    return moments.filter(({ left }) => !left).map(({ at }) => at);
  };

  assert.deepEqual([await brokenAt('move', false), await brokenAt('add', false), await brokenAt('move', true), await brokenAt('add', true)], [[], [], [], []]);
});

// The note is refused, or it is kept: then every page has it, wherever the desk is in the end.
test('A note kept while a desk cannot go from its old place is shown', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  for (const inAnotherViewer of [false, true]) {
    const moments = await atEveryMoment(t, async () => {
      const { open, folder, move, add } = await busyDesk({ inAnotherViewer });
      const letGo = lockForReplacing(t, deskPathIn(folder('acme/billing-fix'), 'orders'));
      let isAnswered = false;
      return {
        work: () => move().catch(() => undefined),
        other: () => add().then(() => void (isAnswered = true), () => undefined),
        left: async () => {
          letGo();
          return { isAnswered, shown: (await open().at('task')).notes.length };
        },
      };
    }, { apart: inAnotherViewer });

    assert.deepEqual(moments.filter(({ left }) => left.isAnswered && left.shown !== 2), []);
    assert.ok(moments.some(({ left }) => left.isAnswered), 'some notes are kept');
  }
});

test('A desk moved to two folders at once goes to one of them after the other', async (t) => {
  const moments = await atEveryMoment(t, async () => {
    const { desks, folder, move } = await busyDesk();
    /** @type {unknown} */
    let second;
    return {
      work: move,
      other: async () => void (second = await desks.move('task', folder('notes'))),
      left: async () => ({ second, at: ['acme/billing-fix', 'shop', 'notes'].filter((name) => existsSync(deskPathIn(folder(name), 'orders'))), notes: (await desks.at('task')).notes.length }),
    };
  });

  for (const { left } of moments) assert.deepEqual([left.at.length, left.notes], [1, 1], JSON.stringify(left));
});

test('A desk is shown all the while it is moved', async (t) => {
  const moments = await atEveryMoment(t, async () => {
    const { move, shown } = await busyDesk({ inAnotherViewer: true });
    /** @type {unknown} */
    let seen;
    return { work: move, other: async () => void (seen = await shown()), left: async () => seen };
  }, { apart: true });

  assert.deepEqual(moments.map(({ left }) => left), moments.map(() => ({ notes: ['First'], desk: 'orders' })));
});

/** A note to be moved from the desk of a session onto that of another one, the shop's. */
async function noteToMove() {
  const { desks, open, folder, deskOf } = desksOf({ task: { startedIn: 'acme', workspace: 'orders' }, next: { startedIn: 'shop', workspace: 'shop' } });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'Keep') });
  await desks.changeNotes('task', { action: 'add', note: note('n2', 'Rent') });
  await desks.changeNotes('next', { action: 'add', note: note('n3', 'Food') });
  const shop = (await deskOf('next'))?.path ?? '';
  return {
    desks,
    open,
    folder,
    shop,
    move: () => desks.moveNote('task', 'n2', shop),
    /** What is on the desk that the note is moved from, wherever it is, and on the shop's: "Keep / Rent, Food". */
    async shown() {
      const files = createDeskFiles();
      const here = (await files.read(deskPathIn(folder('acme'), 'orders'))) ?? (await files.read(deskPathIn(folder('notes'), 'orders')));
      return [here, await files.read(shop)].map((desk) => desk?.notes.map(({ text }) => text).join(', ')).join(' / ');
    },
  };
}

test('A note that was put back and written on, and is moved to the other desk once more, takes nothing away there', async () => {
  const { desks, move, shown } = await noteToMove();
  await move();
  const [removal] = (await desks.at('task')).history;
  assert.ok(removal !== undefined);
  await desks.changeNotes('task', undoStep(removal));
  const putBack = await shown();
  await desks.changeNotes('task', { action: 'edit', id: 'n2', text: 'Rent, Ann' });

  await move();

  assert.deepEqual([putBack, await shown()], ['Keep, Rent / Rent, Food', 'Keep / Rent, Ann, Rent, Food']);
});

/**
 * Something else done in the middle of the note's move.
 * @typedef {object} Meanwhile
 * @property {string} what
 * @property {(desks: import('../server/desks.js').Desks, places: { shop: string, elsewhere: string }) => Promise<unknown>} act
 * @property {readonly string[]} become - what may be on the two desks after both
 */
for (const { what, act, become } of /** @type {Meanwhile[]} */ ([
  // the note is not on the session's desk any more, if that is the shop's before it is looked for
  { what: 'its session takes up the other desk', act: (desks, { shop }) => desks.choose('task', shop), become: ['Keep / Rent, Food', 'Rent, Keep / Food'] },
  { what: 'its desk is moved', act: (desks, { elsewhere }) => desks.move('task', elsewhere), become: ['Keep / Rent, Food'] },
  // words that come once the note has gone are a note of their own
  {
    what: 'it is written on',
    act: (desks) => desks.changeNotes('task', { action: 'edit', id: 'n2', text: 'Rent, Ann', over: markOf('Rent'), apart: { id: 'n4', at: '2026-10-31T09:01:00.000Z', shown: 'inline' } }),
    become: ['Keep / Rent, Ann, Food', 'Rent, Ann, Keep / Rent, Food'],
  },
])) {
  test(`Nothing is lost of a note that is moved to another desk while ${what}`, async (t) => {
    for (const inAnotherViewer of [false, true]) {
      const moments = await atEveryMoment(t, async () => {
        const { desks, open, folder, shop, move, shown } = await noteToMove();
        const other = inAnotherViewer ? open() : desks;
        /** @type {unknown} */
        let told;
        return {
          work: async () => void (told = await move()),
          other: () => act(other, { shop, elsewhere: folder('notes') }),
          left: async () => ({ isMoved: told !== undefined, shown: await shown() }),
        };
      }, { apart: inAnotherViewer });

      const wrong = moments.filter(({ left }) => !become.includes(left.shown) || left.isMoved !== left.shown.includes('/ Rent'));
      assert.deepEqual(wrong, [], inAnotherViewer ? 'in another viewer' : 'in this viewer');
    }
  });
}

// Its answer was lost on the way, and the reader asks for it again. It is not to be told that the note was not moved
test('A note moved once more to the desk that it was moved to is told to be moved', async () => {
  const { move, shown } = await noteToMove();

  const answers = [await move(), await move()];

  assert.deepEqual([answers.map((left) => left?.map(({ text }) => text)), await shown()], [[['Keep'], ['Keep']], 'Keep / Rent, Food']);
});

// Each move holds the desk that the note leaves, and waits for the one it goes to: at once, the two would wait for each other.
test("Two notes that go to each other's desks at once both get there", { timeout: 20_000 }, async () => {
  const { desks, folder, move, shown } = await noteToMove();

  await Promise.all([move(), desks.moveNote('next', 'n3', deskPathIn(folder('acme'), 'orders'))]);

  assert.equal(await shown(), 'Food, Keep / Rent');
});

test('A note stays on its desk when the one it is to go to is not there any more', async () => {
  const { desks, folder, notesOf } = desksOf({ task: { startedIn: 'acme/billing-fix', workspace: 'orders' } });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'First') });
  const gone = deskPathIn(folder('shop'), 'gone');

  const left = await desks.moveNote('task', 'n1', gone);

  assert.deepEqual([left, await notesOf('task'), existsSync(gone)], [undefined, ['First'], false]);
});

// A project may be opened by its path in one session, and by a link to its folder in another.
test('A desk that a link leads to as well is offered once, and a note put onto it from itself stays', async (t) => {
  const { desks, folder, notesOf } = desksOf({ task: { startedIn: 'acme', workspace: 'orders' }, linked: { startedIn: 'link', gone: true } });
  await desks.changeNotes('task', { action: 'add', note: note('n1', 'First') });
  try {
    symlinkSync(folder('acme'), folder('link'), 'junction');
  } catch {
    return t.skip('this system makes no links here');
  }

  const { offered } = await desks.state('linked');
  const left = await desks.moveNote('linked', 'n1', deskPathIn(folder('acme'), 'orders'));

  assert.deepEqual({ offered: offered.map(({ path }) => path), left, notes: await notesOf('task') }, { offered: [deskPathIn(folder('link'), 'orders')], left: undefined, notes: ['First'] });
});

// By the link the desk has another path.
test('Of the notes put on one desk at once, by its folder and by a link to that, none is lost', async (t) => {
  const { desks, folder, notesOf } = desksOf({ task: { startedIn: 'acme', workspace: 'orders' }, linked: { startedIn: 'link', workspace: 'same orders', gone: true } });
  await desks.create('task', 'release');
  try {
    symlinkSync(folder('acme'), folder('link'), 'junction');
  } catch {
    return t.skip('this system makes no links here');
  }
  await desks.choose('linked', deskPathIn(folder('link'), 'release'));
  const names = Array.from({ length: 12 }, (_, n) => `note ${n}`).sort();

  await Promise.all(names.map((name, n) => desks.changeNotes(n % 2 === 0 ? 'task' : 'linked', { action: 'add', note: note(name, name) })));

  assert.deepEqual((await notesOf('task')).sort(), names);
});

// It is among those offered to others, for it was taken up lately. Its user is to find it there, and to mend it.
test('A desk that cannot be read is told of by the name of its file, and keeps no session from another', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { desks, folder } = desksOf({ task: { startedIn: 'acme', workspace: 'orders' }, plain: { startedIn: 'acme' }, other: { startedIn: 'shop', workspace: 'shop' } });
  await desks.create('other', 'shop');
  await desks.create('task', 'release');
  writeFileSync(deskPathIn(folder('acme'), 'release'), '{"name":"Release of May","notes":7}');

  const told = await Promise.all(['task', 'plain', 'other'].map(async (id) => {
    const { current, offered } = await desks.state(id);
    return [current?.name, offered.map(({ name, trouble }) => [name, trouble !== undefined])];
  }));

  const [release, shop] = [['release', true], ['shop', false]];
  assert.deepEqual(told, [['release', [release, shop]], ['release', [release, shop]], ['shop', [shop, release]]]);
  await assert.rejects(desks.at('task'), /release\.json/);
  await assert.rejects(desks.changeNotes('plain', { action: 'add', note: note('n1', 'Rent') }), /release\.json/);
  await assert.rejects(desks.choose('other', deskPathIn(folder('acme'), 'release')), /release\.json/);
});

test('While the file of the desks chosen is broken no desk is chosen, and the file is left as it is', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { desks, registry, folder } = desksOf({ task: { startedIn: 'acme', workspace: 'orders' } });
  const desk = deskPathIn(folder('acme'), 'release');
  await createDeskFiles().make(desk, 'release');
  mkdirSync(join(registry, '..'));
  for (const broken of ['{"workspaces":{', '7']) {
    writeFileSync(registry, broken);

    await assert.rejects(desks.choose('task', desk), /desks\.json/);

    assert.equal(readFileSync(registry, 'utf8'), broken);
  }
});
