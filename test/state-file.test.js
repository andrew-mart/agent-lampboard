import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { chmod, link, lstat, mkdir, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { atEveryMoment, lockForReading, lockForReplacing, refuseLinks } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { count, recordOf } from '../public/model/narrow.js';
import { createStateFile } from '../server/state-file.js';

/** The file is in a folder of its own. */
const fruitFile = () => join(tempDir('state-file-'), 'fruit.json');

/**
 * How many of each fruit there are.
 * @param {string} file
 * @param {{ startsOver?: boolean }} [options]
 */
const fruitIn = (file, { startsOver = false } = {}) => createStateFile(file, { what: 'fruit counts', empty: {}, parse: (json) => recordOf(json, count), startsOver });

/** @param {string} name @returns {(fruit: Record<string, number>) => Record<string, number>} */
const oneMore = (name) => (fruit) => ({ ...fruit, [name]: (fruit[name] ?? 0) + 1 });

/** @param {string} file */
const contentOf = (file) => readFile(file, 'utf8');
/** What is in the file's folder beside it. @param {string} file */
const beside = async (file) => (await readdir(dirname(file))).filter((name) => name !== basename(file));

test('A value is kept over a restart, and its folder is made for it', async () => {
  const file = join(tempDir('state-file-'), 'made', 'fruit.json');

  const before = await fruitIn(file).read();
  const changed = await fruitIn(file).change(oneMore('kiwi'));

  assert.deepEqual([before, changed, await fruitIn(file).read()], [{}, { kiwi: 1 }, { kiwi: 1 }]);
});

test('A file removed while the viewer runs leaves the empty value', async () => {
  const file = fruitFile();
  const fruit = fruitIn(file);
  await fruit.change(oneMore('kiwi'));
  await rm(file);

  assert.deepEqual([await fruit.tryRead(), await fruit.change(oneMore('fig'))], [{}, { fig: 1 }]);
});

// Each change is made on what the one before left. A read that is asked after a change tells it.
test('Changes asked at once are all made, one after another', async () => {
  const fruit = fruitIn(fruitFile());

  void fruit.change(oneMore('kiwi'));
  void fruit.change(oneMore('fig'));
  void fruit.change(oneMore('kiwi'));

  assert.deepEqual(await fruit.read(), { kiwi: 2, fig: 1 });
});

// The other viewer makes its change at each moment of this one's in turn.
for (const { what, held, links } of [
  { what: 'a file', held: { plum: 1 }, links: true },
  { what: 'a file that is not there yet', held: undefined, links: true },
  { what: 'a file that is not there yet, on a disk that makes no links', held: undefined, links: false },
]) {
  test(`Of two viewers that change ${what} at once, neither loses its change`, async (t) => {
    if (!links) refuseLinks(t);
    const moments = await atEveryMoment(t, async () => {
      const file = fruitFile();
      if (held !== undefined) await writeFile(file, JSON.stringify(held));
      const [one, other] = [fruitIn(file), fruitIn(file)];
      return { work: () => one.change(oneMore('kiwi')), other: () => other.change(oneMore('fig')), left: async () => ({ fruit: await one.read(), beside: await beside(file) }) };
    }, { apart: true });

    assert.deepEqual(moments.filter(({ left }) => !isDeepStrictEqual(left, { fruit: { ...held, kiwi: 1, fig: 1 }, beside: [] })), []);
  });
}

// Written into, the file would be cut short by a viewer stopped in the middle. A second name of the old file shows that
// it was replaced, and left as it was.
test('The file is replaced as a whole, never written into', async () => {
  const file = fruitFile();
  await writeFile(file, '{"kiwi":1}');
  await link(file, `${file} too`);

  await fruitIn(file).change(oneMore('kiwi'));

  assert.deepEqual([await contentOf(`${file} too`), JSON.parse(await contentOf(file))], ['{"kiwi":1}', { kiwi: 2 }]);
});

test('A change that changes nothing leaves the file alone', async () => {
  const file = fruitFile();
  const fruit = fruitIn(file);
  await fruit.change(oneMore('kiwi'));
  const before = await stat(file);

  await fruit.change((held) => ({ ...held }));

  assert.equal((await stat(file)).ino, before.ino);
});

// People keep their settings in a folder of their own, and link them into the viewer's: each file, or the folder whole. A
// link may lead to a file that is not there yet.
test('A linked file is changed where it is, and stays linked', async (t) => {
  const root = tempDir('state-file-');
  const settings = join(root, 'settings');
  await mkdir(join(settings, 'lampboard'), { recursive: true });
  const linked = join(root, 'lampboard');
  const links = [
    { from: join(settings, 'lampboard', 'fruit.json'), to: join(settings, 'fruit.json') },
    { from: join(settings, 'lampboard', 'later.json'), to: join('..', 'later.json') },
  ];
  try {
    await symlink(join(settings, 'lampboard'), linked, 'junction');
    for (const { from, to } of links) await symlink(to, from);
  } catch {
    return t.skip('this system makes no links here');
  }
  await writeFile(join(settings, 'fruit.json'), '{"kiwi":1}');

  await fruitIn(join(linked, 'fruit.json')).change(oneMore('kiwi'));
  await fruitIn(join(linked, 'later.json')).change(oneMore('fig'));

  assert.deepEqual(
    {
      fruit: JSON.parse(await contentOf(join(settings, 'fruit.json'))),
      later: JSON.parse(await contentOf(join(settings, 'later.json'))),
      links: await Promise.all(links.map(async ({ from }) => (await lstat(from)).isSymbolicLink())),
      folders: [await readdir(settings), await readdir(linked)],
    },
    { fruit: { kiwi: 2 }, later: { fig: 1 }, links: [true, true], folders: [['fruit.json', 'lampboard', 'later.json'], ['fruit.json', 'later.json']] },
  );
});

test('The file keeps its mode, one that starts over too', { skip: process.platform === 'win32' }, async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const file = fruitFile();
  const modes = [];
  for (const [content, mode] of /** @type {const} */ ([['{"kiwi":1}', 0o600], ['{"kiwi":1}', 0o666], ['{"kiwi":', 0o600]])) {
    await writeFile(file, content);
    await chmod(file, mode);
    await fruitIn(file, { startsOver: true }).change(oneMore('kiwi'));
    modes.push((await stat(file)).mode & 0o777);
  }

  assert.deepEqual(modes, [0o600, 0o666, 0o600]);
});

