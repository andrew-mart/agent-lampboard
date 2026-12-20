import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { createFeedCopy } from '../public/model/feed-copy.js';
import { isRecord } from '../public/model/narrow.js';
import { createRewindReader, streamTranscript } from '../server/stream.js';
import { createTranscriptCache } from '../server/transcript-cache.js';

const at = '2026-10-10T07:02:11.686Z';
/** @param {string} uuid @param {string} text */
const promptLine = (uuid, text) => `${JSON.stringify({ type: 'user', uuid, timestamp: at, cwd: 'D:\\dev\\x', message: { role: 'user', content: text } })}\n`;
/** @param {number} lineStart @param {number} n */
const imageUrl = (lineStart, n) => `/api/image?at=${lineStart}&n=${n}`;

/** @param {string} uuid @param {boolean} turn */
const entry = (uuid, turn) => ({ link: { uuid, turn, parent: undefined, time: 1000 }, at: 0, slim: undefined });

test('a page rewind checks only appended entries and forgets its position on rewrite', async () => {
  let mark = { prompt: 'first', lastPrompt: 'second' };
  const rewind = createRewindReader(() => mark, async () => undefined);
  let visits = 0;
  const first = entry('first', true);
  const rows = [{ ...first, get link() { visits++; return first.link; } }];
  assert.equal(await rewind(rows), 'first');
  visits = 0;
  rows.push(entry('second', true), entry('answer', false));
  assert.equal(await rewind(rows), 'first');
  rows.push(entry('third', true));
  assert.equal(await rewind(rows), undefined);
  assert.equal(await rewind(rows), undefined);
  assert.equal(visits, 0);
  mark = { prompt: 'third', lastPrompt: 'third' };
  assert.equal(await rewind(rows), 'third');
  rows.push(entry('fourth', true));
  assert.equal(await rewind(rows), undefined);
  assert.equal(await rewind([entry('third', true)]), 'third');
});

test('a log rewind is checked again on a new step, timestamp or entry, even without a file rewrite', async () => {
  let visits = 0;
  const first = entry('agy-2', false);
  const rows = [{ ...first, get link() { visits++; return first.link; } }];
  let step = 1;
  let at = 2000;
  const rewind = createRewindReader(() => undefined, async () => ({ step, at }));
  assert.equal(await rewind(rows), 'agy-2');
  visits = 0;
  assert.equal(await rewind(rows), 'agy-2');
  assert.equal(visits, 0);
  step = 2;
  assert.equal(await rewind(rows), undefined);
  rows.push(entry('agy-3', false));
  assert.equal(await rewind(rows), 'agy-3');
  at = 1000;
  assert.equal(await rewind(rows), undefined);
});

for (const poll of ['idle', 'append']) {
  test(`streamTranscript leaves earlier entries alone on the next poll (${poll})`, async () => {
    const path = await transcript('u1', 'First question');
    const cache = createTranscriptCache({ maxFiles: 1 });
    const controller = new AbortController();
    const copy = createFeedCopy(undefined);
    let polls = 0;
    let revisited = 0;
    /** @type {typeof cache} */
    const transcripts = {
      keep: cache.keep,
      async read(file, options) {
        if (++polls === 2) {
          if (poll === 'append') await appendFile(path, promptLine('u2', 'Second question'));
          controller.abort();
        }
        const read = await cache.read(file, options);
        // Observe access to the already delivered prefix, independent of how fast the machine runs.
        const entries = new Proxy(read.entries, {
          get(target, key) {
            if (polls > 1 && key === '0') revisited++;
            return Reflect.get(target, key);
          },
        });
        return { ...read, entries };
      },
    };
    await streamTranscript({
      locate: async () => path, running: async () => true, scope: 'main', imageUrl,
      rewoundAt: async () => undefined, signal: controller.signal, pollMs: 1, transcripts, tail: 1, version: 'v1', from: undefined,
      send: (event, data) => assert.equal(copy.take(event, data), 'ok'),
    });
    assert.equal(copy.entries().length, poll === 'append' ? 2 : 1);
    assert.equal(revisited, 0);
  });
}

