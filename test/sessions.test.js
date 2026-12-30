import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { appendFile, mkdir, unlink, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { agyHome } from '../test-support/agy-home.js';
import { lockForReading } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { createAgyConversations } from '../server/agy-conversations.js';
import { createSessionIndex, summarizeSession } from '../server/sessions.js';
import { parseLine } from '../server/tail.js';

const at = '2026-10-09T07:02:11.686Z';
/** @param {unknown} value */
const line = (value) => JSON.stringify(value);
const prompt = (/** @type {string} */ text, /** @type {string} */ cwd) =>
  line({ type: 'user', uuid: text, timestamp: at, cwd, gitBranch: 'master', promptSource: 'typed', message: { role: 'user', content: text } });

/** Sums a session up from the lines of its transcript. @param {readonly string[]} lines */
const summaryOf = (lines) => summarizeSession(lines.map(parseLine));

test('summarizeSession_Should_PreferCustomTitleThenLatestAiTitle', () => {
  const lines = [
    prompt('First question', 'D:\\dev\\a'),
    line({ type: 'ai-title', aiTitle: 'Old title' }),
    line({ type: 'custom-title', customTitle: 'My title' }),
    line({ type: 'ai-title', aiTitle: 'New title' }),
  ];

  assert.equal(summaryOf(lines).title, 'My title');
  assert.equal(summaryOf(lines.filter((l) => !l.includes('custom-title'))).title, 'New title');
});

// What was pasted may begin with a blank line, and so may a prompt written in several
test('A session is named by the first line of its first prompt that has words', () => {
  const pasted = '\n\n<pasted_content id="0cf2">\n\n  Water the beds\nand the pots\n</pasted_content id="0cf2">\n';

  assert.deepEqual([[prompt(pasted, 'D:\\dev\\a')], [prompt(' \n ', 'D:\\dev\\a'), prompt('Rake', 'D:\\dev\\a')]].map((lines) => summaryOf(lines).title), ['Water the beds', 'Rake']);
});

// The folder a session is in is the latest one recorded — it may have moved with cd; the folder it started in, its
// project's, the first one
test('summarizeSession_Should_FallBackToFirstPromptLineAndTakeLatestCwd_AndFolderStartedIn', () => {
  const lines = [
    line({ type: 'user', uuid: 'm', timestamp: at, isMeta: true, message: { role: 'user', content: 'internal' } }),
    prompt('Build a viewer\ndetails below', 'C:\\projects\\shop'),
    prompt('Second question', 'C:\\projects\\blog'),
    '{"broken line',
  ];

  assert.deepEqual(summaryOf(lines), { title: 'Build a viewer', cwd: 'C:\\projects\\blog', startedIn: 'C:\\projects\\shop', branch: 'master', kind: 'interactive', lastActivity: Date.parse(at) });
});

test('summarizeSession_Should_TakeLastActivityFromMessagesNotFromServiceRecords', () => {
  const lines = [
    line({ type: 'user', uuid: 'q', timestamp: '2026-10-05T10:00:00.000Z', cwd: 'D:\\dev\\a', message: { role: 'user', content: 'Question' } }),
    line({ type: 'assistant', uuid: 'r', timestamp: '2026-10-05T10:02:00.000Z', cwd: 'D:\\dev\\a', message: { role: 'assistant', model: 'm', content: [] } }),
    // Claude Code adds records like these to old sessions days later, when it restarts
    line({ type: 'system', subtype: 'away_summary', timestamp: '2026-10-10T17:21:00.000Z', cwd: 'D:\\dev\\a', content: 'Summary' }),
    line({ type: 'bridge-session', timestamp: '2026-10-10T17:21:01.000Z' }),
  ];

  assert.equal(summaryOf(lines).lastActivity, Date.parse('2026-10-05T10:02:00.000Z'));
});

/**
 * @param {string} text
 * @param {string} entrypoint — how Claude Code was started: cli, sdk-cli, sdk-ts…
 */
const promptFrom = (text, entrypoint) =>
  line({ type: 'user', uuid: text, timestamp: at, cwd: 'D:\\dev\\notes', entrypoint, promptSource: entrypoint === 'cli' ? 'typed' : 'sdk', message: { role: 'user', content: text } });

test('summarizeSession_Should_TellSessionsDrivenOnlyThroughSdk', () => {
  assert.equal(summaryOf([promptFrom('Name this document', 'sdk-cli')]).kind, 'sdk');
  assert.equal(summaryOf([promptFrom('Build a viewer', 'cli')]).kind, 'interactive');
  assert.equal(summaryOf([promptFrom('Name this document', 'sdk-ts'), promptFrom('Now explain it', 'cli')]).kind, 'interactive', 'resumed in a terminal');
});

test('list_Should_FindLatestFolderBehindHugeLastLine', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  const filler = Array.from({ length: 400 }, (_, index) => prompt(`Question ${index} ${'x'.repeat(700)}`, 'D:\\dev\\a'));
  const screenshot = line({ type: 'user', uuid: 'img', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'y'.repeat(300_000) }] } });
  const lines = [...filler, prompt('After the move', 'D:\\dev\\b'), screenshot];
  await writeFile(join(root, 'D--dev-a', '3f2c9a50-1111-4222-8333-944455556666.jsonl'), `${lines.join('\n')}\n`);

  const [session] = await createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 }).list();

  assert.equal(session?.cwd, 'D:\\dev\\b');
});

test('list_Should_ListEverySessionAndSummarizeRestOnLaterCalls', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  for (let index = 0; index < 20; index++) {
    const id = `3f2c9a50-1111-4222-8333-${String(index).padStart(12, '0')}`;
    await writeFile(join(root, 'D--dev-a', `${id}.jsonl`), `${prompt(`Question ${index}`, 'D:\\dev\\a')}\n`);
  }
  const index = createSessionIndex(root, { summaryBudgetMs: 0, missRetryMs: 0 });

  const first = await index.list();
  const second = await index.list();

  assert.equal(first.length, 20);
  assert.equal(first.filter((session) => session.title !== undefined).length, 16);
  assert.equal(second.filter((session) => session.title !== undefined).length, 20);
});

