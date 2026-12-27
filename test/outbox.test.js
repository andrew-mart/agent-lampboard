import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserLocks, createOutbox, waitingSessions } from '../public/view/outbox.js';

/** @typedef {import('../public/view/send-prompt.js').Sent} Sent */

/** A browser's storage as one origin has it: shared by its tabs. */
function storageOf() {
  /** @type {Map<string, string>} */
  const kept = new Map();
  return {
    kept,
    /** @param {string} key */
    getItem: (key) => kept.get(key) ?? null,
    /** @param {string} key @param {string} value */
    setItem: (key, value) => void kept.set(key, value),
    /** @param {string} key */
    removeItem: (key) => void kept.delete(key),
  };
}

/** The browser's locks as its tabs share them. @returns {import('../public/view/outbox.js').Locks} */
function locksOf() {
  /** Those held, each till it is let go of. @type {Map<string, Promise<unknown>>} */
  const held = new Map();
  /**
   * @template T
   * @param {string} name @param {Promise<T>} done
   */
  const holding = (name, done) => {
    const isOver = done.catch(() => undefined).then(() => void (held.get(name) === isOver && held.delete(name)));
    held.set(name, isOver);
    return done;
  };
  return {
    inTurn: (name, work) => holding(name, (held.get(name) ?? Promise.resolve()).then(work)),
    ifFree: async (name, work) => (held.has(name) ? undefined : holding(name, work())),
  };
}

/**
 * A tab's outbox of the session s1 over this storage and these locks, each prompt going as told; the prompts taken
 * recorded.
 * @param {ReturnType<typeof storageOf>} storage
 * @param {ReturnType<typeof locksOf>} locks
 * @param {{ answer: (text: string) => Sent }} viewer
 * @param {string[]} sent
 */
function outboxOf(storage, locks, viewer, sent) {
  /** @type {string[][]} */
  const shown = [];
  const outbox = createOutbox('s1', {
    storage,
    locks,
    send: async ({ id, text }) => {
      await new Promise((done) => setTimeout(done, 1));
      const answer = viewer.answer(text);
      if (answer.kind === 'taken') sent.push(`${id} ${text}`);
      return answer;
    },
    onChange: (waiting) => shown.push(waiting.map((one) => one.text)),
  });
  return { outbox, shown };
}

/** @type {Sent} */
const taken = { kind: 'taken' };
/** @type {Sent} */
const unanswered = { kind: 'unanswered' };
/** @type {Sent} */
const ended = { kind: 'refused', why: 'The session is no longer running. The text stays in the box.' };

// Prompts sent while the viewer is out of reach wait — kept by the browser, so a page opened anew has them — and go in
// the order sent once it is back, each gone only once the viewer says it went: none is lost while it does not answer
test('outbox_Should_KeepPromptsSentOutOfReach_AndSendThemInOrderOnceBack', async () => {
  const storage = storageOf();
  /** @type {{ answer: (text: string) => Sent }} */
  const viewer = { answer: () => unanswered };
  /** @type {string[]} */
  const sent = [];
  const { outbox } = outboxOf(storage, locksOf(), viewer, sent);

  outbox.add('p1', 'Run the tests');
  outbox.add('p2', 'Then fix what fails');
  await outbox.flush();
  const stillOut = outbox.waiting().map((one) => one.text);
  const reopened = outboxOf(storage, locksOf(), viewer, sent).outbox.waiting().map((one) => one.text);
  viewer.answer = () => taken;
  await outbox.flush();

  assert.deepEqual({ stillOut, reopened }, { stillOut: ['Run the tests', 'Then fix what fails'], reopened: ['Run the tests', 'Then fix what fails'] });
  assert.deepEqual({ sent, left: outbox.waiting(), kept: storage.kept.size }, { sent: ['p1 Run the tests', 'p2 Then fix what fails'], left: [], kept: 0 });
});