// One failed read would else be taken for an empty file, and the change alone would be written over everything in it.
test('A file that cannot be read is never written over', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const file = fruitFile();
  await writeFile(file, '{"kiwi":1}');
  const fruit = fruitIn(file, { startsOver: true });
  await fruit.read();
  const letGo = lockForReading(t, file);

  await assert.rejects(fruit.read(), /Cannot read the fruit counts in .*fruit\.json/);
  await assert.rejects(fruit.change(oneMore('fig')), /Cannot read the fruit counts/);
  const locked = { shown: await fruit.tryRead(), changed: await fruit.tryChange(oneMore('fig')), beside: await beside(file) };
  letGo();

  assert.deepEqual(
    { locked, held: await fruit.read(), changed: await fruit.tryChange(oneMore('fig')) },
    { locked: { shown: { kiwi: 1 }, changed: undefined, beside: [] }, held: { kiwi: 1 }, changed: { kiwi: 1, fig: 1 } },
  );
});

// Every look at the file meets a lasting trouble again.
test('A trouble is told in the log once while it lasts, and again when it comes back', async (t) => {
  const told = t.mock.method(console, 'error', () => undefined);
  const file = fruitFile();
  const fruit = fruitIn(file);
  const lines = [];
  for (const content of ['{"kiwi":1}', '{"kiwi":', '{"kiwi":1}', '{"kiwi":']) {
    await writeFile(file, content);
    for (const _look of [1, 2, 3]) await fruit.tryRead();
    lines.push(told.mock.callCount());
  }

  assert.deepEqual(lines, [0, 1, 1, 2]);
});

