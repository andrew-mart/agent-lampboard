// @ts-check
// What is selected in the feed, as markdown — the way the answers were written — rather than the page's plain text:
// headings, emphasis, code, links, lists, quotes, code blocks with their language and tables come back with their marks;
// the page's own parts — copy buttons, labels, line numbers — are left out.

/**
 * The page's own parts inside an answer, not the answer's: a 👉 made a button is the answer's (point-replies.js), and so
 * is a command it names (command-mentions.js).
 */
const pageParts = 'button:not(.point-reply):not(.command-mention), .code-bar, .gutter, .icon, .bookmark-flag, .table-tools';

/** What the answer's text leaves out: the page's own parts, and what is drawn for the eye alone. */
const notTheAnswer = `${pageParts}, svg, [aria-hidden="true"]`;

/**
 * How a text is written: markdown — with its marks, as the answer was written; plain — as it reads, with none of
 * them: no emphasis, code or headings marked, a link's address after its words, a list's markers and a quote's "> "
 * kept, as plain text writes them.
 * @typedef {'markdown' | 'plain'} Written
 */

/**
 * @param {Node} root — an answer, or a part of the feed the reader selected (a Range's contents)
 * @returns {string}
 */
export function markdownOf(root) {
  return textOf(root, 'markdown');
}

/**
 * An answer, or a part of one, as it reads — for a paste that takes no formatting.
 * @param {Node} root
 * @returns {string}
 */
export function plainTextOf(root) {
  return textOf(root, 'plain');
}

/**
 * An answer, or a part of one, as the answer's own HTML — for a paste that takes formatting: the page's parts —
 * copy buttons, labels, line numbers — left out.
 * @param {Node} root
 * @returns {string}
 */
export function htmlOf(root) {
  const holder = document.createElement('div');
  holder.append(...[...root.childNodes].map((child) => child.cloneNode(true)));
  for (const part of holder.querySelectorAll(pageParts)) part.remove();
  return holder.innerHTML;
}

/**
 * @param {Node} root
 * @param {Written} written
 * @returns {string}
 */
function textOf(root, written) {
  return blocks(root, '', written)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The block-level text of a node's children, each line led by the prefix (a quote's "> ").
 * @param {Node} node
 * @param {string} prefix
 * @param {Written} written
 * @returns {string}
 */
function blocks(node, prefix, written) {
  let out = '';
  let inline = '';
  const flush = () => {
    const text = inline.trim();
    if (text !== '') out += `${text}\n\n`;
    inline = '';
  };
  for (const child of node.childNodes) {
    if (!(child instanceof Element)) {
      inline += child.textContent ?? '';
      continue;
    }
    if (child.matches(notTheAnswer)) continue;
    const block = blockOf(child, written);
    if (block === undefined) {
      inline += inlineOf(child, written);
      continue;
    }
    flush();
    out += block;
  }
  flush();
  return prefix === '' ? out : out.trimEnd().replace(/^(?=.)/gm, prefix).replace(/^$/gm, prefix.trimEnd());
}

/**
 * @param {Element} element
 * @param {Written} written
 * @returns {string | undefined} — none for an element that flows in a line
 */
function blockOf(element, written) {
  const tag = element.tagName;
  const heading = /^H([1-6])$/.exec(tag)?.[1];
  if (heading !== undefined) return `${written === 'markdown' ? `${'#'.repeat(Number(heading))} ` : ''}${inlineOf(element, written).trim()}\n\n`;
  switch (tag) {
    case 'P':
      return `${inlineOf(element, written).trim()}\n\n`;
    case 'UL':
    case 'OL':
      return `${listOf(element, 0, written)}\n`;
    case 'BLOCKQUOTE':
      return `${blocks(element, '> ', written).trimEnd()}\n\n`;
    case 'PRE':
      return codeBlockOf(element, written);
    case 'TABLE':
      return tableOf(element, written);
    case 'HR':
      return '---\n\n';
    case 'DIV':
    case 'SECTION':
    case 'ARTICLE':
      return blocks(element, '', written);
    default:
      return undefined;
  }
}

/**
 * @param {Node} node
 * @param {Written} written
 * @returns {string}
 */
function inlineOf(node, written) {
  if (!(node instanceof Element)) return node.textContent ?? '';
  if (node.matches(notTheAnswer)) return '';
  const inner = () => [...node.childNodes].map((child) => inlineOf(child, written)).join('');
  /** @param {string} mark */
  const marked = (mark) => (written === 'markdown' ? wrap(mark, inner()) : inner());
  switch (node.tagName) {
    case 'STRONG':
    case 'B':
      return marked('**');
    case 'EM':
    case 'I':
      return marked('*');
    case 'DEL':
    case 'S':
      return marked('~~');
    case 'CODE': {
      const text = node.textContent ?? '';
      if (written === 'plain') return text;
      const ticks = '`'.repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
      return text === '' ? '' : `${ticks}${ticks.length > 1 ? ' ' : ''}${text}${ticks.length > 1 ? ' ' : ''}${ticks}`;
    }
    case 'A': {
      const text = inner();
      const href = node.getAttribute('href') ?? '';
      // a path the page made a link of is written as the path
      if (node.classList.contains('file-link') || href === '' || href === text) return text;
      return written === 'markdown' ? `[${text}](${href})` : `${text} (${href})`;
    }
    case 'BR':
      return '\n';
    case 'IMG': {
      // an image of a file on this computer, shown from the viewer: written by the file's path, as the agent wrote it
      const shown = node.closest('a.file-link')?.getAttribute('data-path') ?? node.getAttribute('src') ?? '';
      return written === 'markdown' ? `![${node.getAttribute('alt') ?? ''}](${shown})` : (node.getAttribute('alt') ?? '');
    }
    default:
      return inner();
  }
}

