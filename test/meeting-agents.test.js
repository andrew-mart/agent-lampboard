// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { meetingFeed } from '../server/meeting-feed.js';
import { meetingHints } from '../server/meeting-hints.js';
import { meetingStore } from '../server/meeting-store.js';

/** @param {Partial<import('../server/meeting-hints.js').Meeting>} [options]
 * @param {import('../server/meeting-store.js').MeetingRecord} [record] */
function fixture(options = {}, record) {
  const feed = meetingFeed();
  /** @type {Array<{thread:string,role:string,policy:string,prompt:Record<string,unknown>,tools:readonly string[],reply:(text:string)=>void}>} */
  const requests = [];
  const closed = new Set();
  /** @type {string[]} */
  const results = [];
  let next = 0;
  class Peer extends EventEmitter {
    thread = '';
    policy = '';
    /** @type {string[]} */
    tools = [];
    constructor() {
      super();
      queueMicrotask(() => this.emit('open'));
    }
    /** @param {object} frame */
    receive(frame) {
      this.emit('message', Buffer.from(JSON.stringify(frame)));
    }
    /** @param {string} json */
    send(json) {
      const { id, method, params, result } = JSON.parse(json);
      if (result?.contentItems) results.push(result.contentItems[0].text);
      if (method === 'initialize') this.receive({ id, result: {} });
      if (method === 'thread/start') {
        assert.equal(params.isolatedDynamicTools, true);
        assert.deepEqual(params.environments, []);
        this.policy = params.developerInstructions;
        this.tools = params.dynamicTools.map((/** @type {{name:string}} */ t) => t.name);
        this.thread = 'thread-' + ++next;
        this.receive({ id, result: { thread: { id: this.thread }, isolatedDynamicTools: true } });
      }
      if (method === 'turn/start') {
        assert.equal(params.threadId, this.thread);
        const turnId = 'turn-' + requests.length;
        this.receive({ id, result: { turn: { id: turnId } } });
        if (this.tools.length) {
          this.receive({
            method: 'item/agentMessage/delta',
            params: { threadId: this.thread, turnId, itemId: 'early', delta: 'Check the tenant boundary.' },
          });
          this.receive({
            method: 'item/completed',
            params: {
              threadId: this.thread,
              turnId,
              item: {
                type: 'agentMessage',
                id: 'early',
                phase: 'commentary',
                text: 'Check the tenant boundary.',
              },
            },
          });
          this.receive({
            id: 'search',
            method: 'item/tool/call',
            params: { threadId: this.thread, turnId, tool: 'project_search', arguments: { term: 'batch' } },
          });
        }
        requests.push({
          thread: this.thread,
          role: params.outputSchema ? 'route' : 'writer',
          policy: this.policy,
          prompt: JSON.parse(params.input[0].text),
          tools: this.tools,
          reply: (text) => {
            this.receive({
              method: 'item/agentMessage/delta',
              params: { threadId: this.thread, turnId, itemId: 'answer', delta: text },
            });
            this.receive({
              method: 'turn/completed',
              params: { threadId: this.thread, turn: { id: turnId, status: 'completed' } },
            });
          },
        });
      }
    }
    close() {
      closed.add(this.thread);
      this.emit('close');
    }
  }
  const hints = meetingHints(
    () => new Peer(),
    { documentMode: true, trigger: 'auto', frames: false, instructions: 'Keep currency in euros.', ...options },
    feed,
    { send() {} },
    record,
  );
  return {
    requests,
    results,
    closed,
    drain: (/** @type {() => void} */ done) => hints.drain(done),
    close: () => hints.close(),
    async speak(/** @type {string} */ text) {
      hints.spoken(feed.caption('user', text, true));
      await setImmediate();
    },
    async route(/** @type {number} */ section, /** @type {string} */ title) {
      const turn = requests.at(-1);
      assert.equal(turn?.role, 'route');
      turn?.reply(JSON.stringify({ routes: [{ section, title, task: 'Check ' + title }] }));
      await setImmediate();
    },
  };
}

test('Routing sees accepted conclusions, what is being worked on, and no unconfirmed draft', async (t) => {
  const room = fixture();
  t.after(room.close);
  await room.speak('When should we retry?');
  await room.route(0, 'Retries');
  room.requests.at(-1)?.reply('Retry only reads. Open: deadline.');
  await room.speak('What is the deadline?');
  await room.route(1, 'Retries');
  await room.speak('Is that agreed?');
  const sections = room.requests.at(-1)?.prompt.sections;
  assert.ok(Array.isArray(sections));
  assert.equal(sections[0].accepted, 'Retry only reads. Open: deadline.');
  assert.equal(sections[0].status, 'writing');
  assert.equal(sections[0].task, 'Check Retries');
});

test('Returning to a topic reuses its own isolated thread. Other topics and the router cannot see that thread.', async () => {
  const room = fixture();
  try {
    for (const { id, title } of [
      { id: 0, title: 'Imports' },
      { id: 0, title: 'Limits' },
      { id: 1, title: 'Imports' },
    ]) {
      await room.speak('Question on ' + title + '?');
      await room.route(id, title);
      room.requests.at(-1)?.reply('Accepted ' + title);
    }
    const ids = room.requests.map((r) => r.thread);
    assert.equal(ids.length, 6);
    assert.equal(ids[0], ids[2]);
    assert.equal(ids[1], ids[5]);
    assert.equal(new Set(ids).size, 3);
    assert.equal(room.closed.size, 0);
  } finally {
    room.close();
  }
  assert.equal(room.closed.size, 3);
});

