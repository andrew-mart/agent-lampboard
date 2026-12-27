import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord } from '../public/model/narrow.js';
import { openPage } from '../test-support/page.js';
import { queued } from '../test-support/memory-viewer.js';
import { checkout, icons, questions } from '../test-support/sessions.js';

/** @typedef {Awaited<ReturnType<typeof openPage>>} Page */

/** @type {import('../test-support/memory-viewer.js').Knows} */
const knows = {
  sessions: [checkout, icons, questions],
  herdr: { shop: { tests: { session: checkout, status: 'working' }, ask: { session: questions } }, site: { icons: { session: icons } } },
};
const atCheckout = { at: `#/${checkout.id}` };

/** The prompts the viewer got, whose and what. @param {Page} page */
const sent = (page) => page.viewer.asked('POST /api/send').map(({ body }) => [body.session, body.text]);
/** The prompts waiting over the box. @param {Page} page */
const waiting = (page) => page.texts('.composer-waiting-text');

/** The menu of Claude Code's own rewind, open in the terminal. */
const rewindMenu = {
  id: 'rewind',
  lines: ['Rewind', 'Why is it flaky?'],
  options: [{ number: '1', label: 'Restore conversation', current: true }],
  ways: [],
};

/** All that brings words back to a box: what the reader does, the request it makes, the answer, the words in it. */
const givenBack = [
  {
    what: 'The queue taken back out of the terminal',
    request: 'POST /api/queue/back',
    answer: { ok: true, text: 'Then commit' },
    words: 'Then commit',
    async act(/** @type {Page} */ page) {
      await page.viewer.writes(checkout, queued('Then commit'));
      await page.press('Back into the box');
    },
  },
  {
    what: 'A prompt the agent had not started on as it was stopped',
    request: 'POST /api/interrupt',
    answer: { ok: true, pane: 'w1:p1', prompt: 'Run the tests' },
    words: 'Run the tests',
    act: (/** @type {Page} */ page) => page.press('Stop'),
  },
  {
    what: 'A side question that was refused',
    request: 'POST /api/btw',
    answer: { ok: false, error: 'box-not-empty' },
    words: '/btw Which clock?',
    async act(/** @type {Page} */ page) {
      await page.type('/btw Which clock?');
      await page.key('Enter');
    },
  },
  {
    what: "The message that a rewind in the terminal's own menu put back",
    request: 'POST /api/dialog',
    answer: { ok: true, prompt: 'Why is it flaky?' },
    words: 'Why is it flaky?',
    async act(/** @type {Page} */ page) {
      const live = { state: 'live', status: 'idle', pane: 'w1:p1', queued: [] };
      page.viewer.answers('GET /api/live', { ...live, dialog: rewindMenu });
      await page.passes(15_000);
      page.viewer.answers('GET /api/live', live);
      await page.press('Restore conversation');
    },
  },
];

// a side question does not come among words written meanwhile
for (const { what, request, answer, words, act } of givenBack.filter((one) => one.request !== 'POST /api/btw')) {
  test(`${what} is in the box of its session, another one looked at before it came`, async (t) => {
    const page = await openPage(t, knows, atCheckout);
    page.viewer.answers(request, answer);
    page.viewer.hold(request);
    await act(page);

    await page.open(icons);
    await page.open(checkout);
    await page.type('Keep it short');
    await page.viewer.release(request);
    const shown = page.box().text;
    await page.type('.');
    await page.reload();

    assert.deepEqual([shown, page.box().text], [`${words}\n\nKeep it short`, `${words}\n\nKeep it short.`]);
  });
}
for (const { what, request, answer, words, act } of givenBack) {
  test(`${what} is in the box of its session and no other, coming while another one is shown`, async (t) => {
    const page = await openPage(t, knows, atCheckout);
    page.viewer.answers(request, answer);
    page.viewer.hold(request);
    await act(page);

    await page.open(icons);
    await page.type('Which size?');
    await page.viewer.release(request);
    const elsewhere = page.box().text;
    await page.open(checkout);

    assert.deepEqual([elsewhere, page.box().text], ['Which size?', words]);
  });
}

