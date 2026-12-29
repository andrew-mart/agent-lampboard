// The tree of a branch's changed files (public/model/change-tree.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { treeOf } from '../public/model/change-tree.js';

/** The files' paths alone, as the tree goes by them. @param {readonly string[]} paths */
const files = (paths) => paths.map((path) => ({ path }));
/** The rows, each at its depth. @param {ReturnType<typeof treeOf>} nodes @param {string} [indent] @returns {string[]} */
const drawn = (nodes, indent = '') =>
  nodes.flatMap((node) => (node.kind === 'file' ? [`${indent}${node.name}`] : [`${indent}${node.name}/ ${node.files.length}`, ...drawn(node.children, `${indent}  `)]));

test('The files stand in their folders, the folders first, and folders with nothing else in them are one', () => {
  const tree = treeOf(files(['src/api/Orders.cs', 'src/api/orders/Order.cs', 'src/api/orders/Line.cs', 'README.md', 'docs/a/b/plan.md', 'src/api/Billing.cs']));

  assert.deepEqual(drawn(tree), ['docs/a/b/ 1', '  plan.md', 'src/api/ 4', '  orders/ 2', '    Line.cs', '    Order.cs', '  Billing.cs', '  Orders.cs', 'README.md']);
});
