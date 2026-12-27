// @ts-check
// The page, and every file it loads: its own of public/, the packages' it is given under /vendor/. It names its files under
// the build's path, /b/<build>/…, the build being a fingerprint of them all: after an update of the viewer each has a new
// address, and no cache can serve an old one.
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetFile } from 'file-views/server';
import { isRecord } from '../public/model/narrow.js';
import { editorImports, editorModuleFile, editorModuleFiles, editorModulesPrefix } from './editor-modules.js';
import { createFileIcons, fileIconAnswer, fileIconsManifest, fileIconsPrefix } from './file-icons.js';
import { hasAlready, refuse, sendBody, tagOf } from './http.js';
import { moduleGraph } from './module-graph.js';

/**
 * @typedef {import('./http.js').ServerResponse} ServerResponse
 * @typedef {Awaited<ReturnType<typeof createPageFiles>>} PageFiles
 */

const publicDir = fileURLToPath(new URL('../public', import.meta.url));

/**
 * Third-party modules for the browser: URL → ES build file. Node finds the path by its module resolution rules:
 * when installed as a package (npx, npm i -g), dependencies live one level up, not in our own node_modules.
 */
const vendor = new Map([
  ['/vendor/marked.js', fileURLToPath(import.meta.resolve('marked'))],
  ['/vendor/purify.js', fileURLToPath(import.meta.resolve('dompurify'))],
  ['/vendor/highlight.js', fileURLToPath(import.meta.resolve('@highlightjs/cdn-assets/es/highlight.min.js'))],
  // the ES module: the package's main file is the CommonJS one, which a browser cannot import from
  ['/vendor/xterm.js', fileURLToPath(import.meta.resolve('@xterm/xterm/lib/xterm.mjs'))],
  ['/vendor/xterm.css', fileURLToPath(import.meta.resolve('@xterm/xterm/css/xterm.css'))],
  // the icon picker's full choice of emoji: the picker, the database module it imports beside it, the emoji's data
  ['/vendor/emoji-picker/picker.js', fileURLToPath(import.meta.resolve('emoji-picker-element/picker.js'))],
  ['/vendor/emoji-picker/database.js', fileURLToPath(import.meta.resolve('emoji-picker-element/database.js'))],
  ['/vendor/emoji-picker/data.json', fileURLToPath(import.meta.resolve('emoji-picker-element-data/en/emojibase/data.json'))],
  // Lucide's icons for a workspace's: the sprite they are drawn from, the words they are found by
  ['/vendor/lucide/sprite.svg', fileURLToPath(import.meta.resolve('lucide-static/sprite.svg'))],
  ['/vendor/lucide/tags.json', fileURLToPath(import.meta.resolve('lucide-static/tags.json'))],
  // KaTeX, for the formulas in answers (public/view/markdown.js: typesetMath): its module and its styles, the fonts they
  // name beside them below
  ['/vendor/katex/katex.js', fileURLToPath(import.meta.resolve('katex/dist/katex.mjs'))],
  ['/vendor/katex/katex.css', fileURLToPath(import.meta.resolve('katex/dist/katex.min.css'))],
]);

/** KaTeX's fonts, as its styles name them: fonts/<name> beside the styles. */
const katexFontAddress = /^\/vendor\/katex\/fonts\/(KaTeX_[\w-]+\.(?:woff2|woff|ttf))$/;
const katexFonts = join(dirname(fileURLToPath(import.meta.resolve('katex/dist/katex.min.css'))), 'fonts');

/**
 * @param {string} pathname
 * @returns {string | undefined}
 */
function katexFontFile(pathname) {
  const name = katexFontAddress.exec(pathname)?.[1];
  return name === undefined ? undefined : join(katexFonts, name);
}

/** Lucide's icons one by one: the page asks for those it draws (public/view/lucide.js), not for the whole sprite. */
const lucideIconAddress = /^\/vendor\/lucide\/icons\/([a-z0-9-]+)\.svg$/;
const lucideIcons = join(dirname(fileURLToPath(import.meta.resolve('lucide-static/sprite.svg'))), 'icons');

/**
 * @param {string} pathname
 * @returns {string | undefined}
 */
