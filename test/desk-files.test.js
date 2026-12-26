import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { atEveryMoment, lockForReplacing } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { createDeskFiles, deskFolder, deskPathIn } from '../server/desk-files.js';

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

// Taken for an empty desk, it would be written over by the next change.
test('A file that is no desk is refused, and left as it is', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const path = join(tempDir('desk-broken-'), 'broken.json');
  const files = createDeskFiles();
  for (const broken of ['{ not json', '7']) {
    await writeFile(path, broken);

    await assert.rejects(files.read(path), /broken\.json/);
    await assert.rejects(files.change(path, (desk) => ({ ...desk, notes: [plan] })), /broken\.json/);
    await assert.rejects(files.make(path, 'broken'), /broken\.json/);

    assert.equal(await readFile(path, 'utf8'), broken);
  }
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

/** A desk in draft, a folder in shop. A file in draft is pinned on it, and shop itself, where the tests move it to. */
async function draftDesk() {
  const shop = tempDir('desk-move-');
  const draft = join(shop, 'draft');
  const files = createDeskFiles();
  const path = deskPathIn(draft, 'checkout');
  /** @type {readonly import('../public/model/pins.js').Pin[]} */
  const pins = [{ path: join(draft, 'spec.md'), at: '2026-10-31T09:01:00.000Z' }, { path: shop, at: '2026-10-31T09:02:00.000Z', kind: 'folder' }];
  await files.make(path, 'checkout');
  await files.change(path, (desk) => ({ ...desk, pins }));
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

test('What was changed at the new place is not removed when the desk cannot go from the old one', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { files, shop, path } = await draftDesk();
  const target = deskPathIn(shop, 'checkout');
  lockForReplacing(t, path);

  await assert.rejects(files.move(path, shop, async (from) => {
    if (from === path) await createDeskFiles().change(target, (desk) => ({ ...desk, notes: [plan] }));
  }), /checkout\.json/);

  assert.deepEqual((await files.read(target))?.notes, [plan]);
});

test('A desk that nobody can follow stays where it was, and nowhere else', async () => {
  const { files, shop, draft, path } = await draftDesk();

  await assert.rejects(files.move(path, shop, async () => assert.fail('the choices cannot be written')), /choices/);

  assert.deepEqual([await files.inFolder(shop), await files.inFolder(draft)], [[], [path]]);
});

// One may have found the desk at the old place just before, and another at the new one already. Each puts a note on it and
// takes its file off.
test('What other viewers change on a desk while it is moved goes with it', async () => {
  const others = createDeskFiles();
  for (const changedAt of [['old'], ['new', 'old']]) {
    const { files, shop, draft, path } = await draftDesk();
    const target = deskPathIn(shop, 'checkout');

    await files.move(path, shop, async () => {
      for (const place of changedAt) await others.change(place === 'old' ? path : target, (desk) => ({ ...desk, notes: [...desk.notes, { ...plan, id: place }], pins: [] }));
    });

    const desk = await files.read(target);
    assert.deepEqual([desk?.notes.map(({ id }) => id), desk?.pins, await files.inFolder(draft)], [changedAt, [], []]);
  }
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

// Each is moved by a viewer of its own. One that has looked at the new place for the last time does not learn of the other.
test('Of two desks of one name moved into one folder at once, one gets there and the other stays where it is', async (t) => {
  const moments = await atEveryMoment(t, async () => {
    const root = tempDir('desk-move-');
    const [draft, old] = [join(root, 'draft'), join(root, 'old')];
    /** @param {string} folder @returns the move of a desk with a note on it out of this folder */
    const moveOutOf = async (folder) => {
      const files = createDeskFiles();
      const path = deskPathIn(folder, 'checkout');
      await files.make(path, 'checkout');
      await files.change(path, (desk) => ({ ...desk, notes: [plan] }));
      return () => files.move(path, root, async () => undefined).catch(() => undefined);
    };
    const notesIn = async (/** @type {string} */ folder) => (await createDeskFiles().read(deskPathIn(folder, 'checkout')))?.notes.length ?? 0;
    return {
      work: await moveOutOf(draft),
      other: await moveOutOf(old),
      left: async () => ({ moved: await notesIn(root), stayed: (await notesIn(draft)) + (await notesIn(old)) }),
    };
  }, { apart: true });

  const wrong = moments.filter(({ left }) => left.moved !== 1 || left.stayed !== 1);
  assert.deepEqual(wrong.map(({ at }) => at), ['rename']);
});
