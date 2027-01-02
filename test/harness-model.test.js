// A session's harness as the page reads it, and what in it is worth a look (public/model/harness.js, public/model/harness-advice.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adviceOn } from '../public/model/harness-advice.js';
import { parseHarness } from '../public/model/harness.js';

/** @typedef {import('../public/model/harness.js').Harness} Harness */

/** @type {Harness} */
const calm = {
  agent: 'claude',
  isSetUpKnown: true,
  context: { tokens: 100_000, shares: [], largest: [], repeated: [], requests: [], cacheLosses: [] },
  rules: [{ key: 'rules:/shop/CLAUDE.md', path: '/shop/CLAUDE.md', scope: 'project', state: 'read', times: 1, tokens: 900, copies: 1 }],
  skills: [],
  servers: [{ key: 'server:docs', name: 'docs', scope: 'user', how: 'docs', isOff: false, status: 'connected', tools: 3, times: 2, tokens: 900, gave: 10, failures: 0, ms: 20 }],
  hooks: [{ key: 'hook:Stop:x', event: 'Stop', type: 'command', runs: 'x', scope: 'user', places: [{ runsFor: '', path: '/home/ann/.claude/settings.json', line: 3 }], times: 1, tokens: 10, gave: 10, failures: 0, ms: 5 }],
  plugins: [],
  firings: [],
};
/** @param {Partial<Harness>} harness */
const advised = (harness) => adviceOn({ ...calm, ...harness }).map(({ about, tab, tokens, names }) => [about, tab, tokens, ...names]);

test('What the viewer tells of a harness is read field by field: what is of another shape is left out, and so is an answer of somebody else', () => {
  const told = { ...calm, skills: [{ key: 'skill:tidy', name: 'tidy', about: '', source: 'personal', state: 'on', times: 0, listed: 5, opened: 0 }, { key: 'skill:odd', name: 7 }], extra: true };

  assert.deepEqual(
    [parseHarness(JSON.parse(JSON.stringify(told)))?.skills.map(({ name }) => name), parseHarness(JSON.parse(JSON.stringify(calm))), parseHarness({ ok: false, error: 'no-harness' }), parseHarness('<html>')],
    [['tidy'], { ...calm }, undefined, undefined],
  );
});

test('A harness that costs nothing for nothing has no advice', () => {
  assert.deepEqual(advised({}), []);
});

test('Servers that nobody called are told with what they take of every request, and those that failed by themselves', () => {
  const [docs] = calm.servers;
  assert.ok(docs);

  assert.deepEqual(advised({ servers: [docs, { ...docs, key: 'server:mail', name: 'mail', times: 0, tokens: 1500 }, { ...docs, key: 'server:drive', name: 'drive', times: 0, tokens: 800 }, { ...docs, key: 'server:gone', name: 'gone', status: 'failed', times: 0, tokens: 0 }] }), [
    ['server-failed', 'mcp', undefined, 'gone'],
    ['servers-idle', 'mcp', 2300, 'mail', 'drive'],
  ]);
});

test('Rules are told that the session has in an older text, twice, or not at all though it works where they are', () => {
  const [rule] = calm.rules;
  assert.ok(rule);

  assert.deepEqual(
    advised({
      rules: [
        { ...rule, state: 'changed' },
        { ...rule, key: 'rules:/a', path: '/a/CLAUDE.md', copies: 2, tokens: 4000 },
        { ...rule, key: 'rules:/b', path: '/shop/api/CLAUDE.md', state: 'unread', why: 'by-command', tokens: 0, copies: 0 },
        { ...rule, key: 'rules:/c', path: '/shop/AGENTS.md', state: 'unread', why: 'beside-claude-md', tokens: 0, copies: 0 },
      ],
    }),
    [
      ['rules-unseen', 'rules', undefined, '/shop/api/CLAUDE.md'],
      ['rules-changed', 'rules', undefined, '/shop/CLAUDE.md'],
      ['rules-twice', 'rules', 2000, '/a/CLAUDE.md'],
    ],
  );
});

test('A hook that says much, files read again and again, and a cache that was lost are told with what they took', () => {
  const [hook] = calm.hooks;
  assert.ok(hook && calm.context);

  assert.deepEqual(
    advised({
      hooks: [{ ...hook, runs: 'node lint.cjs', gave: 69_000, times: 582 }, { ...hook, runs: 'node taken-out.cjs', gave: 69_000, scope: 'session' }],
      context: { ...calm.context, repeated: [{ name: '/shop/a.js', tokens: 9000, count: 3, pieces: [] }, { name: '/shop/b.js', tokens: 6000, count: 2, pieces: [] }, { name: '/shop/c.js', tokens: 2100, count: 2, pieces: [] }], cacheLosses: [{ at: 1, tokens: 80_000, after: 1 }, { at: 2, tokens: 60_000, after: 1 }] },
    }),
    [
      ['hook-talks', 'hooks', 69_000, 'node lint.cjs'],
      ['read-again', 'context', 15_000, '/shop/a.js', '/shop/b.js'],
      ['cache-lost', 'context', 140_000],
    ],
  );
});
