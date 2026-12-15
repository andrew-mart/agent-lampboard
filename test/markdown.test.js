import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

// DOMPurify binds to window on import, so the DOM is set up before the module loads.
// jsdom, not happy-dom: under happy-dom DOMPurify lets <script> and onerror through, which defeats the safety check.
const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document, NodeFilter: window.NodeFilter, Text: window.Text, Element: window.Element, Node: window.Node });
const { renderMarkdown, typesetMath } = await import('../public/view/markdown.js');
const { markdownOf } = await import('../public/view/markdown-copy.js');

/** @param {DocumentFragment} fragment */
const html = (fragment) => {
  const holder = document.createElement('div');
  holder.append(fragment);
  return holder;
};

// The code's language named over it — drawn by the page, not text of it: copied, the code takes no extra line "bash"
test('renderMarkdown_Should_WrapCodeBlockIntoFrameWithLanguage', () => {
  const holder = html(renderMarkdown('Text\n\n```bash\nls -la\n```\n\nAfter'));

  const frame = holder.querySelector('.code-frame');
  assert.ok(frame);
  assert.deepEqual(
    { language: frame.querySelector('.code-bar .code-language')?.getAttribute('data-language'), barText: frame.querySelector('.code-bar')?.textContent },
    { language: 'bash', barText: '' },
  );
  assert.equal(frame.querySelector('pre code')?.textContent, 'ls -la\n');
  assert.deepEqual(
    [...holder.children].map((child) => child.tagName),
    ['P', 'DIV', 'P'],
  );
});

// The terminal shows a line break in an answer as a line break: lines one under the other stay so, not run into one
test('renderMarkdown_Should_KeepSingleLineBreaksInParagraph', () => {
  const holder = html(renderMarkdown('👉 One city first, or all of them?\n👉 Authorise `gh`: `! gh auth login`.'));

  assert.deepEqual(
    [...holder.querySelectorAll('p')].map((paragraph) => paragraph.innerHTML),
    ['👉 One city first, or all of them?<br>👉 Authorise <code>gh</code>: <code>! gh auth login</code>.'],
  );
});

// As the terminal shows an answer, single tildes strike nothing out — "~$2,7" is "about $2.7" — two on each side do
test('renderMarkdown_Should_StrikeOutOnlyBetweenDoubleTildes', () => {
  const holder = html(renderMarkdown('(~5 минут на тесты), сборка (~2 минуты)\n\n~~the old plan~~ the new one'));

  assert.deepEqual(
    [...holder.querySelectorAll('p')].map((paragraph) => paragraph.innerHTML),
    ['(~5 минут на тесты), сборка (~2 минуты)', '<del>the old plan</del> the new one'],
  );
});

test('renderMarkdown_Should_StripScriptsAndEventHandlersFromTranscriptText', () => {
  const holder = html(renderMarkdown('<img src="x" onerror="alert(1)"><script>alert(2)</script>[link](javascript:alert(3))'));

  assert.equal(holder.querySelector('script'), null);
  assert.equal(holder.querySelector('img')?.getAttribute('onerror'), null);
  assert.equal(holder.querySelector('a')?.getAttribute('href'), null);
});

test('renderMarkdown_Should_OpenLinksInNewTab', () => {
  const link = html(renderMarkdown('[docs](https://code.claude.com/docs)')).querySelector('a');

  assert.equal(link?.getAttribute('target'), '_blank');
  assert.equal(link?.getAttribute('rel'), 'noopener noreferrer');
});

/** @param {HTMLElement} holder */
const fileLinks = (holder) =>
  [...holder.querySelectorAll('a.file-link')].map((link) => ({
    text: link.textContent,
    path: link.getAttribute('data-path'),
    line: link.getAttribute('data-line'),
    inside: link.parentElement?.tagName,
  }));

test('renderMarkdown_Should_TurnFilePathsInTextHeadingsAndInlineCodeIntoLinks', () => {
  const holder = html(renderMarkdown('### Changes in D:/dev/x/a.cs:41\n\nSee D:/dev/x/b.js:7-9 and `D:\\dev\\x\\c.md`'));

  assert.deepEqual(fileLinks(holder), [
    { text: 'D:/dev/x/a.cs:41', path: 'D:/dev/x/a.cs', line: '41', inside: 'H3' },
    { text: 'D:/dev/x/b.js:7-9', path: 'D:/dev/x/b.js', line: '7', inside: 'P' },
    { text: 'D:\\dev\\x\\c.md', path: 'D:\\dev\\x\\c.md', line: null, inside: 'CODE' },
  ]);
});