test('Pictures attached stay in the box of their session, one of them still being read as another session is looked at', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  const attached = () => page.texts('.attachment').length;
  await page.attach(['one.png', 'two.png']);
  await page.attach(['photo.png'], { readFor: 3000 });

  await page.open(icons);
  await page.passes(3000);
  const elsewhere = attached();
  await page.open(checkout);

  assert.deepEqual([elsewhere, attached()], [0, 3]);
});

test("The message rewound to is in the box of its own session, another one shown before the rewind was done", async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });
  await page.open(checkout);
  page.viewer.answers('POST /api/rewind', { ok: true, prompt: 'Why is it flaky?' });
  page.viewer.hold('POST /api/rewind');
  await page.press('Rewind to before this message');
  await page.press('Restore conversation');

  await page.back();
  await page.viewer.release('POST /api/rewind');
  const elsewhere = page.box().text;
  await page.open(checkout);

  assert.deepEqual([elsewhere, page.box().text], ['', 'Why is it flaky?']);
});

test('Words typed while a prompt is on its way stay in the box as the terminal takes it', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.hold('POST /api/send');
  await page.type('Run the tests');
  await page.key('Enter');

  await page.type('\nThen commit');
  await page.viewer.release('POST /api/send');
  const taken = page.box().text;
  await page.reload();

  assert.deepEqual([sent(page), taken, page.box().text], [[[checkout.id, 'Run the tests']], 'Then commit', 'Then commit']);
});

test('A prompt refused after its session was left comes back to the box beside the words typed there since', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.answers('POST /api/send', { ok: false, error: 'offline' });
  page.viewer.hold('POST /api/send');
  await page.type('Run the tests');
  await page.key('Enter');
  await page.open(icons);
  await page.open(checkout);
  await page.type('Then commit');

  await page.open(questions);
  await page.viewer.release('POST /api/send');
  await page.open(checkout);

  assert.equal(page.box().text, 'Run the tests\n\nThen commit');
  assert.match(page.texts('.composer-status').join(), /no longer running/);
});

test('A prompt whose page is opened anew before it was answered goes again, and is typed once', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.hold('POST /api/send', { times: 1 });
  await page.type('Run the tests');
  await page.key('Enter');

  await page.reload();

  const [first, again] = page.viewer.asked('POST /api/send').map(({ body }) => body.id);
  assert.deepEqual(sent(page), [[checkout.id, 'Run the tests'], [checkout.id, 'Run the tests']]);
  assert.deepEqual([typeof first, again], ['string', first], 'the viewer tells by the id that it is the same prompt');
  assert.deepEqual([page.box().text, waiting(page)], ['', []]);
  await page.viewer.takes(checkout);
  assert.equal(page.feed().filter((words) => words === 'Run the tests').length, 1);
});

test('A prompt whose page was gone before it was answered is with its agent once, though the viewer was started again since, and the reader is asked nothing', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.hold('POST /api/send', { times: 1 });
  await page.type('Commit it and push');
  await page.key('Enter');
  await page.open(icons);

  await page.viewer.restarts();
  await page.reload();

  const [first, again, ...more] = page.viewer.asked('POST /api/send').map(({ body }) => body.id);
  assert.deepEqual([typeof first, again, more], ['string', first, []], 'the viewer tells by the id that it typed it');
  await page.viewer.takes(checkout);
  await page.open(checkout);
  assert.equal(page.feed().filter((words) => words.includes('Commit it and push')).length, 1);
  assert.deepEqual([page.box().text, waiting(page), page.texts('.composer-status')], ['', [], ['The prompt that waited went to the terminal.']]);
});

