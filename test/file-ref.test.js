import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileRefFromHref, findFileRefs, findRelativeRefs } from '../public/model/file-ref.js';

test('findFileRefs_Should_FindAbsolutePathWithLine', () => {
  assert.deepEqual(findFileRefs('see D:/dev/app/Moderation/ModerationService.cs:212 — there'), [
    { index: 4, text: 'D:/dev/app/Moderation/ModerationService.cs:212', path: 'D:/dev/app/Moderation/ModerationService.cs', line: 212, endLine: undefined },
  ]);
});

test('findFileRefs_Should_LeaveSentenceDotAndBracketsOutsideOfPath', () => {
  assert.deepEqual(
    findFileRefs('File D:\\dev\\x\\a.md. Also (D:/dev/x/b.js:5) and (D:/dev/x/c.js).').map((ref) => ref.text),
    ['D:\\dev\\x\\a.md', 'D:/dev/x/b.js:5', 'D:/dev/x/c.js'],
  );
});

test('findFileRefs_Should_ReadLineRangeAndIgnoreColumn', () => {
  assert.deepEqual(
    findFileRefs('D:/a/b.cs:10-20 and D:/a/c.cs:7:3').map(({ path, line, endLine }) => ({ path, line, endLine })),
    [
      { path: 'D:/a/b.cs', line: 10, endLine: 20 },
      { path: 'D:/a/c.cs', line: 7, endLine: undefined },
    ],
  );
});

// A place in a document named after its file — report.html#chain-tv — is no part of its path: the link takes it in, the
// file opens; a # inside a folder's name or a file's own name stays in the path
test('findFileRefs_Should_LeavePlaceInDocumentOutOfPath_AndKeepHashInNames', () => {
  const found = (/** @type {string} */ source) => findFileRefs(source).map(({ text: linked, path }) => [linked, path]);

  assert.deepEqual(
    [found('open D:/dev/docs/run/report.html#chain-tv now'), found('D:/dev/C#/Notes.cs and D:/dev/docs/notes#1.md')],
    [
      [['D:/dev/docs/run/report.html#chain-tv', 'D:/dev/docs/run/report.html']],
      [
        ['D:/dev/C#/Notes.cs', 'D:/dev/C#/Notes.cs'],
        ['D:/dev/docs/notes#1.md', 'D:/dev/docs/notes#1.md'],
      ],
    ],
  );
});

// A file: link to a place in a document opens the document; #L42 still names its line
test('fileRefFromHref_Should_OpenDocumentOfLinkToPlaceInIt', () => {
  assert.deepEqual(
    [fileRefFromHref('file:///D:/dev/docs/run/report.html#chain-tv'), fileRefFromHref('file:///D:/dev/x/a.cs#L42')],
    [
      { path: 'D:/dev/docs/run/report.html', line: undefined, endLine: undefined },
      { path: 'D:/dev/x/a.cs', line: 42, endLine: undefined },
    ],
  );
});

test('fileRefFromHref_Should_ReadFileUrlWithEscapedSpacesAndLine', () => {
  assert.deepEqual(
    ['file:///D:/dev/x%20y/z.md', 'file:///D:/dev/a.cs#L42', 'file:///D:/dev/a.cs:42-50', 'https://example.com/a.cs'].map(fileRefFromHref),
    [
      { path: 'D:/dev/x y/z.md', line: undefined, endLine: undefined },
      { path: 'D:/dev/a.cs', line: 42, endLine: undefined },
      { path: 'D:/dev/a.cs', line: 42, endLine: 50 },
      undefined,
    ],
  );
});

test('findFileRefs_Should_FindMacAndLinuxPathsUnderKnownRootsAndHome', () => {
  assert.deepEqual(
    findFileRefs('See /Users/ann/shop/src/app.ts:12, `/home/dev/api/main.go` and ~/notes/todo.md.').map(({ path, line }) => ({ path, line })),
    [
      { path: '/Users/ann/shop/src/app.ts', line: 12 },
      { path: '/home/dev/api/main.go', line: undefined },
      { path: '~/notes/todo.md', line: undefined },
    ],
  );
});

test('findFileRefs_Should_LeaveUrlPathsAndRelativePathsAlone', () => {
  assert.deepEqual(findFileRefs('GET /api/health, https://example.com/home/a.js, src/home/b.js and /vendor/marked.js'), []);
});

test('fileRefFromHref_Should_ReadPosixFileUrl', () => {
  assert.deepEqual(fileRefFromHref('file:///Users/ann/My%20App/a.ts#L3'), { path: '/Users/ann/My App/a.ts', line: 3, endLine: undefined });
});

test('findFileRefs_Should_IgnoreUrlsTimesAndBareDrive', () => {
  assert.deepEqual(findFileRefs('https://example.com/a:80, at 10:30, ratio 1:2, drive C: and http://x/D:/y'), []);
});

