// @ts-check
// file-views draws one continuous block of highlighted text and a separate column of numbers.
// Measure the original newlines so links and highlighted spans can run on across soft breaks.

/**
 * Measuring a Range in one long text node can scan the whole log for each number on screen.
 * Split only at newlines, leaving the text and all of its markup in place.
 * @param {HTMLElement} code
 */
function splitLongRuns(code) {
  const chunk = 4096;
  const walk = document.createTreeWalker(code, window.NodeFilter.SHOW_TEXT);
  for (let current = walk.nextNode(); current instanceof window.Text;) {
    const node = current;
    current = walk.nextNode();
    if (node.length <= chunk) continue;
    const parts = document.createDocumentFragment();
    let start = 0;
    for (let end = node.data.indexOf('\n', chunk); end >= 0 && end < node.length - 1; end = node.data.indexOf('\n', start + chunk)) {
      parts.append(node.data.slice(start, end + 1));
      start = end + 1;
    }
    if (start === 0) continue;
    parts.append(node.data.slice(start));
    node.replaceWith(parts);
  }
}

/**
 * Where each line of the code starts, wrapped or not.
 * @param {HTMLElement} code
 * @param {number} step — a row's height
 * @returns {{ count: number, top: (line: number) => number }} — count: the lines; top: a line's, from the code's top —
 *   past the last one, the code's end
 */
export function linePositions(code, step) {
  /** @type {{node: Text, at: number}[]} */
  const breaks = [];
  const walk = document.createTreeWalker(code, window.NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node instanceof window.Text; node = walk.nextNode()) {
    const text = node.data;
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) breaks.push({ node, at });
  }
  const range = document.createRange();
  /** @param {number} line */
  const top = (line) => {
    if (line === 1) return 0;
    const before = breaks[line - 2];
    if (before === undefined) return code.offsetHeight;
    range.setStart(before.node, before.at);
    range.setEnd(before.node, before.at + 1);
    const y = range.getBoundingClientRect().top - code.getBoundingClientRect().top;
    return (Math.round(y / step) + 1) * step;
  };
  return { count: breaks.length + 1, top };
}

/**
 * The line that starts at or immediately above y. Line numbers start at one.
 * @param {number} y
 * @param {number} count
 * @param {(line: number) => number} top
 */
function lineAt(y, count, top) {
  let first = 1;
  let last = count;
  while (first < last) {
    const middle = Math.ceil((first + last) / 2);
    if (top(middle) <= y) first = middle;
    else last = middle - 1;
  }
  return first;
}

/**
 * Only measure and number the visible lines, even in a long log.
 * @param {ReturnType<typeof linePositions>} lines
 * @param {number} y
 * @param {number} height
 * @param {number} step
 */
function visibleNumbers({ count, top }, y, height, step) {
  const first = lineAt(y, count, top);
  const start = top(first);
  const rows = [String(first)];
  for (let line = first + 1; line <= count; line++) {
    const next = top(line);
    if (next >= y + height) break;
    rows[Math.round((next - start) / step)] = String(line);
  }
  return { start, text: rows.join('\n') };
}

/**
 * Follow the marked line if visible, otherwise the first visible line.
 * @param {{ count: number, top: (line: number) => number }} lines
 * @param {number | undefined} marked
 * @param {number} y
 * @param {number} height
 */
function anchorLine({ count, top }, marked, y, height) {
  if (marked !== undefined && marked <= count) {
    const position = top(marked);
    if (position >= y && position < y + height) return marked;
  }
  return lineAt(y, count, top);
}

/**
 * Does what lays the code out anew — a column put beside it — with the line read staying where it is: the marked one if
 * it is in sight, else the first. Lines not wrapped keep their places by themselves.
 * @param {HTMLElement} body
 * @param {number | undefined} marked
 * @param {() => void} change
 */
export function keepLineInPlace(body, marked, change) {
  const code = body.querySelector('.fv-code > code');
  if (!body.classList.contains('wrap-lines') || !(code instanceof window.HTMLElement)) {
    change();
    return;
  }
  const lines = linePositions(code, parseFloat(window.getComputedStyle(code).lineHeight));
  const y = body.scrollTop - code.offsetTop;
  const line = anchorLine(lines, marked, y, body.clientHeight);
  const below = lines.top(line) - y;
  change();
  body.scrollTop = code.offsetTop + lines.top(line) - below;
}

/**
 * @param {HTMLElement} body
 * @param {import('./file-links.js').FileTarget} target
 */
export function wrapFileLines(body, target) {
  const code = body.querySelector('.fv-code > code');
  const gutter = body.querySelector('.fv-code > .fv-gutter');
  if (!(code instanceof window.HTMLElement && gutter instanceof window.HTMLElement)) return;
  if (!body.clientHeight) {
    body.classList.add('wrap-lines');
    return () => body.classList.remove('wrap-lines');
  }
  const mark = body.querySelector('.fv-text > .fv-line-mark');
  const numbers = gutter.textContent;
  const previousMark = mark?.getAttribute('style');
  const scroll = body.scrollTop;
  const y = scroll - code.offsetTop;
  const height = body.clientHeight;
  const step = parseFloat(window.getComputedStyle(code).lineHeight);
  splitLongRuns(code);
  const lines = linePositions(code, step);
  const { count, top } = lines;
  /** @param {number} line */
  const flat = (line) => (line - 1) * step;
  const numberVisibleLines = () => {
    const { start, text } = visibleNumbers(lines, body.scrollTop - code.offsetTop, body.clientHeight, step);
    if (gutter.textContent !== text) gutter.textContent = text;
    gutter.style.transform = `translateY(${start}px)`;
  };
  const align = () => {
    numberVisibleLines();
    if (!(mark instanceof window.HTMLElement) || target.line === undefined) return;
    const start = top(target.line);
    const last = Math.max(target.line, target.endLine ?? target.line);
    mark.style.top = `${code.offsetTop + start}px`;
    mark.style.height = `${top(last + 1) - start}px`;
  };

  const initial = anchorLine({ count, top: flat }, target.line, y, height);
  body.classList.add('wrap-lines');
  gutter.style.width = `${String(count).length}ch`;
  body.scrollLeft = 0;
  if (body.scrollHeight > height) body.scrollTop = scroll + top(initial) - flat(initial);
  align();
  const resizes = new ResizeObserver(align);
  resizes.observe(code);
  resizes.observe(body);
  body.addEventListener('scroll', numberVisibleLines);
  return () => {
    resizes.disconnect();
    body.removeEventListener('scroll', numberVisibleLines);
    const line = anchorLine(lines, target.line, body.scrollTop - code.offsetTop, body.clientHeight);
    const offset = Math.min(body.scrollTop - code.offsetTop - top(line), step - 1);
    const restored = code.offsetTop + flat(line) + offset;
    body.classList.remove('wrap-lines');
    gutter.style.removeProperty('width');
    gutter.style.removeProperty('transform');
    gutter.textContent = numbers;
    if (typeof previousMark === 'string') mark?.setAttribute('style', previousMark);
    body.scrollTop = restored;
  };
}
