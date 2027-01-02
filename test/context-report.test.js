// What the page is told of a session's context (server/context-report.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextReport } from '../server/context-report.js';

/** @typedef {import('../server/context-ledger.js').MeasuredPiece} MeasuredPiece */

/** @param {MeasuredPiece['kind']} kind @param {string} name @param {number} tokens @param {Partial<MeasuredPiece>} [more] @returns {MeasuredPiece} */
const piece = (kind, name, tokens, more = {}) => ({ kind, name, tokens, weight: tokens, ...more });
/** @param {number} at @param {number} tokens @param {Partial<import('../server/context-ledger.js').Request>} [more] */
const request = (at, tokens, more = {}) => ({ at, tokens, cached: 0, output: 0, came: [], isAnew: false, ...more });

test('The context is told by what it is, the largest share first, and each share by where it came from', () => {
  const report = contextReport({
    pieces: [
      piece('system', 'System prompt', 50),
      piece('output', '/shop/a.js', 300, { tool: 'Read', at: 2, place: 'call:t1' }),
      piece('output', 'List the files', 100, { tool: 'Bash' }),
      piece('output', '/shop/b.js', 200, { tool: 'Read' }),
      piece('mcp', 'docs', 10, { owner: 'server:docs' }),
      piece('mcp', 'find', 20, { owner: 'server:docs' }),
      piece('rules', '/shop/CLAUDE.md', 40, { owner: 'rules:/shop/CLAUDE.md' }),
    ],
    requests: [request(1, 720)],
  });

  assert.deepEqual(
    { tokens: report?.tokens, shares: report?.shares.map(({ kind, tokens, sources }) => [kind, tokens, ...sources.map(({ name, tokens: of, count }) => `${name} ${of} in ${count}`)]), first: report?.shares[0]?.sources[0]?.pieces[0] },
    {
      tokens: 720,
      shares: [
        ['output', 600, 'Read 500 in 2', 'Bash 100 in 1'],
        ['system', 50, 'System prompt 50 in 1'],
        ['rules', 40, '/shop/CLAUDE.md 40 in 1'],
        ['mcp', 30, 'docs 30 in 2'],
      ],
      first: { kind: 'output', name: '/shop/a.js', tokens: 300, at: 2, place: 'call:t1' },
    },
  );
});

test('The largest pieces are told one by one, and the files that were read again and again with what that took', () => {
  const read = (/** @type {string} */ path, /** @type {number} */ tokens) => piece('output', path, tokens, { tool: 'Read', path });
  const report = contextReport({ pieces: [read('/shop/a.js', 3000), read('/shop/big.js', 9000), read('/shop/a.js', 4000), piece('prompts', 'Fix it', 5)], requests: [request(1, 16005)] });

  assert.deepEqual(
    { largest: report?.largest.slice(0, 2).map(({ name }) => name), repeated: report?.repeated.map(({ name, tokens, count }) => [name, tokens, count]) },
    { largest: ['/shop/big.js', '/shop/a.js'], repeated: [['/shop/a.js', 7000, 2]] },
  );
});

test('How the context grew is told request by request: by how much, what came most of all, and where it was compacted', () => {
  const report = contextReport({
    pieces: [piece('system', 'System prompt', 30)],
    requests: [request(1000, 100, { isAnew: true }), request(2000, 900, { cached: 100, came: [piece('answers', 'I look', 10), piece('output', 'a.js', 790, { place: 'call:t1' })] }), request(3000, 300, { isAnew: true, came: [piece('summary', 'Summary', 200)] })],
  });

  assert.deepEqual(report?.requests, [
    { at: 1000, tokens: 100, cached: 0, grown: 100, isAnew: true, most: undefined },
    { at: 2000, tokens: 900, cached: 100, grown: 800, isAnew: false, most: { kind: 'output', name: 'a.js', tokens: 790, place: 'call:t1' } },
    { at: 3000, tokens: 300, cached: 0, grown: -600, isAnew: true, most: { kind: 'summary', name: 'Summary', tokens: 200 } },
  ]);
});

test('Of a long session the requests are told in so many steps as a chart has room for, none of its heights and compactions lost', () => {
  const requests = Array.from({ length: 1000 }, (_, index) => request(index, index === 501 ? 90_000 : index, { isAnew: index === 700, came: [piece('output', `f${index}`, index === 333 ? 5000 : 1)] }));
  const report = contextReport({ pieces: [piece('system', 'System prompt', 999)], requests });
  const told = report?.requests ?? [];

  assert.deepEqual(
    { isShort: told.length <= 300 && told.length >= 200, last: told.at(-1)?.tokens, highest: Math.max(...told.map(({ tokens }) => tokens)), anew: told.filter(({ isAnew }) => isAnew).length, grown: told.reduce((sum, { grown }) => sum + grown, 0), most: told.some(({ most }) => most?.name === 'f333') },
    { isShort: true, last: 999, highest: 90_000, anew: 1, grown: 999, most: true },
  );
});

test('The cache is told as lost where most of what was sent before had to be read anew, after how long a pause', () => {
  const report = contextReport({
    pieces: [piece('system', 'System prompt', 90_000)],
    requests: [request(0, 80_000, { isAnew: true }), request(1000, 81_000, { cached: 80_000 }), request(7_201_000, 90_000, { cached: 9000 }), request(7_202_000, 20_000, { isAnew: true })],
  });

  assert.deepEqual(report?.cacheLosses, [{ at: 7_201_000, tokens: 72_000, after: 7_200_000 }]);
});

test('There is nothing to tell before the first answer', () => {
  assert.equal(contextReport({ pieces: [], requests: [] }), undefined);
});
