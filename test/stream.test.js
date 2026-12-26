import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { transcriptsAt } from '../test-support/transcripts.js';
import { createFeedCopy } from '../public/model/feed-copy.js';
import { isRecord } from '../public/model/narrow.js';
import { streamTranscript } from '../server/stream.js';

const at = '2026-10-10T07:02:11.686Z';
/** @param {string} uuid @param {string} text @param {string | null} [parentUuid] The entry it follows. The conversation begins with one that follows none. */
const promptLine = (uuid, text, parentUuid = null) => `${JSON.stringify({ type: 'user', uuid, parentUuid, timestamp: at, cwd: 'D:\\dev\\x', message: { role: 'user', content: text } })}\n`;
/** @param {import('../server/images.js').ImagePlace} place */
const imageLink = ({ at, n }) => `/api/image?at=${at}&n=${n}`;

/**
 * Follows a transcript and does something around each reading of it.
 * @param {ReturnType<typeof transcriptsAt>} transcripts
 * @param {(read: () => Promise<import('../server/transcripts.js').Conversation | undefined>) => Promise<import('../server/transcripts.js').Conversation | undefined>} around
 */
const followedAround = (transcripts, around) => ({
  follow() {
    const following = transcripts.of('s1').follow();
    return { read: () => around(following.read), letGo: following.letGo };
  },
});

for (const poll of ['idle', 'append']) {
  test(`streamTranscript leaves earlier entries alone on the next poll (${poll})`, async () => {
    const path = await transcript('u1', 'First question');
    const controller = new AbortController();
    const copy = createFeedCopy(undefined);
    let polls = 0;
    let revisited = 0;
    const observed = followedAround(transcriptsAt(async () => path), async (read) => {
      if (++polls === 2) {
        if (poll === 'append') await appendFile(path, promptLine('u2', 'Second question', 'u1'));
        controller.abort();
      }
      const conversation = await read();
      if (conversation === undefined) return undefined;
      // it is observed whether the entries already sent are touched, however fast the machine runs
      const entries = new Proxy(conversation.entries, {
        get(target, key) {
          if (polls > 1 && key === '0') revisited++;
          return Reflect.get(target, key);
        },
      });
      return { ...conversation, entries };
    });
    await streamTranscript({
      transcript: observed, running: async () => true, imageLink, signal: controller.signal, pollMs: 1, tail: 1, version: 'v1', from: undefined,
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
  const transcripts = transcriptsAt(async () => path);
  const rewoundAtOnce = followedAround(transcripts, async (read) => {
    if (ready) {
      await appendFile(path, promptLine('u1', 'Rewound at once'));
      await transcripts.of('s1').noteRewind({ rewoundFrom: 'u1', lastPrompt: 'u1' });
      controller.abort();
    }
    return read();
  });
  await streamTranscript({
    transcript: rewoundAtOnce, running: async () => true, imageLink, signal: controller.signal, pollMs: 1, tail: 1, version: 'v1', from: undefined,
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
  const transcripts = transcriptsAt(async () => {
    if (++polls === 1) return first;
    controller.abort();
    return moved;
  });
  await streamTranscript({
    transcript: transcripts.of('s1'), running: async () => true, imageLink, signal: controller.signal, pollMs: 1, tail: 1, version: 'v1', from: undefined,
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
  await streamTranscript({ transcript: transcriptsAt(async () => undefined).of('s1'), running: async () => true, sessionStatus: async () => status, imageLink, send: (event, data) => { sent.push({ event, data }); controller.abort(); }, signal: controller.signal, pollMs: 1, tail: undefined, version: 'v1', from: undefined });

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
 * @param {Parameters<typeof streamTranscript>[0]['transcript']} transcript
 */
function following(transcript) {
  const controller = new AbortController();
  /** @type {{ event: string, uuids?: unknown[] }[]} */
  const events = [];
  /** @type {import('../server/stream.js').Send} */
  const send = (event, data) => {
    // where the reading stands is told after each send: not what these tests are about
    if (event === 'cursor') return;
    events.push(event === 'entries' && Array.isArray(data) ? { event, uuids: data.map((entry) => (isRecord(entry) ? entry.uuid : undefined)) } : { event });
  };
  const done = streamTranscript({ transcript, running: async () => true, imageLink, send, signal: controller.signal, pollMs: 10, tail: undefined, version: 'v1', from: undefined });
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
  const paths = new Map([['followed', await transcript('u1', 'Followed question')], ['another', await transcript('o1', 'Another question')]]);
  const transcripts = transcriptsAt(async (id) => paths.get(id), { maxRead: 1 });
  const page = following(transcripts.of('followed'));
  t.after(page.close);
  await page.until((sent) => sent.some(({ event }) => event === 'ready'));

  await transcripts.of('another').read();
  await appendFile(String(paths.get('followed')), promptLine('u2', 'Next question', 'u1'));
  await page.until((sent) => sent.some(({ uuids }) => uuids?.includes('u2')));

  assert.deepEqual(page.events, [{ event: 'entries', uuids: ['u1'] }, { event: 'ready' }, { event: 'entries', uuids: ['u2'] }]);
});

// A page that closes the feed lets the file go: reading others pushes it out again
test('streamTranscript_Should_LetFileGo_When_PageCloses', async () => {
  const paths = new Map([['followed', await transcript('u1', 'Followed question')], ['another', await transcript('o1', 'Another question')]]);
  const transcripts = transcriptsAt(async (id) => paths.get(id), { maxRead: 1 });
  const page = following(transcripts.of('followed'));
  await page.until((sent) => sent.some(({ event }) => event === 'ready'));
  const before = await transcripts.of('followed').read();

  await page.close();
  await transcripts.of('another').read();
  const after = await transcripts.of('followed').read();

  assert.notEqual(after?.generation, before?.generation);
});

test('Codex reports the latest context window and token count alongside the live model without adding a chat entry', async () => {
  const path = join(tempDir('ccw-codex-status-'), 'rollout.jsonl');
  const live = { at: Date.parse(at) + 100, model: 'gpt-6-astra', effort: 'high' };
  /** @param {number} tokens */
  const usage = (tokens) => JSON.stringify({ type: 'event_msg', timestamp: at, payload: { type: 'token_count', info: {
    total_token_usage: { total_tokens: 4400000 }, last_token_usage: { total_tokens: tokens, cached_input_tokens: 12000 }, model_context_window: 828400,
  } } }) + '\n';
  await writeFile(path, JSON.stringify({ type: 'turn_context', payload: { model: live.model } }) + '\n' + usage(136158));
  const transcripts = transcriptsAt(async () => path, { agent: 'codex' });
  const controller = new AbortController();
  /** @type {unknown[]} */
  const statuses = [];
  let polls = 0;
  await streamTranscript({
    transcript: transcripts.of('s1'), running: async () => true, imageLink, signal: controller.signal, pollMs: 1, tail: 1, version: 'v1', from: undefined,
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