test('A transcript that cannot be read leaves the other sessions listed, and is listed itself by what its file tells', async (t) => {
  const root = tempDir('csv-');
  const [other, held] = ['3f2c9a50-1111-4222-8333-944455556666', '7d4e1b20-2222-4333-8444-955566667777'];
  await mkdir(join(root, 'D--dev-a'));
  for (const id of [other, held]) await writeFile(join(root, 'D--dev-a', `${id}.jsonl`), prompt(`Asked in ${id}`, 'D:\\dev\\a'));
  const letGo = lockForReading(t, join(root, 'D--dev-a', `${held}.jsonl`));
  const logged = t.mock.method(console, 'error', () => undefined);
  const index = createSessionIndex(root, { summaryBudgetMs: 10_000, missRetryMs: 0 });
  const titles = async () => Object.fromEntries((await index.list()).map(({ id, title }) => [id, title]));

  const whileHeld = [await titles(), await titles(), (await index.info(held))?.id];
  letGo();

  assert.deepEqual(whileHeld, [{ [other]: `Asked in ${other}`, [held]: undefined }, { [other]: `Asked in ${other}`, [held]: undefined }, held]);
  assert.deepEqual(await titles(), { [other]: `Asked in ${other}`, [held]: `Asked in ${held}` });
  assert.deepEqual(logged.mock.calls.map(({ arguments: [said] }) => String(said).includes(`${held}.jsonl`)), [true]);
});

// The list has the sessions of every agent. What keeps those of one from being listed, whatever it is, is no trouble of the others
test('An agent whose sessions cannot be listed leaves those of the others listed, and its own as they were', async (t) => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  const [claude, agy] = ['3f2c9a50-1111-4222-8333-944455556666', '9342f993-b892-4839-845d-ce2d261b092e'];
  await writeFile(join(root, 'D--dev-a', `${claude}.jsonl`), prompt('Check the shop', 'D:\\dev\\a'));
  const conversations = createAgyConversations(await agyHome({ conversations: [{ id: agy, request: 'Count the tests' }], typedIn: [agy] }));
  let isWell = true;
  const list = async () => (isWell ? conversations.list() : Promise.reject(new Error('its folder is on a disk that is gone')));
  const index = createSessionIndex(root, { summaryBudgetMs: 10_000, missRetryMs: 0, agy: { ...conversations, list } });
  const logged = t.mock.method(console, 'error', () => undefined);
  const titles = async () => (await index.list()).map(({ title }) => title).sort();

  const before = await titles();
  isWell = false;
  const meanwhile = [await titles(), await titles()];

  assert.deepEqual([before, meanwhile], [['Check the shop', 'Count the tests'], [before, before]]);
  assert.equal(logged.mock.callCount(), 1);
});

test('changes_Should_RecheckAnIdleTranscriptWithinAMinuteEvenAfterAnInterveningDelta', async (t) => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'shop'));
  const path = join(root, 'shop', '3f2c9a50-1111-4222-8333-000000000001.jsonl');
  await writeFile(path, 'a');
  await utimes(path, 1, 1);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 });
  const first = await index.changes(undefined);
  await appendFile(path, 'b');
  t.mock.timers.tick(30_000);
  const midway = await index.changes(first);
  assert.deepEqual(midway.sessions, []);
  t.mock.timers.tick(30_000);
  const refreshed = await index.changes(midway);
  assert.deepEqual(refreshed.sessions.map((session) => session.size), [2]);
});

test('An old transcript written to is noticed within a minute though the clock of the computer was set back meanwhile', async (t) => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'shop'));
  const path = join(root, 'shop', '3f2c9a50-1111-4222-8333-000000000001.jsonl');
  await writeFile(path, 'a');
  await utimes(path, 1, 1);
  const noon = Date.parse('2026-11-09T12:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: noon });
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 });
  await index.list();

  t.mock.timers.setTime(noon - 3600_000);
  await index.list();
  await appendFile(path, 'b');
  t.mock.timers.tick(60_000);

  assert.deepEqual((await index.list()).map((session) => session.size), [2]);
});

test('A stable directory still reports edits, failed stats and recovery without losing its other rows', async () => {
  const root = tempDir('csv-');
  const dir = join(root, 'shop');
  const first = '3f2c9a50-1111-4222-8333-000000000001';
  const second = '3f2c9a50-1111-4222-8333-000000000002';
  const path = join(dir, first + '.jsonl');
  await mkdir(dir);
  await writeFile(path, 'a');
  await writeFile(join(dir, second + '.jsonl'), 'keep');
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 });
  const sizes = async () => {
    // The directory timestamp can remain unchanged even when a file temporarily disappears.
    await utimes(dir, 1, 1);
    const { sessions } = await index.snapshot();
    return sessions.map((session) => session.size).sort();
  };
  assert.deepEqual(await sizes(), [1, 4]);
  assert.deepEqual(await sizes(), [1, 4]);
  assert.equal((await index.info(first))?.size, 1);
  await appendFile(path, 'b');
  assert.deepEqual(await sizes(), [2, 4]);
  await unlink(path);
  assert.deepEqual(await sizes(), [4]);
  await writeFile(path, 'new');
  assert.deepEqual(await sizes(), [3, 4]);
});

test('list_Should_RefreshAnOldFileAsSoonAsItsSessionIsOpen', async () => {
  const root = tempDir('csv-');
  const id = '3f2c9a50-1111-4222-8333-000000000001';
  const path = join(root, 'shop', `${id}.jsonl`);
  await mkdir(join(root, 'shop'));
  await writeFile(path, 'a');
  await utimes(path, 1, 1);
  /** @type {import('../server/sessions.js').StartedSession[]} */
  const open = [];
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0, started: async () => open });
  await index.list();
  open.push({ id, cwd: '/shop', startedAt: Date.now(), agent: 'claude' });
  await appendFile(path, 'b');
  assert.deepEqual((await index.list()).map((session) => session.size), [2]);
});

test('list_Should_NoticeAddedAndRemovedPartsOfAnIdleCodexSessionImmediately', async () => {
  const codexRoot = tempDir('csv-codex-');
  const dir = join(codexRoot, '2026', '01', '01');
  await mkdir(dir, { recursive: true });
  const id = '01a0d69a-fc7e-7fe1-9d40-9392029cb8a5';
  const first = join(dir, `rollout-01-${id}.jsonl`);
  const next = join(dir, `rollout-02-${id}_01a0d6a1-6035-7851-ac0d-fba569172c88.jsonl`);
  await writeFile(first, 'a');
  await utimes(first, 1, 1);
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });
  const sizes = async () => (await index.list()).map((session) => session.size);
  assert.deepEqual(await sizes(), [1]);
  await writeFile(next, 'bb');
  await utimes(next, 2, 2);
  assert.deepEqual(await sizes(), [3]);
  assert.deepEqual(await sizes(), [3]);
  await unlink(next);
  assert.deepEqual(await sizes(), [1]);
  assert.deepEqual((await index.find(id))?.parts, [{ path: first, end: undefined }]);
  await unlink(first);
  assert.deepEqual(await sizes(), []);
});

