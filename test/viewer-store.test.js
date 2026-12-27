import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  t.mock.timers.tick(2000);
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
  void store.change({ add: 'C' });
  await change().fail();
  t.mock.timers.tick(2000);
  await change().fail();
  t.mock.timers.tick(4000);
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
  await viewer.next('POST /api/words').fail();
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
  await asked.answer(['of the desk before']);
  await change().answer(['of the desk before', 'A']);
  await reading().answer(['of this desk']);

  assert.deepEqual(await making, { ok: true });
  assert.deepEqual(shown, [['A'], ['of this desk']]);
});

test('Read anew, a list does not wait for the answer to a change told before, which stays over it until then', async (t) => {
  const { store, reading, change } = storeOpened(t);
  await reading().answer([]);
  void store.change({ add: 'A' });

  store.reload();
  await reading().answer(['of this desk']);
  const atOnce = store.now();
  await change().answer(['of the desk before', 'A']);
  await reading().answer(['of this desk']);

  assert.deepEqual([atOnce, store.now()], [['of this desk', 'A'], ['of this desk']]);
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

// ---------- What sessions have in common: the notes of a desk that several are at

/**
 * The lists of two sessions, each its own as yet, with what the test has them do: the first left again, as a page leaves a
 * session for another, and the second shown.
 * @param {import('node:test').TestContext} t
 */
function storesOfTwo(t) {
  openBarePage(t);
  const viewer = createViewerByHand();
  const [ann, ben] = [`${t.name}, Ann's`, `${t.name}, Ben's`];
  /** @param {string} session */
  const open = (session) => createViewerStore({ ...words, session });
  const [reading, change] = [() => viewer.next('GET /api/words'), () => viewer.next('POST /api/words')];
  return { viewer, ann, ben, open, reading, change, desk: `${t.name}, the desk` };
}

test('What sessions have in common is one list: changed beside one it shows at the others at once, and is told as that one\'s', async (t) => {
  const { ann, ben, open, reading, change, desk } = storesOfTwo(t);
  const first = open(ann);
  first.haveInCommon(desk);
  await reading().answer(['A']);
  /** What the first is told of, though it was left. @type {(readonly string[])[]} */
  const heard = [];
  first.hearForGood(() => void heard.push(first.now()));
  first.dispose();
  const second = open(ben);
  second.haveInCommon(desk);
  const atOnce = second.now();

  void second.change({ add: 'B' });
  void first.change({ add: 'C' });
  const [shown, heardOf] = [[first.now(), second.now()], [...heard]];
  const told = change();
  await told.answer(['A', 'B']);

  assert.deepEqual([atOnce, shown, heardOf], [['A'], [['A', 'B', 'C'], ['A', 'B', 'C']], [['A', 'B'], ['A', 'B', 'C']]]);
  assert.deepEqual([told.body, change().body], [{ session: ben, change: { add: 'B' } }, { session: ann, change: { add: 'C' } }]);
});

test('What sessions have in common is read as that of the one shown', async (t) => {
  const { viewer, ann, ben, open, reading, desk } = storesOfTwo(t);
  const [first, second] = [open(ann), open(ben)];
  for (const store of [first, second]) store.haveInCommon(desk);
  first.dispose();
  while (viewer.waiting().length > 0) await reading().answer([]);

  comeBackToTheWindow();
  const asked = reading();
  await asked.answer(['A']);

  assert.deepEqual([asked.query, viewer.waiting(), first.now()], [{ session: ben }, [], ['A']]);
});

test('What was changed before it was in common with others goes along, and is theirs too', async (t) => {
  const { ann, ben, open, reading, change, desk } = storesOfTwo(t);
  const [first, second] = [open(ann), open(ben)];
  first.haveInCommon(desk);
  await reading().answer(['A']);
  void second.change({ add: 'B' });
  const toldBefore = change();

  second.haveInCommon(desk);
  const inCommon = [first.now(), second.now()];
  const toldAgain = change();
  await toldBefore.answer(['B']);
  const afterTheFirstAnswer = first.now();
  await toldAgain.answer(['A', 'B', 'C']);

  assert.deepEqual([inCommon, afterTheFirstAnswer], [[['A', 'B'], ['A', 'B']], ['A', 'B']]);
  assert.equal(toldAgain.changeId, toldBefore.changeId, 'under its id, by which the viewer makes it once');
  assert.deepEqual([first.now(), second.now()], [['A', 'B', 'C'], ['A', 'B', 'C']]);
});

test('A session that has another list in common from now on leaves the others theirs, and takes along what it changed and waits', async (t) => {
  const { viewer, ann, ben, open, reading, change, desk } = storesOfTwo(t);
  const [first, second] = [open(ann), open(ben)];
  for (const store of [first, second]) store.haveInCommon(desk);
  while (viewer.waiting().length > 0) await reading().answer(['A']);
  void first.change({ add: 'B' });
  void second.change({ add: 'C' });
  const told = change();

  second.haveInCommon(`${desk}, another`);
  const left = [first.now(), second.now()];
  const taken = change();
  await taken.answer(['Z', 'C']);
  await told.answer(['A', 'B']);

  assert.deepEqual([left, taken.body], [[['A', 'B'], ['C']], { session: ben, change: { add: 'C' } }]);
  assert.deepEqual([first.now(), second.now()], [['A', 'B'], ['Z', 'C']]);
});

test('Whether the viewer has all that was changed is told as a session leaves with what waits: it has not', async (t) => {
  const { ben, open, desk } = storesOfTwo(t);
  const store = open(ben);
  store.haveInCommon(desk);
  void store.change({ add: 'A' });
  const hasAll = store.flush();

  store.haveInCommon(`${desk}, another`);

  assert.equal(await Promise.race([hasAll, settled().then(() => 'never told')]), false);
});

test('Nothing asked for as a session\'s before it left the others comes to them: it may be of what it has by then', async (t) => {
  const { viewer, ann, ben, open, reading, desk } = storesOfTwo(t);
  const [first, second] = [open(ann), open(ben)];
  for (const store of [first, second]) store.haveInCommon(desk);
  first.dispose();
  while (viewer.waiting().length > 0) await reading().answer(['A']);
  comeBackToTheWindow();
  const asked = reading();

  second.haveInCommon(`${desk}, another`);
  await asked.answer(['Z']);

  assert.deepEqual([first.now(), second.now()], [['A'], []]);
});

test('Left by all, what sessions had in common shows as it was to the next one, and is read anew as any other', async (t) => {
  const { viewer, ann, open, reading, desk } = storesOfTwo(t);
  const store = open(ann);
  store.haveInCommon(desk);
  await reading().answer(['A']);
  store.haveInCommon(undefined);
  await reading().answer([]);

  store.haveInCommon(desk);
  const comeBackTo = store.now();
  await reading().answer(['A', 'B']);
  comeBackToTheWindow();
  await reading().answer(['A', 'B', 'C']);

  assert.deepEqual([comeBackTo, store.now(), viewer.waiting()], [['A'], ['A', 'B', 'C'], []]);
});

test('Who comes to a list in common is told of it at once, unless the viewer has not told it yet', async (t) => {
  const { viewer, ann, ben, open, reading, desk } = storesOfTwo(t);
  const [first, second] = [open(ann), open(ben)];
  /** @type {(readonly string[])[]} */
  const heard = [];
  second.onChange((list) => void heard.push(list));

  first.haveInCommon(`${desk}, not told yet`);
  second.haveInCommon(`${desk}, not told yet`);
  const ofOneNotTold = [...heard];
  first.haveInCommon(desk);
  await viewer.answersEach('GET /api/words', viewer.waiting().map(() => ['A']));
  heard.length = 0;
  second.haveInCommon(desk);

  assert.deepEqual([ofOneNotTold, heard], [[], [['A']]]);
});

test('The answer to a change that went along with its session ends none of those that wait behind it', async (t) => {
  const { ann, ben, open, change, desk } = storesOfTwo(t);
  const [first, second] = [open(ann), open(ben)];
  for (const store of [first, second]) store.haveInCommon(desk);
  void second.change({ add: 'A' });
  void first.change({ add: 'B' });
  const told = change();

  second.haveInCommon(`${desk}, another`);
  await change().answer(['A']);
  await told.answer(['A']);

  assert.deepEqual([first.now(), change().body], [['B'], { session: ann, change: { add: 'B' } }]);
});

test('Changes of two sessions are not told as one, though they could be: each is told as made at its own', async (t) => {
  const { viewer, ann, ben, desk } = storesOfTwo(t);
  /** @type {typeof words.apply} */
  const apply = (list, { add }) => [...list, add];
  const joining = { ...words, apply, join: (/** @type {{ add: string }} */ earlier, /** @type {{ add: string }} */ later) => ({ add: `${earlier.add}${later.add}` }) };
  const [first, second] = [ann, ben].map((session) => createViewerStore({ ...joining, session }));
  assert.ok(first && second);
  for (const store of [first, second]) store.haveInCommon(desk);

  void first.change({ add: 'A' });
  for (const add of ['B', 'C']) void first.change({ add });
  for (const add of ['D', 'E']) void second.change({ add });
  const told = await viewer.answersEach('POST /api/words', [['A'], ['A', 'BC'], ['A', 'BC', 'DE']]);

  assert.deepEqual(told, [{ session: ann, change: { add: 'A' } }, { session: ann, change: { add: 'BC' } }, { session: ben, change: { add: 'DE' } }]);
});

test('The browser is to ask before the page is closed as long as what went along with a session waits', async (t) => {
  const { ben, open, change, desk } = storesOfTwo(t);
  const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  const store = open(ben);
  store.haveInCommon(desk);
  void store.change({ add: 'A' });
  const told = change();

  store.haveInCommon(`${desk}, another`);
  const waiting = asks();
  await change().answer(['A']);
  await told.answer(['A']);

  assert.deepEqual([waiting, asks()], [true, false]);
});

test('What a session had of its own is held no more once it has another list in common', async (t) => {
  const { ann, ben, open, reading, desk } = storesOfTwo(t);
  const first = open(ann);
  first.haveInCommon(desk);
  await reading().answer(['A']);
  /** @type {WeakRef<object>[]} */
  const own = [];
  const second = createViewerStore({
    ...words,
    session: ben,
    parse(answer) {
      const list = words.parse(answer);
      own.push(new WeakRef(list));
      return list;
    },
  });
  await reading().answer(['A']);

  second.haveInCommon(desk);
  await reading().answer(['A', 'B']);

  assert.deepEqual([second.now(), await stillHeld(own)], [['A', 'B'], 0]);
});
