// @ts-check
// The service worker: the page opens even when the viewer is not reachable — the computer is off, a proxy in front of
// it answers with an error, there is no network. The page itself keeps the sessions to read (offline-store.js); here
// the page's own files are kept:
//   the page        — from the network, the copy kept when the network fails or the viewer is not there: a whole page, with
//                     all the files it starts with (keepPage);
//   /b/<build>/...  — the page's files, never changing under one build: from the copy once saved;
//   images, whole entries of a transcript, uploaded files — never changing either: kept as they are fetched.
// Requests to the viewer's API go to the network as they are: the page tells offline from their failures. So does any
// other page opened — a download, VS Code in a tab of its own.
//
// All that the viewer answers has its word on it, the build it serves (X-Viewer-Build), and nothing is kept or given back
// without: once its session is over, a login in front of the viewer answers with a page of its own whatever is asked for. A
// file of the page's takes the word of the very build in its address: a page put together of two would not run.

if (!(self instanceof ServiceWorkerGlobalScope)) throw new Error('sw.js runs as a service worker only');
/** @type {ServiceWorkerGlobalScope} */
const worker = self;

const pageCache = 'viewer-page';
const filesCache = 'viewer-files';
const dataCache = 'viewer-data';
/** A page file's address starts with its build: /b/<build>/app.js. */
const buildPrefix = /^\/b\/[0-9a-f]+\//;
/** Where the viewer serves the page. */
const pagePaths = new Set(['/', '/index.html']);
/**
 * The page waits this long for the viewer before it opens the saved copy — over a slow link it would show nothing all
 * that while. The copy opens with its own build's files, kept with it.
 */
const pageTimeoutMs = 3000;
/** So many files at once are brought for a page that is kept: what its reader does meanwhile is not to wait behind them all. */
const broughtAtOnce = 4;
/** Images and entries kept at most; the ones kept longest go first. */
const dataLimit = 400;

worker.oninstall = () => {
  void worker.skipWaiting();
};

worker.onactivate = (/** @type {ExtendableEvent} */ event) => {
  event.waitUntil(worker.clients.claim());
  // not waited for, as the page's requests wait for this event. The page of the first visit came before the worker, and one of
  // an older build asks it for nothing
  void keepOneMore();
};

worker.onfetch = (/** @type {FetchEvent} */ event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== worker.location.origin) return;
  if (request.mode === 'navigate') {
    // only the page itself: a download answered here, Safari on iOS saved as a page — README.md as README.md.html; VS
    // Code's page, opened in a tab of its own, was kept as the page's copy
    if (pagePaths.has(url.pathname)) event.respondWith(openPage(request));
  } else if (url.pathname.startsWith('/b/')) event.respondWith(pageFile(event, url));
  else if (url.pathname === '/api/image' || url.pathname === '/api/entry' || url.pathname.startsWith('/api/upload/')) event.respondWith(unchanging(event));
};

// a page that runs asks for it, once the viewer has told its build (offline-store.js)
worker.onmessage = (/** @type {ExtendableMessageEvent} */ event) => {
  if (event.data === 'keep the page') event.waitUntil(keepOneMore());
};

/** The page asked for last to be kept: several may be open, and ask at once. */
let keeping = Promise.resolve();

/** One after another: the one before may have brought all that is asked for. */
function keepOneMore() {
  keeping = keeping.then(keepPage).catch(() => undefined);
  return keeping;
}

/**
 * The page from the viewer; when it does not answer, or not in a while, the copy kept.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function openPage(request) {
  const coming = fetch(request).catch(() => undefined);
  const inTime = await Promise.race([coming, delay(pageTimeoutMs)]);
  // a proxy in front of the viewer answers for it while it is off: 502, 503, 530…
  if (inTime !== undefined && inTime.status < 500) return inTime;
  const kept = await (await openStore(pageCache)).find('/');
  return kept ?? (await coming) ?? new Response('The viewer is not reachable, and no copy of the page is saved yet.', { status: 503 });
}

/**
 * Keeps the page as the viewer serves it now: whole, or not at all. The files it names come first, those it starts with, and
 * then itself: until they are all here, or if one does not come, the page kept before stays, with its own. Its files stay
 * after that as well, until the next update: a page may be open with them, and those of the new build that have not changed
 * are taken from them (fileOfBuild). Those of older builds go.
 */
