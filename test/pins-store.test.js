import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord } from '../public/model/narrow.js';
import { createPinsStore } from '../public/view/pins-store.js';
import { unsavedEvent } from '../public/view/viewer-store.js';
import { createViewerByHand, openBarePage } from '../test-support/viewer-by-hand.js';

const spec = 'D:\\dev\\shop\\docs\\spec.md';

const nothing = () => undefined;

// A file pinned shows at once where it was pinned to — the server told so — and unpinned it goes from everywhere it is
// pinned, the server told each; the pins as the server keeps them then replace what shows
test('pinsStore_Should_PinFileWhereAsked_AndUnpinItFromEverywhere', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  /** @type {string[]} */
  const shown = [];
  const store = createPinsStore(t.name, (pins) => shown.push(`folder ${pins.folder.length}, session ${pins.session.length}`), nothing);
  await viewer.next('GET /api/pins').answer({ folder: [], session: [{ path: spec, at: '2026-10-28T09:00:00.000Z' }] });

  store.pin('folder', spec);
  store.unpin(spec);
  const [atOnce, now] = [[...shown], store.now()];
  const pin = { path: spec, at: '2026-10-28T09:00:00.000Z' };
  const told = await viewer.answersEach('POST /api/pins', [{ folder: [pin], session: [pin] }, { folder: [], session: [pin] }, { folder: [], session: [] }]);

  assert.deepEqual([atOnce, now], [['folder 0, session 1', 'folder 1, session 1', 'folder 0, session 1', 'folder 0, session 0'], { folder: [], session: [] }]);
  assert.deepEqual(told.map(({ scope, change }) => [scope, isRecord(change) && change.action]), [['folder', 'add'], ['folder', 'remove'], ['session', 'remove']]);
});

// A pin let go at another place in the list — as listed, the session's first — shows there at once, in each list it is
// in; the server is told of each
test('pinsStore_Should_MovePinWhereItIsLetGo_InEachListItIsIn', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const notes = { path: 'D:\\dev\\shop\\notes.md', at: '2026-10-28T09:00:00.000Z' };
  const plan = { path: 'D:\\dev\\shop\\plan.md', at: '2026-10-28T09:00:00.000Z' };
  const todo = { path: 'D:\\dev\\shop\\todo.md', at: '2026-10-28T09:00:00.000Z' };
  const store = createPinsStore(t.name, nothing, nothing);
  await viewer.next('GET /api/pins').answer({ folder: [plan, todo], session: [notes, plan] });

  store.move(plan.path, 0);
  const names = (/** @type {readonly { path: string }[]} */ pins) => pins.map((pin) => pin.path.split('\\').pop());
  const [session, folder] = [names(store.now().session), names(store.now().folder)];
  const told = await viewer.answersEach('POST /api/pins', [{ folder: [plan, todo], session: [notes, plan] }, { folder: [plan, todo], session: [plan, notes] }]);

  assert.deepEqual([session, folder], [['plan.md', 'notes.md'], ['plan.md', 'todo.md']]);
  assert.deepEqual(told.map(({ scope, change }) => [scope, change]), [
    ['folder', { action: 'move', path: plan.path, before: todo.path }],
    ['session', { action: 'move', path: plan.path, before: notes.path }],
  ]);
});

// A path typed by hand is pinned once the viewer finds a file there — then "pinned" comes back; with no file there the
// pin goes again and why comes back. A pinned file named by hand is named wherever it is pinned
test('pinsStore_Should_TellWhetherPathIsPinned_AndNamePinWhereverItIsPinned', async (t) => {
  openBarePage(t);
  const pinned = { path: spec, at: '2026-10-28T09:00:00.000Z' };
  // the last for a reason the page does not know of
  const refusals = new Map([['D:/dev/shop/gone.md', 'not-found'], ['shop/api.md', 'not-absolute'], ['/srv/shop/api.md', 'computer-away'], ['D:/dev/shop/busy.md', 'busy']]);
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
  const store = createPinsStore(t.name, nothing, nothing);
  const settled = () => new Promise((done) => setImmediate(done));
  await settled();

  const gone = await store.pin('session', 'D:/dev/shop/gone.md');
  await settled();
  const afterGone = store.now().session.map((pin) => pin.path);
  const outcomes = [gone, await store.pin('session', 'shop/api.md'), await store.pin('session', '/srv/shop/api.md'), await store.pin('session', 'D:/dev/shop/busy.md'), await store.pin('session', 'D:/dev/shop/api.md')];
  store.rename(spec, 'Spec v2');
  await settled();

  assert.deepEqual(
    { outcomes, afterGone, named: sent.filter(({ change }) => change.action === 'name').map(({ scope, change }) => [scope, change.path, change.name]) },
    {
      outcomes: ['not-found', 'not-absolute', 'computer-away', 'failed', 'pinned'],
      afterGone: [spec],
      named: [
        ['folder', spec, 'Spec v2'],
        ['session', spec, 'Spec v2'],
      ],
    },
  );
});

/** The files of two desks: the one the session is at as the page shows it, and the one it is at by the time the viewer hears of a change. */
const [release, ideas] = ['D:\\dev\\shop\\.desks\\Release.json', 'D:\\dev\\.desks\\Ideas.json'];

