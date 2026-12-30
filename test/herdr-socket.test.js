import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHerdrSocket, socketRunner } from '../server/herdr-socket.js';
import { listeningHerdr } from '../test-support/listening-herdr.js';

/** A request that has no answer is given up here so soon. On Windows a pipe alone may take a tenth of a second to open. */
const givenUpAfterMs = 500;

test('request_Should_SendMethodAndParams_AndGiveResult', async (t) => {
  const herdr = await listeningHerdr(t, () => ({ result: { type: 'ok' } }));

  const reply = await createHerdrSocket(herdr.socketPath).request('pane.send_text', { pane_id: 'w2:p2', text: 'ls\r' });

  assert.deepEqual(reply, { ok: true, result: { type: 'ok' } });
  assert.deepEqual(herdr.requests, [{ method: 'pane.send_text', params: { pane_id: 'w2:p2', text: 'ls\r' } }]);
});

// A long reply comes in pieces, and a piece may end in the middle of a letter
test('request_Should_GiveEveryLetterOfALongReplyWhole', async (t) => {
  const text = 'Привет, «сад» — 3 €\n'.repeat(20_000);
  const herdr = await listeningHerdr(t, () => ({ result: { text } }));

  const reply = await createHerdrSocket(herdr.socketPath).request('pane.read', { pane_id: 'w2:p2' });

  assert.ok(reply.ok && JSON.stringify(reply.result) === JSON.stringify({ text }), 'the text came as herdr sent it');
});

// herdr serves one connection at a time: a second one opened meanwhile waits for it (a tenth of a second on Windows)
test('request_Should_AskOneAtATime_InOrderAsked', async (t) => {
  const herdr = await listeningHerdr(t, (request) => ({ result: { echo: request.params.n } }));
  const socket = createHerdrSocket(herdr.socketPath);

  const replies = await Promise.all([1, 2, 3].map((n) => socket.request('ping', { n })));

  assert.deepEqual(
    replies.map((reply) => reply.ok && reply.result),
    [{ echo: 1 }, { echo: 2 }, { echo: 3 }],
  );
  assert.equal(herdr.mostOpen(), 1);
});

test('request_Should_TellHerdrsErrorAndAbsentHerdr', async (t) => {
  const herdr = await listeningHerdr(t, () => ({ error: { code: 'pane_not_found', message: 'no pane w9:p9' } }));

  const refused = await createHerdrSocket(herdr.socketPath).request('pane.read', { pane_id: 'w9:p9' });
  const nobody = await createHerdrSocket(join(tmpdir(), 'no-herdr-here', 'herdr.sock')).request('ping', {});

  assert.deepEqual(refused, { ok: false, error: 'pane_not_found: no pane w9:p9' });
  assert.equal(nobody.ok, false);
});

// herdr may have pressed the key all the same: only one it never got is sure not to be
test('A request whose answer is lost is told apart from one that never came to herdr', async (t) => {
  const asked = async (/** @type {string} */ socketPath) => {
    const reply = await socketRunner(createHerdrSocket(socketPath, givenUpAfterMs), async () => ({ ok: false, error: 'the program was started', missing: false }))(['pane', 'send-keys', 'w2:p1', 'enter']);
    return !reply.ok && reply.isLost === true;
  };
  const silent = await listeningHerdr(t, () => undefined);
  const endedAtOnce = await listeningHerdr(t, () => ({ result: { type: 'ok' } }), () => []);
  const refusing = await listeningHerdr(t, () => ({ error: { code: 'pane_not_found', message: 'no pane w2:p1' } }));

  assert.deepEqual(await Promise.all([silent.socketPath, endedAtOnce.socketPath, refusing.socketPath, join(tmpdir(), 'no-herdr-here', 'herdr.sock')].map(asked)), [true, true, false, false]);
});

