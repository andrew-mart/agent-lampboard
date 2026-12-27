import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord, text } from '../public/model/narrow.js';
import { viewerBackEvent } from '../public/view/ask-viewer.js';
import { createViewerStore, unsavedEvent } from '../public/view/viewer-store.js';
import { stillHeld } from '../test-support/still-held.js';
import { createViewerByHand, openBarePage } from '../test-support/viewer-by-hand.js';

/** The lists the stores keep here: words, a change adding one. */
const words = {
  address: '/api/words',
  /** @param {unknown} answer @returns {readonly string[]} */
  parse: (answer) => (Array.isArray(answer) ? answer.filter((one) => typeof one === 'string') : []),
  /** @param {readonly string[]} list @param {{ add: string }} change */
  apply: (list, { add }) => [...list, add],
};

/**
 * A store just opened, its first reading not answered yet, and the lists it showed, each time. Each test has a session of its
 * own, named as the test is: a change one leaves unanswered waits for the next store of the same session.
 * @param {import('node:test').TestContext} t
 */
function storeOpened(t) {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createViewerStore({ ...words, session: t.name });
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

test('A list is empty until the viewer tells it', async (t) => {
  const { store, shown, reading } = storeOpened(t);
  const [before, first] = [store.now(), reading()];

  await first.answer(['A', 'B']);

  assert.deepEqual(first.query, { session: t.name });
  assert.deepEqual([before, store.now(), shown], [[], ['A', 'B'], [['A', 'B']]]);
});

test('A change shows at once and is told to the viewer, whose list then takes the place of what shows', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer(['A']);

  const making = store.change({ add: 'B' });
  const [told, atOnce] = [change(), store.now()];
  await told.answer(['A', 'added elsewhere', 'B']);

  assert.deepEqual(told.body, { session: t.name, change: { add: 'B' } });
  assert.deepEqual([atOnce, store.now()], [['A', 'B'], ['A', 'added elsewhere', 'B']]);
  assert.deepEqual(await making, { ok: true });
});

test('A change stays as a list asked for before it comes', async (t) => {
  const { store, reading } = storeOpened(t);

  void store.change({ add: 'A' });
  await reading().answer(['added elsewhere']);

  assert.deepEqual(store.now(), ['added elsewhere', 'A']);
});

// Told together, the viewer could make them in any order: of two texts of a note the earlier could be the last
test('Changes in a row show at once, and are told one after another, in their order', async (t) => {
  const { viewer, store, reading, change } = storeOpened(t);
  await reading().answer([]);
  void store.change({ add: 'A' });
  void store.change({ add: 'B' });
  const [first, meanwhile] = [change(), viewer.waiting()];

  await first.answer(['A', 'added elsewhere']);
  const shown = store.now();
  const second = change();
  await second.answer(['A', 'added elsewhere', 'B']);

  assert.deepEqual([first.body.change, meanwhile, second.body.change], [{ add: 'A' }, [], { add: 'B' }]);
  assert.deepEqual([shown, store.now()], [['A', 'added elsewhere', 'B'], ['A', 'added elsewhere', 'B']]);
  assert.deepEqual(viewer.waiting(), []);
});

test('A change the viewer refuses goes again, the reason told in its own word; the one after it is told', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer(['A']);
  const making = store.change({ add: 'B' });
  void store.change({ add: 'C' });

  await change().answer({ ok: false, error: 'exists' }, 409);
  const shown = store.now();
  await change().answer(['A', 'C']);

  assert.deepEqual(await making, { ok: false, error: 'exists' });
  assert.deepEqual([shown, store.now()], [['A', 'C'], ['A', 'C']]);
});

test('A change refused, the list is read anew', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer(['A']);
  void store.change({ add: 'B' });

  await change().answer({ ok: false, error: 'exists' }, 409);
  await reading().answer(['A', 'added elsewhere']);

  assert.deepEqual(store.now(), ['A', 'added elsewhere']);
});

test('A change the viewer does not answer stays, and is told again until it is answered, those after it waiting', async (t) => {
  const { viewer, store, reading, change } = storeOpened(t);
  await reading().answer(['A']);
  const making = store.change({ add: 'B' });
  void store.change({ add: 'C' });

  const first = change();
  await first.fail();
  const [outOfReach, meanwhile] = [store.now(), viewer.waiting()];
  t.mock.timers.tick(2000);
  const again = change();
  await again.answer(['A', 'B']);

  assert.deepEqual([outOfReach, meanwhile, store.now()], [['A', 'B', 'C'], [], ['A', 'B', 'C']]);
  assert.deepEqual([await making, viewer.waiting()], [{ ok: true }, ['POST /api/words']]);
  // under the id it went by: the viewer may have made it already
  assert.deepEqual([again.body, again.changeId, typeof again.changeId], [first.body, first.changeId, 'string']);
});

test('A change that waits to be told again is told at once as another is made, or the reader or the viewer is back', async (t) => {
  const { viewer, store, change } = storeOpened(t);
  void store.change({ add: 'A' });
  /** @type {string[][]} */
  const told = [];

  for (const comes of [() => void store.change({ add: 'B' }), comeBackToTheWindow, viewerComesBack]) {
    await change().fail();
    comes();
    told.push(viewer.waiting());
  }

  assert.deepEqual(told, Array(3).fill(['GET /api/words', 'POST /api/words']));
});

// A phone loses requests under way as its browser is put away: such a one neither ends nor fails
test('A change whose answer never comes is given up after a while, and told again', async (t) => {
  const { viewer, store, reading, change } = storeOpened(t);
  await reading().answer([]);
  void store.change({ add: 'A' });
  change();

  t.mock.timers.tick(21_000);
  await new Promise((done) => setImmediate(done));
  t.mock.timers.tick(2000);

  assert.deepEqual([viewer.waiting(), store.now()], [['POST /api/words'], ['A']]);
});

// …and a browser opens few connections to one viewer: a request that never ends has one of them
/** The same list opened once more, and what it shows, each time. @param {string} session */
function openedAgain(session) {
  const store = createViewerStore({ ...words, session });
  /** @type {(readonly string[])[]} */
  const shown = [];
  store.onChange((list) => void shown.push(list));
  return { store, shown };
}
/** What was asked for or told so far has come to the page. */
const settled = () => new Promise((done) => setImmediate(done));

test('A list let go of shows as it was as soon as it is opened again, and is read anew', async (t) => {
  const { store, reading } = storeOpened(t);
  await reading().answer(['A']);
  store.dispose();

  const again = openedAgain(t.name);
  await settled();
  const [atOnce, told] = [again.store.now(), [...again.shown]];
  await reading().answer(['A', 'added elsewhere']);

  assert.deepEqual([atOnce, told, again.shown], [['A'], [['A']], [['A'], ['A', 'added elsewhere']]]);
});

test('A list the viewer has not told yet is not taken for an empty one as it is opened again', async (t) => {
  const { store, reading } = storeOpened(t);
  await reading().fail();
  store.dispose();

  const again = openedAgain(t.name);
  await settled();
  const untold = [...again.shown];
  await reading().answer(['A']);

  assert.deepEqual([untold, again.shown], [[], [['A']]]);
});

