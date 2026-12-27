import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://viewer.example';

/**
 * @typedef {{ method: string, url: string, mode: string }} AskedRequest
 * @typedef {{ waitUntil: (work: Promise<unknown>) => void }} Lasting
 * @typedef {Lasting & { request: AskedRequest, respondWith: (answer: Promise<Response>) => void }} FetchEvent
 * @typedef {Lasting & { data: unknown }} MessageEvent
 *
 * @typedef {object} Answered What is answered at an address, or kept of it.
 * @property {string} body
 * @property {string} [tag]
 * @property {string} [type]
 * @property {string} [by] The build of the viewer that answers; none: something else does in its place, a login.
 * @property {number} [status]
 *
 * @typedef {object} World
 * @property {Readonly<Record<string, Answered | (() => Promise<Answered>)>>} [viewer] What is at each address, by its path.
 * @property {Readonly<Record<string, Readonly<Record<string, Answered>>>>} [held] What the browser's caches hold, by the cache's name and the path.
 * @property {boolean} [isFull] The browser stores nothing more.
 * @property {boolean} [isForbidden] The browser lets the worker have no cache at all.
 * @property {boolean} [isSlow] Whatever is waited for a while for has not come by then.
 */

/** What a service worker runs in, as much of it as sw.js asks for. */
class ServiceWorkerGlobalScope {
  location = new URL(`${origin}/sw.js`);
  /** @type {((event: FetchEvent) => void) | undefined} */
  onfetch = undefined;
  /** @type {((event: MessageEvent) => void) | undefined} */
  onmessage = undefined;
}

/** @param {Answered} answered */
function responseOf({ body, tag, type = 'text/javascript', by, status = 200 }) {
  const headers = new Headers({ 'Content-Type': type });
  if (tag !== undefined) headers.set('ETag', tag);
  if (by !== undefined) headers.set('X-Viewer-Build', by);
  return new Response(body, { status, headers });
}

/** @param {string | { url: string }} request */
const pathOf = (request) => {
  const { pathname, search } = new URL(typeof request === 'string' ? request : request.url, origin);
  return pathname + search;
};

/** The browser's caches, as much of them as sw.js asks for. @param {World} world */
function cachesOf({ held = {}, isFull = false, isForbidden = false }) {
  /** @type {Map<string, Map<string, Response>>} */
  const stores = new Map(Object.entries(held).map(([name, kept]) => [name, new Map(Object.entries(kept).map(([path, answered]) => [path, responseOf(answered)]))]));
  /** @param {string} name */
  const storeOf = (name) => {
    /** @type {Map<string, Response>} */
    const store = stores.get(name) ?? new Map();
    stores.set(name, store);
    return store;
  };
  return {
    caches: {
      /** @param {string} name */
      open: async (name) => {
        if (isForbidden) throw new DOMException('The operation is insecure.', 'SecurityError');
        const store = storeOf(name);
        return {
          /** @param {string | { url: string }} request */
          match: async (request) => store.get(pathOf(request))?.clone(),
          /** @param {string | { url: string }} request @param {Response} response */
          put: async (request, response) => {
            if (isFull) throw new DOMException('Quota exceeded.', 'QuotaExceededError');
            // as a browser keeps it: apart from the one that was given, whose body may be gone
            store.set(pathOf(request), new Response(await response.arrayBuffer(), response));
          },
          keys: async () => [...store.keys()].map((path) => ({ url: `${origin}${path}` })),
          /** @param {string | { url: string }} request */
          delete: async (request) => store.delete(pathOf(request)),
        };
      },
    },
    /** What a cache holds, by path, and by whose word. @param {string} name */
    held: (name) => [...storeOf(name)].map(([path, response]) => `${path} by ${response.headers.get('X-Viewer-Build') ?? 'nobody'}`).sort(),
  };
}

/** The page's service worker, running in this world. @param {World} world */
function startWorker(world) {
  const { viewer = {}, isSlow = false } = world;
  /** @type {string[]} */
  const asked = [];
  const kept = cachesOf(world);
  const worker = new ServiceWorkerGlobalScope();
  vm.runInContext(
    source,
    vm.createContext({
      self: worker,
      ServiceWorkerGlobalScope,
      URL,
      Response,
      Headers,
      /** @param {string | { url: string }} input @param {{ headers?: Record<string, string> }} [init] */
      fetch: async (input, init) => {
        const path = pathOf(input);
        const tag = init?.headers?.['If-None-Match'];
        asked.push(tag === undefined ? path : `${path} if not ${tag}`);
        const there = viewer[path];
        const answered = typeof there === 'function' ? await there() : (there ?? { body: 'Not found', status: 404, type: 'text/plain' });
        if (tag === undefined || tag !== answered.tag) return responseOf(answered);
        return new Response(null, { status: 304, headers: { ETag: tag, ...(answered.by === undefined ? {} : { 'X-Viewer-Build': answered.by }) } });
      },
      caches: kept.caches,
      setTimeout: (/** @type {() => void} */ due) => (isSlow ? setImmediate(due) : 0),
    }),
  );
  /** @type {Promise<unknown>[]} */
  const lasting = [];
  const waitUntil = (/** @type {Promise<unknown>} */ work) => void lasting.push(work);
  return {
    asked,
    held: kept.held,
    /**
     * The worker's answer to a request, if it gives one, all that it does meanwhile done.
     * @param {string} path @param {string} [mode]
     * @returns {Promise<{ status: number, body: string } | undefined>}
     */
    async ask(path, mode = 'cors') {
      /** @type {Promise<Response> | undefined} */
      let answer;
      worker.onfetch?.({ request: { method: 'GET', url: `${origin}${path}`, mode }, respondWith: (given) => void (answer = given), waitUntil });
      const response = await answer;
      const told = response === undefined ? undefined : { status: response.status, body: await response.text() };
      await Promise.all(lasting);
      return told;
    },
    /** What a page tells the worker, done. @param {unknown} data */
    async tell(data) {
      worker.onmessage?.({ data, waitUntil });
      await Promise.all(lasting);
    },
  };
}

