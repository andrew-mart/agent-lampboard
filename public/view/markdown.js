// @ts-check
// Answer markdown → safe DOM with code highlighting.
import DOMPurify from 'dompurify';
import hljs from 'highlight.js';
import { Marked, Renderer } from 'marked';
import { splitLineNumbers } from '../model/code-gutter.js';
import { localFileOf } from '../model/file-ref.js';
import { h } from './dom.js';
import { fileLink, linkFileRefs, putCaptionInPlaceOf } from './file-links.js';
import { icon } from './icons.js';
import { htmlOf, plainTextOf } from './markdown-copy.js';

// a line break in an answer is a line break, as the terminal shows it — not a space within the paragraph
const markdown = new Marked({ gfm: true, breaks: true });

/** Text struck out between two tildes on each side; GFM's single ones are not — "~$2,7" is "about $2.7". */
const struckOut = /^~~(?=[^\s~])((?:\\.|[^\\])*?(?:\\.|[^\s~\\]))~~(?=[^~]|$)/;
markdown.use({
  tokenizer: {
    /**
     * As the terminal shows an answer: struck out between double tildes only; anything else is no strikethrough — the
     * undefined that tells marked so, where false would hand the text to its own, which takes single tildes too.
     * @this {import('marked').Tokenizer}
     * @param {string} source
     * @returns {import('marked').Tokens.Del | undefined}
     */
    del(source) {
      const [raw, text] = struckOut.exec(source) ?? [];
      if (raw === undefined || text === undefined) return undefined;
      return { type: 'del', raw, text, tokens: this.lexer.inlineTokens(text) };
    },
  },
});

/**
 * A formula in a line: $…$ — its first and last characters no spaces and no digit right after it, so that money is no
 * formula ("$5 and $10") — or \(…\); $$…$$ in a line is shown on a line of its own.
 */
const inlineMath = /^(?:\$\$((?:\\.|[^\\$])+?)\$\$|\$(?=[^\s$])((?:\\.|[^\\$\n])*?[^\s\\$])\$(?!\d)|\\\(((?:\\.|[^\\\n])+?)\\\))/;
/** A formula on lines of its own: $$…$$ or \[…\]. */
const blockMath = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[^\S\n]*(?:\n|$)/;

/** @param {string} text */
const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/**
 * A formula's place in the answer, its TeX in it as written until it is typeset (typesetMath).
 * @param {string} tex
 * @param {'inline' | 'display'} shown — in the line, or on a line of its own
 */
const mathHolder = (tex, shown) => {
  const tag = shown === 'display' ? 'div' : 'span';
  return `<${tag} class="math${shown === 'display' ? ' display' : ''}" data-tex="${escapeHtml(tex)}">${escapeHtml(tex)}</${tag}>`;
};

