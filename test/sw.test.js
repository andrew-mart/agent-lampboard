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
 * @property {Readonly<Record<string, Answered>>} [remembered] What the browser has in the cache of its own, and gives in the viewer's place, but for a request with a tag or one that is to pass it by.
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
  /** @type {((event: Lasting) => void) | undefined} */
  onactivate = undefined;
  clients = { claim: async () => undefined };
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
  let timesListed = 0;
  return {
    /** How often a cache was asked for all it holds. */
    timesListed: () => timesListed,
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
          keys: async () => {
            timesListed += 1;
            return [...store.keys()].map((path) => ({ url: `${origin}${path}` }));
          },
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
  const { viewer = {}, remembered = {}, isSlow = false } = world;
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
      /** @param {string | { url: string }} input @param {{ headers?: Record<string, string>, cache?: RequestCache }} [init] */
      fetch: async (input, init) => {
        const path = pathOf(input);
        const tag = init?.headers?.['If-None-Match'];
        const ofBrowser = tag === undefined && init?.cache === undefined ? remembered[path] : undefined;
        if (ofBrowser !== undefined) return responseOf(ofBrowser);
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
    timesListed: kept.timesListed,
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
    /** The worker takes over from the one before, or is the first. The pages' requests wait for that, and it is done before the rest of what it does. */
    async takesOver() {
      worker.onactivate?.({ waitUntil });
      await Promise.all(lasting);
      const askedByThen = asked.length;
      for (let quiet = 0, before = askedByThen; quiet < 20; quiet = asked.length === before ? quiet + 1 : 0, before = asked.length) await new Promise((done) => setImmediate(done));
      return { askedByThen };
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
test('A file by the word of another build than its address names does not come, and one kept so is asked for anew', async () => {
  const feed = '/b/beef01/view/feed.js';
  const fromAnother = startWorker({ viewer: { [feed]: { body: 'export const feed = 2;', tag: '"feed 2"', by: 'c0ffee' } } });
  const other = await fromAnother.ask(feed);

  const mended = startWorker({
    viewer: { [feed]: { body: 'export const feed = 1;', tag: '"feed 1"', by: 'beef01' } },
    held: { 'viewer-files': { [feed]: { body: 'export const feed = 2;', tag: '"feed 2"', by: 'c0ffee' } } },
  });
  const answer = await mended.ask(feed);

  // to the page that request failed on its way: Response.error()
  assert.deepEqual([other, fromAnother.held('viewer-files'), answer?.body, mended.held('viewer-files')], [{ status: 0, body: '' }, [], 'export const feed = 1;', [`${feed} by beef01`]]);
});

// Such a viewer was put back for a while. The browser is told to keep what it gave for a year, and the build has the same addresses again
test('A file of another build that the browser remembers at an address is not taken for its own: the viewer is asked', async () => {
  const feed = '/b/beef01/view/feed.js';
  const { ask, held } = startWorker({
    viewer: { [feed]: { body: 'export const feed = 1;', by: 'beef01' } },
    remembered: { [feed]: { body: 'export const feed = 2;', by: 'c0ffee' } },
  });

  const answer = await ask(feed);

  assert.deepEqual([answer?.body, held('viewer-files')], ['export const feed = 1;', [`${feed} by beef01`]]);
});

test('The refusal of a viewer that has another build reaches the page as it is', async () => {
  const { ask } = startWorker({ viewer: { '/b/beef01/view/feed.js': { body: 'Of another build', status: 404, by: 'c0ffee' } } });

  assert.deepEqual(await ask('/b/beef01/view/feed.js'), { status: 404, body: 'Of another build' });
});

// The session of a login in front of the viewer is over, and it answers with its own page, well, whatever is asked for. The
// page has that as it is: it may as well be the file, by way of a proxy that leaves out a header it does not know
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

/** The page of a build, as it names its files. @param {string} build @param {readonly string[]} files */
const pageOf = (build, files) => ({
  body: `<link rel="stylesheet" href="/b/${build}/style.css"><script type="module" src="/b/${build}/app.js"></script>${files.map((file) => `<link rel="modulepreload" href="/b/${build}/${file}">`).join('')}`,
  type: 'text/html; charset=utf-8',
  by: build,
});
/** Files of a build, each with a tag of its own, by their addresses. @param {string} build @param {readonly string[]} files */
const filesOf = (build, files) => Object.fromEntries(files.map((file) => [`/b/${build}/${file}`, { body: `${file} of ${build}`, tag: `"${file} ${build}"`, by: build }]));
const oldFiles = ['app.js', 'style.css', 'view/feed.js'];
const newFiles = [...oldFiles, 'view/rows.js'];
/** The page of a build with all its files in the browser, and a file of a build older still. */
const keptBefore = { 'viewer-page': { '/': pageOf('beef01', ['view/feed.js']) }, 'viewer-files': { ...filesOf('beef01', oldFiles), ...filesOf('0dd0dd', ['app.js']) } };
const updated = { '/': pageOf('c0ffee', ['view/feed.js', 'view/rows.js']), ...filesOf('c0ffee', newFiles) };
/** @param {string} build @param {readonly string[]} files */
const namesOf = (build, files) => files.map((file) => `/b/${build}/${file} by ${build}`);

// The files of the build before stay until the next update: a page may be open with them, and the new one takes from them
// those that have not changed
test('The page of a new build is kept whole, with every file it names, and the files older than those of the one before go', async () => {
  const { tell, asked, held } = startWorker({ viewer: updated, held: keptBefore });

  await tell('keep the page');
  const first = asked.splice(0).length;
  await tell('keep the page');

  assert.deepEqual([held('viewer-page'), held('viewer-files')], [['/ by c0ffee'], [...namesOf('beef01', oldFiles), ...namesOf('c0ffee', newFiles)].sort()]);
  assert.deepEqual([first, asked], [1 + newFiles.length, ['/']]);
});

// Safari takes tens of milliseconds to tell all that is kept, and a page of a new build has hundreds of files
test('Each file of a new build is looked for in the build before it, though what is kept is not listed for each', async () => {
  const parts = Array.from({ length: 50 }, (_, n) => `view/part-${n}.js`);
  const files = ['app.js', 'style.css', ...parts];
  const same = (/** @type {string} */ build) => Object.fromEntries(files.map((file) => [`/b/${build}/${file}`, { body: file, tag: `"${file}"`, by: build }]));
  const { ask, tell, asked, held, timesListed } = startWorker({ viewer: { '/': pageOf('c0ffee', parts), ...same('c0ffee'), ...same('fade02') }, held: { 'viewer-files': same('beef01') } });

  // the files of the first build go with that, those of the second are taken from them; and the third takes from the second
  await tell('keep the page');
  const builds = new Set(held('viewer-files').map((file) => file.split(' by ')[1]));
  for (const file of files) await ask(`/b/fade02/${file}`);

  assert.deepEqual([[...builds], asked.filter((one) => one.includes(' if not ')).length, timesListed()], [['c0ffee'], 2 * files.length, 2]);
});

// The page of the first visit comes before the worker, and one of an older build does not ask it for anything: it may have put
// the new page over its own, with none of its files
test('A worker that takes over keeps the page by itself, and holds back none of the requests meanwhile', async () => {
  const { takesOver, held } = startWorker({ viewer: updated, held: { ...keptBefore, 'viewer-page': { '/': updated['/'] } } });

  const { askedByThen } = await takesOver();

  assert.ok(askedByThen < newFiles.length, `it took over after ${askedByThen} requests`);
  assert.deepEqual([held('viewer-page'), namesOf('c0ffee', newFiles).filter((file) => !held('viewer-files').includes(file))], [['/ by c0ffee'], []]);
});

test('The page kept before stays, with its files, as long as the new one is not whole here', async () => {
  const missing = '/b/c0ffee/view/rows.js';
  /** @type {Record<string, World>} */
  const hindered = {
    'a file does not come': { viewer: { ...updated, [missing]: () => Promise.reject(new TypeError('Failed to fetch')) } },
    'the viewer was updated once more meanwhile': { viewer: { ...updated, [missing]: { body: 'Of another build', status: 404, by: 'fade02' } } },
    'a login answers in the place of a file': { viewer: { ...updated, [missing]: { body: '<h1>Sign in</h1>', type: 'text/html' } } },
    'a login answers in the place of the page': { viewer: { ...updated, '/': { body: '<h1>Sign in</h1>', type: 'text/html' } } },
    'the browser stores nothing more': { viewer: updated, isFull: true },
    // the reader goes on to the new page, and closes it halfway
    'only its page was opened': { viewer: updated },
  };
  for (const [what, world] of Object.entries(hindered)) {
    const { ask, tell, held } = startWorker({ ...world, held: keptBefore });

    if (what === 'only its page was opened') await ask('/', 'navigate');
    else await tell('keep the page');

    assert.deepEqual([held('viewer-page'), namesOf('beef01', oldFiles).filter((file) => !held('viewer-files').includes(file))], [['/ by beef01'], []], what);
  }
});

test('A viewer that is slow to answer is waited for a while, and then for as long as it takes if no page is kept', async () => {
  let answers = () => {};
  const comes = new Promise((resolve) => void (answers = () => resolve(updated['/'])));
  const withPage = startWorker({ viewer: { '/': () => comes }, held: keptBefore, isSlow: true });
  const withNone = startWorker({ viewer: { '/': () => comes }, isSlow: true });

  const kept = await withPage.ask('/', 'navigate');
  const awaited = withNone.ask('/', 'navigate');
  setImmediate(answers);

  assert.deepEqual([kept?.body, (await awaited)?.body], [pageOf('beef01', ['view/feed.js']).body, updated['/'].body]);
});

test('Out of reach of the viewer, or with a proxy answering that it is off, the page kept is opened', async () => {
  /** @type {NonNullable<World['viewer']>[]} */
  const away = [{ '/': () => Promise.reject(new TypeError('Failed to fetch')) }, { '/': { body: '<h1>Bad gateway</h1>', type: 'text/html', status: 502 } }];
  for (const viewer of away) {
    assert.equal((await startWorker({ viewer, held: keptBefore }).ask('/', 'navigate'))?.body, pageOf('beef01', ['view/feed.js']).body);
    assert.ok(((await startWorker({ viewer }).ask('/', 'navigate'))?.status ?? 0) >= 500);
  }
});
