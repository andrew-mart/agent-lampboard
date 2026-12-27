import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pollWhileShown } from '../public/view/polling.js';

/**
 * A page whose clock, answers and visibility the test moves by hand.
 * @param {DocumentVisibilityState} visibilityState
 */
function pageAt(visibilityState) {
  let now = 0;
  /** @type {{ at: number, run: () => void, id: number }[]} */
  let timers = [];
  let ids = 0;
  /** @type {(() => void)[]} */
  const listeners = [];
  const document = {
    visibilityState,
    addEventListener: (/** @type {'visibilitychange'} */ type, /** @type {() => void} */ listener) => void listeners.push(listener),
    removeEventListener: (/** @type {'visibilitychange'} */ type, /** @type {() => void} */ listener) => void listeners.splice(listeners.indexOf(listener), 1),
  };
  return {
    page: {
      document,
      setTimeout: (/** @type {() => void} */ run, /** @type {number} */ ms) => {
        ids++;
        timers.push({ at: now + ms, run, id: ids });
        return ids;
      },
      clearTimeout: (/** @type {number} */ id) => {
        timers = timers.filter((timer) => timer.id !== id);
      },
    },
    /** @param {number} ms */
    pass(ms) {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      timers = timers.filter((timer) => timer.at > now);
      for (const timer of due) timer.run();
    },
    /** @param {DocumentVisibilityState} state */
    show(state) {
      document.visibilityState = state;
      for (const listener of [...listeners]) listener();
    },
    now: () => now,
  };
}

/** Lets the answers given settle. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

// A poll asks at once, then again a while after its answer came: an answer slower than that — a slow link — delays the
// next ask rather than another going out beside it, so the asks never pile up
test('pollWhileShown_Should_AskAgainOnlyAWhileAfterTheAnswerCame_NeverTwiceAtOnce', async () => {
  const shown = pageAt('visible');
  /** @type {number[]} */
  const asked = [];
  /** @type {((answer: undefined) => void)[]} */
  const answers = [];
  pollWhileShown(shown.page, {
    ask: () => {
      asked.push(shown.now());
      return new Promise((resolve) => answers.push(resolve));
    },
    everyMs: 3000,
    first: 'now',
  });

  shown.pass(3000);
  shown.pass(3000);
  answers.shift()?.(undefined);
  await settled();
  shown.pass(2999);
  const beforeItsTime = asked.length;
  shown.pass(1);
  answers.shift()?.(undefined);
  await settled();
  shown.pass(3000);

  assert.deepEqual({ asked, beforeItsTime }, { asked: [0, 9000, 12000], beforeItsTime: 1 });
});

test('How long after an answer a poll asks again may be for the answer to tell', async () => {
  const shown = pageAt('visible');
  /** @type {number[]} */
  const asked = [];
  let everyMs = 1000;
  const poll = pollWhileShown(shown.page, {
    ask: async () => void asked.push(shown.now()),
    told: () => void (everyMs *= 2),
    everyMs: () => everyMs,
    first: 'now',
  });

  for (let second = 0; second < 7; second += 1) {
    await settled();
    shown.pass(1000);
  }
  poll.stop();

  assert.deepEqual(asked, [0, 2000, 6000]);
});

// A page out of sight asks nothing — a phone's app put away, a tab behind others — and once it is in sight again it
// asks at once, then on as before; stopped, it asks no more
test('pollWhileShown_Should_AskNothingWhileHidden_AndAtOnceWhenShownAgain_UntilStopped', async () => {
  const shown = pageAt('hidden');
  /** @type {number[]} */
  const asked = [];
  const poll = pollWhileShown(shown.page, { ask: async () => void asked.push(shown.now()), everyMs: 3000, first: 'now' });

  shown.pass(10_000);
  shown.show('visible');
  await settled();
  shown.pass(3000);
  await settled();
  shown.show('hidden');
  shown.pass(9000);
  await settled();
  shown.pass(1000);
  shown.show('visible');
  await settled();
  poll.stop();
  shown.pass(9000);
  shown.show('hidden');
  shown.show('visible');
  await settled();

  assert.deepEqual(asked, [10_000, 13_000, 23_000]);
});

// A poll whose first answer the page has asked for itself — the session list, before the session in the address opens
// from it — asks first a while after it starts, not again at once
test('pollWhileShown_Should_AskFirstAWhileAfterStarting_WhenAskedSo', async () => {
  const shown = pageAt('visible');
  /** @type {number[]} */
  const asked = [];
  pollWhileShown(shown.page, { ask: async () => void asked.push(shown.now()), everyMs: 4000, first: 'after-a-while' });

  await settled();
  shown.pass(4000);
  await settled();
  shown.pass(4000);

  assert.deepEqual(asked, [4000, 8000]);
});

