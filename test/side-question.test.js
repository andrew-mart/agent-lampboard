import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { viewerBackEvent } from '../public/view/ask-viewer.js';
import { createSideQuestion } from '../public/view/side-question.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

// the tab keeps the question being answered, the browser those answered: one test's are not another's
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { window } = new JSDOM('', { url: 'http://localhost/' });
  Object.assign(globalThis, { window, localStorage: window.localStorage, sessionStorage: window.sessionStorage });
});
afterEach(() => mock.timers.reset());

/** The side question of a session, as a page opened now has it. @param {string} session */
const sideOf = (session) => createSideQuestion(session, { onChange: () => undefined });

/**
 * A question asked and answered.
 * @param {ReturnType<typeof createSideQuestion>} side
 * @param {string} question @param {string} answer
 */
async function answered(side, question, answer) {
  const viewer = createViewerByHand();
  const reply = side.ask(question);
  await viewer.next('POST /api/btw').answer({ ok: true, answer });
  await reply;
}

test('An answer outlives a reload of the page, and so does a question being answered; what was closed does not', async () => {
  await answered(sideOf('s1'), 'Where is the config?', 'In src/config.ts.');
  createViewerByHand();
  void sideOf('s2').ask('And the tests?');
  const closed = sideOf('s3');
  await answered(closed, 'Closed?', 'Yes.');
  closed.close();

  const reloaded = ['s1', 's2', 's3'].map(sideOf);

  assert.deepEqual(reloaded.map((side) => side.now()), [{ question: 'Where is the config?', answer: 'In src/config.ts.' }, { question: 'And the tests?', answer: undefined }, undefined]);
  assert.deepEqual(reloaded.map((side) => side.leftAsking()), [undefined, 'And the tests?', undefined]);
});

test('The latest twenty side questions answered are kept to be read again, the same one shown again kept once', async () => {
  const side = sideOf('s1');
  for (let at = 1; at <= 25; at += 1) await answered(side, `Question ${at}`, `Answer ${at}`);
  const kept = () => sideOf('s1').answered().map(({ question }) => question);
  const asAnswered = kept();
  side.close();
  side.showLatest();

  const latest = Array.from({ length: 20 }, (_, at) => `Question ${at + 6}`);
  assert.deepEqual([asAnswered, kept()], [latest, latest]);
  assert.deepEqual(sideOf('s2').answered(), []);
});

test('The same question asked again and answered otherwise is another one', async () => {
  const side = sideOf('s1');
  await answered(side, 'How many tests fail?', 'Three.');
  await answered(side, 'How many tests fail?', 'None.');

  assert.deepEqual(side.answered().map(({ answer }) => answer), ['Three.', 'None.']);
});

test('An answer that a page before this one showed is kept to be read again as it is closed', () => {
  window.sessionStorage.setItem('viewer.btw.s1', JSON.stringify({ question: 'Where is the config?', answer: 'In src/config.ts.' }));
  const side = sideOf('s1');

  side.close();

  assert.deepEqual(side.answered(), [{ question: 'Where is the config?', answer: 'In src/config.ts.' }]);
});

test('An answer whose requests failed is asked for by one more, not by one for each', async () => {
  const viewer = createViewerByHand();
  void sideOf('s1').ask('Which clock?');
  // the browser was put away meanwhile: the first request may be lost
  window.dispatchEvent(new window.Event(viewerBackEvent));
  for (const request of [viewer.next('POST /api/btw'), viewer.next('POST /api/btw')]) await request.fail();

  mock.timers.tick(3000);

  assert.deepEqual(viewer.waiting(), ['POST /api/btw']);
  assert.equal(viewer.next('POST /api/btw').body.resume, true, 'the question is not typed again');
});

test('An answer whose request is lost without a word is asked for again after a while: the link may be well otherwise', async () => {
  const viewer = createViewerByHand();
  const side = sideOf('s1');
  const reply = side.ask('Which clock?');
  viewer.next('POST /api/btw');

  for (const ms of [46_000, 3000]) {
    mock.timers.tick(ms);
    await new Promise((done) => setImmediate(done));
  }
  const again = viewer.next('POST /api/btw');
  await again.answer({ ok: true, answer: 'A real one.' });

  assert.equal(again.body.resume, true, 'the question is not typed again');
  assert.deepEqual([await reply, side.now()?.answer], [{ ok: true, answer: 'A real one.' }, 'A real one.']);
});

