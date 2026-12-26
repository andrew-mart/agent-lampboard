// The viewer as a test plays it by hand, for a module of the page that asks it for something: each request waits until the
// test answers it, in whatever order the test likes, as answers come over a slow link.

/**
 * @typedef {object} Unanswered — a request of the page's that waits for its answer
 * @property {string} name — its method and path: "GET /api/notes"
 * @property {Readonly<Record<string, string>>} query
 * @property {Readonly<Record<string, unknown>>} body
 * @property {(json: unknown, status?: number) => Promise<void>} answer — returns once the page has done with it
 * @property {() => Promise<void>} fail — no answer comes: the viewer is out of reach
 */

/** Takes the place of the page's `fetch`. */
export function createViewerByHand() {
  /** @type {Unanswered[]} */
  const waiting = [];
  const settled = () => new Promise((done) => setTimeout(done, 0));
  /** @type {typeof fetch} */
  globalThis.fetch = (address, { method = 'GET', body } = {}) =>
    new Promise((resolve, reject) => {
      const { pathname, searchParams } = new URL(String(address), 'http://localhost/');
      waiting.push({
        name: `${method} ${pathname}`,
        query: Object.fromEntries(searchParams),
        body: typeof body === 'string' ? JSON.parse(body) : {},
        async answer(json, status = 200) {
          resolve(Response.json(json, { status }));
          await settled();
        },
        async fail() {
          reject(new TypeError('Failed to fetch'));
          await settled();
        },
      });
    });
  return {
    /** The first of the requests by this name, for the test to answer: each is given once. @param {string} name */
    next(name) {
      const at = waiting.findIndex((request) => request.name === name);
      const request = waiting[at];
      if (request === undefined) throw new Error(`The page does not wait for ${name}`);
      waiting.splice(at, 1);
      return request;
    },
    /** The names of the requests not given yet, in the order they were made. */
    waiting: () => waiting.map(({ name }) => name),
  };
}
