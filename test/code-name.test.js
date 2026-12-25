import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameAt } from '../public/model/code-name.js';

/** The name where | stands in the text. @param {string} marked */
const at = (marked) => {
  const found = nameAt(marked.replace('|', ''), marked.indexOf('|'));
  return found === undefined ? undefined : `${found.name} ${found.line}:${found.column} ${found.owner}`;
};

// A name is the whole word the caret is in or beside, with its place and whose it is: after another's dot it is that
// one's; after this and its like, or a spread's dots, its own file's. A number, a sign and a space are no names
test('nameAt_Should_TellWordAtCaret_ItsLine_AndWhoseItIs', () => {
  assert.deepEqual(
    [
      at('const order = 1;\nreturn or|der;'),
      at('return |order;'),
      at('return order|;'),
      at('store.sa|ve(order)'),
      at('store?.sa|ve(order)'),
      at('store\n    .sa|ve(order)'),
      at('order->sa|ve()'),
      at('Orders::sa|ve()'),
      at('this.sa|ve(order)'),
      at('self.sa|ve(order)'),
      at('{ ...so|urce }'),
      at('$ne|xt = заказ'),
      at('$next = зак|аз'),
      at('x = 1|0;'),
      at('a = |= b'),
    ],
    ['order 2:8 own', 'order 1:8 own', 'order 1:8 own', 'save 1:7 other', 'save 1:8 other', 'save 2:6 other', 'save 1:8 other', 'save 1:9 other', 'save 1:6 own', 'save 1:6 own', 'source 1:6 own', '$next 1:1 own', 'заказ 1:9 own', undefined, undefined],
  );
});

// Before the name of what it is the type of, or after new, a name stands as a type; before a word of the language, a
// sign, or on its own it may be anything
test('nameAt_Should_TellNameStandingAsType', () => {
  /** @param {string} marked */
  const role = (marked) => nameAt(marked.replace('|', ''), marked.indexOf('|'))?.role;

  assert.deepEqual(
    [
      ['Or|der kept;', 'public Ta|sk<Order> Get()', 'Or|der[] all;', 'Or|der? kept = null;', 'new Or|der(1)', 'if (found is Or|der order)', 'Task<Or|der> Get()'].map(role),
      ['or|der.Total', 'or|der is null', 'ord|er = 1', 'from or|der in orders', 'Save(or|der)', 'or|der < limit', 'or|der\nkept = 1'].map(role),
    ],
    [Array(7).fill('type'), Array(7).fill('any')],
  );
});