markdown.use({
  extensions: [
    {
      name: 'mathBlock',
      level: 'block',
      start: (source) => /^(?:\$\$|\\\[)/m.exec(source)?.index,
      tokenizer(source) {
        const found = blockMath.exec(source);
        if (found === null) return undefined;
        return { type: 'mathBlock', raw: found[0], text: (found[1] ?? found[2] ?? '').trim() };
      },
      renderer: (token) => mathHolder(String(token.text), 'display'),
    },
    {
      name: 'mathInline',
      level: 'inline',
      start: (source) => /\$|\\\(/.exec(source)?.index,
      tokenizer(source) {
        const found = inlineMath.exec(source);
        if (found === null) return undefined;
        return { type: 'mathInline', raw: found[0], text: found[1] ?? found[2] ?? found[3] ?? '', display: found[1] !== undefined };
      },
      renderer: (token) => mathHolder(String(token.text), token.display === true ? 'display' : 'inline'),
    },
  ],
});

markdown.use({
  renderer: {
    /**
     * A drive letter in a Markdown destination looks like a URI scheme to the sanitizer.
     * Pass it through the same file:/// handling as an explicit file link.
     * @this {import('marked').Renderer}
     * @param {import('marked').Tokens.Link} token
     * @returns {string | false}
     */
    link(token) {
      if (!/^[a-z]:[\\/]/i.test(token.href)) return false;
      const href = `file:///${token.href.replaceAll('\\', '/')}`;
      return Renderer.prototype.link.call(this, { ...token, href });
    },
    /**
     * An image of a file on this computer — a picture the agent made, as Codex draws it in its terminal — is read by the
     * viewer: the page cannot load the file's path. Marked by its path, to open in the panel (renderMarkdown); an image
     * on the web is left to marked.
     * @param {import('marked').Tokens.Image} image
     * @returns {string | false}
     */
    image({ href, title, text }) {
      const path = localFileOf(href);
      if (path === undefined) return false;
      const titled = title === null || title === undefined || title === '' ? '' : ` title="${escapeHtml(title)}"`;
      return `<img src="/api/file/image?path=${encodeURIComponent(path)}" alt="${escapeHtml(text)}"${titled} data-path="${escapeHtml(path)}">`;
    },
  },
});

/** Link URLs that DOMPurify keeps: its default list plus file:, since such links open the file in the panel. */
const allowedUris = /^(?:(?:(?:f|ht)tps?|mailto|tel|file):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

/** File extension → highlight.js language (only languages from the standard build). */
/** @type {Readonly<Record<string, string>>} */
const languageByExtension = {
  cs: 'csharp',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  json: 'json',
  jsonl: 'json',
  md: 'markdown',
  sql: 'sql',
  yml: 'yaml',
  yaml: 'yaml',
  xml: 'xml',
  html: 'xml',
  csproj: 'xml',
  props: 'xml',
  css: 'css',
  scss: 'scss',
  sh: 'bash',
  bash: 'bash',
  ps1: 'powershell',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  rb: 'ruby',
  php: 'php',
  toml: 'ini',
  ini: 'ini',
  dockerfile: 'dockerfile',
};

/**
 * @param {string} source
 * @returns {DocumentFragment}
 */
export function renderMarkdown(source) {
  const html = markdown.parse(source, { async: false });
  const fragment = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true, ALLOWED_URI_REGEXP: allowedUris });
  for (const link of fragment.querySelectorAll('a')) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  linkFileRefs(fragment);
  // an image of a file on this computer opens the file in the panel on a tap, as its path does — linked after the
  // file:/// links are read back into paths, which would take a path from the root or home for another
  for (const image of fragment.querySelectorAll('img[data-path]')) {
    const path = image.getAttribute('data-path');
    if (path === null) continue;
    image.removeAttribute('data-path');
    const link = fileLink({ path, line: undefined, endLine: undefined }, '');
    image.replaceWith(link);
    link.append(image);
  }
  // A heading that is nothing but a file path names the code below it: a caption line, not a heading.
  for (const heading of fragment.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const links = heading.querySelectorAll('a.file-link');
    if (links.length === 1 && heading.textContent?.trim() === links[0]?.textContent?.trim()) putCaptionInPlaceOf(heading);
  }
  for (const code of fragment.querySelectorAll('pre > code')) {
    const language = /language-([\w+-]+)/.exec(code.className)?.[1];
    const pre = code.parentElement;
    if (pre === null) continue;
    // a fragment quoted with its lines' numbers: they go into a column of their own, out of the code copied
    const numbered = splitLineNumbers(code.textContent ?? '');
    const source = numbered === undefined ? (code.textContent ?? '') : numbered.code;
    if (language !== undefined) highlightInto(code, source, language);
    else if (numbered !== undefined) code.textContent = source;
    if (numbered !== undefined) numberLines(pre, code, numbered.numbers.split('\n'));
    // codeFrame moves pre inside the frame, so its place in the document is marked first.
    const place = document.createComment('');
    pre.replaceWith(place);
    place.replaceWith(codeFrame(pre, source, language));
  }
  for (const table of fragment.querySelectorAll('table')) {
    const place = document.createComment('');
    table.replaceWith(place);
    place.replaceWith(tableFrame(table));
  }
  // a quote — often a message to pass on — copied whole by a button in its corner; a quote inside it goes along
  for (const quote of fragment.querySelectorAll('blockquote')) {
    if (!quote.matches('blockquote blockquote')) quote.prepend(quoteCopyButton(quote));
  }
  // the formulas typeset once KaTeX has come — the TeX as written meanwhile, and for good where it cannot come
  void typesetMath(fragment).catch((error) => console.warn('The formulas of an answer were not typeset', error));
  return fragment;
}

/**
 * A table with a button in its corner: it widens the table past the answer's width — each column as wide as is
 * comfortable to read, the table scrolling sideways — or fits it back. The button overrides, for this table, what the
 * session or the whole viewer says (the --table-width property inherited from above, see style.css). A cell's text
 * sits in a block: a block can be kept from growing too wide, a table cell cannot.
 * @param {HTMLTableElement} table
 * @returns {HTMLElement}
 */
function tableFrame(table) {
  for (const cell of table.querySelectorAll('th, td')) {
    const block = h('div', { className: 'cell' });
    block.append(...cell.childNodes);
    cell.append(block);
  }
  const button = h('button', { className: 'table-width', attrs: { type: 'button' } });
  const frame = h('div', { className: 'table-frame' }, [h('div', { className: 'table-scroll' }, [table]), button]);
  // A wide table is much shorter than a fitted one: what is below it would jump. The button stays where it was under
  // the pointer — the feed scrolls by as much as the table changed.
  button.addEventListener('click', () => {
    const before = button.getBoundingClientRect().top;
    frame.dataset.width = isWide(frame) ? 'fit' : 'wide';
    labelWidthButton(frame, button);
    const shift = button.getBoundingClientRect().top - before;
    const scroller = scrollingAncestor(frame);
    if (shift !== 0 && scroller !== undefined) scroller.scrollTop += shift;
  });
  // The inherited width may have changed since the label was set: it is read again when the button is about to be used.
  button.addEventListener('pointerenter', () => labelWidthButton(frame, button));
  button.addEventListener('focus', () => labelWidthButton(frame, button));
  labelWidthButton(frame, button);
  return frame;
}

/**
 * A quote's copy button: what the quote says put on the clipboard, to be pasted into a messenger — formatted, as it
 * shows, its paragraphs, bold and links kept and not a quote there; and as it reads, with no marks and no "> " ahead
 * of its lines, where a paste takes no formatting. For a moment after, a tick, or a cross should the browser refuse.
 * @param {Element} quote
 * @returns {HTMLButtonElement}
 */
function quoteCopyButton(quote) {
  const label = 'Copy the quote';
  const button = h('button', { className: 'quote-copy', title: label, attrs: { type: 'button', 'aria-label': label } }, [icon('copy')]);
  button.addEventListener('click', () => {
    // a page the browser gives no clipboard to — not a secure one — refuses as one that is refused
    void Promise.resolve()
      .then(() => navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([plainTextOf(quote)], { type: 'text/plain' }), 'text/html': new Blob([htmlOf(quote)], { type: 'text/html' }) })]))
      .then(
        () => 'check',
        () => 'cross',
      )
      .then((drawn) => {
        button.replaceChildren(icon(drawn));
        setTimeout(() => button.replaceChildren(icon('copy')), copiedShownMs);
      });
  });
  return button;
}