// A prompt the viewer refuses — the session ended meanwhile — stays, saying why, and the ones after it wait behind it;
// one given back to the box is gone from the outbox, its words handed back, and the refused one sent again goes
test('outbox_Should_StopAtPromptRefused_TellingWhy_ToSendAgainOrGiveBack', async () => {
  /** @type {Sent} */
  let reply = ended;
  /** @type {string[]} */
  const sent = [];
  const { outbox } = outboxOf(storageOf(), locksOf(), { answer: () => reply }, sent);
  outbox.add('p1', 'Run the tests');
  outbox.add('p2', 'Then fix what fails');

  await outbox.flush();
  const refused = outbox.waiting().map((one) => [one.text, one.refused ?? '']);
  reply = taken;
  await outbox.flush();
  const stays = outbox.waiting().length;
  /** @type {string[]} */
  const givenBack = [];
  await outbox.takeBack('p2', (words) => givenBack.push(words));
  await outbox.sendAgain('p1');

  assert.deepEqual(
    { refused, stays, sent, givenBack, left: outbox.waiting() },
    {
      refused: [
        ['Run the tests', 'The session is no longer running.'],
        ['Then fix what fails', ''],
      ],
      stays: 2,
      sent: ['p1 Run the tests'],
      givenBack: ['Then fix what fails'],
      left: [],
    },
  );
});

// An agent that asks something takes no prompt just now: that is no reason to give it up
test('outbox_Should_KeepPromptWaiting_WhileTheAgentAsks', async () => {
  /** @type {Sent} */
  let reply = { kind: 'refused', why: 'Answer it there first.', isAsking: true };
  /** @type {string[]} */
  const sent = [];
  const { outbox } = outboxOf(storageOf(), locksOf(), { answer: () => reply }, sent);
  outbox.add('p1', 'Run the tests');

  await outbox.flush();
  const asked = outbox.waiting().map((one) => [one.text, one.refused]);
  reply = taken;
  await outbox.flush();

  assert.deepEqual({ asked, sent }, { asked: [['Run the tests', undefined]], sent: ['p1 Run the tests'] });
});

// Two tabs of the page sending what the browser keeps at once go one after the other: each prompt goes once
test('outbox_Should_SendEachPromptOnce_When_TwoTabsSendAtOnce', async () => {
  const storage = storageOf();
  const locks = locksOf();
  /** @type {string[]} */
  const sent = [];
  const viewer = { answer: () => taken };
  const first = outboxOf(storage, locks, viewer, sent).outbox;
  const second = outboxOf(storage, locks, viewer, sent).outbox;
  first.add('p1', 'Run the tests');
  first.add('p2', 'Then fix what fails');

  await Promise.all([first.flush(), second.flush()]);

  assert.deepEqual(sent, ['p1 Run the tests', 'p2 Then fix what fails']);
});

// The browser keeping nothing — a private window, storage refused — or having no room for more, the prompts wait in the page
// itself: none is lost
test('outbox_Should_KeepPromptsInPage_When_BrowserKeepsNothingMore', () => {
  const refuse = () => {
    throw new Error('storage refused');
  };
  const full = { ...storageOf(), setItem: refuse };
  full.kept.set('viewer.outbox.s1', JSON.stringify([{ id: 'p0', text: 'Look first', at: '2026-11-10T12:00:00.000Z' }]));

  const waiting = [{ getItem: refuse, setItem: refuse, removeItem: refuse }, full].map((storage) => {
    const outbox = createOutbox('s1', { storage, locks: locksOf(), send: async () => unanswered, onChange: () => undefined });
    outbox.add('p1', 'Run the tests');
    return outbox.waiting().map((one) => one.text);
  });

  assert.deepEqual(waiting, [['Run the tests'], ['Look first', 'Run the tests']]);
});

test('A prompt that the browser does not let go of goes once each time, not round and round', async () => {
  const storage = storageOf();
  /** @type {string[]} */
  const sent = [];
  const { outbox } = outboxOf({ ...storage, removeItem: () => undefined }, locksOf(), { answer: () => taken }, sent);
  outbox.add('p1', 'Run the tests');

  await outbox.flush();

  assert.deepEqual(sent, ['p1 Run the tests']);
});

const settled = () => new Promise((done) => setImmediate(done));

/** A browser that has none: the page is served over plain http. @type {import('../public/view/outbox.js').Locks} */
const noLocks = { inTurn: (_name, work) => work(), ifFree: (_name, work) => work() };

/**
 * An outbox whose prompts stay on their way until the test answers them, one after another.
 * @param {{ storage?: ReturnType<typeof storageOf>, locks?: import('../public/view/outbox.js').Locks }} [browser] - with no
 *   locks unless told
 */
