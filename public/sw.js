// @ts-check
// The service worker: the page opens even when the viewer is not reachable — the computer is off, a proxy in front of
// it answers with an error, there is no network. The page itself keeps the sessions to read (offline-store.js); here
// the page's own files are kept:
//   the page        — from the network, the copy saved last time when the network fails or the viewer is not there;
//   /b/<build>/...  — the page's files, never changing under one build: from the copy once saved;
//   images, whole entries of a transcript, uploaded files — never changing either: kept as they are fetched.
// Requests to the viewer's API go to the network as they are: the page tells offline from their failures. So does any
// other page opened — a download, VS Code in a tab of its own.
//
// All that the viewer answers has its word on it, the build it serves (X-Viewer-Build), and nothing is kept or given back
// without: once its session is over, a login in front of the viewer answers with a page of its own whatever is asked for. A
// file of the page's takes the word of the very build in its address: a page put together of two would not run.

if (!(self instanceof ServiceWorkerGlobalScope)) throw new Error('sw.js runs as a service worker only');
const worker = self;

const pageCache = 'viewer-page';
const filesCache = 'viewer-files';
const dataCache = 'viewer-data';
/** A page file's address starts with its build: /b/<build>/app.js. */
const buildPrefix = /^\/b\/([0-9a-f]+)\//;
/** Where the viewer serves the page. */
const pagePaths = new Set(['/', '/index.html']);
/**
 * The page waits this long for the viewer before it opens the saved copy — over a slow link it would show nothing all
 * that while. The copy opens with its own build's files, kept with it.
 */
const pageTimeoutMs = 3000;
/** Images and entries kept at most; the ones kept longest go first. */
const dataLimit = 400;

worker.oninstall = () => {
  void worker.skipWaiting();
};

worker.onactivate = (/** @type {ExtendableEvent} */ event) => {
  event.waitUntil(worker.clients.claim());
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

/**
 * The page from the viewer; when it does not answer, the copy saved the last time it did.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function openPage(request) {
  const response = await Promise.race([fetch(request).catch(() => undefined), delay(pageTimeoutMs)]);
  const pages = await openStore(pageCache);
  if (response === undefined) return (await pages.find('/')) ?? new Response('The viewer is not reachable, and no copy of the page is saved yet.', { status: 503 });
  if (response.ok && (response.headers.get('Content-Type') ?? '').startsWith('text/html')) {
    const html = await response.clone().text();
    const before = await pages.find('/');
    await pages.keep('/', new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
    await dropOtherBuilds(buildOf(html), before === undefined ? undefined : buildOf(await before.text()));
    return response;
  }
  // A proxy in front of the viewer answers for it while it is off (502, 503, 530…): the saved copy instead.
  if (response.status >= 500) return (await pages.find('/')) ?? response;
  return response;
}

/**
 * Only the files of the page's current build are kept, and of the build before it until the next update: the page of
 * a new build takes from those its files that have not changed (fileOfBuild). Older builds' are not asked for again.
 * @param {string | undefined} build — the page's now
 * @param {string | undefined} before — the page's saved before it
 */
async function dropOtherBuilds(build, before) {
  if (build === undefined) return;
  const files = await openStore(filesCache);
  for (const address of await files.addresses()) {
    const of = buildPrefix.exec(address)?.[1];
    if (of !== build && of !== before) await files.drop(address);
  }
}

/**
 * The build a page names in its files' paths: /b/<build>/.
 * @param {string} html
 * @returns {string | undefined}
 */
function buildOf(html) {
  return /\/b\/([0-9a-f]+)\//.exec(html)?.[1];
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
  const { file, isNew } = await fileOfBuild(files, address);
  if (isNew) event.waitUntil(files.keep(address, file.clone()));
  return file;
}

/**
 * A file of the page's build: the copy kept; else — the viewer updated, the file's address new — the same file kept from
 * the build before, if the viewer says it has not changed: asked by its tag, the answer is empty, where a phone over a
 * slow link would load the page's every file anew after every update; else what comes from the network.
 * @param {Store} files
 * @param {string} address
 * @returns {Promise<{ file: Response, isNew: boolean }>} — isNew: it is the file of that build, and is not kept yet
 */
async function fileOfBuild(files, address) {
  const build = buildPrefix.exec(address)?.[1] ?? '';
  const kept = await files.find(address);
  if (kept !== undefined && wordOn(kept) === build) return { file: kept, isNew: false };
  const same = kept !== undefined && wordOn(kept) !== null ? kept : await keptOfAnotherBuild(files, address);
  const tag = same?.headers.get('ETag') ?? null;
  const response = await fetch(address, tag === null ? {} : { headers: { 'If-None-Match': tag } });
  if (wordOn(response) !== build) return { file: response, isNew: false };
  if (same === undefined || response.status !== 304) return { file: response, isNew: response.ok };
  // a response of its own: the kept one's address would be the module's, its imports read from the build before
  const headers = new Headers(same.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  headers.set('X-Viewer-Build', build);
  return { file: new Response(await same.blob(), { headers }), isNew: true };
}

/**
 * The same file of another build, kept.
 * @param {Store} files
 * @param {string} address
 * @returns {Promise<Response | undefined>}
 */
async function keptOfAnotherBuild(files, address) {
  const path = address.replace(buildPrefix, '/');
  for (const other of await files.addresses()) {
    if (other === address || other.replace(buildPrefix, '/') !== path) continue;
    const kept = await files.find(other);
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
