import { test } from 'node:test';
import assert from 'node:assert/strict';
import { namedShop, startsAt } from '../test-support/named-shop.js';

// With no browser open and no herdr there, the viewer names a session as soon as something was written in it. The model hears what
// was written, the folder and the names there are, and nothing is asked twice
test('A new session is named by its first prompt, without herdr', async () => {
  const shop = namedShop({ sessions: { s1: { prompts: ['The discount is counted twice'] } } });

  await shop.naming.look();
  await shop.naming.look();

  assert.deepEqual([await shop.named(), shop.asked.length], [{ s1: 'checkout' }, 1]);
  for (const told of ['Workspace: shop', 'Other tabs: none', 'The discount is counted twice']) assert.ok(shop.asked[0]?.includes(told), told);
});

// Thousands of sessions lie in the archive, and most of all are a program's: nothing of either goes to the model. A session of long
// ago counts once its user writes in it again; a prompt written as the viewer was being started anew, too
test('Only a session that its user writes in now is named', async () => {
  const prompts = ['The discount is counted twice'];
  const shop = namedShop({
    sessions: {
      archived: { prompts, minutesAgo: 600 },
      atWorkForHours: { prompts, minutesAgo: 600, answeredAgo: -1 },
      whileRestarted: { prompts, minutesAgo: 1 },
      program: { prompts, kind: 'sdk' },
      side: { prompts, side: 'whileRestarted' },
      silent: { prompts: [] },
    },
  });

  await shop.naming.look();

  assert.deepEqual([await shop.named(), shop.asked.length], [{ whileRestarted: 'checkout' }, 1]);
});

// The prompts written next may tell what the first one did not; those there were are not asked about again, by a viewer started
// anew neither
test('A session that tells no subject is asked about again only once more is written in it', async () => {
  const sessions = { s1: { prompts: ['go on'], minutesAgo: -1 } };
  const shop = namedShop({ sessions, answer: (question) => (question.includes('coupons') ? 'coupons' : '-') });

  for (let look = 0; look < 3; look++) await shop.naming.look();
  assert.deepEqual([await shop.named(), shop.asked.length, await shop.names.get('s1')], [{}, 1, { namelessUpTo: startsAt + 60_000 }]);
  sessions.s1 = { prompts: ['go on', 'Now the coupons'], minutesAgo: -2 };
  await shop.naming.look();

  assert.deepEqual([await shop.named(), shop.asked.length], [{ s1: 'coupons' }, 2]);
});

// agy tells by its title of a conversation that somebody works in it, and may do so once nothing more is written there
test('A session found to be worked in by hand only later is named then', async () => {
  /** @type {Record<string, import('../test-support/named-shop.js').ShopSession>} */
  const sessions = { s1: { prompts: ['Look'], kind: 'interactive' } };
  const shop = namedShop({ sessions, isListReadLater: true });
  sessions.s1 = { prompts: ['Look'], kind: 'sdk' };
  await shop.naming.look();
  assert.equal(shop.asked.length, 0);

  sessions.s1 = { prompts: ['Look'], kind: 'interactive' };
  await shop.naming.look();

  assert.deepEqual(await shop.named(), { s1: 'checkout' });
});

// What the model writes is not always a name: it may answer the prompt instead, or copy its words
test('Only what is a name is given', async () => {
  const answers = { '  "Phase 08".\n': 'phase 08', 'web-7007 review': 'web-7007 review', 'vat 0% release': 'vat 0% release', '-': undefined, '': undefined, ноутбук: undefined, 14: undefined, 'Read TASK.md fully, execute the task': undefined, 'orders\n\nThe tab is about orders': undefined, 'authorization-middleware-refactoring': undefined };
  /** @type {Record<string, string | undefined>} */
  const given = {};
  for (const answer of Object.keys(answers)) {
    const shop = namedShop({ sessions: { s1: { prompts: ['Look'] } }, answer: () => answer });
    await shop.naming.look();
    given[answer] = (await shop.named()).s1;
  }

  assert.deepEqual(given, answers);
});