test('A trouble with reading and one with writing are told once each, though they take turns', async (t) => {
  const told = t.mock.method(console, 'error', () => undefined);
  const file = fruitFile();
  await writeFile(file, '{"kiwi":');
  const fruit = fruitIn(file, { startsOver: true });
  lockForReplacing(t, file);

  for (const _look of [1, 2, 3]) {
    await fruit.tryRead();
    await fruit.tryChange(oneMore('fig'));
  }

  assert.deepEqual(told.mock.calls.map((call) => /Cannot (read|write)/.exec(String(call.arguments[0]))?.[1]), ['read', 'write']);
});

// The file may be cut short, or hold something else. Its user made what was in it, and is told what to do.
test('A broken file is left as it is, and a change to it is refused', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const cases = {
    '': /fruit\.json: it is not valid JSON; fix or remove the file/,
    '{"kiwi":': /fruit\.json: it is not valid JSON; fix or remove the file/,
    '["kiwi"]': /fruit\.json: it is JSON, but not such as the viewer writes for the fruit counts; fix or remove the file/,
  };
  for (const [broken, message] of Object.entries(cases)) {
    const file = fruitFile();
    await writeFile(file, broken);
    const fruit = fruitIn(file);

    await assert.rejects(fruit.read(), message);
    await assert.rejects(fruit.change(oneMore('fig')), message);

    assert.deepEqual([await fruit.tryRead(), await contentOf(file), await beside(file)], [{}, broken, []], broken);
  }
});

// The file gets a name of its own, so that one broken before is not lost either. The log tells the name. When the file
// breaks while the viewer runs, the value goes on from what it was last.
test('A broken file whose value starts over is put aside by the next change, each under a name of its own', async (t) => {
  // both at one moment
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const told = t.mock.method(console, 'error', () => undefined);
  const file = fruitFile();
  const fruit = fruitIn(file, { startsOver: true });
  await writeFile(file, '{"kiwi":');
  const shown = await fruit.tryRead();
  const first = await fruit.change(oneMore('fig'));
  await writeFile(file, '["fig"]');
  const next = await fruit.change(oneMore('fig'));

  const aside = await beside(file);
  const lines = told.mock.calls.map((call) => String(call.arguments[0]));
  assert.deepEqual(
    { shown, first, next, held: await fruit.read(), aside: (await Promise.all(aside.map((name) => contentOf(join(dirname(file), name))))).sort() },
    { shown: {}, first: { fig: 1 }, next: { fig: 2 }, held: { fig: 2 }, aside: ['["fig"]', '{"kiwi":'] },
  );
  assert.ok(aside.every((name) => lines.some((line) => line.includes(name))), lines.join('\n'));
});

// A viewer of an older version writes into its files, and one of them may be read before it is whole.
test('A file that is being written is not put aside', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const file = fruitFile();
  await writeFile(file, '"half of it"');
  const fruit = createStateFile(file, {
    what: 'fruit counts',
    empty: {},
    parse: (json) => {
      if (json === 'half of it') writeFileSync(file, '{"kiwi":1}');
      return recordOf(json, count);
    },
    startsOver: true,
  });

  assert.deepEqual([await fruit.change(oneMore('fig')), await beside(file)], [{ kiwi: 1, fig: 1 }, []]);
});

// Windows lets nobody take the place of a file that another program has open: a virus scanner, or whoever reads it just then.
test('A file that another program has open for a moment is changed as soon as that lets go of it', async (t) => {
  const told = t.mock.method(console, 'error', () => undefined);
  const file = fruitFile();
  await writeFile(file, '{"kiwi":1}');
  lockForReplacing(t, file, { times: 2 });

  const changed = await fruitIn(file).change(oneMore('fig'));

  assert.deepEqual([changed, JSON.parse(await contentOf(file)), await beside(file), told.mock.callCount()], [{ kiwi: 1, fig: 1 }, { kiwi: 1, fig: 1 }, [], 0]);
});

test('What is written into a file while a change waits for whoever has it open is kept', async (t) => {
  const file = fruitFile();
  await writeFile(file, '{"kiwi":1}');
  lockForReplacing(t, file, { times: 1, atLast: () => writeFileSync(file, '{"plum":1}') });

  assert.deepEqual(await fruitIn(file).change(oneMore('fig')), { plum: 1, fig: 1 });
});

