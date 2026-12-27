import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPageFiles } from '../server/page-files.js';
import { tempDir } from '../test-support/temp-dir.js';

/** @param {string} folder @param {Readonly<Record<string, string>>} files — by their paths in it */
async function write(folder, files) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
}

/** The page of a viewer: its script and one module, told apart by a word. @param {string} word */
const pageOf = (word) => ({
  'index.html': `<script type="importmap">{ "imports": {} }</script><script src="{{assets}}/app.js"></script>{{modulePreloads}}<p>${word}</p>`,
  'app.js': `import { list } from './view/list.js';\nlist('${word}');\n`,
  'view/list.js': `export const list = () => '${word}';\n`,
});

/** A viewer that serves a page, started now. @param {import('node:test').TestContext} t @param {string} folder */
async function startedOver(t, folder) {
  const page = await createPageFiles('clay', folder);
  const server = http.createServer((request, response) => void page.serve(request.url ?? '/', response));
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  t.after(() => server.close());
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  /** @param {string} path */
  const get = async (path) => {
    const reply = await fetch(`http://127.0.0.1:${port}${path}`);
    return reply.status === 200 ? reply.text() : reply.status;
  };
  return { build: page.build, get };
}

/**
 * An update of the packages puts another version in the place of theirs: of all their files, or of those of a name.
 * @param {import('node:test').TestContext} t @param {string} [name]
 */
function updatePackages(t, name) {
  const { readFile } = fs;
  /** @param {unknown} path */
  const isUpdated = (path) => typeof path === 'string' && path.includes(`${sep}node_modules${sep}`) && (name === undefined || basename(path) === name);
  t.mock.method(fs, 'readFile', async (/** @type {Parameters<typeof readFile>} */ ...asked) => (isUpdated(asked[0]) ? Buffer.from('of another version') : readFile(...asked)));
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

/**
 * The scripts that file-views loads as it goes. It gives nobody the list of them, so they are read out of its module: one more in
 * another version of it, which the viewer does not know of, would be refused, and the views that need it draw nothing.
 */
const ofFileViews = [...(await readFile(fileURLToPath(import.meta.resolve('file-views/server')), 'utf8')).matchAll(/^ +\['([^']+\.m?js)', /gm)].map(([, name = '']) => name);
/** What the page loads from the packages as it goes, and runs. */
const late = [
  ...[...ofFileViews, 'pdfjs/wasm/openjpeg.wasm', 'pdfjs/wasm/openjpeg_nowasm_fallback.js', 'pdfjs/wasm/jbig2.wasm', 'pdfjs/wasm/qcms_bg.wasm'].map((name) => `/vendor/file-views/${name}`),
  // dockerfile.js has it imported from beside it
  '/vendor/cm/@codemirror/legacy-modes/mode/simple-mode.js',
];

// pdf.js, for one, does not run with a worker of another version
test('What runs in the page is of the packages that the viewer was started with, though an update has put others in their place', async (t) => {
  const folder = tempDir('page-files-');
  await write(folder, pageOf('old'));
  const { build, get } = await startedOver(t, folder);
  const all = () => Promise.all(late.map((address) => get(`/b/${build}${address}`)));
  const before = await all();

  updatePackages(t);
  const after = await all();

  assert.ok(ofFileViews.includes('mermaid.js') && ofFileViews.includes('pdfjs/pdf.worker.mjs'), 'its list is read otherwise now');
  assert.deepEqual(late.filter((_, n) => typeof before[n] !== 'string'), [], 'not given at all');
  assert.deepEqual(late.filter((_, n) => after[n] !== before[n]), [], 'of another version');
});

// npm, or git, puts the new files there while the viewer runs, and it may be a while before that is started anew
test('A viewer goes on with the page it was started with, though an update has put other files in the place of its own', async (t) => {
  const folder = tempDir('page-files-');
  await write(folder, pageOf('old'));
  const { build, get } = await startedOver(t, folder);
  const all = async () => [await get('/'), await get(`/b/${build}/app.js`), await get(`/b/${build}/view/list.js`), await get(`/b/${build}/rows.svg`)];
  const before = await all();

  await write(folder, { ...pageOf('new'), 'rows.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n' });
  await rm(join(folder, 'view/list.js'));

  assert.match(String(before[0]), new RegExp(`src="/b/${build}/app.js".*href="/b/${build}/view/list.js".*old`, 's'));
  assert.deepEqual(before.slice(1), ["import { list } from './view/list.js';\nlist('old');\n", "export const list = () => 'old';\n", 404]);
  assert.deepEqual(await all(), before);
});

// Installed anew, or started on another day, it has no update to tell the open pages of
test('The build of the page is told by what is in its files alone', async (t) => {
  const folder = tempDir('page-files-');
  await write(folder, pageOf('old'));
  const { build } = await startedOver(t, folder);
  await write(folder, pageOf('old'));
  const again = await startedOver(t, folder);
  await write(folder, { 'view/list.js': "export const list = () => 'new';\n" });
  const changed = await startedOver(t, folder);
  updatePackages(t, 'pdf.worker.min.mjs');
  const withPackage = await startedOver(t, folder);

  assert.equal(again.build, build);
  assert.notEqual(changed.build, build);
  assert.notEqual(withPackage.build, changed.build);
});
