import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { fileAt } from '../test-support/transcripts.js';
import { isRecord } from '../public/model/narrow.js';
import { createTranscriptCache } from '../server/transcript-cache.js';

const at = '2026-10-10T07:02:11.686Z';
/** @param {string} uuid @param {string} text */
const promptLine = (uuid, text) => `${JSON.stringify({ type: 'user', uuid, timestamp: at, cwd: 'D:\\dev\\x', message: { role: 'user', content: text } })}\n`;

/** Writes the transcript of a Claude Code session with two prompts. */
async function transcript() {
  const path = join(tempDir('ccw-cache-'), 'session.jsonl');
  await writeFile(path, promptLine('u1', 'First question') + promptLine('u2', 'Second question'));
  return fileAt(path);
}

/** @param {import('../server/joined.js').TranscriptFile} file */
const pathOf = (file) => file.parts[0].path;

// Pages that ask at once share one check of a transcript. The check reads the files as the last page to ask before it began
// found them. A page that asks after it began gets the next check, since the session may have gone on in another file
test('read_Should_ShareACheckTillItStarts_AndGiveLaterReadersTheNextOne', async () => {
  const file = await transcript();
  const next = join(pathOf(file), '..', 'next.jsonl');
  await writeFile(next, promptLine('u3', 'Gone on elsewhere'));
  /** @type {import('../server/joined.js').TranscriptFile} */
  const goneOn = { ...file, parts: [{ path: pathOf(file), end: 0 }, { path: next, end: undefined }] };
  const [together, wentOn] = [createTranscriptCache({ maxFiles: 4 }), createTranscriptCache({ maxFiles: 4 })];

  const sharing = [together.read(file, 'main'), together.read(goneOn, 'main')];
  const earlier = [wentOn.read(file, 'main'), wentOn.read(file, 'main')];
  // the check begins within one turn of the event loop
  await new Promise((resolve) => setImmediate(resolve));
  const later = [wentOn.read(goneOn, 'main'), wentOn.read(goneOn, 'main')];

  /** @param {readonly Promise<import('../server/transcript-cache.js').Transcript>[]} reads */
  const told = async (reads) => {
    const transcripts = await Promise.all(reads);
    return { checks: new Set(transcripts).size, uuids: transcripts[0]?.entries.map((entry) => entry.link.uuid) };
  };
  assert.deepEqual([await told(sharing), await told(earlier), await told(later)], [
    { checks: 1, uuids: ['u3'] },
    { checks: 1, uuids: ['u1', 'u2'] },
    { checks: 1, uuids: ['u3'] },
  ]);
});

test('read_Should_KeepEntriesReadBeforeAndReadOnlyLinesAppendedSince', async () => {
  const file = await transcript();
  const cache = createTranscriptCache({ maxFiles: 4 });

  const first = await cache.read(file, 'main');
  await appendFile(pathOf(file), promptLine('u3', 'Third question'));
  const second = await cache.read(file, 'main');

  assert.deepEqual(second.entries.map((entry) => entry.link.uuid), ['u1', 'u2', 'u3']);
  // the entries read the first time are the same objects: the file was not parsed again
  assert.equal(second.entries[0], first.entries[0]);
  assert.equal(second.generation, first.generation);
});

// A transcript may have hundreds of thousands of lines, and more megabytes than are read at a time. It is read whole, each
// line has the byte it starts at, and the next reading goes on from there
test('read_Should_ReadTranscriptOfHundredsOfThousandsOfLines', async () => {
  const lines = 300_000;
  const path = join(tempDir('ccw-cache-'), 'session.jsonl');
  await writeFile(path, '{"type":"progress"}\n'.repeat(lines));
  const cache = createTranscriptCache({ maxFiles: 4 });

  const read = (await cache.read(fileAt(path), 'main')).entries;
  const first = { count: read.length, lastAt: read.at(-1)?.at };
  await appendFile(path, promptLine('u1', 'One more question'));
  const second = (await cache.read(fileAt(path), 'main')).entries;

  assert.deepEqual({ first, second: second.length, last: second.at(-1)?.link.uuid }, { first: { count: lines, lastAt: 5_999_980 }, second: lines + 1, last: 'u1' });
});