test('Each meeting profile changes both routing criteria and what writers must produce', async () => {
  for (const [profile, dispatch, answer] of /** @type {const} */ ([
    ['grooming', /acceptance criteria/i, /acceptance example/i],
    ['algorithm', /constraints/i, /complexity/i],
    ['design', /capacity/i, /failure modes/i],
  ])) {
    const room = fixture({ profile });
    try {
      await room.speak('How does this work?');
      assert.match(room.requests[0]?.policy ?? '', dispatch);
      await room.route(0, 'Test');
      assert.match(room.requests[1]?.policy ?? '', answer);
      assert.match(room.requests[1]?.policy ?? '', /Keep currency in euros/);
    } finally {
      room.close();
    }
  }
});

test('Fast routing avoids a second model call on clear questions and still dispatches ambiguous changes', async (t) => {
  const room = fixture({ fast: true });
  t.after(room.close);
  await room.speak('How can we detect duplicate imports?');
  const first = room.requests.at(-1);
  assert.equal(first?.role, 'writer');
  first.reply('Use a batch key.');
  await room.speak('New topic. When does cache eviction start?');
  const second = room.requests.at(-1);
  assert.equal(second?.role, 'writer');
  assert.notEqual(first.thread, second.thread);
  second.reply('At the capacity limit.');
  await room.speak('Back to imports. Can the batch change?');
  assert.equal(room.requests.at(-1)?.thread, first.thread);
  room.requests.at(-1)?.reply('Check the key.');
  await room.speak('Could cache eviction cause duplicate imports?');
  assert.equal(room.requests.at(-1)?.role, 'route');
});

test('Only writers get read-only tools for an explicitly selected snapshot and return actual search data', async (t) => {
  const room = fixture({
    project: {
      folder: '/sample',
      revision: 'a'.repeat(40),
      call: async (name, args) => (name === 'project_search' ? 'src/Check.cs:7 ' + JSON.stringify(args) : ''),
    },
  });
  t.after(room.close);
  await room.speak('Is a duplicate rejected?');
  assert.deepEqual(room.requests[0]?.tools, []);
  await room.route(0, 'Duplicate check');
  assert.deepEqual(room.requests[1]?.tools, ['project_search', 'project_read']);
  assert.match(room.results[0] ?? '', /src\/Check.cs:7.*batch/);
});

test('A pre-search hint is visible before lookup but stays out of the verified answer', async (t) => {
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk', { keepJournal: true });
  const project = {
    folder: '/sample',
    revision: 'a'.repeat(40),
    call: async () => 'src/Check.cs:7 return a.Batch == b.Batch;',
  };
  const room = fixture({ project, fast: true }, record);
  t.after(room.close);
  await room.speak('Can imports collide across tenants?');
  const events = db.events('desk', record.id, 0);
  const preview = events.find((e) => e.kind === 'preview');
  assert.equal(preview?.text, 'Check the tenant boundary.');
  assert.ok(events.some((e) => e.kind === 'lookup' && e.seq > preview.seq));
  assert.deepEqual(db.load('desk', record.id), []);
  room.requests[0]?.reply('Only the batch is compared.\n<pre><code>a.Batch == b.Batch</code></pre>');
  const final = db.load('desk', record.id)[0];
  assert.equal(final?.text, 'Only the batch is compared.');
  assert.ok(final.layout);
});

test('Reopening an evicted topic restores its private evidence even after the rolling transcript has passed it', async (t) => {
  const room = fixture({ fast: false });
  t.after(room.close);
  for (let n = 0; n < 10; n++) {
    await room.speak(n === 0 ? 'Can we use orbit 807?' : 'Separate question ' + n + ' ' + 'filler '.repeat(130) + '?');
    await room.route(0, 'Section ' + n);
    room.requests.at(-1)?.reply('Accepted summary ' + n);
  }
  await room.speak('Back to our first idea?');
  await room.route(1, 'Section 0');
  const current = room.requests.at(-1);
  assert.notEqual(current?.thread, room.requests[1]?.thread);
  assert.doesNotMatch(String(current?.prompt.recent), /orbit 807/);
  assert.match(JSON.stringify(current?.prompt.topicHistory ?? ''), /orbit 807/);
  assert.doesNotMatch(JSON.stringify(current?.prompt.topicHistory ?? ''), /filler/);
});

test('The journal says a meeting finished when its last section was written, and not when the connection closed before that', async (t) => {
  for (const { isWritten, end } of [
    { isWritten: true, end: 'Meeting finished' },
    { isWritten: false, end: 'Connection closed' },
  ]) {
    const db = meetingStore(':memory:');
    t.after(() => db.close());
    const record = db.begin('desk', { keepJournal: true });
    const room = fixture({ fast: true }, record);
    await room.speak('How can we detect duplicate imports?');
    room.drain(room.close);
    if (isWritten) room.requests[0]?.reply('Use a batch key.');
    room.close();
    assert.equal(db.events('desk', record.id, 0).at(-1)?.text, end);
  }
});