function lucideIconFile(pathname) {
  const name = lucideIconAddress.exec(pathname)?.[1];
  return name === undefined ? undefined : join(lucideIcons, `${name}.svg`);
}

/** The file panel's views (file-views): the bundle, its styles, and what they load as they go — pdf.js, mermaid. */
const fileViewsPrefix = '/vendor/file-views/';

/**
 * @param {string} pathname
 * @returns {string | undefined}
 */
function fileViewsFile(pathname) {
  return pathname.startsWith(fileViewsPrefix) ? assetFile(decodeURIComponent(pathname.slice(fileViewsPrefix.length))) : undefined;
}

/**
 * @param {string} pathname
 * @returns {string | undefined}
 */
function editorFile(pathname) {
  return pathname.startsWith(editorModulesPrefix) ? editorModuleFile(decodeURIComponent(pathname.slice(editorModulesPrefix.length))) : undefined;
}

/** @type {Readonly<Record<string, string>>} */
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  // compiled as it streams in only with its own type: pdf.js's decoders
  '.wasm': 'application/wasm',
};

/** A page file under a build's path: /b/<build>/app.js is /app.js of that build. */
const buildPath = /^\/b\/([0-9a-f]{1,64})(\/.+)$/;

/**
 * @param {import('../public/model/palettes.js').Palette} palette — the page's colours and tab icon
 */
export async function createPageFiles(palette) {
  const build = await pageBuild();
  const startModules = await modulesAtStart();
  const fileIcons = createFileIcons();

  /** The page, linking its files under the build's path. */
  async function page() {
    const assets = `/b/${build}`;
    // CodeMirror's modules, for the file panel's editor: the import map names each
    const editor = Object.entries(editorImports(assets)).map(([name, address]) => `,
        ${JSON.stringify(name)}: ${JSON.stringify(address)}`);
    const preloads = startModules.map((address) => `<link rel="modulepreload" href="${assets}${address}">`);
    const template = await readFile(join(publicDir, 'index.html'), 'utf8');
    return template
      .replaceAll('{{editorImports}}', editor.join(''))
      .replaceAll('{{modulePreloads}}', preloads.join('\n  '))
      .replaceAll('{{assets}}', assets)
      .replaceAll('{{palette}}', palette);
  }

  /**
   * The icon theme's choices, or one of its icons.
   * @param {string} rest — the address past the prefix
   * @param {ServerResponse} response
   * @param {string} cacheControl
   */
  async function serveFileIcon(rest, response, cacheControl) {
    const answer = await fileIconAnswer(fileIcons, decodeURIComponent(rest));
    if (answer === undefined) return refuse(response, 404, 'Not found');
    if (answer.kind === 'theme') return sendBody(response, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cacheControl }, Buffer.from(answer.json));
    return sendBody(response, 200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': cacheControl, 'X-Content-Type-Options': 'nosniff' }, await readFile(answer.file));
  }

  return {
    /** An open page compares it with the build it was loaded from, and offers to reload after an update. */
    build,
    /**
     * Under its build's path a file never changes and may be kept; asked for without one, it is asked about again each time.
     * Another build's are not here: one of these in the place of one of those would be kept among them, and a page still open
     * from before an update, or come from the browser's store, be put together of two builds.
     * @param {string} pathname
     * @param {ServerResponse} response
     */
    async serve(pathname, response) {
      if (pathname === '/' || pathname === '/index.html') {
        return sendBody(response, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, Buffer.from(await page()));
      }
      const [, asked, built] = buildPath.exec(pathname) ?? [];
      if (asked !== undefined && asked !== build) {
        response.setHeader('Cache-Control', 'no-store');
        return refuse(response, 404, 'Of another build than the viewer has: open the page anew');
      }
      const file = built ?? pathname;
      const cacheControl = built === undefined ? 'no-cache' : 'private, max-age=31536000, immutable';
      if (file.startsWith(fileIconsPrefix)) return serveFileIcon(file.slice(fileIconsPrefix.length), response, cacheControl);
      return serveFile(file, response, cacheControl);
    },
  };
}

/**
 * @param {string} pathname
 * @param {ServerResponse} response
 * @param {string} cacheControl
 */
