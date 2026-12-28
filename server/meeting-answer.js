// @ts-check
// What a writer answers with: a text in plain words, of one line or more, the first useful on its own; then, if there is one,
// a fragment of HTML for its layout. An answer is taken apart the same way while it comes in and once it is whole.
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

// The fragment starts a line, with a tag or with the fence some writers put around it.
const fragmentStart = /^[ \t]*(?:<(?=[a-z!/])|```html\b)/imu;
// The last line of an answer still coming in, while its next letters may make it such a start. (?![\s\S]) is the end of the
// answer: with the m flag, $ is the end of any line.
const startInDoubt = /^[ \t]*(?:<|`{1,3}|```h(?:tm?)?)(?![\s\S])/imu;

/** @param {string} output */
function split(output) {
  const start = output.search(fragmentStart);
  const end = start === -1 ? output.length : start;
  return { text: output.slice(0, end).trim(), fragment: output.slice(end).trim() };
}

/**
 * What can be shown of an answer still coming in: a beginning of the text it ends with. A last line that may yet turn out to
 * start the fragment waits.
 * @param {string} output - as far as it has come
 * @returns {{ text: string, firstLine: string | undefined }} — firstLine: none until it has come in whole
 */
export function writerDraft(output) {
  const { text } = split(output.replace(startInDoubt, ''));
  const [firstLine] = text.split(/\r?\n/u, 1);
  return { text, firstLine: output.trimStart().includes('\n') ? firstLine : undefined };
}

/** @param {string} fragment @returns {Layout | undefined} — none of markup that is broken, or not allowed in the notes */
function readLayout(fragment) {
  const html = fragment.replace(/^```html\s*|\s*```$/giu, '');
  if (!html.startsWith('<')) return undefined;
  let malformed = false;
  const tree = parseFragment(html, {
    sourceCodeLocationInfo: true,
    onParseError: () => {
      malformed = true;
    },
  });
  if (malformed) return undefined;
  const layout = parts(tree.childNodes, 0, { remaining: maxParts });
  return layout?.some((part) => readable(part).trim()) ? layout : undefined;
}

/** @param {string} output - the whole of it @returns {Answer | undefined} — none without a text */
export function writerAnswer(output) {
  const { text, fragment } = split(output);
  if (!text) return undefined;
  const layout = readLayout(fragment);
  return layout ? { text, layout } : { text };
}