function outboxByHand({ storage = storageOf(), locks = noLocks } = {}) {
  /** @type {{ id: string, answer: (sent: Sent) => Promise<void> }[]} */
  const onTheirWay = [];
  /** What is shown of the line: the ids, and which is on its way. @type {string[]} */
  let shown = [];
  const outbox = createOutbox('s1', {
    storage,
    locks,
    send: ({ id }) =>
      new Promise((resolve) => {
        onTheirWay.push({
          id,
          answer: async (sent) => {
            resolve(sent);
            await settled();
          },
        });
      }),
    onChange: (waiting) => {
      shown = waiting.map(({ id, isGoing }) => (isGoing ? `${id} goes` : id));
    },
  });
  /** The prompt on its way now. */
  const going = () => {
    const [next] = onTheirWay.splice(0, 1);
    assert.ok(next, 'nothing is on its way');
    return next;
  };
  /** What a page opened anew finds. */
  const kept = () => createOutbox('s1', { storage, locks: locksOf(), send: async () => unanswered, onChange: () => undefined }).waiting().map(({ id }) => id);
  return { outbox, going, kept, shown: () => shown, onTheirWay: () => onTheirWay.map(({ id }) => id) };
}

for (const [browser, locks] of /** @type {const} */ ([['a browser', locksOf()], ['a browser without locks', noLocks]])) {
  test(`In ${browser} a prompt on its way to the terminal is not given back to the box, one behind it is, at once; not answered, it is given back too, and once`, async () => {
    const { outbox, going, shown, onTheirWay } = outboxByHand({ locks });
    outbox.add('p1', 'Run the tests');
    outbox.add('p2', 'Then commit');
    /** @type {string[]} */
    const back = [];
    const takeBack = (/** @type {string} */ id) => outbox.takeBack(id, (words) => back.push(words));

    const flushed = outbox.flush();
    void outbox.flush();
    await settled();
    const onItsWay = [shown(), onTheirWay()];
    const isBack = [await takeBack('p1'), await takeBack('p2')];
    await going().answer(unanswered);
    await flushed;
    const left = shown();
    isBack.push(await takeBack('p1'), await takeBack('p1'));

    assert.deepEqual([onItsWay, left, outbox.waiting()], [[['p1 goes', 'p2'], ['p1']], ['p1'], []]);
    assert.deepEqual([isBack, back], [[false, true, true, false], ['Then commit', 'Run the tests']]);
  });
}

test('Asked for twice, the line goes once, in a browser with no locks too', async () => {
  const { outbox, going, onTheirWay } = outboxByHand();
  outbox.add('p1', 'Run the tests');

  const both = [outbox.flush(), outbox.flush()];
  const onItsWay = onTheirWay();
  await going().answer(taken);
  await Promise.all(both);

  assert.deepEqual([onItsWay, outbox.waiting()], [['p1'], []]);
});

test('A prompt that another tab is sending is not given back here: it may be in the terminal by now', async () => {
  const browser = { storage: storageOf(), locks: locksOf() };
  const [elsewhere, here] = [outboxByHand(browser), outboxByHand(browser)];
  elsewhere.outbox.add('p1', 'Run the tests');
  void elsewhere.outbox.flush();
  await settled();
  /** @type {string[]} */
  const back = [];

  const isBack = await here.outbox.takeBack('p1', (words) => back.push(words));

  assert.deepEqual([isBack, back, elsewhere.onTheirWay()], [false, [], ['p1']]);
});

test('A prompt sent from one tab is left to it until it is known how it went, and holds up none that wait: refused, it is in the box there', async () => {
  const browser = { storage: storageOf(), locks: locksOf() };
  const [elsewhere, here] = [outboxByHand(browser), outboxByHand(browser)];
  here.outbox.add('p0', 'Look first');
  /** @type {(sent: Sent) => void} */
  let answer = () => undefined;
  const send = () => new Promise((/** @type {(sent: Sent) => void} */ resolve) => void (answer = resolve));
  const seen = [];

  const refused = elsewhere.outbox.carry('p1', 'Run the tests', send);
  void here.outbox.flush();
  await settled();
  seen.push(here.onTheirWay());
  answer(ended);
  await refused;
  await here.going().answer(taken);
  seen.push(here.onTheirWay());
  const lost = elsewhere.outbox.carry('p2', 'Then commit', send);
  await settled();
  answer(unanswered);
  await lost;
  void here.outbox.flush();
  await settled();
  seen.push(here.onTheirWay());

  assert.deepEqual(seen, [['p0'], [], ['p2']]);
});

test('A prompt that another tab took back just as this one was to send it does not go, and the next one does', async () => {
  const browser = { storage: storageOf(), locks: locksOf() };
  const elsewhere = outboxByHand(browser);
  /** @type {import('../public/view/outbox.js').Locks['ifFree']} */
  const ifFree = async (name, work) => {
    await elsewhere.outbox.takeBack('p1', () => undefined);
    return browser.locks.ifFree(name, work);
  };
  const here = outboxByHand({ ...browser, locks: { ...browser.locks, ifFree } });
  here.outbox.add('p1', 'Run the tests');
  here.outbox.add('p2', 'Then commit');

  void here.outbox.flush();
  await settled();

  assert.deepEqual(here.onTheirWay(), ['p2']);
});

