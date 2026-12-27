import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { prompt, session } from '../test-support/memory-viewer.js';
import { checkout, icons } from '../test-support/sessions.js';

/** @type {import('../test-support/memory-herdr.js').Workspaces} */
const herdr = { shop: { tests: { session: checkout, status: 'working' }, server: {} }, site: { icons: { session: icons } } };

/**
 * A page whose chime can sound: its audio is made three seconds after it opens and wakes at a press.
 * @param {import('node:test').TestContext} t
 */
async function pageWithSound(t) {
  const page = await openPage(t, { sessions: [checkout, icons], herdr });
  await page.passes(3000);
  await page.open(checkout);
  return page;
}

test('An agent that finishes its turn is told by a chime, the page out of sight too', async (t) => {
  const page = await pageWithSound(t);
  const atFirst = page.sounds();

  await page.viewer.tab('tests', { status: 'done' });
  const finished = page.sounds();
  await page.viewer.tab('tests', { status: 'working' });
  await page.goesOutOfSight();
  await page.viewer.tab('tests', { status: 'done' });

  assert.equal(atFirst, 0);
  assert.ok(finished > 0, 'no chime in sight');
  assert.ok(page.sounds() > finished, 'no chime out of sight');
});

test('No chime sounds while it is muted; turned on again it sounds once, to be heard', async (t) => {
  const page = await pageWithSound(t);
  await page.press('Mute the chime when an agent finishes');

  await page.viewer.tab('tests', { status: 'done' });
  const muted = page.sounds();
  await page.press('Chime when an agent finishes');

  assert.equal(muted, 0);
  assert.ok(page.sounds() > 0, 'no chime as it is turned on');
});

test('No chime sounds for a tab with its lamps turned off', async (t) => {
  const page = await pageWithSound(t);
  await page.press('tests');
  await page.press('Turn its lamps off');

  await page.viewer.tab('tests', { status: 'done' });

  assert.equal(page.sounds(), 0);
});

test('The page goes on to the session a tab went on with, the one before it linked over the feed', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr }, { at: `#/${checkout.id}` });
  const cleared = session({ title: 'After /clear', cwd: '/home/ann/shop', minutesAgo: 0 });

  await page.viewer.tab('tests', { session: cleared, status: 'idle' });
  const wentTo = page.address();
  await page.viewer.writes(cleared, prompt('Start over'));

  assert.equal(wentTo, `#/${cleared.id}`);
  assert.deepEqual([page.title(), page.feed()], ['After /clear', ['Start over']]);
  assert.match(page.texts('.tab-earlier').join(), /Fix the flaky checkout test/);
});

test('A session its tab went on with out of sight stands on the page come back to, the one before it linked, the viewer gone meanwhile', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr }, { at: `#/${checkout.id}` });
  const cleared = session({ title: 'After /clear', cwd: '/home/ann/shop', minutesAgo: 0 });

  await page.goesOutOfSight();
  await page.viewer.tab('tests', { session: cleared, status: 'idle' });
  await page.viewer.leaves();
  await page.comesIntoSight();

  assert.equal(page.address(), `#/${cleared.id}`);
  assert.match(page.texts('.tab-earlier').join(), /Fix the flaky checkout test/);
});

test('A conversation its tab went on from leads to the one that runs there now, the /clear sent in it left out', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr }, { at: `#/${checkout.id}` });
  const cleared = session({ title: 'After /clear', cwd: '/home/ann/shop', minutesAgo: 0 });
  await page.type('/clear');
  await page.key('Enter');
  const sent = page.feed().at(-1);
  await page.viewer.tab('tests', { session: cleared, status: 'idle' });
  await page.viewer.writes(cleared, prompt('Start over'));

  await page.press('Read the conversation this tab had before this one');
  const earlier = [page.title(), page.feed().at(-1), page.texts('.composer-resume-where').join()];
  await page.press('After /clear', { in: '.composer' });

  assert.equal(sent, '/clear');
  assert.deepEqual(earlier, [checkout.title, 'It waits for a real clock.', 'Its tab went on with After /clear']);
  assert.equal(page.title(), 'After /clear');
});

test('The box of a session tells at once that its agent is at work, and that it is done', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr }, { at: `#/${checkout.id}` });
  const says = [page.box().placeholder];

  await page.viewer.tab('tests', { status: 'done' });
  says.push(page.box().placeholder);
  await page.viewer.tab('tests', { status: 'working' });
  says.push(page.box().placeholder);

  const atWork = 'Claude is working — your message will be queued';
  assert.deepEqual(says, [atWork, 'Message Claude…', atWork]);
});

test('Out of reach of the viewer the page keeps what it was told of herdr last', async (t) => {
  const atRest = { shop: { tests: { session: checkout }, server: {} }, site: { icons: { session: icons } } };
  const page = await openPage(t, { sessions: [checkout, icons], herdr: atRest }, { at: `#/${checkout.id}` });
  await page.key('Ctrl+Q');
  /** The tabs, the workspaces and the lamp of the session kept lit; and in the other list, where each session ran. */
  const shows = async () => {
    const told = [page.tabs(), page.texts('.herdr-name'), page.lamp(checkout)];
    await page.press('Every session, latest first');
    const places = page.texts('.session-place');
    await page.press("herdr's workspaces and their tabs, as herdr shows them");
    return [...told, places];
  };
  const before = await shows();

  await page.viewer.leaves();
  await page.passes(120_000);

  assert.deepEqual(before, [['tests', 'server'], ['shop', 'site'], 'kept', ['tests shop', 'icons site']]);
  assert.deepEqual(await shows(), before);
});

test('A terminal in which Claude Code starts gives way to the feed of its session', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr }, { at: '#/pane/w1:p2' });
  const terminal = page.title();
  const started = session({ title: 'Started by hand', cwd: '/home/ann/shop', minutesAgo: 0 });

  await page.viewer.tab('server', { session: started, status: 'idle' });

  assert.deepEqual([terminal, page.address()], ['shop · server', `#/${started.id}`]);
});
