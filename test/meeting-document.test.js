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
const say = (doc, id, question, routes, durationMs = 0) =>
  doc.route({ id, question, history: '', explicit: false, lines: [id], received: Date.now() }, JSON.stringify({ routes }), durationMs);

/** A document whose writers answer when the test has them. @param {import('../server/meeting-store.js').MeetingRecord} [record] */
function openDocument(record) {
  /** @type {import('../server/meeting-document.js').Work[]} */
  const work = [];
  /** @type {import('../server/meeting-document.js').Section[]} */
  const page = [];
  const doc = createMeetingDocument(
    (job) => work.push(job),
    (section) => page.push(section),
    record,
  );
  return { doc, work, page };
}

/** What readers are shown of an answer that comes in letter by letter: its drafts, and the section in the end. @param {string} answer */
function comingIn(answer) {
  const { doc, work, page } = openDocument();
  say(doc, 1, 'Retries?', [route('Retries', 0)]);
  for (let length = 1; length <= answer.length; length++) work[0]?.partial(answer.slice(0, length));
  const drafts = page.map((section) => section.draft).filter(Boolean);
  work[0]?.finish(answer);
  return { drafts, end: page.at(-1) };
}

test('A dispatcher routes one exchange to two independent writers. A correction updates only its section.', () => {
  const { doc, work, page } = openDocument();
  const textOf = (/** @type {number} */ id) => page.findLast((section) => section.id === id)?.text;
  say(doc, 1, 'Retries? Limits?', [route('Retries', 0), route('Limits', 0)]);
  assert.deepEqual(
    work.map((w) => w.title),
    ['Retries', 'Limits'],
  );
  work[1]?.finish('30 per minute');
  assert.equal(textOf(2), '30 per minute');
  say(doc, 2, 'Retries only for reads', [route('Retries', 1)]);
  work[0]?.finish('Retry writes');
  assert.notEqual(textOf(1), 'Retry writes');
  assert.match(work[2]?.context ?? '', /only for reads/);
  work[2]?.finish('Reads only');
  assert.deepEqual([textOf(1), textOf(2)], ['Reads only', '30 per minute']);
  say(doc, 3, 'uh', []);
  assert.equal(work.length, 3);
});

test('Two sections are written at a time; as one is done, the one asked for next begins', () => {
  const { doc, work, page } = openDocument();
  const begun = () => work.map((job) => job.title);
  say(doc, 1, 'What is open?', [route('Retries', 0), route('Limits', 0), route('Keys', 0), route('Cache', 0)]);
  assert.deepEqual(begun(), ['Retries', 'Limits']);
  const statuses = new Map(page.map((section) => [section.title, section.status]));
  assert.deepEqual([...statuses.values()], ['writing', 'writing', 'waiting', 'waiting']);
  work[1]?.finish('30 per minute');
  assert.deepEqual(begun(), ['Retries', 'Limits', 'Keys']);
  work[0]?.fail('Answer timed out.');
  assert.deepEqual(begun(), ['Retries', 'Limits', 'Keys', 'Cache']);
});

test('A section asked for again while it is written does not hold up the next, and one that waits keeps its place', () => {
  const { doc, work } = openDocument();
  say(doc, 1, 'Retries? Limits?', [route('Retries', 0), route('Limits', 0)]);
  say(doc, 2, 'Only reads. And keys, and a cache?', [route('Retries', 1), route('Keys', 0), route('Cache', 0)]);
  say(doc, 3, 'Keys for writes.', [route('Keys', 3)]);
  work[1]?.finish('30 per minute');
  assert.deepEqual(
    work.map((job) => job.title),
    ['Retries', 'Limits', 'Keys'],
  );
});

test('A section is asked for by its id, whatever it is called now, or else by its title in any case', () => {
  const { doc, work } = openDocument();
  for (const [at, asked] of [route('Retries', 0), route('Retry policy', 1), route('RETRIES', 0)].entries()) {
    say(doc, at + 1, 'Retries?', [asked]);
    work[at]?.finish('Reads only.');
  }
  assert.deepEqual(
    work.map((job) => [job.id, job.title]),
    [
      [1, 'Retries'],
      [1, 'Retries'],
      [1, 'Retries'],
    ],
  );
});

test('A writer is told its own section in full, the others in short, and what was said', () => {
  const { doc, work } = openDocument();
  say(doc, 1, 'Retries? Limits?', [route('Retries', 0), route('Limits', 0)]);
  work[0]?.finish('Reads only.\n<p>Never writes</p>');
  work[1]?.finish('30 per minute, ' + 'and so on, '.repeat(40));
  const image = 'data:image/jpeg;base64,AA==';
  const question = { id: 2, question: 'With a key?', history: 'Retries? Limits?', explicit: false, lines: [2], received: 0, image };
  doc.route(question, JSON.stringify({ routes: [route('Retries', 1)] }), 0);
  assert.equal(work[2]?.image, image);
  const { related, ...told } = JSON.parse(work[2]?.context ?? '{}');
  assert.deepEqual(told, {
    topicHistory: ['Retries? Limits?'],
    title: 'Retries',
    previous: 'Reads only.\nNever writes',
    task: 'Check Retries',
    recent: 'Retries? Limits?',
    update: 'With a key?',
  });
  assert.equal(related.length, 1);
  assert.match(related[0].join(': '), /^Limits: 30 per minute, .{265}$/);
});