// Inline code that is a path as a whole is one link, spaces in the names of its folders and all; code that only starts
// with a path to a file links that file alone
test('renderMarkdown_Should_LinkInlineCodeThatIsPathWithSpaces_AsAWhole', () => {
  const holder = html(renderMarkdown('In `D:/dev/x/20261016 - hosting/` and `D:/dev/My Docs/plan.md:12`, not `D:/dev/x/a.md and b.md`'));

  assert.deepEqual(fileLinks(holder), [
    { text: 'D:/dev/x/20261016 - hosting/', path: 'D:/dev/x/20261016 - hosting/', line: null, inside: 'CODE' },
    { text: 'D:/dev/My Docs/plan.md:12', path: 'D:/dev/My Docs/plan.md', line: '12', inside: 'CODE' },
    { text: 'D:/dev/x/a.md', path: 'D:/dev/x/a.md', line: null, inside: 'CODE' },
  ]);
});

test('renderMarkdown_Should_KeepPathsInsideCodeBlocksAsText', () => {
  assert.deepEqual(fileLinks(html(renderMarkdown('```\nD:/dev/x/a.cs:41\n```'))), []);
});

test('renderMarkdown_Should_OpenFileUrlLinksInPanel', () => {
  assert.deepEqual(fileLinks(html(renderMarkdown('[file](file:///D:/dev/x%20y/z.md#L3)'))), [
    { text: 'file', path: 'D:/dev/x y/z.md', line: '3', inside: 'P' },
  ]);
});

// A heading of nothing but a file path names the code under it: a caption, a line of text — copied elsewhere, to Typora,
// it is no big heading — while other headings stay headings
test('renderMarkdown_Should_MakeHeadingOfJustFilePathCaptionLineOverCode', () => {
  const holder = html(renderMarkdown('### D:/dev/app/server/rewind.js:131\n```js\nawait keys();\n```\n\n### Results\n\n### Changes in D:/dev/app/a.js'));

  const blocks = [...holder.querySelectorAll('h3, .file-caption')].map((block) => [block.tagName, block.textContent, block.classList.contains('file-caption')]);

  assert.deepEqual(blocks, [
    ['P', 'D:/dev/app/server/rewind.js:131', true],
    ['H3', 'Results', false],
    ['H3', 'Changes in D:/dev/app/a.js', false],
  ]);
});

test('renderMarkdown_Should_FrameTableWithWidthButtonAndKeepCellTextInBlocks', () => {
  const holder = html(renderMarkdown('| Name | Notes |\n| --- | --- |\n| a | some long text |\n\nAfter'));

  const frame = holder.querySelector('.table-frame');
  assert.ok(frame);
  assert.ok(frame.querySelector('button.table-width'));
  assert.deepEqual([...frame.querySelectorAll('table th > .cell, table td > .cell')].map((cell) => cell.textContent), ['Name', 'Notes', 'a', 'some long text']);
  assert.deepEqual(
    [...holder.children].map((child) => child.className || child.tagName),
    ['table-frame', 'P'],
  );
});

