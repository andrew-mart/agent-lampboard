import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewerBackEvent } from '../public/view/ask-viewer.js';
import { createViewerStore } from '../public/view/viewer-store.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

/** The list a store keeps here: words, a change adding one. */
const words = {
  address: '/api/words',
  session: 's1',
  /** @param {unknown} answer @returns {readonly string[]} */
  parse: (answer) => (Array.isArray(answer) ? answer.filter((one) => typeof one === 'string') : []),
  /** @param {readonly string[]} list @param {{ add: string }} change */
  apply: (list, { add }) => [...list, add],
};

/** A store just opened, its first reading not answered yet, and the lists it showed, each time. */
function storeOpened() {
  // of a page a store needs no more than the window's focus: another window for each, for no store to hear another's
  Object.assign(globalThis, { window: new EventTarget() });
  const viewer = createViewerByHand();
  const store = createViewerStore(words);
  /** @type {(readonly string[])[]} */
  const shown = [];
  store.onChange((list) => void shown.push(list));
  /** The first of the readings, and of the changes, that wait for their answers. */
  const [reading, change] = [() => viewer.next('GET /api/words'), () => viewer.next('POST /api/words')];
  return { viewer, store, shown, reading, change };
}

const comeBackToTheWindow = () => window.dispatchEvent(new Event('focus'));
/** Out of reach before, the viewer is heard from again. */
const viewerComesBack = () => window.dispatchEvent(new Event(viewerBackEvent));

test('A list is empty until the viewer tells it', async () => {
  const { store, shown, reading } = storeOpened();
  const [before, first] = [store.now(), reading()];

  await first.answer(['A', 'B']);

  assert.deepEqual(first.query, { session: 's1' });
  assert.deepEqual([before, store.now(), shown], [[], ['A', 'B'], [['A', 'B']]]);
});

test('A change shows at once and is told to the viewer, whose list then takes the place of what shows', async () => {
  const { store, reading, change } = storeOpened();
  await reading().answer(['A']);

  const making = store.change({ add: 'B' });
  const [told, atOnce] = [change(), store.now()];
  await told.answer(['A', 'added elsewhere', 'B']);

  assert.deepEqual(told.body, { session: 's1', change: { add: 'B' } });
  assert.deepEqual([atOnce, store.now()], [['A', 'B'], ['A', 'added elsewhere', 'B']]);
  assert.deepEqual(await making, { ok: true });
});

test('A change stays as a list asked for before it comes', async () => {
  const { store, shown, reading } = storeOpened();

  void store.change({ add: 'A' });
  await reading().answer([]);

  assert.deepEqual(shown, [['A']]);
});

test('Of two changes in a row the second stays as the first is answered, nothing read until it is answered too', async () => {
  const { viewer, store, reading, change } = storeOpened();
  await reading().answer([]);
  void store.change({ add: 'A' });
  void store.change({ add: 'B' });

  await change().answer(['A']);

  assert.deepEqual(store.now(), ['A', 'B']);
  assert.deepEqual(viewer.waiting(), ['POST /api/words']);
});

// The viewer makes two told one right after the other in any order, and their answers come in any: neither is sure to have
// the other's change in it
for (const [said, answered] of /** @type {const} */ ([
  ['in their order', [0, 1]],
  ['in the other order', [1, 0]],
])) {
  test(`Two changes in a row both stay as they are answered ${said}, and the list is then read`, async () => {
    const { store, reading, change } = storeOpened();
    await reading().answer([]);
    void store.change({ add: 'A' });
    void store.change({ add: 'B' });
    const told = [change(), change()];

    for (const at of answered) await told[at]?.answer([['A'], ['B']][at]);
    assert.deepEqual(store.now(), ['A', 'B']);

    await reading().answer(['B', 'A']);
    assert.deepEqual(store.now(), ['B', 'A']);
  });
}

test('A change the viewer refuses goes again, the list read anew, and is told refused, the reason in its own word', async () => {
  const { store, shown, reading, change } = storeOpened();
  await reading().answer(['A']);

  const making = store.change({ add: 'B' });
  await change().answer({ ok: false, error: 'exists' }, 409);
  await reading().answer(['A']);

  assert.deepEqual(await making, { ok: false, error: 'exists' });
  assert.deepEqual(shown, [['A'], ['A', 'B'], ['A']]);
});

test('A change the viewer does not answer is told failed, and stands until the list can be read again', async () => {
  const { store, reading, change } = storeOpened();
  await reading().answer(['A']);

  const making = store.change({ add: 'B' });
  await change().fail();
  await reading().fail();
  const outOfReach = store.now();
  comeBackToTheWindow();
  await reading().answer(['A']);

  assert.deepEqual(await making, { ok: false, error: 'failed' });
  assert.deepEqual([outOfReach, store.now()], [['A', 'B'], ['A']]);
});

