// What opens over the page, in the whole of it: what a key goes on to do once it has closed something, what becomes of it as
// the page goes elsewhere, and what an answer that comes late does to what was opened since.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { session } from '../test-support/memory-viewer.js';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

/** @type {import('../test-support/memory-viewer.js').Knows} */
const knows = { sessions: [checkout, icons], herdr: { shop: { tests: { session: checkout }, server: {} }, site: { style: { session: icons } } } };

// The draft stands in the prompt box, which has the cursor again as the name is taken; the finger is still on Enter
for (const [as, words] of /** @type {const} */ ([['as it was', ''], ['anew', 'api']])) {
  test(`Enter held down over a tab's name, left ${as}, does not send what stands in the prompt box`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    await page.type('Not yet');
    page.viewer.hold('POST /api/herdr/renameTab');
    await page.key('F2');
    if (words !== '') await page.type(words);

    await page.holdKey('Enter', { meanwhile: () => page.viewer.release('POST /api/herdr/renameTab') });

    assert.deepEqual([page.cursor(), page.box().text, page.viewer.asked('POST /api/send')], ['Prompt for Claude', 'Not yet', []]);
  });
}

/**
 * What asks about a session, or about its tab: where it does, what is pressed there to have it open, and what shows then.
 * @type {Record<string, { where: string, press: readonly string[], shows: string }>}
 */
const aboutSession = {
  'The question whether to close a tab': { where: '.herdr-tab-bar', press: ['style', 'Close this tab'], shows: '.herdr-tab-closing' },
  'The name of a tab': { where: '.herdr-tab-bar', press: ['style', 'Name this tab'], shows: '.herdr-tab-name' },
  'The form of a new tab': { where: '.herdr-tab-bar', press: ['style', 'New tab beside this one'], shows: '.herdr-tab-new-name' },
  'The question whether to close a tab, in its row,': { where: '.herdr-tabs', press: [icons.title ?? '', 'Close its tab: what runs in it stops'], shows: '.herdr-row-confirm-close' },
  'The choice how to rewind a session': { where: '.scroller', press: ['Rewind to before this message'], shows: '.rewind-dialog' },
};
for (const [what, { where, press, shows }] of Object.entries(aboutSession)) {
  test(`${what} goes with it as the page goes back to another`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    await page.open(icons);
    for (const name of press) await page.press(name, { in: where });
    const before = page.texts(shows).length;

    await page.back();

    const open = [page.texts('.herdr-chip.selected'), page.texts('.herdr-tabs .selected .herdr-tab-title')];
    assert.deepEqual([before, page.texts(shows), open], [1, [], [['tests'], [checkout.title]]]);
  });
}

// Opened from a menu, which is put away then
test('The options of voice and meetings give the cursor back to the button of their menu, and go as a phone goes back to its list', async (t) => {
  const planned = session({ title: 'Plan the cluster', cwd: '/home/ann/shop', minutesAgo: 1, agent: 'codex' });
  const page = await openPage(t, { sessions: [planned], herdr: { shop: { plan: { session: planned } } } }, { device: 'phone' });
  await page.open(planned);
  const openOptions = async () => {
    await page.press('View settings');
    await page.press('Voice and meeting options');
    return page.texts('.meeting-dialog').length;
  };

  const opened = await openOptions();
  await page.key('Escape');
  const cursor = page.cursor();
  await openOptions();
  await page.back();

  assert.deepEqual([opened, cursor, page.view(), page.texts('.meeting-dialog')], [1, 'View settings', 'list', []]);
});

// A session shows from the copy that the browser has of it, and once more as the viewer has told its own
test('The choice how to rewind a session stays as the viewer answers a page just opened', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('GET /api/sessions');
  await page.reload();
  await page.press('Rewind to before this message');

  await page.viewer.release('GET /api/sessions');

  assert.deepEqual(page.texts('.rewind-quote'), ['Why is it flaky?']);
});

test("A tab's name is typed on as its session goes on in another", async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const cleared = session({ title: 'After /clear', cwd: '/home/ann/shop', minutesAgo: 0 });
  await page.key('F2');
  await page.type('a');

  await page.viewer.tab('tests', { session: cleared, status: 'idle' });
  await page.type('pi');
  await page.key('Enter');

  assert.deepEqual([page.address(), page.tabs()], [`#/${cleared.id}`, ['api', 'server']]);
});

// A side conversation of Codex is open in its thread's tab, as the bar has it
test("A tab's name is typed on as the page goes to the side conversation of its session", async (t) => {
  const [thread, aside] = ['Asked in Codex', 'Asked aside'].map((title) => session({ title, cwd: '/home/ann/shop', minutesAgo: 1, agent: 'codex' }));
  assert.ok(thread && aside);
  const page = await openPage(t, { sessions: [thread, aside], herdr: { shop: { codex: { session: thread, side: aside.id } } } }, { at: `#/${thread.id}` });
  await page.press('Side · Asked aside');
  await page.back();
  await page.key('F2');
  await page.type('a');

  await page.forward();
  await page.type('pi');
  await page.key('Enter');

  assert.deepEqual([page.title(), page.tabs()], [aside.title, ['api']]);
});

test('The form of a new workspace stays as the page goes back to another session', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.open(icons);
  await page.press('New workspace');
  await page.type('/home/ann/shop');

  await page.back();
  await page.press('Terminal');

  assert.deepEqual(page.viewer.asked('POST /api/herdr/createWorkspace').map(({ body }) => body.folder), ['/home/ann/shop']);
});

test("A tab's name taken late leaves open what was opened since in its place", async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('POST /api/herdr/renameTab');
  await page.key('F2');
  await page.type('api');
  await page.key('Enter');
  await page.key('Escape');
  await page.key('Alt+T');
  await page.type('second');

  await page.viewer.release('POST /api/herdr/renameTab');

  assert.deepEqual([page.cursor(), page.texts('.herdr-tab-new-name').length], ['Name of the new tab', 1]);
});

test('A rewind done late leaves open the choice asked for since', async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });
  page.viewer.answers('POST /api/rewind', { ok: true, prompt: 'Draw the icons' });
  page.viewer.hold('POST /api/rewind');
  await page.press('Rewind to before this message');
  await page.press('Restore conversation');
  await page.key('Escape');
  await page.press('Rewind to before this message');

  await page.viewer.release('POST /api/rewind');

  assert.deepEqual([page.texts('.rewind-quote'), page.texts('.rewind-status')], [['Draw the icons'], ['']]);
});

test('A workspace opened late leaves the form of the next one open', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('POST /api/herdr/createWorkspace');
  await page.press('New workspace');
  await page.type('/home/ann/site');
  await page.press('Terminal');
  await page.key('Escape');
  await page.press('New workspace');
  await page.type('/home/ann/shop');

  await page.viewer.release('POST /api/herdr/createWorkspace');

  assert.equal(page.texts('.herdr-new-workspace').length, 1);
});
