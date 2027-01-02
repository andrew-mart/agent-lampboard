// What Codex is given in a folder, as its app server tells (server/codex-harness.js), and how that is asked (server/codex-asking.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { askingCodex } from '../server/codex-asking.js';
import { codexHarness, codexSetUps } from '../server/codex-harness.js';

/** What the app server answers, by what is asked. @type {Readonly<Record<string, unknown>>} */
const answers = {
  'skills/list': { data: [{ cwd: '/shop', errors: [], skills: [{ name: 'tidy', description: 'Cleans.', path: '/home/ann/.agents/skills/tidy/SKILL.md', scope: 'user', enabled: true, pluginId: null }, { name: 'kit:plan', description: 'Plans.', path: '/kit/SKILL.md', scope: 'user', enabled: false, pluginId: 'kit@official' }] }] },
  'hooks/list': {
    data: [
      {
        cwd: '/shop',
        hooks: [
          { eventName: 'postToolUse', matcher: 'Bash', handlerType: 'command', command: 'node lint.cjs', sourcePath: '/home/ann/.codex/hooks.json', source: 'user', pluginId: null, enabled: true, trustStatus: 'trusted' },
          { eventName: 'stop', matcher: null, handlerType: 'command', command: 'echo done', sourcePath: '/shop/.codex/hooks.json', source: 'project', pluginId: null, enabled: true, trustStatus: 'modified' },
        ],
      },
    ],
  },
  'plugin/installed': { marketplaces: [{ name: 'official', plugins: [{ id: 'kit@official', name: 'kit', localVersion: '1.2.0', version: null, enabled: true, installedAt: null }] }] },
  'config/read': { config: { mcp_servers: { 'docs-site': { command: 'npx', args: ['docs', '--api-key', 'abc', '--token=abc'] }, stock: { url: 'https://stock.example/mcp?key=abc', enabled: false } } } },
};

test('The skills, hooks, servers and plugins of Codex are told as those of Claude Code are', async () => {
  const told = await codexHarness(async (method) => ({ ok: true, result: answers[method] }), '/shop');

  assert.deepEqual(told, {
    skills: [
      { key: 'skill:tidy', name: 'tidy', about: 'Cleans.', source: 'personal', path: '/home/ann/.agents/skills/tidy/SKILL.md', state: 'on' },
      { key: 'skill:kit:plan', name: 'kit:plan', about: 'Plans.', source: 'kit', path: '/kit/SKILL.md', plugin: 'kit@official', state: 'off', decidedIn: 'user' },
    ],
    hooks: [
      { key: 'hook:PostToolUse:node lint.cjs', event: 'PostToolUse', matcher: 'Bash', type: 'command', runs: 'node lint.cjs', scope: 'user', from: { path: '/home/ann/.codex/hooks.json' } },
      { key: 'hook:Stop:echo done', event: 'Stop', matcher: '', type: 'command', runs: 'echo done', scope: 'project', from: { path: '/shop/.codex/hooks.json' }, isOff: true, offBecause: 'changed since it was trusted: /hooks in Codex' },
    ],
    servers: [
      { key: 'server:docs_site', name: 'docs-site', scope: 'user', how: 'npx docs --api-key … --token=…', isOff: false },
      { key: 'server:stock', name: 'stock', scope: 'user', how: 'https://stock.example/mcp', isOff: true },
    ],
    plugins: [{ id: 'kit@official', name: 'kit', marketplace: 'official', version: '1.2.0', isOn: true, brings: { skills: 1, servers: 0, hooks: 0, agents: 0 } }],
  });
});

/** A line to the app server, which answers as told; none of an unknown question. */
class Line extends EventEmitter {
  /** @type {string[]} */
  said = [];
  /** @param {string} json */
  send(json) {
    const { id, method } = JSON.parse(json);
    this.said.push(method);
    if (id === undefined) return;
    const answer = method === 'initialize' ? { result: {} } : answers[method] === undefined ? { error: { message: 'no such method' } } : { result: answers[method] };
    setImmediate(() => this.emit('message', JSON.stringify({ id, ...answer })));
  }
  close() {
    this.emit('close');
  }
  terminate() {
    this.emit('close');
  }
}

test('The app server is asked over one connection, which ends with the talk; its refusals are told in its words', async () => {
  const line = new Line();
  setImmediate(() => line.emit('open'));
  const replies = await askingCodex(() => /** @type {any} */ (line), async (ask) => [await ask('plugin/installed', {}), await ask('nonsense', {})]);

  assert.deepEqual({ said: line.said, replies }, { said: ['initialize', 'initialized', 'plugin/installed', 'nonsense'], replies: [{ ok: true, result: answers['plugin/installed'] }, { ok: false, error: 'no such method' }] });
});

test('Where the app server cannot be reached, nothing of Codex is told, and nobody waits for it', async () => {
  const line = new Line();
  setImmediate(() => {
    line.emit('error', new Error('ECONNREFUSED'));
    line.emit('close');
  });

  assert.equal(await askingCodex(() => /** @type {any} */ (line), (ask) => codexHarness(ask, '/shop')), undefined);
});

test('What Codex told of a folder is good for a while, but not after something of it was changed', async () => {
  let now = 0;
  /** @type {string[]} */
  const asked = [];
  const sets = codexSetUps(
    (talk) =>
      talk(async (method, params) => {
        asked.push(`${method} ${JSON.stringify(params)}`);
        return { ok: true, result: answers[method] };
      }),
    { now: () => now },
  );
  /** How often its skills were asked for. @param {string} cwd */
  const told = async (cwd) => {
    await sets.of(cwd);
    return asked.filter((one) => one === `skills/list {"cwds":["${cwd}"]}`).length;
  };
  const before = [await told('/shop'), await told('/shop'), await told('/bank')];
  await sets.change((ask) => ask('plugin/write', {}));
  const changed = await told('/shop');
  now += 60_000;

  assert.deepEqual([before, changed, await told('/shop')], [[1, 1, 1], 2, 3]);
});
