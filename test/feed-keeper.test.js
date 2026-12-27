import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFeedKeeper } from '../public/view/feed-keeper.js';
import { tailCheck } from '../public/model/feed-check.js';

/** @typedef {import('../public/view/offline-store.js').SavedFeed} SavedFeed */
/** @typedef {{ session: string, from: string | undefined, isOpen: boolean, tell: (event: string, data?: unknown) => void }} Asked */

const at = '2026-10-16T08:00:00.000Z';
const minute = 60_000;
/** @param {string} uuid */
const entry = (uuid) => ({ type: 'assistant', uuid, timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: uuid }] } });
/**
 * What the viewer tells after what it sent, for the page to hold these.
 * @param {string} token @param {readonly unknown[]} held @param {number} [earlier] - how many came before them
 */
const cursor = (token, held, earlier = 0) => ({ token, shown: earlier + held.length, check: tailCheck(held.slice(-16)) });
/** @param {readonly unknown[]} entries @param {string} [token] @param {number} [earlier] - how many came before them @returns {SavedFeed} */
const copyOf = (entries, token, earlier = 0) => ({ entries: [...entries], earlier, token, lastActivity: Date.parse(at), savedAt: 1 });
/** A session written to after the copies here were. @param {string} id @returns {import('../public/view/feed-keeper.js').Listed} */
const listed = (id) => ({ id, kind: 'interactive', activeAt: Date.parse(at) + minute });
/** What the page has a turn of the event loop for. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A page open for a minute, long enough to bring its copies up to date; the test is its viewer.
 * @param {import('node:test').TestContext} t
 * @param {Readonly<Record<string, SavedFeed>>} kept — the copies its browser has, by the sessions
 * @param {{ openForMs?: number, everyMs?: number }} [how]
 */
async function keeperOf(t, kept, { openForMs = minute, everyMs = 5 * minute } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse(at) + minute });
  const copies = new Map(Object.entries(kept));
  /** @type {Asked[]} */
  const asked = [];
  /** @type {string[][]} */
  const told = [];
  const keeper = createFeedKeeper({
    open: ({ session, from }) => {
      /** @type {[string, (data: unknown) => void][]} */
      const listeners = [];
      /** @type {Asked} */
      const feed = {
        session,
        from: from(),
        isOpen: true,
        tell: (event, data) => listeners.filter(([name]) => name === event).forEach(([, listener]) => listener(data)),
      };
      asked.push(feed);
      return { on: (event, listener) => void listeners.push([event, listener]), close: () => void (feed.isOpen = false), closed: () => !feed.isOpen };
    },
    store: {
      readFeed: async (id) => copies.get(id),
      saveFeed: async (id, feed) => void copies.set(id, feed),
      marks: async () => new Map([...copies].map(([id, { lastActivity, savedAt }]) => [id, { lastActivity, savedAt }])),
    },
    everyMs,
    tell: ({ saved }) => void told.push([...saved.keys()]),
  });
  await settled();
  t.mock.timers.tick(openForMs);
  return {
    keeper,
    copies,
    /** The sessions the page is told to have a copy, each time. */
    told,
    /** The feeds asked for so far. */
    asked,
    /** The viewer sends the feed asked for last. @param {readonly [event: string, data?: unknown][]} events */
    async sends(...events) {
      for (const [event, data] of events) asked.at(-1)?.tell(event, data);
      await settled();
    },
    /** Time goes by. @param {number} ms */
    async passes(ms) {
      t.mock.timers.tick(ms);
      await settled();
    },
  };
}
const none = () => false;

test('The copy of a session is brought up to date with what came since its token alone, and kept with the new token', async (t) => {
  const { keeper, copies, asked, sends } = await keeperOf(t, { api: copyOf([entry('a1')], 't1', 2) });

  void keeper.keepUp([listed('api')], none);
  await settled();
  await sends(['entries', [entry('a2')]], ['cursor', cursor('t2', [entry('a1'), entry('a2')], 2)], ['ready']);

  assert.deepEqual(asked.map(({ from, isOpen }) => ({ from, isOpen })), [{ from: 't1', isOpen: false }]);
  const { entries, earlier, token } = copies.get('api') ?? {};
  assert.deepEqual({ entries, earlier, token }, { entries: [entry('a1'), entry('a2')], earlier: 2, token: 't2' });
});