test('read_Should_ReadRewrittenFileAgainUnderNewGeneration', async () => {
  const file = await transcript();
  const cache = createTranscriptCache({ maxFiles: 4 });
  const before = await cache.read(file, 'main');

  await writeFile(pathOf(file), promptLine('n1', 'Fresh start'));
  const after = await cache.read(file, 'main');

  assert.deepEqual(after.entries.map((entry) => entry.link.uuid), ['n1']);
  assert.notEqual(after.generation, before.generation);
});

// A Codex session's file is read as Claude Code's records — a line of it may be none, or one — in turn: a line appended
// later reads on from where the reading of the file stopped, its folder and model carried
test('read_Should_ReadCodexFileAsClaudeCodesRecords_LinesAppendedOnInTurn', async () => {
  const dir = tempDir('ccw-cache-');
  const path = join(dir, 'rollout-2026-10-13T21-59-41-01a13634-a2b7-7c90-ae35-9f11f984db97.jsonl');
  const codexLine = (/** @type {unknown} */ record) => `${JSON.stringify(record)}\n`;
  await writeFile(
    path,
    codexLine({ timestamp: at, ordinal: 0, type: 'session_meta', payload: { id: '01a13634-a2b7-7c90-ae35-9f11f984db97', cwd: 'D:\dev\shop', source: 'cli' } }) +
      codexLine({ timestamp: at, ordinal: 1, type: 'turn_context', payload: { cwd: 'D:\dev\shop', model: 'gpt-6-astra' } }) +
      codexLine({ timestamp: at, ordinal: 2, type: 'response_item', payload: { type: 'message', id: 'msg_2', role: 'user', content: [{ type: 'input_text', text: 'Add a limit' }] } }),
  );
  const cache = createTranscriptCache({ maxFiles: 4 });
  await cache.read(fileAt(path, 'codex'), 'main');
  await appendFile(path, codexLine({ timestamp: at, ordinal: 3, type: 'response_item', payload: { type: 'message', id: 'msg_3', role: 'assistant', content: [{ type: 'output_text', text: 'Added.' }] } }));

  const read = await cache.read(fileAt(path, 'codex'), 'main');

  assert.deepEqual(
    read.entries.map((entry) => ({ uuid: entry.link.uuid, type: entry.slim?.type, model: isRecord(entry.slim?.message) ? entry.slim.message.model : undefined })),
    [
      { uuid: 'codex-2', type: 'user', model: undefined },
      { uuid: 'codex-3', type: 'assistant', model: 'gpt-6-astra' },
    ],
  );
});

// An Antigravity CLI conversation's transcript is read as Claude Code's records in turn: a tool's output appended later
// answers the call read before it
test('read_Should_ReadAgyTranscriptAsClaudeCodesRecords_OutputsAppendedLaterAnsweringTheirCalls', async () => {
  const dir = tempDir('ccw-cache-');
  const path = join(dir, 'transcript_full.jsonl');
  const step = (/** @type {Record<string, unknown>} */ fields) => `${JSON.stringify({ status: 'DONE', created_at: '2026-11-10T06:35:00Z', ...fields })}\n`;
  await writeFile(path, step({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>List the tests</USER_REQUEST>' }) + step({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test -- --list' } }] }));
  const cache = createTranscriptCache({ maxFiles: 4 });
  await cache.read(fileAt(path, 'agy'), 'main');
  await appendFile(path, step({ step_index: 2, source: 'MODEL', type: 'GENERIC', content: 'Created At: 2026-11-10T11:35:02+05:00\n12 tests' }));

  const read = await cache.read(fileAt(path, 'agy'), 'main');

  assert.deepEqual(
    read.entries.map((entry) => ({ uuid: entry.link.uuid, type: entry.slim?.type, content: isRecord(entry.slim?.message) ? entry.slim.message.content : undefined })),
    [
      { uuid: 'agy-0', type: 'user', content: 'List the tests' },
      { uuid: 'agy-1', type: 'assistant', content: [{ type: 'tool_use', id: 'agy-1-0', name: 'Bash', input: { command: 'npm test -- --list' } }] },
      { uuid: 'agy-2', type: 'user', content: [{ type: 'tool_result', tool_use_id: 'agy-1-0', content: '12 tests' }] },
    ],
  );
});

