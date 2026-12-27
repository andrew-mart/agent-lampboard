import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, queued } from '../test-support/memory-viewer.js';
import { checkout, icons } from '../test-support/sessions.js';

const knows = { sessions: [checkout, icons], herdr: { shop: { tests: { session: checkout } }, site: { icons: { session: icons } } } };
/** What was said in the session so far, and the same with a prompt sent. */
const said = ['Why is it flaky?', 'It waits for a real clock.'];
const saidAndSent = [...said, 'Run the tests'];

test('A prompt sent leaves the box and stands in the feed at once, and once only when the agent writes it down', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.type('Run the tests');
  await page.key('Enter');
  const after = { box: page.box().text, feed: page.feed() };
  await page.viewer.takes(checkout);

  assert.deepEqual(after, { box: '', feed: saidAndSent });
  assert.deepEqual(page.feed(), saidAndSent);
});

test('A prompt that the agent gave back before it wrote it down stands in the box alone, not in the feed as sent; one sent with it does', async (t) => {
  const page = await openPage(t, { ...knows, herdr: { shop: { tests: { session: checkout, status: 'working' } } } }, { at: `#/${checkout.id}` });
  for (const words of ['Run the tests', 'Then commit']) {
    await page.type(words);
    await page.key('Enter');
  }
  const before = page.feed();
  page.viewer.answers('POST /api/interrupt', { ok: true, pane: 'w1:p1', prompt: 'Run the\ntests' });

  await page.press('Stop');

  assert.deepEqual([before, page.feed()], [[...saidAndSent, 'Then commit'], [...said, 'Then commit']]);
  assert.equal(page.box().text, 'Run the\ntests');
});

test('A prompt the terminal does not take stays in the box, the reason under it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/send', { ok: false, error: 'asking' });

  await page.type('Run the tests');
  await page.key('Enter');

  assert.equal(page.box().text, 'Run the tests');
  assert.match(page.texts('.composer-status').join(), /answer or close it there first/);
  assert.deepEqual(page.feed(), said);
});

test('A prompt sent out of reach of the viewer waits over the box and goes once the viewer is back', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.viewer.leaves();

  await page.type('Run the tests');
  await page.key('Enter');
  const [box, waits] = [page.box().text, page.texts('.composer-waiting-text')];
  await page.viewer.comesBack();
  await page.viewer.takes(checkout);

  assert.deepEqual([box, waits], ['', ['Run the tests']]);
  assert.deepEqual([page.feed(), page.texts('.composer-waiting-text')], [saidAndSent, []]);
});

test('What waits for a session goes with another one open, the page opened anew meanwhile', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.viewer.leaves();
  await page.type('Run the tests');
  await page.key('Enter');
  await page.open(icons);
  await page.reload();

  await page.viewer.comesBack();
  await page.viewer.takes(checkout);
  const elsewhere = page.title();
  await page.open(checkout);

  assert.deepEqual([elsewhere, page.texts('.composer-waiting-text'), page.feed()], [icons.title, [], saidAndSent]);
});

for (const [where, other] of /** @type {const} */ ([['its session shown', undefined], ['another one shown', icons]])) {
  test(`A prompt whose answer was lost on the way goes again from a page opened anew, ${where}, and is typed once`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    page.viewer.hold('POST /api/send');
    await page.type('Run the tests');
    await page.key('Enter');
    await page.viewer.leaves();
    await page.viewer.release('POST /api/send');
    const waits = page.texts('.composer-waiting-text');
    if (other !== undefined) await page.open(other);
    await page.reload();

    await page.viewer.comesBack();
    if (other !== undefined) await page.open(checkout);
    await page.viewer.takes(checkout);

    assert.deepEqual([waits, page.texts('.composer-waiting-text')], [['Run the tests'], []]);
    assert.deepEqual(page.feed(), saidAndSent);
  });
}

test('A message waiting in the queue of the agent is sent at once or put back into the box from the feed, its session left meanwhile', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.viewer.writes(checkout, queued('Then commit'));
  page.viewer.answers('POST /api/queue/back', { ok: true, text: 'Then commit' });
  await page.open(icons);
  await page.open(checkout);

  await page.press('Send now');
  const sentNow = page.viewer.asked('POST /api/send').map(({ body }) => [body.session, body.now]);
  await page.press('Back into the box');

  assert.deepEqual(sentNow, [[checkout.id, true]]);
  assert.equal(page.box().text, 'Then commit');
});

test('A prompt set aside while those of its session are on their way stays set aside as they come', async (t) => {
  const page = await openPage(t, knows);
  const setAside = () => page.texts('.later-text');
  page.viewer.hold('GET /api/later');
  await page.open(checkout);

  await page.type('Then commit');
  await page.press('Set aside for later');
  const pressed = setAside();
  await page.viewer.release('GET /api/later');

  assert.deepEqual([pressed, setAside()], [['Then commit'], ['Then commit']]);
});

// A phone loses requests under way as its browser is put away: such a one neither ends nor fails
test('A prompt set aside whose request is lost under way stays, and is set aside at the viewer all the same', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/later', undefined, { times: 1 });
  page.viewer.hold('POST /api/later', { times: 1 });
  await page.type('Then commit');
  await page.press('Set aside for later');

  await page.passes(25_000);
  const meanwhile = page.texts('.later-text');
  await page.reload();

  assert.deepEqual([meanwhile, page.texts('.later-text')], [['Then commit'], ['Then commit']]);
});

test('Words typed and not sent are in the box again as their session is come back to', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.type('Run the');

  await page.open(icons);
  const elsewhere = page.box().text;
  await page.open(checkout);
  const back = page.box().text;
  await page.reload();

  assert.deepEqual([elsewhere, back, page.box().text], ['', 'Run the', 'Run the']);
});

test('The phrases sent most stand over the box once asked for, and go into it as they are pressed', async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });
  for (const phrase of ['Commit it', 'Go on', 'Commit it']) {
    await page.type(phrase);
    await page.key('Enter');
  }

  await page.press('Show the phrases you send most, over the box');
  const phrases = page.texts('.phrase-chip');
  await page.open(checkout);
  await page.press('Commit it');

  assert.deepEqual([phrases, page.box().text], [['Commit it', 'Go on'], 'Commit it']);
});

test('What an answer asks and the command it names go into the box as they are pressed', async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });
  await page.viewer.writes(icons, answer('👉 How large?\n\nOr start over with /clear.'));

  await page.press('Answer this in the prompt box: it goes there, your answer under it');
  await page.type('24 pixels.\n');
  await page.press('/clear');

  assert.equal(page.box().text, '👉 How large?\n\n24 pixels.\n/clear');
});