test('pollWhileShown uses only the last pending request once and asks afresh on a timer or return', async () => {
  const shown = pageAt('visible');
  /** @type {string[]} */
  const asked = [];
  /** @param {string} name */
  const request = (name) => async () => { asked.push(name); };
  const poll = pollWhileShown(shown.page, { ask: request('fresh'), everyMs: 1000, first: 'now' });
  poll.poke(request('first'));
  poll.poke(request('second'));
  await settled();
  shown.pass(1000);
  await settled();
  shown.show('hidden');
  poll.poke(request('hidden'));
  shown.show('visible');
  await settled();
  poll.stop();
  assert.deepEqual(asked, ['fresh', 'second', 'fresh', 'fresh']);
});

test('pollWhileShown drops a queued snapshot when the tab returns during a slow request', async () => {
  const shown = pageAt('visible');
  /** @type {string[]} */
  const asked = [];
  const poll = pollWhileShown(shown.page, { ask: async () => { asked.push('fresh'); }, everyMs: 1000, first: 'now' });
  poll.poke(async () => { asked.push('snapshot'); });
  shown.show('hidden');
  shown.show('visible');
  await settled();
  poll.stop();
  assert.deepEqual(asked, ['fresh', 'fresh']);
});

// Told something changed — the viewer says so over the page's stream — a poll asks at once, not at its time. Told so
// again while it asks, it asks once more as that answer comes, which may have been read before the change; its next
// time comes a while after the last answer
test('pollWhileShown_Should_AskAtOnceWhenPoked_AndOnceMoreAfterAnAnswerPokedMeanwhile', async () => {
  const shown = pageAt('visible');
  /** @type {number[]} */
  const asked = [];
  /** @type {((answer: undefined) => void)[]} */
  const answers = [];
  const poll = pollWhileShown(shown.page, {
    ask: () => {
      asked.push(shown.now());
      return new Promise((resolve) => answers.push(resolve));
    },
    everyMs: 60_000,
    first: 'after-a-while',
  });

  shown.pass(5000);
  poll.poke();
  shown.pass(500);
  poll.poke();
  poll.poke();
  shown.pass(500);
  answers.shift()?.(undefined);
  await settled();
  answers.shift()?.(undefined);
  await settled();
  shown.pass(59_999);
  const beforeItsTime = asked.length;
  shown.pass(1);

  assert.deepEqual({ asked, beforeItsTime }, { asked: [5000, 6000, 66_000], beforeItsTime: 2 });
});

/**
 * A poll of a page in sight, each of its asks answered by the test, a piece of the answer first if it likes, and what the page
 * was told; asked: when, by its clock.
 * @param {ReturnType<typeof pageAt>} shown
 */
function pollByHand(shown) {
  /** @type {{ at: number, signal: AbortSignal, piece: () => void, answer: (answer: string) => Promise<void> }[]} */
  const asked = [];
  /** @type {(string | undefined)[]} */
  const told = [];
  /** @type {import('../public/view/polling.js').Ask<string>} */
  const ask = ({ signal, onPiece }) =>
    new Promise((resolve) => {
      const answer = async (/** @type {string} */ words) => {
        resolve(words);
        await settled();
      };
      asked.push({ at: shown.now(), signal, piece: onPiece, answer });
    });
  const poll = pollWhileShown(shown.page, { ask, told: (answer) => void told.push(answer), everyMs: 60_000, first: 'now' });
  return { poll, asked, told };
}

test('What comes late of an ask given up changes nothing of the next one', async () => {
  const shown = pageAt('visible');
  const { asked, told } = pollByHand(shown);
  shown.pass(20_000);

  asked[0]?.piece();
  shown.pass(19_000);
  asked[1]?.piece();
  shown.pass(2000);
  await asked[1]?.answer('in time');

  assert.deepEqual([asked.length, told], [2, [undefined, 'in time']]);
});

test('An ask not answered in a while is given up: the page is told so and asks anew at once, what comes late not told', async () => {
  const shown = pageAt('visible');
  const { asked, told } = pollByHand(shown);

  shown.pass(19_999);
  const waiting = asked.length;
  shown.pass(1);
  await asked[0]?.answer('late');
  await asked[1]?.answer('in time');
  shown.pass(60_000);

  assert.equal(waiting, 1);
  assert.deepEqual(asked.map(({ at, signal }) => [at, signal.aborted]), [[0, true], [20_000, false], [80_000, false]]);
  assert.deepEqual(told, [undefined, 'in time']);
});

// The whole list of the sessions takes minutes on a slow line, and comes all the while
test('An answer is waited for as long as more of it comes, and given up once nothing more has come in a while', async () => {
  const shown = pageAt('visible');
  const { asked, told } = pollByHand(shown);

  for (let pieces = 0; pieces < 5; pieces += 1) {
    shown.pass(19_000);
    asked[0]?.piece();
  }
  await asked[0]?.answer('slow');
  shown.pass(60_000);
  shown.pass(19_000);
  asked[1]?.piece();
  shown.pass(19_999);
  const waiting = asked.length;
  shown.pass(1);

  assert.deepEqual([waiting, asked.length], [2, 3]);
  assert.deepEqual(told, ['slow', undefined]);
});