test('A prompt that the agent has written down stands in the feed once, though the viewer says only after that that it was typed', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  /** How often the feed has it, written down or as sent. */
  const times = () => page.feed().filter((words) => words.includes('Run the tests')).length;
  page.viewer.hold('POST /api/send', { times: 1 });
  await page.type('Run the tests');
  await page.key('Enter');
  await page.viewer.takes(checkout);

  await page.reload();
  const anew = times();
  await page.type('Run the tests');
  await page.key('Enter');

  assert.deepEqual([anew, times()], [1, 2]);
});

test('The same words sent once more, the page opened anew since, are a prompt of their own in the feed at once', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  /** The words go to the terminal again: how often the feed has them then. */
  const goesOn = async () => {
    await page.type('Go on');
    await page.key('Enter');
    return page.feed().filter((words) => words.includes('Go on')).length;
  };
  const seen = [await goesOn()];
  await page.viewer.takes(checkout);

  await page.reload();
  seen.push(await goesOn(), await goesOn());
  await page.viewer.takes(checkout);

  assert.deepEqual([seen, page.feed().filter((words) => words === 'Go on').length], [[1, 2, 3], 3]);
});

test('A prompt that the agent has written down stands in the feed once, though the viewer does not answer for minutes after that', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.hold('POST /api/send', { times: 2 });
  await page.type('Run the tests');
  await page.key('Enter');
  await page.viewer.takes(checkout);

  await page.passes(3 * 60_000);

  assert.deepEqual([page.feed().filter((words) => words.includes('Run the tests')).length, waiting(page)], [1, []]);
});

test('A prompt taken after its session was left stands in the feed as the session is come back to', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.hold('POST /api/send');
  await page.type('Run the tests');
  await page.key('Enter');

  await page.open(icons);
  await page.viewer.release('POST /api/send');
  const elsewhere = page.feed().includes('Run the tests');
  await page.open(checkout);

  assert.deepEqual([elsewhere, page.feed().includes('Run the tests')], [false, true]);
});

test('A side question refused leaves the words typed meanwhile alone in the box: Enter sends them, not the question with them', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.answers('POST /api/btw', { ok: false, error: 'box-not-empty' });
  page.viewer.hold('POST /api/btw');
  await page.type('/btw Which clock?');
  await page.key('Enter');
  await page.open(icons);
  await page.open(checkout);

  await page.type('Then commit');
  await page.viewer.release('POST /api/btw');
  const over = page.texts('.side-answer-text');
  await page.key('Enter');

  assert.match(over.join(), /send or clear it there first/);
  assert.deepEqual([sent(page), page.texts('.side-answer-question')], [[[checkout.id, 'Then commit']], ['Which clock?']]);
});

// a phone loses the requests under way as its browser is put away: such a one neither ends nor fails
test('The answer of a side question is asked for again once the viewer is back: the request for it may be lost', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.hold('POST /api/btw', { times: 1 });
  await page.type('/btw Which clock?');
  await page.key('Enter');
  const before = page.texts('.side-answer-text');

  await page.viewer.leaves();
  await page.viewer.comesBack();
  const answered = page.texts('.side-answer-text');
  await page.press('Close', { in: '.side-answer' });
  await page.viewer.release('POST /api/btw');

  assert.deepEqual([before, answered, page.texts('.side-answer-text')], [['Answering…'], ['Nothing on the side.'], []]);
  assert.deepEqual(page.viewer.asked('POST /api/btw').map(({ body }) => body.resume), [undefined, true]);
});

test('A prompt set aside that the viewer refused is back in the box, which says why, and nothing else does', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.answers('POST /api/later', { ok: false, error: 'Too long' }, { status: 413 });
  page.viewer.hold('POST /api/later');
  await page.type('Then commit');
  await page.press('Set aside for later');

  await page.open(icons);
  await page.viewer.release('POST /api/later');
  await page.open(checkout);

  assert.deepEqual([page.box().text, page.texts('.later-text')], ['Then commit', []]);
  assert.deepEqual([page.texts('.composer-status'), page.texts('.unsaved-notice')], [['Not set aside: Too long. The text is back in the box.'], []]);
});