test('A change that cannot be written is refused, and nothing is left beside the file', async (t) => {
  const told = t.mock.method(console, 'error', () => undefined);
  const file = fruitFile();
  const fruit = fruitIn(file);
  for (const kiwi of [1, 2]) {
    await fruit.change(oneMore('kiwi'));
    const letGo = lockForReplacing(t, file);

    await assert.rejects(fruit.change(oneMore('fig')), /Cannot write the fruit counts to .*fruit\.json/);
    letGo();

    assert.deepEqual([JSON.parse(await contentOf(file)), await beside(file), told.mock.callCount()], [{ kiwi }, [], kiwi]);
  }
});

// The name is taken by an empty file there first, which would be a broken one to every viewer.
test('A file that cannot be begun on a disk that makes no links leaves nothing behind', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const file = fruitFile();
  refuseLinks(t);
  lockForReplacing(t, dirname(file));

  await assert.rejects(fruitIn(file).change(oneMore('kiwi')), /Cannot write the fruit counts/);

  assert.deepEqual(await readdir(dirname(file)), []);
});

// What goes on in spite of trouble is not to go on in spite of a mistake in our own code.
test('A mistake in a change, or in how the file is read, is no trouble with the file', async () => {
  const file = fruitFile();
  await writeFile(file, '{"kiwi":1}');
  const mistaken = createStateFile(file, { what: 'fruit counts', empty: {}, parse: () => assert.fail('a mistake'), startsOver: true });

  await assert.rejects(fruitIn(file).tryChange(() => assert.fail('a mistake')), /a mistake/);
  await assert.rejects(mistaken.tryRead(), /a mistake/);
  await assert.rejects(mistaken.tryChange(() => ({})), /a mistake/);

  assert.deepEqual([await contentOf(file), await beside(file)], ['{"kiwi":1}', []]);
});

// The new content is written beside the file first. A viewer killed then leaves it there. Another one may be writing now.
test('What a killed viewer left beside the file goes an hour later, with the next change', async () => {
  const file = fruitFile();
  const names = ['fruit.json.0b6f8a52-1c1e-4b57-9d39-7f1f3b1c2d4e.tmp', 'fruit.json.5e3a9c10-77aa-4f0e-8b11-0c2d4e6f8a90.tmp', 'figs.json.0b6f8a52-1c1e-4b57-9d39-7f1f3b1c2d4e.tmp', 'fruit.json.mine.tmp'];
  for (const name of names) await writeFile(join(dirname(file), name), '{');
  const twoHoursAgo = Date.now() / 1000 - 7200;
  for (const name of names.toSpliced(1, 1)) await utimes(join(dirname(file), name), twoHoursAgo, twoHoursAgo);

  await fruitIn(file).change(oneMore('kiwi'));

  assert.deepEqual((await beside(file)).sort(), names.slice(1).sort());
});

/** The counts, for which no file is a value of its own. @param {string} file */
const fruitOrNone = (file) => createStateFile(file, { what: 'fruit counts', empty: undefined, parse: (json) => recordOf(json, count), startsOver: false });

// A desk that is moved leaves no file behind.
test('A file whose empty value is undefined goes with a change to it', async () => {
  const file = fruitFile();
  const fruit = fruitOrNone(file);
  const none = await fruit.read();
  await fruit.change(() => ({ kiwi: 1 }));

  const gone = [await fruit.change(() => undefined), await fruit.change((held) => held)];

  assert.deepEqual([none, gone, await fruit.read(), await readdir(dirname(file))], [undefined, [undefined, undefined], undefined, []]);
});

test('A file does not go when another viewer changes it meanwhile', async (t) => {
  const moments = await atEveryMoment(t, async () => {
    const file = fruitFile();
    const [one, other] = [fruitOrNone(file), fruitOrNone(file)];
    await one.change(() => ({ kiwi: 1 }));
    return {
      // while there are kiwis alone in it
      work: () => one.change((held) => (held?.fig === undefined ? undefined : held)),
      other: () => other.change((held) => ({ ...held, fig: 1 })),
      left: () => other.read(),
    };
  }, { apart: true });

  assert.deepEqual(moments.filter(({ left }) => left?.fig !== 1), []);
});
