import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { putUp, sendPrompt, takePromptBack } from '../public/view/send-prompt.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

/** What the viewer marks all its answers with; a login or a proxy in front of it has none. */
const viewers = { 'X-Viewer-Build': 'b1' };
const page = '<!doctype html><title>Sign in</title>';
const taken = { ok: true, pane: 'w1:p1' };
const unanswered = { kind: 'unanswered' };
const settled = () => new Promise((done) => setImmediate(done));

/** How a prompt went by what came back: the status, the words, the headers. */
const answers = /** @type {const} */ ([
  ['the terminal took it', 200, '{"ok":true,"pane":"w1:p1"}', viewers, { kind: 'taken' }],
  ['a page has it in its box again', 200, '{"ok":true,"isBack":true}', viewers, { kind: 'back' }],
  ['the terminal did not take it', 200, '{"ok":false,"error":"offline"}', viewers, { kind: 'refused', why: 'The session is no longer running.', isAsking: false }],
  ['the agent asks something first', 200, '{"ok":false,"error":"asking"}', viewers, { kind: 'refused', why: 'The agent shows something over its prompt box in its terminal — a question, a menu — answer or close it there first.', isAsking: true }],
  ['the viewer has its pictures no longer', 409, '{"ok":false,"error":"missing-uploads","missing":["shot.png",4]}', viewers, { kind: 'refused', why: 'The viewer has some of its images no longer: take it back, and attach them again.', missing: ['shot.png'] }],
  ['the viewer refuses it in plain words', 413, 'Too long a prompt', viewers, { kind: 'refused', why: 'Too long a prompt' }],
  ['the viewer explains why', 400, '{"ok":false,"error":"bad-uploads","message":"Attach fewer."}', viewers, { kind: 'refused', why: 'Attach fewer.' }],
  ['the viewer refuses it for a reason this page does not know, being older', 200, '{"ok":false,"error":"asleep"}', viewers, { kind: 'refused', why: 'asleep' }],
  ['an older viewer, which marks nothing, refuses it', 400, '{"ok":false,"error":"Bad session id"}', {}, { kind: 'refused', why: 'Bad session id' }],
  ['the viewer refuses it without a word', 400, ' ', viewers, { kind: 'refused', why: 'The viewer refused it (HTTP 400).' }],
  ['the viewer failed', 500, 'It failed', viewers, unanswered],
  ['the viewer answers as this page does not know', 200, '{"typed":1}', viewers, unanswered],
  ['a login in front of the viewer asks who it is', 401, page, {}, unanswered],
  ['a login in front of the viewer shows its page', 200, page, {}, unanswered],
  ['a proxy in front of the viewer does not reach it', 502, page, {}, unanswered],
]);
for (const [what, status, words, headers, sent] of answers) {
  test(`A prompt is ${sent.kind} when ${what}`, async () => {
    /** @type {string[]} */
    const asked = [];
    const fetch = async (/** @type {string} */ address) => {
      asked.push(address);
      return new Response(words, { status, headers });
    };
    Object.assign(globalThis, { fetch });

    assert.deepEqual([await sendPrompt('s1', { id: 'p1', text: 'Run the tests' }), asked], [sent, ['/api/send']]);
  });
}

// another request for it may have come through: an earlier one, or another tab's
test('A prompt that something in front of the viewer does not let through is refused once the viewer says that nothing of it was typed, nor will be', async () => {
  const [firewall, proxy] = [new Response(page, { status: 403 }), Response.json({ error: 'Bad request' }, { status: 400 })];
  const isBack = Response.json({ ok: true, isBack: true });
  const seen = [];
  for (const [minds, back] of /** @type {const} */ ([[firewall, isBack], [proxy, isBack], [firewall, Response.json(taken)], [firewall, firewall]])) {
    /** @type {string[]} */
    const told = [];
    const fetch = async (/** @type {string} */ address, /** @type {{ body: string }} */ { body }) => {
      told.push(`${address} ${JSON.parse(body).id}`);
      return (address === '/api/send' ? minds : back).clone();
    };
    Object.assign(globalThis, { fetch });
    const sent = await sendPrompt('s1', { id: 'p1', text: 'Drop the tables' });
    assert.deepEqual(told, ['/api/send p1', '/api/send/back p1']);
    seen.push(sent.kind === 'refused' ? sent.why : sent.kind);
  }

  const why = (/** @type {number} */ status) => `Something in front of the viewer did not let it through (HTTP ${status}).`;
  assert.deepEqual(seen, [why(403), why(400), 'taken', 'unanswered']);
});

