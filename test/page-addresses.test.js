import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressOf, openedAt } from '../public/model/page-address.js';

const session = '7d4e1b20-2222-4333-8444-955566667777';

test('The address of a session is its id, that of a terminal the id of its pane, and what each opens is read from it', () => {
  /** @type {import('../public/model/herdr.js').Opened[]} */
  const opened = [{ kind: 'session', id: session }, { kind: 'pane', id: 'w2:pK' }];
  const addresses = opened.map(addressOf);

  assert.deepEqual(addresses, [`#/${session}`, '#/pane/w2:pK']);
  assert.deepEqual(addresses.map(openedAt), opened);
});

// The viewer answers nothing about what is no id
test('Any other address opens nothing: the list is shown', () => {
  const others = ['', '#', '#/', '#/pane/', '#/something', `#/${'-'.repeat(36)}`, `#/${session.replace('-', '0')}`, `#/pane/${'w'.repeat(41)}`, '#/pane/w2:p1/x', `#/${session}/x`];

  assert.deepEqual(others.map(openedAt), others.map(() => undefined));
});