// The model may be out of reach for hours: it is asked now and then, less and less often, and another session has its turn
test('A model that fails is asked again after a while', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  let isUp = false;
  const shop = namedShop({
    sessions: { s1: { prompts: ['First'] }, s2: { prompts: ['Second'] } },
    answer: () => {
      if (!isUp) throw new Error('no network');
      return 'checkout';
    },
  });
  const askedAfter = [];
  for (const minutes of [0, 0, 1, 1, 1]) {
    shop.wait(minutes);
    await shop.naming.look();
    askedAfter.push(shop.asked.length);
  }
  assert.deepEqual(askedAfter, [1, 1, 2, 2, 3]);
  assert.deepEqual(shop.asked.map((question) => /First|Second/.exec(question)?.[0]), ['First', 'Second', 'First']);

  isUp = true;
  shop.wait(60);
  await shop.naming.look();

  assert.deepEqual(await shop.named(), { s1: 'checkout', s2: 'checkout' });
});

const written = { prompts: ['The discount is counted twice'] };
/** A name by the first word of the prompt. @param {string} question */
const aboutPrompt = (question) => `about ${/<prompt>\n(\w+)/.exec(question)?.[1]}`;

// herdr numbers a tab that nobody named by its place, and the viewer numbers a copy of such a one after it. The model hears which
// workspace the tab is in, and how the others there are named
test('A tab that nobody named gets the name of its session', async () => {
  const numbered = namedShop({ tabs: [{ label: 'orders' }, { label: '2', runs: { p2: 's1' } }, { label: 'phase 08' }, { label: '4' }], sessions: { s1: written } });
  const copied = namedShop({ tabs: [{ label: 'orders' }, { label: '1::1', runs: { p2: 's1' } }], sessions: { s1: written } });

  await numbered.naming.look();
  await copied.naming.look();

  assert.deepEqual([numbered.labels(), copied.labels()], [['orders', 'checkout', 'phase 08', '4'], ['orders', 'checkout']]);
  for (const told of ['Workspace: the shop', 'Other tabs: orders, phase 08\n']) assert.ok(numbered.asked[0]?.includes(told), told);
});

// A name given by hand stays, and is the session's as well: the model is not asked for another. A number that is not the tab's
// place is such a name too. What stands ahead of the words is the tab's alone: its icon, its session's id. A session with nothing
// written in it goes by an id that agy may give it anew
test('A tab named by hand keeps its name, and its session goes by it', async () => {
  const shop = namedShop({
    tabs: [{ label: '⭐ 0f6b1c2d prices', runs: { p1: 's1' } }, { label: '14', runs: { p2: 's2' } }, { label: 'later', runs: { p3: 's3' } }],
    sessions: { s1: written, s2: written, s3: {} },
  });

  for (let look = 0; look < 2; look++) await shop.naming.look();

  assert.deepEqual([shop.labels(), shop.asked, await shop.named()], [['⭐ 0f6b1c2d prices', '14', 'later'], [], { s1: 'prices', s2: '14' }]);
});

// The model takes seconds: the tab may be named by hand meanwhile, or closed, another one going by its number then
test('A name given by hand while the model thinks stays', async () => {
  /** @type {import('../test-support/named-shop.js').ShopTab[]} */
  const tabs = [{ label: 'orders' }, { label: '2', runs: { p2: 's1' } }, { label: '3', runs: { p3: 's2' } }];
  const shop = namedShop({
    tabs,
    sessions: { s1: written },
    answer: () => {
      tabs.splice(1, 2, { label: '2', runs: { p3: 's2' } }, { label: 'prices', runs: { p2: 's1' } });
      return 'checkout';
    },
  });

  for (let look = 0; look < 2; look++) await shop.naming.look();

  assert.deepEqual([shop.labels(), await shop.named()], [['orders', '2', 'prices'], { s1: 'prices' }]);
});

