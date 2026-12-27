// What opens over the page, in the whole of it: what a key goes on to do once it has closed something, and what an answer
// that comes late does to what was opened since.
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
