import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lockForReading } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { parseHistory } from '../public/model/history.js';
import { createSessionHistory } from '../server/session-history.js';

/** @typedef {Parameters<ReturnType<typeof createSessionHistory>['saw']>[0]} Running */

/** @param {number} minutes after 10:00 */
const at = (minutes) => Date.UTC(2026, 9, 12, 10) + Math.round(minutes * 60_000);

/**
 * A session as herdr shows it now, in a tab of the shop workspace. The terminal of a tab is named after it unless told.
 * @param {string} session
 * @param {string} tab
 * @param {string} [terminal]
 */
const running = (session, tab, terminal = `term_${tab}`) => ({ session, workspace: 'shop', tab, folder: 'D:/dev/shop', terminal });

/**
 * The file of a history, for viewers that look at herdr by a clock set by hand.
 * @param {import('node:test').TestContext} t
 * @param {unknown} [held] what is in the file already
 */
async function historyFile(t, held) {
  t.mock.timers.enable({ apis: ['Date'], now: at(0) });
  const file = join(tempDir('session-history-'), 'workspaces.json');
  if (held !== undefined) await writeFile(file, JSON.stringify(held));
  return {
    file,
    /** Starts a viewer on the file. */
    start() {
      const history = createSessionHistory(file, { startsOver: true });
      return {
        all: history.all,
        /**
         * @param {number} minutes after 10:00
         * @param {Running} sessions
         * @returns what is known once herdr has shown them running
         */
        async sees(minutes, sessions) {
          t.mock.timers.setTime(at(minutes));
          await history.saw(sessions);
          return history.all();
        },
      };
    },
    /** @returns the places in the file, by session */
    held: async () => parseHistory(JSON.parse(await readFile(file, 'utf8'))),
  };
}

test('A session is remembered with where it runs and since when, over a restart too', async (t) => {
  const { start } = await historyFile(t);

  const seen = await start().sees(0, [running('s1', 'review')]);

  assert.deepEqual(seen, { s1: { workspace: 'shop', tab: 'review', earlierTabs: [], terminal: 'term_review', folder: 'D:/dev/shop', firstSeen: at(0), lastSeen: at(0), open: true, note: undefined } });
  assert.deepEqual(await start().all(), seen);
});

// The search finds a session by them. A tab that nobody named has its number alone, and that is no name.
test('A session keeps the names its tab had', async (t) => {
  const { start } = await historyFile(t);
  const viewer = start();
  await viewer.sees(0, [running('s1', '1', 'term_a')]);
  await viewer.sees(1, [running('s1', 'review', 'term_a')]);

  const { s1 } = await viewer.sees(2, [running('s1', 'code-review', 'term_a')]);

  assert.deepEqual([s1?.tab, s1?.earlierTabs], ['code-review', ['review']]);
});

test('What herdr does not tell of a session at one look stays as it was', async (t) => {
  const { start } = await historyFile(t);
  const viewer = start();
  const { s1 } = await viewer.sees(0, [running('s1', 'review')]);

  const history = await viewer.sees(1, [{ session: 's1', workspace: 'shop', tab: undefined, terminal: undefined, folder: undefined }]);

  assert.deepEqual(history.s1, { ...s1, lastSeen: at(1) });
});

test('A session gone from herdr is closed, and stays as it was seen last', async (t) => {
  const { start } = await historyFile(t);
  const viewer = start();
  const { s1 } = await viewer.sees(0, [running('s1', 'review'), running('s2', 'tests')]);

  const history = await viewer.sees(5, [running('s2', 'tests')]);

  assert.deepEqual([history.s1, history.s2?.open], [{ ...s1, open: false }, true]);
});

// The oldest viewers kept the workspace of a session alone.
test('A file of an older viewer is read, less what tells no place', async (t) => {
  const s2 = { workspace: 'web', tab: 'tests', earlierTabs: ['t'], terminal: 'term_65cd', folder: 'D:/web', firstSeen: at(0), lastSeen: at(1), open: true, note: 'flaky' };
  const { start } = await historyFile(t, { s1: 'shop', s2, s3: 42 });

  assert.deepEqual(await start().all(), {
    s1: { workspace: 'shop', tab: undefined, earlierTabs: [], terminal: undefined, folder: undefined, firstSeen: undefined, lastSeen: undefined, open: false, note: undefined },
    s2,
  });
});

// A conversation resumed elsewhere while its tab stays open, with another one in it, goes there alone.
test('A closed tab opened again, one of its conversations resumed in a new one, takes the others along', async (t) => {
  const { start } = await historyFile(t);
  const viewer = start();
  await viewer.sees(0, [running('s1', 'review', 'term_a'), running('s3', 'tests', 'term_b')]);
  await viewer.sees(1, [running('s2', 'review', 'term_a'), running('s4', 'tests', 'term_b')]);
  await viewer.sees(2, [running('s4', 'tests', 'term_b')]);

  const history = await viewer.sees(3, [running('s4', 'tests', 'term_b'), running('s1', 'review', 'term_c'), running('s3', 'tests', 'term_d')]);

  assert.deepEqual(Object.fromEntries(Object.entries(history).map(([session, place]) => [session, place.terminal])), { s1: 'term_c', s2: 'term_c', s3: 'term_d', s4: 'term_b' });
});

// herdr is looked at every few seconds, and the file may hold a year's sessions. The clock may be set back meanwhile.
test('When running sessions were last seen is written once a minute', async (t) => {
  const { start, held } = await historyFile(t);
  const viewer = start();
  const written = [];
  for (const minutes of [0, 0.05, 0.95, 1, 1.05, -30, -29.95]) {
    await viewer.sees(minutes, [running('s1', 'review')]);
    written.push((((await held()).s1?.lastSeen ?? 0) - at(0)) / 60_000);
  }

  assert.deepEqual(written, [0, 0, 0, 1, 1, -30, -30]);
});

