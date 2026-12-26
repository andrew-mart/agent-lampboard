import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout } from '../test-support/sessions.js';

const knows = { sessions: [checkout], herdr: { shop: { tests: { session: checkout } } } };
const wayOut = { label: 'Cancel (Esc)', leaves: true };
const colour = {
  id: 'colour',
  lines: ['Which colour do you prefer?'],
  options: [{ number: '1', label: 'Red', current: true }, { number: '2', label: 'Type something', current: false, takesWords: true }],
  ways: [wayOut],
};
const sizes = { id: 'sizes', lines: ['Which sizes?'], options: [{ number: '1', label: 'Small', current: true }], ways: [wayOut] };
const rewind = { id: 'rewind', lines: ['Rewind', 'Why is it flaky?'], options: [{ number: '1', label: 'Restore conversation', current: true }], ways: [wayOut] };

/**
 * The page at a session whose agent asks this in its terminal; an answer is taken so, and then this is asked there.
 * @param {import('node:test').TestContext} t
 * @param {{ asked: object, reply: object, next?: object }} terminal
 */
async function pageAsked(t, { asked, reply, next }) {
  const page = await openPage(t, knows);
  const live = { state: 'live', status: 'busy', pane: 'w1:p1', queued: [] };
  page.viewer.answers('GET /api/live', { ...live, dialog: asked });
  await page.open(checkout);
  page.viewer.answers('POST /api/dialog', reply);
  page.viewer.answers('GET /api/live', { ...live, dialog: next });
  return {
    page,
    /** @param {string} name — pressed on the card; what is asked next shows as soon as the terminal has drawn it */
    async press(name) {
      await page.press(name);
      await page.passes(1000);
    },
    card: () => page.texts('.dialog-line, .dialog-card-status'),
    given: () => page.viewer.asked('POST /api/dialog').map(({ body }) => body),
  };
}

test("An answer in one's own words goes to the viewer with the question it is for, and the next one shows", async (t) => {
  const { page, press, card, given } = await pageAsked(t, { asked: colour, reply: { ok: true }, next: sizes });

  await page.press('An answer of your own');
  await page.type('Purple');
  await press('Answer');

  assert.deepEqual(given(), [{ session: checkout.id, dialog: 'colour', pressed: { option: 1 }, words: 'Purple' }]);
  assert.deepEqual(card(), ['Which sizes?', '']);
});

test('An answer the terminal asked for no more is told so under what it asks by then', async (t) => {
  const { press, card } = await pageAsked(t, { asked: colour, reply: { ok: false, error: 'no-dialog' }, next: sizes });

  await press('Red');

  assert.deepEqual(card(), ['Which sizes?', 'Your answer came too late: the question had changed in the terminal.']);
});

// /rewind typed into Claude Code puts the message back into its box, from where the viewer takes it: it is to be edited here
test("A message that an answer puts back comes into the page's box", async (t) => {
  const { page, press } = await pageAsked(t, { asked: rewind, reply: { ok: true, prompt: 'Why is it flaky?' } });

  await press('Restore conversation');

  assert.equal(page.box().text, 'Why is it flaky?');
});