test('list_Should_ReuseUnchangedSessionsWhenAnotherFileIsAdded', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'shop'));
  const id = '3f2c9a50-1111-4222-8333-000000000001';
  await writeFile(join(root, 'shop', `${id}.jsonl`), 'a');
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 });
  const [first] = await index.list();
  await writeFile(join(root, 'shop', '3f2c9a50-1111-4222-8333-000000000002.jsonl'), 'b');
  const next = await index.list();
  assert.equal(next.length, 2);
  assert.equal(next.find((session) => session.id === id), first);
});

test('list_Should_KeepTheSameListUntilAnOpenSessionChanges', async () => {
  const started = { id: 'waiting', cwd: '/shop', startedAt: 1, agent: /** @type {const} */ ('claude') };
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, started: async () => [{ ...started }] });
  const first = await index.list();
  assert.equal(await index.list(), first);
  started.cwd = '/library';
  assert.equal((await index.list())[0]?.cwd, '/library');
});

test('changes_Should_ScanAgainForRequestsArrivingDuringAReadAndDateEachResultAtItsStart', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  let reads = 0;
  /** @type {import('../server/sessions.js').StartedSession[]} */
  const open = [];
  const started = async () => {
    reads++;
    const current = [...open];
    await Promise.resolve();
    t.mock.timers.tick(100);
    return current;
  };
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, started });
  const first = index.changes(undefined);
  await Promise.resolve();
  open.push({ id: 'new', cwd: '/shop', startedAt: 1001, agent: 'claude' });
  const [before, after, list] = await Promise.all([first, index.changes(undefined), index.list()]);
  assert.equal(before.version, 1000);
  assert.deepEqual(before.sessions, []);
  assert.equal(after.version, 1100);
  assert.deepEqual(after.sessions.map(({ id }) => id), ['new']);
  assert.deepEqual(list, after.sessions);
  assert.equal(reads, 2);
  assert.deepEqual((await index.changes(before)).sessions, after.sessions);
});

test('snapshot_Should_NoticeAConversationTitleChangeWithoutATranscriptWrite', async () => {
  const root = tempDir('csv-');
  const path = join(root, 'transcript.jsonl');
  await writeFile(path, '');
  const facts = { title: 'First', cwd: '/shop', kind: /** @type {const} */ ('interactive') };
  const agy = { list: async () => [{ id: 'one', path, size: 0, modifiedAt: 1, facts: { ...facts } }], transcriptPath: () => path };
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0, agy });
  const first = await index.snapshot();
  assert.equal((await index.snapshot()).revision, first.revision);
  facts.title = 'Revised';
  const next = await index.snapshot();
  assert.ok(next.revision > first.revision);
  assert.equal(next.sessions[0]?.title, 'Revised');
});

test('changes_Should_NotResendUntitledRowsStillWaitingForTheirSummary', async (t) => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'shop'));
  for (let n = 0; n < 40; n++) {
    const id = `3f2c9a50-1111-4222-8333-${String(n).padStart(12, '0')}`;
    await writeFile(join(root, 'shop', `${id}.jsonl`), prompt('Question', '/shop'));
  }
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 1000 });
  const index = createSessionIndex(root, { summaryBudgetMs: 0, missRetryMs: 0 });
  const first = await index.changes(undefined);
  t.mock.timers.tick(100);
  const next = await index.changes(first);
  assert.equal(next.sessions.length, 16);
  assert.ok(next.sessions.every((session) => session.title === 'Question'));
});

test('changes serves the requested snapshot with its scan time and keeps ordinary reads fresh', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  let scans = 0;
  /** @type {import('../server/sessions.js').StartedSession[]} */
  const open = [];
  const index = createSessionIndex(tempDir('csv-'), {
    summaryBudgetMs: 1000, missRetryMs: 0,
    started: async () => { scans++; return open; },
  });
  const first = await index.changes(undefined);
  t.mock.timers.tick(100);
  open.push({ id: 'one', agent: 'claude', cwd: '/shop', startedAt: 1100 });
  const snapshot = await index.snapshot();
  t.mock.timers.tick(100);
  open.push({ id: 'two', agent: 'claude', cwd: '/shop', startedAt: 1200 });

  const reply = await index.changes(first, snapshot.observed);
  const another = await index.changes(first, snapshot.observed);
  assert.equal(scans, 2);
  assert.equal(reply.version, 1100);
  assert.deepEqual(reply.sessions.map(({ id }) => id), ['one']);
  assert.deepEqual(another, reply);

  const direct = await index.changes(reply);
  assert.equal(direct.version, 1200);
  assert.deepEqual(direct.sessions.map(({ id }) => id), ['two']);
});

test('changes scans afresh for a full list, an obsolete snapshot or a page already ahead', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  /** @type {import('../server/sessions.js').StartedSession[]} */
  const open = [];
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, started: async () => open });
  const { run } = await index.changes(undefined);
  const first = await index.snapshot();
  t.mock.timers.tick(100);
  const latest = await index.snapshot();
  t.mock.timers.tick(100);
  const ahead = await index.changes({ run, version: 1150 }, latest.observed);
  const missing = await index.changes({ run, version: 900 }, first.observed);
  open.push({ id: 'new', agent: 'claude', cwd: '/shop', startedAt: 1200 });
  const full = await index.changes(undefined, latest.observed);
  const stale = await index.changes({ run, version: 900 }, latest.observed);

  assert.deepEqual([ahead.version, missing.version, full.total, stale.total], [1200, 1201, 1, 1]);
});

// Two looks at the list may come within one millisecond. What changed between them is told all the same to a page that has the
// first look's version
test('changes_Should_TellASessionStartedSinceTheLastLook_WithinTheSameMillisecond', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  /** @type {import('../server/sessions.js').StartedSession[]} */
  const open = [];
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, started: async () => open });

  const first = await index.changes(undefined);
  open.push({ id: 'new', agent: 'claude', cwd: '/shop', startedAt: 1000 });
  const next = await index.changes(first);

  assert.deepEqual(next.sessions.map(({ id }) => id), ['new']);
});