// The viewer's herdr commands go through the socket — a millisecond or two each, where starting the herdr program takes a
// tenth of a second — and come back as the program prints them: its JSON, or the screen's text for pane read
test('socketRunner_Should_AskSocketForViewersCommands_AnsweringAsProgramPrints', async (t) => {
  const herdr = await listeningHerdr(t, (request) => (request.method === 'pane.read' ? { result: { type: 'pane_read', read: { text: `screen in ${request.params.format}` } } } : { result: { type: 'ok', asked: request.method } }));
  const run = socketRunner(createHerdrSocket(herdr.socketPath), async () => ({ ok: false, error: 'the program was started', missing: false }));

  const replies = [
    await run(['api', 'snapshot']),
    await run(['pane', 'get', 'w2:p1']),
    await run(['pane', 'process-info', '--pane', 'w2:p1']),
    await run(['pane', 'send-text', 'w2:p1', 'Go on']),
    await run(['pane', 'paste-text', 'w2:p1', 'Go on\nand cover it']),
    await run(['pane', 'send-keys', 'w2:p1', 'esc', 'enter']),
    await run(['pane', 'read', 'w2:p1', '--source', 'visible', '--format', 'text']),
    await run(['pane', 'read', 'w2:p2', '--source', 'visible', '--format', 'ansi']),
    await run(['tab', 'rename', 'w2:t3', 'checkout fix']),
    await run(['tab', 'close', 'w2:t3']),
    await run(['tab', 'move', 'w2:t3', '0']),
    await run(['tab', 'create', '--workspace', 'w2', '--cwd', 'D:/dev/shop']),
    await run(['workspace', 'create', '--label', 'shop', '--cwd', 'D:/dev/shop']),
    await run(['workspace', 'move', 'w2', '3']),
    await run(['plugin', 'actions']),
    await run(['plugin', 'invoke', 'tab-tools', 'sort', 'w2:t3']),
    await run(['plugin', 'logs', 'tab-tools']),
  ];

  assert.deepEqual(herdr.requests, [
    { method: 'session.snapshot', params: {} },
    { method: 'pane.get', params: { pane_id: 'w2:p1' } },
    { method: 'pane.process_info', params: { pane_id: 'w2:p1' } },
    { method: 'pane.send_text', params: { pane_id: 'w2:p1', text: 'Go on' } },
    // herdr pastes it as the terminal would: marked as a paste, if the program in the pane asked for pastes so
    { method: 'pane.send_input', params: { pane_id: 'w2:p1', text: 'Go on\nand cover it' } },
    { method: 'pane.send_keys', params: { pane_id: 'w2:p1', keys: ['esc', 'enter'] } },
    { method: 'pane.read', params: { pane_id: 'w2:p1', source: 'visible', format: 'text', strip_ansi: true } },
    { method: 'pane.read', params: { pane_id: 'w2:p2', source: 'visible', format: 'ansi', strip_ansi: false } },
    { method: 'tab.rename', params: { tab_id: 'w2:t3', label: 'checkout fix' } },
    { method: 'tab.close', params: { tab_id: 'w2:t3' } },
    { method: 'tab.move', params: { tab_id: 'w2:t3', insert_index: 0 } },
    { method: 'tab.create', params: { workspace_id: 'w2', cwd: 'D:/dev/shop', focus: false } },
    { method: 'workspace.create', params: { label: 'shop', cwd: 'D:/dev/shop', focus: false } },
    { method: 'workspace.move', params: { workspace_id: 'w2', insert_index: 3 } },
    { method: 'plugin.action.list', params: {} },
    { method: 'plugin.action.invoke', params: { plugin_id: 'tab-tools', action_id: 'sort', context: { tab_id: 'w2:t3' } } },
    { method: 'plugin.log.list', params: { plugin_id: 'tab-tools' } },
  ]);
  assert.deepEqual(replies, [
    { ok: true, json: { result: { type: 'ok', asked: 'session.snapshot' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'pane.get' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'pane.process_info' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'pane.send_text' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'pane.send_input' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'pane.send_keys' } }, text: '' },
    { ok: true, json: undefined, text: 'screen in text' },
    { ok: true, json: undefined, text: 'screen in ansi' },
    { ok: true, json: { result: { type: 'ok', asked: 'tab.rename' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'tab.close' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'tab.move' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'tab.create' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'workspace.create' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'workspace.move' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'plugin.action.list' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'plugin.action.invoke' } }, text: '' },
    { ok: true, json: { result: { type: 'ok', asked: 'plugin.log.list' } }, text: '' },
  ]);
});