test('A session with no copy gets its latest entries, and the page is told that it can be read', async (t) => {
  const { keeper, copies, asked, told, sends } = await keeperOf(t, {});

  void keeper.keepUp([listed('api')], none);
  await settled();
  await sends(['earlier', { count: 5 }], ['entries', [entry('a6')]], ['cursor', cursor('t6', [entry('a6')], 5)], ['ready']);

  assert.deepEqual([asked[0]?.from, told[0], told.at(-1)], [undefined, [], ['api']]);
  const { entries, earlier, token } = copies.get('api') ?? {};
  assert.deepEqual({ entries, earlier, token }, { entries: [entry('a6')], earlier: 5, token: 't6' });
});

test('A copy out of step with what the viewer says it should hold is kept with no token: next time the session comes whole', async (t) => {
  const { keeper, copies, asked, sends } = await keeperOf(t, { api: copyOf([entry('a1')], 't1') });

  void keeper.keepUp([listed('api')], none);
  await settled();
  await sends(['entries', [entry('a2')]], ['cursor', cursor('t2', [entry('a2')])]);

  assert.deepEqual([asked[0]?.isOpen, copies.get('api')?.entries, copies.get('api')?.token], [false, [entry('a1')], undefined]);
});

test('The sessions are asked for one after another, until the viewer does not send one in time: its copy is left as it was', async (t) => {
  const { keeper, copies, asked, sends, passes } = await keeperOf(t, { docs: copyOf([entry('d1')], 't1') });

  void keeper.keepUp([listed('api'), listed('docs'), listed('web')], none);
  await settled();
  const first = asked.map(({ session }) => session);
  await sends(['missing']);
  await passes(30_000);

  assert.deepEqual(first, ['api']);
  assert.deepEqual(asked.map(({ session, isOpen }) => [session, isOpen]), [['api', false], ['docs', false]]);
  assert.equal(copies.get('docs')?.token, 't1');
});

test('A session whose feed goes on in the page is left to save its own copy, one opened meanwhile too', async (t) => {
  const { keeper, copies, asked, told, sends } = await keeperOf(t, {});
  const open = new Set(['api']);

  void keeper.keepUp([listed('api'), listed('docs'), listed('web')], (id) => open.has(id));
  await settled();
  open.add('web');
  await sends(['missing']);
  await keeper.save('web', copyOf([entry('w1')], 't1'));

  assert.deepEqual(asked.map(({ session }) => session), ['docs']);
  assert.deepEqual([await keeper.read('web'), told.at(-1)], [copies.get('web'), ['web']]);
});

test('A copy that another window of the browser saved can be read here too, once a round is over', async (t) => {
  const { keeper, copies, told, sends } = await keeperOf(t, {});
  copies.set('web', copyOf([entry('w1')], 't1'));

  void keeper.keepUp([listed('api')], none);
  await settled();
  await sends(['missing']);

  assert.deepEqual([told[0], told.at(-1)], [[], ['web']]);
});

test('The copies wait until the page has been open for a while, then are brought up to date once in so long', async (t) => {
  const { keeper, asked, sends, passes } = await keeperOf(t, {}, { openForMs: 0 });
  const rounds = [];

  for (const wait of [29_999, 1, 5 * minute - 1, 1]) {
    await passes(wait);
    void keeper.keepUp([listed('api')], none);
    await settled();
    await sends(['missing']);
    rounds.push(asked.length);
  }

  assert.deepEqual(rounds, [0, 1, 1, 2]);
});

test('A round that takes longer than that is not begun again beside itself', async (t) => {
  const { keeper, asked, sends, passes } = await keeperOf(t, {}, { everyMs: minute });
  const sessions = [listed('api'), listed('docs'), listed('web')];

  void keeper.keepUp(sessions, none);
  await passes(25_000);
  await sends(['missing']);
  await passes(25_000);
  await sends(['missing']);
  await passes(25_000);
  void keeper.keepUp(sessions, none);
  await settled();

  assert.deepEqual(asked.map(({ session }) => session), ['api', 'docs', 'web']);
});