test('A prompt given back is in the box before the browser lets go of it: the page may be closed in between', async () => {
  const { outbox, kept } = outboxByHand();
  outbox.add('p1', 'Run the tests');
  /** @type {string[][]} */
  const keptAsGiven = [];

  await outbox.takeBack('p1', () => keptAsGiven.push(kept()));

  assert.deepEqual([keptAsGiven, kept()], [[['p1']], []]);
});

test('A prompt sent past those that wait is kept for a page opened anew until it is answered, and is not of the line meanwhile; not answered, it goes first', async () => {
  const { outbox, kept, going, onTheirWay } = outboxByHand();
  outbox.add('p1', 'Run the tests');
  const first = outbox.flush();
  await going().answer(ended);
  await first;
  /** @type {(sent: Sent) => void} */
  let answer = () => undefined;
  const send = () => new Promise((/** @type {(sent: Sent) => void} */ resolve) => void (answer = resolve));

  const refused = outbox.carry('p2', 'Then commit', send);
  const meanwhile = [kept(), outbox.waiting().map(({ id }) => id)];
  answer(ended);
  await refused;
  const afterRefusal = kept();
  const lost = outbox.carry('p3', 'Then push', send);
  answer(unanswered);
  await lost;
  void outbox.flush();

  assert.deepEqual(meanwhile, [['p2', 'p1'], ['p1']]);
  assert.deepEqual([afterRefusal, outbox.waiting().map(({ id }) => id)], [['p1'], ['p3', 'p1']]);
  // it may be in the terminal by now: the one refused before it does not keep it from being asked about
  assert.deepEqual(onTheirWay(), ['p3']);
});

// The sessions with prompts waiting, as the browser keeps them — for the page to send those of sessions not open too,
// once the viewer is back; other things the browser keeps are not taken for them
test('waitingSessions_Should_TellSessionsWithPromptsWaiting', () => {
  const kept = new Map([
    ['viewer.outbox.s1', '[]'],
    ['viewer.draft.s1', 'Half a prompt'],
    ['viewer.outbox.s2', '[]'],
    ['viewer.theme', 'dark'],
  ]);
  const keys = [...kept.keys()];

  assert.deepEqual(waitingSessions({ length: keys.length, key: (at) => keys[at] ?? null }), ['s1', 's2']);
});

test('One tab at a time has a lock of the browser, the others in turn, or not at all; where it has none, or gives none, each goes on', async (t) => {
  /** Three at once, the first of them done only after the others had their chance to begin. */
  const order = async () => {
    /** @type {string[]} */
    const seen = [];
    const locks = browserLocks();
    /** @param {'inTurn' | 'ifFree'} how @param {string} name */
    const work = (how, name) =>
      locks[how]('viewer.outbox.s1', async () => {
        seen.push(`${name} begins`);
        await new Promise((done) => setTimeout(done, 5));
        seen.push(`${name} ends`);
        return name;
      });
    const done = await Promise.all([work('inTurn', 'one'), work('ifFree', 'a hasty one'), work('inTurn', 'another')]);
    return { seen, done };
  };
  const refuse = async () => Promise.reject(new DOMException('The request was denied.'));

  const withLocks = await order();
  const navigator = t.mock.getter(globalThis, 'navigator', () => ({}));
  const withNone = await order();
  navigator.mock.mockImplementation(() => ({ locks: { request: refuse } }));
  const refused = await order();

  assert.deepEqual(withLocks, { seen: ['one begins', 'one ends', 'another begins', 'another ends'], done: ['one', undefined, 'another'] });
  const allAtOnce = { seen: ['one', 'a hasty one', 'another'].flatMap((name) => [`${name} begins`]).concat(['one ends', 'a hasty one ends', 'another ends']), done: ['one', 'a hasty one', 'another'] };
  assert.deepEqual([withNone, refused], [allAtOnce, allAtOnce]);
});

test('Work that fails under a lock is not done again', async () => {
  let times = 0;
  const work = async () => {
    times += 1;
    throw new Error('no room');
  };

  await assert.rejects(browserLocks().ifFree('viewer.outbox.s1', work), /no room/);

  assert.equal(times, 1);
});