test('socketRunner_Should_LeaveOtherCommandsToProgram_AndTellRefusal', async (t) => {
  const herdr = await listeningHerdr(t, () => ({ error: { code: 'pane_not_found', message: 'no pane w9:p9' } }));
  /** @type {string[][]} */
  const started = [];
  const run = socketRunner(createHerdrSocket(herdr.socketPath), async (args) => {
    started.push([...args]);
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  });

  const other = await run(['workspace', 'list']);
  const refused = await run(['pane', 'send-text', 'w9:p9', 'x']);

  assert.deepEqual(started, [['workspace', 'list']]);
  assert.deepEqual([other.ok, refused], [true, { ok: false, error: 'pane_not_found: no pane w9:p9', missing: false }]);
});

// The page's terminal waits for nothing: its reads and keys go before the requests queued for the sidebar, and so does what a
// prompt asks first, whether its session is still in the pane
test('request_Should_AskForScreenAndKeysFirst_BeforeQueuedBackgroundRequests', async (t) => {
  const herdr = await listeningHerdr(t, () => ({ result: { type: 'ok' } }));
  const socket = createHerdrSocket(herdr.socketPath);

  await Promise.all([
    socket.request('session.snapshot', {}),
    socket.request('tab.list', {}),
    socket.request('workspace.list', {}),
    socket.request('pane.process_info', { pane_id: 'w3:p1' }),
    socket.request('pane.send_text', { pane_id: 'w3:p1', text: 'l' }),
    socket.request('pane.read', { pane_id: 'w3:p1' }),
  ]);

  assert.deepEqual(
    herdr.requests.map((request) => request.method),
    ['session.snapshot', 'pane.process_info', 'pane.send_text', 'pane.read', 'tab.list', 'workspace.list'],
  );
});

// The screens of the terminals open on the page are read all the time, and there is always one more to be read
test('Screens read without a pause leave the other requests their turn', async (t) => {
  const herdr = await listeningHerdr(t, () => ({ result: { type: 'ok' } }));
  const socket = createHerdrSocket(herdr.socketPath);
  let isTold = false;
  const readings = ['w3:p1', 'w3:p2', 'w3:p3'].map(async (pane) => {
    while (!isTold && herdr.requests.length < 60) await socket.request('pane.read', { pane_id: pane });
  });

  await socket.request('session.snapshot', {});
  isTold = true;
  await Promise.all(readings);

  const place = herdr.requests.findIndex(({ method }) => method === 'session.snapshot');
  assert.ok(place < 10, `asked after ${place} screens`);
});

// A key is for what the terminal showed as it was pressed
test('A key that waited behind a request herdr does not answer is not pressed when that is given up', async (t) => {
  const herdr = await listeningHerdr(t, ({ method }) => (method === 'pane.read' ? undefined : { result: { type: 'ok' } }));
  const socket = createHerdrSocket(herdr.socketPath, givenUpAfterMs);

  const replies = await Promise.all([socket.request('pane.read', { pane_id: 'w3:p1' }), socket.request('pane.send_keys', { pane_id: 'w3:p1', keys: ['enter'] })]);
  const later = await socket.request('pane.send_keys', { pane_id: 'w3:p1', keys: ['esc'] });

  assert.deepEqual([replies.map((reply) => reply.ok), later.ok, herdr.requests.map(({ params }) => params.keys)], [[false, false], true, [undefined, ['esc']]]);
});