test('findFileRefs_Should_LeaveClosingQuotesOutsideOfPath', () => {
  assert.deepEqual(
    findFileRefs('See «D:/dev/app/a.js», “C:/repo/b.cs:12” and ‘/home/ann/c.md’.').map(({ path, line }) => ({ path, line })),
    [
      { path: 'D:/dev/app/a.js', line: undefined },
      { path: 'C:/repo/b.cs', line: 12 },
      { path: '/home/ann/c.md', line: undefined },
    ],
  );
});

// A file:/// address in plain text — how a path with spaces is written for a terminal, %20 for each — is one reference:
// its path decoded, its line taken; the address ends at a space, or at the punctuation after it
test('findFileRefs_Should_TakeFileAddressInText_DecodingItsSpaces', () => {
  assert.deepEqual(
    ['Каталог в file:///D:/work/shop/_docs/20261016%20-%20checkout%20move/catalog.md, рядом в sql/', 'See file:///home/demo/My%20Plan.md:12.'].map((source) =>
      findFileRefs(source).map(({ text, path, line }) => ({ text, path, line })),
    ),
    [
      [{ text: 'file:///D:/work/shop/_docs/20261016%20-%20checkout%20move/catalog.md', path: 'D:/work/shop/_docs/20261016 - checkout move/catalog.md', line: undefined }],
      [{ text: 'file:///home/demo/My%20Plan.md:12', path: '/home/demo/My Plan.md', line: 12 }],
    ],
  );
});

// A path cut at a space where a folder's name goes on — ".../20261016 - checkout move/server-logic/catalog.md" — offers
// the whole one: a few more words, up to one going on through folders to a file's name and line, for the viewer to
// find the file there; words after a folder with no such file among them, or after a file, offer none
test('findFileRefs_Should_OfferPathThroughFolderWithSpaces_ForTheViewerToFind', () => {
  assert.deepEqual(
    [
      'Каталог в D:/work/shop/_docs/20261016 - checkout move/server-logic/catalog.md:7, рядом в sql/',
      'в D:/dev/app файл src/app.ts',
      'in D:/dev/app then go home',
      'see D:/dev/app/x.md and y/z.md',
    ].map((source) => findFileRefs(source).map(({ text, longer }) => ({ text, longer }))),
    [
      [{ text: 'D:/work/shop/_docs/20261016', longer: { text: 'D:/work/shop/_docs/20261016 - checkout move/server-logic/catalog.md:7', path: 'D:/work/shop/_docs/20261016 - checkout move/server-logic/catalog.md', line: 7, endLine: undefined } }],
      [{ text: 'D:/dev/app', longer: { text: 'D:/dev/app файл src/app.ts', path: 'D:/dev/app файл src/app.ts', line: undefined, endLine: undefined } }],
      [{ text: 'D:/dev/app', longer: undefined }],
      [{ text: 'D:/dev/app/x.md', longer: undefined }],
    ],
  );
});

// A long word after a path that ends in a word — a hash, an id — is no name with spaces going on: it is found so at
// once, not after cutting the word every which way, the time doubling with each letter (a 40-letter one held the page
// for minutes); in parentheses as well
test('findFileRefs_Should_LeaveLongWordAfterPathAtOnce', () => {
  const word = 'a'.repeat(24);
  const sources = [`Готово: D:/dev/app ${word}`, `Готово: D:/dev/app (${word} ${word})${word}`];

  const started = performance.now();
  const found = sources.map((source) => findFileRefs(source).map(({ text, longer }) => ({ text, longer })));
  const ms = performance.now() - started;

  assert.deepEqual({ found, quick: ms < 100 }, { found: [[{ text: 'D:/dev/app', longer: undefined }], [{ text: 'D:/dev/app', longer: undefined }]], quick: true });
});

// A file whose name has spaces is one reference up to its extension and line — in a sentence, a heading or inline code;
// a folder followed by words, or a file followed by other words, keeps the spaces out
test('findFileRefs_Should_TakeFileNameWithSpaces_UpToItsExtension', () => {
  assert.deepEqual(
    [
      'Отметить пункты 5–6 в D:/dev/acme/local-docs/shop/Замечания после ревью.md:40 и ответить',
      'D:/dev/acme/local-docs/shop/Замечания после ревью.md',
      'See ~/notes/My Plan.md.',
      'D:/dev/app/a.md and b.md',
      'in D:/dev/app then go home',
    ].map((source) => findFileRefs(source).map(({ text, path, line }) => ({ text, path, line }))),
    [
      [{ text: 'D:/dev/acme/local-docs/shop/Замечания после ревью.md:40', path: 'D:/dev/acme/local-docs/shop/Замечания после ревью.md', line: 40 }],
      [{ text: 'D:/dev/acme/local-docs/shop/Замечания после ревью.md', path: 'D:/dev/acme/local-docs/shop/Замечания после ревью.md', line: undefined }],
      [{ text: '~/notes/My Plan.md', path: '~/notes/My Plan.md', line: undefined }],
      [{ text: 'D:/dev/app/a.md', path: 'D:/dev/app/a.md', line: undefined }],
      [{ text: 'D:/dev/app', path: 'D:/dev/app', line: undefined }],
    ],
  );
});

