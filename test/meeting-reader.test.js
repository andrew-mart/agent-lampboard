// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { meetingReader } from '../public/view/meeting-reader.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';
// jsdom requires parse5 and the server's module imports it: loaded together, Node 22.13 takes that for a cycle and fails
const { writerAnswer } = await import('../server/meeting-answer.js');

/** @param {import('node:test').TestContext} t */
function open(t) {
  const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
  Object.assign(globalThis, { window, document: window.document });
  const reader = meetingReader('desk');
  reader.show();
  t.after(() => {
    reader.dismiss();
    window.close();
  });
  return reader;
}

const limits = {
  id: 1,
  title: 'Limits',
  revision: 1,
  status: 'ready',
  ...writerAnswer('Different deadlines.\n<div class="compare"><p>12 min</p><p>30 min</p></div>'),
};
const path = {
  id: 2,
  title: 'Delivery',
  revision: 1,
  status: 'ready',
  ...writerAnswer('Decouple writes.\n<ol class="flow"><li>Client</li><li>Queue</li></ol>'),
};

test('A follower sees comparisons and flows, then a custom layout updates only the changed topic', (t) => {
  const reader = open(t);
  reader.receive({ kind: 'snapshot', rows: [], sections: [limits, path], documentMode: true });
  const [first, second] = document.querySelectorAll('.meeting-section');
  assert.ok(first && second);
  assert.match(first.textContent, /12 min.*30 min/);
  const flow = second.querySelector('ol');
  assert.deepEqual(
    Array.from(second.querySelectorAll('li'), (item) => item.textContent),
    ['Client', 'Queue'],
  );
  const answer = writerAnswer('Revised.\n<figure><pre><code>age &lt; 45</code></pre><figcaption>TTL</figcaption></figure>');
  reader.receive({ kind: 'section', section: { ...limits, revision: 2, ...answer } });
  assert.equal(first.querySelector('figure code')?.textContent, 'age < 45');
  assert.doesNotMatch(first.textContent, /12 min/);
  assert.equal(second.querySelector('ol'), flow);
  assert.equal(document.querySelectorAll('.meeting-topics button').length, 2);
});

test('A malformed visual received in a snapshot leaves the plain summary readable', (t) => {
  const reader = open(t);
  const invalid = { ...limits, layout: [{ tag: 'button', children: ['Foreign control'] }] };
  reader.receive({ kind: 'snapshot', rows: [], sections: [invalid, path], documentMode: true });
  const first = document.querySelector('.meeting-section');
  assert.ok(first);
  assert.match(first.textContent, /Different deadlines/);
  assert.equal(first.querySelector('button'), null);
  assert.equal(document.querySelectorAll('.meeting-section ol').length, 1);
});

test('Streaming a correction preserves the last comparison until the winning version arrives', (t) => {
  const reader = open(t);
  const publish = (/** @type {object} */ section) => reader.receive({ kind: 'section', section });
  publish(limits);
  const saved = document.querySelector('.meeting-section .meeting-layout');
  assert.ok(saved);
  publish({ ...limits, revision: 2, status: 'writing', draft: 'Correction: all files…' });
  assert.equal(document.querySelector('.meeting-section .meeting-layout'), saved);
  assert.match(document.querySelector('.meeting-section aside')?.textContent ?? '', /Correction/);
  publish({ ...limits, revision: 2, ...writerAnswer('All files.\n<p class="decision">45 min</p>') });
  publish(limits);
  assert.match(document.body.textContent, /45 min/);
  assert.doesNotMatch(document.body.textContent, /12 min|Correction/);
});

test('The lines of a draft stay apart by the styles that go with a saved copy of the notes', (t) => {
  const reader = open(t);
  reader.receive({ kind: 'section', section: { ...limits, status: 'writing', draft: 'Small files: 12 min.\nArchives: 30 min.' } });
  const draft = document.querySelector('.meeting-section aside');
  assert.ok(draft);
  assert.equal(window.getComputedStyle(draft).whiteSpace, 'pre-wrap');
});

/** What is said of what the reader shows. */
const said = () => document.querySelector('.meeting-note')?.textContent;

test('Who follows a meeting is told at its end to save the notes, and still is once the line is closed', (t) => {
  const reader = open(t);
  const line = new window.EventTarget();
  Object.assign(window, { WebSocket: class { constructor() { return Object.assign(line, { close() {} }); } } });
  reader.follow();
  line.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify({ kind: 'ended' }) }));
  line.dispatchEvent(new window.CloseEvent('close', { code: 1000 }));
  assert.equal(said(), 'Ended · save before closing');
});

test('Saved meetings that could not be read are not said to be none', async (t) => {
  const viewer = createViewerByHand();
  const reader = open(t);

  reader.archive();
  await viewer.next('GET /api/meetings').fail();
  const outOfReach = said();
  reader.archive();
  await viewer.next('GET /api/meetings').answer([]);

  assert.deepEqual([outOfReach, said()], ['Could not load saved meetings.', 'No saved meetings for this session.']);
});

test('The journal of a saved meeting is read a part after the other, and says when one could not be', async (t) => {
  const viewer = createViewerByHand();
  const reader = open(t);
  /** What the viewer is asked for next, answered so. @param {unknown[]} rows */
  const asked = async (rows) => {
    const { query, answer } = viewer.next('GET /api/meetings');
    await answer(rows);
    return query;
  };
  const event = (/** @type {number} */ seq) => ({ seq, kind: 'speech', at: 0, text: `Line ${seq}` });

  reader.archive();
  const meetings = await asked([{ meeting: 'm1', started: 0, count: 0, events: 101 }]);
  const notes = await asked([]);
  const first = await asked(Array.from({ length: 100 }, (_, at) => event(at + 1)));
  const rest = viewer.next('GET /api/meetings');
  await rest.fail();

  const meeting = { session: 'desk', meeting: 'm1' };
  assert.deepEqual([meetings, notes, first, rest.query], [{ session: 'desk' }, meeting, { ...meeting, journal: '1', after: '0' }, { ...meeting, journal: '1', after: '100' }]);
  assert.equal(document.querySelector('.meeting-journal-bar [role="status"]')?.textContent, 'Cannot load journal');
});
