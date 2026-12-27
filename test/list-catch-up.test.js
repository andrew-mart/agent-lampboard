import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';
import { createListCatchUp } from '../public/view/list-catch-up.js';
import { createPageState } from '../public/view/page-state.js';

/** @typedef {import('../public/view/offline-store.js').SavedList} SavedList */

/** A session as the viewer tells it, named by its id. @param {string} id @param {number} activeAt */
const listed = (id, activeAt) => ({ id, project: 'shop', agent: 'claude', kind: 'interactive', title: id, modifiedAt: activeAt, size: 1, activeAt });
const [api, docs, web] = [listed('api', 30), listed('docs', 20), listed('web', 10)];
/** The run of the viewer that answers, unless the test names another. */
const run = 'first';

/** A page in sight whose clock stands still: nothing is asked for but what the test has it ask. */
const stillPage = {
  document: { visibilityState: /** @type {const} */ ('visible'), addEventListener: () => undefined, removeEventListener: () => undefined },
  setTimeout: () => 0,
  clearTimeout: () => undefined,
};

/**
 * The list of a page, its viewer played by the test, and a browser with this copy of the list.
 * @param {import('node:test').TestContext} t
 * @param {SavedList} [copy]
 * @param {{ isRead?: Promise<void> }} [how] - isRead: once the browser has read it
 */
function listOf(t, copy, { isRead } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const viewer = createViewerByHand();
  const state = createPageState();
  /** @type {{ sessions: string[], run: string, version: number, since: number | undefined }[]} */
  const saves = [];
  let caughtUp = 0;
  const list = createListCatchUp({
    page: stillPage,
    everyMs: 60_000,
    saved: {
      async readList() {
        await isRead;
        return copy;
      },
      saveList: async (sessions, cursor, delta) => void saves.push({ sessions: (delta?.changed ?? sessions).map(({ id }) => id), ...cursor, since: delta?.since }),
    },
    tell: state.change,
    caughtUp: () => void (caughtUp += 1),
  });
  return {
    list,
    saves,
    caughtUp: () => caughtUp,
    shown: () => state.now().sessions.map(({ id }) => id),
    isInReach: () => state.now().isInReach,
    /**
     * The viewer answers what the page asks for, or does not.
     * @param {object | undefined} answer
     * @returns {Promise<Readonly<Record<string, string>>>} — what it was asked for
     */
    async answers(answer) {
      const request = viewer.next('GET /api/sessions');
      await (answer === undefined ? request.fail() : request.answer({ run, ...answer }));
      return request.query;
    },
    waiting: viewer.waiting,
  };
}

test('The whole list is asked for first, then what changed since: a session changed takes its new place', async (t) => {
  const { list, shown, answers } = listOf(t);

  void list.look();
  const first = await answers({ version: 5, total: 2, sessions: [api, docs] });
  void list.look();
  const then = await answers({ version: 6, total: 3, sessions: [{ ...docs, activeAt: 40 }, web] });

  assert.deepEqual([first, then], [{ since: '' }, { since: '5', run }]);
  assert.deepEqual(shown(), ['docs', 'api', 'web']);
});

test('The copy the browser has shows at once; the viewer is asked for what changed since, and the copy given that alone', async (t) => {
  const { list, shown, saves, answers } = listOf(t, { sessions: [api, docs], run, version: 5, savedAt: 1 });

  const isRestored = await list.restore();
  const restored = shown();
  void list.look();
  const asked = await answers({ version: 6, total: 3, sessions: [web] });

  assert.deepEqual([isRestored, restored], [true, ['api', 'docs']]);
  assert.deepEqual([asked, shown()], [{ since: '5', run }, ['api', 'docs', 'web']]);
  assert.deepEqual(saves, [{ sessions: ['web'], run, version: 6, since: 5 }]);
});

// A phone may be seconds at reading it, and a page come into sight meanwhile asks the viewer at once
test('A copy read only once the viewer has told its list does not take the place of that', async (t) => {
  /** @type {() => void} */
  let read = () => undefined;
  const isRead = /** @type {Promise<void>} */ (new Promise((resolve) => (read = resolve)));
  const { list, shown, answers } = listOf(t, { sessions: [web], run, version: 5, savedAt: 1 }, { isRead });

  const restored = list.restore();
  void list.look();
  await answers({ version: 10, total: 2, sessions: [api, docs] });
  read();

  assert.deepEqual([await restored, shown()], [true, ['api', 'docs']]);
  void list.look();
  assert.deepEqual(await answers({ version: 11, total: 2, sessions: [] }), { since: '10', run });
});

test('The whole list, asked for before the copy was read, takes the place of the copy as well: a session gone is not in it', async (t) => {
  const { list, shown, saves, answers } = listOf(t, { sessions: [web], run, version: 5, savedAt: 1 });

  void list.look();
  await list.restore();
  await answers({ version: 10, total: 2, sessions: [api, docs] });

  assert.deepEqual([shown(), saves], [['api', 'docs'], [{ sessions: ['api', 'docs'], run, version: 10, since: undefined }]]);
});

test('A copy that does not say which version it is of shows only once the viewer does not answer, and the whole list is asked for', async (t) => {
  const { list, shown, isInReach, answers } = listOf(t, { sessions: [api], run, version: undefined, savedAt: 1 });

  const isRestored = await list.restore();
  const before = shown();
  void list.look();
  await answers(undefined);
  const away = [shown(), isInReach()];
  void list.look();

  assert.deepEqual([isRestored, before, away], [false, [], [['api'], false]]);
  assert.deepEqual(await answers({ version: 6, total: 2, sessions: [docs, web] }), { since: '' });
  assert.deepEqual([shown(), isInReach()], [['docs', 'web'], true]);
});