// Paths with spaces in both folder and file names — including long multi-word names, balanced parentheses like
// "(копия).pdf", and numeric date dots like "04.2025" — offer the full path up to its extension and line, leaving outer
// parentheses outside; single-folder spaced names with parentheses are linked directly
test('findFileRefs_Should_HandleSpacesInBothFolderAndFileName_IncludingParensAndDateDots', () => {
  const longerOf = (/** @type {string} */ source) => findFileRefs(source).map(({ text, longer }) => ({ text, longer }));

  assert.deepEqual(
    {
      heading: longerOf('D:/work/docs/reports/2025-04 - итоги/2025-04 - итоги.md:18'),
      parensInName: longerOf('D:/work/docs/reports/2025-04 - итоги/2025-03-28 сводный отчёт по кварталу (копия).pdf — оригинал'),
      dateDot: longerOf('D:/work/docs/reports/2025-04 - итоги/04.2025 - итоги.md:4-9'),
      outerParens: longerOf('(D:/work/docs/reports/2025-04 - итоги/2025-04 - итоги.md)'),
      singleFolderParens: findFileRefs('Файл D:/work/docs/2025-03-28 сводный отчёт по кварталу (копия).pdf готов').map(({ text, path }) => ({ text, path })),
    },
    {
      heading: [
        {
          text: 'D:/work/docs/reports/2025-04',
          longer: {
            text: 'D:/work/docs/reports/2025-04 - итоги/2025-04 - итоги.md:18',
            path: 'D:/work/docs/reports/2025-04 - итоги/2025-04 - итоги.md',
            line: 18,
            endLine: undefined,
          },
        },
      ],
      parensInName: [
        {
          text: 'D:/work/docs/reports/2025-04',
          longer: {
            text: 'D:/work/docs/reports/2025-04 - итоги/2025-03-28 сводный отчёт по кварталу (копия).pdf',
            path: 'D:/work/docs/reports/2025-04 - итоги/2025-03-28 сводный отчёт по кварталу (копия).pdf',
            line: undefined,
            endLine: undefined,
          },
        },
      ],
      dateDot: [
        {
          text: 'D:/work/docs/reports/2025-04',
          longer: {
            text: 'D:/work/docs/reports/2025-04 - итоги/04.2025 - итоги.md:4-9',
            path: 'D:/work/docs/reports/2025-04 - итоги/04.2025 - итоги.md',
            line: 4,
            endLine: 9,
          },
        },
      ],
      outerParens: [
        {
          text: 'D:/work/docs/reports/2025-04',
          longer: {
            text: 'D:/work/docs/reports/2025-04 - итоги/2025-04 - итоги.md',
            path: 'D:/work/docs/reports/2025-04 - итоги/2025-04 - итоги.md',
            line: undefined,
            endLine: undefined,
          },
        },
      ],
      singleFolderParens: [
        {
          text: 'D:/work/docs/2025-03-28 сводный отчёт по кварталу (копия).pdf',
          path: 'D:/work/docs/2025-03-28 сводный отчёт по кварталу (копия).pdf',
        },
      ],
    },
  );
});

// A path from a folder the text does not tell — src/app.ts:12 — is found with its line as a whole one is: alone, in a
// sentence, in quotes, with either kind of slashes; the place in a document is no part of its path, and a file with no
// extension is told by its line
test('A path from a folder not told is found in text, with its line', () => {
  assert.deepEqual(
    ['src/Shop.Data/Orders/OrderStore.cs:345', 'See docs/plan.md, (src/app.ts:10-20) and src\\App\\Cart.cs:7:3.', 'в «../docs/Отчёт.html#totals» и docker/Dockerfile:12'].map((source) => findRelativeRefs(source)),
    [
      [{ index: 0, text: 'src/Shop.Data/Orders/OrderStore.cs:345', path: 'src/Shop.Data/Orders/OrderStore.cs', line: 345, endLine: undefined }],
      [
        { index: 4, text: 'docs/plan.md', path: 'docs/plan.md', line: undefined, endLine: undefined },
        { index: 19, text: 'src/app.ts:10-20', path: 'src/app.ts', line: 10, endLine: 20 },
        { index: 41, text: 'src\\App\\Cart.cs:7:3', path: 'src\\App\\Cart.cs', line: 7, endLine: undefined },
      ],
      [
        { index: 3, text: '../docs/Отчёт.html#totals', path: '../docs/Отчёт.html', line: undefined, endLine: undefined },
        { index: 32, text: 'docker/Dockerfile:12', path: 'docker/Dockerfile', line: 12, endLine: undefined },
      ],
    ],
  );
});

// What only looks like such a path is none: a whole path, found as one already; an address, with a port or without; a
// folder; words and numbers parted by a slash; the name of a file alone
test('A whole path, an address, a folder and words parted by a slash are no paths from a folder not told', () => {
  assert.deepEqual(findRelativeRefs('D:/dev/app/a.cs:4 /home/ann/c.md ~/notes/todo.md GET /api/health.json https://example.com/home/a.js http://localhost:3000/static/app.js src/app/ and/or 24/7 cart.ts:12'), []);
});