test('changes_Should_GiveOnlySessionsWrittenSinceVersionCallerHas', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  const quiet = join(root, 'D--dev-a', '3f2c9a50-1111-4222-8333-000000000001.jsonl');
  const busy = join(root, 'D--dev-a', '3f2c9a50-1111-4222-8333-000000000002.jsonl');
  await writeFile(quiet, `${prompt('Quiet one', 'D:\\dev\\a')}\n`);
  await writeFile(busy, `${prompt('Busy one', 'D:\\dev\\a')}\n`);
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 });
  await new Promise((resolve) => setTimeout(resolve, 5));

  const first = await index.changes(undefined);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await appendFile(busy, `${prompt('Next question', 'D:\\dev\\a')}\n`);
  const second = await index.changes(first);

  assert.deepEqual(first.sessions.map((session) => session.title).sort(), ['Busy one', 'Quiet one']);
  assert.deepEqual(second.sessions.map((session) => session.title), ['Busy one']);
  assert.equal(second.total, 2);
});

test('changes_Should_BringSummariesMadeOnLaterCallsAndOnlyThem', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  for (let index = 0; index < 20; index++) {
    const id = `3f2c9a50-1111-4222-8333-${String(index).padStart(12, '0')}`;
    await writeFile(join(root, 'D--dev-a', `${id}.jsonl`), `${prompt(`Question ${index}`, 'D:\\dev\\a')}\n`);
  }
  const index = createSessionIndex(root, { summaryBudgetMs: 0, missRetryMs: 0 });
  // a file written in the very millisecond the version is taken comes once more — harmless, but not what is tested
  await new Promise((resolve) => setTimeout(resolve, 5));

  const first = await index.changes(undefined);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await index.changes(first);

  // the first call summarizes one batch of 16; the other four come with the second, titled
  assert.equal(first.sessions.filter((session) => session.title !== undefined).length, 16);
  assert.equal(second.sessions.length, 4);
  assert.ok(second.sessions.every((session) => session.title !== undefined));
});

test('list_Should_PutSessionWithLatestMessageFirstWhateverTheFileTime', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  const message = (/** @type {string} */ text, /** @type {string} */ timestamp) => line({ type: 'user', uuid: text, timestamp, cwd: 'D:\\dev\\a', message: { role: 'user', content: text } });
  // written to today, but by service records: its last message is five days old, behind a long talk before it and a
  // screenful of service records after it
  const touched = join(root, 'D--dev-a', '3f2c9a50-1111-4222-8333-000000000001.jsonl');
  const earlier = Array.from({ length: 300 }, (_, index) => message(`Old talk ${index} ${'y'.repeat(1000)}`, '2026-10-01T10:00:00.000Z'));
  const service = Array.from({ length: 300 }, () => line({ type: 'system', subtype: 'away_summary', timestamp: '2026-10-10T17:21:00.000Z', cwd: 'D:\\dev\\a', content: 'x'.repeat(400) }));
  await writeFile(touched, `${[...earlier, message('Last word', '2026-10-05T10:00:00.000Z'), ...service].join('\n')}\n`);
  // its file is older, its last message newer
  const recent = join(root, 'D--dev-a', '3f2c9a50-1111-4222-8333-000000000002.jsonl');
  await writeFile(recent, `${message('Recent talk', '2026-10-08T10:00:00.000Z')}\n`);
  await utimes(recent, new Date('2026-10-08T10:00:00Z'), new Date('2026-10-08T10:00:00Z'));

  const sessions = await createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 }).list();

  assert.deepEqual(
    sessions.map((session) => [session.title?.slice(0, 10), session.activeAt]),
    [
      ['Recent tal', Date.parse('2026-10-08T10:00:00.000Z')],
      ['Old talk 0', Date.parse('2026-10-05T10:00:00.000Z')],
    ],
  );
});

// A session started just now has no transcript until its first message: it is listed as its agent has it open — in its
// folder, untitled, since it started, Claude Code's or agy's — and a session open with a transcript is listed by the
// transcript, once
test('list_Should_ListStartedSessionInItsFolder_BeforeItsTranscriptIsWritten', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  const talked = '3f2c9a50-1111-4222-8333-000000000001';
  const fresh = '3f2c9a50-1111-4222-8333-000000000002';
  const agyFresh = '5d1e7a0c-2b4f-8a91-9c3e-7f60b1d2e4a8';
  await writeFile(join(root, 'D--dev-a', `${talked}.jsonl`), `${line({ type: 'user', uuid: 'q', timestamp: '2026-10-08T10:00:00.000Z', cwd: 'D:\\dev\\a', message: { role: 'user', content: 'Talked already' } })}\n`);
  /** @returns {Promise<import('../server/sessions.js').StartedSession[]>} */
  const started = async () => [
    { id: talked, cwd: 'D:\\dev\\a', startedAt: Date.parse('2026-10-08T09:00:00.000Z'), agent: 'claude' },
    { id: fresh, cwd: 'D:\\dev\\shop', startedAt: Date.parse('2026-10-09T08:00:00.000Z'), agent: 'claude' },
    { id: agyFresh, cwd: 'D:\\dev\\maps', startedAt: Date.parse('2026-10-09T09:00:00.000Z'), agent: 'agy' },
  ];

  const sessions = await createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0, started }).list();

  assert.deepEqual(
    sessions.map((session) => [session.id, session.agent, session.title, session.cwd, session.activeAt]),
    [
      [agyFresh, 'agy', undefined, 'D:\\dev\\maps', Date.parse('2026-10-09T09:00:00.000Z')],
      [fresh, 'claude', undefined, 'D:\\dev\\shop', Date.parse('2026-10-09T08:00:00.000Z')],
      [talked, 'claude', 'Talked already', 'D:\\dev\\a', Date.parse('2026-10-08T10:00:00.000Z')],
    ],
  );
});

// Claude Code tells it has a session open a while after the session started: a page that asked before learns of it
// with the next changes, and once only
test('changes_Should_BringStartedSessionOnce_ToCallerThatAskedBeforeItWasListed', async () => {
  const fresh = '3f2c9a50-1111-4222-8333-000000000002';
  /** @type {import('../server/sessions.js').StartedSession[]} */
  let open = [];
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, started: async () => open });

  const before = await index.changes(undefined);
  await new Promise((resolve) => setTimeout(resolve, 5));
  open = [{ id: fresh, cwd: 'D:\\dev\\shop', startedAt: before.version - 1000, agent: 'claude' }];
  const first = await index.changes(before);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const next = await index.changes(first);

  assert.deepEqual([first.sessions.map((session) => session.id), next.sessions.map((session) => session.id), next.total], [[fresh], [], 1]);
});