test('Shown in two places, a list goes on in the one as the other lets go of it, once for all', async (t) => {
  const { viewer, store, shown, reading } = storeOpened(t);
  const other = openedAgain(t.name);
  await reading().answer(['A']);
  await reading().answer(['A']);

  store.dispose();
  store.dispose();
  comeBackToTheWindow();
  await reading().fail();
  t.mock.timers.tick(2000);
  await reading().fail();
  viewerComesBack();
  await reading().answer(['A', 'added elsewhere']);
  other.store.dispose();
  comeBackToTheWindow();
  viewerComesBack();

  assert.deepEqual([shown, other.shown.at(-1), viewer.waiting()], [[['A'], ['A']], ['A', 'added elsewhere'], []]);
});

test('What waits of a list let go of is told as soon as the viewer is back', async (t) => {
  const { viewer, store, reading, change } = storeOpened(t);
  await reading().answer([]);
  void store.change({ add: 'A' });
  await change().fail();
  store.dispose();

  viewerComesBack();

  assert.deepEqual(viewer.waiting(), ['POST /api/words']);
});

test('A list let go of with a change still waiting shows it when it is opened again, and goes on telling it', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer(['A']);
  void store.change({ add: 'B' });
  await change().fail();

  store.dispose();
  const again = createViewerStore({ ...words, session: t.name });
  const atOnce = again.now();
  /** @type {(readonly string[])[]} */
  const shown = [];
  again.onChange((list) => void shown.push(list));
  await change().answer(['A', 'B', 'added elsewhere']);

  assert.deepEqual([atOnce, shown], [['A', 'B'], [['A', 'B'], ['A', 'B', 'added elsewhere']]]);
});

// The side panel goes on showing a note as its session is left: what is written there then goes by the list let go of
test('A change made through a list let go of is told, and shows as the list is opened again before it is answered', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer(['A']);
  store.dispose();

  void store.change({ add: 'B' });
  const again = createViewerStore({ ...words, session: t.name });
  const atOnce = again.now();
  await change().answer(['A', 'B', 'added elsewhere']);

  assert.deepEqual([atOnce, again.now()], [['A', 'B'], ['A', 'B', 'added elsewhere']]);
});

test('A list let go of for good tells what still waits, and then asks for nothing more', async (t) => {
  const { viewer, store, shown, reading, change } = storeOpened(t);
  await reading().answer(['A']);
  void store.change({ add: 'B' });
  void store.change({ add: 'C' });

  store.dispose();
  await change().fail();
  t.mock.timers.tick(2000);
  await change().answer(['A', 'B']);
  await change().answer({ ok: false, error: 'exists' }, 409);
  comeBackToTheWindow();
  viewerComesBack();

  assert.deepEqual(viewer.waiting(), []);
  assert.deepEqual(shown, [['A'], ['A', 'B'], ['A', 'B', 'C']]);
});

test('The browser is to ask before the page is closed as long as the viewer has not all that was changed', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer([]);
  /** Whether it asks, the page being closed now. */
  const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  const before = asks();

  void store.change({ add: 'A' });
  void store.change({ add: 'B' });
  const waiting = asks();
  await change().fail();
  store.dispose();
  const letGo = asks();
  t.mock.timers.tick(2000);
  await change().answer(['A']);
  const answeredOne = asks();
  await change().answer(['A', 'B']);

  assert.deepEqual([before, waiting, letGo, answeredOne, asks()], [false, true, true, true, false]);
});

test('One list told, the browser asks all the same for another that waits', async (t) => {
  const { viewer, store, change } = storeOpened(t);
  const other = createViewerStore({ ...words, address: '/api/names', session: t.name });
  void store.change({ add: 'A' });
  void other.change({ add: 'Ann' });

  await change().answer(['A']);
  const isAsked = !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  await viewer.next('POST /api/names').answer(['Ann']);

  assert.deepEqual([isAsked, window.dispatchEvent(new Event('beforeunload', { cancelable: true }))], [true, true]);
});

/** What the page is told of changes not saved, as they are. @returns {unknown[]} */
function toldUnsaved() {
  /** @type {unknown[]} */
  const told = [];
  window.addEventListener(unsavedEvent, (event) => {
    if (event instanceof CustomEvent) told.push(event.detail);
  });
  return told;
}

test('The page is told of a change that waits for an answer in vain, until the viewer has it, and of the next one that does', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer([]);
  const told = toldUnsaved();
  const of = `/api/words ${t.name}`;

  void store.change({ add: 'A' });
  await change().answer(['A']);
  const answered = [...told];
  void store.change({ add: 'B' });
  await change().fail();
  void store.change({ add: 'C' });
  await change().fail();
  t.mock.timers.tick(2000);
  await change().answer(['A', 'B']);
  const oneOfTwo = [...told];
  await change().answer(['A', 'B', 'C']);
  const saved = [...told];
  void store.change({ add: 'D' });
  await change().fail();

  assert.deepEqual([answered, oneOfTwo], [[], [{ of, state: 'waits' }]]);
  assert.deepEqual(saved, [{ of, state: 'waits' }, { of, state: 'saved' }]);
  assert.deepEqual(told, [...saved, { of, state: 'waits' }]);
});

// A desk's file broken by a merge, a folder it may not write to: its log says so, and the change is made once that is mended
test('The page is told that the viewer fails at a change, which stays, and is told again until it is made', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer([]);
  const told = toldUnsaved();
  const of = `/api/words ${t.name}`;
  const fail = () => change().answer(undefined, 500);

  const making = store.change({ add: 'A' });
  await change().fail();
  t.mock.timers.tick(2000);
  await fail();
  t.mock.timers.tick(4000);
  await fail();
  const meanwhile = [store.now(), [...told]];
  t.mock.timers.tick(8000);
  await change().answer(['A']);

  assert.deepEqual(meanwhile, [['A'], [{ of, state: 'waits' }, { of, state: 'fails' }]]);
  assert.deepEqual([await making, told.slice(2)], [{ ok: true }, [{ of, state: 'saved' }]]);
});

// It answers with 200, as the viewer does, and in JSON
test('What a login answers in the place of the viewer is no answer: the list stays, and what was changed waits', async (t) => {
  const { viewer, store, shown, reading, change } = storeOpened(t);
  await reading().answer(['A']);
  comeBackToTheWindow();
  await reading().answer({ error: 'login' });
  void store.change({ add: 'B' });
  await change().answer({ error: 'login' });

  t.mock.timers.tick(2000);
  await change().answer(null);
  const flushed = store.flush();
  await change().answer('OK');
  const [hasAll, meanwhile] = [await flushed, store.now()];
  viewerComesBack();
  await change().answer(['A', 'B']);

  assert.deepEqual([hasAll, meanwhile, store.now(), viewer.waiting()], [false, ['A', 'B'], ['A', 'B'], []]);
  assert.deepEqual(shown, [['A'], ['A', 'B'], ['A', 'B']]);
});

test('Whether the viewer has all that was changed: not while it fails at a change', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer([]);
  void store.change({ add: 'A' });

  const hasAll = store.flush();
  await change().answer(undefined, 500);

  assert.equal(await hasAll, false);
});

test('The page is told of a change refused, and why', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer([]);
  const told = toldUnsaved();

  void store.change({ add: 'A' });
  await change().answer({ ok: false, error: 'Too long' }, 413);

  assert.deepEqual(told, [{ of: `/api/words ${t.name}`, state: 'refused', why: 'Too long' }]);
});

