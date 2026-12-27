import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askViewer, refusalIn, tellHerdr, tellViewer } from '../public/view/ask-viewer.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

/**
 * A viewer that gives this reply to whatever the page sends — with none, it is out of reach — and what it was sent.
 * @param {Response} [reply]
 */
function viewerGiving(reply) {
  /** @type {Request[]} */
  const got = [];
  globalThis.fetch = async (address, init) => {
    const request = new Request(new URL(String(address), 'http://localhost/'), init);
    request.signal.throwIfAborted();
    got.push(request);
    if (reply === undefined) throw new TypeError('Failed to fetch');
    return reply.clone();
  };
  return got;
}

test('What is asked goes in the address, whatever is in it, but for what is not known', async () => {
  const got = viewerGiving(Response.json({ entries: [] }));

  const answer = await askViewer('/api/dir', { path: 'C:\\R&D\\café + bar', count: 3, order: undefined });

  const { pathname, searchParams } = new URL(got[0]?.url ?? '');
  assert.deepEqual([got[0]?.method, pathname], ['GET', '/api/dir']);
  assert.deepEqual(Object.fromEntries(searchParams), { path: 'C:\\R&D\\café + bar', count: '3' });
  assert.deepEqual(answer, { entries: [] });
});

test('What a question has in its address already stays there', async () => {
  const got = viewerGiving(Response.json([]));

  await askViewer('/api/phrases');
  await askViewer('/api/notes?with=desk', { session: 's1' });

  assert.deepEqual(got.map(({ url }) => url), ['http://localhost/api/phrases', 'http://localhost/api/notes?with=desk&session=s1']);
});

test('What is told goes as JSON, with what the viewer knows its own page by', async () => {
  const got = viewerGiving(Response.json({ ok: true }));

  const answer = await tellViewer('/api/kept', { pane: 'w1:p1', count: null });

  const [request] = got;
  assert.deepEqual([request?.method, request?.url], ['POST', 'http://localhost/api/kept']);
  assert.deepEqual(await request?.json(), { pane: 'w1:p1', count: null });
  assert.deepEqual([request?.headers.get('content-type'), request?.headers.get('x-viewer')], ['application/json', '1']);
  assert.deepEqual(answer, { ok: true });
});

test('A command of herdr’s goes to the viewer by its name, and what came of it is read as that command tells it', async () => {
  const got = viewerGiving(Response.json({ ok: true, target: '#/pane/w1:p2' }));

  const outcomes = [await tellHerdr('duplicateTab', { tab: 'w1:t1' }), await tellHerdr('closeTab', { tab: 'w1:t1' })];

  assert.deepEqual(outcomes, [{ ok: true, target: '#/pane/w1:p2' }, { ok: true }]);
  assert.deepEqual(got.map(({ method, url }) => `${method} ${url}`), ['POST http://localhost/api/herdr/duplicateTab', 'POST http://localhost/api/herdr/closeTab']);
  assert.deepEqual(await got[0]?.json(), { tab: 'w1:t1' });
});

test('A command the viewer refuses in plain words, or fails at, is not done; one it does not answer may be', async () => {
  viewerGiving(new Response('Not found', { status: 404, headers }));
  const refused = await tellHerdr('closeTab', { tab: 'w1:t1' });
  viewerGiving(new Response(null, { status: 500, headers }));
  const failedAt = await tellHerdr('closeTab', { tab: 'w1:t1' });
  viewerGiving();
  const outOfReach = await tellHerdr('createWorkspace', { label: 'notes', folder: '~/notes', start: 'shell', create: false });

  assert.deepEqual([refused, failedAt, outOfReach].map((outcome) => outcome.ok || outcome.error), ['failed', 'failed', 'no-answer']);
});

test('What is told as the page may be closed still goes when it is', async () => {
  const got = viewerGiving(Response.json({ ok: true }));

  await tellViewer('/api/diagnostics', {}, { keepalive: true });

  assert.equal(got[0]?.keepalive, true);
});

