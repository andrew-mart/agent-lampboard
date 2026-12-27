import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

/** @type {import('../test-support/memory-herdr.js').Workspaces} */
const herdr = { shop: { tests: { session: checkout, status: 'done' } }, site: { icons: { session: icons } } };
const knows = { sessions: [checkout, icons], herdr };

test('An answer is seen as its session is opened: its lamp goes out, here and on the other devices', async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });
  const before = page.lamp(checkout);

  await page.open(checkout);
  const opened = page.lamp(checkout);
  await page.open(icons);

  assert.deepEqual([before, opened, page.lamp(checkout)], ['ready', 'idle', 'idle']);
  assert.deepEqual(page.viewer.asked('POST /api/seen').map(({ body }) => body.pane), ['w1:p1']);
});

test('An answer seen has its lamp out in the table of the open tabs too', async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });
  const ready = () => page.texts('.open-tabs-table [data-status="ready"]').length;

  await page.press('Sum up the open tabs');
  const unseen = ready();
  await page.press(checkout.title, { in: '.open-tabs-table' });
  await page.press('Sum up the open tabs');

  assert.deepEqual([unseen, ready()], [1, 0]);
});

// The chime listens to herdr out of sight: the page has the answer already as its reader comes to it
for (const isBehindOthers of [false, true]) {
  test(`An answer that came with the page ${isBehindOthers ? 'behind other tabs since it was opened' : 'out of sight'}, the chime on, is seen once the page is come to`, async (t) => {
    const working = { shop: { tests: { session: checkout, status: /** @type {const} */ ('working') } } };
    const page = await openPage(t, { sessions: [checkout], herdr: working }, { at: `#/${checkout.id}`, isBehindOthers });
    if (!isBehindOthers) await page.goesOutOfSight();
    await page.viewer.tab('tests', { status: 'done' });
    const [away, toldAway] = [page.lamp(checkout), page.viewer.asked('POST /api/seen').length];

    await page.comesIntoSight();

    assert.deepEqual([away, toldAway], ['ready', 0]);
    assert.deepEqual([page.lamp(checkout), page.viewer.asked('POST /api/seen').length], ['idle', 1]);
  });
}

test('An answer the viewer could not be told of is seen all the same, over a reload too', async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });
  page.viewer.answers('POST /api/seen', undefined, { status: 500 });

  await page.open(checkout);
  await page.open(icons);
  const seen = page.lamp(checkout);
  await page.reload();

  assert.deepEqual([seen, page.lamp(checkout)], ['idle', 'idle']);
});

test('A viewer that does not take an answer for seen is told of it with the looks at herdr, not again and again', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/seen', undefined, { status: 500 });
  const told = () => page.viewer.asked('POST /api/seen').length;

  await page.viewer.tab('tests', { status: 'working' });
  await page.viewer.tab('tests', { status: 'done' });
  const atOnce = told();
  await page.passes(3 * 60_000);

  assert.equal(page.lamp(checkout), 'idle');
  assert.deepEqual([atOnce, told()], [2, 5], 'the first answer, the second, and that one again each minute');
});

test('An answer seen on another device puts its lamp out here, until the next one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });

  await page.viewer.isSeenElsewhere('tests');
  const seen = page.lamp(checkout);
  await page.viewer.tab('tests', { status: 'working' });
  await page.viewer.tab('tests', { status: 'done' });

  assert.deepEqual([seen, page.lamp(checkout)], ['idle', 'ready']);
});

test('An answer seen on another device puts the lamp of its tab out in the row of the tabs too', async (t) => {
  const tabs = { tests: { session: checkout, status: /** @type {const} */ ('done') }, icons: { session: icons } };
  const page = await openPage(t, { sessions: [checkout, icons], herdr: { shop: tabs } }, { at: `#/${icons.id}` });
  const lit = () => page.texts('.herdr-chip:has([data-status="ready"])').length;
  const before = lit();

  await page.viewer.isSeenElsewhere('tests');

  assert.deepEqual([before, lit()], [1, 0]);
});

test('An answer that came out of sight and was seen on another device lights no lamp as the page is come back to', async (t) => {
  const working = { shop: { tests: { session: checkout, status: /** @type {const} */ ('working') } } };
  const page = await openPage(t, { sessions: [checkout], herdr: working }, { kept: { localStorage: { 'viewer.sound': 'off' } } });
  await page.goesOutOfSight();
  await page.viewer.tab('tests', { status: 'done' });
  await page.viewer.isSeenElsewhere('tests');
  page.viewer.hold('GET /api/seen');

  await page.comesIntoSight();
  const untold = page.lamp(checkout);
  await page.viewer.release('GET /api/seen');

  assert.deepEqual([untold, page.lamp(checkout)], ['working', 'idle']);
});