async function keepPage() {
  const response = await fetch('/', { cache: 'no-store' });
  const build = wordOn(response);
  if (!response.ok || build === null) return;
  const html = await response.text();
  const named = [...html.matchAll(/(?:href|src)="(\/b\/[^"]+)"/g)].flatMap(([, address]) => address ?? []);
  const files = await openStore(filesCache);
  if (!(await bringAll(files, named))) return;
  const pages = await openStore(pageCache);
  const before = buildOf((await (await pages.find('/'))?.text()) ?? '');
  const isKept = await pages.keep('/', new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Viewer-Build': build } }));
  if (!isKept || before === build) return;
  for (const address of await files.addresses()) if (![build, before].includes(buildOf(address))) await files.drop(address);
}

/**
 * @param {Store} files
 * @param {readonly string[]} addresses
 * @returns {Promise<boolean>} — whether they are all kept now, each the file it is to be
 */
async function bringAll(files, addresses) {
  const waiting = [...addresses];
  let isWhole = true;
  const bring = async () => {
    for (let address = waiting.shift(); address !== undefined && isWhole; address = waiting.shift()) {
      const { file, state } = await fileOfBuild(files, address);
      if (state === 'foreign' || (state === 'new' && !(await files.keep(address, file)))) isWhole = false;
    }
  };
  await Promise.all(Array.from({ length: broughtAtOnce }, bring));
  return isWhole;
}

/**
 * The build in the address of a file, or in those that a page names: /b/<build>/.
 * @param {string} text
 * @returns {string | undefined}
 */
function buildOf(text) {
  return /\/b\/([0-9a-f]+)\//.exec(text)?.[1];
}

/**
 * A file the page asks for: it waits for the file alone, not for its being kept.
 * @param {FetchEvent} event
 * @param {URL} url
 * @returns {Promise<Response>}
 */
async function pageFile(event, url) {
  const files = await openStore(filesCache);
  const address = url.pathname + url.search;
  const { file, state } = await fileOfBuild(files, address);
  if (state === 'new') event.waitUntil(files.keep(address, file.clone()));
  // another build's would run among the page's own
  return isOfAnother(file, buildOf(address)) ? Response.error() : file;
}

/**
 * A file of the page's build: the copy kept; else — the viewer updated, the file's address new — the same file kept from
 * the build before, if the viewer says it has not changed: asked by its tag, the answer is empty, where a phone over a
 * slow link would load the page's every file anew after every update; else what comes from the network.
 * @param {Store} files
 * @param {string} address
 * @returns {Promise<{ file: Response, state: 'kept' | 'new' | 'foreign' }>} — new: the file, not kept yet; foreign: not the
 *   file, but what came in its place, a refusal or a login's page
 */
async function fileOfBuild(files, address) {
  const build = buildOf(address);
  const kept = await files.find(address);
  if (kept !== undefined && wordOn(kept) === build) return { file: kept, state: 'kept' };
  const same = kept !== undefined && wordOn(kept) !== null ? kept : await keptOfAnotherBuild(files, address);
  const tag = same?.headers.get('ETag') ?? null;
  const response = await fetchOfBuild(address, build, tag === null ? {} : { headers: { 'If-None-Match': tag } });
  if (build === undefined || wordOn(response) !== build) return { file: response, state: 'foreign' };
  if (same === undefined || response.status !== 304) return { file: response, state: response.ok ? 'new' : 'foreign' };
  // a response of its own: the kept one's address would be the module's, its imports read from the build before
  const headers = new Headers(same.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  headers.set('X-Viewer-Build', build);
  return { file: new Response(same.body, { headers }), state: 'new' };
}

/**
 * What comes for a file: from the browser's own cache too, unless that has another build's there. An older viewer, put back for
 * a while, leaves such files in it for a year (isOfAnother); and once this build is back, its files have the addresses they had.
 * @param {string} address
 * @param {string | undefined} build
 * @param {RequestInit} asked
 */
async function fetchOfBuild(address, build, asked) {
  const response = await fetch(address, asked);
  return isOfAnother(response, build) ? fetch(address, { ...asked, cache: 'reload' }) : response;
}

/** The builds that files are kept of, or may be by now. @type {Promise<Set<string>> | undefined} */
let buildsKept;

/**
 * The same file of another build, kept. All that is kept is listed for it once, which takes Safari tens of milliseconds, and
 * a page has hundreds of files.
 * @param {Store} files
 * @param {string} address
 * @returns {Promise<Response | undefined>}
 */
async function keptOfAnotherBuild(files, address) {
  buildsKept ??= files.addresses().then((all) => new Set(all.flatMap((one) => buildOf(one) ?? [])));
  const builds = await buildsKept;
  // the next build is to take from this one
  const own = buildOf(address);
  if (own !== undefined) builds.add(own);
  for (const build of builds) {
    const kept = build === own ? undefined : await files.find(address.replace(buildPrefix, `/b/${build}/`));
    if (kept !== undefined && wordOn(kept) !== null) return kept;
  }
  return undefined;
}

/**
 * What never changes at its address: the kept copy, or the network's, kept for next time.
 * @param {FetchEvent} event
 * @returns {Promise<Response>}
 */
async function unchanging(event) {
  const data = await openStore(dataCache);
  const { url } = event.request;
  const kept = await data.find(url);
  if (kept !== undefined && wordOn(kept) !== null) return kept;
  const response = await fetch(event.request);
  if (response.ok && wordOn(response) !== null) event.waitUntil(data.keep(url, response.clone()).then(() => trim(data, dataLimit)));
  return response;
}

/**
 * @param {Store} store
 * @param {number} limit
 */
async function trim(store, limit) {
  const addresses = await store.addresses();
  for (const address of addresses.slice(0, Math.max(addresses.length - limit, 0))) await store.drop(address);
}

/**
 * The build of the viewer that answered; null: something else did in its place.
 * @param {Response} response
 */
function wordOn(response) {
  return response.headers.get('X-Viewer-Build');
}

/**
 * Whether it is a file, and another build's than was asked for: an older viewer gives its own, whatever build the address names.
 * @param {Response} response
 * @param {string | undefined} build
 */
function isOfAnother(response, build) {
  const word = wordOn(response);
  return response.ok && word !== null && word !== build;
}

/**
 * One of the browser's caches, as far as it can be had: where it is full, or the browser forbids it, nothing is found there
 * and nothing is kept, and the page goes by the network.
 * @typedef {Awaited<ReturnType<typeof openStore>>} Store
 * @param {string} name
 */
async function openStore(name) {
  const cache = await caches.open(name).catch(() => undefined);
  return {
    /** @param {string} address @returns {Promise<Response | undefined>} */
    find: async (address) => cache?.match(address).catch(() => undefined),
    /** @param {string} address @param {Response} response @returns {Promise<boolean>} — whether it is kept */
    keep: async (address, response) => cache?.put(address, response).then(() => true, () => false) ?? false,
    /** @param {string} address */
    drop: async (address) => cache?.delete(address).catch(() => false),
    /** Those kept longest first. @returns {Promise<string[]>} */
    addresses: async () => {
      const requests = (await cache?.keys().catch(() => undefined)) ?? [];
      return requests.map((request) => new URL(request.url)).map(({ pathname, search }) => pathname + search);
    },
  };
}

/**
 * @param {number} ms
 * @returns {Promise<undefined>}
 */
function delay(ms) {
  return new Promise((resolve) => setTimeout(() => resolve(undefined), ms));
}