/** How long a quote's copy button tells it copied, or could not. */
const copiedShownMs = 1500;

/**
 * The nearest element that scrolls what is inside it: the feed, or the panel of a subagent's transcript.
 * @param {Element} element
 * @returns {Element | undefined}
 */
function scrollingAncestor(element) {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return parent;
  }
  return document.scrollingElement ?? undefined;
}

/**
 * The tables' buttons name what a click does: after the session's or the viewer's table setting changed, they are
 * named again.
 * @param {ParentNode} root
 */
export function relabelTables(root) {
  for (const frame of root.querySelectorAll('.table-frame')) {
    const button = frame.querySelector(':scope > .table-width');
    if (frame instanceof HTMLElement && button instanceof HTMLButtonElement) labelWidthButton(frame, button);
  }
}

/**
 * @param {HTMLElement} frame
 * @param {HTMLButtonElement} button
 */
function labelWidthButton(frame, button) {
  const wide = isWide(frame);
  // labelled so already: left as it is — a button made anew would have the styles of the page worked out again
  if (button.dataset.wide === String(wide)) return;
  button.dataset.wide = String(wide);
  const text = wide ? 'Fit this table to the width' : 'Widen this table, scrolling sideways';
  button.title = text;
  button.setAttribute('aria-label', text);
  button.replaceChildren(icon(wide ? 'narrow' : 'widen'), h('span', { text: wide ? 'Fit' : 'Wide' }));
}

/**
 * The table's own choice, otherwise what is inherited from the session or the viewer.
 * @param {HTMLElement} frame
 */
function isWide(frame) {
  const own = frame.dataset.width;
  if (own !== undefined) return own === 'wide';
  return frame.isConnected && getComputedStyle(frame).getPropertyValue('--table-width').trim() === 'max-content';
}

/**
 * A block of code with its lines' numbers — a fragment quoted so, a file read so — laid out a line a row, its number
 * beside it: a long line wrapped goes on under itself, the numbers under it staying beside their lines. The numbers are
 * the page's, out of the code selected and copied; the highlight of a comment or a string going on across lines goes on
 * in each line's row.
 * @param {HTMLElement} pre
 * @param {Element} code — in it, highlighted or not, its lines parted by line breaks
 * @param {readonly string[]} numbers — each line's, as shown: "..." for lines left out
 */
export function numberLines(pre, code, numbers) {
  const lines = linesOf(code);
  // parted as they were written: a line break after each but the last
  code.replaceChildren(...lines.flatMap((line, at) => [h('span', { className: 'gutter', text: numbers[at] ?? '' }), h('span', { className: 'code-line' }, at < lines.length - 1 ? [...line, '\n'] : line)]));
  pre.classList.add('numbered');
}

/**
 * What is in a code element, line by line: each piece of text in copies of the spans it is in — a span going on past a
 * line's end, cut there, goes on in the next line.
 * @param {Node} element
 * @returns {Node[][]}
 */