/**
 * Marks around a text, outside its spaces: "** bold **" would not be bold.
 * @param {string} mark
 * @param {string} text
 */
function wrap(mark, text) {
  const inside = text.trim();
  if (inside === '') return text;
  const before = text.slice(0, text.indexOf(inside));
  const after = text.slice(text.indexOf(inside) + inside.length);
  return `${before}${mark}${inside}${mark}${after}`;
}

/**
 * @param {Element} list — UL or OL
 * @param {number} depth
 * @param {Written} written
 * @returns {string}
 */
function listOf(list, depth, written) {
  const ordered = list.tagName === 'OL';
  const start = Number(list.getAttribute('start') ?? '1');
  const indent = '  '.repeat(depth);
  return [...list.children]
    .filter((item) => item.tagName === 'LI')
    .map((item, index) => {
      const marker = ordered ? `${start + index}. ` : '- ';
      const nested = [...item.children].filter((child) => child.tagName === 'UL' || child.tagName === 'OL');
      const own = [...item.childNodes].filter((child) => !(child instanceof Element && nested.includes(child)));
      const text = own.map((child) => inlineOf(child, written)).join('').trim();
      return [`${indent}${marker}${text}`, ...nested.map((child) => listOf(child, depth + 1, written).trimEnd())].join('\n');
    })
    .join('\n')
    .concat('\n');
}

/**
 * @param {Element} pre
 * @param {Written} written
 * @returns {string}
 */
function codeBlockOf(pre, written) {
  const code = pre.querySelector('code') ?? pre;
  const language = /(?:^|\s)language-([\w+#-]+)/.exec(code.className)?.[1] ?? '';
  const parts = [...code.childNodes].filter((child) => !(child instanceof Element && child.matches(notTheAnswer)));
  const text = parts.map((child) => child.textContent ?? '').join('').replace(/\n$/, '');
  if (written === 'plain') return `${text}\n\n`;
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((run) => run[0].length + 1)));
  return `${fence}${language}\n${text}\n${fence}\n\n`;
}

/**
 * @param {Element} table
 * @param {Written} written — plain: a row's cells parted by bars, with no line under the head
 * @returns {string}
 */
function tableOf(table, written) {
  const cellsOf = (/** @type {Element} */ row) => [...row.children].map((cell) => inlineOf(cell, written).trim().replace(/\n/g, ' '));
  if (written === 'plain') return [...table.querySelectorAll('tr')].map((row) => cellsOf(row).join(' | ')).join('\n').concat('\n\n');
  const rows = [...table.querySelectorAll('tr')].map((row) => cellsOf(row).map((cell) => cell.replace(/\|/g, '\\|')));
  const [head, ...body] = rows;
  if (head === undefined) return '';
  const line = (/** @type {string[]} */ cells) => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...body.map(line)].join('\n').concat('\n\n');
}

/**
 * A copy of what is selected in the feed or a side answer goes as markdown — the formatting as well, for a paste that
 * takes it, as the answer's own HTML without the page's parts — when asked for; anywhere else the browser copies as it
 * does.
 * @param {{ clipboardData: Pick<DataTransfer, 'setData'> | null, preventDefault: () => void }} event — the copy event
 * @param {'markdown' | 'plain'} as
 */
export function copySelection(event, as) {
  if (as === 'plain') return;
  const selection = document.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0 || event.clipboardData === null) return;
  const range = selection.getRangeAt(0);
  const common = range.commonAncestorContainer;
  const within = common instanceof Element ? common : common.parentElement;
  if (within === null || within.closest('input, textarea') !== null || within.closest('.thread, .side-answer') === null) return;
  const holder = document.createElement('div');
  holder.append(range.cloneContents());
  event.clipboardData.setData('text/plain', markdownOf(holder));
  event.clipboardData.setData('text/html', htmlOf(holder));
  event.preventDefault();
}

/**
 * Copies from the feed: Ctrl+C (Cmd+C) as the reader set it — the browser's own copy unless markdown was asked for —
 * and Ctrl+Shift+C (Cmd+Shift+C) as markdown whatever the setting. The key is told by its place, so a Cyrillic layout's
 * С is C as well; in a text field the shortcut is the field's.
 * @param {Document} page
 * @param {() => 'markdown' | 'plain'} setting — the reader's choice (view-settings.js, copy)
 */
export function listenForCopies(page, setting) {
  /** The copy under way was asked for by the shortcut. */
  let shortcut = false;
  page.addEventListener('copy', (event) => copySelection(event, shortcut ? 'markdown' : setting()));
  page.addEventListener('keydown', (event) => {
    const asMarkdown = (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.code === 'KeyC';
    const inField = event.target instanceof Element && event.target.closest('input, textarea, [contenteditable]') !== null;
    if (!asMarkdown || inField) return;
    // also keeps the browser's own Ctrl+Shift+C — its developer tools' element picker — from opening
    event.preventDefault();
    shortcut = true;
    try {
      // the browser's copy, run at once: its copy event gets the selection as markdown
      page.execCommand('copy');
    } finally {
      shortcut = false;
    }
  });
}