test('The page is told where what was changed is, if the viewer had to put it somewhere else', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  /** @param {readonly string[]} list @param {{ add: string }} change */
  const elsewhere = (list, { add }) => (list.includes(`${add}, again`) ? `${add} was there: it is there again.` : undefined);
  const store = createViewerStore({ ...words, session: t.name, elsewhere });
  await viewer.next('GET /api/words').answer([]);
  const told = toldUnsaved();

  void store.change({ add: 'A' });
  void store.change({ add: 'B' });
  await viewer.answersEach('POST /api/words', [['A'], ['A', 'B, again']]);

  assert.deepEqual(told, [{ of: `/api/words ${t.name}`, state: 'elsewhere', where: 'B was there: it is there again.' }]);
});

test('A change that does not show until it is made is its maker\'s to speak of: the page is told nothing', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const { address, parse } = words;
  const store = createViewerStore({ address, session: t.name, parse });
  const told = toldUnsaved();

  const [refused, unanswered] = [store.change({ sort: 'by size' }), store.change({ sort: 'by name' })];
  await viewer.next('POST /api/words').answer({ ok: false, error: 'no-size' }, 404);
  await viewer.next('POST /api/words').fail();
  await viewer.next('POST /api/words').fail();

  assert.deepEqual([await refused, await unanswered], [{ ok: false, error: 'no-size' }, { ok: false, error: 'no-answer' }]);
  assert.deepEqual(told, []);
});

test('A refusal its caller has words for is the caller\'s to say, unless it comes after the change was told in vain', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createViewerStore({ ...words, session: t.name, refusals: { exists: 'It is there already.' } });
  await viewer.next('GET /api/words').answer([]);
  const told = toldUnsaved();

  void store.change({ add: 'A' });
  await viewer.next('POST /api/words').answer({ ok: false, error: 'exists' }, 409);
  const atOnce = [...told];
  void store.change({ add: 'B' });
  await viewer.next('POST /api/words').fail();
  t.mock.timers.tick(2000);
  await viewer.next('POST /api/words').answer({ ok: false, error: 'exists' }, 409);

  const of = `/api/words ${t.name}`;
  assert.deepEqual([atOnce, told], [[], [{ of, state: 'waits' }, { of, state: 'refused', why: 'It is there already.' }]]);
});

test('Whatever a change is refused for is said where it was made, if that is so for such a change, unless it was told in vain before', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createViewerStore({ ...words, session: t.name, isSaidThere: ({ add }) => add.startsWith('A') });
  await viewer.next('GET /api/words').answer([]);
  const told = toldUnsaved();
  const tooLong = () => viewer.next('POST /api/words').answer({ ok: false, error: 'Too long' }, 413);
  const seen = [];

  void store.change({ add: 'A' });
  await tooLong();
  seen.push(told.splice(0));
  void store.change({ add: 'B' });
  await tooLong();
  seen.push(told.splice(0));
  void store.change({ add: 'A again' });
  await viewer.next('POST /api/words').fail();
  t.mock.timers.tick(2000);
  await tooLong();
  seen.push(told.splice(0));

  const refused = { of: `/api/words ${t.name}`, state: 'refused', why: 'Too long' };
  assert.deepEqual(seen, [[], [refused], [{ of: refused.of, state: 'waits' }, refused]]);
});

// Another desk is not taken up, nor a note moved there, before the viewer has what was changed at this one
test('Whether the viewer has all that was changed is told once it has, or as soon as it leaves a change unanswered', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer([]);
  /** @type {boolean[]} */
  const told = [];
  const ask = () => void store.flush().then((hasAll) => void told.push(hasAll));
  ask();
  await new Promise((done) => setImmediate(done));
  const withNothingWaiting = [...told];

  void store.change({ add: 'A' });
  void store.change({ add: 'B' });
  ask();
  await change().answer(['A']);
  const withOneAnswered = [...told];
  await change().fail();
  const unanswered = [...told];
  // told at once, not in its turn
  ask();
  await change().answer(['A', 'B']);

  assert.deepEqual([withNothingWaiting, withOneAnswered, unanswered, told], [[true], [true], [true, false], [true, false, true]]);
});

test('A list whose answer never comes is given up after a while too', (t) => {
  const { viewer } = storeOpened(t);
  const asked = viewer.waiting();

  t.mock.timers.tick(20_000);

  assert.deepEqual([asked, viewer.waiting()], [['GET /api/words'], []]);
});

test('A change the page cannot make by itself shows once the viewer has made it', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const { address, parse } = words;
  const store = createViewerStore({ address, session: t.name, parse, body: (/** @type {{ sort: string }} */ order) => order });
  await viewer.next('GET /api/words').answer(['B', 'A']);

  void store.change({ sort: 'by name' });
  const [told, meanwhile] = [viewer.next('POST /api/words'), store.now()];
  await told.answer(['A', 'B']);

  assert.deepEqual(told.body, { session: t.name, sort: 'by name' });
  assert.deepEqual([meanwhile, store.now()], [['B', 'A'], ['A', 'B']]);
});

// Its reader has seen nothing come of it, and may have gone on: it is not to be made minutes later
test('Such a change not answered is told once more, and then its maker is told that no answer came', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const { address, parse } = words;
  const store = createViewerStore({ address, session: t.name, parse });
  await viewer.next('GET /api/words').answer(['B', 'A']);

  const [lost, late] = [store.change({ sort: 'by name' }), store.change({ sort: 'by date' })];
  const first = viewer.next('POST /api/words');
  await first.fail();
  const again = viewer.next('POST /api/words');
  await again.answer(['A', 'B']);
  // by a login in the place of the viewer
  await viewer.next('POST /api/words').answer({ error: 'login' });
  await viewer.next('POST /api/words').fail();

  assert.deepEqual([again.body, again.changeId], [first.body, first.changeId]);
  assert.deepEqual([await lost, await late], [{ ok: true }, { ok: false, error: 'no-answer' }]);
  assert.deepEqual(viewer.waiting(), ['GET /api/words']);
});

test('What was changed on another device shows as the window is come back to, until the store is let go of', async (t) => {
  const { viewer, store, reading } = storeOpened(t);
  await reading().answer(['A']);

  comeBackToTheWindow();
  await reading().answer(['A', 'added elsewhere']);
  store.dispose();
  comeBackToTheWindow();

  assert.deepEqual(store.now(), ['A', 'added elsewhere']);
  assert.deepEqual(viewer.waiting(), []);
});

test('A list asked for in vain is asked for again soon, until the viewer tells it or it is let go of', async (t) => {
  const { viewer, store, reading } = storeOpened(t);
  await reading().fail();
  const atOnce = viewer.waiting();
  t.mock.timers.tick(2000);
  await reading().fail();
  t.mock.timers.tick(4000);
  await reading().answer(['A']);
  t.mock.timers.tick(60_000);
  const told = [store.now(), viewer.waiting()];

  comeBackToTheWindow();
  comeBackToTheWindow();
  const [waitedFor, onItsWay] = [reading(), reading()];
  await waitedFor.fail();
  store.dispose();
  await onItsWay.fail();
  t.mock.timers.tick(60_000);

  assert.deepEqual([atOnce, told, viewer.waiting()], [[], [['A'], []], []]);
});