test('The first reply to a side question counts: nothing is asked for after it', async () => {
  const viewer = createViewerByHand();
  const side = sideOf('s1');
  const reply = side.ask('Which clock?');
  // the viewer is back before the answer would be asked for again
  await viewer.next('POST /api/btw').fail();
  window.dispatchEvent(new window.Event(viewerBackEvent));
  await viewer.next('POST /api/btw').answer({ ok: true, answer: 'A real one.' });

  mock.timers.tick(3000);
  window.dispatchEvent(new window.Event(viewerBackEvent));

  assert.deepEqual([await reply, side.now()?.answer], [{ ok: true, answer: 'A real one.' }, 'A real one.']);
  assert.deepEqual(viewer.waiting(), []);
});

test('A side question outlasts a viewer that restarts, and is given up when none answers for minutes', async () => {
  const viewer = createViewerByHand();
  const side = sideOf('s1');
  const reply = side.ask('Which clock?');
  let seconds = 0;
  const unanswered = async () => {
    await viewer.next('POST /api/btw').fail();
    mock.timers.tick(3000);
    seconds += 3;
  };

  while (seconds < 60) await unanswered();
  const afterAMinute = side.now();
  while (viewer.waiting().length > 0 && seconds < 600) await unanswered();

  assert.deepEqual(afterAMinute, { question: 'Which clock?', answer: undefined });
  assert.deepEqual([await reply, side.now()], [undefined, undefined]);
});

test('What becomes of a question closed before it was answered leaves the one asked since alone', async () => {
  const seen = [];
  for (const reply of [{ ok: false, error: 'box-not-empty' }, { ok: true, answer: 'A real one.' }]) {
    const viewer = createViewerByHand();
    const side = sideOf('s1');
    const first = side.ask('Which clock?');
    const request = viewer.next('POST /api/btw');
    side.close();
    void side.ask('And the port?');

    await request.answer(reply);
    await first;
    seen.push([side.now(), sideOf('s1').leftAsking(), side.answered().map(({ question }) => question)]);
  }

  const asked = { question: 'And the port?', answer: undefined };
  assert.deepEqual(seen, [[asked, 'And the port?', []], [asked, 'And the port?', ['Which clock?']]]);
});

test('A question refused stays so over a reload, not asked for again, and is kept with its reason among those answered as another takes its place', async () => {
  const viewer = createViewerByHand();
  const side = sideOf('s1');
  const reply = side.ask('Which clock?');
  await viewer.next('POST /api/btw').answer({ ok: false, error: 'box-not-empty' });
  await reply;
  side.leaveRefused('Which clock?', 'Clear the box there first.');

  const reloaded = sideOf('s1');
  const seen = [reloaded.now(), reloaded.leftAsking(), reloaded.answered()];
  await answered(reloaded, 'And the port?', '8080.');

  assert.deepEqual(seen, [{ question: 'Which clock?', answer: undefined, refused: 'Clear the box there first.' }, undefined, []]);
  assert.deepEqual(reloaded.answered(), [{ question: 'Which clock?', answer: 'Clear the box there first.' }, { question: 'And the port?', answer: '8080.' }]);
});

test('A question refused and asked again is kept once, as it was answered then', async () => {
  const side = sideOf('s1');
  side.leaveRefused('Which clock?', 'Clear the box there first.');

  await answered(side, 'Which clock?', 'The one in UTC.');

  assert.deepEqual(side.answered(), [{ question: 'Which clock?', answer: 'The one in UTC.' }]);
});

test('A question refused after the next one was asked leaves that over the box, and is kept with its reason', () => {
  createViewerByHand();
  let changes = 0;
  const side = createSideQuestion('s1', { onChange: () => void (changes += 1) });
  void side.ask('Which clock?');
  side.close();
  void side.ask('And the port?');
  const before = changes;

  side.leaveRefused('Which clock?', 'Clear the box there first.');

  assert.deepEqual([side.now(), side.answered()], [{ question: 'And the port?', answer: undefined }, [{ question: 'Which clock?', answer: 'Clear the box there first.' }]]);
  assert.equal(changes - before, 1, 'it can be leafed back to at once');
});
