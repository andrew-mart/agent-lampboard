import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readStory } from '../server/session-story.js';
import { tempDir } from '../test-support/temp-dir.js';

const at = '2026-12-31T09:00:00.000Z';

/**
 * A transcript with these records in it.
 * @param {import('../server/sessions.js').Agent} agent
 * @param {readonly object[]} records
 * @returns {Promise<import('../server/joined.js').TranscriptFile>}
 */
async function transcriptOf(agent, records) {
  const path = join(tempDir('story-'), 'transcript.jsonl');
  await writeFile(path, records.map((record) => `${JSON.stringify(record)}\n`).join(''));
  return { agent, parts: [{ path, end: undefined }] };
}
let written = 0;
/** What Claude Code writes down as its user's. @param {string} content @param {object} [more] */
const byUser = (content, more = {}) => ({ type: 'user', uuid: `u${++written}`, timestamp: at, entrypoint: 'cli', promptSource: 'typed', message: { role: 'user', content }, ...more });
/** @param {import('../server/session-story.js').Story} story */
const textsOf = ({ prompts }) => prompts.map(({ text }) => text);

// What stands in a transcript as its user's is mostly not: a tool's output, a note of Claude Code's, a task that ended, what
// a command printed. A skill called with words of the user's is a prompt; a command to Claude Code itself is not
test('The story of a Claude Code session is its title and what its user wrote', async () => {
  const story = await readStory(await transcriptOf('claude', [
    { type: 'ai-title', aiTitle: 'Checkout totals' },
    byUser('<command-name>/clear</command-name>', { promptSource: undefined }),
    byUser('The discount is counted twice'),
    byUser('', { message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"type":"ai-title","aiTitle":"Printed by a tool"}' }] } }),
    byUser('A note', { isMeta: true }),
    byUser('<task-notification><summary>Tests ran</summary></task-notification>', { promptSource: 'system' }),
    { type: 'ai-title', aiTitle: 'Discount counted twice' },
    byUser('<command-name>/tidy</command-name><command-args>the cart</command-args>', { promptSource: undefined }),
    { type: 'assistant', uuid: 'a1', timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: 'Fixed' }] } },
    byUser('And with a coupon?', { timestamp: '2026-12-31T10:00:00.000Z', promptSource: 'queued' }),
  ]));

  assert.equal(story.title, 'Discount counted twice');
  assert.deepEqual(textsOf(story), ['The discount is counted twice', '/tidy the cart', 'And with a coupon?']);
  assert.equal(story.prompts.at(-1)?.at, Date.parse('2026-12-31T10:00:00.000Z'));
});

// A program's prompts are its own business, also in a session that somebody went on with by hand later
test('The story of a session leaves out what a program wrote in it', async () => {
  const claude = await transcriptOf('claude', [byUser('Review the branch', { entrypoint: 'sdk-cli', promptSource: 'sdk' }), byUser('Watch the build', { sessionKind: 'bg' }), byUser('What did you find?')]);
  /** @param {object} meta */
  const codex = (meta) => transcriptOf('codex', [
    { type: 'session_meta', payload: { id: 't1', cwd: '/shop', ...meta } },
    { type: 'response_item', timestamp: at, ordinal: 1, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Review the branch' }] } },
  ]);

  assert.deepEqual(textsOf(await readStory(claude)), ['What did you find?']);
  const byWhom = [{ source: 'cli' }, { source: 'vscode', thread_source: 'user' }, { source: 'exec' }, { source: 'mcp' }, { source: { subagent: 'review' } }];
  const stories = [];
  for (const meta of byWhom) stories.push(textsOf(await readStory(await codex(meta))));
  assert.deepEqual(stories, [['Review the branch'], ['Review the branch'], [], [], []]);
});

test("The story of agy's conversation is what was asked in it", async () => {
  const story = await readStory(await transcriptOf('agy', ['Why is it counted twice?', 'go on'].map((asked, index) => ({
    step_index: index, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: at, content: `<USER_REQUEST>\n${asked}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe time\n</ADDITIONAL_METADATA>`,
  }))));

  assert.deepEqual([story.title, textsOf(story)], [undefined, ['Why is it counted twice?', 'go on']]);
});

// A transcript may be of a hundred megabytes: what lies in the middle of it is not read
test('Of a long session the story has the first prompt and the latest ones', async () => {
  const work = { type: 'assistant', uuid: 'a1', timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(100_000) }] } };
  const long = await transcriptOf('claude', [byUser('Build the shop'), ...Array(5).fill(work), byUser('In the middle'), ...Array(60).fill(work), ...['one', 'two', 'three', 'four', 'five', 'six'].map((text) => byUser(text))]);

  const told = textsOf(await readStory(long));

  assert.deepEqual([told[0], ...told.slice(-5)], ['Build the shop', 'two', 'three', 'four', 'five', 'six']);
  assert.ok(!told.includes('In the middle'));
});