for (const { what, request, isChanged } of [
  { what: 'A list asked for', request: 'GET /api/words', isChanged: false },
  { what: 'A change told', request: 'POST /api/words', isChanged: true },
]) {
  test(`${what} in vain for long is tried again soon once its reader is back`, async (t) => {
    const { viewer, store, reading } = storeOpened(t);
    if (isChanged) {
      await reading().answer([]);
      void store.change({ add: 'A' });
    }
    await viewer.next(request).fail();
    for (const wait of [2000, 4000, 8000]) {
      t.mock.timers.tick(wait);
      await viewer.next(request).fail();
    }

    comeBackToTheWindow();
    await viewer.next(request).fail();
    t.mock.timers.tick(2000);

    assert.deepEqual(viewer.waiting(), [request]);
  });
}

test('A change told in vain is told again soon, however long the one before it was told', async (t) => {
  const { viewer, store, reading, change } = storeOpened(t);
  await reading().answer([]);
  void store.change({ add: 'A' });
  void store.change({ add: 'B' });
  for (const wait of [2000, 4000, 8000]) {
    await change().fail();
    t.mock.timers.tick(wait);
  }
  await change().answer(['A']);

  await change().fail();
  t.mock.timers.tick(2000);

  assert.deepEqual(viewer.waiting(), ['POST /api/words']);
});

test('The answer to an earlier reading does not end the asking for a later one', async (t) => {
  const { viewer, store, reading } = storeOpened(t);
  const earlier = reading();
  comeBackToTheWindow();
  await reading().fail();

  await earlier.answer(['A']);
  t.mock.timers.tick(2000);

  assert.deepEqual([store.now(), viewer.waiting()], [['A'], ['GET /api/words']]);
});

test('A list asked for in vain is asked for again once the viewer is back; one it told is not, nor one let go of', async (t) => {
  const { viewer, store, reading } = storeOpened(t);
  await reading().fail();

  viewerComesBack();
  await reading().answer(['A']);
  viewerComesBack();
  const told = [store.now(), viewer.waiting()];
  comeBackToTheWindow();
  await reading().fail();
  store.dispose();
  viewerComesBack();
  t.mock.timers.tick(60_000);

  assert.deepEqual([told, viewer.waiting()], [[['A'], []], []]);
});

test('A list read earlier and told later does not take the place of the later one', async (t) => {
  const { store, reading } = storeOpened(t);
  const earlier = reading();
  comeBackToTheWindow();

  await reading().answer(['A', 'added elsewhere']);
  await earlier.answer(['A']);

  assert.deepEqual(store.now(), ['A', 'added elsewhere']);
});

test('A list read in vain is not asked for again once the answer to a change has told it', async (t) => {
  const { viewer, store, reading, change } = storeOpened(t);
  await reading().fail();

  void store.change({ add: 'A' });
  await change().answer(['A', 'added elsewhere']);
  t.mock.timers.tick(60_000);

  assert.deepEqual([store.now(), viewer.waiting()], [['A', 'added elsewhere'], []]);
});

test('An earlier reading that comes to nothing is not made up for: a later one is on its way', async (t) => {
  const { viewer, reading } = storeOpened(t);
  const earlier = reading();
  comeBackToTheWindow();

  await earlier.fail();
  await reading().answer(['A']);
  t.mock.timers.tick(60_000);

  assert.deepEqual(viewer.waiting(), []);
});

// The viewer could answer without the change, not made yet; its answer to the change has the whole list
test('The window come back to while a change is on its way, the list is not read until the change is answered', async (t) => {
  const { viewer, store, reading, change } = storeOpened(t);
  await reading().answer([]);
  void store.change({ add: 'A' });

  comeBackToTheWindow();
  const meanwhile = viewer.waiting();
  await change().answer(['A']);
  comeBackToTheWindow();

  assert.deepEqual([meanwhile, viewer.waiting()], [['POST /api/words'], ['GET /api/words']]);
});

test('Read anew, a list takes no answer to what was asked for or told before', async (t) => {
  const { store, shown, reading, change } = storeOpened(t);
  const [asked, making] = [reading(), store.change({ add: 'A' })];

  store.reload();
  await asked.answer(['asked before']);
  await change().answer(['asked before', 'A']);
  // asked for before the change was made, and since
  await reading().answer(['read anew']);
  await reading().answer(['read anew']);

  assert.deepEqual(await making, { ok: true });
  assert.deepEqual(shown, [['A'], ['read anew', 'A'], ['read anew']]);
});

test('Read anew, a list does not wait for the answer to a change told before, which stays over it until then', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer([]);
  void store.change({ add: 'A' });

  store.reload();
  await reading().answer(['read anew']);
  const atOnce = store.now();
  await change().answer(['asked before', 'A']);
  await reading().answer(['read anew']);

  assert.deepEqual([atOnce, store.now()], [['read anew', 'A'], ['read anew']]);
});

test('A list changed by the first to hear of it is told to the others as it is then', async (t) => {
  const { store, reading } = storeOpened(t);
  store.onChange((list) => {
    if (list.length === 1) void store.change({ add: 'B' });
  });
  /** @type {(readonly string[])[]} */
  const heard = [];
  store.onChange((list) => void heard.push(list));

  await reading().answer(['A']);

  assert.deepEqual(heard.at(-1), ['A', 'B']);
});

test('A listener is told of what shows until it stops listening', async (t) => {
  const { store, reading } = storeOpened(t);
  /** @type {(readonly string[])[]} */
  const heard = [];
  const hear = (/** @type {readonly string[]} */ list) => void heard.push(list);
  const stop = store.onChange(hear);

  await reading().answer(['A']);
  stop();
  void store.change({ add: 'B' });
  store.onChange(hear)();
  await settled();

  assert.deepEqual(heard, [['A']]);
});

// The flags of a session's messages are kept by one store as long as its feed is there, and each visit to it listens anew
test('A listener that listens no more is held no more, though others go on with the store', async (t) => {
  const { store } = storeOpened(t);
  /** @type {WeakRef<object>[]} */
  const views = [];
  const visit = () => {
    const view = { shows: 'a long feed' };
    views.push(new WeakRef(view));
    store.onChange(() => void view.shows)();
  };
  for (let visits = 0; visits < 5; visits += 1) visit();

  assert.equal(await stillHeld(views), 0);
  assert.deepEqual(store.now(), []);
});

/** How many hear of the window: that it is come back to, and that the viewer is back. */
const hearing = () => ['focus', viewerBackEvent].map((event) => getEventListeners(window, event).length);

test('A list let go of hears no more of the window once nothing of it waits, whoever changes it by then', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer(['A']);
  const shown = hearing();
  void store.change({ add: 'B' });
  store.dispose();
  const waiting = hearing();
  await change().answer(['A', 'B']);
  const told = hearing();

  void store.change({ add: 'C' });
  const again = hearing();
  await change().answer({ ok: false, error: 'exists' }, 409);

  assert.deepEqual([shown, waiting, told, again, hearing()], [[1, 1], [1, 1], [0, 0], [1, 1], [0, 0]]);
});

