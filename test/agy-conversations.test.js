import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { agyHome, begunAt } from '../test-support/agy-home.js';
import { tempDir } from '../test-support/temp-dir.js';
import { createAgyConversations } from '../server/agy-conversations.js';

// The conversations agy keeps a transcript of, each with what agy says of it: its title, its folder — given as a file
// URI — and whether someone works in it: one agy titled, or a prompt was typed to in its terminal; one with neither is a
// program's run, agy -p. A subagent's conversation is part of its parent's, not one of its own; one agy has not summed
// up yet is a program's until it does, its folder unknown
test('agyConversations_Should_ListTopConversationsWithTheirTitleFolderAndWhoRunsThem', async () => {
  const home = await agyHome({
    conversations: [
      { id: 'a1', request: 'Count the shop tests', summary: { title: 'Count the shop tests', folder: 'file:///D:/dev/shop' } },
      { id: 'b2', request: 'Summarize the log', summary: { title: '', folder: 'file:///D:/dev/shop' } },
      { id: 'c3', request: 'Tidy the notes', summary: { title: '', folder: 'file:///home/ann/100% notes' } },
      { id: 'd4', request: 'Read the config', summary: { title: 'Read the config', folder: 'file:///D:/dev/shop', depth: 1, parent: 'a1' } },
      { id: 'e5', request: 'Just begun' },
      { id: 'f6', summary: { title: 'Gone', folder: 'file:///D:/dev/shop' } },
    ],
    typedIn: ['c3'],
  });

  const listed = await createAgyConversations(home).list();
  /** @param {string} id */
  const transcriptOf = (id) => join(home, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl');

  assert.deepEqual(
    listed.map(({ id, path, facts }) => ({ id, itsTranscript: path === transcriptOf(id), facts })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    [
      { id: 'a1', itsTranscript: true, facts: { title: 'Count the shop tests', cwd: 'D:/dev/shop', kind: 'interactive' } },
      { id: 'b2', itsTranscript: true, facts: { title: undefined, cwd: 'D:/dev/shop', kind: 'sdk' } },
      { id: 'c3', itsTranscript: true, facts: { title: undefined, cwd: '/home/ann/100% notes', kind: 'interactive' } },
      { id: 'e5', itsTranscript: true, facts: { title: undefined, cwd: undefined, kind: 'sdk' } },
    ],
  );
});

// agy notes the first prompt typed in its terminal before the conversation has an id, and gives it a title only by and by: till then it
// is told from a program's run by what was typed, and when. A program may ask the same words another day
test('agyConversations_Should_TellConversationJustBegunByHand_ByItsFirstPrompt', async () => {
  const typedAt = Date.parse(begunAt) + 700;
  const home = await agyHome({
    conversations: [{ id: 'a1', request: '\nWhy is it counted\ntwice?\n' }, { id: 'b2', request: 'Review the branch' }, { id: 'c3', request: 'Summarize the log' }],
    typedIn: [],
    typedFirst: [{ display: 'Why is it counted\ntwice?', timestamp: typedAt }, { display: 'Review the branch', timestamp: typedAt - 86_400_000 }],
  });
  const conversations = createAgyConversations(home);

  for (let look = 0; look < 2; look++) {
    const kinds = Object.fromEntries((await conversations.list()).map(({ id, facts }) => [id, facts.kind]));
    assert.deepEqual(kinds, { a1: 'interactive', b2: 'sdk', c3: 'sdk' });
  }
});

// A file of agy's summaries that cannot be copied — agy writing it keeps it from the copy on Windows (EBUSY) — leaves
// the conversations listed all the same: with the summaries read before, and none before the first
test('agyConversations_Should_ListConversations_WhenTheirSummariesCannotBeCopied', async () => {
  const home = await agyHome({ conversations: [{ id: 'a1', request: 'Count the shop tests', summary: { title: 'Count the shop tests', folder: 'file:///D:/dev/shop' } }], typedIn: [] });
  const conversations = createAgyConversations(home);
  await conversations.list();
  // no copy is made of a folder: one in the place of agy's write-ahead log
  await mkdir(join(home, 'conversation_summaries.db-wal'));

  const meanwhile = await conversations.list();
  const first = await createAgyConversations(home).list();

  assert.deepEqual(
    { meanwhile: meanwhile.map(({ id, facts }) => ({ id, facts })), first: first.map(({ id, facts }) => ({ id, facts })) },
    {
      meanwhile: [{ id: 'a1', facts: { title: 'Count the shop tests', cwd: 'D:/dev/shop', kind: 'interactive' } }],
      first: [{ id: 'a1', facts: { title: undefined, cwd: undefined, kind: 'sdk' } }],
    },
  );
});

/**
 * Has the system's temporary folder be this one, till the test ends.
 * @param {import('node:test').TestContext} t
 * @param {string} folder
 */
function keepTemporaryIn(t, folder) {
  // the first of these variables names it on Linux and macOS, the others on Windows
  for (const name of ['TMPDIR', 'TEMP', 'TMP']) {
    const before = process.env[name];
    process.env[name] = folder;
    t.after(() => {
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
    });
  }
}

// The viewer copies agy's database into the system's temporary folder. That folder may be gone, or full: the conversations are
// listed all the same, titled as they were, and the log tells of it once, however often a page asks
test('agyConversations_Should_ListConversations_WhenThereIsNoRoomForACopyOfTheirSummaries', async (t) => {
  const home = await agyHome({ conversations: [{ id: 'a1', request: 'Count the shop tests', summary: { title: 'Count the shop tests', folder: 'file:///D:/dev/shop' } }], typedIn: [] });
  const [known, first] = [createAgyConversations(home), createAgyConversations(home)];
  await known.list();
  const logged = t.mock.method(console, 'error', () => undefined);
  keepTemporaryIn(t, join(home, 'no such folder'));
  // agy has written its summaries since
  await utimes(join(home, 'conversation_summaries.db'), new Date(), new Date('2026-11-11T07:00:00Z'));
  const titles = async (/** @type {typeof known} */ conversations) => (await conversations.list()).map(({ id, facts }) => [id, facts.title]);

  const listed = [await titles(known), await titles(known), await titles(first)];

  assert.deepEqual({ listed, logged: logged.mock.callCount() }, { listed: [[['a1', 'Count the shop tests']], [['a1', 'Count the shop tests']], [['a1', undefined]]], logged: 2 });
});

// The viewer reads agy's summaries from a copy of its database, which it makes in the system's temporary folder. It removes
// the copy once it is read, so a viewer that is started day after day leaves none there
test('agyConversations_Should_LeaveNothingInTheTemporaryFolder_OnceTheSummariesAreRead', async (t) => {
  const home = await agyHome({ conversations: [{ id: 'a1', request: 'Count the shop tests', summary: { title: 'Count the shop tests', folder: 'file:///D:/dev/shop' } }], typedIn: [] });
  const temporary = tempDir('ccw-temporary-');
  keepTemporaryIn(t, temporary);

  const [listed] = await createAgyConversations(home).list();

  assert.deepEqual({ title: listed?.facts.title, left: await readdir(temporary) }, { title: 'Count the shop tests', left: [] });
});
