import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { sendWithPictures, sendWords } from '../public/view/send-prompt.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

/** What the viewer marks all its answers with; a login or a proxy in front of it has none. */
const viewers = { 'X-Viewer-Build': 'b1' };
const page = '<!doctype html><title>Sign in</title>';
const unanswered = { kind: 'unanswered' };
/** @param {number} status */
const stopped = (status) => ({ kind: 'refused', why: `Something in front of the viewer did not let it through (HTTP ${status}).` });
const settled = () => new Promise((done) => setImmediate(done));

/** How a prompt went by what came back: the status, the words, the headers. */
const answers = /** @type {const} */ ([
  ['the terminal took it', 200, '{"ok":true,"pane":"w1:p1"}', viewers, { kind: 'taken' }],
  ['the terminal did not take it', 200, '{"ok":false,"error":"offline"}', viewers, { kind: 'refused', why: 'The session is no longer running.', isAsking: false }],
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
  ['a firewall in front of the viewer minds its words, and shows a page', 403, page, {}, stopped(403)],
  ['a proxy in front of the viewer does not let it through', 400, '{"error":"Bad request"}', {}, stopped(400)],
]);
for (const [what, status, words, headers, sent] of answers) {
  test(`A prompt is ${sent.kind} when ${what}`, async () => {
    Object.assign(globalThis, { fetch: async () => new Response(words, { status, headers }) });

    assert.deepEqual(await sendWords('s1', { id: 'p1', text: 'Run the tests' }), sent);
  });
}

test('Pictures that the viewer has cleaned up since are uploaded once more, those alone; missing again, the reader is asked', async () => {
  const viewer = createViewerByHand();
  const images = ['one', 'two'].map((name) => ({ mediaType: 'image/png', blob: new Blob([name], { type: 'image/png' }), uploaded: `${name}.png` }));
  const sending = sendWithPictures('s1', { id: 'p1', text: 'Look', images }, { signal: new AbortController().signal, onUpload: () => undefined });
  /** @param {readonly string[]} missing */
  const isMissing = async (missing) => {
    await settled();
    const request = viewer.next('POST /api/send');
    await request.answer({ ok: false, error: 'missing-uploads', missing }, 409);
    return request.body.uploads;
  };

  const uploads = [await isMissing(['two.png'])];
  await settled();
  await viewer.next('POST /api/upload').answer({ ok: true, name: 'again.png' });
  uploads.push(await isMissing(['again.png']));
  const { sent, images: left } = await sending;

  assert.deepEqual(uploads, [['one.png', 'two.png'], ['one.png', 'again.png']]);
  assert.deepEqual([sent.kind, viewer.waiting(), left.map(({ uploaded }) => uploaded)], ['refused', [], ['one.png', undefined]]);
});

test('A prompt whose request is lost under way is sent once more under its id; one that failed at once is not', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const viewer = createViewerByHand();

  const lost = sendWords('s1', { id: 'p1', text: 'Run the tests' });
  viewer.next('POST /api/send');
  mock.timers.tick(31_000);
  await settled();
  const again = viewer.next('POST /api/send');
  await again.answer({ ok: true, pane: 'w1:p1' });
  const failed = sendWords('s1', { id: 'p2', text: 'Then commit' });
  await viewer.next('POST /api/send').fail();
  const asked = viewer.waiting();
  mock.timers.reset();

  assert.deepEqual([again.body.id, await lost, await failed, asked], ['p1', { kind: 'taken' }, unanswered, []]);
});

test('A long prompt is waited for as much longer as a slow line takes with it, before it is sent once more', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const viewer = createViewerByHand();
  const sending = sendWords('s1', { id: 'p1', text: 'x'.repeat(40_000) });
  const request = viewer.next('POST /api/send');

  mock.timers.tick(60_000);
  await settled();
  const again = viewer.waiting();
  await request.answer({ ok: true, pane: 'w1:p1' });
  mock.timers.reset();

  assert.deepEqual([again, await sending], [[], { kind: 'taken' }]);
});

/** A prompt with a picture that is up already, sent. */
const sendPicture = () => {
  const images = [{ mediaType: 'image/png', blob: new Blob(['one'], { type: 'image/png' }), uploaded: 'one.png' }];
  return sendWithPictures('s1', { id: 'p1', text: 'Look', images }, { signal: new AbortController().signal, onUpload: () => undefined });
};
const live = { state: 'live', status: 'busy', pane: 'w1:p1', queued: [] };

test('A prompt with pictures is asked about under its id for as long as the viewer is there: its terminal may be busy for minutes', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const viewer = createViewerByHand();
  /** The request for it, and half a minute without a word. */
  const lost = async () => {
    await settled();
    const { body } = viewer.next('POST /api/send');
    mock.timers.tick(31_000);
    await settled();
    return body.id;
  };

  const typedLate = sendPicture();
  const ids = [];
  const lookedAt = [];
  for (let times = 0; times < 2; times += 1) {
    ids.push(await lost(), await lost());
    const look = viewer.next('GET /api/live');
    lookedAt.push(look.query.session);
    await look.answer(live);
  }
  await viewer.next('POST /api/send').answer({ ok: true, pane: 'w1:p1' });
  mock.timers.reset();

  assert.deepEqual([ids, lookedAt], [['p1', 'p1', 'p1', 'p1'], ['s1', 's1']]);
  assert.deepEqual((await typedLate).sent, { kind: 'taken' });
});

test('A prompt with pictures whose request breaks off is asked about if the viewer is back in a few seconds, and is with the reader again if not', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const viewer = createViewerByHand();
  const breaksOff = async () => {
    await settled();
    const request = viewer.next('POST /api/send');
    await request.fail();
    return request.body.id;
  };
  /** What is asked at once after a look that found no viewer. @type {string[]} */
  const atOnce = [];
  const isLookedForInVain = async () => {
    await viewer.next('GET /api/live').answer(null);
    atOnce.push(...viewer.waiting());
    mock.timers.tick(3000);
    await settled();
  };

  const soonBack = sendPicture();
  const first = await breaksOff();
  await isLookedForInVain();
  await viewer.next('GET /api/live').answer(live);
  const again = viewer.next('POST /api/send');
  await again.answer({ ok: true, pane: 'w1:p1' });
  const awayForLong = sendPicture();
  await breaksOff();
  for (let looks = 0; looks < 4; looks += 1) await isLookedForInVain();
  mock.timers.reset();

  assert.deepEqual([again.body.id, (await soonBack).sent], [first, { kind: 'taken' }]);
  assert.deepEqual([(await awayForLong).sent, viewer.waiting(), atOnce], [unanswered, [], []]);
});

test('A prompt with pictures that is never answered, the viewer there all the while, is with the reader again in the end', async () => {
  const viewer = createViewerByHand();
  const sending = sendPicture();
  await settled();

  let asks = 0;
  for (; asks < 20 && viewer.waiting().includes('POST /api/send'); asks += 1) {
    await viewer.next('POST /api/send').isStopped(502);
    if (viewer.waiting().includes('GET /api/live')) await viewer.next('GET /api/live').answer(live);
  }

  assert.deepEqual([asks, viewer.waiting(), (await sending).sent], [5, [], unanswered]);
});
