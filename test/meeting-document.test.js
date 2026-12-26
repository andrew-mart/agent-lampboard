// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMeetingDocument } from '../server/meeting-document.js';
import { meetingStore } from '../server/meeting-store.js';

/** @param {string} title @param {number} section */
const route = (title, section) => ({ title, section, task: 'Check ' + title });

/**
 * Something said, with what the dispatcher made of it.
 * @param {ReturnType<typeof createMeetingDocument>} doc
 * @param {number} id
 * @param {string} question
 * @param {readonly ReturnType<typeof route>[]} routes
 */
const say = (doc, id, question, routes) =>
  doc.route({ id, question, history: '', explicit: false, lines: [id], received: Date.now() }, JSON.stringify({ routes }), 0);

/** What readers are shown of an answer that comes in letter by letter: its drafts, and the section in the end. @param {string} answer */
function comingIn(answer) {
  /** @type {import('../server/meeting-document.js').Section[]} */
  const page = [];
  const doc = createMeetingDocument(
    (job) => {
      for (let length = 1; length <= answer.length; length++) job.partial(answer.slice(0, length));
      job.finish(answer);
    },
    (section) => page.push(section),
  );
  say(doc, 1, 'Retries?', [route('Retries', 0)]);
  const drafts = page.filter((section) => section.status === 'writing' && section.draft).map((section) => section.draft);
  return { drafts, end: page.at(-1) };
}

test('A dispatcher routes one exchange to two independent writers. A correction updates only its section.', () => {
  /** @type {import('../server/meeting-document.js').Work[]} */
  const work = [];
  /** @type {Map<number,import('../server/meeting-document.js').Section>} */
  const page = new Map();
  const doc = createMeetingDocument(
    (job) => work.push(job),
    (section) => page.set(section.id, section),
  );
  doc.route(
    { id: 1, question: 'Retries? Limits?', history: '', explicit: false },
    JSON.stringify({ routes: [route('Retries', 0), route('Limits', 0)] }),
  );
  assert.deepEqual(
    work.map((w) => w.title),
    ['Retries', 'Limits'],
  );
  work[1]?.finish('30 per minute');
  assert.equal(page.get(2)?.text, '30 per minute');
  doc.route(
    { id: 2, question: 'Retries only for reads', history: '', explicit: false },
    JSON.stringify({ routes: [route('Retries', 1)] }),
  );
  work[0]?.finish('Retry writes');
  assert.notEqual(page.get(1)?.text, 'Retry writes');
  assert.match(work[2]?.context ?? '', /only for reads/);
  work[2]?.finish('Reads only');
  assert.deepEqual(
    [...page.values()].map((s) => s.text),
    ['Reads only', '30 per minute'],
  );
  doc.route({ id: 3, question: 'uh', history: '', explicit: false }, '{"routes":[]}');
  assert.equal(work.length, 3);
});

test('Sections are written though the dispatcher asks for one more than the document has room for', () => {
  /** @type {import('../server/meeting-document.js').Work[]} */
  const work = [];
  const doc = createMeetingDocument(
    (job) => work.push(job),
    () => {},
  );
  doc.seed(Array.from({ length: 48 }, (_, at) => ({ title: 'Topic ' + (at + 1), text: 'Known' })));
  const areAllTaken = say(doc, 1, 'What about retries?', [route('Topic 7', 7), route('Retries', 0), route('Topic 9', 9)]);
  assert.equal(areAllTaken, false);
  assert.deepEqual(
    work.map((job) => job.title),
    ['Topic 7', 'Topic 9'],
  );
});

test('The journal distinguishes skipped speech, a late reply, and a failed replacement without publishing any', (t) => {
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk', { keepJournal: true });
  /** @type {import('../server/meeting-document.js').Work[]} */
  const work = [];
  const doc = createMeetingDocument(
    (w) => work.push(w),
    () => {},
    record,
  );
  const input = { id: 1, question: 'hi', history: '', explicit: false };
  doc.route(input, '{"routes":[]}', 17);
  doc.route({ ...input, id: 2, question: 'Retry writes?' }, JSON.stringify({ routes: [route('Retries', 0)] }), 23);
  doc.route({ ...input, id: 3, question: 'Only reads.' }, JSON.stringify({ routes: [route('Retries', 1)] }), 29);
  work[0]?.finish('Stale answer');
  work[1]?.fail('Answer timed out.');
  const journal = db.events('desk', record.id, 0);
  assert.deepEqual(
    journal.filter((e) => ['skip', 'superseded', 'error'].includes(String(e.kind))).map((e) => [e.kind, e.lines, e.revision]),
    [
      ['skip', '1', null],
      ['superseded', '2', 1],
      ['error', '3', 2],
    ],
  );
  assert.equal(journal.find((e) => e.kind === 'reply')?.text, 'Stale answer');
  assert.equal(journal.find((e) => e.kind === 'error')?.text, 'Answer timed out.');
  assert.equal(journal.find((e) => e.kind === 'skip')?.durationMs, 17);
  assert.deepEqual(db.load('desk', record.id), []);
});

