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

test('A question that is all in its address goes to it as it is', async () => {
  const got = viewerGiving(Response.json([]));

  await askViewer('/api/phrases');

  assert.equal(got[0]?.url, 'http://localhost/api/phrases');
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

test('A command the viewer refuses in plain words, or does not answer, is one that failed', async () => {
  viewerGiving(new Response('Not found', { status: 404 }));
  const refused = await tellHerdr('closeTab', { tab: 'w1:t1' });
  viewerGiving();
  const outOfReach = await tellHerdr('createWorkspace', { label: 'notes', folder: '~/notes', start: 'shell', create: false });

  assert.deepEqual([refused, outOfReach], [{ ok: false, error: 'failed' }, { ok: false, error: 'failed' }]);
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

test('Why the viewer did not do as told is told in its own word; that it did not answer is a reason too', () => {
  const answers = [{ ok: true }, [], null, { ok: false, error: 'exists' }, { ok: false }, undefined];

  assert.deepEqual(answers.map(refusalIn), [undefined, undefined, undefined, 'exists', 'unexplained', 'no-answer']);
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
  t.mock.timers.tick(1);
  await new Promise((done) => setImmediate(done));

  assert.deepEqual(answers, [{ state: 'live' }, undefined]);
});
