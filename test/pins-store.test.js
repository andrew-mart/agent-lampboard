import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord } from '../public/model/narrow.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

// the store listens for the window's focus; nothing else of a page is needed
Object.assign(globalThis, { window: new EventTarget() });
const { createPinsStore } = await import('../public/view/pins-store.js');

const spec = 'D:\\dev\\shop\\docs\\spec.md';

test('only a confirmed folder pin calls for a desk refresh', async () => {
  let writes = 0;
  globalThis.fetch = async () => new Response(JSON.stringify({ folder: [], session: [] }));
  const store = createPinsStore('s1', () => {}, () => { writes++; });
  await store.pin('session', spec);
  assert.equal(writes, 0);
  await store.pin('folder', spec);
  assert.equal(writes, 1);
});

const nothing = () => undefined;

/** The changes the viewer was told and has not answered. @param {ReturnType<typeof createViewerByHand>} viewer */
const changesTold = (viewer) =>
  viewer.waiting().map((name) => {
    const { scope, change } = viewer.next(name).body;
    assert.ok(isRecord(change));
    return { scope, change };
  });

// A file pinned shows at once where it was pinned to — the server told so — and unpinned it goes from everywhere it is
// pinned, the server told each; the pins as the server keeps them then replace what shows
test('pinsStore_Should_PinFileWhereAsked_AndUnpinItFromEverywhere', async () => {
  const viewer = createViewerByHand();
  /** @type {string[]} */
  const shown = [];
  const store = createPinsStore('s1', (pins) => shown.push(`folder ${pins.folder.length}, session ${pins.session.length}`), nothing);
  await viewer.next('GET /api/pins').answer({ folder: [], session: [{ path: spec, at: '2026-10-28T09:00:00.000Z' }] });

  store.pin('folder', spec);
  store.unpin(spec);

  assert.deepEqual(
    { shown, sent: changesTold(viewer).map(({ scope, change }) => [scope, change.action]), now: store.now() },
    {
      shown: ['folder 0, session 1', 'folder 1, session 1', 'folder 0, session 1', 'folder 0, session 0'],
      sent: [
        ['folder', 'add'],
        ['folder', 'remove'],
        ['session', 'remove'],
      ],
      now: { folder: [], session: [] },
    },
  );
});

// A pin let go at another place in the list — as listed, the session's first — shows there at once, in each list it is
// in; the server is told of each
test('pinsStore_Should_MovePinWhereItIsLetGo_InEachListItIsIn', async () => {
  const viewer = createViewerByHand();
  const notes = { path: 'D:\\dev\\shop\\notes.md', at: '2026-10-28T09:00:00.000Z' };
  const plan = { path: 'D:\\dev\\shop\\plan.md', at: '2026-10-28T09:00:00.000Z' };
  const todo = { path: 'D:\\dev\\shop\\todo.md', at: '2026-10-28T09:00:00.000Z' };
  const store = createPinsStore('s1', nothing, nothing);
  await viewer.next('GET /api/pins').answer({ folder: [plan, todo], session: [notes, plan] });

  store.move(plan.path, 0);
  const names = (/** @type {readonly { path: string }[]} */ pins) => pins.map((pin) => pin.path.split('\\').pop());

  assert.deepEqual(
    { session: names(store.now().session), folder: names(store.now().folder), sent: changesTold(viewer).map(({ scope, change }) => [scope, change.path === plan.path ? 'plan.md' : change.path, change.before]) },
    { session: ['plan.md', 'notes.md'], folder: ['plan.md', 'todo.md'], sent: [['folder', 'plan.md', todo.path], ['session', 'plan.md', notes.path]] },
  );
});

// A path typed by hand is pinned once the viewer finds a file there — then "pinned" comes back; with no file there the
// pin goes again and why comes back. A pinned file named by hand is named wherever it is pinned
test('pinsStore_Should_TellWhetherPathIsPinned_AndNamePinWhereverItIsPinned', async () => {
  const pinned = { path: spec, at: '2026-10-28T09:00:00.000Z' };
  // the last for a reason the page does not know of
  const refusals = new Map([['D:/dev/shop/gone.md', 'not-found'], ['shop/api.md', 'not-absolute'], ['D:/dev/shop/busy.md', 'busy']]);
  /** @type {{ scope: unknown, change: Record<string, unknown> }[]} */
  const sent = [];
  globalThis.fetch = async (url, init) => {
    if (typeof init?.body !== 'string') return new Response(JSON.stringify({ folder: [pinned], session: [pinned] }));
    const { scope, change } = JSON.parse(init.body);
    sent.push({ scope, change });
    const refused = change.action === 'add' ? refusals.get(change.pin.path) : undefined;
    if (refused !== undefined) return new Response(JSON.stringify({ ok: false, error: refused }), { status: 404 });
    return new Response(JSON.stringify({ folder: [pinned], session: [pinned, change.pin ?? pinned] }));
  };
  const store = createPinsStore('s1', nothing, nothing);
  const settled = () => new Promise((done) => setTimeout(done, 0));
  await settled();

  const gone = await store.pin('session', 'D:/dev/shop/gone.md');
  await settled();
  const afterGone = store.now().session.map((pin) => pin.path);
  const outcomes = [gone, await store.pin('session', 'shop/api.md'), await store.pin('session', 'D:/dev/shop/busy.md'), await store.pin('session', 'D:/dev/shop/api.md')];
  store.rename(spec, 'Spec v2');

  assert.deepEqual(
    { outcomes, afterGone, named: sent.filter(({ change }) => change.action === 'name').map(({ scope, change }) => [scope, change.path, change.name]) },
    {
      outcomes: ['not-found', 'not-absolute', 'failed', 'pinned'],
      afterGone: [spec],
      named: [
        ['folder', spec, 'Spec v2'],
        ['session', spec, 'Spec v2'],
      ],
    },
  );
});
