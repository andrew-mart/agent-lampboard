// A reply that the viewer may be long in making, over a real connection (server/http.js: sendSoon).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { sendSoon } from '../server/http.js';

/** A request to a viewer that has its answer once the test says so. @param {import('node:test').TestContext} t */
async function asked(t) {
  /** @type {(answer: unknown) => void} */
  let answer = () => undefined;
  const coming = new Promise((resolve) => {
    answer = resolve;
  });
  /** @type {() => void} */
  let taken = () => undefined;
  const isTaken = new Promise((resolve) => {
    taken = () => resolve(undefined);
  });
  const server = createServer((_request, response) => {
    void sendSoon(response, coming);
    taken();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object');
  const reply = fetch(`http://127.0.0.1:${address.port}/`);
  await isTaken;
  return { reply, answer };
}

test('An answer that is there soon comes as any other, compressed; one that is long in coming says every five seconds that it is, and is whole in the end', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const changes = { ok: true, files: Array.from({ length: 200 }, (_, at) => `src/part${at}.ts`) };
  const soon = await asked(t);
  soon.answer(changes);
  const quick = await soon.reply;
  const late = await asked(t);
  for (const _five of [1, 2]) {
    t.mock.timers.tick(5000);
    await new Promise((done) => setImmediate(done));
  }
  // it goes with the first sign of life
  const slow = (await late.reply).body?.pipeThrough(new TextDecoderStream()).getReader();
  const first = (await slow?.read())?.value;
  late.answer(changes);
  let whole = first ?? '';
  for (let piece = await slow?.read(); piece?.done === false; piece = await slow?.read()) whole += piece.value;

  assert.deepEqual({ quick: [quick.headers.get('content-encoding'), await quick.json()], first, slow: JSON.parse(whole) }, { quick: ['gzip', changes], first: ' ', slow: changes });
});
