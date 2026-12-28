import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { prompt, session } from '../test-support/memory-viewer.js';
import { checkout, questions } from '../test-support/sessions.js';

/** @type {import('../test-support/memory-viewer.js').Knows} */
const knows = { sessions: [checkout], herdr: { shop: { tests: { session: checkout, status: 'working' }, server: {} } } };
/** How often the agent was told to stop. @param {Awaited<ReturnType<typeof openPage>>} page */
const stops = (page) => page.viewer.asked('POST /api/interrupt').length;
/** The button over a session that opens the history in the side panel. */
const showHistory = "The tab's conversations, and the tabs closed";

/**
 * How the page stands, and how it does after each of so many Escapes.
 * @template State
 * @param {Awaited<ReturnType<typeof openPage>>} page @param {number} escapes @param {() => State} state
 */
async function throughEscapes(page, escapes, state) {
  const states = [state()];
  for (let pressed = 0; pressed < escapes; pressed += 1) {
    await page.key('Escape');
    states.push(state());
  }
  return states;
}

test('Escape closes the drawer, then puts the side panel away, then stops the agent, one at a press', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  await page.press(showHistory);
  await page.press('Outline');

  const states = await throughEscapes(page, 3, () => ({ drawer: page.drawer(), panel: page.texts('.panel-name'), stops: stops(page) }));

  assert.deepEqual(states, [
    { drawer: 'outline', panel: ['History'], stops: 0 },
    { drawer: undefined, panel: ['History'], stops: 0 },
    { drawer: undefined, panel: [], stops: 0 },
    { drawer: undefined, panel: [], stops: 1 },
  ]);
});

/** Whether the menu of how a session shows is open over it. @param {Awaited<ReturnType<typeof openPage>>} page */
const isMenuOpen = (page) => page.texts('.head-tools.open').length > 0;

test('Escape closes a menu open over the page, the agent at work as it was, and the next one stops it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('View settings');

  const states = await throughEscapes(page, 2, () => ({ menu: isMenuOpen(page), stops: stops(page) }));

  assert.deepEqual(states, [{ menu: true, stops: 0 }, { menu: false, stops: 0 }, { menu: false, stops: 1 }]);
});

// The box takes the cursor once its session can be written to, a moment after it opens: a menu may be open by then
test('Escape closes an open menu before the prompt box has it, the cursor there', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.hold('GET /api/live');
  await page.reload();
  await page.press('View settings');
  await page.viewer.release('GET /api/live');

  const states = await throughEscapes(page, 2, () => ({ cursor: page.cursor(), menu: isMenuOpen(page), stops: stops(page) }));

  const cursor = 'Prompt for Claude';
  assert.deepEqual(states, [{ cursor, menu: true, stops: 0 }, { cursor, menu: false, stops: 0 }, { cursor, menu: false, stops: 1 }]);
});

test('Escape in a dialog closes it, the agent at work as it was', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Rewind to before this message');

  const states = await throughEscapes(page, 1, () => ({ dialogs: page.texts('.rewind-dialog').length, stops: stops(page) }));

  assert.deepEqual(states, [{ dialogs: 1, stops: 0 }, { dialogs: 0, stops: 0 }]);
});

test('Escape in a field leaves the field alone: the cursor is back in the prompt box, the side panel open, the agent at work', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press(showHistory);
  await page.press('Prompt for Claude');
  await page.key('F2');
  const naming = page.cursor();

  await page.key('Escape');

  assert.deepEqual([naming, page.cursor(), page.texts('.panel-name'), stops(page)], ['Name of tab tests', 'Prompt for Claude', ['History'], 0]);
});

test('Escape in a field with nothing to close leaves the agent at work', async (t) => {
  const photos = session({ title: 'Sort the photos', cwd: '/home/ann/photos', minutesAgo: 1, agent: 'agy' });
  const herdr = { photos: { sort: { session: photos, status: /** @type {const} */ ('working') } } };
  const page = await openPage(t, { sessions: [photos], herdr }, { at: `#/${photos.id}` });
  await page.press('Show session details');
  await page.press('Where agy compacts the session');
  const field = page.cursor();

  await page.key('Escape');

  assert.deepEqual([field, page.cursor(), stops(page)], ['Where agy compacts the session', 'Where agy compacts the session', 0]);
});

// A note in full beside the feed is written in at any time: a field of the page's, with nothing open over it
test('Escape in a note beside the feed leaves the agent at work, and stops it once the note is left', async (t) => {
  const desks = [{ name: 'Release', folder: checkout.cwd, sessions: [checkout], notes: ['Ask Ben about the clock'] }];
  const page = await openPage(t, { ...knows, desks }, { at: `#/${checkout.id}` });
  await page.press('Show the note in full here');
  await page.press('Ask Ben about the clock');

  await page.key('Escape');
  const inNote = stops(page);
  await page.press('List the note by its name');
  await page.key('Escape');

  assert.deepEqual([inNote, stops(page)], [0, 1]);
});

test('A picture in the feed shows over the page at a press, and Escape puts it away alone', async (t) => {
  const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };
  const shown = session({ title: 'Look at the header', cwd: '/home/ann/shop', minutesAgo: 1, said: [{ ...prompt(''), message: { role: 'user', content: [picture, { type: 'text', text: 'Why so tall?' }] } }] });
  const page = await openPage(t, { sessions: [shown], herdr: { shop: { tests: { session: shown, status: 'working' } } } }, { at: `#/${shown.id}` });
  await page.pressPicture();

  const states = await throughEscapes(page, 2, () => ({ pictures: page.texts('.image-viewer').length, stops: stops(page) }));

  assert.deepEqual(states, [{ pictures: 1, stops: 0 }, { pictures: 0, stops: 0 }, { pictures: 0, stops: 1 }]);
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

// What a terminal takes xterm.js keeps from the page, but for a key that writes a letter: on a Mac those with Alt do
test('On a Mac Alt+T writes a letter in a terminal, and opens no tab', async (t) => {
  const page = await openPage(t, knows, { at: '#/pane/w1:p2', device: 'Mac' });

  await page.key('Alt+T');

  assert.equal(page.cursor(), 'Terminal input');
});

test('A terminal opened has the cursor: what is typed goes to it, the keys the page has a use for too', async (t) => {
  const page = await openPage(t, knows, { at: '#/pane/w1:p2' });

  for (const key of ['Escape', 'F2', 'Alt+T', 'Ctrl+Q']) await page.key(key);

  const typed = page.viewer.asked('POST /api/pane/input').map(({ body }) => [body.pane, body.data]);
  assert.deepEqual(typed, ['\u001b', '\u001bOQ', '\u001bt', '\u0011'].map((sent) => ['w1:p2', sent]));
  assert.equal(page.cursor(), 'Terminal input');
});
