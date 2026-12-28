import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { prompt, session } from '../test-support/memory-viewer.js';

/** A conversation with Codex, and one it was asked aside in: a session of its own. */
const thread = session({ title: 'Asked in Codex', cwd: '/home/ann/shop', minutesAgo: 1, agent: 'codex' });
const aside = session({ title: 'Asked aside', cwd: '/home/ann/shop', minutesAgo: 0, agent: 'codex' });
const herdr = { shop: { codex: { session: thread } } };

test("A session taken for Claude Code's is opened anew as Codex's once herdr tells it is", async (t) => {
  const page = await openPage(t, { herdr }, { at: `#/${thread.id}` });
  page.viewer.hold('GET /api/herdr');
  await page.reload();
  const before = page.box().placeholder;

  await page.viewer.release('GET /api/herdr');

  assert.deepEqual([before, page.box().placeholder], ['Message Claude…', 'Message Codex…']);
});

test("A session taken for Claude Code's is opened anew as Codex's once the list has it", async (t) => {
  const page = await openPage(t, { herdr: {} }, { at: `#/${thread.id}` });
  const before = page.texts('.composer-hint');

  await page.viewer.writes(thread, prompt('Add a test'));

  assert.match(before.join(), /claude --resume/);
  assert.match(page.texts('.composer-hint').join(), /codex resume/);
  assert.equal(page.viewer.asked('POST /api/feeds/unwatch').length, 1, 'the feed it was opened with first goes on');
});

test('The session of the address waits for the list to tell whose it is, and is opened once', async (t) => {
  const written = session({ title: 'Written in Codex', cwd: '/home/ann/shop', minutesAgo: 1, agent: 'codex', said: [prompt('Add a test')] });
  const page = await openPage(t, { sessions: [written], herdr: {} }, { at: `#/${written.id}` });

  assert.match(page.texts('.composer-hint').join(), /codex resume/);
  assert.equal(page.viewer.asked('POST /api/feeds/watch').length, 1);
});

test('The feed of a session of Codex tells in its name what it said on its own, and what it has yet to write down', async (t) => {
  const instructed = session({ title: 'Asked in Codex', cwd: '/home/ann/shop', minutesAgo: 1, agent: 'codex', said: [{ ...prompt('Read AGENTS.md first'), isMeta: true }] });
  const page = await openPage(t, { sessions: [instructed], herdr: { shop: { codex: { session: instructed } } } }, { at: `#/${instructed.id}` });

  await page.type('Add a test');
  await page.key('Enter');

  assert.deepEqual(page.texts('.card.meta summary, .msg.sent .queued'), ['Codex service message', 'Sent — the terminal took it; waiting for Codex to write it down']);
});

test('A question asked of Codex aside opens the side conversation it is answered in', async (t) => {
  const page = await openPage(t, { sessions: [thread, aside], herdr }, { at: `#/${thread.id}` });
  page.viewer.answers('POST /api/btw', { ok: true, side: aside.id });

  await page.type('/btw Which clock?');
  await page.key('Enter');

  assert.deepEqual(page.viewer.asked('POST /api/btw').map(({ body }) => body), [{ session: thread.id, question: 'Which clock?' }]);
  assert.equal(page.title(), aside.title);
});

test('A side conversation of Codex is gone to from its thread and back, and put away returns to the thread', async (t) => {
  const beside = { shop: { codex: { session: thread, side: aside.id } } };
  const page = await openPage(t, { sessions: [thread, aside], herdr: beside }, { at: `#/${thread.id}` });
  const titles = [];

  const tabs = [];
  for (const chip of ['Side · Asked aside', 'Thread · Asked in Codex', 'Side · Asked aside']) {
    await page.press(chip);
    titles.push(page.title());
    tabs.push(page.tabs().join());
  }
  await page.press('Archive this side conversation, as Codex does: press again');
  await page.press('Press again to archive it');

  assert.deepEqual(titles, [aside.title, thread.title, aside.title]);
  assert.deepEqual(tabs, ['codex', 'codex', 'codex'], 'the tab of the thread it is open beside');
  assert.deepEqual([page.title(), page.texts('.fact-going')], [thread.title, []]);
});

test('The chip that leads to a side conversation has the name the list gives it now', async (t) => {
  const beside = { shop: { codex: { session: thread, side: aside.id } } };
  const page = await openPage(t, { sessions: [thread, aside], herdr: beside }, { at: `#/${thread.id}` });
  const listed = [thread, { ...aside, title: 'Which clock?' }].map(({ said: _, ...info }) => info);
  page.viewer.answers('GET /api/sessions', { version: 1000, total: 2, sessions: listed });

  await page.passes(60_000);

  assert.deepEqual(page.texts('.fact-going'), ['Side · Which clock?']);
});

/** What each agent tells of its models, and the command by which one is chosen in its terminal. */
const catalogs = /** @type {const} */ ([
  ['codex', { models: [{ slug: 'small', levels: ['low'], defaultLevel: 'low' }] }, '/model small --reasoning=low'],
  ['agy', { models: [{ name: 'small', defaultId: 'small-low', efforts: [{ level: 'low', id: 'small-low' }] }] }, '/model small-low'],
]);
for (const [agent, models, command] of catalogs) {
  test(`The model of a session of ${agent} is chosen over it, told to its terminal as a command that is no phrase of its user's`, async (t) => {
    const asked = session({ title: 'Asked elsewhere', cwd: '/home/ann/shop', minutesAgo: 1, agent });
    const page = await openPage(t, { sessions: [asked], herdr: { shop: { work: { session: asked } } } }, { at: `#/${asked.id}` });
    page.viewer.answers(`GET /api/${agent}/models`, models);
    page.viewer.answers('POST /api/send', { ok: false, error: 'asking' }, { times: 1 });

    await page.press('Choose model and effort');
    await page.press('small');
    const refused = page.texts('.agy-picker-status');
    await page.press('small');
    await page.viewer.takes(asked);
    await page.press('Show the phrases you send most, over the box');

    assert.deepEqual(refused, [`Not set — the terminal did not take ${command}`]);
    assert.deepEqual([page.feed(), page.texts('.phrase-chip')], [[command], []]);
  });
}

test('A model chosen over a session is told to its terminal once more when nothing comes of the request for it', async (t) => {
  const page = await openPage(t, { sessions: [thread], herdr: { shop: { codex: { session: thread } } } }, { at: `#/${thread.id}` });
  page.viewer.answers('GET /api/codex/models', { models: [{ slug: 'small', levels: ['low'], defaultLevel: 'low' }] });
  page.viewer.hold('POST /api/send', { times: 1 });
  await page.press('Choose model and effort');
  await page.press('small');

  await page.passes(31_000);

  const ids = page.viewer.asked('POST /api/send').map(({ body }) => body.id);
  assert.deepEqual([ids.length, new Set(ids).size, typeof ids[0]], [2, 1, 'string']);
});
