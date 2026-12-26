import { test } from 'node:test';
import assert from 'node:assert/strict';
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

test('Of two changes in a row the second stays as the first is answered', async () => {
  const { store, shown, change } = storeOpened();

  void store.change({ add: 'A' });
  void store.change({ add: 'B' });
  await change().answer(['A']);
  await change().answer(['A', 'B']);

  assert.deepEqual(shown, [['A'], ['A', 'B'], ['A', 'B']]);
});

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