test('The viewer is told of a prompt whole, and no more than there is of it; one is taken back by its id', async () => {
  const viewer = createViewerByHand();

  const whole = { id: 'p1', text: 'Run the tests', uploads: ['shot.png'], how: { now: /** @type {const} */ (true) } };
  void sendPrompt('s1', whole);
  void sendPrompt('s1', { id: 'p2', text: '/model', phrase: false });
  const back = takePromptBack('s1', 'p3');
  const told = await viewer.answersEach('POST /api/send', [taken, taken]);
  const asked = viewer.next('POST /api/send/back');
  await asked.answer({ ok: true, isBack: true });

  assert.deepEqual(told, [
    { session: 's1', id: 'p1', text: 'Run the tests', uploads: ['shot.png'], now: true, refusalStands: true },
    { session: 's1', id: 'p2', text: '/model', phrase: false, refusalStands: true },
  ]);
  assert.deepEqual([asked.body, await back], [{ session: 's1', id: 'p3' }, { kind: 'back' }]);
});

test('A prompt whose request is lost under way is told of once more under its id, and then no more; one that failed at once is not', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const viewer = createViewerByHand();
  /** Half a minute without a word of an answer. @returns {Promise<unknown>} — the id it was told under */
  const lost = async () => {
    const { body } = viewer.next('POST /api/send');
    mock.timers.tick(31_000);
    await settled();
    return body.id;
  };

  const late = sendPrompt('s1', { id: 'p1', text: 'Run the tests' });
  const ids = [await lost()];
  const again = viewer.next('POST /api/send');
  ids.push(again.body.id);
  await again.answer(taken);
  const never = sendPrompt('s1', { id: 'p2', text: 'Then commit' });
  ids.push(await lost(), await lost());
  const failed = sendPrompt('s1', { id: 'p3', text: 'And push' });
  await viewer.next('POST /api/send').fail();
  mock.timers.reset();

  assert.deepEqual([ids, await late, await never, await failed, viewer.waiting()], [['p1', 'p1', 'p2', 'p2'], { kind: 'taken' }, unanswered, unanswered, []]);
});

test('A long prompt is waited for as much longer as a slow line takes with it, before it is told of once more', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const viewer = createViewerByHand();
  const sending = sendPrompt('s1', { id: 'p1', text: 'x'.repeat(40_000) });
  const request = viewer.next('POST /api/send');

  mock.timers.tick(60_000);
  await settled();
  const again = viewer.waiting();
  await request.answer(taken);
  mock.timers.reset();

  assert.deepEqual([again, await sending], [[], { kind: 'taken' }]);
});

test('Pictures put up have the names that the viewer gives them; one that it has already does not go up again, one refused is told of, and so is how many are up when the rest is given up', async () => {
  const viewer = createViewerByHand();
  const picture = (/** @type {string} */ name) => ({ mediaType: 'image/png', blob: new Blob([name], { type: 'image/png' }), uploaded: undefined });
  const images = [{ ...picture('one'), uploaded: 'one.png' }, picture('two')];
  /** @type {number[]} */
  const told = [];
  const how = { signal: new AbortController().signal, onUpload: (/** @type {readonly object[]} */ _images, /** @type {{ done: number }} */ { done }) => void told.push(done) };

  const putting = putUp(images, how);
  await settled();
  await viewer.next('POST /api/upload').answer({ ok: true, name: 'two.png' });
  const up = await putting;
  const refusing = putUp([picture('three')], how);
  await settled();
  await viewer.next('POST /api/upload').answer({ ok: false, error: 'An attached image must be under 15 MB.' }, 413);
  const refused = await refusing;
  const givingUp = new AbortController();
  const givenUp = putUp([...up.images, picture('four')], { ...how, signal: givingUp.signal });
  await settled();
  givingUp.abort();
  const left = await givenUp;

  assert.deepEqual([up.ok && up.names, up.images.map(({ uploaded }) => uploaded)], [['one.png', 'two.png'], ['one.png', 'two.png']]);
  assert.deepEqual([refused.ok ? '' : refused.why, refused.images.map(({ uploaded }) => uploaded)], ['An attached image must be under 15 MB.', [undefined]]);
  assert.equal(left.ok ? '' : left.why, 'Upload cancelled (2 of 3 already uploaded).');
  assert.ok(told.includes(2));
});