test('streamTranscript applies a rewind arriving with the first entry of an empty file', async () => {
  const path = join(tempDir('ccw-stream-'), 'session.jsonl');
  await writeFile(path, '');
  const controller = new AbortController();
  const copy = createFeedCopy(undefined);
  let ready = false;
  await streamTranscript({
    async locate() {
      if (ready) {
        await appendFile(path, promptLine('u1', 'Taken back'));
        controller.abort();
      }
      return path;
    },
    running: async () => true, scope: 'main', imageUrl, rewoundAt: async () => ready ? 'u1' : undefined,
    signal: controller.signal, pollMs: 1, transcripts: createTranscriptCache({ maxFiles: 1 }), tail: 1, version: 'v1', from: undefined,
    send(event, data) {
      if (event === 'ready') ready = true;
      assert.equal(copy.take(event, data), 'ok');
    },
  });
  assert.deepEqual(copy.entries(), []);
});

test('streamTranscript restores the cursor after switching to a new file with the same entries', async () => {
  const first = await transcript('u1', 'Original');
  const moved = await transcript('u1', 'Original');
  const copy = createFeedCopy(undefined);
  const controller = new AbortController();
  let polls = 0;
  await streamTranscript({
    async locate() {
      if (++polls === 1) return first;
      controller.abort();
      return moved;
    },
    running: async () => true, scope: 'main', imageUrl, rewoundAt: async () => undefined,
    signal: controller.signal, pollMs: 1, transcripts: createTranscriptCache({ maxFiles: 1 }), tail: 1, version: 'v1', from: undefined,
    send: (event, data) => assert.equal(copy.take(event, data), 'ok'),
  });
  assert.equal(copy.entries().length, 1);
  assert.ok(copy.goOnFrom());
});

test('streamTranscript_Should_TellModelAndContextBeforeFirstTranscriptEntry', async () => {
  const controller = new AbortController();
  const status = { at: 1000, model: 'gpt-6-sol', contextTokens: 0, contextWindow: 1_050_000 };
  /** @type {{ event: string, data: unknown }[]} */
  const sent = [];
  await streamTranscript({ locate: async () => undefined, running: async () => true, scope: 'main', imageUrl, rewoundAt: async () => undefined, send: (event, data) => { sent.push({ event, data }); controller.abort(); }, signal: controller.signal, pollMs: 1, transcripts: createTranscriptCache({ maxFiles: 1 }), tail: undefined, version: 'v1', from: undefined, sessionStatus: async () => status });

  assert.deepEqual(sent[0], { event: 'session-status', data: status });
});

/** A transcript of one prompt, in a folder of its own. @param {string} uuid @param {string} text */
async function transcript(uuid, text) {
  const path = join(tempDir('ccw-stream-'), 'session.jsonl');
  await writeFile(path, promptLine(uuid, text));
  return path;
}

/**
 * A page following the transcript: the events it is sent, each entries event as the uuids it brings.
 * @param {ReturnType<typeof createTranscriptCache>} transcripts
 * @param {string} path
 */