// Codex's sessions are listed beside Claude Code's — ~/.codex/sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl —
// with their title, folder and branch, told apart by their agent; a run of codex exec is one run by a program. Each is
// found by its id, and is known for a Codex one
test('list_Should_ListCodexSessionsBesideClaudeCodesOnes_ToldApartByAgent', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  await writeFile(join(root, 'D--dev-a', '3f2c9a50-1111-4222-8333-944455556666.jsonl'), `${prompt('Claude question', 'D:\dev\a')}\n`);
  const codexRoot = tempDir('csv-codex-');
  const day = join(codexRoot, '2026', '10', '13');
  await mkdir(day, { recursive: true });
  /** @param {string} id @param {string} source @param {string} said */
  const rollout = (id, source, said) =>
    [
      line({ timestamp: at, ordinal: 0, type: 'session_meta', payload: { id, cwd: 'D:\dev\shop', source, git: { branch: 'feat/limits' } } }),
      line({ timestamp: at, ordinal: 1, type: 'turn_context', payload: { cwd: 'D:\dev\shop', model: 'gpt-6-astra' } }),
      line({ timestamp: at, ordinal: 2, type: 'response_item', payload: { type: 'message', id: 'msg_2', role: 'user', content: [{ type: 'input_text', text: said }] } }),
      line({ timestamp: at, ordinal: 3, type: 'response_item', payload: { type: 'message', id: 'msg_3', role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] } }),
    ].join('\n');
  const worked = '01a13634-a2b7-7c90-ae35-9f11f984db97';
  const run = '01a13634-a2b7-7c90-ae35-000000000002';
  await writeFile(join(day, `rollout-2026-10-13T21-59-41-${worked}.jsonl`), `${rollout(worked, 'cli', 'Add a rate limit\nto POST /orders')}\n`);
  await writeFile(join(day, `rollout-2026-10-13T22-10-00-${run}.jsonl`), `${rollout(run, 'exec', 'Summarize the log')}\n`);
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });

  const sessions = await index.list();
  const found = await index.find(worked);

  assert.deepEqual(
    {
      sessions: sessions.map(({ id, agent, title, cwd, branch, kind }) => ({ id, agent, title, cwd, branch, kind })).sort((a, b) => a.id.localeCompare(b.id)),
      found: found?.agent,
    },
    {
      sessions: [
        { id: run, agent: 'codex', title: 'Summarize the log', cwd: 'D:\dev\shop', branch: 'feat/limits', kind: 'sdk' },
        { id: worked, agent: 'codex', title: 'Add a rate limit', cwd: 'D:\dev\shop', branch: 'feat/limits', kind: 'interactive' },
        { id: '3f2c9a50-1111-4222-8333-944455556666', agent: 'claude', title: 'Claude question', cwd: 'D:\dev\a', branch: 'master', kind: 'interactive' },
      ],
      found: 'codex',
    },
  );
});

// Antigravity CLI's conversations are listed beside Claude Code's, told apart by their agent: with the title agy gave
// one — the first line of its request when it gave none — the folder agy keeps for it, and a program's run (agy -p) as
// one. Each is found by its id, and is known for agy's
test('list_Should_ListAgyConversationsBesideClaudeCodesOnes_ToldApartByAgent', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  await writeFile(join(root, 'D--dev-a', '3f2c9a50-1111-4222-8333-944455556666.jsonl'), `${prompt('Claude question', 'D:\dev\a')}\n`);
  const titled = '9342f993-b892-4839-845d-ce2d261b092e';
  const run = '2632fe17-eb57-4aa1-b031-4ea2fd962dda';
  const home = await agyHome({
    conversations: [
      { id: titled, request: 'Count the shop tests', summary: { title: 'Shop tests', folder: 'file:///D:/dev/shop' } },
      { id: run, request: 'Summarize the log\nof yesterday', summary: { title: '', folder: 'file:///D:/dev/shop' } },
    ],
    typedIn: [],
  });
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0, agy: createAgyConversations(home) });

  const sessions = await index.list();
  const found = await index.find(titled);

  assert.deepEqual(
    {
      sessions: sessions.map(({ id, agent, title, cwd, kind }) => ({ id, agent, title, cwd, kind })).sort((a, b) => a.id.localeCompare(b.id)),
      found: found?.agent,
    },
    {
      sessions: [
        { id: run, agent: 'agy', title: 'Summarize the log', cwd: 'D:/dev/shop', kind: 'sdk' },
        { id: '3f2c9a50-1111-4222-8333-944455556666', agent: 'claude', title: 'Claude question', cwd: 'D:\dev\a', kind: 'interactive' },
        { id: titled, agent: 'agy', title: 'Shop tests', cwd: 'D:/dev/shop', kind: 'interactive' },
      ],
      found: 'agy',
    },
  );
});

// A Codex session its user edited a prompt of and sent again goes on in another file — maybe of another day — named by
// the session's id and its own: one session, its title from where it began, its activity from where it goes on; it is
// read as its files in turn, the one before up to the point the next goes on from
test('list_Should_ListCodexSessionGoingOnInAnotherFileOnce_ReadAsItsFilesInTurn', async () => {
  const root = tempDir('csv-');
  const codexRoot = tempDir('csv-codex-');
  const id = '01a0d69a-fc7e-7fe1-9d40-9392029cb8a5';
  const later = '2026-10-14T08:00:00.000Z';
  /** @param {number} ordinal @param {'user' | 'assistant'} role @param {string} said @param {string} [when] */
  const said = (ordinal, role, said, when = at) =>
    line({ timestamp: when, ordinal, type: 'response_item', payload: { type: 'message', id: `msg_${ordinal}`, role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text: said }] } });
  const kept = [line({ timestamp: at, ordinal: 0, type: 'session_meta', payload: { id, cwd: 'D:\dev\shop', source: 'cli' } }), said(1, 'user', 'Add a rate limit'), said(2, 'assistant', 'Added.')].map((one) => `${one}\n`).join('');
  const first = join(codexRoot, '2026', '10', '13', `rollout-2026-10-13T21-59-41-${id}.jsonl`);
  const next = join(codexRoot, '2026', '10', '14', `rollout-2026-10-14T07-59-00-${id}_01a0d6a1-6035-7851-ac0d-fba569172c88.jsonl`);
  await mkdir(join(codexRoot, '2026', '10', '13'), { recursive: true });
  await mkdir(join(codexRoot, '2026', '10', '14'), { recursive: true });
  await writeFile(first, `${kept}${said(3, 'user', 'Make it 10 a second')}\n`);
  await writeFile(
    next,
    [line({ timestamp: later, ordinal: 3, type: 'session_meta', payload: { id, cwd: 'D:\dev\shop', source: 'cli', history_base: { thread_id: id, end_ordinal_exclusive: 3, end_byte_offset: Buffer.byteLength(kept) } } }), said(4, 'user', 'Make it 20 a second', later), said(5, 'assistant', 'Made it 20.', later)].map((one) => `${one}\n`).join(''),
  );
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });

  const sessions = await index.list();
  const found = await index.find(id);

  assert.deepEqual(
    {
      sessions: sessions.map(({ id, title, activeAt }) => ({ id, title, activeAt })),
      parts: found?.parts,
    },
    {
      sessions: [{ id, title: 'Add a rate limit', activeAt: Date.parse(later) }],
      parts: [
        { path: first, end: Buffer.byteLength(kept) },
        { path: next, end: undefined },
      ],
    },
  );
});

