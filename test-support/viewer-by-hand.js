// The viewer as a test plays it by hand, for a module of the page that asks it for something: each request waits until the
// test answers it, in whatever order the test likes, as answers come over a slow link.

/**
 * @typedef {object} Unanswered — a request of the page's that waits for its answer
 * @property {string} name — its method and path: "GET /api/notes"
 * @property {Readonly<Record<string, string>>} query
 * @property {Readonly<Record<string, unknown>>} body
 * @property {string | null} changeId — the id a change is told under
 * @property {(answer: unknown, status?: number) => Promise<void>} answer — by the viewer itself: JSON, the bytes of a file,
 *   or undefined, nothing at all; returns once the page has done with it
 * @property {(status: number) => Promise<void>} isStopped — something in front of the viewer answers with a page of its own
 * @property {() => Promise<void>} fail — no answer comes: the viewer is out of reach
 */

/**
 * What a module that keeps something with the viewer needs of a page: a window to hear of, whether the page is in sight, and
 * time that goes by as the test has it. Another page for each test: none hears what is meant for another.
 * @param {import('node:test').TestContext} t
 */
export function openBarePage(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  Object.assign(globalThis, { window: new EventTarget(), document: Object.assign(new EventTarget(), { visibilityState: 'visible' }) });
}

/** Takes the place of the page's `fetch`. */
export function createViewerByHand() {
  /** @type {readonly Unanswered[]} */
  let waiting = [];
  /** @param {Unanswered} request */
  const takeOut = (request) => {
    waiting = waiting.filter((one) => one !== request);
  };
  // not by a timer: a test may have the page's timers in its hands. The page reads an answer piece by piece, over a few turns
  const settled = async () => {
    for (let turn = 0; turn < 5; turn += 1) await new Promise((done) => setImmediate(done));
  };
  /** @type {typeof fetch} */
  globalThis.fetch = (address, { method = 'GET', body, headers, signal } = {}) =>
    new Promise((resolve, reject) => {
      const { pathname, searchParams } = new URL(String(address), 'http://localhost/');
      /** @type {Unanswered} */
      const request = {
        name: `${method} ${pathname}`,
        query: Object.fromEntries(searchParams),
        body: typeof body === 'string' ? JSON.parse(body) : {},
        changeId: new Headers(headers).get('X-Viewer-Change'),
        async answer(answer, status = 200) {
          const how = { status, headers: { 'X-Viewer-Build': 'by hand' } };
          if (answer === undefined) resolve(new Response(null, how));
          else resolve(answer instanceof Blob ? new Response(answer, how) : Response.json(answer, how));
          await settled();
        },
        async isStopped(status) {
          resolve(new Response('<!doctype html><title>Not the viewer</title>', { status }));
          await settled();
        },
        async fail() {
          reject(new TypeError('Failed to fetch'));
          await settled();
        },
      };
      waiting = [...waiting, request];
      // given up by the page, it ends, as in a browser
      signal?.addEventListener('abort', () => {
        takeOut(request);
        reject(signal.reason);
      });
    });
  /** The first of the requests by this name, for the test to answer: each is given once. @param {string} name */
  const next = (name) => {
    const request = waiting.find((one) => one.name === name);
    if (request === undefined) throw new Error(`The page does not wait for ${name}`);
    takeOut(request);
    return request;
  };
  return {
    next,
    /**
     * The requests by this name answered one after another, each before the next is made: what they told.
     * @param {string} name @param {readonly unknown[]} answers — one for each
     */
    async answersEach(name, answers) {
      /** @type {Unanswered['body'][]} */
      const told = [];
      for (const answer of answers) {
        const request = next(name);
        told.push(request.body);
        await request.answer(answer);
      }
      return told;
    },
    /** The names of the requests not given yet, in the order they were made; one the page gave up is none of them. */
    waiting: () => waiting.map(({ name }) => name),
  };
}
