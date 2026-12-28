// @ts-check
// The page, and every file it loads: its own of public/, the packages' it is given under /vendor/. It names its files under
// the build's path, /b/<build>/…, the build being a fingerprint of them all: after an update of the viewer each has a new
// address, and no cache can serve an old one. A viewer has one build, that of the files that were there as it started.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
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
/** The bundle, its styles, and the scripts that they load. */
const fileViewsNames = ['file-views.js', 'file-views.css', 'mermaid.js', 'jszip.js', 'docx-preview.js', 'pako.js', 'utif.js', 'pdfjs/pdf.mjs', 'pdfjs/pdf.worker.mjs'];
/** One of pdf.js's decoders, which are in a folder of their own. */
const pdfDecoder = 'pdfjs/wasm/openjpeg.wasm';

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

/** A file that runs in the page. */
const runs = /\.(?:m?js|wasm)$/;

/** A page file under a build's path: /b/<build>/app.js is /app.js of that build. */
const buildPath = /^\/b\/([0-9a-f]{1,64})(\/.+)$/;

/**
 * @typedef {ReadonlyMap<string, { body: Buffer, tag: string }>} Held — files, by where each lies on the disk
 * @typedef {Awaited<ReturnType<typeof readPage>>} Page
 */

/** This viewer's: its page is as old as its code, and read once. @type {Promise<Page> | undefined} */
let ownPage;

/**
 * @param {import('../public/model/palettes.js').Palette} palette — the page's colours and tab icon
 * @param {string} [folder] - where the page's own files are, if it is another page than this viewer's
 */