test('renderMarkdown_Should_WidenTableOnItsButtonAndFitItBackOnNextClick', () => {
  const frame = html(renderMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |')).querySelector('.table-frame');
  const button = frame?.querySelector('button.table-width');
  assert.ok(frame instanceof window.HTMLElement && button instanceof window.HTMLElement);

  button.click();
  const widened = frame.dataset.width;
  button.click();

  assert.deepEqual([widened, frame.dataset.width], ['wide', 'fit']);
});

// A block's long lines wrap in its width from the start, whatever it holds — words, markdown, code, no language named;
// the Wrap button over it scrolls them sideways instead, pressed again it wraps them again
test('renderMarkdown_Should_WrapEveryBlockFromStart_AndScrollItSidewaysOnItsButton', () => {
  const pressed = ['text', 'markdown', 'sh', ''].map((language) => {
    const frame = html(renderMarkdown(`\`\`\`${language}\nThe 14 hours of the move went into the parts that only had to be done once\n\`\`\``)).querySelector('.code-frame');
    const button = frame?.querySelector('.code-bar button.code-wrap');
    assert.ok(frame instanceof window.HTMLElement && button instanceof window.HTMLElement, 'no Wrap over the code');
    const state = () => `${frame.dataset.wrap ?? 'off'} ${button.getAttribute('aria-pressed')}`;
    const before = state();
    button.click();
    const once = state();
    button.click();
    return [before, once, state()];
  });

  assert.deepEqual(pressed, [
    ['on true', 'off false', 'on true'],
    ['on true', 'off false', 'on true'],
    ['on true', 'off false', 'on true'],
    ['on true', 'off false', 'on true'],
  ]);
});

/**
 * A numbered block's rows as shown: each number and the line beside it.
 * @param {Element} frame
 * @returns {string[][]}
 */
function numberedRows(frame) {
  return [...frame.querySelectorAll('.gutter')].map((number) => [number.textContent ?? '', (number.nextElementSibling?.textContent ?? '').replace(/\n$/, '')]);
}

// A comment going on across a numbered fragment's lines is drawn as one in each line's row: its highlight goes on past
// the line's end; the code copied from the answer is the code as written, its numbers left out
test('renderMarkdown_Should_KeepHighlightGoingOnAcrossNumberedLines', () => {
  const holder = html(renderMarkdown('```js\n 20  /* the cart\n 21     is empty */\n 22  return 0;\n```'));
  const frame = holder.querySelector('.code-frame');
  assert.ok(frame instanceof window.HTMLElement, 'no frame around the code');
  const comments = [...frame.querySelectorAll('.gutter + *')].map((line) => line.querySelector('.hljs-comment')?.textContent);

  assert.deepEqual(
    { rows: numberedRows(frame), comments, copied: markdownOf(holder) },
    {
      rows: [['20', '/* the cart'], ['21', '   is empty */'], ['22', 'return 0;']],
      comments: ['/* the cart', '   is empty */', undefined],
      copied: '```js\n/* the cart\n   is empty */\nreturn 0;\n```',
    },
  );
});

// A fragment quoted with its lines' numbers — right-aligned in a column before the code, "..." where lines are left out —
// shows each line beside its number, a row of its own — a long line wrapped keeps its number beside it — the numbers out
// of the code: the copy button copies the code alone. A block whose lines only start with numbers, not in such a column,
// stays as it is
test('renderMarkdown_Should_KeepLineNumbersOfQuotedFragmentOutOfCodeCopied', async (t) => {
  /** @type {string[]} */
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (/** @type {string} */ text) => void copied.push(text) }, configurable: true });
  t.after(() => Reflect.deleteProperty(navigator, 'clipboard'));
  const holder = html(renderMarkdown('```js\n  9  function total(cart) {\n 10\n ...\n 14    return sum;\n```\n\n```text\n3  apples\n12  pears\n```'));
  const [fragment, list] = [...holder.querySelectorAll('.code-frame')];
  assert.ok(fragment instanceof window.HTMLElement && list instanceof window.HTMLElement, 'no frames around the code');
  fragment.querySelector('.code-bar button.copy')?.dispatchEvent(new window.MouseEvent('click'));
  list.querySelector('.code-bar button.copy')?.dispatchEvent(new window.MouseEvent('click'));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(
    { rows: numberedRows(fragment), copied, listNumbers: list.querySelector('.gutter') },
    {
      rows: [['9', 'function total(cart) {'], ['10', ''], ['...', ''], ['14', '  return sum;']],
      copied: ['function total(cart) {\n\n\n  return sum;', '3  apples\n12  pears\n'],
      listNumbers: null,
    },
  );
});

