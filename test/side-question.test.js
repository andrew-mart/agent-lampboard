import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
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

test('A side question outlasts a viewer that restarts, and is given up when none answers for minutes', async () => {
  const viewer = createViewerByHand();
  const side = sideOf('s1');
  const reply = side.ask('Which clock?');
  let seconds = 0;
  const unanswered = async () => {
    await viewer.next('POST /api/btw').fail();
    mock.timers.tick(3000);
    await new Promise((done) => setImmediate(done));
    seconds += 3;
  };

  while (seconds < 60) await unanswered();
  const afterAMinute = side.now();
  while (viewer.waiting().length > 0 && seconds < 600) await unanswered();

  assert.deepEqual(afterAMinute, { question: 'Which clock?', answer: undefined });
  assert.deepEqual([await reply, side.now()], [undefined, undefined]);
});