// A side conversation of Codex's — /btw — is listed as a session of its own, the thread it forks told with it; told by
// its id too
test('list_And_summaryOf_Should_TellCodexSideConversationsThread', async () => {
  const codexRoot = tempDir('csv-codex-');
  const day = join(codexRoot, '2026', '12', '20');
  await mkdir(day, { recursive: true });
  const main = '01a292aa-45b0-73c3-a69b-ba3e41adc40a';
  const side = '01a292ae-3e02-7252-9e03-e31e82094a06';
  /** @param {string} id @param {Record<string, unknown>} forked @param {string} said */
  const rollout = (id, forked, said) =>
    [
      line({ timestamp: at, ordinal: 0, type: 'session_meta', payload: { id, cwd: 'D:/dev/garden', source: 'cli', ...forked } }),
      line({ timestamp: at, ordinal: 1, type: 'response_item', payload: { type: 'message', id: 'msg_1', role: 'user', content: [{ type: 'input_text', text: said }] } }),
    ].join('\n');
  await writeFile(join(day, `rollout-2026-12-20T13-56-02-${main}.jsonl`), `${rollout(main, {}, 'Name the vegetable')}\n`);
  await writeFile(join(day, `rollout-2026-12-20T14-00-22-${side}.jsonl`), `${rollout(side, { forked_from_id: main, thread_source: 'tui_side_chat' }, 'What colour is a ripe tomato?')}\n`);
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });

  const listed = (await index.list()).map(({ id, title, side }) => ({ id, title, side })).sort((a, b) => a.id.localeCompare(b.id));

  assert.deepEqual({ listed, summary: (await index.summaryOf(side))?.side, mainSummary: (await index.summaryOf(main))?.side }, {
    listed: [{ id: main, title: 'Name the vegetable', side: undefined }, { id: side, title: 'What colour is a ripe tomato?', side: main }],
    summary: main,
    mainSummary: undefined,
  });
});

// Codex holds a session open before it writes to its file: a summary asked for then tells nothing; asked again once
// the file holds its session_meta — nothing said yet — it tells its folder and the thread it forks
test('summaryOf_Should_TellCodexSessionAnew_When_ItWasSummarizedBeforeItsFirstRecords', async () => {
  const codexRoot = tempDir('csv-codex-');
  const day = join(codexRoot, '2026', '12', '20');
  await mkdir(day, { recursive: true });
  const main = '01a292f3-525c-75f2-8cfe-2ad0a1285c40';
  const side = '01a292f3-91b1-75f0-b2c7-c1cebd9c2fd6';
  const file = join(day, `rollout-2026-12-20T15-16-05-${side}.jsonl`);
  await writeFile(file, '');
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });
  const before = await index.summaryOf(side);
  await appendFile(file, `${line({ timestamp: at, ordinal: 0, type: 'session_meta', payload: { id: side, cwd: 'D:/dev/garden', source: 'cli', forked_from_id: main, thread_source: 'tui_side_chat' } })}\n`);

  const after = await index.summaryOf(side);

  assert.deepEqual({ before: { cwd: before?.cwd, side: before?.side }, after: { cwd: after?.cwd, side: after?.side } }, { before: { cwd: undefined, side: undefined }, after: { cwd: 'D:/dev/garden', side: main } });
});

// A session's folder, who runs it and when it was last active, told by its id — the list not asked for first; none for
// a session not found
test('summaryOf_Should_TellSessionsFolderKindAndActivity_ById', async () => {
  const codexRoot = tempDir('csv-codex-');
  const id = '01a13a06-5376-7481-9aa7-ec19297d2f7c';
  const day = join(codexRoot, '2026', '10', '14');
  await mkdir(day, { recursive: true });
  const meta = line({ timestamp: at, ordinal: 0, type: 'session_meta', payload: { id, cwd: 'D:/dev/shop', source: 'cli' } });
  const asked = line({ timestamp: at, ordinal: 1, type: 'response_item', payload: { type: 'message', id: 'msg_1', role: 'user', content: [{ type: 'input_text', text: 'Add a rate limit' }] } });
  await writeFile(join(day, `rollout-2026-10-14T15-47-35-${id}.jsonl`), `${meta}\n${asked}\n`);
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });

  assert.deepEqual([await index.summaryOf(id), await index.summaryOf('01a13a06-0000-7481-9aa7-000000000000')], [{ cwd: 'D:/dev/shop', kind: 'interactive', activeAt: Date.parse(at) }, undefined]);
});

test('one session lookup follows its startup, first transcript and folder changes without probing other files', async (t) => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'shop'));
  const id = '3f2c9a50-1111-4222-8333-000000000002';
  const path = join(root, 'shop', `${id}.jsonl`);
  const other = join(root, 'shop', '3f2c9a50-1111-4222-8333-000000000001.jsonl');
  await writeFile(other, 'quiet');
  const index = createSessionIndex(root, {
    summaryBudgetMs: 1000, missRetryMs: 5000,
    started: async () => [{ id, agent: 'claude', cwd: '/shop', startedAt: 1 }],
  });
  const stats = t.mock.method(fs, 'stat');
  syncBuiltinESMExports();
  t.after(() => {
    stats.mock.restore();
    syncBuiltinESMExports();
  });
  assert.equal((await index.info(id))?.startedIn, '/shop');
  await writeFile(path, prompt('One', '/shop') + '\n');
  assert.equal((await index.info(id))?.title, 'One');
  await appendFile(path, prompt('Two', '/shop/tools') + '\n');
  const moved = await index.info(id);
  assert.deepEqual([moved?.startedIn, moved?.cwd], ['/shop', '/shop/tools']);
  assert.equal(stats.mock.calls.some(({ arguments: [target] }) => target === other), false);
});

