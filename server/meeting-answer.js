// @ts-check
import { parseFragment } from 'parse5';
import { isTag, isBlock, maxDepth, maxParts } from '../public/model/meeting-layout.js';

/** @typedef {import('../public/model/meeting-layout.js').Layout} Layout */
/** @typedef {{readonly text:string, readonly layout?:Layout}} Answer */

/** @param {readonly import('parse5').DefaultTreeAdapterTypes.ChildNode[]} nodes
 * @param {number} depth @param {{remaining:number}} budget @returns {Layout|undefined} */
function parts(nodes, depth, budget) {
  if (depth > maxDepth || nodes.length > budget.remaining) return;
  budget.remaining -= nodes.length;
  const result = [];
  for (const node of nodes) {
    if ('value' in node) {
      result.push(node.value);
      continue;
    }
    if (!('tagName' in node) || !isTag(node.tagName)) return;
    // The parser can auto-close a truncated reply or insert a tbody around rows.
    const impliedBody = node.tagName === 'tbody' && !node.sourceCodeLocation;
    if (!impliedBody && node.tagName !== 'br' && !node.sourceCodeLocation?.endTag) return;
    const [attr] = node.attrs;
    if (node.attrs.length > 1 || (attr && attr.name !== 'class')) return;
    const block = attr?.value;
    if (block !== undefined && !isBlock(block)) return;
    const children = parts(node.childNodes, depth + 1, budget);
    if (!children) return;
    result.push({ tag: node.tagName, children, ...(block ? { block } : {}) });
  }
  return result;
}

/** @param {import('../public/model/meeting-layout.js').Part} part @returns {string} */
function readable(part) {
  if (typeof part === 'string') return part;
  const children = part.children.map(readable);
  if (part.tag === 'tr' || part.block === 'flow') {
    const items = children.map((item) => item.trim()).filter(Boolean);
    return items.join(part.tag === 'tr' ? ' | ' : ' → ') + '\n';
  }
  const text = children.join('');
  switch (part.tag) {
    case 'del':
      return '[Removed: ' + text + ']';
    case 'ins':
      return '[Added: ' + text + ']';
    case 'small':
      return text + ' ';
    case 'p':
    case 'div':
    case 'li':
    case 'br':
    case 'pre':
    case 'h4':
    case 'dt':
    case 'dd':
      return text + '\n';
    default:
      return text;
  }
}

/** @param {Answer} answer */
export function answerText(answer) {
  if (!answer.layout) return answer.text;
  const details = answer.layout.map(readable).join('').replace(/\n\s*\n/gu, '\n').trim();
  return answer.text + '\n' + details;
}

/** @param {string} output @returns {Answer|undefined} */
export function writerAnswer(output) {
  // Plain responses without a layout are valid, including multi-line notes.
  const start = output.search(/^[ \t]*(?:<(?=[a-z!/])|```html\b)/imu);
  if (start === -1) return { text: output };
  const text = output.slice(0, start).trim();
  if (!text) return;
  const fragment = output
    .slice(start)
    .trim()
    .replace(/^```html\s*|\s*```$/giu, '');
  if (!fragment.startsWith('<')) return { text };
  let malformed = false;
  const tree = parseFragment(fragment, {
    sourceCodeLocationInfo: true,
    onParseError: () => {
      malformed = true;
    },
  });
  if (malformed) return { text };
  const layout = parts(tree.childNodes, 0, { remaining: maxParts });
  return layout && layout.some((part) => readable(part).trim()) ? { text, layout } : { text };
}