/** Lists of so many sessions opened and let go of, one after another, each told. @param {ReturnType<typeof createViewerByHand>} viewer @param {string} name @param {number} count */
async function othersLeft(viewer, name, count) {
  for (let at = 0; at < count; at += 1) {
    const store = createViewerStore({ ...words, session: `${name}, session ${at}` });
    await viewer.next('GET /api/words').answer([`of session ${at}`]);
    store.dispose();
  }
}

test('Of the lists let go of the last ones stay, to show at once as their sessions are come back to, and no others', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  /** @type {WeakRef<object>[]} */
  const lists = [];
  const visit = async (/** @type {string} */ session) => {
    const store = createViewerStore({ ...words, session });
    await viewer.next('GET /api/words').answer(['A']);
    lists.push(new WeakRef(store.now()));
    store.dispose();
  };
  await visit(`${t.name}, long ago`);
  await othersLeft(viewer, t.name, 60);
  await visit(`${t.name}, lately`);
  await othersLeft(viewer, `${t.name} again`, 60);

  assert.deepEqual([await stillHeld(lists.slice(0, 1)), await stillHeld(lists.slice(1))], [0, 1]);
  assert.deepEqual(createViewerStore({ ...words, session: `${t.name}, lately` }).now(), ['A']);
});

// The side panel has a note still, and its session's notes with it, long after the session was left
test('A list that somebody has still is the same one as its session is come back to, however many were left since', async (t) => {
  const { viewer, store, reading, change } = storeOpened(t);
  await reading().answer(['A']);
  store.dispose();
  await othersLeft(viewer, t.name, 120);
  await stillHeld([]);

  const again = openedAgain(t.name);
  const atOnce = again.store.now();
  await reading().answer(['A']);
  void store.change({ add: 'B' });
  const both = [store.now(), again.store.now()];
  await change().answer(['A', 'B']);

  assert.deepEqual([atOnce, both, again.store.now()], [['A'], [['A', 'B'], ['A', 'B']], ['A', 'B']]);
});

test('All who hear of a list for good hear of it after it was held no more, and was read anew', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  /** @type {string[]} */
  const heard = [];
  /** @param {readonly string[]} listeners - told of it for good from this visit on */
  const visit = async (listeners) => {
    const store = createViewerStore({ ...words, session: t.name });
    for (const name of listeners) store.hearForGood(() => void heard.push(name));
    await viewer.next('GET /api/words').answer(['A']);
    store.dispose();
  };
  await visit(['panel', 'dock']);
  await othersLeft(viewer, t.name, 120);
  await stillHeld([]);

  await visit([]);

  assert.deepEqual(heard, ['panel', 'dock', 'panel', 'dock']);
});

// ---------- Lists with a name, as the notes have that of their desk: one for all the sessions that have it in common

/** The words of a name, as the viewer tells them; none: the session's own have no name. */
/** @param {string | undefined} of @param {readonly string[]} list */
const wordsOf = (of, ...list) => ({ of, words: list });
/** A list the viewer cannot read, or change: it tells the name alone. @param {string} of */
const failsAt = (of) => /** @type {const} */ ([{ ok: false, error: 'viewer-failed', of }, 500]);
/** The lists of a name, which sessions have in common. */
const named = {
  address: '/api/words',
  isInCommon: true,
  /** @param {unknown} answer */
  isKept: (answer) => isRecord(answer) && Array.isArray(answer.words),
  /** @param {unknown} answer */
  nameIn: (answer) => (isRecord(answer) ? text(answer.of) : undefined),
  /** @param {unknown} answer */
  namesBefore: (answer) => (isRecord(answer) && Array.isArray(answer.was) ? answer.was : []),
  /** @param {unknown} answer @param {readonly string[]} [before] */
  parse: (answer, before = []) => (isRecord(answer) && Array.isArray(answer.words) ? words.parse(answer.words) : before),
  /** @param {readonly string[]} list @param {{ add: string }} change */
  apply: (list, { add }) => (list.includes(add) ? list : [...list, add]),
  /** @param {{ add: string }} change @param {string | undefined} of */
  body: (change, of) => ({ of, change }),
};

/**
 * The stores of two sessions, whose lists the viewer names as it answers.
 * @param {import('node:test').TestContext} t
 */
function storesOfTwo(t) {
  openBarePage(t);
  const viewer = createViewerByHand();
  const [reading, change] = [() => viewer.next('GET /api/words'), () => viewer.next('POST /api/words')];
  /** @param {string} session */
  const open = (session) => createViewerStore({ ...named, session });
  return {
    viewer,
    reading,
    change,
    open,
    /** A store of a session whose list the viewer tells first. @param {string} session @param {ReturnType<typeof wordsOf>} answer */
    async openAt(session, answer) {
      const store = open(session);
      await reading().answer(answer);
      return store;
    },
    ann: `${t.name}, Ann's`,
    ben: `${t.name}, Ben's`,
    desk: `${t.name}, the desk`,
    another: `${t.name}, another desk`,
  };
}

test('What sessions have in common is one list: changed beside one it shows at the others at once, and is told as that one\'s', async (t) => {
  const { ann, ben, openAt, change, desk } = storesOfTwo(t);
  const first = await openAt(ann, wordsOf(desk, 'A'));
  first.dispose();
  const second = await openAt(ben, wordsOf(desk, 'A'));
  /** What the first is told of, though it was left. @type {(readonly string[])[]} */
  const heard = [];
  first.hearForGood(() => void heard.push(first.now()));

  void second.change({ add: 'B' });
  void first.change({ add: 'C' });
  const [shown, heardOf] = [[first.now(), second.now()], [...heard]];
  const told = change();
  await told.answer(wordsOf(desk, 'A', 'B'));

  assert.deepEqual([shown, heardOf], [[['A', 'B', 'C'], ['A', 'B', 'C']], [['A', 'B'], ['A', 'B', 'C']]]);
  assert.deepEqual([told.body, change().body], [{ session: ben, of: desk, change: { add: 'B' } }, { session: ann, of: desk, change: { add: 'C' } }]);
});

test('What sessions have in common is read as that of the one shown, though what was changed beside another waits', async (t) => {
  const { viewer, ann, ben, openAt, reading, change, desk } = storesOfTwo(t);
  const first = await openAt(ann, wordsOf(desk, 'A'));
  void first.change({ add: 'B' });
  await change().fail();
  first.dispose();
  const second = await openAt(ben, wordsOf(desk, 'A'));
  await change().fail();

  comeBackToTheWindow();
  const asked = reading();
  await asked.answer(wordsOf(desk, 'A', 'added elsewhere'));

  assert.deepEqual([asked.query, viewer.waiting()], [{ session: ben }, ['POST /api/words']]);
  assert.deepEqual([first.now(), second.now()], Array(2).fill(['A', 'added elsewhere', 'B']));
});

test('Sessions have each their own list of a name, unless they have it in common', async (t) => {
  const { viewer, ann, ben, desk } = storesOfTwo(t);
  const [first, second] = [ann, ben].map((session) => createViewerStore({ ...named, isInCommon: false, session }));
  assert.ok(first && second);
  await viewer.answersEach('GET /api/words', [wordsOf(desk, 'A'), wordsOf(desk, 'B')]);

  void first.change({ add: 'C' });

  assert.deepEqual([first.now(), second.now()], [['A', 'C'], ['B']]);
});

