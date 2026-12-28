// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { meetingReader } from '../public/view/meeting-reader.js';
import { pageAround } from '../test-support/around-view.js';
import { giveDialogs } from '../test-support/browser-dialogs.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';
// jsdom requires parse5 and the server's module imports it: loaded together, Node 22.13 takes that for a cycle and fails
const { writerAnswer } = await import('../server/meeting-answer.js');

/** The reader of a session's meetings, open over a page of its own. @param {import('node:test').TestContext} t */
function openOverPage(t) {
  const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
  Object.assign(globalThis, { window, document: window.document });
  giveDialogs(window);
  const page = pageAround(window);
  const reader = meetingReader('desk', page.overlays);
  reader.show();
  t.after(() => {
    reader.dismiss();
    window.close();
  });
  return { reader, page };
}
/** @param {import('node:test').TestContext} t */
const open = (t) => openOverPage(t).reader;
/** The dialog the notes are read in, none while it is put away. */
const dialog = () => document.querySelector('dialog[open]');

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

/**
 * Lays the notes' one section out as a browser would: a heading of 100 px, the lines of the draft, 20 px each, and the text of
 * the version before, 20 px a letter. Scrolling lifts it all.
 */
function layOutSection() {
  const parts = ['.meeting-body', '.meeting-section', '.meeting-section aside', '.meeting-content'];
  const [body, section, draft, text] = parts.map((part) => document.querySelector(part));
  assert.ok(body && section && draft && text);
  const draftHeight = () => (draft.hasAttribute('hidden') ? 0 : 20 * (draft.textContent ?? '').split('\n').length);
  const textTop = () => 100 + draftHeight() - body.scrollTop;
  const bottom = () => textTop() + 20 * (text.textContent ?? '').length;
  text.getBoundingClientRect = () => new window.DOMRect(0, textTop(), 600, bottom() - textTop());
  section.getBoundingClientRect = () => new window.DOMRect(0, -body.scrollTop, 600, bottom() + body.scrollTop);
  return { body, textTop, bottom };
}

test('The text being read stays where it is while the draft over it grows, and makes room for one in sight', (t) => {
  const movedBy = [160, 40].map((scrolled) => {
    const reader = open(t);
    reader.receive({ kind: 'section', section: limits });
    const { body, textTop } = layOutSection();
    body.scrollTop = scrolled;
    const before = textTop();
    reader.receive({ kind: 'section', section: { ...limits, status: 'writing', draft: '' } });
    for (const added of ['Small files: 12 min.', '\nArchives: 30 min.']) reader.receive({ kind: 'draft', id: 1, added });
    return textTop() - before;
  });
  assert.deepEqual(movedBy, [0, 40]);
});

test('What is read below a section stays where it is as that gets its next version', (t) => {
  const reader = open(t);
  reader.receive({ kind: 'section', section: limits });
  const { body, bottom } = layOutSection();
  body.scrollTop = 900;
  const before = bottom();
  reader.receive({ kind: 'section', section: { ...limits, status: 'writing', draft: 'All files:\n45 min.' } });
  reader.receive({ kind: 'section', section: { ...limits, revision: 2, text: 'All files: 45 min.', layout: undefined } });
  assert.equal(bottom(), before);
});

test('A draft grows on the page by what is new of it, or gives way to another, over the version there is', (t) => {
  const reader = open(t);
  const writing = { ...limits, revision: 2, status: 'writing', layout: undefined };
  const shown = () => ['small', 'aside:not([hidden])', '.meeting-content > p'].map((part) => document.querySelector('.meeting-section ' + part)?.textContent);
  reader.receive({ kind: 'section', section: limits });
  reader.receive({ kind: 'section', section: { ...writing, draft: '' } });
  for (const added of ['Check ', 'the size.']) reader.receive({ kind: 'draft', id: 1, added });
  assert.deepEqual(shown(), ['Updating… · v2', 'Check the size.', 'Different deadlines.']);
  reader.receive({ kind: 'section', section: { ...writing, draft: 'All' } });
  reader.receive({ kind: 'draft', id: 1, added: ' files: 45 min.' });
  assert.deepEqual(shown(), ['Updating… · v2', 'All files: 45 min.', 'Different deadlines.']);
});

/** What is said of what the reader shows. */
const said = () => document.querySelector('.meeting-note')?.textContent;

/** Follows a meeting over a line that is in the test's hands, a new one each time the reader connects. @param {import('node:test').TestContext} t */
function follow(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { reader, page } = openOverPage(t);
  let line = new window.EventTarget();
  let isLineOpen = false;
  class Line extends window.EventTarget {
    constructor() {
      super();
      line = this;
      isLineOpen = true;
    }
    close() {
      isLineOpen = false;
    }
  }
  Object.assign(window, { WebSocket: Line, setTimeout: globalThis.setTimeout });
  reader.follow();
  return {
    page,
    isFollowing: () => isLineOpen,
    tell: (/** @type {object} */ message) => line.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify(message) })),
    close: (/** @type {number} */ code) => line.dispatchEvent(new window.CloseEvent('close', { code })),
    reconnect: () => t.mock.timers.tick(2200),
  };
}

test('Who follows a meeting is told at its end to save the notes, and still is once the line is closed', (t) => {
  const { tell, close } = follow(t);
  tell({ kind: 'ended' });
  close(1000);
  assert.equal(said(), 'Ended · save before closing');
});

test('Who is back after the end of a meeting is told to save the notes still there, not to follow again', (t) => {
  const line = { id: 1, speaker: 'user', text: 'Which limits?', final: true };
  for (const notes of [
    { sections: [limits], rows: [] },
    { sections: [], rows: [line] },
  ]) {
    const { tell, close, reconnect } = follow(t);
    tell({ kind: 'snapshot', documentMode: true, ...notes });
    close(1006);
    reconnect();
    close(4004);
    assert.equal(said(), 'Ended · save before closing');
    t.mock.timers.reset();
  }
});

test('Who follows a meeting before it has begun is told that there is no call yet', (t) => {
  follow(t).close(4004);
  assert.match(said() ?? '', /^No call yet/);
});

test('The notes of a meeting go with their session, and are followed no more', (t) => {
  const { page, isFollowing } = follow(t);
  page.overlays.pageShows(['desk']);
  const before = [dialog() !== null, isFollowing()];

  page.overlays.pageShows(['another']);

  assert.deepEqual([before, dialog(), isFollowing()], [[true, true], null, false]);
});

// The browser tells of the shade around a dialog as of the dialog itself
test('A press beside the notes of a meeting leaves them open: once it has ended they may be nowhere else', (t) => {
  const { page, tell, isFollowing } = follow(t);
  const notes = dialog();

  page.press(notes);
  const during = [dialog() === notes, isFollowing()];
  tell({ kind: 'ended' });
  page.press(notes);

  assert.deepEqual([during, dialog() === notes, said()], [[true, true], true, 'Ended · save before closing']);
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