const page = '<!doctype html><title>Log in</title>';
/** What may come back, and what the page is given of it: undefined — no answer. @type {[string, Response, unknown][]} */
const replies = [
  ['JSON', Response.json({ branch: 'main' }), { branch: 'main' }],
  ['null, told where there is nothing to tell', Response.json(null), null],
  ['a refusal explained in JSON, whatever its status', Response.json({ ok: false, error: 'exists' }, { status: 409 }), { ok: false, error: 'exists' }],
  ['a refusal in plain words', new Response('Bad session id', { status: 400 }), undefined],
  ['the page of a login that says all is well', new Response(page), undefined],
  ['the page of a proxy that says it is not', new Response(page, { status: 502 }), undefined],
  ['JSON of a proxy that says it is not', Response.json({ message: 'Bad gateway' }, { status: 502 }), undefined],
];

for (const [name, reply, given] of replies) {
  test(`Taken for ${given === undefined ? 'no answer' : 'an answer'}: ${name}`, async () => {
    viewerGiving(reply);

    assert.deepEqual([await askViewer('/api/branch'), await tellViewer('/api/desk', {})], [given, given]);
  });
}

/** What the viewer marks every answer of its own with (server/app.js). */
const headers = { 'X-Viewer-Build': '1a2b' };
/** What may come back for something told, and why it was not done, as the page is given it. @type {[string, Response, string][]} */
const refusals = [
  ['The viewer refuses in plain words', new Response('Bad change of the notes', { status: 400, headers }), 'Bad change of the notes'],
  ['The viewer fails at it', new Response(null, { status: 500, headers }), 'viewer-failed'],
  ['A proxy refuses, with a page of its own', new Response(page, { status: 413 }), 'no-answer'],
  ['A proxy fails, with a page of its own', new Response(page, { status: 502 }), 'no-answer'],
];

for (const [name, reply, reason] of refusals) {
  test(`${name}: why what is told is not done is "${reason}"`, async () => {
    viewerGiving(reply);

    assert.equal(refusalIn(await tellViewer('/api/notes', {})), reason);
  });
}

// Whoever asks reads what is asked for, and has nothing to say of why there is none
test('A question the viewer fails at has no answer', async () => {
  viewerGiving(new Response(null, { status: 500, headers }));

  assert.equal(await askViewer('/api/notes'), undefined);
});

test('Why the viewer did not do as told is told in its own word; that it did not answer is a reason too', () => {
  const answers = [{ ok: true }, { ok: false, error: 'exists' }, { ok: false }, undefined];

  assert.deepEqual(answers.map((answer) => refusalIn(answer)), [undefined, 'exists', 'unexplained', 'no-answer']);
});

// A login or a proxy in front of the viewer may answer for it, in JSON and with 200
test('Only what the viewer says to be done is done: to any other answer there was none', () => {
  const answers = [{ error: 'login' }, { ok: 'yes' }, {}, [], null, 'OK', 200, true];

  assert.deepEqual(answers.map((answer) => refusalIn(answer)), answers.map(() => 'no-answer'));
});

test('Told what is there now, whoever changed it knows it to be done, and by nothing else', () => {
  const answers = [[], ['A'], { ok: true }, { error: 'login' }, { ok: false, error: 'exists' }, undefined];

  assert.deepEqual(answers.map((answer) => refusalIn(answer, Array.isArray)), [undefined, undefined, 'no-answer', 'no-answer', 'exists', 'no-answer']);
});