for (const { how, answer, holds } of [
  { how: 'had taken it is in the list alone', answer: undefined, holds: ['', ['Then commit']] },
  { how: 'refuses it is in the box again', answer: { ok: false, error: 'Too long' }, holds: ['Then commit', []] },
]) {
  test(`A prompt set aside by a page that was gone before the viewer answered, which ${how}`, async (t) => {
    const page = await openPage(t, knows, atCheckout);
    page.viewer.hold('POST /api/later', { times: 1 });
    if (answer !== undefined) page.viewer.answers('POST /api/later', answer, { status: 413 });
    await page.type('Then commit');
    await page.press('Set aside for later');

    await page.reload();
    await page.reload();

    const [first, again, ...more] = page.viewer.asked('POST /api/later').map(({ changeId }) => changeId);
    assert.deepEqual([typeof first, again, more], ['string', first, []], 'the viewer tells by the id that it is the same change');
    assert.deepEqual([page.box().text, page.texts('.later-text')], holds);
  });
}

// told of the second alone, the viewer would make the first, still on its way, after it
test('A prompt set aside and taken into the box again, neither answered as the page is gone: the next page tells of both, in their order', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.hold('POST /api/later', { times: 1 });
  await page.type('Then commit');
  await page.press('Set aside for later');
  await page.press('Into the box');

  await page.reload();

  const told = page.viewer.asked('POST /api/later').map(({ body }) => (isRecord(body.change) ? body.change.action : undefined));
  assert.deepEqual(told, ['add', 'add', 'remove']);
  assert.deepEqual([page.box().text, page.texts('.later-text')], ['Then commit', []]);
});

test('Only what was typed since a prompt went is set aside while it is on its way', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  page.viewer.hold('POST /api/send');
  await page.type('Run the tests');
  await page.key('Enter');

  await page.type(' Then commit');
  await page.press('Set aside for later');
  await page.viewer.release('POST /api/send');

  assert.deepEqual([sent(page), page.texts('.later-text'), page.box().text], [[[checkout.id, 'Run the tests']], ['Then commit'], '']);
});

test('A command that opened a dialog in the terminal is not awaited in the feed: it may never be written down', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  await page.type('/mcp');
  await page.key('Enter');
  const awaited = page.feed().includes('/mcp');

  page.viewer.answers('GET /api/live', { state: 'live', status: 'idle', pane: 'w1:p1', queued: [], dialog: rewindMenu });
  await page.passes(15_000);

  assert.deepEqual([awaited, page.feed().includes('/mcp')], [true, false]);
});

test('What waits for a session not shown goes in its order, each once, as soon as its agent asks nothing any more', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  await page.viewer.leaves();
  for (const words of ['Run the tests', 'Then commit']) {
    await page.type(words);
    await page.key('Enter');
  }
  await page.open(icons);

  page.viewer.answers('GET /api/live', { state: 'live', status: 'idle', pane: 'w1:p1', queued: [], dialog: rewindMenu });
  await page.viewer.comesBack();
  const whileAsked = sent(page);
  page.viewer.answers('GET /api/live', { state: 'live', status: 'busy', pane: 'w1:p1', queued: [] });
  await page.viewer.tab('tests', { status: 'idle' });
  const onceAnswered = sent(page);
  await page.open(checkout);

  assert.deepEqual([whileAsked, onceAnswered], [[], [[checkout.id, 'Run the tests'], [checkout.id, 'Then commit']]]);
  assert.deepEqual([sent(page).length, waiting(page)], [2, []]);
});

test('What waits for a session not shown goes as soon as the viewer is back, though the page has not noticed that it was away', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  await page.viewer.leaves();
  await page.type('Run the tests');
  await page.key('Enter');
  await page.open(icons);

  await page.viewer.comesBack();

  assert.deepEqual(sent(page), [[checkout.id, 'Run the tests']]);
});

