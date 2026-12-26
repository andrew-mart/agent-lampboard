import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { count } from '../public/model/narrow.js';
import { createStateMap, createStateSet } from '../server/state-collections.js';

test('A map keeps the latest value of each key, and lets the ones set earliest go past its limit', async () => {
  const file = join(tempDir('state-map-'), 'seen.json');
  const open = () => createStateMap(file, { what: 'answers seen', valueOf: count, limit: 3, startsOver: true });
  const seen = open();

  await seen.set('w1:p1', 5);
  await seen.set('w1:p2', 3);
  await seen.set('w1:p1', 7);
  await seen.set('w2:p1', 1);
  await seen.set('w3:p1', 2);
  await seen.set('w9:p9', undefined);

  assert.deepEqual([await open().all(), await open().get('w1:p1')], [{ 'w1:p1': 7, 'w2:p1': 1, 'w3:p1': 2 }, 7]);
});

test('A map leaves out what is no value, and lets one key go or all of them', async () => {
  const file = join(tempDir('state-map-'), 'kept.json');
  await writeFile(file, '{"w1:p1":5,"w1:p2":"seven","w1:p3":3}');
  const kept = createStateMap(file, { what: 'agents kept lit', valueOf: count, startsOver: true });

  const held = await kept.all();
  await kept.set('w1:p1', undefined);
  const left = await kept.all();
  await kept.clear();

  assert.deepEqual([held, left, await kept.all()], [{ 'w1:p1': 5, 'w1:p3': 3 }, { 'w1:p3': 3 }, {}]);
});

test('A set keeps an id once, until it is taken out', async () => {
  const file = join(tempDir('state-set-'), 'hidden.json');
  const open = () => createStateSet(file, { what: 'hidden workspaces', startsOver: true });
  const hidden = open();
  await hidden.add('w1');
  await hidden.add('w2');
  await hidden.add('w1');
  const both = await open().all();
  const written = JSON.parse(await readFile(file, 'utf8'));

  await hidden.delete('w1');

  assert.deepEqual([both, written, await hidden.all()], [new Set(['w1', 'w2']), ['w1', 'w2'], new Set(['w2'])]);
});
