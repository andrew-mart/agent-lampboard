import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { keepRows, putRows } from '../public/view/kept-rows.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
const { document } = window;

/** A row with a button in it, named by what it shows. @param {{ name: string }} facts */
const row = ({ name }) => {
  const element = document.createElement('div');
  element.append(Object.assign(document.createElement('button'), { textContent: name }));
  return element;
};

test('A row is the same as long as all that shows in it is, and made anew of what does once it is not', () => {
  const rowOf = keepRows(row);
  const [first, other] = [rowOf('a', { name: 'Alpha' }), rowOf('b', { name: 'Alpha' })];

  const again = rowOf('a', { name: 'Alpha' });
  const renamed = rowOf('a', { name: 'Beta' });

  assert.ok(again === first && other !== first && renamed !== first);
  assert.deepEqual([renamed.textContent, rowOf('a', { name: 'Beta' }) === renamed], ['Beta', true]);
});

test('Rows come, go, change and move in a list, and what stands right in it keeps the focus', () => {
  const list = document.createElement('div');
  document.body.append(list);
  const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map((name) => row({ name }));
  assert.ok(a && b && c && d && e);
  putRows(list, [a, b, c, d]);
  c.querySelector('button')?.focus();
  const standsAs = () => [list.textContent, document.activeElement?.textContent];
  const seen = [standsAs()];

  // one gone, one new ahead, the last one come first
  putRows(list, [d, e, a, c]);
  seen.push(standsAs());
  putRows(list, [c]);
  seen.push(standsAs());

  assert.deepEqual(seen, [['abcd', 'c'], ['deac', 'c'], ['c', 'c']]);
});