// A session copied under another project's folder — its project being moved, the copy made while it ran — has two files
// of one id: the one written last is the session going on, the copy stays as it was made. The session is listed once, as
// the file written last tells it, and found there: its feed follows it, not the copy
test('list_And_find_Should_TakeFileWrittenLast_When_SessionHasCopyElsewhere', async () => {
  const root = tempDir('csv-');
  const id = '3f2c9a50-1111-4222-8333-00000000000a';
  await mkdir(join(root, 'D--dev-shop'));
  await mkdir(join(root, 'D--dev-shop-new'));
  const live = join(root, 'D--dev-shop', `${id}.jsonl`);
  const copy = join(root, 'D--dev-shop-new', `${id}.jsonl`);
  await writeFile(copy, `${prompt('Move the shop', 'D:\\dev\\shop-new')}\n`);
  await utimes(copy, new Date('2026-10-16T16:23:00Z'), new Date('2026-10-16T16:23:00Z'));
  await writeFile(live, `${prompt('Move the shop', 'D:\\dev\\shop')}\n${prompt('Still at it?', 'D:\\dev\\shop')}\n`);
  await utimes(live, new Date('2026-10-16T17:51:00Z'), new Date('2026-10-16T17:51:00Z'));
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 });

  const listed = await index.list();
  const found = await index.find(id);

  assert.deepEqual({ listed: listed.map((session) => [session.id, session.cwd]), found: found?.parts[0].path }, { listed: [[id, 'D:\\dev\\shop']], found: live });
});

// An id with no transcript — a session opened before its first message, a Codex thread not written yet — is looked for
// among all the files at most once in a while, not on every ask, which polls it often: a transcript written meanwhile is
// found once the while is over
test('find_Should_SkipMetadataForUnrelatedTranscriptsOnACacheMiss', async (t) => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'shop'));
  const other = join(root, 'shop', '3f2c9a50-1111-4222-8333-000000000001.jsonl');
  await writeFile(other, 'a');
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 });
  const stats = t.mock.method(fs, 'stat');
  syncBuiltinESMExports();
  t.after(() => {
    stats.mock.restore();
    syncBuiltinESMExports();
  });
  assert.equal(await index.find('3f2c9a50-1111-4222-8333-000000000002'), undefined);
  assert.equal(stats.mock.calls.some(({ arguments: [path] }) => path === other), false);
});

test('find_Should_LookForUnknownIdAmongTheFilesOnceInAWhile', async () => {
  const root = tempDir('csv-');
  await mkdir(join(root, 'D--dev-a'));
  const index = createSessionIndex(root, { summaryBudgetMs: 0, missRetryMs: 300 });
  const id = '3f2c9a50-1111-4222-8333-000000000009';
  const path = join(root, 'D--dev-a', `${id}.jsonl`);

  const before = await index.find(id);
  await writeFile(path, `${prompt('Late one', 'D:\dev\a')}\n`);
  const meanwhile = await index.find(id);
  await new Promise((resolve) => setTimeout(resolve, 350));
  const after = await index.find(id);

  assert.deepEqual([before, meanwhile, after?.parts[0].path], [undefined, undefined, path]);
});

test('Starting voice before the first prompt keeps the Codex folder and thread identity for live tab matching', async () => {
  const codexRoot = tempDir('csv-codex-voice-');
  const id = '01a0d69a-fc7e-7fe1-9d40-9392029cb8a5';
  const day = join(codexRoot, '2026', '10', '13');
  await mkdir(day, { recursive: true });
  const records = [
    { type: 'session_meta', payload: { id, cwd: 'D:/shop', source: 'vscode' } },
    { type: 'realtime_item', payload: { id: 'voice1', type: 'realtime_session_started' } },
  ];
  await writeFile(join(day, `rollout-2026-10-13T21-59-41-${id}.jsonl`), records.map(line).join('\n') + '\n');
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });
  const summary = await index.summaryOf(id);
  assert.deepEqual([summary?.kind, summary?.cwd], ['interactive', 'D:/shop']);
});

// A Codex session may go on in another file. Its usage, and when Codex finished, are told at the end of that file. The file
// before it tells older ones
test('codexUsageAndCompletion_Should_BeThoseOfTheFileTheSessionGoesOnIn', async () => {
  const codexRoot = tempDir('csv-codex-');
  const id = '01a0d69a-fc7e-7fe1-9d40-9392029cb8a5';
  const day = join(codexRoot, '2026', '10', '14');
  await mkdir(day, { recursive: true });
  const meta = { timestamp: '2026-10-14T10:00:00.000Z', type: 'session_meta', payload: { id, cwd: '/srv/shop', originator: 'codex_cli_rs' } };
  /** @param {number} minute @param {number} percent */
  const turn = (minute, percent) => [
    { timestamp: `2026-10-14T10:0${minute}:00.000Z`, type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: percent, window_minutes: 300 } } } },
    { timestamp: `2026-10-14T10:0${minute}:01.000Z`, type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'Done.' } },
  ];
  const text = (/** @type {readonly unknown[]} */ records) => records.map((record) => `${line(record)}\n`).join('');
  const kept = text([meta, ...turn(1, 10)]);
  await writeFile(join(day, `rollout-2026-10-14T10-00-00-${id}.jsonl`), kept + text(turn(2, 20)));
  await writeFile(join(day, `rollout-2026-10-14T10-05-00-${id}_01a0d6a1-6035-7851-ac0d-fba569172c88.jsonl`), text([{ ...meta, payload: { ...meta.payload, history_base: { end_byte_offset: Buffer.byteLength(kept) } } }, ...turn(6, 30)]));
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });

  const usage = await index.codexUsage();

  assert.deepEqual([usage?.fiveHour?.percent, (await index.summaryOf(id))?.completedAt], [30, Date.parse('2026-10-14T10:06:01.000Z')]);
});

