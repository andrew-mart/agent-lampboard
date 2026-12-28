import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { atEveryMoment, lockForReplacing } from '../test-support/file-system.js';
import { stillHeld } from '../test-support/still-held.js';
import { tempDir } from '../test-support/temp-dir.js';
import { changePins } from '../public/model/pins.js';
import { createDeskFiles, deskFolder, deskPathIn, withNoteChange } from '../server/desk-files.js';

/** @type {import('../public/model/notes.js').Note} */
const plan = { id: 'n1', text: '# Plan\n- ship it', at: '2026-10-31T09:00:00.000Z', shown: 'inline' };

// A desk is a file in its folder's .desks — its notes, their history, its pinned files — the pinned files' paths kept
// relative to the folder, so the desk goes on naming the same files wherever the folder is; read back, they are whole
test('deskFiles_Should_KeepNotesHistoryAndPins_PinsRelativeToDeskFolderInFile', async () => {
  const folder = join(tempDir('desk-files-'), 'shop');
  const files = createDeskFiles();
  const path = deskPathIn(folder, 'Shop / checkout');
  const spec = { path: join(folder, 'docs', 'spec.md'), at: '2026-10-31T09:01:00.000Z' };
  const outside = { path: join(folder, '..', 'billing', 'README.md'), at: '2026-10-31T09:02:00.000Z', name: 'Billing' };
  /** @type {import('../public/model/notes-history.js').NoteStep} */
  const step = { id: 's1', at: '2026-10-31T09:00:00.000Z', action: 'add', before: undefined, after: plan };

  await files.make(path, 'Shop / checkout');
  const made = await files.change(path, (desk) => ({ ...desk, notes: [plan], pins: [spec, outside], history: [step] }));
  const stored = JSON.parse(await readFile(path, 'utf8'));

  assert.deepEqual(
    { path, folder: deskFolder(path), made, read: await files.read(path), stored: stored.pins.map((/** @type {{ path: string }} */ pin) => pin.path) },
    {
      path: join(folder, '.desks', 'Shop - checkout.json'),
      folder,
      made: { name: 'Shop / checkout', notes: [plan], pins: [spec, outside], history: [step] },
      read: { name: 'Shop / checkout', notes: [plan], pins: [spec, outside], history: [step] },
      stored: ['docs/spec.md', '../billing/README.md'],
    },
  );
});

// No file is no desk; the desks of a folder are the files in its .desks
test('deskFiles_Should_ListFoldersDesks', async () => {
  const folder = tempDir('desk-list-');
  const files = createDeskFiles();
  await files.make(deskPathIn(folder, 'checkout'), 'checkout');
  await files.make(deskPathIn(folder, 'billing'), 'billing');
  await writeFile(join(folder, '.desks', 'notes.txt'), 'not a desk');

  assert.deepEqual(
    { none: await files.read(deskPathIn(folder, 'nowhere')), listed: await files.inFolder(folder), empty: await files.inFolder(join(folder, 'none')) },
    { none: undefined, listed: [deskPathIn(folder, 'billing'), deskPathIn(folder, 'checkout')], empty: [] },
  );
});

// Written again, it would be without what the viewer cannot read of it: a note that someone wrote there by hand, or all of them.
test('A file that is no desk, or not all of it can be read, is refused and left as it is', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const path = join(tempDir('desk-broken-'), 'broken.json');
  const files = createDeskFiles();
  for (const broken of [
    '{ not json',
    '7',
    JSON.stringify({ notes: { n1: plan } }),
    JSON.stringify({ notes: [plan, { id: 'n2', text: 'Rent' }] }),
    JSON.stringify({ notes: [plan], pins: [{ path: 'spec.md' }] }),
    JSON.stringify({ notes: [plan], history: [{ id: 's1', at: plan.at, action: 'burn', before: plan }] }),
  ]) {
    await writeFile(path, broken);

    await assert.rejects(files.read(path), /broken\.json/);
    await assert.rejects(files.change(path, (desk) => ({ ...desk, notes: [plan] })), /broken\.json/);
    await assert.rejects(files.make(path, 'broken'), /broken\.json/);

    assert.equal(await readFile(path, 'utf8'), broken);
  }
});