test('There is no answer from a viewer out of reach, nor to a question given up, before it is asked or on its way', async () => {
  viewerGiving();
  const outOfReach = [await askViewer('/api/branch'), await tellViewer('/api/desk', {})];
  viewerGiving(Response.json({ ok: true }));
  const givenUpBefore = await askViewer('/api/file/blame', {}, { signal: AbortSignal.abort() });
  const viewer = createViewerByHand();
  const givingUp = new AbortController();
  const asked = askViewer('/api/file/blame', {}, { signal: givingUp.signal });
  givingUp.abort();

  assert.deepEqual([...outOfReach, givenUpBefore, await asked], [undefined, undefined, undefined, undefined]);
  assert.deepEqual(viewer.waiting(), []);
});

// A phone loses requests under way as its browser is put away: nothing comes of one, not even that it failed
test('An answer is waited for as long as told, and no longer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const viewer = createViewerByHand();
  /** @type {unknown[]} */
  const answers = [];
  void askViewer('/api/live', {}, { withinMs: 10_000 }).then((answer) => answers.push(answer));
  void tellViewer('/api/pane/input', {}, { withinMs: 10_000 }).then((answer) => answers.push(answer));

  t.mock.timers.tick(9_999);
  await viewer.next('GET /api/live').answer({ state: 'live' });
  t.mock.timers.tick(10);
  await new Promise((done) => setImmediate(done));

  assert.deepEqual(answers, [{ state: 'live' }, undefined]);
});

// Whatever is told may be a change, and what comes after it waits. Over a slow line a long note is minutes on its way: given up
// before it is there, it would never be
test('What is told is given up after twenty seconds, whoever tells it, and a second more for each thousand characters of it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const viewer = createViewerByHand();

  void tellViewer('/api/notes', { text: 'x'.repeat(40_000) });
  t.mock.timers.tick(60_000);
  const meanwhile = viewer.waiting();
  t.mock.timers.tick(1000);

  assert.deepEqual([meanwhile, viewer.waiting()], [['POST /api/notes'], []]);
});

// …and a long list as long on its way back: given up half-way, it would be asked for again and again
test('An answer is waited for as long as more of it comes, and no longer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  /**
   * What the page is given of an answer that comes in these pieces, 15 s apart, and then no more.
   * @param {readonly string[]} pieces @param {{ isWhole: boolean }} how
   */
  const answerIn = async (pieces, { isWhole }) => {
    const line = new TransformStream();
    const viewer = line.writable.getWriter();
    globalThis.fetch = async (_, init) => {
      init?.signal?.addEventListener('abort', () => void viewer.abort(init.signal?.reason));
      return new Response(line.readable);
    };
    const answer = askViewer('/api/notes', {}, { withinMs: 20_000 });
    for (const piece of pieces) {
      await new Promise((done) => setImmediate(done));
      t.mock.timers.tick(15_000);
      // given up by the page, the line takes no more
      await viewer.write(new TextEncoder().encode(piece)).catch(() => undefined);
    }
    if (isWhole) await viewer.close().catch(() => undefined);
    await new Promise((done) => setImmediate(done));
    t.mock.timers.tick(20_000);
    return answer;
  };

  assert.deepEqual(await answerIn(['["Ask', ' Ben', '"]'], { isWhole: true }), ['Ask Ben']);
  assert.equal(await answerIn(['["Ask', ' Ben'], { isWhole: false }), undefined);
});

test('Whoever waits for an answer is told of each piece of it as it comes, its head the first', async () => {
  const line = new TransformStream();
  const viewer = line.writable.getWriter();
  globalThis.fetch = async () => new Response(line.readable);
  let pieces = 0;
  /** @type {number[]} */
  const heard = [];
  const hears = async () => {
    await new Promise((done) => setImmediate(done));
    heard.push(pieces);
  };

  const answer = askViewer('/api/notes', {}, { onPiece: () => (pieces += 1) });
  await hears();
  for (const piece of ['["Ask', ' Ben"]']) {
    await viewer.write(new TextEncoder().encode(piece));
    await hears();
  }
  await viewer.close();

  assert.deepEqual([await answer, heard], [['Ask Ben'], [1, 2, 3]]);
});
