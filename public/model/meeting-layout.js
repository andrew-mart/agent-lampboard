// @ts-check
import { isRecord } from './narrow.js';
// A section may describe content and layout. The reader owns every style and all interactions.
export const tags = /** @type {const} */ ([
  'p',
  'div',
  'span',
  'strong',
  'em',
  'small',
  'h4',
  'br',
  'mark',
  'del',
  'ins',
  'ul',
  'ol',
  'li',
  'pre',
  'code',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'caption',
  'dl',
  'dt',
  'dd',
  'blockquote',
  'sub',
  'sup',
]);
export const blocks = /** @type {const} */ (['compare', 'flow', 'steps', 'risk', 'decision', 'question', 'checklist']);
export const maxDepth = 12;
export const maxParts = 256;

/** @typedef {typeof tags[number]} Tag */
/** @typedef {typeof blocks[number]} Block */
/** @typedef {string | {readonly tag:Tag, readonly block?:Block, readonly children:Layout}} Part */
/** @typedef {readonly Part[]} Layout */

/** @param {unknown} name @returns {name is Tag} */
export function isTag(name) {
  return tags.some((tag) => tag === name);
}

/** @param {unknown} name @returns {name is Block} */
export function isBlock(name) {
  return blocks.some((block) => block === name);
}

/** Recheck serialized trees from SQLite or a live feed before using their tags.
 * @param {unknown} value @returns {value is Layout} */
export function isLayout(value) {
  let remaining = maxParts;
  /** @param {unknown} nodes @param {number} depth @returns {boolean} */
  function valid(nodes, depth) {
    if (!Array.isArray(nodes) || depth > maxDepth || nodes.length > remaining) return false;
    remaining -= nodes.length;
    for (const part of nodes) {
      if (typeof part === 'string') continue;
      if (!isRecord(part) || !isTag(part.tag)) return false;
      if (part.block !== undefined && !isBlock(part.block)) return false;
      if (!valid(part.children, depth + 1)) return false;
    }
    return true;
  }
  return valid(value, 0);
}
