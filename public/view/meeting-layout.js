// @ts-check
import { h } from './dom.js';
import { isLayout } from '../model/meeting-layout.js';

/** @param {import('../model/meeting-layout.js').Part} part @returns {Node|string} */
function render(part) {
  if (typeof part === 'string') return part;
  const props = part.block ? { className: 'ml-' + part.block } : {};
  const node = h(part.tag, props, part.children.map(render));
  if (part.tag !== 'table') return node;
  return h('div', { className: 'ml-table' }, [node]);
}

/** @param {unknown} layout */
export function meetingLayout(layout) {
  if (!isLayout(layout)) return;
  return h('div', { className: 'meeting-layout' }, layout.map(render));
}