test('Reviewing the document distinguishes withdrawn values and table rows when the markup is gone', () => {
  const doc = createMeetingDocument(
    (job) =>
      job.finish(
        'Deadline updated.\n<p><del>12 min</del> <ins>30 min</ins></p><table><tr><th>Kind</th><th>Limit</th></tr><tr><td>Archive</td><td>30 min</td></tr></table>',
      ),
    () => {},
  );
  doc.route(
    { id: 1, question: 'New deadline?', history: '', explicit: false },
    JSON.stringify({ routes: [route('Deadline', 0)] }),
  );
  const brief = doc.briefing()[0]?.accepted ?? '';
  assert.match(brief, /removed: 12 min.*added: 30 min/i);
  assert.match(brief, /Kind \| Limit\nArchive \| 30 min/);
});

test('A fenced fragment is displayed without its delimiters, and missing answer text cannot erase the previous version', () => {
  /** @type {import('../server/meeting-document.js').Work[]} */
  const work = [];
  /** @type {import('../server/meeting-document.js').Section[]} */
  const page = [];
  const doc = createMeetingDocument(
    (job) => work.push(job),
    (s) => page.push(s),
  );
  const routes = JSON.stringify({ routes: [route('Deadline', 1)] });
  doc.route({ id: 1, question: 'Limit?', history: '', explicit: false }, routes);
  const fence = '```';
  work[0]?.finish('30 minutes.\n' + fence + 'html\n<p>Check after upload.</p>\n' + fence);
  assert.equal(page.at(-1)?.text, '30 minutes.');
  assert.ok(page.at(-1)?.layout);
  doc.route({ id: 2, question: 'Changed?', history: '', explicit: false }, routes);
  work[1]?.finish('<div><p>Unfinished');
  assert.equal(page.at(-1)?.status, 'error');
  assert.match(doc.briefing()[0]?.accepted ?? '', /Check after upload/);
});

test('The archive and a continued meeting retain only the winning visual, including its facts in version history', (t) => {
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk', { keepJournal: true });
  /** @type {import('../server/meeting-document.js').Work[]} */
  const work = [];
  const doc = createMeetingDocument(
    (job) => work.push(job),
    () => {},
    record,
  );
  const routes = JSON.stringify({ routes: [route('Deadline', 1)] });
  doc.route({ id: 1, question: 'Limit?', history: '', explicit: false }, routes);
  doc.route({ id: 2, question: 'Change to 30', history: '', explicit: false }, routes);
  work[0]?.finish('Limit\n<p>12 min</p>');
  work[1]?.finish('Limit\n<table><tr><th>Archive</th><td>30 min</td></tr></table>');
  const saved = db.load('desk', record.id);
  assert.equal(saved[0]?.layout?.length, 1);
  assert.equal(saved[0].revision, 2);
  assert.equal(saved[0].text, 'Limit');
  const versions = db.events('desk', record.id, 0).filter((e) => e.kind === 'published');
  assert.equal(versions.length, 1);
  assert.match(String(versions[0]?.text), /Archive.*30 min/);
  const next = db.begin('desk');
  const resumed = createMeetingDocument(
    (job) => job.finish('No time limit.'),
    () => {},
    next,
  );
  resumed.seed(saved);
  assert.deepEqual(db.load('desk', next.id)[0]?.layout, saved[0].layout);
  assert.match(resumed.briefing()[0]?.accepted ?? '', /30 min/);
  resumed.route({ id: 3, question: 'Remove limit', history: '', explicit: false }, routes);
  assert.equal(db.load('desk', next.id)[0]?.layout, undefined);
  assert.deepEqual(db.load('desk', record.id), saved);
});

test('Incomplete or unsupported markup never replaces the readable answer with a broken visual', () => {
  for (const fragment of [
    '<div class="compare"><p>old limit</p><p>half written',
    '<p class="risk" style="color:transparent">hidden</p>',
    '<p>text<img src="/external"></p>',
    '<script>run()</script>',
    '<p class="meeting-dialog">inherited styles</p>',
    '<p onclick="run()">Click</p>',
    '<div>'.repeat(30) + 'too deep' + '</div>'.repeat(30),
    '<p></p>',
    '<p>one</p>'.repeat(400),
  ]) {
    const doc = createMeetingDocument(
      (job) => job.finish('Check the limit.\n' + fragment),
      () => {},
    );
    doc.route({ id: 1, question: 'Limit?', history: '', explicit: false }, JSON.stringify({ routes: [route('Limit', 0)] }));
    assert.equal(doc.briefing()[0]?.accepted, 'Check the limit.', fragment.slice(0, 40));
  }
});

