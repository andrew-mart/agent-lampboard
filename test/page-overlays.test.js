// What opens over the page, in the whole of it: what a key goes on to do once it has closed something.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout } from '../test-support/sessions.js';

/** @type {import('../test-support/memory-viewer.js').Knows} */
const knows = { sessions: [checkout], herdr: { shop: { tests: { session: checkout } } } };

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