function linesOf(element) {
  /** @type {Node[][]} */
  const lines = [[]];
  /** @param {Node} node @param {readonly Element[]} spans — those it is in, the outermost first */
  const walk = (node, spans) => {
    for (const child of node.childNodes) {
      if (child instanceof window.Element) walk(child, [...spans, child]);
      else if (child instanceof window.Text) {
        (child.textContent ?? '').split('\n').forEach((piece, at) => {
          if (at > 0) lines.push([]);
          if (piece !== '') lines.at(-1)?.push(inSpans(piece, spans));
        });
      }
    }
  };
  walk(element, []);
  return lines;
}

/**
 * @param {string} text
 * @param {readonly Element[]} spans — the outermost first
 * @returns {Node} — the text in copies of the spans
 */
function inSpans(text, spans) {
  return spans.reduceRight((/** @type {Node} */ inner, span) => {
    const copy = span.cloneNode(false);
    copy.appendChild(inner);
    return copy;
  }, document.createTextNode(text));
}

/**
 * A code block with a language label, a Wrap button — its long lines wrapped in its width, or scrolled sideways — and a
 * copy button. Its long lines wrap from the start, whatever it holds: words, markdown or code.
 * @param {HTMLElement} pre
 * @param {string} text
 * @param {string | undefined} language
 * @returns {HTMLElement}
 */
export function codeFrame(pre, text, language) {
  const copy = h('button', { className: 'copy', title: 'Copy', attrs: { type: 'button' } }, [icon('copy')]);
  copy.addEventListener('click', () => {
    void navigator.clipboard.writeText(text).then(() => {
      copy.replaceChildren(icon('check'));
      setTimeout(() => copy.replaceChildren(icon('copy')), 1500);
    });
  });
  const wrap = h('button', { className: 'code-wrap', attrs: { type: 'button' } }, [icon('wrap')]);
  // the language named by the page's style, not as text: a copy of the answer takes no line of it (style.css)
  const named = h('span', { className: 'code-language', attrs: { 'data-language': language ?? '' } });
  const bar = h('div', { className: 'code-bar' }, [named, h('span', { className: 'code-tools' }, [wrap, copy])]);
  const frame = h('div', { className: 'code-frame' }, [bar, pre]);
  /** @param {boolean} wrapped */
  const showWrapped = (wrapped) => {
    frame.dataset.wrap = wrapped ? 'on' : 'off';
    wrap.setAttribute('aria-pressed', String(wrapped));
    wrap.title = wrapped ? 'Scroll long lines sideways' : 'Wrap long lines';
    wrap.setAttribute('aria-label', wrap.title);
  };
  showWrapped(true);
  wrap.addEventListener('click', () => showWrapped(frame.dataset.wrap !== 'on'));
  return frame;
}

/**
 * @param {Element} element
 * @param {string} text
 * @param {string} language
 */
export function highlightInto(element, text, language) {
  if (hljs.getLanguage(language) === undefined) {
    element.textContent = text;
    return;
  }
  // highlight.js escapes the text itself; the markup contains only its spans.
  element.innerHTML = hljs.highlight(text, { language, ignoreIllegals: true }).value;
  element.classList.add('hljs');
}

/**
 * @param {string} path
 * @returns {string | undefined}
 */
export function languageOfPath(path) {
  const name = path.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (name === 'dockerfile') return 'dockerfile';
  return languageByExtension[name.split('.').pop() ?? ''];
}

/** KaTeX's styles, beside the page's other modules: its fonts are named from there. */
const katexStyles = new URL('../vendor/katex/katex.css', import.meta.url).href;

/**
 * The formulas found in an answer typeset, by KaTeX — loaded, with its styles, the first time an answer has one: over
 * 250 KB most answers never need. A formula KaTeX cannot read shows its TeX in red, as KaTeX tells what is wrong.
 * @param {ParentNode} root
 * @returns {Promise<void>}
 */
export async function typesetMath(root) {
  const waiting = [...root.querySelectorAll('.math:not([data-typeset])')];
  if (waiting.length === 0) return;
  const { default: katex } = await import('katex');
  if (document.querySelector('link[data-katex]') === null) document.head.append(h('link', { attrs: { rel: 'stylesheet', href: katexStyles, 'data-katex': '' } }));
  for (const math of waiting) {
    const tex = math.getAttribute('data-tex');
    if (tex === null) continue;
    // KaTeX's markup, its commands trusted with nothing — no links, no classes of the formula's own — and cleaned as the
    // answer is: the TeX is the agent's
    math.replaceChildren(DOMPurify.sanitize(katex.renderToString(tex, { displayMode: math.classList.contains('display'), throwOnError: false }), { RETURN_DOM_FRAGMENT: true, ADD_TAGS: ['semantics', 'annotation'], ADD_ATTR: ['encoding'] }));
    math.setAttribute('data-typeset', '');
  }
}