test('A complete visual replaces its preview. Agents see the underlying facts and source, without markup.', () => {
  /** @type {import('../server/meeting-document.js').Work[]} */
  const work = [];
  /** @type {import('../server/meeting-document.js').Section[]} */
  const page = [];
  const doc = createMeetingDocument(
    (job) => work.push(job),
    (s) => page.push(s),
  );
  const input = { id: 1, question: 'Does the deadline depend on size?', history: '', explicit: false };
  doc.route(input, JSON.stringify({ routes: [route('Deadline', 0)] }));
  work[0]?.finish(
    'Different limits.\n<div class="compare"><p>Small: 12 min</p><p>Archive: 30 min</p></div><small>src/run.ts:8</small>',
  );
  const ready = page.at(-1);
  assert.equal(ready?.text, 'Different limits.');
  assert.equal(ready.status, 'ready');
  assert.equal(ready.draft, '');
  assert.equal(ready.layout?.length, 2);
  assert.match(doc.briefing()[0]?.accepted ?? '', /Small: 12 min.*Archive: 30 min.*src\/run.ts:8/s);
  assert.doesNotMatch(doc.briefing()[0]?.accepted ?? '', /<div/);
  doc.route({ ...input, id: 2, question: 'Changed?' }, JSON.stringify({ routes: [route('Deadline', 1)] }));
  assert.match(work[1]?.context ?? '', /Archive: 30 min/);
  assert.deepEqual(page.at(-1)?.layout, ready.layout);
  work[1]?.finish('Now always 5 min.');
  assert.equal(page.at(-1)?.layout, undefined);
});

test('Each draft of an answer that comes in is a beginning of the text it ends with, up to the whole of it, and is shown once', () => {
  for (const { text, fragment } of [
    { text: 'Retry reads only.\nWrites need a key.', fragment: '\n<p>By order</p>' },
    { text: 'Retry reads only.', fragment: '\n```html\n<ol class="flow"><li>Client</li></ol>\n```' },
    { text: 'Latency <b 20 ms is fine.', fragment: '' },
    { text: 'Limits:\n< 20 ms\n`retry` twice:\n```js\nretry()\n```\nThen stop.', fragment: '' },
    { text: '', fragment: '```html\n<p>By order</p>\n```' },
  ]) {
    const { drafts, end } = comingIn(text + fragment);
    assert.equal(end?.text, text);
    assert.equal(drafts.at(-1) ?? '', text);
    assert.deepEqual(
      drafts.filter((draft, at) => !text.startsWith(draft) || drafts.indexOf(draft) !== at),
      [],
    );
  }
});

test('A hint given before the answer is shown until the answer itself comes in', () => {
  /** @type {string[]} */
  const drafts = [];
  const doc = createMeetingDocument(
    (job) => {
      job.partial('Check the tenant.\n');
      job.partial('Only');
      job.partial('Only the batch');
    },
    ({ draft }) => {
      if (draft) drafts.push(draft);
    },
  );
  say(doc, 1, 'Can imports collide?', [route('Imports', 0)]);
  assert.deepEqual(drafts, ['Check the tenant.', 'Only', 'Only the batch']);
});

test('The journal times the first line that has come in whole, once, and the answer: from when the writer began and from when the question came', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk', { keepJournal: true });
  /** @type {import('../server/meeting-document.js').Work[]} */
  const work = [];
  const doc = createMeetingDocument(
    (job) => work.push(job),
    () => {},
    record,
  );
  const question = { id: 2, question: 'Retries?', history: '', explicit: false, lines: [1, 2], received: 1000 };
  t.mock.timers.tick(400);
  doc.route(question, JSON.stringify({ routes: [route('Retries', 0)] }), 0);
  t.mock.timers.tick(200);
  work[0]?.partial('Retry reads');
  t.mock.timers.tick(300);
  work[0]?.partial('Retry reads only.\nWri');
  t.mock.timers.tick(250);
  work[0]?.partial('Retry reads only.\nWrites need a key.\n<p>By');
  t.mock.timers.tick(50);
  work[0]?.finish('Retry reads only.\nWrites need a key.\n<p>By order</p>');
  const timed = db.events('desk', record.id, 0).filter((event) => event.totalMs !== null);
  assert.deepEqual(
    timed.map((event) => [event.kind, event.text, event.lines, event.durationMs, event.totalMs]),
    [
      ['preview', 'Retry reads only.', '1,2', 500, 900],
      ['reply', 'Retry reads only.\nWrites need a key.\nBy order', '1,2', 800, 1200],
    ],
  );
});

test('A draft is no answer yet: it is not stored, and the dispatcher is told of no such text', (t) => {
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk');
  const doc = createMeetingDocument(
    (job) => job.partial('Retry reads only.\nWri'),
    () => {},
    record,
  );
  say(doc, 1, 'Retries?', [route('Retries', 0)]);
  assert.equal(doc.briefing()[0]?.accepted, '');
  assert.deepEqual(db.load('desk', record.id), []);
});