// The folder of the desk itself, pinned on it, had no path there.
test('A desk that an older version wrote is read, and one that leaves out what it has none of', async () => {
  const folder = tempDir('desk-older-');
  const files = createDeskFiles();
  await files.make(deskPathIn(folder, 'checkout'), 'checkout');
  await writeFile(deskPathIn(folder, 'older'), JSON.stringify({ notes: [{ id: 'n1', text: '', at: plan.at }], pins: [{ path: '', at: plan.at, kind: 'folder' }] }));

  assert.deepEqual(await files.read(deskPathIn(folder, 'older')), {
    name: 'older',
    notes: [{ id: 'n1', text: '', at: plan.at, shown: 'inline' }],
    pins: [{ path: folder, at: plan.at, kind: 'folder' }],
    history: [],
  });
});

// Every desk offered is read as often as a page asks for its own, and one with a long history is some megabytes.
test('What is on a desk does not stay in memory once it was read or changed', async () => {
  const { files, shop, path } = await draftDesk({ notes: ['Plan'] });
  const other = deskPathIn(shop, 'other');
  await files.make(other, 'other');
  const told = async () => [await files.read(path), await files.change(other, adding('Rent')(shop))].map((desk) => new WeakRef(desk?.notes ?? []));

  assert.equal(await stillHeld(await told()), 0);
});

test('A desk is made only when that is asked, and not over one that is there', async () => {
  const folder = tempDir('desk-make-');
  const files = createDeskFiles();
  const path = deskPathIn(folder, 'checkout');

  const none = await files.change(path, (desk) => ({ ...desk, notes: [plan] }));
  const listed = await files.inFolder(folder);
  await files.make(path, 'checkout');
  await files.change(path, (desk) => ({ ...desk, notes: [plan] }));
  await files.make(path, 'another');

  assert.deepEqual([none, listed, await files.read(path)], [undefined, [], { name: 'checkout', notes: [plan], pins: [], history: [] }]);
});

/**
 * What another viewer does with a desk; the paths are in the folder shop.
 * @typedef {(shop: string) => (desk: import('../server/desk-files.js').Desk) => import('../server/desk-files.js').Desk} ChangeOfDesk
 */
/** @param {string} text — of a new note @returns {ChangeOfDesk} */
const adding = (text) => () => (desk) => withNoteChange(desk, { action: 'add', note: { ...plan, id: text, text } });
/** @param {string} text — is what the first note says then @returns {ChangeOfDesk} */
const writing = (text) => () => (desk) => withNoteChange(desk, { action: 'edit', id: 'Plan', text });
/** @param {string} name @returns {ChangeOfDesk} */
const pinning = (name) => (shop) => (desk) => ({ ...desk, pins: changePins(desk.pins, { action: 'add', pin: { path: join(shop, name), at: '2026-10-31T09:03:00.000Z' } }) });
/** @param {string} name @returns {ChangeOfDesk} */
const unpinning = (name) => (shop) => (desk) => ({ ...desk, pins: changePins(desk.pins, { action: 'remove', path: join(shop, name) }) });

/**
 * A desk in draft, a folder in shop. A file in draft is pinned on it, and shop itself, where the tests move it to.
 * @param {{ notes?: readonly string[] }} [on]
 */
async function draftDesk({ notes = [] } = {}) {
  const shop = tempDir('desk-move-');
  const draft = join(shop, 'draft');
  const files = createDeskFiles();
  const path = deskPathIn(draft, 'checkout');
  /** @type {readonly import('../public/model/pins.js').Pin[]} */
  const pins = [{ path: join(draft, 'spec.md'), at: '2026-10-31T09:01:00.000Z' }, { path: shop, at: '2026-10-31T09:02:00.000Z', kind: 'folder' }];
  await files.make(path, 'checkout');
  await files.change(path, (desk) => ({ ...desk, pins }));
  for (const text of notes) await files.change(path, adding(text)(shop));
  return { files, shop, draft, path, pins };
}

// A desk moved to another folder goes into its .desks, its pinned files still the same files — their paths kept relative
// to the new folder — and is gone from the old one, once whoever follows it knows the new place
test('deskFiles_Should_MoveDeskToAnotherFolder_ItsPinsStillTheSameFiles', async () => {
  const { files, shop, draft, path, pins } = await draftDesk();
  const target = deskPathIn(shop, 'checkout');
  /** @type {unknown[]} */
  const followed = [];

  const moved = await files.move(path, shop, async (from, to) => void followed.push([from, to], await readdir(join(draft, '.desks')), await readdir(join(shop, '.desks'))));

  assert.deepEqual(
    { moved, followed, pins: (await files.read(target))?.pins, stored: JSON.parse(await readFile(target, 'utf8')).pins, left: await readdir(join(draft, '.desks')), again: await files.move(path, join(shop, 'other'), async () => undefined) },
    {
      moved: { ok: true, path: target },
      followed: [[path, target], ['checkout.json'], ['checkout.json']],
      pins,
      stored: [{ path: 'draft/spec.md', at: '2026-10-31T09:01:00.000Z' }, { path: '.', at: '2026-10-31T09:02:00.000Z', kind: 'folder' }],
      left: [],
      again: undefined,
    },
  );
});