// A Codex session that goes on in another file — its user edited a prompt and sent it again — is read as its files in
// turn: what the file before has past the point it goes on from is no longer the session, so the session read before
// is read again under a new generation
test('read_Should_ReadCodexSessionGoingOnInAnotherFile_FromWhereItGoesOn_UnderNewGeneration', async () => {
  const dir = tempDir('ccw-cache-');
  const id = '01a0d69a-fc7e-7fe1-9d40-9392029cb8a5';
  const first = join(dir, `rollout-2026-10-13T21-59-41-${id}.jsonl`);
  const next = join(dir, `rollout-2026-10-14T07-59-00-${id}_01a0d6a1-6035-7851-ac0d-fba569172c88.jsonl`);
  const codexLine = (/** @type {unknown} */ record) => `${JSON.stringify(record)}\n`;
  /** @param {number} ordinal @param {string} text */
  const prompted = (ordinal, text) => codexLine({ timestamp: at, ordinal, type: 'response_item', payload: { type: 'message', id: `msg_${ordinal}`, role: 'user', content: [{ type: 'input_text', text }] } });
  const kept = codexLine({ timestamp: at, ordinal: 0, type: 'session_meta', payload: { id, cwd: 'D:\dev\shop', source: 'cli' } }) + prompted(1, 'Add a limit');
  await writeFile(first, kept + prompted(2, 'Make it 10 a second'));
  const cache = createTranscriptCache({ maxFiles: 4 });
  const before = await cache.read(fileAt(first, 'codex'), 'main');
  await writeFile(next, codexLine({ timestamp: at, ordinal: 2, type: 'session_meta', payload: { id, cwd: 'D:\dev\shop', source: 'cli', history_base: { thread_id: id, end_ordinal_exclusive: 2, end_byte_offset: Buffer.byteLength(kept) } } }) + prompted(3, 'Make it 20 a second'));

  const after = await cache.read({ agent: 'codex', parts: [{ path: first, end: Buffer.byteLength(kept) }, { path: next, end: undefined }] }, 'main');

  assert.deepEqual(
    { uuids: after.entries.map((entry) => entry.link.uuid), generationChanged: after.generation !== before.generation },
    { uuids: ['codex-1', 'codex-3'], generationChanged: true },
  );
});

// Two pages follow one session: the one that leaves first does not let it go from under the other — once both have,
// reading other files pushes it out
test('keep_Should_KeepFileRead_WhileAnyPageKeepingItHasNotLetItGo', async () => {
  const file = await transcript();
  const other = await transcript();
  const cache = createTranscriptCache({ maxFiles: 1 });
  const letGoFirst = cache.keep(file, 'main');
  const letGoSecond = cache.keep(file, 'main');
  const first = await cache.read(file, 'main');

  letGoFirst();
  letGoFirst();
  await cache.read(other, 'main');
  const keptBySecond = await cache.read(file, 'main');
  letGoSecond();
  await cache.read(other, 'main');
  const letGoByBoth = await cache.read(file, 'main');

  assert.deepEqual(
    { keptBySecond: keptBySecond.generation === first.generation, letGoByBoth: letGoByBoth.generation === first.generation },
    { keptBySecond: true, letGoByBoth: false },
  );
});

test('An over-budget transcript is released with its last subscriber even if there is no intervening read', async () => {
  const first = await transcript();
  const other = await transcript();
  const cache = createTranscriptCache({ maxFiles: 1 });
  const leaveFirst = cache.keep(first, 'main');
  const leaveSecond = cache.keep(first, 'main');
  const leaveOther = cache.keep(other, 'main');
  const read = () => cache.read(first, 'main');
  const before = await read();
  const retained = await cache.read(other, 'main');
  leaveFirst();
  leaveFirst();
  assert.equal((await read()).generation, before.generation);
  leaveSecond();
  const returnToFirst = cache.keep(first, 'main');
  assert.notEqual((await read()).generation, before.generation);
  assert.equal((await cache.read(other, 'main')).generation, retained.generation);
  returnToFirst();
  leaveOther();
});

// A file rewritten no shorter than it was — its last lines changed for longer ones — is read again under a new
// generation all the same: what was read of it before is no longer there
test('read_Should_ReadFileRewrittenNoShorterAgain_UnderNewGeneration', async () => {
  const file = await transcript();
  const cache = createTranscriptCache({ maxFiles: 4 });
  const before = await cache.read(file, 'main');
  await writeFile(pathOf(file), promptLine('u1', 'First question') + promptLine('n2', 'A second question, put in place of the one before, and a good deal longer than it was'));

  const after = await cache.read(file, 'main');

  assert.deepEqual({ uuids: after.entries.map((entry) => entry.link.uuid), generationChanged: after.generation !== before.generation }, { uuids: ['u1', 'n2'], generationChanged: true });
});
