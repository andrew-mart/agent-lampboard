import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeptLamps } from '../public/view/lamp-marks.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

const pane = 'w1:p1';

/** The agents kept lit, the test being the viewer that keeps them for every device. */
function lampsKept() {
  const viewer = createViewerByHand();
  const kept = createKeptLamps();
  let news = 0;
  kept.onChange(() => (news += 1));
  return {
    kept,
    marks: () => Object.fromEntries(kept.now()),
    news: () => news,
    waiting: viewer.waiting,
    /** The request on its way by which the marks are asked for, or one is told. */
    asked: () => viewer.next('GET /api/kept'),
    told: () => viewer.next('POST /api/kept'),
    /** The viewer looked at anew, it tells these. @param {Readonly<Record<string, number>>} marks */
    async looks(marks) {
      const look = kept.look({});
      await viewer.next('GET /api/kept').answer(marks);
      await look;
    },
  };
}

// Every look at herdr asks for the marks: the lists of a thousand sessions are not drawn anew for the same ones
test('The same marks told again are no news, nor is a mark the page made itself', async () => {
  const { kept, marks, news, looks, told } = lampsKept();

  await looks({ [pane]: 5, 'w1:p2': 3 });
  await looks({ [pane]: 5, 'w1:p2': 3 });
  const looked = news();
  kept.change({ pane: 'w1:p2', count: undefined });
  const mark = told();
  await mark.answer({ ok: true });
  await looks({ [pane]: 5 });

  assert.deepEqual(mark.body, { pane: 'w1:p2', count: null });
  assert.deepEqual([looked, news(), marks()], [1, 2, { [pane]: 5 }]);
});

test('A mark stands as marks asked for before it come, until the viewer tells those it has, asked once it had the mark', async () => {
  const { kept, marks, looks, asked, told } = lampsKept();
  void kept.look({});
  const askedBefore = asked();

  kept.change({ pane, count: 5 });
  await told().answer({ ok: true });
  await askedBefore.answer({});
  const stands = marks();
  // let go of on another device since
  await looks({});

  assert.deepEqual([stands, marks()], [{ [pane]: 5 }, {}]);
});

for (const { how, goes } of [
  { how: 'does not answer', goes: (/** @type {ReturnType<ReturnType<typeof lampsKept>['told']>} */ mark) => mark.fail() },
  { how: 'fails at', goes: (/** @type {ReturnType<ReturnType<typeof lampsKept>['told']>} */ mark) => mark.answer(undefined, 500) },
]) {
  test(`A mark the viewer ${how} stands, and is told again with each look until the viewer has it`, async () => {
    const { kept, marks, looks, told, waiting } = lampsKept();

    kept.change({ pane, count: 5 });
    await goes(told());
    const meanwhile = waiting();
    await looks({});
    await goes(told());
    await looks({});
    await told().answer({ ok: true });
    await looks({ [pane]: 5 });

    assert.deepEqual([meanwhile, waiting(), marks()], [[], [], { [pane]: 5 }]);
  });
}

// Told together, the viewer could make them in any order
test('An agent kept lit and let go of at once is told so in that order', async () => {
  const { kept, marks, told, waiting } = lampsKept();

  kept.change({ pane, count: 5 });
  kept.change({ pane, count: undefined });
  const [first, meanwhile] = [told(), waiting()];
  await first.answer({ ok: true });
  const second = told();
  await second.answer({ ok: true });

  assert.deepEqual([first.body.count, meanwhile, second.body.count], [5, [], null]);
  assert.deepEqual([marks(), waiting()], [{}, []]);
});

test('A mark not answered is told no more once there is a later one for the same agent', async () => {
  const { kept, told, waiting } = lampsKept();
  kept.change({ pane, count: 5 });
  await told().fail();

  kept.change({ pane, count: undefined });
  const later = told();
  await later.answer({ ok: true });

  assert.deepEqual([later.body.count, waiting()], [null, []]);
});

test('A mark the viewer refuses goes as it tells next those it has, and is told no more', async () => {
  const { kept, marks, looks, told, waiting } = lampsKept();

  kept.change({ pane, count: 5 });
  await told().answer({ ok: false, error: 'unknown-pane' }, 400);
  const refused = [marks(), waiting()];
  await looks({});

  assert.deepEqual([refused, marks(), waiting()], [[{ [pane]: 5 }, []], {}, []]);
});