// The conversation begun in the pane after /clear is about something else. The same one keeps its name, and so does the tab when a
// session is begun in its other pane, or when its user has named it since
test('A tab named here is named anew only for the next conversation in the same pane', async () => {
  /** @type {import('../test-support/named-shop.js').ShopTab} */
  const tab = { label: '1', runs: { p1: 's1' } };
  const shop = namedShop({ tabs: [tab], sessions: { s1: { prompts: ['first'] }, s2: { prompts: ['second'] }, s3: { prompts: ['third'] }, s4: { prompts: ['fourth'] } }, answer: aboutPrompt });
  const labels = [];
  for (const runs of [{ p1: 's1' }, { p1: 's1', p5: 's2' }, { p1: 's3', p5: 's2' }]) {
    tab.runs = runs;
    for (let look = 0; look < 2; look++) await shop.naming.look();
    labels.push(tab.label);
  }
  tab.label = 'prices';
  tab.runs = { p1: 's4' };
  await shop.naming.look();

  assert.deepEqual([...labels, tab.label], ['about first', 'about first', 'about third', 'prices']);
});

// An icon put ahead of a name given here is a name of the user's by then
test('A tab named here that its user changed since is theirs', async () => {
  /** @type {import('../test-support/named-shop.js').ShopTab} */
  const tab = { label: '1', runs: { p1: 's1' } };
  const shop = namedShop({ tabs: [tab], sessions: { s1: written, s2: written } });
  await shop.naming.look();
  tab.label = '⭐ checkout';
  await shop.naming.look();
  tab.runs = { p1: 's2' };
  await shop.naming.look();

  assert.equal(tab.label, '⭐ checkout');
});

// Moved to another workspace a tab has another id, and so have its panes; one that a session is opened again in is a new one
test('A tab under another id is known by the name of its session', async () => {
  /** @type {import('../test-support/named-shop.js').ShopTab[]} */
  const tabs = [{ label: '1', runs: { p1: 's1' } }];
  /** @type {Record<string, import('../test-support/named-shop.js').ShopSession>} */
  const sessions = { s1: { prompts: ['first'] } };
  const shop = namedShop({ tabs, sessions, answer: aboutPrompt });
  await shop.naming.look();
  tabs.splice(0, 1, { label: 'about first', runs: { p7: 's1' } }, { label: '2', runs: { p8: 's1' } });
  await shop.naming.look();
  assert.deepEqual([shop.labels(), shop.asked.length], [['about first', 'about first'], 1]);

  sessions.s2 = { prompts: ['second'] };
  tabs.splice(0, 2, { ...tabs[0], label: 'about first', runs: { p7: 's2' } });
  await shop.naming.look();
  assert.deepEqual(shop.labels(), ['about second']);
});

// Its number typed in place of a name asks for one made up here
test('A tab that is given its number back gets a name made up', async () => {
  /** @type {import('../test-support/named-shop.js').ShopTab} */
  const tab = { label: 'prices', runs: { p1: 's1' } };
  const shop = namedShop({ tabs: [tab], sessions: { s1: written } });
  await shop.naming.look();
  tab.label = '1';
  for (let look = 0; look < 2; look++) await shop.naming.look();

  assert.deepEqual([tab.label, await shop.named()], ['checkout', { s1: 'checkout' }]);
});

/** A conversation that has gone on. */
const goneOn = { title: 'Double discount', prompts: ['The discount is counted twice', 'go on', 'Now the coupons'] };

// Asked for, another name takes the place of any, one given by hand too. The model hears the one that did not suit, and all that is known
// of the conversation: its title was made up from its first prompt. What stands ahead of the name stays: the tab's icon, its session's id
test('Another name takes the place of any', async () => {
  /** @type {Record<string, string[]>} */
  const labels = {};
  for (const label of ['prices', '⭐ prices', '🧑‍💻 0f6b1c2d prices', '1']) {
    const shop = namedShop({ tabs: [{ label, runs: { p1: 's1' } }, { label: 'orders' }], sessions: { s1: { ...goneOn, minutesAgo: 600 } }, answer: () => 'coupons' });
    await shop.naming.look();

    assert.deepEqual(await shop.naming.another('s1'), { ok: true, name: 'coupons' });
    await shop.naming.look();

    labels[label] = shop.labels();
    assert.deepEqual(await shop.named(), { s1: 'coupons' });
    const told = ['Double discount', 'The discount is counted twice', 'Now the coupons', 'the shop', 'orders'];
    for (const what of told) assert.ok(shop.asked[0]?.includes(what), what);
    assert.equal(shop.asked[0]?.includes('named "prices" now, which does not suit'), label !== '1');
  }

  assert.deepEqual(labels, { prices: ['coupons', 'orders'], '⭐ prices': ['⭐ coupons', 'orders'], '🧑‍💻 0f6b1c2d prices': ['🧑‍💻 0f6b1c2d coupons', 'orders'], 1: ['coupons', 'orders'] });
});

