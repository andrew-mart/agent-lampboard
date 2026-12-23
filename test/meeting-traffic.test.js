// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { isRecord } from '../public/model/narrow.js';
import { meetingStore } from '../server/meeting-store.js';
import { meetingFeed } from '../server/meeting-feed.js';
import { meetingHints } from '../server/meeting-hints.js';

test('Draft tokens do not resend a previous visual, but a reconnecting reader still gets the full section', async (t) => {
  const feed = meetingFeed();
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => {
    for (const socket of server.clients) socket.terminate();
    server.close();
  });
  await new Promise((resolve) => server.once('listening', () => resolve(undefined)));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  server.on('connection', feed.watch);
  const url = 'ws://127.0.0.1:' + address.port;
  /** @param {WebSocket} socket @returns {Promise<unknown>} */
  const read = (socket) =>
    new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.once('message', (raw) => resolve(JSON.parse(raw.toString())));
    });
  const section = /** @type {const} */ ({
    id: 1,
    title: 'Deadline',
    revision: 2,
    status: 'writing',
    text: 'Previous value',
    line: 2,
    draft: '',
    layout: [{ tag: 'strong', children: ['30 minutes'] }],
  });
  feed.section(section);
  const live = new WebSocket(url);
  await read(live);
  const pending = read(live);
  feed.section({ ...section, draft: 'Now' });
  const update = await pending;
  assert.ok(isRecord(update) && isRecord(update.section));
  assert.equal(update.section.draft, 'Now');
  assert.equal(update.section.layout, undefined);
  const resumed = await read(new WebSocket(url));
  assert.ok(isRecord(resumed));
  assert.deepEqual(resumed.sections, [{ ...section, draft: 'Now' }]);
});

/** Small protocol peer: the test controls when the model finishes. */
/** @param {import('../server/meeting-store.js').MeetingRecord} [record] */
function meeting(record, frames = false, fast = false) {
  const feed = meetingFeed();
  const turns = /** @type {Array<{text:string,reply:()=>void}>} */ ([]);
  class Peer extends EventEmitter {
    constructor() {
      super();
      queueMicrotask(() => this.emit('open'));
    }
    /** @param {object} message */
    receive(message) {
      this.emit('message', Buffer.from(JSON.stringify(message)));
    }
    /** @param {string} json */
    send(json) {
      const { id, method, params } = JSON.parse(json);
      if (method === 'initialize') this.receive({ id, result: {} });
      if (method === 'thread/start') this.receive({ id, result: { thread: { id: 'temp' }, isolatedDynamicTools: true } });
      if (method === 'turn/start')
        turns.push({
          text: params.input[0].text,
          reply: () => {
            this.receive({ method: 'item/agentMessage/delta', params: { threadId: 'temp', delta: 'OK' } });
            this.receive({ method: 'turn/completed', params: { threadId: 'temp', turn: { status: 'completed' } } });
          },
        });
    }
    close() {
      this.emit('close');
    }
  }
  const hints = meetingHints(
    () => new Peer(),
    { trigger: 'auto', frames, fast, instructions: 'Listen' },
    feed,
    { send() {} },
    record,
  );
  return {
    turns,
    partial: hints.partial,
    speak(/** @type {string} */ text) {
      hints.spoken(feed.caption('user', text, true));
    },
    close: () => hints.close(),
  };
}

test('Continuous speech keeps two answers running, and combines the backlog into one current request', async (t) => {
  const room = meeting();
  t.after(room.close);
  room.speak('First topic?');
  room.speak('Second topic?');
  await Promise.resolve();
  assert.equal(room.turns.length, 2);
  for (let n = 0; n < 40; n++) room.speak('Number ' + n + '?');
  room.turns[1]?.reply();
  await Promise.resolve();
  assert.equal(room.turns.length, 3);
  assert.match(room.turns[2]?.text ?? '', /Number 39/);
  assert.match(room.turns[2]?.text ?? '', /Number 0/);
  room.turns[0]?.reply();
  room.turns[2]?.reply();
  await Promise.resolve();
  assert.equal(room.turns.length, 3);
});

test('Partial utterances are grouped and the analysis starts even if the room never goes quiet', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = meeting();
  t.after(room.close);
  for (let n = 0; n < 21; n++) {
    room.speak('Fragment ' + n);
    t.mock.timers.tick(400);
    await Promise.resolve();
  }
  assert.equal(room.turns.length, 1);
  assert.match(room.turns[0]?.text ?? '', /Fragment 0/);
  assert.match(room.turns[0]?.text ?? '', /Fragment 18/);
  t.mock.timers.tick(1500);
  await Promise.resolve();
  assert.equal(room.turns.length, 2);
  assert.match(room.turns[1]?.text ?? '', /Fragment 20/);
});

test('During a burst the journal ties both merged utterances to their reply and records the cancelled request', async (t) => {
  const db = meetingStore(':memory:');
  const record = db.begin('desk', { keepJournal: true });
  const room = meeting(record);
  t.after(() => db.close());
  for (const word of ['alpha?', 'beta?', 'gamma?', 'delta?']) room.speak(word);
  await Promise.resolve();
  room.turns[1]?.reply();
  await Promise.resolve();
  room.turns[2]?.reply();
  room.close();
  const events = db.events('desk', record.id, 0);
  assert.deepEqual(
    events.filter((e) => e.kind === 'speech').map((e) => e.text),
    ['alpha?', 'beta?', 'gamma?', 'delta?'],
  );
  assert.deepEqual(
    events.filter((e) => e.kind === 'hint').map((e) => e.lines),
    ['2', '3,4'],
  );
  assert.equal(events.find((e) => e.kind === 'cancelled')?.lines, '1');
  assert.equal(events.at(-1)?.kind, 'finish');
});

test('A missing frame is visible in the journal and the question is still answered without the image', async (t) => {
  const db = meetingStore(':memory:');
  const record = db.begin('desk', { keepJournal: true });
  const room = meeting(record, true);
  t.after(() => db.close());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  room.speak('Explain the diagram?');
  t.mock.timers.tick(3600);
  await Promise.resolve();
  room.turns[0]?.reply();
  room.close();
  const events = db.events('desk', record.id, 0);
  assert.equal(events.find((e) => e.kind === 'frame')?.lines, '1');
  assert.equal(events.find((e) => e.kind === 'dispatch')?.image, 0);
  assert.equal(events.find((e) => e.kind === 'hint')?.text, 'OK');
});

test('In fast mode an incomplete opener waits for the continuation but a completed question dispatches immediately', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = meeting(undefined, false, true);
  t.after(room.close);
  room.speak('What happens');
  t.mock.timers.tick(850);
  room.partial();
  t.mock.timers.tick(2800);
  await Promise.resolve();
  assert.equal(room.turns.length, 0);
  room.speak('if the sender retries?');
  await Promise.resolve();
  assert.equal(room.turns.length, 1);
  assert.equal(JSON.parse(room.turns[0]?.text ?? '{}').utterance, 'What happens\nif the sender retries?');
});
