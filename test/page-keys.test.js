import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout, questions } from '../test-support/sessions.js';

/** @type {import('../test-support/memory-viewer.js').Knows} */
const knows = { sessions: [checkout], herdr: { shop: { tests: { session: checkout, status: 'working' }, server: {} } } };
/** How often the agent was told to stop. @param {Awaited<ReturnType<typeof openPage>>} page */
const stops = (page) => page.viewer.asked('POST /api/interrupt').length;
/** The button over a session that opens the history in the side panel. */
const showHistory = "The tab's conversations, and the tabs closed";

test('Escape closes the drawer, then puts the side panel away, then stops the agent, one at a press', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  await page.press(showHistory);
  await page.press('Outline');
  const state = () => ({ drawer: page.drawer(), panel: page.texts('.panel-name'), stops: stops(page) });

  const states = [state()];
  for (let presses = 0; presses < 3; presses += 1) {
    await page.key('Escape');
    states.push(state());
  }

  assert.deepEqual(states, [
    { drawer: 'outline', panel: ['History'], stops: 0 },
    { drawer: undefined, panel: ['History'], stops: 0 },
    { drawer: undefined, panel: [], stops: 0 },
    { drawer: undefined, panel: [], stops: 1 },
  ]);
});

test('Escape in a field leaves the field, the agent at work as it was', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const field = 'Name of tab tests';
  await page.key('F2');
  const naming = page.cursor();

  await page.key('Escape');

  assert.equal(naming, field);
  assert.notEqual(page.cursor(), field);
  assert.equal(stops(page), 0);
});

test('Escape in the prompt box stops the agent and leaves the side panel open', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press(showHistory);
  await page.press('Prompt for Claude');

  await page.key('Escape');

  assert.deepEqual([page.texts('.panel-name'), stops(page)], [['History'], 1]);
});

test('Alt+Up goes back through the prompts of a session, from the one at the top of the screen, and Alt+Down on', async (t) => {
  const page = await openPage(t, { sessions: [questions] }, { at: `#/${questions.id}` });
  const read = [];

  for (const key of ['Alt+ArrowUp', 'Alt+ArrowUp', 'Alt+ArrowUp', 'Alt+ArrowDown']) {
    await page.key(key);
    read.push(page.inSight()[0]);
  }

  assert.deepEqual(read, ['Question 6', 'Question 5', 'Question 4', 'Question 5']);
});

test('A terminal opened has the cursor: what is typed goes to it, the keys the page has a use for too', async (t) => {
  const page = await openPage(t, knows, { at: '#/pane/w1:p2' });

  for (const key of ['Escape', 'F2', 'Alt+T', 'Ctrl+Q']) await page.key(key);

  const typed = page.viewer.asked('POST /api/pane/input').map(({ body }) => [body.pane, body.data]);
  assert.deepEqual(typed, ['\u001b', '\u001bOQ', '\u001bt', '\u0011'].map((sent) => ['w1:p2', sent]));
  assert.equal(page.cursor(), 'Terminal input');
});