// The file of a fork has what was said in it alone. Before the first prompt there its conversation is that of the thread it goes on
// from, up to where it was forked, whatever was said in that one since
test('codexPrompts_Should_TellWhatWasSaidInAThread_WhatAForkWasMadeWithIncluded', async () => {
  const codexRoot = tempDir('csv-codex-');
  const [first, fork] = ['01a2b4b1-1f27-71d2-9b76-82d0833b7fb1', '01a2b4b1-3145-70d0-bd3d-a23442e67f19'];
  const day = join(codexRoot, '2026', '12', '27');
  await mkdir(day, { recursive: true });
  const text = (/** @type {readonly unknown[]} */ records) => records.map((record) => `${line(record)}\n`).join('');
  const meta = (/** @type {string} */ id, /** @type {object} */ more = {}) => ({ timestamp: at, type: 'session_meta', payload: { id, cwd: '/home/ann/garden', source: 'cli', ...more } });
  const prompt = (/** @type {string} */ said) => ({ timestamp: at, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: said }] } });
  const forked = text([meta(first), prompt('Water the beans')]);
  await writeFile(join(day, `rollout-2026-12-27T04-30-36-${first}.jsonl`), forked + text([prompt('Prune the roses')]));
  const itsFile = join(day, `rollout-2026-12-27T04-30-41-${fork}.jsonl`);
  await writeFile(itsFile, text([meta(fork, { forked_from_id: first, history_base: { thread_id: first, end_byte_offset: Buffer.byteLength(forked) } })]));
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });

  const { last, has } = index.codexPrompts;
  const before = [await last(first), await last(fork)];
  await appendFile(itsFile, text([prompt('Dig the bed')]));
  const hasIt = (/** @type {string} */ said) => has(fork, (one) => one === said);

  assert.deepEqual(
    { before, after: await last(fork), has: [await hasIt('Water the beans'), await hasIt('Prune the roses')], unknown: await last('01a2b4b1-0000-7000-8000-000000000000') },
    { before: ['Prune the roses', 'Water the beans'], after: 'Dig the bed', has: [true, false], unknown: undefined },
  );
});

// Rewound, a thread goes on in a file of its own: its last prompt is the one there, whether or not the list was read since
test('codexPrompts_Should_TellTheLastPrompt_When_ItIsInAFileThatCameSinceTheSessionsWereListed', async () => {
  const codexRoot = tempDir('csv-codex-');
  const id = '01a2b4b1-1f27-71d2-9b76-82d0833b7fb1';
  const day = join(codexRoot, '2026', '12', '27');
  await mkdir(day, { recursive: true });
  const text = (/** @type {readonly unknown[]} */ records) => records.map((record) => `${line(record)}\n`).join('');
  const meta = (/** @type {object} */ more = {}) => ({ timestamp: at, type: 'session_meta', payload: { id, cwd: '/home/ann/garden', source: 'cli', ...more } });
  const prompt = (/** @type {string} */ said) => ({ timestamp: at, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: said }] } });
  const kept = text([meta(), prompt('Water the beans')]);
  await writeFile(join(day, `rollout-2026-12-27T04-30-36-${id}.jsonl`), kept + text([prompt('Prune the roses')]));
  const index = createSessionIndex(tempDir('csv-'), { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });
  await index.list();

  const { last } = index.codexPrompts;
  const before = await last(id);
  const next = meta({ history_base: { thread_id: id, end_byte_offset: Buffer.byteLength(kept) } });
  await writeFile(join(day, `rollout-2026-12-27T04-40-00-${id}_01a2b4b9-6035-7851-ac0d-fba569172c88.jsonl`), text([next, prompt('Dig the bed')]));

  assert.deepEqual([before, await last(id)], ['Prune the roses', 'Dig the bed']);
});

// It is typed into a shell as the session is gone on with, so what is no name of an effort is not told
test('The last answer of a Claude Code session tells the effort that it was given at', async () => {
  const root = tempDir('csv-effort-');
  await mkdir(join(root, 'shop'));
  /** @param {string} id @param {unknown} effort */
  const answeredAt = async (id, effort) => {
    await writeFile(join(root, 'shop', `${id}.jsonl`), `${line({ type: 'assistant', timestamp: '2026-10-31T10:00:00.000Z', effort, message: { model: 'claude-test' } })}\n`);
    return id;
  };
  const ids = [await answeredAt('3f2c9a50-1111-4222-8333-944455556661', 'xhigh'), await answeredAt('3f2c9a50-1111-4222-8333-944455556662', '$(whoami)')];
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0 });

  assert.deepEqual(await Promise.all(ids.map(async (id) => (await index.claudeModelOf(id))?.effort)), ['xhigh', undefined]);
});

// The model of a session's last answer is found however much follows the answer: service records, a screenshot of more than a
// megabyte. It is read anew once the transcript grows. Another agent's session tells no model of Claude Code's
test('claudeModelOf_Should_KeepLatestRealModel_WhenServiceRecordsFollow_AndRefreshWhenItChanges', async () => {
  const root = tempDir('csv-');
  const codexRoot = tempDir('csv-codex-');
  const [id, codexId] = ['3f2c9a50-1111-4222-8333-944455556666', '01a13a06-5376-7481-9aa7-ec19297d2f7c'];
  const day = join(codexRoot, '2026', '10', '14');
  await mkdir(join(root, 'shop'));
  await mkdir(day, { recursive: true });
  const path = join(root, 'shop', `${id}.jsonl`);
  const answered = (/** @type {string} */ timestamp, /** @type {string} */ model) => line({ type: 'assistant', timestamp, message: { model } });
  await writeFile(path, [answered('2026-10-31T10:00:00.000Z', 'gpt-6-sol'), answered('2026-10-31T10:00:01.000Z', '<synthetic>'), line({ type: 'user', message: { content: 'x'.repeat(1_200_000) } }), line({ type: 'system' }), ''].join('\n'));
  await writeFile(join(day, `rollout-2026-10-14T15-47-35-${codexId}.jsonl`), `${answered('2026-10-31T10:00:00.000Z', 'gpt-6-astra')}\n`);
  const index = createSessionIndex(root, { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot });

  const first = await index.claudeModelOf(id);
  await appendFile(path, `${answered('2026-10-31T10:05:00.000Z', 'gpt-6.1-sol')}\n{"type":`);

  assert.deepEqual([first, await index.claudeModelOf(id), await index.claudeModelOf(codexId)], [
    { model: 'gpt-6-sol', at: Date.parse('2026-10-31T10:00:00.000Z') },
    { model: 'gpt-6.1-sol', at: Date.parse('2026-10-31T10:05:00.000Z') },
    undefined,
  ]);
});