test('serviceWorker_Should_AnswerThePageItself_AndLeaveADownloadOrVsCodeOpenedAsAPageToTheNetwork', async () => {
  const addresses = ['/', '/index.html', '/api/file/download?path=%2Fhome%2Fana%2Fnotes.md', '/api/folder/download?path=%2Fhome%2Fana%2Fatlas', '/vscode/?folder=%2Fhome%2Fana%2Fatlas'];
  const answered = [];
  for (const address of addresses) {
    const { ask } = startWorker({});
    answered.push([address, (await ask(address, 'navigate')) !== undefined]);
  }

  assert.deepEqual(answered, [
    ['/', true],
    ['/index.html', true],
    ['/api/file/download?path=%2Fhome%2Fana%2Fnotes.md', false],
    ['/api/folder/download?path=%2Fhome%2Fana%2Fatlas', false],
    ['/vscode/?folder=%2Fhome%2Fana%2Fatlas', false],
  ]);
});

// After an update of the viewer the page's files have new addresses, most of them unchanged: one the build before kept
// is the kept one — the viewer only asked whether it changed, by its tag — and one that changed comes anew; each kept
// under its new address, and not asked about again
test('serviceWorker_Should_TakeAFileOfANewBuildFromTheBuildBefore_WhenTheViewerSaysItHasNotChanged', async () => {
  const { ask, asked, held } = startWorker({
    viewer: {
      '/b/c0ffee/view/feed.js': { body: 'export const feed = 1;', tag: '"feed 1"', by: 'c0ffee' },
      '/b/c0ffee/view/list.js': { body: 'export const list = 2;', tag: '"list 2"', by: 'c0ffee' },
    },
    held: {
      'viewer-files': {
        '/b/beef01/view/feed.js': { body: 'export const feed = 1;', tag: '"feed 1"', by: 'beef01' },
        '/b/beef01/view/list.js': { body: 'export const list = 1;', tag: '"list 1"', by: 'beef01' },
      },
    },
  });
  const both = async () => [(await ask('/b/c0ffee/view/feed.js'))?.body, (await ask('/b/c0ffee/view/list.js'))?.body];

  const bodies = [await both(), await both()];

  assert.deepEqual(
    { asked, bodies, held: held('viewer-files') },
    {
      asked: ['/b/c0ffee/view/feed.js if not "feed 1"', '/b/c0ffee/view/list.js if not "list 1"'],
      bodies: Array(2).fill(['export const feed = 1;', 'export const list = 2;']),
      held: ['/b/beef01/view/feed.js by beef01', '/b/beef01/view/list.js by beef01', '/b/c0ffee/view/feed.js by c0ffee', '/b/c0ffee/view/list.js by c0ffee'],
    },
  );
});

// A viewer before this one answered so for any build with what it had, and what it answered is in the browser still
test('A file by the word of another build than its address names is not kept, and one kept so is asked for anew', async () => {
  const feed = '/b/beef01/view/feed.js';
  const fromAnother = startWorker({ viewer: { [feed]: { body: 'export const feed = 2;', tag: '"feed 2"', by: 'c0ffee' } } });
  await fromAnother.ask(feed);

  const mended = startWorker({
    viewer: { [feed]: { body: 'export const feed = 1;', tag: '"feed 1"', by: 'beef01' } },
    held: { 'viewer-files': { [feed]: { body: 'export const feed = 2;', tag: '"feed 2"', by: 'c0ffee' } } },
  });
  const answer = await mended.ask(feed);

  assert.deepEqual([fromAnother.held('viewer-files'), answer?.body, mended.held('viewer-files')], [[], 'export const feed = 1;', [`${feed} by beef01`]]);
});

// The session of a login in front of the viewer is over, and it answers with its own page, well, whatever is asked for
test("A login's page in the place of a file, an entry or an image is not kept, and one kept so is asked for anew", async () => {
  const login = { body: '<h1>Sign in</h1>', type: 'text/html', tag: '"login"' };
  const addresses = { 'viewer-files': '/b/c0ffee/view/feed.js', 'viewer-data': '/api/entry?session=1&entry=2' };
  for (const [name, address] of Object.entries(addresses)) {
    const signedOut = startWorker({ viewer: { [address]: login } });
    const inItsPlace = await signedOut.ask(address);
    const signedIn = startWorker({ viewer: { [address]: { body: 'as it is', by: 'c0ffee' } }, held: { [name]: { [address]: login } } });
    const itself = await signedIn.ask(address);

    assert.deepEqual([inItsPlace?.body, signedOut.held(name), itself?.body, signedIn.held(name)], ['<h1>Sign in</h1>', [], 'as it is', [`${address} by c0ffee`]], address);
  }
});

test('What the viewer answers comes to the page though the browser can store nothing', async () => {
  const viewer = { '/': { body: '<html>', type: 'text/html', by: 'c0ffee' }, '/b/c0ffee/app.js': { body: 'export {};', by: 'c0ffee' }, '/api/image?id=1': { body: 'a picture', by: 'c0ffee' } };
  for (const hindered of [{ isFull: true }, { isForbidden: true }]) {
    const { ask } = startWorker({ viewer, ...hindered });

    const answers = [await ask('/', 'navigate'), await ask('/b/c0ffee/app.js'), await ask('/api/image?id=1')];

    assert.deepEqual(answers.map((answer) => answer?.body), ['<html>', 'export {};', 'a picture'], JSON.stringify(hindered));
  }
});