test('An agent kept lit by Ctrl+Q stays lit though its answer is seen, on every device until let go on one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const seen = page.lamp(checkout);

  await page.key('Ctrl+Q');
  const kept = page.lamp(checkout);
  await page.reload();
  const reloaded = page.lamp(checkout);
  // what the page itself brought about is told by then: the next news is of this mark alone
  await page.passes(1000);
  await page.viewer.isLetGoElsewhere('tests');

  assert.deepEqual([seen, kept, reloaded, page.lamp(checkout)], ['idle', 'kept', 'kept', 'idle']);
});

test('An agent kept lit stays lit as the marks asked for before come', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('GET /api/kept', { times: 1 });
  // news of herdr's: the marks are asked for with it
  await page.viewer.tab('icons', { status: 'working' });

  await page.key('Ctrl+Q');
  const pressed = page.lamp(checkout);
  await page.viewer.release('GET /api/kept');

  assert.deepEqual([pressed, page.lamp(checkout)], ['kept', 'kept']);
});

test('The second answer of an agent stays seen as the marks asked for before come, which tell of its first', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.open(icons);
  await page.viewer.tab('tests', { status: 'working' });
  await page.viewer.tab('tests', { status: 'done' });
  page.viewer.hold('GET /api/seen', { times: 1 });
  await page.viewer.tab('icons', { status: 'working' });
  const lamps = [page.lamp(checkout)];

  await page.open(checkout);
  await page.open(icons);
  lamps.push(page.lamp(checkout));
  await page.viewer.release('GET /api/seen');

  assert.deepEqual([...lamps, page.lamp(checkout)], ['ready', 'idle', 'idle']);
});

test('An agent is kept lit and let go from over its session, from its tab and from its row as well', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  /** Its lamp, each time, and whether the button over the session stands pressed. @type {unknown[]} */
  const lamps = [];
  const note = () => lamps.push([page.lamp(checkout), page.texts('.session-head [aria-pressed="true"].head-keep-lit').length === 1]);

  await page.press('Keep its lamp lit, to come back to later — again to let it go out (Ctrl+Q)');
  note();
  await page.press('tests', { in: '.herdr-tab-bar' });
  await page.press('Let its lamp go out: no need to come back');
  note();
  await page.open(checkout);
  await page.press('Keep its lamp lit, to come back to later (Ctrl+Q)', { in: '.herdr-tabs' });
  note();
  await page.open(checkout);
  await page.press('Let its lamp go out: no need to come back', { in: '.herdr-tabs' });
  await page.reload();
  note();

  assert.deepEqual(lamps, [['kept', true], ['idle', false], ['kept', true], ['idle', false]]);
});

test('An agent with no session told yet is kept lit from over its terminal, and let go there by Ctrl+Q', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server: {}, review: { agent: 'codex' } } } }, { at: '#/pane/w1:p1' });
  await page.press('review', { in: '.herdr-tab-bar' });
  /** Its row in herdr's list, and its tab. */
  const kept = () => page.texts('.herdr-tab [data-status="kept"], .herdr-chip [data-status="kept"]').length;

  await page.press('Keep its lamp lit, to come back to later — again to let it go out (Ctrl+Q)');
  const pressed = kept();
  await page.key('Ctrl+Q');

  assert.deepEqual([pressed, kept()], [2, 0]);
});

test('Ctrl+Q over the terminal of a plain shell keeps nothing lit: it has no lamp', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server: {} } } }, { at: '#/pane/w1:p1' });
  // the keys are the shell's as long as the cursor is in it
  await page.press("The tab's conversations, and the tabs closed");

  await page.key('Ctrl+Q');

  assert.deepEqual(page.viewer.asked('POST /api/kept'), []);
});

test('A session open in two tabs, the lamps of the first turned off, is kept lit in the other', async (t) => {
  const tabs = { quiet: { session: checkout, lamps: /** @type {const} */ ('off') }, tests: { session: checkout } };
  const page = await openPage(t, { sessions: [checkout], herdr: { shop: tabs } }, { at: `#/${checkout.id}` });

  await page.press('Keep its lamp lit, to come back to later — again to let it go out (Ctrl+Q)');
  const byTheButton = page.lamp(checkout);
  await page.key('Ctrl+Q');

  assert.deepEqual([byTheButton, page.lamp(checkout)], ['kept', 'idle']);
});

test('Ctrl+Q keeps no agent lit in a tab with its lamps turned off', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr: { shop: { tests: { session: checkout, lamps: 'off' } } } }, { at: `#/${checkout.id}` });

  await page.key('Ctrl+Q');
  await page.press('tests', { in: '.herdr-tab-bar' });
  await page.press('Turn its lamps on');

  assert.equal(page.lamp(checkout), 'idle');
});