test('A desk does not move onto another of its name', async () => {
  const { files, shop, draft, path } = await draftDesk();
  await mkdir(join(shop, '.desks'));
  await writeFile(deskPathIn(shop, 'checkout'), '{}');

  const moved = await files.move(path, shop, async () => assert.fail('nobody is to follow it'));

  assert.deepEqual([moved, await readFile(deskPathIn(shop, 'checkout'), 'utf8'), await files.inFolder(draft)], [{ ok: false, error: 'exists' }, '{}', [path]]);
});

// Those who followed the desk to the new place are to come back with it.
test('A desk that cannot go from its old place stays there, and nowhere else', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { files, shop, draft, path, pins } = await draftDesk();
  const target = deskPathIn(shop, 'checkout');
  /** @type {[from: string, to: string][]} */
  const followed = [];
  const letGo = lockForReplacing(t, path);

  await assert.rejects(files.move(path, shop, async (from, to) => void followed.push([from, to])), /checkout\.json/);
  const left = { followed, there: await files.inFolder(shop), here: await files.inFolder(draft), pins: (await files.read(path))?.pins };
  letGo();

  assert.deepEqual(left, { followed: [[path, target], [target, path]], there: [], here: [path], pins });
  assert.deepEqual(await files.move(path, shop, async () => undefined), { ok: true, path: target });
});

// Someone has found it there and gone on with it, and another at the old place. What waited for the file there, and is put on it
// once the move has let go of it, comes along. The file is left behind, and the log tells of it.
test('A desk that is changed at the new place already stays there, though its file cannot go from the old one', async (t) => {
  /** Whoever has the file open lets go of it once the log tells that it cannot go. @type {(() => void) | undefined} */
  let letGo;
  const told = t.mock.method(console, 'error', () => letGo?.());
  const { files, shop, draft, path } = await draftDesk();
  const target = deskPathIn(shop, 'checkout');
  const others = createDeskFiles();
  /** @type {[from: string, to: string][]} */
  const followed = [];
  /** @type {Promise<unknown> | undefined} */
  let waiting;

  const moved = await files.move(path, shop, async (from, to) => {
    followed.push([from, to]);
    waiting = files.change(path, adding('Waited')(shop));
    await others.change(target, adding('There')(shop));
    await others.change(path, adding('Here')(shop));
    letGo = lockForReplacing(t, path);
  });
  await waiting;

  assert.deepEqual(
    { moved, followed, there: (await files.read(target))?.notes.map(({ text }) => text), here: await files.inFolder(draft) },
    { moved: { ok: true, path: target }, followed: [[path, target]], there: ['Waited', 'Here', 'There'], here: [path] },
  );
  assert.ok(told.mock.calls.some(({ arguments: [line] }) => String(line).includes(path) && String(line).includes(target)), 'the log tells of both places');
});

test('A desk that nobody can follow stays where it was, and nowhere else', async () => {
  const { files, shop, draft, path } = await draftDesk();

  await assert.rejects(files.move(path, shop, async () => assert.fail('the choices cannot be written')), /choices/);

  assert.deepEqual([await files.inFolder(shop), await files.inFolder(draft)], [[], [path]]);
});

// One may have found the desk at the old place just before, and another at the new one already. Nobody's words are lost, though
// both write in one note.
for (const { where, atOld, atNew, notes, pins } of [
  { where: 'at the old place', atOld: [writing('Shipped'), adding('Rent'), unpinning('draft/spec.md')], atNew: [], notes: ['Rent', 'Shipped'], pins: [''] },
  { where: 'at both places', atOld: [writing('Shipped'), adding('Rent'), pinning('docs'), unpinning('')], atNew: [adding('Food'), unpinning('draft/spec.md')], notes: ['Rent', 'Food', 'Shipped'], pins: ['docs'] },
  { where: 'in one note at both places', atOld: [writing('Shipped')], atNew: [writing('Dropped')], notes: ['Shipped', 'Dropped'], pins: ['draft/spec.md', ''] },
]) {
  test(`What other viewers change ${where} of a desk while it is moved goes with it`, async () => {
    const { files, shop, draft, path } = await draftDesk({ notes: ['Plan'] });
    const others = createDeskFiles();

    await files.move(path, shop, async (from, to) => {
      for (const change of atNew) await others.change(to, change(shop));
      for (const change of atOld) await others.change(from, change(shop));
    });

    const desk = await files.read(deskPathIn(shop, 'checkout'));
    const texts = desk?.notes.map(({ text }) => text);
    assert.deepEqual([texts, desk?.pins.map((pin) => pin.path), await files.inFolder(draft)], [notes, pins.map((name) => join(shop, name)), []]);
    assert.deepEqual(texts?.filter((text) => !desk?.history.some(({ after }) => after?.text === text)), [], 'its history tells of all of them');
  });
}

