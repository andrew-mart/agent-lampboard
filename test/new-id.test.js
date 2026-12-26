import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newId } from '../public/model/new-id.js';

test('Ids made at the same moment are each another', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });

  const ids = Array.from({ length: 1000 }, newId);

  assert.equal(new Set(ids).size, ids.length);
});