// A quote — a message to pass on, as an answer often gives one — is copied whole by a button in its corner, to be
// pasted into a messenger: formatted, its paragraphs and bold as they show, not a quote there — or, where a paste
// takes no formatting, as it reads, with no marks and no "> " ahead of its lines; a quote inside it goes along, with
// no button of its own. The button is the page's: neither its copy nor a copy of the answer takes it
test('renderMarkdown_Should_CopyQuoteFormattedAndAsItReads_ByButtonInItsCorner', async (t) => {
  /** @type {Record<string, Blob>[]} */
  const written = [];
  Object.defineProperty(navigator, 'clipboard', { value: { write: async (/** @type {{ items: Record<string, Blob> }[]} */ items) => void written.push(...items.map((item) => item.items)) }, configurable: true });
  Object.assign(globalThis, { ClipboardItem: class {
    /** @param {Record<string, Blob>} items */
    constructor(items) {
      this.items = items;
    }
  } });
  t.after(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
    Reflect.deleteProperty(globalThis, 'ClipboardItem');
  });
  const answer = "Then the message:\n\n> Hi Ann! **Monday** works for me.\n>\n> See you then.\n>\n> > Ann's note\n\nNot sent yet.";
  const holder = html(renderMarkdown(answer));
  const buttons = [...holder.querySelectorAll('button.quote-copy')];
  buttons[0]?.dispatchEvent(new window.MouseEvent('click'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const [copied] = written;
  const pasted = document.createElement('div');
  pasted.innerHTML = (await copied?.['text/html']?.text()) ?? '';

  assert.deepEqual(
    {
      buttons: buttons.map((button) => button.parentElement?.closest('blockquote')?.parentElement === holder),
      plain: await copied?.['text/plain']?.text(),
      formatted: { first: pasted.firstElementChild?.tagName, bold: pasted.querySelector('strong')?.textContent, paragraphs: pasted.querySelectorAll(':scope > p').length, buttons: pasted.querySelectorAll('button').length },
      answerCopied: markdownOf(holder),
    },
    {
      buttons: [true],
      plain: "Hi Ann! Monday works for me.\n\nSee you then.\n\n> Ann's note",
      formatted: { first: 'P', bold: 'Monday', paragraphs: 2, buttons: 0 },
      answerCopied: answer,
    },
  );
});

// A path cut at a space where a folder's name goes on is linked whole once the viewer finds the file there — asked once
// for every such path in the answer, the words after it joining the link; one it does not find stays as it was, the
// words after it words
test('renderMarkdown_Should_LinkPathThroughFolderWithSpaces_WhenViewerFindsTheFile', async (t) => {
  /** @type {unknown[]} */
  const asked = [];
  const before = globalThis.fetch;
  Object.assign(globalThis, {
    fetch: async (/** @type {string} */ url, /** @type {RequestInit | undefined} */ init) => {
      asked.push([url, JSON.parse(String(init?.body))]);
      return new Response(JSON.stringify({ existing: ['D:/work/shop/_docs/20261016 - checkout move/server-logic/catalog.md'] }), { headers: { 'Content-Type': 'application/json' } });
    },
  });
  t.after(() => Object.assign(globalThis, { fetch: before }));
  const answer = 'Каталог в D:/work/shop/_docs/20261016 - checkout move/server-logic/catalog.md, рядом в sql/\n\nв D:/dev/app файл src/app.ts';
  const holder = html(renderMarkdown(answer));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(
    { asked, links: [...holder.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('data-path')]), text: holder.textContent },
    {
      asked: [['/api/paths/existing', { paths: ['D:/work/shop/_docs/20261016 - checkout move/server-logic/catalog.md', 'D:/dev/app файл src/app.ts'] }]],
      links: [
        ['D:/work/shop/_docs/20261016 - checkout move/server-logic/catalog.md', 'D:/work/shop/_docs/20261016 - checkout move/server-logic/catalog.md'],
        ['D:/dev/app', 'D:/dev/app'],
      ],
      text: 'Каталог в D:/work/shop/_docs/20261016 - checkout move/server-logic/catalog.md, рядом в sql/\nв D:/dev/app файл src/app.ts\n',
    },
  );
});

// A heading whose entire text is a path with spaces in both folder and file name expands once the viewer confirms the
// file exists, keeping its line number and turning the heading into a caption line
test('renderMarkdown_Should_ExpandSpacedPathInHeading_AndMakeItCaptionLine', async (t) => {
  const target = 'D:/work/docs/reports/2025-04 - итоги/2025-04 - итоги.md';
  const before = globalThis.fetch;
  Object.assign(globalThis, {
    fetch: async () => new Response(JSON.stringify({ existing: [target] }), { headers: { 'Content-Type': 'application/json' } }),
  });
  t.after(() => Object.assign(globalThis, { fetch: before }));

  const holder = html(renderMarkdown(`### ${target}:18\n\n\`\`\`markdown\n18 - note\n\`\`\``));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const caption = holder.querySelector('.file-caption');
  const link = caption?.querySelector('a.file-link');

  assert.deepEqual(
    {
      caption: caption?.tagName,
      headings: holder.querySelectorAll('h3').length,
      text: link?.textContent,
      path: link?.getAttribute('data-path'),
      line: link?.getAttribute('data-line'),
      captionText: caption?.textContent,
    },
    {
      caption: 'P',
      headings: 0,
      text: `${target}:18`,
      path: target,
      line: '18',
      captionText: `${target}:18`,
    },
  );
});

