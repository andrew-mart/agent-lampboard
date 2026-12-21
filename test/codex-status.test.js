import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { parseSessionStatus } from '../public/model/session-status.js';
import { createCodexModels, createCodexScreenStatus } from '../server/codex-status.js';

const models = [{ slug: 'gpt-6-astra', name: 'GPT-6-Astra' }];
/** Codex's screen with nothing sent yet, its footer naming the model. */
const fresh = (/** @type {string} */ named) => ['', '› Ask Codex to do anything', '', `  ~/shop · main · ${named} · Context 0% used`, '  ← for agents · ? for shortcuts'].join('\n');

/**
 * The status as the viewer reads it of a Codex session, from fakes: the pane it
 * runs in — or none — and the screen there, the clock; the screen and the clock changed by the test.
 * @param {{ inPane?: boolean, screen?: { text: string }, clock?: { ms: number } }} [setup]
 */
function screenStatus({ inPane = true, screen = { text: fresh('GPT-6-Astra xhigh') }, clock = { ms: 1000 } } = {}) {
  const reads = { screens: 0 };
  const statusOf = createCodexScreenStatus({
    place: async () => (inPane ? { found: 'pane', pane: 'w1:p1', working: false } : { found: 'elsewhere' }),
    screenOf: async () => {
      reads.screens++;
      return screen.text;
    },
    models: async () => models,
    now: () => clock.ms,
    rereadMs: 2000,
  });
  return { statusOf, reads };
}

// A Codex session has no file before its first message, and the file names its model: till then the footer of its
// terminal does — the model and effort Codex shows there, as of when it was read
test('codexScreenStatus_Should_TellModelAndEffortFromFooter_WhileSessionIsNotWritten', async () => {
  const { statusOf } = screenStatus();

  assert.deepEqual(await statusOf('a1b2c3d4-0000-7000-8000-000000000001'), { at: 1000, model: 'gpt-6-astra', effort: 'xhigh' });
});

test('Concurrent pages share one Codex footer read per session and see a new model setting after expiry', async () => {
  const screen = { text: fresh('GPT-6-Astra xhigh') };
  const clock = { ms: 1000 };
  const { statusOf, reads } = screenStatus({ screen, clock });
  const first = await Promise.all(['one', 'one', 'two', 'one'].map(statusOf));
  assert.deepEqual(first.map((value) => value?.effort), ['xhigh', 'xhigh', 'xhigh', 'xhigh']);
  assert.equal(reads.screens, 2);

  screen.text = fresh('GPT-6-Astra low');
  clock.ms = 3100;
  const next = await Promise.all([statusOf('one'), statusOf('one')]);
  assert.deepEqual(next.map((value) => value?.effort), ['low', 'low']);
  assert.equal(reads.screens, 3);
});

test('A failed shared footer read is retried on the next request', async () => {
  let attempts = 0;
  const statusOf = createCodexScreenStatus({
    place: async () => ({ found: 'pane', pane: 'w1:p1', working: false }),
    screenOf: async () => {
      if (++attempts === 1) throw new Error('Test pane unavailable');
      return fresh('GPT-6-Astra high');
    },
    models: async () => models,
    now: () => 1000,
    rereadMs: 2000,
  });

  const first = await Promise.allSettled([statusOf('one'), statusOf('one')]);
  assert.deepEqual(first.map((reply) => reply.status), ['rejected', 'rejected']);
  assert.equal((await statusOf('one'))?.effort, 'high');
  assert.equal(attempts, 2);
});

test('codexScreenStatus_Should_NeverReadOutsideAPane', async () => {
  const outside = screenStatus({ inPane: false });
  assert.equal(await outside.statusOf('a1b2c3d4-0000-7000-8000-000000000002'), undefined);
  assert.equal(outside.reads.screens, 0);
});