export async function createPageFiles(palette, folder = publicDir) {
  const page = await (folder === publicDir ? (ownPage ??= readPage(folder)) : readPage(folder));
  const { held, build } = page;
  const html = htmlOf(page, palette);
  const fileIcons = createFileIcons();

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

  /**
   * @param {string} pathname
   * @param {ServerResponse} response
   * @param {string} cacheControl
   */
  async function serveFile(pathname, response, cacheControl) {
    const path = pageFile(folder, pathname);
    const file = path === undefined ? undefined : (held.get(path) ?? (await fileOfPackage(folder, path)));
    if (path === undefined || file === undefined) return refuse(response, 404, 'Not found');
    // Without the build path the browser asks every time (no-cache) but downloads the file again only when it has changed;
    // under a new build path the page's service worker asks whether the file it kept from the build before has. The tag
    // is of what the file holds, not of when it was written: an update of the viewer writes every file anew.
    if (hasAlready(response, file.tag)) {
      response.writeHead(304, { ETag: file.tag, 'Cache-Control': cacheControl }).end();
      return;
    }
    await sendBody(response, 200, { 'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream', 'Cache-Control': cacheControl, ETag: file.tag }, file.body);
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
        return sendBody(response, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, html);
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
 * A page as its files are now. An update puts others in their place while the viewer still runs, until it is started anew: it
 * goes on with these, some fifteen megabytes, and its page stays of one build.
 * @param {string} folder
 */
async function readPage(folder) {
  const held = await filesOfBuild(folder);
  const template = textOf(held, join(folder, 'index.html'));
  return { held, build: fingerprintOf(held), template, startModules: await modulesAtStart(held, { folder, template }) };
}

/**
 * The files that the page is put together of.
 * @param {string} folder
 * @returns {Promise<Held>}
 */
async function filesOfBuild(folder) {
  const own = (await readdir(folder, { recursive: true, withFileTypes: true })).flatMap((one) => (one.isFile() ? [join(one.parentPath, one.name)] : []));
  const paths = [...own, ...vendor.values(), ...(await fileViewsFiles()), ...editorModuleFiles(), fileIconsManifest].sort();
  const bodies = await Promise.all(paths.map((path) => readFile(path)));
  return new Map(bodies.map((body, at) => [paths[at] ?? '', { body, tag: tagOf(body) }]));
}

/** The file views, and what runs of all that they load as they go. */
async function fileViewsFiles() {
  const named = fileViewsNames.flatMap((name) => assetFile(name) ?? []);
  const decoder = assetFile(pdfDecoder);
  if (decoder === undefined) return named;
  const decoders = (await readdir(dirname(decoder))).filter((name) => runs.test(name));
  return [...named, ...decoders.map((name) => join(dirname(decoder), name))];
}

/**
 * What the page takes from a package only to draw it, read as it is asked for: an icon, a font, a map of characters. There are
 * thousands, and one that an update has put there since is drawn as well. What runs is held, or not given: of another version, it
 * may not run with the rest.
 * @param {string} folder — the page's own files: one that was not there as the viewer started is of another build
 * @param {string} path
 */
async function fileOfPackage(folder, path) {
  const body = path.startsWith(folder + sep) || runs.test(path) ? undefined : await readFile(path).catch(() => undefined);
  return body === undefined ? undefined : { body, tag: tagOf(body) };
}

/** The build: it changes whenever something in one of the files does, and the page's file URLs change with it. @param {Held} held */
function fingerprintOf(held) {
  const hash = createHash('sha256');
  for (const [path, { tag }] of held) hash.update(`${path}:${tag}\n`);
  return hash.digest('hex').slice(0, 12);
}

/**
 * The page itself, linking its files under the build's path.
 * @param {Page} page
 * @param {import('../public/model/palettes.js').Palette} palette
 */
function htmlOf({ build, template, startModules }, palette) {
  const assets = `/b/${build}`;
  // CodeMirror's modules, for the file panel's editor: the import map names each
  const editor = Object.entries(editorImports(assets)).map(([name, address]) => `,
        ${JSON.stringify(name)}: ${JSON.stringify(address)}`);
  const preloads = startModules.map((address) => `<link rel="modulepreload" href="${assets}${address}">`);
  const html = template
    .replaceAll('{{editorImports}}', editor.join(''))
    .replaceAll('{{modulePreloads}}', preloads.join('\n  '))
    .replaceAll('{{assets}}', assets)
    .replaceAll('{{palette}}', palette);
  return Buffer.from(html);
}

/** @param {Held} held @param {string} path */
function textOf(held, path) {
  const file = held.get(path);
  if (file === undefined) throw new Error(`The page has no file ${path}`);
  return file.body.toString('utf8');
}

/**
 * The file a page's address names, under the build path: a package's the page loads, or one of its own.
 * @param {string} folder
 * @param {string} pathname
 * @returns {string | undefined}
 */
function pageFile(folder, pathname) {
  const ofPackage = vendor.get(pathname) ?? lucideIconFile(pathname) ?? katexFontFile(pathname) ?? fileViewsFile(pathname) ?? editorFile(pathname);
  if (ofPackage !== undefined) return ofPackage;
  // a path outside the folder ("..") is not served
  const file = resolve(folder, `.${decodeURIComponent(pathname)}`);
  return file.startsWith(folder + sep) ? file : undefined;
}

/**
 * The modules the page loads at its start, besides app.js: those it imports outright, and theirs, over and over — by a
 * relative path, or by a name the page's import map gives. The page names them for the browser to ask for at once, not
 * a step at a time as each one's imports come to light: seven steps deep, a round trip each over a slow link, and after
 * an update of the viewer each file asked about again so (sw.js).
 * @param {Held} held
 * @param {{ folder: string, template: string }} page — template: index.html as it is there
 * @returns {Promise<string[]>} — their addresses under the build path: /view/session-view.js
 */
async function modulesAtStart(held, { folder, template }) {
  const named = importMapOf(template);
  const graph = await moduleGraph(['/app.js'], {
    read: async (address) => {
      const file = pageFile(folder, address);
      if (file === undefined) throw new Error(`The page imports ${address}, which is no file of the page's`);
      return textOf(held, file);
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