test('A closed session, or one outside herdr, gets another name as well', async () => {
  const shop = namedShop({ sessions: { s1: goneOn }, answer: (question) => (question.includes('"checkout" now') ? 'coupons' : 'checkout') });
  await shop.naming.look();

  assert.deepEqual([await shop.naming.another('s1'), await shop.named()], [{ ok: true, name: 'coupons' }, { s1: 'coupons' }]);
});

// Whoever asked for it waits for it, and is told when there is none. The model is asked once more before that
test('It is told why there is no other name', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  /** @param {string[]} answers @param {import('../test-support/named-shop.js').ShopSession} [session] */
  const outcomeOf = async (answers, session = goneOn) => {
    const shop = namedShop({
      tabs: [{ label: '⭐ prices', runs: { p1: 's1' } }],
      sessions: { s1: session },
      answer: () => {
        const answer = answers.shift();
        if (answer === undefined) throw new Error('claude -p failed:\nno network');
        return answer;
      },
    });
    const outcome = await shop.naming.another('s1');
    return [outcome, shop.labels()[0]];
  };

  assert.deepEqual(await outcomeOf(['Prices', 'coupons']), [{ ok: true, name: 'coupons' }, '⭐ coupons']);
  assert.deepEqual(await outcomeOf(['Prices', 'prices']), [{ ok: false, why: 'No other name came to mind' }, '⭐ prices']);
  assert.deepEqual(await outcomeOf(['-', '-']), [{ ok: false, why: 'No other name came to mind' }, '⭐ prices']);
  assert.deepEqual(await outcomeOf([], { prompts: [] }), [{ ok: false, why: 'Nothing is known yet of what goes on in this session' }, '⭐ prices']);
  assert.deepEqual(await outcomeOf([]), [{ ok: false, why: 'claude -p failed: no network' }, '⭐ prices']);
});

test('A name given by hand while another one is made up stays', async () => {
  /** @type {import('../test-support/named-shop.js').ShopTab} */
  const tab = { label: 'prices', runs: { p1: 's1' } };
  const shop = namedShop({
    tabs: [tab],
    sessions: { s1: goneOn },
    answer: () => {
      tab.label = 'sale';
      return 'coupons';
    },
  });

  assert.deepEqual(await shop.naming.another('s1'), { ok: false, why: 'The tab was given another name meanwhile' });
  await shop.naming.look();

  assert.deepEqual([tab.label, await shop.named()], ['sale', { s1: 'sale' }]);
});

// Its user may ask for another name before the first one came
test('Another name asked for while the first one is made up stands', async () => {
  /** @type {(name: string) => void} */
  let answerFirst = () => undefined;
  const shop = namedShop({
    tabs: [{ label: '1', runs: { p1: 's1' } }],
    sessions: { s1: written },
    answer: () => (shop.asked.length === 1 ? new Promise((resolve) => (answerFirst = resolve)) : 'coupons'),
  });
  const looking = shop.naming.look();
  while (shop.asked.length === 0) await new Promise(setImmediate);

  await shop.naming.another('s1');
  answerFirst('checkout');
  await looking;

  assert.deepEqual([shop.labels(), await shop.named()], [['coupons'], { s1: 'coupons' }]);
});

// Codex titles its terminal by the side conversation while it is written in; the tab is its thread's
test("Another name asked for in a side conversation is its thread's", async () => {
  const shop = namedShop({ tabs: [{ label: '1', runs: { p1: 's1' } }], sessions: { s1: goneOn, s2: { prompts: ['By the way'], side: 's1' } }, answer: () => 'coupons' });

  await shop.naming.another('s2');

  assert.deepEqual([shop.labels(), await shop.named()], [['coupons'], { s1: 'coupons' }]);
});
