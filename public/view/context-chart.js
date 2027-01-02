// @ts-check
// How a session's context grew, request by request: as high as each request was long, a fall where it was compacted. Pointed at, it tells
// what came with the request most of all; pressed, the feed goes there.
import { formatMoment, formatTokens } from '../model/format.js';
import { h } from './dom.js';

/** @typedef {import('../model/harness.js').RequestTold} RequestTold */

const svgNs = 'http://www.w3.org/2000/svg';
/** The chart's own units: it is stretched to the width that there is. */
const width = 600;
const height = 120;

/**
 * @param {readonly RequestTold[]} requests
 * @param {{ window: number | undefined, onPick: (request: RequestTold) => void, nameOf: (piece: import('../model/harness.js').PieceTold) => string }} options —
 *   window: how many tokens the model takes at most, none if it is not known
 */
export function createContextChart(requests, { window: limit, onPick, nameOf }) {
  const highest = Math.max(1, ...requests.map(({ tokens }) => tokens));
  // not as high as the window: a session is mostly far from it, and its shape would be flat
  const top = limit !== undefined && highest > limit * 0.6 ? limit : highest * 1.08;
  const xOf = (/** @type {number} */ index) => (requests.length === 1 ? width : (index / (requests.length - 1)) * width);
  const yOf = (/** @type {number} */ tokens) => height - (Math.min(tokens, top) / top) * height;
  const line = requests.map(({ tokens }, index) => `${index === 0 ? 'M' : 'L'}${xOf(index).toFixed(1)},${yOf(tokens).toFixed(1)}`).join('');
  const svg = drawn('svg', { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', class: 'context-chart-drawing', 'aria-hidden': 'true' }, [
    drawn('path', { class: 'context-chart-area', d: `${line}L${width},${height}L${xOf(0).toFixed(1)},${height}Z` }),
    ...requests.flatMap(({ isAnew }, index) => (isAnew && index > 0 ? [drawn('line', { class: 'context-chart-compacted', x1: String(xOf(index)), x2: String(xOf(index)), y1: '0', y2: String(height) })] : [])),
    drawn('path', { class: 'context-chart-line', d: line }),
  ]);
  const pointer = h('div', { className: 'context-chart-pointer', attrs: { hidden: '' } });
  const plot = h('div', { className: 'context-chart-plot', attrs: { role: 'img', 'aria-label': `The context grew to ${formatTokens(highest)} tokens in ${requests.length} steps` } }, [svg, pointer]);
  const told = h('div', { className: 'context-chart-told', attrs: { 'aria-live': 'off' } });
  const atRest = () => `Highest ${formatTokens(highest)}${limit === undefined ? '' : ` of ${formatTokens(limit)}`}. Point at it for what came when, press to go there.`;
  told.textContent = atRest();

  /** @param {{ clientX: number }} event @returns {number} */
  const indexAt = ({ clientX }) => {
    const { left, width: wide } = plot.getBoundingClientRect();
    return Math.max(0, Math.min(requests.length - 1, Math.round(((clientX - left) / Math.max(1, wide)) * (requests.length - 1))));
  };
  plot.addEventListener('pointermove', (event) => {
    const index = indexAt(event);
    const request = requests[index];
    if (request === undefined) return;
    pointer.hidden = false;
    pointer.style.left = `${(xOf(index) / width) * 100}%`;
    told.textContent = wordsOf(request, nameOf);
  });
  plot.addEventListener('pointerleave', () => {
    pointer.hidden = true;
    told.textContent = atRest();
  });
  plot.addEventListener('click', (event) => {
    const request = requests[indexAt(event)];
    if (request !== undefined) onPick(request);
  });
  return h('div', { className: 'context-chart' }, [plot, told]);
}

/** @param {RequestTold} request @param {(piece: import('../model/harness.js').PieceTold) => string} nameOf */
function wordsOf({ at, tokens, grown, isAnew, most }, nameOf) {
  const when = at === undefined ? '' : `${formatMoment(new Date(at))} · `;
  const change = isAnew ? 'begun anew' : `${grown < 0 ? '−' : '+'}${formatTokens(Math.abs(grown))}`;
  return `${when}${formatTokens(tokens)}, ${change}${most === undefined ? '' : `, most of it ${nameOf(most)} ${formatTokens(most.tokens)}`}`;
}

/** @param {string} tag @param {Readonly<Record<string, string>>} attributes @param {readonly Element[]} [children] */
function drawn(tag, attributes, children = []) {
  const element = document.createElementNS(svgNs, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}