// A formula in an answer — LaTeX between $…$ or \(…\) in a line, between $$…$$ or \[…\] on lines of its own — is
// typeset; money written with $ is no formula: "$5 and $10" stays as it is
test('renderMarkdown_Should_TypesetFormulas_AndLeaveMoneyAlone', async () => {
  const holder = html(renderMarkdown(String.raw`A share (\(x\), $\frac{\text{fit}}{\text{all}}$) of $5 and $10.` + '\n\n$$\na^2 + b^2 = c^2\n$$'));
  await typesetMath(holder);

  assert.deepEqual(
    {
      typeset: [...holder.querySelectorAll('.math')].map((math) => `${math.classList.contains('display') ? 'display' : 'inline'} ${math.getAttribute('data-tex')} ${math.querySelector('.katex') !== null}`),
      money: holder.querySelector('p')?.textContent?.endsWith('of $5 and $10.'),
    },
    {
      typeset: ['inline x true', String.raw`inline \frac{\text{fit}}{\text{all}} true`, 'display a^2 + b^2 = c^2 true'],
      money: true,
    },
  );
});

// An agent shows a picture it made as a markdown image of the file — Codex draws it in its terminal: the page shows it
// from the viewer, which reads the file, by a path from a drive, the root or home, or a file:/// link; a tap on it opens
// the file in the panel, as its path would. A picture on the web is shown from there, no file of this computer
test('renderMarkdown_Should_ShowImageOfFileOnThisComputer_FromTheViewer_OpeningItInThePanel', () => {
  const holder = html(renderMarkdown('![Evening skyline](D:/dev/shop/icons/skyline-128.png)\n\n![Shot](file:///Users/ann/shots/home%20page.png) ![Logo](~/pics/logo.svg)\n\n![Badge](https://example.com/badge.svg)'));

  assert.deepEqual(
    [...holder.querySelectorAll('img')].map((image) => ({ src: image.getAttribute('src'), alt: image.getAttribute('alt'), opens: image.closest('a.file-link')?.getAttribute('data-path') })),
    [
      { src: '/api/file/image?path=D%3A%2Fdev%2Fshop%2Ficons%2Fskyline-128.png', alt: 'Evening skyline', opens: 'D:/dev/shop/icons/skyline-128.png' },
      { src: '/api/file/image?path=%2FUsers%2Fann%2Fshots%2Fhome%20page.png', alt: 'Shot', opens: '/Users/ann/shots/home page.png' },
      { src: '/api/file/image?path=~%2Fpics%2Flogo.svg', alt: 'Logo', opens: '~/pics/logo.svg' },
      { src: 'https://example.com/badge.svg', alt: 'Badge', opens: undefined },
    ],
  );
});

// An answer copied as markdown gives an image of a file on this computer by the file's path, as the agent wrote it —
// not the viewer's address it is shown from
test('markdownOf_Should_CopyImageOfFileOnThisComputer_ByItsPath', () => {
  const holder = html(renderMarkdown('![Evening skyline](D:/dev/shop/icons/skyline-128.png)'));

  assert.equal(markdownOf(holder), '![Evening skyline](D:/dev/shop/icons/skyline-128.png)');
});

test('Codex Markdown links with Windows drive paths open in the panel under their original labels', () => {
  const holder = html(renderMarkdown([
    '- [Chart.png](<D:/My Notes/Техвопросы/Chart.png>)',
    '- [**Model**](<D:/My Notes/Техвопросы/Model.html> "Interactive")',
    '- [source](C:\\src\\file.js#L7)',
  ].join('\n')));

  assert.deepEqual(fileLinks(holder), [
    { text: 'Chart.png', path: 'D:/My Notes/Техвопросы/Chart.png', line: null, inside: 'LI' },
    { text: 'Model', path: 'D:/My Notes/Техвопросы/Model.html', line: null, inside: 'LI' },
    { text: 'source', path: 'C:/src/file.js', line: '7', inside: 'LI' },
  ]);
  assert.equal(holder.querySelector('a[title="Interactive"] strong')?.textContent, 'Model');
  assert.equal(holder.querySelector('a[target="_blank"]'), null);
});