// Another session of the folder takes the other desk up meanwhile, which has the same file pinned
test('What is pinned to the desk and unpinned is told with the desk that is shown, and shows on no other', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  /** @type {(string | undefined)[]} */
  const at = [];
  const [pin, plan] = [spec, 'D:\\dev\\shop\\plan.md'].map((path) => ({ path, at: '2026-10-28T09:00:00.000Z' }));
  const store = createPinsStore(t.name, nothing, (desk) => at.push(desk));
  await viewer.next('GET /api/pins').answer({ desk: release, folder: [pin], session: [plan] });
  store.unpin(spec);
  store.unpin('D:\\dev\\shop\\plan.md');
  store.pin('folder', 'D:\\dev\\shop\\todo.md');

  const byThen = { desk: ideas, folder: [pin], session: [plan] };
  const told = [viewer.next('POST /api/pins')];
  await told[0]?.answer(byThen);
  const shown = store.now();
  for (const answer of [{ ...byThen, session: [] }, { ...byThen, session: [] }]) {
    const request = viewer.next('POST /api/pins');
    told.push(request);
    await request.answer(answer);
  }

  assert.deepEqual(told.map(({ body }) => [body.scope, body.desk]), [['folder', release], ['session', undefined], ['folder', release]]);
  assert.deepEqual([shown, store.now(), at], [{ folder: [pin], session: [] }, { folder: [pin], session: [] }, [release, ideas, ideas, ideas]]);
});

test('A file pinned before the page was told any desk is told for the one that shows it, as soon as that is known; one of the session for none', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createPinsStore(t.name, nothing, nothing);
  const reading = viewer.next('GET /api/pins');
  store.pin('folder', spec);
  store.pin('session', spec);
  const first = viewer.next('POST /api/pins');
  await reading.answer({ desk: release, folder: [], session: [] });
  await first.fail();

  t.mock.timers.tick(2000);
  const again = viewer.next('POST /api/pins');
  await again.answer({ desk: release, folder: [], session: [] });

  assert.deepEqual([first, again, viewer.next('POST /api/pins')].map(({ body }) => body.desk), [undefined, release, undefined]);
});

// Either file may be broken: that of the desk, or the one of what is pinned to the sessions alone
test('Of the pins those are shown that can be read, and the others asked for again soon', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createPinsStore(t.name, nothing, nothing);
  const pin = { path: spec, at: '2026-10-28T09:00:00.000Z' };

  await viewer.next('GET /api/pins').answer({ desk: release, folder: [pin], why: 'Cannot read the pinned files' });
  const ofDesk = store.now();
  t.mock.timers.tick(2000);
  await viewer.next('GET /api/pins').answer({ desk: release, session: [pin], why: 'Cannot read the desk' });
  t.mock.timers.tick(4000);

  assert.deepEqual([ofDesk, store.now(), viewer.waiting()], [{ folder: [pin], session: [] }, { folder: [pin], session: [pin] }, ['GET /api/pins']]);
});

test('What waits to be pinned to a desk stays in sight as that turns out to be moved, and is told for its new place', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createPinsStore(t.name, nothing, nothing);
  await viewer.next('GET /api/pins').answer({ desk: release, folder: [], session: [] });
  const plan = 'D:\\dev\\shop\\plan.md';
  for (const path of [spec, plan]) store.pin('folder', path);

  const moved = 'D:\\dev\\next\\.desks\\Release.json';
  await viewer.next('POST /api/pins').answer({ desk: moved, was: [release], folder: [{ path: spec, at: '2026-10-28T09:00:00.000Z' }], session: [] });

  assert.deepEqual([store.now().folder.map(({ path }) => path), viewer.next('POST /api/pins').body.desk], [[plan, spec], moved]);
});

for (const { how, by, said } of [
  { how: 'to a desk that was left', by: { desk: ideas, folder: [] }, said: ['What you pinned is on the desk “Release”, which this session has left.'] },
  { how: 'to a desk that was moved', by: { desk: 'D:\\dev\\.desks\\Release.json', folder: [{ path: 'd:/dev/shop/docs/spec.md', at: '2026-10-28T09:00:00.000Z' }] }, said: [] },
]) {
  test(`Of a file pinned ${how} the page is told ${said.length === 0 ? 'nothing' : 'where it is'}`, async (t) => {
    openBarePage(t);
    const viewer = createViewerByHand();
    /** @type {string[]} */
    const where = [];
    window.addEventListener(unsavedEvent, (event) => event instanceof CustomEvent && where.push(event.detail.where));
    const store = createPinsStore(t.name, nothing, nothing);
    await viewer.next('GET /api/pins').answer({ desk: release, folder: [], session: [] });

    store.pin('folder', spec);
    await viewer.next('POST /api/pins').answer({ ...by, session: [] });

    assert.deepEqual(where, said);
  });
}

test('A file pinned by its path from the home folder and unpinned at once does not come back under its whole path', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  /** @type {string[][]} */
  const shown = [];
  const store = createPinsStore(t.name, ({ session }) => shown.push(session.map(({ path }) => path)), nothing);
  const kept = { home: '/home/ann', folder: [], session: [] };
  await viewer.next('GET /api/pins').answer(kept);

  store.pin('session', '~/plan.md');
  store.unpin('~/plan.md');
  await viewer.next('POST /api/pins').answer({ ...kept, session: [{ path: '/home/ann/plan.md', at: '2026-10-28T09:00:00.000Z' }] });
  const removing = viewer.next('POST /api/pins');
  await removing.answer(kept);

  assert.deepEqual(shown, [[], ['~/plan.md'], [], [], []]);
  assert.deepEqual(removing.body.change, { action: 'remove', path: '~/plan.md' });
});