// A phone loses requests under way as its browser is put away: such a one neither ends nor fails
test('A change whose answer never comes is given up after a while: it is told failed, and the list is read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { store, reading, change } = storeOpened();
  await reading().answer([]);
  const making = store.change({ add: 'A' });
  change();

  t.mock.timers.tick(20_000);

  assert.deepEqual(await making, { ok: false, error: 'failed' });
  await reading().answer(['added elsewhere']);
  assert.deepEqual(store.now(), ['added elsewhere']);
});

// …and a browser opens few connections to one viewer: a request that never ends has one of them
test('A list whose answer never comes is given up after a while too', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { viewer } = storeOpened();
  const asked = viewer.waiting();

  t.mock.timers.tick(20_000);

  assert.deepEqual([asked, viewer.waiting()], [['GET /api/words'], []]);
});

test('A change the page cannot make by itself shows once the viewer has made it', async () => {
  Object.assign(globalThis, { window: new EventTarget() });
  const viewer = createViewerByHand();
  const { address, session, parse } = words;
  const store = createViewerStore({ address, session, parse, body: (/** @type {{ sort: string }} */ order) => order });
  await viewer.next('GET /api/words').answer(['B', 'A']);

  void store.change({ sort: 'by name' });
  const [told, meanwhile] = [viewer.next('POST /api/words'), store.now()];
  await told.answer(['A', 'B']);

  assert.deepEqual(told.body, { session: 's1', sort: 'by name' });
  assert.deepEqual([meanwhile, store.now()], [['B', 'A'], ['A', 'B']]);
});

test('What was changed on another device shows as the window is come back to, until the store is let go of', async () => {
  const { viewer, store, reading } = storeOpened();
  await reading().answer(['A']);

  comeBackToTheWindow();
  await reading().answer(['A', 'added elsewhere']);
  store.dispose();
  comeBackToTheWindow();

  assert.deepEqual(store.now(), ['A', 'added elsewhere']);
  assert.deepEqual(viewer.waiting(), []);
});

test('A list asked for in vain is asked for again once the viewer is back; one it told is not, nor one let go of', async () => {
  const { viewer, store, reading } = storeOpened();
  await reading().fail();

  viewerComesBack();
  await reading().answer(['A']);
  viewerComesBack();
  const told = [store.now(), viewer.waiting()];
  comeBackToTheWindow();
  await reading().fail();
  store.dispose();
  viewerComesBack();

  assert.deepEqual([told, viewer.waiting()], [[['A'], []], []]);
});

test('A list read earlier and told later does not take the place of the later one', async () => {
  const { store, reading } = storeOpened();
  const earlier = reading();
  comeBackToTheWindow();

  await reading().answer(['A', 'added elsewhere']);
  await earlier.answer(['A']);

  assert.deepEqual(store.now(), ['A', 'added elsewhere']);
});

// The viewer could answer without the change, not made yet; its answer to the change has the whole list
test('The window come back to while a change is on its way, the list is not read until the change is answered', async () => {
  const { viewer, store, reading, change } = storeOpened();
  await reading().answer([]);
  void store.change({ add: 'A' });

  comeBackToTheWindow();
  const meanwhile = viewer.waiting();
  await change().answer(['A']);
  comeBackToTheWindow();

  assert.deepEqual([meanwhile, viewer.waiting()], [['POST /api/words'], ['GET /api/words']]);
});

test('Read anew, a list takes no answer to what was asked for or told before', async () => {
  const { store, shown, reading, change } = storeOpened();
  const [asked, making] = [reading(), store.change({ add: 'A' })];

  store.reload();
  await asked.answer(['of the desk before']);
  await change().answer(['of the desk before', 'A']);
  await reading().answer(['of this desk']);

  assert.deepEqual(await making, { ok: true });
  assert.deepEqual(shown, [['A'], ['of this desk']]);
});

test('Read anew, a list does not wait for the answer to a change told before', async () => {
  const { store, reading, change } = storeOpened();
  await reading().answer([]);
  void store.change({ add: 'A' });

  store.reload();
  await reading().answer(['of this desk']);
  const atOnce = store.now();
  await change().answer(['of the desk before', 'A']);
  await reading().answer(['of this desk']);

  assert.deepEqual([atOnce, store.now()], [['of this desk'], ['of this desk']]);
});

test('A listener is told of what shows until it stops listening', async () => {
  const { store, reading } = storeOpened();
  /** @type {(readonly string[])[]} */
  const heard = [];
  const stop = store.onChange((list) => void heard.push(list));

  await reading().answer(['A']);
  stop();
  void store.change({ add: 'B' });

  assert.deepEqual(heard, [['A']]);
});