function following(transcripts, path) {
  const controller = new AbortController();
  /** @type {{ event: string, uuids?: unknown[] }[]} */
  const events = [];
  /** @type {import('../server/stream.js').Send} */
  const send = (event, data) => {
    // where the reading stands is told after each send: not what these tests are about
    if (event === 'cursor') return;
    events.push(event === 'entries' && Array.isArray(data) ? { event, uuids: data.map((entry) => (isRecord(entry) ? entry.uuid : undefined)) } : { event });
  };
  const done = streamTranscript({ locate: async () => path, running: async () => true, scope: 'main', imageUrl, rewoundAt: async () => undefined, send, signal: controller.signal, pollMs: 10, transcripts, tail: undefined, version: 'v1', from: undefined });
  return {
    events,
    /** @param {(sent: typeof events) => boolean} seen */
    async until(seen) {
      for (const started = Date.now(); !seen(events); ) {
        if (Date.now() - started > 5000) throw new Error(`Not sent in time: ${JSON.stringify(events)}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
    async close() {
      controller.abort();
      await done;
    },
  };
}

// A page follows a session while the viewer reads more others than it keeps read — the latest sessions saved for
// reading offline, another page's — the feed goes on from where it was, not over from the start
test('streamTranscript_Should_GoOnFromWhereItWas_When_MoreFilesReadMeanwhileThanCacheKeeps', async (t) => {
  const followed = await transcript('u1', 'Followed question');
  const transcripts = createTranscriptCache({ maxFiles: 1 });
  const page = following(transcripts, followed);
  t.after(page.close);
  await page.until((sent) => sent.some(({ event }) => event === 'ready'));

  await transcripts.read(await transcript('o1', 'Another question'), { scope: 'main', imageUrl });
  await appendFile(followed, promptLine('u2', 'Next question'));
  await page.until((sent) => sent.some(({ uuids }) => uuids?.includes('u2')));

  assert.deepEqual(page.events, [{ event: 'entries', uuids: ['u1'] }, { event: 'ready' }, { event: 'entries', uuids: ['u2'] }]);
});

// A page that closes the feed lets the file go: reading others pushes it out again
test('streamTranscript_Should_LetFileGo_When_PageCloses', async () => {
  const followed = await transcript('u1', 'Followed question');
  const transcripts = createTranscriptCache({ maxFiles: 1 });
  const page = following(transcripts, followed);
  await page.until((sent) => sent.some(({ event }) => event === 'ready'));
  const before = await transcripts.read(followed, { scope: 'main', imageUrl });

  await page.close();
  await transcripts.read(await transcript('o1', 'Another question'), { scope: 'main', imageUrl });
  const after = await transcripts.read(followed, { scope: 'main', imageUrl });

  assert.notEqual(after.generation, before.generation);
});

test('Codex reports the latest context window and token count alongside the live model without adding a chat entry', async () => {
  const path = join(tempDir('ccw-codex-status-'), 'rollout.jsonl');
  const live = { at: Date.parse(at) + 100, model: 'gpt-6-astra', effort: 'high' };
  /** @param {number} tokens */
  const usage = (tokens) => JSON.stringify({ type: 'event_msg', timestamp: at, payload: { type: 'token_count', info: {
    total_token_usage: { total_tokens: 4400000 }, last_token_usage: { total_tokens: tokens, cached_input_tokens: 12000 }, model_context_window: 828400,
  } } }) + '\n';
  await writeFile(path, JSON.stringify({ type: 'turn_context', payload: { model: live.model } }) + '\n' + usage(136158));
  const transcripts = createTranscriptCache({ maxFiles: 1, agentOf: () => 'codex' });
  const controller = new AbortController();
  /** @type {unknown[]} */
  const statuses = [];
  let polls = 0;
  await streamTranscript({
    locate: async () => path, running: async () => true, scope: 'main', imageUrl,
    rewoundAt: async () => undefined, signal: controller.signal, pollMs: 1, transcripts, tail: 1, version: 'v1', from: undefined,
    sessionStatus: async () => {
      if (++polls === 2) await appendFile(path, usage(48000) + JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: null } }) + '\n');
      if (polls === 3) controller.abort();
      return live;
    },
    send(event, data) {
      assert.notEqual(event, 'entries');
      if (event === 'session-status') statuses.push(data);
    },
  });
  assert.deepEqual(statuses, [
    { ...live, contextTokens: 136158, contextWindow: 828400 },
    { ...live, contextTokens: 48000, contextWindow: 828400 },
  ]);
});