test('Out of reach of the viewer the page keeps the list it has, and asks for what changed since once it is back', async (t) => {
  const { list, shown, isInReach, answers } = listOf(t, { sessions: [web], run, version: 1, savedAt: 1 });
  void list.look();
  await answers({ version: 5, total: 2, sessions: [api, docs] });

  void list.look();
  await answers(undefined);
  const away = [shown(), isInReach()];
  void list.look();

  assert.deepEqual(away, [['api', 'docs'], false]);
  assert.deepEqual(await answers({ version: 6, total: 2, sessions: [] }), { since: '5', run });
  assert.equal(isInReach(), true);
});

test('A session gone is told by the count alone: the whole list is asked for at once, the one before standing until it comes', async (t) => {
  const { list, shown, isInReach, answers } = listOf(t);
  void list.look();
  await answers({ version: 5, total: 2, sessions: [api, docs] });
  void list.look();
  await answers(undefined);

  void list.look();
  await answers({ version: 6, total: 1, sessions: [] });
  const meanwhile = [shown(), isInReach()];

  assert.deepEqual(meanwhile, [['api', 'docs'], true]);
  assert.deepEqual(await answers({ version: 6, total: 1, sessions: [docs] }), { since: '' });
  assert.deepEqual(shown(), ['docs']);
});

test('What a viewer started anew tells takes the place of the list, and of the copy: a session gone is in neither', async (t) => {
  const { list, shown, saves, answers, waiting } = listOf(t);
  void list.look();
  await answers({ version: 500, total: 2, sessions: [api, docs] });

  void list.look();
  const asked = await answers({ run: 'second', version: 100, total: 1, sessions: [docs] });

  assert.deepEqual([asked, shown(), waiting()], [{ since: '500', run }, ['docs'], []]);
  assert.deepEqual(saves.at(-1), { sessions: ['docs'], run: 'second', version: 100, since: undefined });
});

// It names no run, and tells what changed by its own clock whatever run it is asked of
test('A viewer put back to the version before is in reach: the whole list is asked for at once, and then what changed', async (t) => {
  const { list, shown, isInReach, answers, waiting } = listOf(t);
  void list.look();
  await answers({ version: 5, total: 2, sessions: [api, docs] });

  void list.look();
  const asked = [await answers({ run: undefined, version: 9, total: 3, sessions: [web] })];
  const meanwhile = [isInReach(), shown(), waiting()];
  asked.push(await answers({ run: undefined, version: 10, total: 3, sessions: [api, docs, web] }));
  void list.look();
  asked.push(await answers({ run: undefined, version: 11, total: 3, sessions: [{ ...web, activeAt: 40 }] }));

  assert.deepEqual(meanwhile, [true, ['api', 'docs'], ['GET /api/sessions']]);
  assert.deepEqual(asked, [{ since: '5', run }, { since: '' }, { since: '10', run: '' }]);
  assert.deepEqual(shown(), ['web', 'api', 'docs']);
});

test('A whole list of which one session cannot be read is not asked for again at once: it would be so without end', async (t) => {
  const { list, answers, waiting } = listOf(t);

  void list.look();
  await answers({ version: 5, total: 2, sessions: [api, { id: 'docs' }] });

  assert.deepEqual(waiting(), []);
});

test('What a notice names is asked for with what changed, and not with the whole list, which it says nothing of', async (t) => {
  const { list, answers } = listOf(t);

  list.changed('scan-1');
  const whole = await answers({ version: 5, total: 1, sessions: [api] });
  list.changed('scan-2');

  assert.deepEqual([whole, await answers({ version: 6, total: 1, sessions: [] })], [{ since: '' }, { since: '5', run, observed: 'scan-2' }]);
});

test('The browser is given what changed since the version its copy is of, and the whole list where it has none or a session is gone', async (t) => {
  const { list, saves, answers } = listOf(t);
  for (const answer of [
    { version: 5, total: 2, sessions: [api, docs] },
    { version: 7, total: 2, sessions: [] },
    { version: 9, total: 2, sessions: [docs] },
    { version: 11, total: 1, sessions: [] },
    { version: 11, total: 1, sessions: [docs] },
  ]) {
    void list.look();
    await answers(answer);
  }

  assert.deepEqual(saves, [
    { sessions: ['api', 'docs'], run, version: 5, since: undefined },
    { sessions: ['docs'], run, version: 9, since: 5 },
    { sessions: ['docs'], run, version: 11, since: undefined },
  ]);
});

test('The page is told that its list has caught up as something changes or another minute comes, and not otherwise', async (t) => {
  const { list, caughtUp, answers } = listOf(t);
  const nothing = { version: 5, total: 1, sessions: [] };
  const told = [];
  for (const { answer, minutes = 0 } of [{ answer: { ...nothing, sessions: [api] } }, { answer: nothing }, { answer: nothing, minutes: 1 }, { answer: undefined }]) {
    t.mock.timers.tick(minutes * 60_000);
    void list.look();
    await answers(answer);
    told.push(caughtUp());
  }

  assert.deepEqual(told, [1, 1, 2, 2]);
});

test('What answers in place of the viewer, a login or a proxy, is no list: the page is out of its reach', async (t) => {
  const { list, isInReach, shown, answers } = listOf(t, { sessions: [api], run, version: 5, savedAt: 1 });
  await list.restore();

  void list.look();
  await answers({ error: 'log in first' });

  assert.deepEqual([isInReach(), shown()], [false, ['api']]);
});