async function serveFile(pathname, response, cacheControl) {
  const file = pageFile(pathname === '/' ? '/index.html' : pathname);
  const info = file === undefined ? undefined : await stat(file).catch(() => undefined);
  if (file === undefined || info === undefined || !info.isFile()) return refuse(response, 404, 'Not found');
  // Without the build path the browser asks every time (no-cache) but downloads the file again only when it has changed;
  // under a new build path the page's service worker asks whether the file it kept from the build before has. The tag
  // is of what the file holds, not of when it was written: an update of the viewer writes every file anew.
  const body = await readFile(file);
  const tag = tagOf(body);
  if (hasAlready(response, tag)) {
    response.writeHead(304, { ETag: tag, 'Cache-Control': cacheControl }).end();
    return;
  }
  const headers = { 'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream', 'Cache-Control': cacheControl, ETag: tag };
  await sendBody(response, 200, headers, body);
}

/**
 * The file a page's address names, under the build path: a package's the page loads, or one of public/.
 * @param {string} pathname
 * @returns {string | undefined}
 */
function pageFile(pathname) {
  const ofPackage = vendor.get(pathname) ?? lucideIconFile(pathname) ?? katexFontFile(pathname) ?? fileViewsFile(pathname) ?? editorFile(pathname);
  return ofPackage ?? publicFile(pathname);
}

/**
 * A file from public/; a path outside it ("..") is not served.
 * @param {string} pathname
 * @returns {string | undefined}
 */
function publicFile(pathname) {
  const file = resolve(publicDir, `.${decodeURIComponent(pathname)}`);
  return file.startsWith(publicDir + sep) ? file : undefined;
}

/**
 * A fingerprint of the page files: it changes whenever one of them changes, and the page's file URLs change with it.
 * @returns {Promise<string>}
 */
async function pageBuild() {
  const names = await readdir(publicDir, { recursive: true });
  const views = ['file-views.js', 'file-views.css'].flatMap((name) => assetFile(name) ?? []);
  const files = [...names.map((name) => join(publicDir, name)), ...vendor.values(), ...views, ...editorModuleFiles(), fileIconsManifest].sort();
  const hash = createHash('sha256');
  for (const file of files) {
    const info = await stat(file).catch(() => undefined);
    if (info?.isFile()) hash.update(`${file}:${info.size}:${info.mtimeMs}\n`);
  }
  return hash.digest('hex').slice(0, 12);
}

/**
 * The modules the page loads at its start, besides app.js: those it imports outright, and theirs, over and over — by a
 * relative path, or by a name the page's import map gives. The page names them for the browser to ask for at once, not
 * a step at a time as each one's imports come to light: seven steps deep, a round trip each over a slow link, and after
 * an update of the viewer each file asked about again so (sw.js).
 * @returns {Promise<string[]>} — their addresses under the build path: /view/session-view.js
 */
async function modulesAtStart() {
  const template = await readFile(join(publicDir, 'index.html'), 'utf8');
  const named = importMapOf(template);
  const graph = await moduleGraph(['/app.js'], {
    read: (address) => {
      const file = pageFile(address);
      if (file === undefined) throw new Error(`The page imports ${address}, which is no file of the page's`);
      return readFile(file, 'utf8');
    },
    follow: (specifier, importer) => (specifier.startsWith('.') ? new URL(specifier, `http://page${importer}`).pathname : named.get(specifier)),
  });
  return [...graph.keys()].filter((address) => address !== '/app.js');
}

/**
 * The names the page's import map gives modules — those of index.html, the build path left out — by name.
 * @param {string} template — index.html as it is in public/
 * @returns {Map<string, string>}
 */
function importMapOf(template) {
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(template)?.[1];
  if (map === undefined) throw new Error('index.html has no import map');
  /** @type {unknown} */
  const parsed = JSON.parse(map.replaceAll('{{editorImports}}', '').replaceAll('{{assets}}', ''));
  if (!isRecord(parsed) || !isRecord(parsed.imports)) throw new Error("index.html's import map names no imports");
  return new Map(Object.entries(parsed.imports).flatMap(([name, address]) => (typeof address === 'string' ? [[name, address]] : [])));
}