// The session's feed asks for its status every few hundred ms: the screen is read again only so often, and a reading
// that names the same model and effort keeps the time it was first read — the page is told a status once. Another
// model or effort chosen is a new status, as of when it was read
test('codexScreenStatus_Should_ReadScreenOnlySoOften_AndKeepWhenItWasFirstRead_TillTheModelChanges', async () => {
  const screen = { text: fresh('GPT-6-Astra xhigh') };
  const clock = { ms: 1000 };
  const { statusOf, reads } = screenStatus({ screen, clock });
  const id = 'a1b2c3d4-0000-7000-8000-000000000001';
  const first = await statusOf(id);
  clock.ms = 2500;
  const soon = await statusOf(id);
  const readSoon = reads.screens;
  clock.ms = 3500;
  const same = await statusOf(id);
  screen.text = fresh('GPT-6-Astra low');
  clock.ms = 6000;
  const changed = await statusOf(id);

  assert.deepEqual([first, soon, readSoon, same, changed, reads.screens], [
    { at: 1000, model: 'gpt-6-astra', effort: 'xhigh' },
    { at: 1000, model: 'gpt-6-astra', effort: 'xhigh' },
    1,
    { at: 1000, model: 'gpt-6-astra', effort: 'xhigh' },
    { at: 6000, model: 'gpt-6-astra', effort: 'low' },
    3,
  ]);
});

// Codex keeps the models it can run listed in its home: each by the id it writes a session with and the name it shows
// — read anew once Codex lists them again; none before it has listed any
test('codexModels_Should_ListIdAndShownName_ReadAnewWhenCodexListsThemAgain', async () => {
  const file = join(tempDir('ccw-codex-models-'), 'models_cache.json');
  const models = createCodexModels(file);
  const none = await models();
  await writeFile(file, JSON.stringify({ fetched_at: '2026-12-01T10:00:00Z', models: [{ slug: 'gpt-6-astra', display_name: 'GPT-6-Astra', visibility: 'list' }, { slug: 'gpt-6-luna', display_name: 'GPT-6-Luna', visibility: 'hide' }] }));
  const listed = await models();
  await writeFile(file, JSON.stringify({ fetched_at: '2026-12-02T10:00:00Z', models: [{ slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra' }, { slug: 'gpt-6.2-sol' }] }));
  const again = await models();

  assert.deepEqual([none, listed, again], [
    [],
    [
      { slug: 'gpt-6-astra', name: 'GPT-6-Astra' },
      { slug: 'gpt-6-luna', name: 'GPT-6-Luna' },
    ],
    [{ slug: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' }],
  ]);
});

// Codex writing its list anew, half of it there, is read the next time: the models listed before are kept till then
test('codexModels_Should_KeepModelsListedBefore_WhileCodexWritesTheListAnew', async () => {
  const file = join(tempDir('ccw-codex-models-'), 'models_cache.json');
  const models = createCodexModels(file);
  await writeFile(file, JSON.stringify({ models: [{ slug: 'gpt-6-astra', display_name: 'GPT-6-Astra' }] }));
  await models();
  await writeFile(file, '{"fetched_at":"2026-12-02T10:00:00Z","models":[{"slug":"gpt-6.1-te');

  assert.deepEqual(await models(), [{ slug: 'gpt-6-astra', name: 'GPT-6-Astra' }]);
});

test('Codex offers only listed models and their own reasoning levels to the header', async () => {
  const file = join(tempDir('ccw-codex-picker-'), 'models_cache.json');
  await writeFile(file, JSON.stringify({ models: [
    { slug: 'gpt-test', display_name: 'Test', visibility: 'list', default_reasoning_level: 'high',
      supported_reasoning_levels: [{ effort: 'high' }, { effort: 'ultra' }, { effort: 'persistent' }, { effort: 'bad flag' }] },
    { slug: 'private', display_name: 'Private', visibility: 'hide' },
    { slug: 'bad --speed=fast', display_name: 'Bad', visibility: 'list' },
  ] }));

  const models = createCodexModels(file);
  assert.deepEqual(await models.choices(), [{ slug: 'gpt-test', levels: ['high', 'ultra', 'persistent'], defaultLevel: 'high' }]);
});

test('The session header receives extended Codex effort levels from the footer', async () => {
  const screen = { text: fresh('GPT-6-Astra ultra') };
  const clock = { ms: 0 };
  const { statusOf } = screenStatus({ screen, clock });
  const first = parseSessionStatus(await statusOf('session'));
  screen.text = fresh('GPT-6-Astra persistent');
  clock.ms = 3000;
  const next = parseSessionStatus(await statusOf('session'));
  assert.deepEqual([first?.effort, next?.effort], ['ultra', 'persistent']);
});
