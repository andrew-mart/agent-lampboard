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
  page.viewer.answers('POST /api/side/archive', { ok: true });
  const titles = [];

  for (const chip of ['Side · Asked aside', 'Thread · Asked in Codex', 'Side · Asked aside']) {
    await page.press(chip);
    titles.push(page.title());
  }
  await page.press('Archive this side conversation, as Codex does: press again');
  await page.press('Press again to archive it');

  assert.deepEqual(titles, [aside.title, thread.title, aside.title]);
  assert.deepEqual(page.viewer.asked('POST /api/side/archive').map(({ body }) => body), [{ session: aside.id }]);
  assert.equal(page.title(), thread.title);
});

test('The model of a Codex session is chosen over it, and told to its terminal as a command', async (t) => {
  const page = await openPage(t, { sessions: [thread], herdr }, { at: `#/${thread.id}` });
  page.viewer.answers('GET /api/codex/models', { models: [{ slug: 'small', levels: ['low'], defaultLevel: 'low' }] });

  await page.press('Choose model and effort');
  await page.press('small');

  assert.deepEqual(page.viewer.asked('POST /api/send').map(({ body }) => [body.session, body.text]), [[thread.id, '/model small --reasoning=low']]);
});