// The list is on its way still; or there is none, and the first word makes it
test('What was changed before the viewer named the list is in the one it names, and is told again as of that, once', async (t) => {
  const { ann, ben, open, openAt, reading, change, desk } = storesOfTwo(t);
  const first = await openAt(ann, wordsOf(desk, 'A'));
  const second = open(ben);
  void second.change({ add: 'B' });
  const toldBefore = change();
  const hasAll = second.flush();

  await reading().answer(wordsOf(desk, 'A'));
  const inCommon = [first.now(), second.now()];
  const toldAgain = change();
  await toldBefore.answer(wordsOf(desk, 'A', 'B'));
  await toldAgain.answer(wordsOf(desk, 'A', 'B', 'C'));

  assert.deepEqual([inCommon, await hasAll], [[['A', 'B'], ['A', 'B']], false]);
  assert.deepEqual([toldBefore.body, toldAgain.body], [{ session: ben, change: { add: 'B' } }, { session: ben, of: desk, change: { add: 'B' } }]);
  assert.equal(toldAgain.changeId, toldBefore.changeId, 'under its id, by which the viewer makes it once');
  assert.deepEqual([first.now(), second.now()], Array(2).fill(['A', 'B', 'C']));
});

test('What is of the session itself goes along to its next list, and what comes of it ends nothing that waits in the one before', async (t) => {
  const { viewer, reading, change, ben, desk, another } = storesOfTwo(t);
  /** @param {{ add: string }} change */
  const goesAlong = ({ add }) => add.startsWith('own');
  const store = createViewerStore({ ...named, isInCommon: false, goesAlong, session: ben });
  await reading().answer(wordsOf(desk));
  for (const add of ['own A', 'B', 'own C']) void store.change({ add });
  const first = change();

  store.reload(another);
  await reading().answer(wordsOf(another, 'Z'));
  const [shown, again] = [store.now(), change()];
  await first.answer(wordsOf(another, 'Z', 'own A'));
  const ofDesk = change();
  await again.answer(wordsOf(another, 'Z', 'own A'));

  assert.deepEqual([shown, again.changeId], [['Z', 'own A', 'own C'], first.changeId]);
  assert.deepEqual([first, ofDesk, again, change()].map(({ body }) => [body.of, body.change]), [
    [desk, { add: 'own A' }],
    [desk, { add: 'B' }],
    [another, { add: 'own A' }],
    [another, { add: 'own C' }],
  ]);
  assert.deepEqual([store.now(), viewer.waiting()], [['Z', 'own A', 'own C'], []]);
});

test('What is made of a list that had no name is in the one that the viewer names, with what was changed since', async (t) => {
  const { viewer, ben, openAt, change, desk } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(undefined));
  const making = store.change({ add: 'A' });
  void store.change({ add: 'B' });

  await change().answer(wordsOf(desk, 'A'));
  const next = change();
  await next.answer(wordsOf(desk, 'A', 'B'));

  assert.deepEqual([await making, next.body], [{ ok: true }, { session: ben, of: desk, change: { add: 'B' } }]);
  assert.deepEqual([store.name(), store.now(), viewer.waiting()], [desk, ['A', 'B'], []]);
});

// Another desk was taken up beside it, here or elsewhere
test('What was changed in a list stays with it, and is told as of it, though its session has another one by then', async (t) => {
  const { ann, ben, openAt, reading, change, desk, another } = storesOfTwo(t);
  const [first, second] = [await openAt(ann, wordsOf(desk, 'A')), await openAt(ben, wordsOf(desk, 'A'))];
  void second.change({ add: 'B' });
  const told = change();

  second.reload(another);
  await reading().answer(wordsOf(another, 'Z'));
  const meanwhile = [first.now(), second.now()];
  // it tells what the session has by now, whatever was changed
  await told.answer(wordsOf(another, 'Z'));

  assert.deepEqual([meanwhile, told.body.of], [[['A', 'B'], ['Z']], desk]);
  assert.deepEqual([first.now(), second.now()], [['A', 'B'], ['Z']]);
  assert.deepEqual(reading().query, { session: ann }, 'the list is read as that of the one shown, for nobody has told it since');
});

// Another desk was taken up elsewhere, and the answer to the change is the first to say so
test('What was changed in a list stays in sight of all who are shown it, though its session goes over to another one with the answer', async (t) => {
  const { ann, ben, openAt, reading, change, desk, another } = storesOfTwo(t);
  const [first, second] = [await openAt(ann, wordsOf(desk, 'A')), await openAt(ben, wordsOf(desk, 'A'))];
  /** @type {(readonly string[])[]} */
  const shown = [];
  first.onChange((list) => void shown.push(list));
  for (const add of ['B', 'C']) void second.change({ add });

  await change().answer(wordsOf(another, 'Z'));
  await change().answer(wordsOf(another, 'Z'));
  await reading().answer(wordsOf(desk, 'A', 'B', 'C'));

  assert.equal(second.name(), another);
  assert.deepEqual(shown.filter((list) => !list.includes('B') || !list.includes('C')), [['A', 'B']], 'but for C not made yet');
});

test('What was made in a list that nobody has told since stays in it as more is changed there', async (t) => {
  const { ann, ben, openAt, change, desk, another } = storesOfTwo(t);
  const [first, second] = [await openAt(ann, wordsOf(desk, 'A')), await openAt(ben, wordsOf(desk, 'A'))];
  void second.change({ add: 'B' });
  await change().answer(wordsOf(another, 'Z'));

  void first.change({ add: 'C' });

  assert.deepEqual(first.now(), ['A', 'B', 'C']);
});

// The viewer has several requests at once, and answers a question before it has made the change that was told first
test('A change made beside one session is not taken away by an answer to what was asked beside another before it was made', async (t) => {
  const { ann, ben, openAt, reading, change, desk } = storesOfTwo(t);
  const [first, second] = [await openAt(ann, wordsOf(desk, 'A')), await openAt(ben, wordsOf(desk, 'A'))];
  void first.change({ add: 'B' });
  comeBackToTheWindow();
  await change().answer(wordsOf(desk, 'A', 'B'));

  await reading().answer(wordsOf(desk, 'A'));
  const answeredLate = [first.now(), second.now()];
  first.dispose();
  comeBackToTheWindow();
  await reading().answer(wordsOf(desk, 'A'));

  assert.deepEqual([answeredLate, second.now()], [[['A', 'B'], ['A', 'B']], ['A']]);
});

test('What waits in a list that no session has any more goes on being told, and shows at the next session that has it', async (t) => {
  const { viewer, ann, ben, openAt, reading, change, desk, another } = storesOfTwo(t);
  const second = await openAt(ben, wordsOf(desk, 'A'));
  void second.change({ add: 'B' });
  const hasAll = second.flush();
  second.reload(another);
  await reading().answer(wordsOf(another, 'Z'));
  const isTold = await Promise.race([hasAll, settled().then(() => 'not told yet')]);
  await change().fail();
  second.dispose();
  await stillHeld([]);

  const first = await openAt(ann, wordsOf(desk, 'A'));
  const atOnce = first.now();
  t.mock.timers.tick(2000);
  await change().answer(wordsOf(another, 'Z'));

  assert.deepEqual([isTold, await hasAll], ['not told yet', false]);
  assert.deepEqual([atOnce, first.now(), viewer.waiting()], [['A', 'B'], ['A', 'B'], ['GET /api/words']]);
});