// Another viewer goes on with a note at the old place as soon as the desk is at both, and with the desk at the new one. A third
// goes on with that note too, at each moment in turn: so the desk may be written on after it was brought together once.
test('The words that other viewers add to a note at any moment of its move are on the desk in the end', async (t) => {
  /** @param {string} word @returns {(desk: import('../server/desk-files.js').Desk) => import('../server/desk-files.js').Desk} */
  const goingOnWith = (word) => (desk) => withNoteChange(desk, { action: 'edit', id: 'Plan', text: `${desk.notes.find(({ id }) => id === 'Plan')?.text}, ${word}` });
  const moments = await atEveryMoment(t, async () => {
    const { files, shop, path } = await draftDesk({ notes: ['Plan'] });
    const target = deskPathIn(shop, 'checkout');
    const [second, third] = [createDeskFiles(), createDeskFiles()];
    return {
      work: () => files.move(path, shop, async (from, to) => {
        await second.change(to, adding('Food')(shop));
        await second.change(from, goingOnWith('rent'));
      }),
      other: async () => (await third.change(path, goingOnWith('Ann'))) ?? third.change(target, goingOnWith('Ann')),
      left: async () => (await files.read(target))?.notes.map(({ text }) => text).sort().join(' | '),
    };
  }, { apart: true });

  // the last where they were written at both places
  const allOfThem = ['Food | Plan, Ann, rent', 'Food | Plan, rent, Ann', 'Food | Plan, Ann | Plan, rent'];
  assert.deepEqual(moments.filter(({ left }) => !allOfThem.includes(left ?? '')), []);
});

// A move holds the file that the desk leaves, and waits for the one it goes to. Two that cross would wait for each other.
test('Desks are moved one at a time', async () => {
  const [one, other] = [await draftDesk(), await draftDesk()];
  const files = createDeskFiles();
  /** @type {string[]} */
  const followed = [];

  await Promise.all([
    files.move(one.path, one.shop, async () => {
      followed.push('the first begins');
      await delay(30);
      followed.push('the first ends');
    }),
    files.move(other.path, other.shop, async () => void followed.push('the second')),
  ]);

  assert.deepEqual(followed, ['the first begins', 'the first ends', 'the second']);
});

// Each is moved by a viewer of its own, and those who know it by its path are led to where it is in the end.
test('Of two desks of one name moved into one folder at once, one gets there and the other stays where it is', async (t) => {
  const moments = await atEveryMoment(t, async () => {
    const root = tempDir('desk-move-');
    const [draft, old] = [join(root, 'draft'), join(root, 'old')];
    /** @type {string[]} */
    const refused = [];
    /** Where the desk of each folder is taken to be. @type {Record<string, string>} */
    const ledTo = {};
    /** @param {string} folder @returns the move of a desk out of this folder, with a note on it that tells the folder */
    const moveOutOf = async (folder) => {
      const files = createDeskFiles();
      const path = deskPathIn(folder, 'checkout');
      ledTo[folder] = path;
      await files.make(path, 'checkout');
      await files.change(path, (desk) => ({ ...desk, notes: [{ ...plan, id: folder }] }));
      return async () => {
        const moved = await files.move(path, root, async (_from, to) => void (ledTo[folder] = to));
        if (moved?.ok === false) refused.push(moved.error);
      };
    };
    return {
      work: await moveOutOf(draft),
      other: await moveOutOf(old),
      left: async () => {
        const [first, second] = [ledTo[draft] ?? '', ledTo[old] ?? ''];
        const noteAt = async (/** @type {string} */ path) => (await createDeskFiles().read(path))?.notes.map(({ id }) => id).join();
        return { refused, moved: [first, second].filter((path) => deskFolder(path) === root).length, isDraftThere: (await noteAt(first)) === draft, isOldThere: (await noteAt(second)) === old };
      },
    };
  }, { apart: true });

  const isRight = { refused: ['exists'], moved: 1, isDraftThere: true, isOldThere: true };
  assert.deepEqual(moments.map(({ left }) => left), moments.map(() => isRight));
});