test('What changes about a session is written at once', async (t) => {
  const { start, held } = await historyFile(t);
  const viewer = start();
  const open = running('s1', 'review');
  await viewer.sees(0, [open]);
  const written = [];
  for (const changed of [{ workspace: 'garden' }, { tab: 'cart' }, { terminal: 'term_b' }, { folder: 'D:/dev/garden' }, { claudeGpt: true }, undefined]) {
    await viewer.sees(0, changed === undefined ? [] : [Object.assign(open, changed)]);
    const { s1 } = await held();
    written.push([s1?.workspace, s1?.tab, s1?.terminal, s1?.folder, s1?.claudeGpt, s1?.open]);
  }

  assert.deepEqual(written, [
    ['garden', 'review', 'term_review', 'D:/dev/shop', undefined, true],
    ['garden', 'cart', 'term_review', 'D:/dev/shop', undefined, true],
    ['garden', 'cart', 'term_b', 'D:/dev/shop', undefined, true],
    ['garden', 'cart', 'term_b', 'D:/dev/garden', undefined, true],
    ['garden', 'cart', 'term_b', 'D:/dev/garden', true, true],
    ['garden', 'cart', 'term_b', 'D:/dev/garden', true, false],
  ]);
});

// Each viewer looks at herdr while a page of its own is open.
test('Two viewers on one file keep what either saw, each session as it was seen last', async (t) => {
  const { start } = await historyFile(t);
  const [one, other] = [start(), start()];
  await one.sees(0, [running('s1', 'review')]);
  await other.sees(0, [running('s1', 'review')]);
  await one.sees(5, [running('s1', 'review')]);
  await one.sees(5, []);
  await other.sees(6, [running('s2', 'tests')]);

  const seen = [await other.all(), await start().all()].map(({ s1, s2 }) => [s1?.open, s1?.lastSeen, s2?.open, s2?.lastSeen]);

  assert.deepEqual(seen, [[false, at(5), true, at(6)], [false, at(5), true, at(6)]]);
});

// The clock may go back between two starts: its battery is dead, or another system on the computer keeps it in its own way.
test('What herdr shows now stands against a later time in the file', async (t) => {
  const { start, held } = await historyFile(t);
  const both = [running('s1', 'review', 'term_a'), running('s2', 'tests')];
  await start().sees(60, both);
  const viewer = start();
  await viewer.sees(0, both);

  const { s2 } = await viewer.sees(0.1, [running('s1', 'review', 'term_a')]);
  const { s1 } = await viewer.sees(0.2, [running('s1', 'cart', 'term_a')]);
  await viewer.sees(0.3, [running('s1', 'cart', 'term_a')]);

  const inFile = await held();
  assert.deepEqual({ told: [s1?.tab, s1?.open, s2?.open], held: [inFile.s1?.tab, inFile.s1?.open, inFile.s2?.open] }, { told: ['cart', true, false], held: ['cart', true, false] });
  assert.equal(inFile.s1?.lastSeen, at(0.2), 'it is not written at every look');
});

// A viewer that has no command to start it so is not told of it, nor is one that has seen no answer yet.
test('A session keeps the mark of its start through GPT when another viewer is not told of it, until it runs as plain Claude', async (t) => {
  const { start } = await historyFile(t);
  const [one, other] = [start(), start()];
  await one.sees(0, []);
  await other.sees(0, [running('s0', 'tests')]);
  await one.sees(1, [{ ...running('s1', 'review'), claudeGpt: true }]);
  await other.sees(2, [running('s1', 'review')]);
  const closed = await one.sees(3, []);
  const kept = [closed.s1?.claudeGpt, (await start().all()).s1?.claudeGpt];

  await one.sees(4, [{ ...running('s1', 'review'), claudeGpt: false }]);
  await one.sees(5, []);

  assert.deepEqual({ kept, then: (await start().all()).s1?.claudeGpt }, { kept: [true, true], then: false });
});

// What ran and ended meanwhile is there too, and with nothing running now.
test('What was seen while the file could not be read, and what it holds, are there as soon as it can be', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { file, start } = await historyFile(t, { s1: 'garden' });
  const viewer = start();
  const letGo = lockForReading(t, file);
  await viewer.sees(0, [running('s2', 'tests')]);
  await viewer.sees(1, []);
  letGo();

  assert.deepEqual(Object.entries(await viewer.all()).map(([session, place]) => [session, place.workspace, place.open]), [['s1', 'garden', false], ['s2', 'shop', false]]);
});

// To the viewer it looks new then. The file knows the names its tab had, since when it ran, and a note.
test('What the file knew of a session is kept, though it ran while the file could not be read', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const known = { workspace: 'shop', tab: 'review', earlierTabs: ['draft'], terminal: 'term_a', folder: 'D:/dev/shop', firstSeen: at(0), lastSeen: at(5), open: true, note: 'flaky' };
  const { file, start } = await historyFile(t, { s1: known });
  const viewer = start();
  const letGo = lockForReading(t, file);
  await viewer.sees(9, [running('s1', 'code-review', 'term_b')]);
  letGo();
  const { s1 } = await viewer.sees(9, [running('s1', 'code-review', 'term_b')]);

  const place = { ...known, tab: 'code-review', earlierTabs: ['draft', 'review'], terminal: 'term_b', lastSeen: at(9) };
  assert.deepEqual([s1, (await start().all()).s1], [place, place]);
});