test('What is said for a section that waits already is told its writer in one', (t) => {
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk', { keepJournal: true });
  const { doc, work } = openDocument(record);
  say(doc, 1, 'Retries?', [route('Retries', 0)]);
  say(doc, 2, 'Only reads.', [route('Retries', 1)]);
  say(doc, 3, 'Writes with a key.', [{ ...route('Retries', 1), task: 'Say when a write may be retried' }]);
  work[0]?.finish('Retry all');
  assert.equal(work.length, 2);
  const { task, update } = JSON.parse(work[1]?.context ?? '{}');
  assert.deepEqual([task, update], ['Say when a write may be retried', 'Only reads.\nWrites with a key.']);
  const begun = db.events('desk', record.id, 0).filter((event) => event.kind === 'writing');
  assert.deepEqual(
    begun.map((event) => [event.section, event.lines, event.revision]),
    [
      [1, '1', 1],
      [1, '2,3', 3],
    ],
  );
});

test('Once a section is asked for anew nothing more is shown of the answer being written, whatever becomes of it', () => {
  for (const isAnswered of [true, false]) {
    const { doc, work, page } = openDocument();
    say(doc, 1, 'Retries?', [route('Retries', 0)]);
    say(doc, 2, 'Only reads.', [route('Retries', 1)]);
    const before = page.length;
    work[0]?.partial('Retry');
    if (isAnswered) work[0]?.finish('Retry all');
    else work[0]?.fail('Answer timed out.');
    assert.deepEqual(
      page.slice(before).map((section) => [section.status, section.revision, section.draft]),
      [['writing', 2, '']],
    );
  }
});

test('An answer that could not be stored is shown, and said not to be saved', () => {
  const db = meetingStore(':memory:');
  const { doc, work, page } = openDocument(db.begin('desk'));
  say(doc, 1, 'Retries?', [route('Retries', 0)]);
  db.close();
  work[0]?.finish('Reads only.');
  assert.deepEqual([page.at(-1)?.status, page.at(-1)?.text], ['error', 'Reads only.']);
  assert.match(page.at(-1)?.draft ?? '', /not saved/i);
});

test('A section that cannot be stored is refused, and nothing is thrown', () => {
  const db = meetingStore(':memory:');
  const { doc, work } = openDocument(db.begin('desk'));
  db.close();
  assert.equal(say(doc, 1, 'Retries?', [route('Retries', 0)]), false);
  assert.deepEqual(work, []);
});

test('An answer that comes after a newer revision was asked for elsewhere does not take the place of the text', (t) => {
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk');
  const { doc, work, page } = openDocument(record);
  say(doc, 1, 'Retries?', [route('Retries', 0)]);
  work[0]?.finish('Reads only.');
  say(doc, 2, 'And writes?', [route('Retries', 1)]);
  record.reserve(1, 'Retries');
  work[1]?.finish('Writes too.');
  assert.deepEqual([page.at(-1)?.status, page.at(-1)?.text], ['error', 'Reads only.']);
  assert.equal(db.load('desk', record.id)[0]?.text, 'Reads only.');
});

test('Once the meeting is closed nothing more is shown or noted of the sections it interrupted', (t) => {
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk', { keepJournal: true });
  const { doc, work, page } = openDocument(record);
  say(doc, 1, 'What is open?', [route('Retries', 0), route('Limits', 0), route('Keys', 0), route('Cache', 0)]);
  work[1]?.finish('30 per minute');
  doc.close();
  const events = () => db.events('desk', record.id, 0).map((event) => [event.kind, event.title]);
  const [shown, noted] = [page.length, events()];
  assert.deepEqual(
    noted.filter(([kind]) => kind === 'cancelled'),
    [
      ['cancelled', 'Retries'],
      ['cancelled', 'Keys'],
      ['cancelled', 'Cache'],
    ],
  );
  work[0]?.partial('Reads');
  work[0]?.finish('Reads only.');
  work[2]?.fail('Answer timed out.');
  assert.equal(say(doc, 2, 'And writes?', [route('Writes', 0)]), false);
  assert.deepEqual([page.length, events()], [shown, noted]);
});