test('An answer is taken by the list that it names, and not by the one that was asked for', async (t) => {
  const { ann, ben, openAt, reading, desk, another } = storesOfTwo(t);
  const first = await openAt(ann, wordsOf(desk, 'A'));
  first.dispose();
  const second = await openAt(ben, wordsOf(desk, 'A'));

  comeBackToTheWindow();
  await reading().answer(wordsOf(another, 'Z'));

  assert.deepEqual([first.now(), second.now(), second.name()], [['A'], ['Z'], another]);
});

test('A list that a session is told to have shows at once as it is known, whatever was asked before says', async (t) => {
  const { ann, ben, openAt, reading, desk, another } = storesOfTwo(t);
  await openAt(ann, wordsOf(another, 'Z'));
  const store = await openAt(ben, wordsOf(desk, 'A'));
  /** @type {(readonly string[])[]} */
  const shown = [];
  store.onChange((list) => void shown.push(list));
  await settled();
  comeBackToTheWindow();
  await reading().answer(wordsOf(another, 'Z'));
  const askedBefore = reading();

  store.reload(another);
  const atOnce = store.now();
  await askedBefore.answer(wordsOf(desk, 'A', 'B'));
  const name = store.name();
  await reading().answer(wordsOf(another, 'Z', 'Y'));

  assert.deepEqual([atOnce, name, shown], [['Z'], another, [['A'], ['Z'], ['Z', 'Y']]]);
});

