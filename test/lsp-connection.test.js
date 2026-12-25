import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createLspConnection } from '../server/lsp-connection.js';

/** A message as a language server writes it. @param {unknown} message */
const framed = (message) => {
  const body = Buffer.from(JSON.stringify(message));
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n`), body]);
};

/** A connection to a server that is this test: what it is sent, by turns, and what it says. */
function connected() {
  const output = new PassThrough();
  const input = new PassThrough();
  /** @type {unknown[]} */
  const sent = [];
  let unread = '';
  input.on('data', (chunk) => {
    unread += chunk.toString('utf8');
    for (let found = /^Content-Length: (\d+)\r\n\r\n/.exec(unread); found !== null; found = /^Content-Length: (\d+)\r\n\r\n/.exec(unread)) {
      const bytes = Buffer.from(unread.slice(found[0].length));
      sent.push(JSON.parse(bytes.subarray(0, Number(found[1])).toString('utf8')));
      unread = bytes.subarray(Number(found[1])).toString('utf8');
    }
  });
  /** @type {[string, unknown][]} */
  const told = [];
  const connection = createLspConnection({ output, input, answer: (method, params) => ({ method, params }), told: (method, params) => told.push([method, params]) });
  return { connection, output, sent, told };
}
const settled = () => new Promise((done) => setTimeout(done, 5));

// A server's messages come in whatever pieces its pipe gives them — two at once, one cut inside a letter — and each reply
// finds its request; what the server tells is passed on, what it asks is answered
test('lspConnection_Should_PairRepliesWithRequests_WhateverPiecesTheyComeIn', async () => {
  const { connection, output, sent, told } = connected();
  const first = connection.request('textDocument/definition', { word: 'заказ' });
  const second = connection.request('textDocument/references', {});
  await settled();
  const bytes = Buffer.concat([framed({ jsonrpc: '2.0', id: 2, result: ['вторая'] }), framed({ jsonrpc: '2.0', method: 'window/logMessage', params: { message: 'loaded' } }), framed({ jsonrpc: '2.0', id: 'a', method: 'workspace/configuration', params: { items: [] } }), framed({ jsonrpc: '2.0', id: 1, result: null })]);
  const cut = bytes.indexOf(Buffer.from('я')) + 1;

  output.write(bytes.subarray(0, cut));
  await settled();
  output.write(bytes.subarray(cut));

  assert.deepEqual({ first: await first, second: await second, told }, { first: null, second: ['вторая'], told: [['window/logMessage', { message: 'loaded' }]] });
  await settled();
  assert.deepEqual(sent, [
    { jsonrpc: '2.0', id: 1, method: 'textDocument/definition', params: { word: 'заказ' } },
    { jsonrpc: '2.0', id: 2, method: 'textDocument/references', params: {} },
    { jsonrpc: '2.0', id: 'a', result: { method: 'workspace/configuration', params: { items: [] } } },
  ]);
});

// A request nobody waits for any more is taken back, a server's refusal and its end fail what waits for it
test('lspConnection_Should_FailRequest_TakenBack_Refused_OrLeftByServer', async () => {
  const { connection, output, sent } = connected();
  const leaving = new AbortController();
  const taken = connection.request('textDocument/references', {}, { signal: leaving.signal });
  const refused = connection.request('textDocument/definition', {});
  const left = connection.request('textDocument/implementation', {});
  const why = Promise.allSettled([taken, refused, left]);

  leaving.abort(new Error('too long'));
  output.write(framed({ jsonrpc: '2.0', id: 2, error: { code: -32603, message: 'broken' } }));
  await settled();
  connection.end(new Error('exited'));

  assert.deepEqual((await why).map((one) => one.status === 'rejected' && one.reason.message), ['too long', 'textDocument/definition: broken', 'exited']);
  assert.deepEqual(sent.at(-1), { jsonrpc: '2.0', method: '$/cancelRequest', params: { id: 1 } });
});