test('What waits for a session not shown goes within a minute of its agent being answered, though herdr shows nothing else by it', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  await page.viewer.leaves();
  await page.type('Run the tests');
  await page.key('Enter');
  await page.open(icons);
  page.viewer.answers('GET /api/live', { state: 'live', status: 'idle', pane: 'w1:p1', queued: [], dialog: rewindMenu });
  await page.viewer.comesBack();
  const whileAsked = sent(page);

  page.viewer.answers('GET /api/live', { state: 'live', status: 'idle', pane: 'w1:p1', queued: [] });
  await page.passes(60_000);

  assert.deepEqual([whileAsked, sent(page)], [[], [[checkout.id, 'Run the tests']]]);
});

test('The phrases over the box are counted anew as a prompt is sent; turned off, they are not asked for', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  await page.type('Go on');
  await page.key('Enter');
  const askedWhileOff = page.viewer.asked('GET /api/phrases').length;
  await page.press('Show the phrases you send most, over the box');
  const before = page.texts('.phrase-chip');

  for (let times = 0; times < 2; times += 1) {
    await page.press('Prompt for Claude');
    await page.type('Commit it');
    await page.key('Enter');
  }

  assert.deepEqual([askedWhileOff, before, page.texts('.phrase-chip')], [0, ['Go on'], ['Commit it', 'Go on']]);
});

test('A prompt that waited and is refused in plain words is told so, not sent again and again', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  await page.viewer.leaves();
  await page.type('Run the tests');
  await page.key('Enter');

  page.viewer.answers('POST /api/send', undefined, { status: 413 });
  await page.viewer.comesBack();
  await page.passes(60_000);

  assert.equal(sent(page).length, 1);
  assert.deepEqual(page.texts('.composer-waiting-row.refused .composer-waiting-text'), ['Run the tests']);
});

/** What the browser has for a page that asks for the clipboard. @param {{ readText: () => Promise<string> } | undefined} clipboard */
const browserHas = (clipboard) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });

// the browser may ask its reader first
test('Paste pressed, a prompt does not go before what the clipboard holds is in it, however late that comes', async (t) => {
  const page = await openPage(t, knows, atCheckout);
  browserHas({ readText: () => new Promise((resolve) => setTimeout(() => resolve("last month's totals"), 3000)) });
  await page.type('Fix ');
  await page.press('Paste from the clipboard');

  for (const button of ['Send', 'Set aside for later']) await page.press(button);
  await page.key('Enter');
  const meanwhile = [sent(page), page.texts('.later-text'), page.box().text];
  await page.passes(3000);
  await page.key('Enter');

  assert.deepEqual([meanwhile, sent(page), page.box().text], [[[], [], 'Fix '], [[checkout.id, "Fix last month's totals"]], '']);
});

for (const { how, clipboard, ms = 0 } of [
  { how: 'that the browser keeps from the page', clipboard: { readText: () => Promise.reject(new DOMException('Read permission denied.', 'NotAllowedError')) } },
  { how: 'that a page not secure does not have', clipboard: undefined },
  { how: 'with no words in it', clipboard: { readText: async () => '' } },
  { how: 'that does not come for a minute', clipboard: { readText: () => new Promise(() => undefined) }, ms: 60_000 },
]) {
  test(`A clipboard ${how} is told of, and the prompt goes without it`, async (t) => {
    const page = await openPage(t, knows, atCheckout);
    browserHas(clipboard);
    await page.type('Run the tests');

    await page.press('Paste from the clipboard');
    await page.passes(ms);
    const told = page.texts('.composer-status').join();
    await page.key('Enter');

    assert.match(told, /clipboard/);
    assert.deepEqual(sent(page), [[checkout.id, 'Run the tests']]);
  });
}