test('Sections are written though the dispatcher asks for one more than the document has room for', () => {
  const { doc, work } = openDocument();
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
  const { doc, work } = openDocument(record);
  say(doc, 1, 'hi', [], 17);
  say(doc, 2, 'Retry writes?', [route('Retries', 0)], 23);
  say(doc, 3, 'Only reads.', [route('Retries', 1)], 29);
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
  say(doc, 1, 'New deadline?', [route('Deadline', 0)]);
  const brief = doc.briefing()[0]?.accepted ?? '';
  assert.match(brief, /removed: 12 min.*added: 30 min/i);
  assert.match(brief, /Kind \| Limit\nArchive \| 30 min/);
});

test('A fenced fragment is displayed without its delimiters, and missing answer text cannot erase the previous version', () => {
  const { doc, work, page } = openDocument();
  const routes = [route('Deadline', 1)];
  say(doc, 1, 'Limit?', routes);
  const fence = '```';
  work[0]?.finish('30 minutes.\n' + fence + 'html\n<p>Check after upload.</p>\n' + fence);
  assert.equal(page.at(-1)?.text, '30 minutes.');
  assert.deepEqual(page.at(-1)?.layout, [{ tag: 'p', children: ['Check after upload.'] }]);
  say(doc, 2, 'Changed?', routes);
  work[1]?.finish('<div><p>Unfinished');
  assert.equal(page.at(-1)?.status, 'error');
  assert.match(doc.briefing()[0]?.accepted ?? '', /Check after upload/);
});

test('The archive and a continued meeting retain only the winning visual, including its facts in version history', (t) => {
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk', { keepJournal: true });
  const { doc, work } = openDocument(record);
  const routes = [route('Deadline', 1)];
  say(doc, 1, 'Limit?', routes);
  say(doc, 2, 'Change to 30', routes);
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
  say(resumed, 3, 'Remove limit', routes);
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
    say(doc, 1, 'Limit?', [route('Limit', 0)]);
    assert.equal(doc.briefing()[0]?.accepted, 'Check the limit.', fragment.slice(0, 40));
  }
});

test('A complete visual replaces its preview. Agents see the underlying facts and source, without markup.', () => {
  const { doc, work, page } = openDocument();
  say(doc, 1, 'Does the deadline depend on size?', [route('Deadline', 0)]);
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
  say(doc, 2, 'Changed?', [route('Deadline', 1)]);
  assert.match(work[1]?.context ?? '', /Archive: 30 min/);
  assert.deepEqual(page.at(-1)?.layout, ready.layout);
  work[1]?.finish('Now always 5 min.');
  assert.equal(page.at(-1)?.layout, undefined);
});

test('Each draft of an answer that comes in is a beginning of the text it ends with, up to the whole of it, and is shown once', () => {
  for (const { text, fragment } of [
    { text: 'Retry reads only.\nWrites need a key.', fragment: '\n<p>By order</p>' },
    { text: 'Retry reads only.', fragment: '\n```html\n<ol class="flow"><li>Client</li></ol>\n```' },
    { text: 'Retry reads only.', fragment: '\n  <p>By order</p>' },
    { text: 'Latency <b 20 ms is fine.', fragment: '' },
    { text: 'Limits:\n< 20 ms\n`retry` twice:\n```js\nretry()\n```\nThen stop.', fragment: '' },
  ]) {
    const { drafts, end } = comingIn(text + fragment);
    assert.deepEqual([end?.text, end?.draft], [text, '']);
    assert.equal(drafts.at(-1), text);
    assert.deepEqual(
      drafts.filter((draft, at) => !text.startsWith(draft) || drafts.indexOf(draft) !== at),
      [],
    );
  }
});

test('An answer of a fragment alone shows nothing while it comes in, and what is missing in the end', () => {
  const { drafts, end } = comingIn('```html\n<p>By order</p>\n```');
  assert.deepEqual(drafts, []);
  assert.equal(end?.status, 'error');
  assert.match(end.draft, /missing summary/i);
});

test('A hint given before the answer is shown until the answer itself comes in', () => {
  const { doc, work, page } = openDocument();
  say(doc, 1, 'Can imports collide?', [route('Imports', 0)]);
  for (const output of ['Check the tenant.\n', 'Only', 'Only the batch']) work[0]?.partial(output);
  assert.deepEqual(
    page.slice(-3).map((section) => section.draft),
    ['Check the tenant.', 'Only', 'Only the batch'],
  );
});

test('The journal times the first line that has come in whole, once, and the answer: from when the writer began and from when the question came', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const db = meetingStore(':memory:');
  t.after(() => db.close());
  const record = db.begin('desk', { keepJournal: true });
  const { doc, work } = openDocument(record);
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
  const { doc, work } = openDocument(record);
  say(doc, 1, 'Retries?', [route('Retries', 0)]);
  work[0]?.partial('Retry reads only.\nWri');
  assert.equal(doc.briefing()[0]?.accepted, '');
  assert.deepEqual(db.load('desk', record.id), []);
});