test('A list that is not told yet shows nothing in place of the one before, until it is', async (t) => {
  const { ben, openAt, reading, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  /** @type {(readonly string[])[]} */
  const shown = [];
  store.onChange((list) => void shown.push(list));
  await settled();

  store.reload(another);
  const untold = [store.now(), [...shown]];
  await reading().answer(wordsOf(another, 'Z'));

  assert.deepEqual([untold, shown], [[[], [['A']]], [['A'], ['Z']]]);
});

test('What is in the list before stands until the one taken up is told, though the viewer fails meanwhile at what was changed before', async (t) => {
  const { ben, openAt, reading, change, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  /** @type {(readonly string[])[]} */
  const shown = [];
  store.onChange((list) => void shown.push(list));
  await settled();
  void store.change({ add: 'B' });
  await change().fail();
  store.reload(another);

  t.mock.timers.tick(2000);
  await change().answer(...failsAt(another));
  const meanwhile = shown.at(-1);
  await reading().answer(wordsOf(another, 'Z'));

  assert.deepEqual([meanwhile, shown.at(-1)], [['A', 'B'], ['Z']]);
});

test('A session goes over to another list once it is known what is in that, or that it cannot be read: what is changed until then is in the one before', async (t) => {
  const { ben, openAt, reading, change, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  /** @type {(readonly string[])[]} */
  const shown = [];
  store.onChange((list) => void shown.push(list));
  void store.change({ add: 'B' });

  await change().answer(...failsAt(another));
  void store.change({ add: 'C' });
  const onItsWay = [store.name(), shown.at(-1)];
  await reading().answer({ of: another });

  assert.deepEqual([onItsWay, [store.name(), shown.at(-1)]], [[desk, ['A', 'B', 'C']], [another, []]]);
});

// A desk whose file is broken by a merge: the viewer can say which it is, and no more
test('A list the viewer cannot read has what is changed meanwhile, and keeps it though its session has another one by the time it can', async (t) => {
  const { viewer, ben, open, reading, change, desk, another } = storesOfTwo(t);
  const store = open(ben);
  await reading().answer(...failsAt(desk));
  const name = store.name();
  void store.change({ add: 'A' });
  await change().answer(...failsAt(desk));
  const waiting = store.now();

  t.mock.timers.tick(2000);
  await change().answer(...failsAt(another));
  await reading().answer(wordsOf(another, 'Z'));
  const left = [store.name(), store.now()];
  t.mock.timers.tick(4000);
  const told = change();
  await told.answer(wordsOf(another, 'Z'));

  assert.deepEqual([name, waiting, left], [desk, ['A'], [another, ['Z']]]);
  assert.deepEqual([told.body, store.now(), viewer.waiting()], [{ session: ben, of: desk, change: { add: 'A' } }, ['Z'], []]);
});

// Made at a desk that can be read, it is answered with the one that the session is at by then
test('A change is made though the viewer only names the list that the session has by then, for it cannot read that', async (t) => {
  const { viewer, ben, openAt, reading, change, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  const making = store.change({ add: 'B' });
  void store.change({ add: 'C' });

  await change().answer({ of: another });
  await change().answer({ of: another });
  await reading().answer({ of: another });

  assert.deepEqual([await making, store.name(), viewer.waiting()], [{ ok: true }, another, []]);
});

test('The list a session has by now is asked for until it is told, whatever fails at the one before', async (t) => {
  const { viewer, ben, openAt, reading, change, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  void store.change({ add: 'B' });
  store.reload(another);
  await change().fail();
  t.mock.timers.tick(1000);
  await reading().fail();
  t.mock.timers.tick(1000);

  await change().answer(...failsAt(another));
  t.mock.timers.tick(1000);

  assert.deepEqual(viewer.waiting(), ['GET /api/words']);
});

test('What fails beside a session that nobody is shown has nothing read for it', async (t) => {
  const { viewer, ben, openAt, change, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  void store.change({ add: 'B' });
  store.dispose();

  await change().answer(...failsAt(another));

  assert.deepEqual(viewer.waiting(), []);
});

test('A list the viewer cannot read is read again soon', async (t) => {
  const { viewer, ben, open, reading, desk } = storesOfTwo(t);
  const store = open(ben);
  await reading().answer(...failsAt(desk));
  const atOnce = viewer.waiting();

  t.mock.timers.tick(2000);
  await reading().answer(wordsOf(desk, 'A'));

  assert.deepEqual([atOnce, store.now()], [[], ['A']]);
});

// A desk was moved to another folder, on another device
test('A list that has another name by now is the same one: what waits in it stays in sight beside each session that has it, and is told by the new name', async (t) => {
  const { viewer, ann, ben, openAt, change, desk, another } = storesOfTwo(t);
  const [first, second] = [await openAt(ann, wordsOf(desk, 'A')), await openAt(ben, wordsOf(desk, 'A'))];
  for (const add of ['B', 'C']) void second.change({ add });
  /** @type {(readonly string[])[]} */
  const shown = [];
  for (const store of [first, second]) store.hearForGood(() => void shown.push(store.now()));
  const hasAll = second.flush();

  await change().answer({ ...wordsOf(another, 'A', 'B'), was: ['the first one', desk] });
  const names = [first, second].map((store) => store.name());
  const next = change();
  await next.answer({ ...wordsOf(another, 'A', 'B', 'C'), was: [desk] });

  assert.deepEqual([names, next.body], [[another, another], { session: ben, of: another, change: { add: 'C' } }]);
  assert.deepEqual([shown.filter((list) => list.join() !== 'A,B,C'), first.now(), second.now()], [[], ['A', 'B', 'C'], ['A', 'B', 'C']]);
  assert.deepEqual([await hasAll, viewer.waiting()], [true, []]);
});

// The window was come back to just before the desk was moved here, over a slow line
test('An answer that comes too late to name the list of a session leaves what waits in that in sight as the next one names it', async (t) => {
  const { ben, openAt, change, reading, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  comeBackToTheWindow();
  const askedBefore = reading();
  void store.change({ add: 'B' });
  await change().fail();
  store.reload();

  await askedBefore.answer({ ...wordsOf(another, 'A'), was: [desk] });
  const late = store.name();
  await reading().answer({ ...wordsOf(another, 'A'), was: [desk] });

  assert.deepEqual([late, store.name(), store.now()], [desk, another, ['A', 'B']]);
});

// The last words of a note that was removed, or a step of the history undone, are told by what the page knew of its desk
test('A list is changed by a name that it had before too, but no longer once another one has that', async (t) => {
  const { ann, ben, openAt, change, reading, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  comeBackToTheWindow();
  await reading().answer({ ...wordsOf(another, 'A'), was: [desk] });

  void store.change({ add: 'B' }, { name: desk });
  const renamed = [store.now(), change().body.of];
  const beside = await openAt(ann, wordsOf(desk, 'Z'));
  void store.change({ add: 'Y' }, { name: desk });

  assert.deepEqual([renamed, store.now(), beside.now()], [[['A', 'B'], another], ['A', 'B'], ['Z', 'Y']]);
});

test('A list goes on under its new name though the viewer fails at what is changed in it, or cannot read it', async (t) => {
  const { ben, openAt, change, reading, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  void store.change({ add: 'B' });
  const [failure, status] = failsAt(another);

  await change().answer({ ...failure, was: [desk] }, status);
  const failed = [store.name(), store.now()];
  t.mock.timers.tick(2000);
  await change().answer(wordsOf(another, 'A', 'B'));
  comeBackToTheWindow();
  await reading().answer({ of: 'the third one', was: [desk, another] });

  assert.deepEqual([failed, [store.name(), store.now()]], [[another, ['A', 'B']], ['the third one', ['A', 'B']]]);
});

// The last words typed in a note come once it is gone with its desk
test('A list that the session has no more is changed by its name', async (t) => {
  const { viewer, ben, openAt, reading, change, desk, another } = storesOfTwo(t);
  const store = await openAt(ben, wordsOf(desk, 'A'));
  store.reload(another);
  await reading().answer(wordsOf(another, 'Z'));

  void store.change({ add: 'B' }, { name: desk });
  const hasAll = store.flush(desk);
  const atOnce = await Promise.race([hasAll, settled().then(() => 'not told yet')]);
  const told = change();
  await told.answer(wordsOf(another, 'Z'));

  assert.deepEqual([told.body, store.now(), viewer.waiting()], [{ session: ben, of: desk, change: { add: 'B' } }, ['Z'], []]);
  assert.deepEqual([atOnce, await hasAll], ['not told yet', true]);
});

test('Changes of two sessions are not told as one, though they could be: each is told as made at its own', async (t) => {
  const { viewer, ann, ben, desk } = storesOfTwo(t);
  /** @param {{ add: string }} earlier @param {{ add: string }} later */
  const join = (earlier, later) => ({ add: `${earlier.add}${later.add}` });
  const [first, second] = [ann, ben].map((session) => createViewerStore({ ...named, join, session }));
  assert.ok(first && second);
  await viewer.answersEach('GET /api/words', [wordsOf(desk), wordsOf(desk)]);

  for (const add of ['A', 'B', 'C']) void first.change({ add });
  for (const add of ['D', 'E']) void second.change({ add });
  const told = await viewer.answersEach('POST /api/words', [wordsOf(desk, 'A'), wordsOf(desk, 'A', 'BC'), wordsOf(desk, 'A', 'BC', 'DE')]);

  assert.deepEqual(told.map(({ session, change }) => [session, change]), [[ann, { add: 'A' }], [ann, { add: 'BC' }], [ben, { add: 'DE' }]]);
});

test('The page is told which list has what was changed if its session has another one by then, unless somebody is shown that', async (t) => {
  const { viewer, ann, ben, desk, another } = storesOfTwo(t);
  /** @type {import('../public/view/viewer-store.js').Kept<readonly string[], { add: string }>['elsewhere']} */
  const elsewhere = (_told, { add }, left) => left && `${add} is in ${left}.`;
  const [first, second] = [ann, ben].map((session) => createViewerStore({ ...named, elsewhere, session }));
  assert.ok(first && second);
  await viewer.answersEach('GET /api/words', [wordsOf(desk), wordsOf(desk)]);
  const told = toldUnsaved();

  void second.change({ add: 'A' });
  await viewer.next('POST /api/words').answer(wordsOf(another));
  first.dispose();
  void second.change({ add: 'B' }, { name: desk });
  await viewer.next('POST /api/words').answer(wordsOf(another));
  // left, and at that one still
  void first.change({ add: 'C' });
  await viewer.next('POST /api/words').answer(wordsOf(desk));

  assert.deepEqual(told, [{ of: `/api/words ${desk}`, state: 'elsewhere', where: `B is in ${desk}.` }]);
});

test('The page is told of a list that its session has left by the name it has by now, and not that it was left where it has another name', async (t) => {
  const { viewer, ben, desk, another } = storesOfTwo(t);
  const store = createViewerStore({ ...named, elsewhere: (_told, { add }, left) => left && `${add} is in ${left}.`, session: ben });
  await viewer.next('GET /api/words').answer(wordsOf(desk));
  store.dispose();
  const told = toldUnsaved();

  void store.change({ add: 'A' });
  await viewer.next('POST /api/words').answer({ ...wordsOf(another, 'A'), was: [desk] });
  void store.change({ add: 'B' });
  await viewer.next('POST /api/words').answer(wordsOf('the third one'));

  assert.deepEqual(told.map((one) => isRecord(one) && one.where), [`B is in ${another}.`]);
});

test('The browser is to ask before the page is closed as long as something waits in a list that no session has any more', async (t) => {
  const { ben, open, reading, change, desk, another } = storesOfTwo(t);
  const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  const store = open(ben);
  void store.change({ add: 'A' });
  const toldBefore = change();
  await reading().answer(wordsOf(desk));
  await toldBefore.fail();
  const goneAlong = asks();

  store.reload(another);
  const left = asks();
  await change().answer(wordsOf(another));

  assert.deepEqual([goneAlong, left, asks()], [true, true, false]);
});

test('A list is held no more once its session has another one, and what was changed in it is told', async (t) => {
  const { viewer, ben, desk, another } = storesOfTwo(t);
  /** @type {WeakRef<object>[]} */
  const read = [];
  /** @param {unknown} answer */
  const parse = (answer) => {
    const list = named.parse(answer);
    read.push(new WeakRef(list));
    return list;
  };
  const store = createViewerStore({ ...named, parse, session: ben });
  await viewer.next('GET /api/words').answer(wordsOf(desk, 'A'));
  const ofDesk = [...read];
  void store.change({ add: 'B' });
  store.reload(another);
  await viewer.next('GET /api/words').answer(wordsOf(another, 'Z'));
  const waiting = await stillHeld(ofDesk);

  await viewer.next('POST /api/words').answer(wordsOf(another, 'Z'));

  assert.deepEqual([waiting > 0, await stillHeld(ofDesk), store.now()], [true, 0, ['Z']]);
});