test('Come back to with an ask on its way, the page asks anew at once: that one may have been lost, and its answer is not told', async () => {
  const shown = pageAt('visible');
  const { asked, told } = pollByHand(shown);

  shown.show('hidden');
  shown.pass(5000);
  shown.show('visible');
  await asked[1]?.answer('anew');
  await asked[0]?.answer('late');

  assert.deepEqual(asked.map(({ at, signal }) => [at, signal.aborted]), [[0, true], [5000, false]]);
  assert.deepEqual(told, ['anew']);
});

// The viewer may be there all the same: a phone put away lost the request, not the viewer
test('An ask given up out of sight tells nothing, and the next one waits until the page is come back to', async () => {
  const shown = pageAt('visible');
  const { asked, told } = pollByHand(shown);

  shown.show('hidden');
  shown.pass(300_000);
  const away = [asked.length, told.length];
  shown.show('visible');

  assert.deepEqual([away, asked.length, told], [[1, 0], 2, []]);
});

// On a slow line all that has come of it would come once more
test('Come back to with a part of an answer there, the page waits a moment for more, and asks anew after it: it may be old by then', async () => {
  const shown = pageAt('visible');
  const { asked, told } = pollByHand(shown);
  asked[0]?.piece();

  shown.show('hidden');
  shown.pass(1500);
  shown.show('visible');
  shown.pass(2999);
  asked[0]?.piece();
  shown.pass(19_000);
  await asked[0]?.answer('slow');

  assert.deepEqual([asked.map(({ at }) => at), told], [[0, 23_499], ['slow']]);
});

test('With nothing more coming in that moment the page asks anew, telling nothing: that one may have been lost', async () => {
  const shown = pageAt('visible');
  const { asked, told } = pollByHand(shown);
  asked[0]?.piece();

  shown.show('hidden');
  shown.pass(1500);
  shown.show('visible');
  shown.pass(2999);
  const waiting = asked.length;
  shown.pass(1);
  await asked[0]?.answer('late');

  assert.deepEqual([waiting, asked.map(({ at, signal }) => [at, signal.aborted]), told], [1, [[0, true], [4500, false]], []]);
});

test('Put away again within that moment, the page asks nothing until it is come back to', async () => {
  const shown = pageAt('visible');
  const { asked } = pollByHand(shown);
  asked[0]?.piece();

  shown.show('hidden');
  shown.show('visible');
  shown.show('hidden');
  shown.pass(60_000);
  const away = asked.length;
  shown.show('visible');

  assert.deepEqual([away, asked.length], [1, 2]);
});

test('A look asks out of sight too, after the ask on its way, and is done once its own answer is told', async () => {
  const shown = pageAt('visible');
  const { poll, asked, told } = pollByHand(shown);
  shown.show('hidden');
  /** @type {unknown[]} */
  const done = [];

  void poll.look().then(() => done.push([...told]));
  await asked[0]?.answer('before the change');
  const meanwhile = [...done];
  await asked[1]?.answer('after it');
  void poll.look().then(() => done.push([...told]));
  await asked[2]?.answer('again');

  assert.deepEqual([meanwhile, done], [[], [['before the change', 'after it'], ['before the change', 'after it', 'again']]]);
});

test('A look is done with the next answer, though its ask is given up as the page is come back to', async () => {
  const shown = pageAt('visible');
  const { poll, asked } = pollByHand(shown);
  await asked[0]?.answer('first');
  let isDone = false;

  void poll.look().then(() => (isDone = true));
  shown.show('hidden');
  shown.show('visible');
  await asked[1]?.answer('late');
  const early = isDone;
  await asked[2]?.answer('anew');

  assert.deepEqual([early, isDone], [false, true]);
});

test('Stopped, a poll gives up the ask on its way, tells nothing of it and asks no more', async () => {
  const shown = pageAt('visible');
  const { poll, asked, told } = pollByHand(shown);

  poll.stop();
  poll.poke();
  await asked[0]?.answer('late');
  shown.pass(120_000);

  assert.deepEqual([asked.map(({ signal }) => signal.aborted), told], [[true], []]);
});

test('A poll goes on after an answer that broke what it was told to, and says so on the console', async (t) => {
  const complaints = t.mock.method(console, 'error', () => undefined);
  const shown = pageAt('visible');
  let asked = 0;
  pollWhileShown(shown.page, {
    ask: async () => (asked += 1),
    told() {
      throw new Error('it cannot be drawn');
    },
    everyMs: 1000,
    first: 'now',
  });

  await settled();
  shown.pass(1000);
  await settled();

  assert.deepEqual([asked, complaints.mock.callCount()], [2, 2]);
});
