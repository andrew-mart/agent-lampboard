// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempDir } from '../test-support/temp-dir.js';
import { join } from 'node:path';
import { meetingStore } from '../server/meeting-store.js';

test('An earlier worker cannot overwrite a correction. Completed sections survive a restart and stay in their own session.', (t) => {
  const dir = tempDir('lampboard-notes-');
  const file = join(dir, 'meetings.sqlite');
  let db = meetingStore(file);
  t.after(() => db.close());
  const doc = db.begin('session-one');
  const first = doc.reserve(1, 'Timeout');
  const second = doc.reserve(2, 'Duplicate detection');
  const correction = doc.reserve(1, 'Timeout');
  assert.equal(doc.commit(1, correction, '30 minutes'), true);
  assert.equal(doc.commit(1, first, '12 minutes'), false);
  assert.equal(doc.commit(2, second, 'Use both identifiers'), true);
  db.close();
  db = meetingStore(file);
  assert.equal(db.list('session-one').length, 1);
  assert.deepEqual(db.load('session-two', doc.id), []);
  assert.deepEqual(
    db.load('session-one', doc.id).map((s) => [s.title, s.text, s.revision]),
    [
      ['Timeout', '30 minutes', 2],
      ['Duplicate detection', 'Use both identifiers', 1],
    ],
  );
});

test('A saved journal keeps every published version, even when a stale writer finishes later', (t) => {
  const file = join(tempDir('lampboard-history-'), 'meetings.sqlite');
  let db = meetingStore(file);
  t.after(() => db.close());
  const doc = db.begin('first', { keepJournal: true });
  const a = doc.reserve(1, 'Timeout');
  doc.commit(1, a, '12 min');
  const stale = doc.reserve(1, 'Timeout');
  const b = doc.reserve(1, 'Timeout');
  doc.commit(1, b, '30 min');
  doc.commit(1, stale, '40 min');
  db.close();
  db = meetingStore(file);
  const versions = db.events('first', doc.id, 0).filter((event) => event.kind === 'published');
  assert.deepEqual(
    versions.map((e) => [e.section, e.revision, e.text]),
    [
      [1, 1, '12 min'],
      [1, 3, '30 min'],
    ],
  );
  assert.deepEqual(db.events('other', doc.id, 0), []);
  const first = versions.at(0);
  assert.ok(first);
  assert.equal(db.events('first', doc.id, first.seq).length, 1);
  assert.equal(db.load('first', doc.id)[0]?.revision, 3);
});

test('Speech-only sessions are discoverable, while a disabled journal keeps neither speech nor version history', (t) => {
  const db = meetingStore(join(tempDir('lampboard-events-'), 'meetings.sqlite'));
  t.after(() => db.close());
  const hidden = db.begin('desk', { keepJournal: false });
  hidden.note({ kind: 'speech', lines: [1], text: 'do not save' });
  hidden.commit(1, hidden.reserve(1, 'Public'), 'Conclusion');
  assert.deepEqual(db.events('desk', hidden.id, 0), []);
  const doc = db.begin('desk', { keepJournal: true });
  doc.note({ kind: 'speech', lines: [7], text: 'First line' });
  const saved = db.list('desk').find((row) => row.meeting === doc.id);
  assert.equal(saved?.count, 0);
  assert.equal(saved?.events, 1);
  assert.equal(db.events('desk', doc.id, 0)[0]?.text, 'First line');
});
