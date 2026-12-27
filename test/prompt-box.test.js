import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busy, eachInItsOwnBrowser, ended, idle, isBack, openPage, outOfReach, refused, settled, taken, wordsOf } from '../test-support/prompt-box.js';

/** @typedef {import('../test-support/prompt-box.js').Page} Page */

const nothing = () => undefined;
/** @param {string} name */
const picture = (name) => new File([name], name, { type: 'image/png' });

/** The picture of a prompt goes up, and the prompt after it: the request that carries it. @param {Page} page */
async function uploaded({ viewer }) {
  await viewer.next('POST /api/upload').answer({ ok: true, name: 'shot.png' });
  return viewer.next('POST /api/send');
}

/** Every look at the terminal under way finds it so. @param {Page} page @param {unknown} live */
async function isSeen({ viewer }, live) {
  while (viewer.waiting().includes('GET /api/live')) await viewer.next('GET /api/live').answer(live);
  await settled();
}

/** What waits was sent so long ago. @param {Page} page @param {number} ms */
function isSentAgo({ session }, ms) {
  const key = `viewer.prompts.${session}`;
  const line = JSON.parse(window.localStorage.getItem(key) ?? '[]');
  const at = new Date(Date.now() - ms).toISOString();
  window.localStorage.setItem(key, JSON.stringify(line.map((/** @type {object} */ prompt) => ({ ...prompt, at }))));
}

/** The browser takes a few words at most from now on. @param {import('node:test').TestContext} t */
function hasNoMoreRoom(t) {
  const storage = Object.getPrototypeOf(window.localStorage);
  const { setItem } = storage;
  t.mock.method(storage, 'setItem', (/** @type {string} */ key, /** @type {string} */ value) => {
    if (value.length > 20) throw new Error('QuotaExceededError');
    setItem.call(window.localStorage, key, value);
  });
}

eachInItsOwnBrowser();

// ---------- A prompt goes to the terminal

test('A prompt goes once, though Enter is pressed again as it is on its way, and nothing goes from an empty box', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  await page.send();
  await page.write('  ');
  const fromEmpty = page.told();

  page.box.type('Run the tests');
  page.box.send();
  page.box.send();
  page.box.send({ now: true });
  await settled();
  const { body } = page.viewer.next('POST /api/send');

  assert.deepEqual([fromEmpty, page.told(), page.shown().waiting], [[], [], []]);
  assert.equal(body.text, 'Run the tests');
});

test('A prompt goes behind those the agent works on, unless it is sent now; sent now from an empty box, its queue goes', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  const sent = [];

  for (const [text, how] of /** @type {const} */ ([['Then commit', {}], ['Stop that', { now: true }], ['  ', { now: true }]])) {
    page.box.type(text);
    await page.send(how);
    const request = page.viewer.next('POST /api/send');
    sent.push([request.body.text, request.body.now, request.body.throughFile]);
    await request.answer(taken);
  }

  assert.deepEqual(sent, [['Then commit', undefined, undefined], ['Stop that', true, undefined], ['', true, undefined]]);
  assert.deepEqual(page.inFeed, ['Then commit', 'Stop that']);
});

test('The queue of the agent is sent once at a time, and as another prompt each time, unanswered the time before', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  const ids = [];

  for (let times = 0; times < 2; times += 1) {
    page.box.send({ now: true });
    page.box.sendQueue();
    await settled();
    const request = page.viewer.next('POST /api/send');
    assert.deepEqual(page.told(), []);
    ids.push(request.body.id);
    await request.fail();
    await page.viewer.next('GET /api/live').answer(busy);
  }

  assert.notEqual(ids[0], ids[1]);
  assert.deepEqual([page.shown().waiting, page.shown().notice?.tone], [[], 'error']);
});

test('Words and pictures in the box stay there as the queue of the agent is sent on', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  await page.box.attach([picture('shot.png')]);
  page.box.type('Half a thought');
  const inTheBox = () => [page.shown().text, page.shown().images.length, page.draft()];

  page.box.sendQueue();
  const meanwhile = inTheBox();
  await page.viewer.next('POST /api/send').answer(taken);

  assert.deepEqual([meanwhile, inTheBox()], [['Half a thought', 1, 'Half a thought'], ['Half a thought', 1, 'Half a thought']]);
});

test('A prompt that something in front of the viewer minds is with the reader again, who is told its number, and the next one goes', async (t) => {
  const page = openPage(t);
  await page.open();

  await page.write('Drop the tables');
  await page.viewer.next('POST /api/send').isStopped(403);
  await page.viewer.next('POST /api/send/back').answer(isBack);
  const back = [page.shown().text, page.shown().waiting, page.shown().notice?.text];
  page.box.type('Run the tests');
  await page.send();
  await page.viewer.next('POST /api/send').answer(taken);

  assert.deepEqual(back, ['Drop the tables', [], 'Something in front of the viewer did not let it through (HTTP 403). The text stays in the box.']);
  assert.deepEqual([page.inFeed, page.shown().text], [['Run the tests'], '']);
});

test('The same words sent twice are two prompts', async (t) => {
  const page = openPage(t);
  await page.open();
  const ids = [];

  for (let times = 0; times < 2; times += 1) {
    await page.write('Go on');
    const request = page.viewer.next('POST /api/send');
    ids.push(request.body.id);
    await request.answer(taken);
  }

  assert.notEqual(ids[0], ids[1]);
  assert.deepEqual(page.inFeed, ['Go on', 'Go on']);
});

test('The button turns for as long as a prompt goes, and shows a tick for a moment once it is taken', async (t) => {
  const page = openPage(t);
  await page.open();
  const signs = [];
  for (const answer of [refused, taken]) {
    await page.write('Run the tests');
    await page.viewer.next('POST /api/send').answer(answer);
    signs.push(page.shown().sign);
  }

  await page.write('Then commit');
  await page.passes(10_000);
  signs.push(page.shown().sign);
  await page.viewer.next('POST /api/send').answer(taken);
  signs.push(page.shown().sign);
  await page.passes(1600);
  signs.push(page.shown().sign);

  assert.deepEqual(signs, ['arrow', 'sent', 'sending', 'sent', 'arrow']);
});

test('The button turns for as long as the queue of the agent goes, too, and what was said is gone; how that went is said if it went wrong', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  const seen = [];
  for (const answer of [refused, taken]) {
    page.box.sendQueue();
    await settled();
    const { sign, notice } = page.shown();
    await page.viewer.next('POST /api/send').answer(answer);
    seen.push([sign, notice, page.shown().sign, page.shown().notice?.text]);
    await isSeen(page, busy);
  }

  assert.deepEqual(seen, [
    ['sending', undefined, 'arrow', 'The session is no longer running.'],
    ['sending', undefined, 'sent', undefined],
  ]);
});

test('Of the prompts that wait the one that the viewer is being told of is shown to go, until it has answered', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  await page.write('Then commit');

  await page.isLookedAt(idle);
  const seen = [page.shown().waiting.map(({ isGoing }) => isGoing)];
  await page.viewer.next('POST /api/send').fail();
  seen.push(page.shown().waiting.map(({ isGoing }) => isGoing));

  assert.deepEqual(seen, [[true, undefined], [undefined, undefined]]);
});

test('What went well is said for a moment; what went wrong stays until something else is said, or a prompt goes', async (t) => {
  const page = openPage(t);
  await page.open();
  const said = () => page.shown().notice?.text;
  const seen = [];

  page.box.say('Stopping…', 'ok');
  await page.passes(3000);
  page.box.say('Not stopped', 'error');
  await page.passes(60_000);
  seen.push(said());
  page.box.say('Stopped', 'ok');
  await page.passes(4000);
  seen.push(said());
  page.box.say('Not stopped', 'error');
  await page.write('Run the tests');
  seen.push(said());

  assert.deepEqual(seen, ['Not stopped', undefined, undefined]);
});

// ---------- Prompts that wait

test('A prompt whose request is lost under way is sent once more under its id; that lost too, it waits, out of the box', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('Run the tests');
  const first = page.viewer.next('POST /api/send');

  await page.passes(31_000);
  const second = page.viewer.next('POST /api/send');
  await page.passes(31_000);

  assert.equal(second.body.id, first.body.id);
  assert.deepEqual(page.shown().waiting.map(({ id, text }) => [id, text]), [[first.body.id, 'Run the tests']]);
  assert.deepEqual([page.shown().sending, page.shown().text, page.shown().notice?.tone, page.shown().sign], [undefined, '', 'busy', 'arrow']);
});

test('A prompt sent while others wait goes after them; past one that was refused it goes at once', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  await page.isLookedAt(idle);
  const first = page.viewer.next('POST /api/send');

  await page.write('Then commit');
  const line = wordsOf(page.shown().waiting);
  await first.answer(refused);
  await page.write('Then push');
  const past = page.viewer.next('POST /api/send');

  assert.deepEqual(line, ['Run the tests', 'Then commit']);
  assert.deepEqual([past.body.text, page.told()], ['Then push', []]);
});

test('A prompt sent while another is on its way goes after it, and waits for the reader where that one did not go', async (t) => {
  const seen = [];
  for (const answer of [taken, refused]) {
    const page = openPage(t);
    await page.open();
    await page.write('Run the tests');
    const first = page.viewer.next('POST /api/send');

    await page.write('Then commit');
    await isSeen(page, idle);
    const meanwhile = [page.told(), page.shown().text];
    await first.answer(answer);
    await isSeen(page, idle);
    seen.push([meanwhile, page.told(), page.shown().text, page.shown().waiting.map(({ text, refused: why }) => [text, why])]);
    page.leave();
  }

  const meanwhile = [[], ''];
  assert.deepEqual(seen, [
    [meanwhile, ['POST /api/send'], '', [['Then commit', undefined]]],
    [meanwhile, [], 'Run the tests', [['Then commit', 'The prompt before it did not go.']]],
  ]);
});

test('What was sent behind a prompt is held back each time that one does not go, pictures alone too, but not for the queue of the agent', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  /** What is on its way now is answered so, a prompt sent behind it: which of them wait then, and why. @param {string} words @param {unknown} answer */
  const behind = async (words, answer) => {
    const request = page.viewer.next('POST /api/send');
    await page.write(words);
    await request.answer(answer);
    await isSeen(page, busy);
    return page.shown().waiting.map(({ text, refused: why }) => [text, why]);
  };
  const heldBack = 'The prompt before it did not go.';

  await page.write('Run the tests');
  const taking = await behind('Then commit', taken);
  await page.viewer.next('POST /api/send').answer(taken);
  page.box.sendQueue();
  await settled();
  const queueRefused = await behind('And push', refused);
  await page.viewer.next('POST /api/send').answer(taken);
  await page.box.attach([picture('shot.png')]);
  await page.send();
  await page.viewer.next('POST /api/upload').answer({ ok: true, name: 'shot.png' });
  const pictureRefused = await behind('Look at it', refused);

  assert.deepEqual([taking, queueRefused, pictureRefused], [[['Then commit', undefined]], [['And push', undefined]], [['Look at it', heldBack]]]);
});

test('What is sent while a prompt is on its way goes after it, each as it was to; a side question stays in the box', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  await page.write('Run the tests');
  const first = page.viewer.next('POST /api/send');
  for (const { words, ...how } of /** @type {const} */ ([{ words: 'Stop that', now: true }, { words: 'Then commit', throughFile: true }])) {
    page.box.type(words);
    await page.send(how);
  }
  await page.write('/btw Which clock?');
  const meanwhile = [page.told(), page.shown().text];

  await first.answer(taken);
  const sent = await page.viewer.answersEach('POST /api/send', [taken, taken]);

  assert.deepEqual(meanwhile, [[], '/btw Which clock?']);
  assert.deepEqual(sent.map(({ text, now, throughFile }) => [text, now, throughFile]), [['Stop that', true, undefined], ['Then commit', undefined, true]]);
});

test('A prompt sent behind others that wait has them go at once', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('Run the tests');
  await page.viewer.next('POST /api/send').fail();
  // the viewer is there, and lost the prompt twice
  await page.viewer.next('GET /api/live').answer(idle);
  await page.viewer.next('POST /api/send').fail();
  const before = page.viewer.waiting().filter((name) => name === 'GET /api/live');

  await page.write('Then commit');
  await page.viewer.next('GET /api/live').answer(idle);

  assert.deepEqual([before, page.viewer.next('POST /api/send').body.text], [[], 'Run the tests']);
});

test('Past the queue of the agent, through a file, or with pictures, a prompt goes so, after those that wait', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  await page.isLookedAt(busy);
  const first = page.viewer.next('POST /api/send');
  for (const how of /** @type {const} */ ([{ now: true }, { throughFile: true }])) {
    page.box.type('Stop that');
    await page.send(how);
  }
  await page.box.attach([picture('shot.png')]);
  await page.write('Look at this');
  await page.viewer.next('POST /api/upload').answer({ ok: true, name: 'shot.png' });
  const meanwhile = [page.told(), page.shown().sending?.text];

  await first.answer(taken);
  const sent = await page.viewer.answersEach('POST /api/send', [taken, taken, taken]);

  assert.deepEqual(meanwhile, [[], 'Look at this']);
  assert.deepEqual(sent.map(({ text, now, throughFile, uploads }) => [text, now, throughFile, uploads]), [
    ['Stop that', true, undefined, undefined],
    ['Stop that', undefined, true, undefined],
    ['Look at this', undefined, undefined, ['shot.png']],
  ]);
  assert.equal(page.shown().sending, undefined);
});

test('A prompt that was not answered for goes again under its id, as it was to', async (t) => {
  for (const how of /** @type {const} */ ([{ throughFile: true }, { now: true }])) {
    const page = openPage(t);
    await page.open(busy);
    page.box.type('Stop that');
    await page.send(how);
    const first = page.viewer.next('POST /api/send');
    await first.fail();

    await isSeen(page, busy);

    const as = { session: page.session, id: first.body.id, text: 'Stop that', ...how, refusalStands: true };
    assert.deepEqual([first.body, page.viewer.next('POST /api/send').body], [{ ...as, waits: false }, { ...as, waits: true }]);
    page.leave();
  }
});

test('A prompt that was to go at once, past the queue of the agent, waits for the reader if it could not for a while: its turn may be another by then', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  page.box.type('Stop that');
  await page.send({ now: true });
  await page.viewer.next('POST /api/send').fail();
  isSentAgo(page, 5 * 60_000);

  await isSeen(page, busy);
  await page.viewer.next('POST /api/send/back').answer(isBack);
  const [waits] = page.shown().waiting;
  const told = page.told();
  page.box.sendWaitingAgain(waits?.id ?? '');
  await settled();

  assert.deepEqual([told, waits?.refused], [[], 'It was to go at once, and could not: send it again if it still is to.']);
  assert.equal(page.viewer.next('POST /api/send').body.now, true);
});

test('A prompt that went at once, past the queue of the agent, is known to have gone, though the page hears of it only a while later', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  page.box.type('Stop that');
  await page.send({ now: true });
  await page.viewer.next('POST /api/send').fail();
  isSentAgo(page, 5 * 60_000);

  await isSeen(page, busy);
  const told = page.told();
  await page.viewer.next('POST /api/send/back').answer(taken);

  assert.deepEqual([told, page.inFeed, page.shown().waiting], [['POST /api/send/back'], ['Stop that'], []]);
});

test('One that waits and was refused is not in the feed; sent again it goes under another id, nothing being typed under the one refused, and is', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  await page.isLookedAt(idle);
  const first = page.viewer.next('POST /api/send');
  await first.answer(refused);
  const [waits] = page.shown().waiting;
  assert.ok(waits);
  const before = [...page.inFeed];

  page.box.sendWaitingAgain(waits.id);
  await settled();
  const again = page.viewer.next('POST /api/send');
  await again.answer(taken);

  assert.notEqual(again.body.id, first.body.id);
  assert.deepEqual([before, page.inFeed, page.shown().waiting], [[], ['Run the tests'], []]);
});

test('One that waits is taken back into the box after what it holds, and does not go', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Look first');
  await page.write('Then commit');
  page.box.type('Run the tests');
  const [first, second] = page.shown().waiting;
  assert.ok(first && second);

  page.box.takeWaiting(second.id);
  await settled();
  const afterOne = [page.shown().text, wordsOf(page.shown().waiting)];
  page.box.takeWaiting(first.id);
  await settled();
  await page.isLookedAt(idle);

  assert.deepEqual(afterOne, ['Run the tests\n\nThen commit', ['Look first']]);
  assert.deepEqual([page.shown().text, page.shown().waiting, page.told()], ['Run the tests\n\nThen commit\n\nLook first', [], []]);
});

test('A prompt that the viewer was told of is given back only as it says that nothing was typed, by whichever page it was sent', async (t) => {
  const seen = [];
  for (const [answer, reload] of /** @type {const} */ ([[isBack, true], [taken, true], [isBack, false]])) {
    const first = openPage(t);
    await first.open();
    await first.write('Run once');
    const { body } = first.viewer.next('POST /api/send');
    if (reload) first.isGone();
    const page = openPage(t, { after: first });
    await page.open(outOfReach);
    const [waits] = page.shown().waiting;

    page.box.takeWaiting(waits?.id ?? '');
    await settled();
    const asked = page.viewer.next('POST /api/send/back');
    await asked.answer(answer);
    seen.push([asked.body.id === body.id, page.shown().text, wordsOf(page.shown().waiting), page.inFeed, page.shown().notice?.text]);
    page.leave();
  }

  assert.deepEqual(seen, [
    [true, 'Run once', [], [], undefined],
    [true, '', [], ['Run once'], 'The prompt that waited went to the terminal.'],
    [true, 'Run once', [], [], undefined],
  ]);
});

test('What was sent behind a prompt goes at once as the viewer says that the one to be taken back was typed', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  await page.write('Then commit');
  await page.isLookedAt(idle);
  await page.viewer.next('POST /api/send').fail();

  page.box.takeWaiting(page.shown().waiting[0]?.id ?? '');
  await settled();
  await page.viewer.next('POST /api/send/back').answer(taken);
  await page.viewer.next('GET /api/live').answer(idle);

  assert.equal(page.viewer.next('POST /api/send').body.text, 'Then commit');
});

test('A prompt that its reader would have back does not go any more, though the viewer does not say whether it was typed', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('Run once');
  await page.viewer.next('POST /api/send').fail();
  await isSeen(page, outOfReach);
  /** "Back to the box" is pressed: what the viewer is asked then. */
  const takesBack = async () => {
    page.box.takeWaiting(page.shown().waiting[0]?.id ?? '');
    await settled();
    return page.viewer.next('POST /api/send/back');
  };

  const asked = await takesBack();
  await page.isLookedAt(idle);
  const whileAsked = page.told();
  await asked.fail();
  await page.isLookedAt(idle);
  const unanswered = [page.told(), page.shown().text, page.shown().waiting.map(({ refused: why }) => why)];
  await (await takesBack()).answer(isBack);

  assert.deepEqual([whileAsked, unanswered], [[], [[], '', ['It may be in the terminal already: take it back once the viewer answers.']]]);
  assert.deepEqual([page.shown().text, page.shown().waiting], ['Run once', []]);
});

test('A prompt that waits because the agent asks something tells so, and goes under its id once that is answered; until then it is given back as the viewer says', async (t) => {
  for (const how of /** @type {const} */ (['answered', 'taken back'])) {
    const page = openPage(t);
    await page.open(outOfReach);
    await page.write('Run the tests');
    await page.isLookedAt(idle);
    const first = page.viewer.next('POST /api/send');
    await first.answer({ ok: false, error: 'asking' });
    page.leave();
    // each look asks anew: what is open in the terminal the page is not told
    await page.open();
    const again = page.viewer.next('POST /api/send');
    await again.answer({ ok: false, error: 'asking' });
    const [{ id = '', told } = {}] = page.shown().waiting;

    if (how === 'answered') await page.isLookedAt(idle);
    else page.box.takeWaiting(id);
    await settled();

    assert.deepEqual([first.body.waits, again.body.id], [true, first.body.id]);
    assert.match(told?.postponed ?? '', /answer or close it there first/);
    if (how === 'answered') assert.equal(page.viewer.next('POST /api/send').body.id, id);
    else await page.viewer.next('POST /api/send/back').answer(isBack);
    assert.deepEqual([page.told(), page.shown().text], [[], how === 'answered' ? '' : 'Run the tests']);
    page.leave();
  }
});

test('A prompt that two tabs tell the viewer of at once is refused to both: it waits for the reader, once', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  const beside = openPage(t, { after: page });
  await beside.open(idle);
  const fromBeside = beside.viewer.next('POST /api/send');
  await page.isLookedAt(idle);
  const fromHere = page.viewer.next('POST /api/send');

  await fromBeside.answer(refused);
  // nothing is typed under its id any more: this one came after the other
  await fromHere.answer(isBack);
  for (const tab of [page, beside]) await tab.isLookedAt(idle);

  const rows = [page, beside].map((tab) => tab.shown().waiting.map(({ text, refused: why, told }) => [text, why, told]));
  assert.deepEqual(rows, Array(2).fill([['Run the tests', 'The session is no longer running.', undefined]]));
  assert.deepEqual([page.told(), page.shown().text], [[], '']);
});

test('A prompt taken back in one tab does not go from another that has just told of it, nor wait there', async (t) => {
  for (const answer of [isBack, refused]) {
    const page = openPage(t);
    await page.open(outOfReach);
    await page.write('Run the tests');
    const beside = openPage(t, { after: page });
    await beside.open(idle);
    const fromBeside = beside.viewer.next('POST /api/send');
    await page.isLookedAt(outOfReach);

    page.box.takeWaiting(page.shown().waiting[0]?.id ?? '');
    await settled();
    const back = page.viewer.next('POST /api/send/back');
    await fromBeside.answer(answer);
    const goesOn = beside.told();
    await back.answer(isBack);

    assert.deepEqual([goesOn, page.shown().text, page.shown().waiting], [[], 'Run the tests', []]);
    for (const tab of [page, beside]) tab.leave();
  }
});

test('A prompt that another tab was refused for this one waits with its reason, and is not in the box as well', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('Run the tests');
  const fromHere = page.viewer.next('POST /api/send');
  const beside = openPage(t, { after: page });
  await beside.open();

  await beside.viewer.next('POST /api/send').answer(refused);
  await fromHere.answer(isBack);

  assert.deepEqual([page.shown().text, page.shown().sending, page.shown().notice?.text], ['', undefined, 'Another tab has the prompt now: it is in the box there, waits here, or was sent from there.']);
  assert.deepEqual(page.shown().waiting.map(({ text, refused: why }) => [text, why]), [['Run the tests', 'The session is no longer running.']]);
});

test('A prompt taken back in another tab while it is on its way from here is there alone', async (t) => {
  const here = openPage(t);
  await here.open();
  await here.write('Run the tests');
  const request = here.viewer.next('POST /api/send');
  const elsewhere = openPage(t, { after: here });
  await elsewhere.open(outOfReach);
  elsewhere.box.takeWaiting(elsewhere.shown().waiting[0]?.id ?? '');
  await settled();
  await elsewhere.viewer.next('POST /api/send/back').answer(isBack);

  await request.answer(isBack);

  assert.deepEqual([here.shown().text, here.shown().sending, here.shown().waiting, here.inFeed], ['', undefined, [], []]);
  assert.equal(here.shown().notice?.text, 'Another tab has the prompt now: it is in the box there, waits here, or was sent from there.');
  assert.equal(elsewhere.shown().text, 'Run the tests');
});

test('A refusal whose answer was lost is told by the next one: the words are in the box again, and what went from the line goes once more, under another id', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('Run the tests');
  const first = page.viewer.next('POST /api/send');
  await page.passes(31_000);
  await page.viewer.next('POST /api/send').answer(isBack);
  const inField = [page.shown().text, page.shown().waiting, page.shown().notice?.text];
  page.box.type('');
  await page.isLookedAt(outOfReach);
  await page.write('Then commit');

  await page.isLookedAt(idle);
  const fromLine = page.viewer.next('POST /api/send');
  await fromLine.answer(isBack);
  const anew = page.viewer.next('POST /api/send');

  assert.notEqual(first.body.id, undefined);
  assert.deepEqual(inField, ['Run the tests', [], 'The terminal did not take it. The text stays in the box.']);
  assert.equal(anew.body.text, 'Then commit');
  assert.notEqual(anew.body.id, fromLine.body.id, 'nothing is typed under the id it had');
});

test('What was sent behind a prompt waits for it in every tab, and for the reader once that one is taken out of the line', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('Run the tests');
  const first = page.viewer.next('POST /api/send');
  await page.write('Then commit');
  await page.write('And push');
  await isSeen(page, idle);
  const beside = openPage(t, { after: page });
  await beside.open();
  const fromBeside = beside.viewer.next('POST /api/send');
  await isSeen(beside, idle);
  const meanwhile = beside.told();
  const [, second] = beside.shown().waiting;

  beside.box.takeWaiting(second?.id ?? '');
  await settled();
  for (const request of [first, fromBeside]) await request.answer(taken);
  await isSeen(page, idle);

  assert.deepEqual([fromBeside.body, meanwhile], [{ ...first.body, waits: true }, []]);
  assert.deepEqual([beside.shown().text, page.told()], ['Then commit', []]);
  assert.deepEqual(page.shown().waiting.map(({ text, refused: why }) => [text, why]), [['And push', 'The prompt before it did not go.']]);
});

test('What waits stays so while the viewer, herdr or the agent is away, its session shown or not, and goes by itself once the session runs again', async (t) => {
  const page = openPage(t);
  const away = [outOfReach, ended, { state: 'no-herdr', status: 'idle' }];
  await page.open(outOfReach);
  await page.write('Run the tests');
  await page.write('Then commit');

  for (const live of away) await page.isLookedAt(live);
  const inTheBox = page.shown().waiting.map(({ refused: why }) => why);
  page.leave();
  /** The page has what waits go, the terminal showing this. @param {unknown} live */
  const triesAgain = async (live) => {
    page.boxes.sendWaiting();
    await page.viewer.next('GET /api/live').answer(live);
    await settled();
  };
  for (const live of away) await triesAgain(live);
  const meanwhile = page.told();
  await triesAgain(idle);
  await page.viewer.next('POST /api/send').answer(taken);
  await page.viewer.next('POST /api/send').answer(taken);
  page.boxes.sendWaiting();
  await settled();

  assert.deepEqual([inTheBox, meanwhile], [[undefined, undefined], []]);
  assert.deepEqual(page.inFeed, ['Run the tests', 'Then commit']);
  assert.ok(!page.viewer.waiting().includes('GET /api/live'), 'a terminal that nothing waits for is not looked at');
});

// a phone loses the requests under way as its browser is put away: such a one neither ends nor fails
test('A look at the terminal that nothing comes of is given up, and what waits goes by the next one', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  page.box.poke();
  await settled();
  const lost = page.viewer.next('GET /api/live');

  await page.passes(10_000);
  await page.passes(15_000);
  await page.viewer.next('GET /api/live').answer(idle);

  assert.ok(lost);
  assert.deepEqual(page.told(), ['POST /api/send']);
});

test('What waits goes though its terminal is to be looked at more often than the viewer answers', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  await page.isLookedAt(outOfReach);

  /** @type {ReturnType<typeof page.viewer.next>[]} */
  const looks = [];
  for (let times = 0; times < 5; times += 1) {
    page.boxes.sendWaiting();
    page.boxes.sendWaiting();
    await settled();
    while (page.viewer.waiting().includes('GET /api/live')) looks.push(page.viewer.next('GET /api/live'));
    // it answers more slowly than it is asked
    if (times % 2 === 1) await looks.shift()?.answer(idle);
  }

  assert.deepEqual([page.told(), looks.length <= 1], [['POST /api/send'], true]);
});

// ---------- Pictures

test('A prompt with pictures that is not answered for waits with them, and is told of again under its id', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  await page.write('Look at this');
  const first = await uploaded(page);
  await page.passes(31_000);
  await page.viewer.next('POST /api/send').fail();
  const waits = [page.shown().text, page.shown().images, page.shown().sending, page.shown().waiting.map(({ text, uploads }) => [text, uploads]), page.shown().notice?.text];

  await isSeen(page, idle);
  const again = page.viewer.next('POST /api/send');
  await again.answer(taken);

  assert.deepEqual(waits, ['', [], undefined, [['Look at this', ['shot.png']]], 'The viewer did not answer: the prompt waits here and goes once it answers again.']);
  assert.deepEqual([again.body.id, again.body.uploads], [first.body.id, ['shot.png']]);
  assert.deepEqual([page.inFeed, page.shown().waiting], [['Look at this'], []]);
});

test('A prompt taken back out of the line has its pictures with it', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  await page.send();
  await (await uploaded(page)).fail();
  page.box.type('Look at this');

  page.box.takeWaiting(page.shown().waiting[0]?.id ?? '');
  await settled();
  await page.viewer.next('POST /api/send/back').answer(isBack);
  await page.viewer.next('GET /api/upload/shot.png').answer(new Blob(['shot'], { type: 'image/png' }));

  assert.deepEqual([page.shown().text, page.shown().images.length, page.shown().waiting], ['Look at this', 1, []]);
});

test('Pictures that the viewer has no longer are in the box again with the words, and go up once more at the next press', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('one.png'), picture('two.png')]);
  await page.write('Look at these');
  for (const name of ['one.png', 'two.png']) {
    await page.viewer.next('POST /api/upload').answer({ ok: true, name });
    await page.passes(100);
  }
  await page.viewer.next('POST /api/send').answer({ ok: false, error: 'missing-uploads', missing: ['two.png'] }, 409);
  const back = [page.shown().text, page.shown().images.map(({ uploaded: name }) => name), page.shown().notice?.text];

  await page.send();
  await page.viewer.next('POST /api/upload').answer({ ok: true, name: 'again.png' });

  assert.deepEqual(back, ['Look at these', ['one.png', undefined], 'The viewer has some of the images no longer: press Send to upload them again. The text stays in the box.']);
  assert.deepEqual(page.viewer.next('POST /api/send').body.uploads, ['one.png', 'again.png']);
});

test('The words of a prompt whose pictures go up are not in the box of another tab; taken back there, they do not go from here, and the pictures are left', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  await page.write('Look at this');
  const other = openPage(t, { after: page });
  await other.open();
  await isSeen(other, idle);
  const there = [other.shown().text, other.shown().waiting.map(({ text, picturesToCome }) => [text, picturesToCome]), other.told()];

  other.box.takeWaiting(other.shown().waiting[0]?.id ?? '');
  await page.box.attach([picture('since.png')]);
  await page.viewer.next('POST /api/upload').answer({ ok: true, name: 'shot.png' });
  await isSeen(page, idle);

  const { images, sending, sign } = page.shown();
  assert.deepEqual(there, ['', [['Look at this', true]], ['POST /api/upload']]);
  assert.deepEqual([other.shown().text, sending, sign, page.told()], ['Look at this', undefined, 'arrow', []]);
  assert.deepEqual(images.map(({ blob }) => blob instanceof File && blob.name), ['shot.png', 'since.png']);
});

test('A prompt sent on from another tab without its pictures goes so, once; they are in the box again here, whether they came up or not', async (t) => {
  const seen = [];
  for (const how of /** @type {const} */ (['up', 'cancelled'])) {
    const page = openPage(t);
    await page.open();
    await page.box.attach([picture('shot.png')]);
    await page.write('Look at this');
    const upload = page.viewer.next('POST /api/upload');
    const other = openPage(t, { after: page });
    await other.open();
    other.box.sendWaitingAgain(other.shown().waiting[0]?.id ?? '');

    if (how === 'up') await upload.answer({ ok: true, name: 'shot.png' });
    else page.box.cancelUpload();
    await settled();
    // each tab may tell of it: it is typed once under its id
    const requests = page.told().map(() => page.viewer.next('POST /api/send'));
    for (const request of requests) await request.answer(taken);

    const { images, sending, text } = page.shown();
    seen.push([new Set(requests.map(({ body }) => body.id)).size, requests.flatMap(({ body }) => body.uploads ?? []), other.shown().waiting]);
    seen.push([sending?.text, text, images.map(({ blob }) => blob instanceof File && blob.name)]);
    page.leave();
    other.leave();
  }

  const goesOnce = [1, [], []];
  const isEmptyHere = [undefined, '', ['shot.png']];
  assert.deepEqual(seen, [goesOnce, isEmptyHere, goesOnce, isEmptyHere]);
});

test('A prompt whose pictures go up waits for the reader once they are, if the one before it was taken back meanwhile', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  await page.write('Then commit');
  await page.isLookedAt(idle);
  const first = page.viewer.next('POST /api/send');
  await page.box.attach([picture('shot.png')]);
  await page.write('Look at this');
  const [, second] = page.shown().waiting;

  page.box.takeWaiting(second?.id ?? '');
  await page.viewer.next('POST /api/upload').answer({ ok: true, name: 'shot.png' });
  await first.answer(taken);
  await isSeen(page, idle);

  assert.deepEqual([page.told(), page.shown().sending, page.shown().text, page.shown().notice?.text], [[], undefined, 'Then commit', 'The prompt before it did not go.']);
  assert.deepEqual(page.shown().waiting.map(({ text, uploads, refused: why }) => [text, uploads, why]), [['Look at this', ['shot.png'], 'The prompt before it did not go.']]);
});

test('A prompt behind the one that this page tells of does not stand in the field once another tab has told of it, or taken it back', async (t) => {
  const seen = [];
  for (const how of /** @type {const} */ (['told', 'taken back'])) {
    const page = openPage(t);
    await page.open(outOfReach);
    await page.write('Run the tests');
    await page.isLookedAt(idle);
    const slow = page.viewer.next('POST /api/send');
    await page.box.attach([picture('shot.png')]);
    await page.write('Look at this');
    await page.viewer.next('POST /api/upload').answer({ ok: true, name: 'shot.png' });
    const other = openPage(t, { after: page });
    other.show();
    await isSeen(other, how === 'told' ? idle : outOfReach);
    if (how === 'told') for (let times = 0; times < 2; times += 1) await other.viewer.next('POST /api/send').answer(taken);
    else other.box.takeWaiting(other.shown().waiting[1]?.id ?? '');

    await slow.answer(taken);
    await settled();

    const { sending, sign, text, images, notice } = page.shown();
    seen.push([other.inFeed, other.shown().text, sending?.text, sign, text, images, notice?.text]);
    page.leave();
    other.leave();
  }

  const isElsewhere = [undefined, 'arrow', '', [], 'Another tab has the prompt now: it is in the box there, waits here, or was sent from there.'];
  assert.deepEqual(seen, [[['Run the tests', 'Look at this'], '', ...isElsewhere], [[], 'Look at this', ...isElsewhere]]);
});

test('A prompt sent past the queue of the agent goes so however long its pictures went up, and stays in the field whatever becomes of one that waits', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  await page.isLookedAt(busy);
  const first = page.viewer.next('POST /api/send');
  await page.box.attach([picture('shot.png')]);
  page.box.type('Look at this');
  await page.send({ now: true });

  await first.fail();
  const inField = page.shown().sending?.text;
  await page.isLookedAt(busy);
  await page.viewer.next('POST /api/send').answer(taken);
  isSentAgo(page, 5 * 60_000);
  const goes = await uploaded(page);

  assert.deepEqual([inField, goes.body.text, goes.body.now], ['Look at this', 'Look at this', true]);
});

test('A prompt whose pictures were going up as its page was closed waits for the reader, and keeps no other one from going: its words can be taken back, or go alone', async (t) => {
  const seen = [];
  for (const act of /** @type {const} */ (['takeWaiting', 'sendWaitingAgain'])) {
    const before = openPage(t);
    await before.open();
    await before.box.attach([picture('shot.png')]);
    await before.write('Look at this');
    before.isGone();
    const page = openPage(t, { after: before });
    await page.open();
    await page.write('Then commit');
    const next = page.viewer.next('POST /api/send');
    await next.answer(taken);
    const [waits] = page.shown().waiting;

    page.box[act](waits?.id ?? '');
    await settled();

    const sent = page.told().includes('POST /api/send') ? page.viewer.next('POST /api/send').body : undefined;
    seen.push([next.body.text, waits?.picturesToCome, page.shown().text, sent?.text, sent?.uploads]);
    page.leave();
  }

  assert.deepEqual(seen, [
    ['Then commit', true, 'Look at this', undefined, undefined],
    ['Then commit', true, '', 'Look at this', undefined],
  ]);
});

test('A prompt with a picture sent anew after it was taken is another prompt', async (t) => {
  const page = openPage(t);
  await page.open();
  const ids = [];
  for (let times = 0; times < 2; times += 1) {
    await page.box.attach([picture('shot.png')]);
    await page.write('Look at this');
    const request = await uploaded(page);
    await request.answer(taken);
    ids.push(request.body.id);
  }

  assert.equal(new Set(ids).size, 2);
});

test('What did not go is told with what of it is in the box: the words, or the pictures alone; of the queue sent on, nothing is', async (t) => {
  const page = openPage(t, { agent: 'codex' });
  await page.open({ ...busy, queued: ['Then commit'] });
  /** @type {(string | undefined)[]} */
  const said = [];

  page.box.sendQueue();
  await page.viewer.next('POST /api/send').answer(refused);
  said.push(page.shown().notice?.text);
  await page.write('Run the tests');
  await page.viewer.next('POST /api/send').answer(refused);
  said.push(page.shown().notice?.text);
  page.box.type('');
  await page.box.attach([picture('shot.png')]);
  await page.send();
  await (await uploaded(page)).answer(refused);
  said.push(page.shown().notice?.text);

  assert.deepEqual(said, [
    'The session is no longer running.',
    'The session is no longer running. The text stays in the box.',
    'The session is no longer running. The images stay in the box.',
  ]);
});

test('The pictures of a prompt go on up though its session was left, and it is sent', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  await page.write('Look at this');

  page.leave();
  const request = await uploaded(page);
  await request.answer(taken);
  await page.open();

  assert.deepEqual([request.body.text, request.body.uploads, page.inFeed], ['Look at this', ['shot.png'], ['Look at this']]);
  assert.deepEqual([page.shown().text, page.shown().images], ['', []]);
});

test('A picture goes without words too: it is told as it goes up, and the button turns once it is up', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  const seen = () => [page.shown().sending?.upload?.total, page.shown().sign];

  await page.write(' ');
  const goingUp = seen();
  const request = await uploaded(page);
  const isUp = seen();
  await request.answer(taken);

  assert.deepEqual([goingUp, isUp], [[1, 'arrow'], [undefined, 'sending']]);
  assert.deepEqual([request.body.text, page.inFeed], ['', ['']]);
});

test('A picture is taken out of the box again, some of it uploaded meanwhile or not', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('one.png'), picture('two.png')]);
  const [one] = page.shown().images;
  await page.write('Look at these');
  await page.viewer.next('POST /api/upload').answer({ ok: true, name: 'one.png' });
  page.box.cancelUpload();
  await page.passes(0);
  const names = () => page.shown().images.map(({ uploaded: name }) => name);
  const back = [page.shown().text, names()];

  assert.ok(one);
  page.box.detach(one);

  assert.deepEqual([back, names()], [['Look at these', ['one.png', undefined]], [undefined]]);
});

test('A picture alone that is refused is in the box again, though nothing was ever written there', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  await page.send();

  await (await uploaded(page)).answer(refused);

  assert.deepEqual([page.shown().images.length, page.shown().waiting, page.shown().notice?.text], [1, [], 'The session is no longer running. The images stay in the box.']);
});

test('A prompt with a picture that is refused comes back before what was attached and typed since', async (t) => {
  const page = openPage(t);
  await page.open();
  const [first, second] = [picture('first.png'), picture('second.png')];
  await page.box.attach([first]);
  await page.write('Look at this');
  await page.box.attach([second]);
  page.box.type('Then at this');

  await (await uploaded(page)).answer(refused);

  assert.deepEqual([page.shown().text, page.shown().images.map(({ blob }) => blob)], ['Look at this\n\nThen at this', [first, second]]);
});

test('Pictures stay in the box with the words while the viewer is out of reach: they cannot wait to be sent', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  await page.isLookedAt(outOfReach);

  await page.write('Look at this');

  assert.deepEqual([page.shown().text, page.shown().images.length, page.shown().waiting], ['Look at this', 1, []]);
  assert.match(page.shown().notice?.text ?? '', /stay in the box/);
});

test('Pictures picked while others are read are counted with them, and the prompt waits for them all', async (t) => {
  /** @type {(() => void)[]} */
  const reading = [];
  Object.assign(globalThis, { createImageBitmap: () => new Promise((resolve) => reading.push(() => resolve({ width: 8, height: 8, close: nothing }))) });
  const page = openPage(t);
  await page.open();
  page.box.type('Look at these');
  void page.box.attach([picture('one.png'), picture('two.png')]);
  void page.box.attach([picture('three.png')]);
  const seen = () => [page.shown().reading, page.shown().images.length, page.shown().can.send];
  const steps = [seen()];

  for (let times = 0; times < 3; times += 1) {
    await settled();
    reading.shift()?.();
    await settled();
    steps.push(seen());
  }

  assert.deepEqual(steps, [
    [{ done: 0, total: 3 }, 0, false],
    [{ done: 1, total: 3 }, 1, false],
    [{ done: 2, total: 3 }, 2, false],
    [undefined, 3, true],
  ]);
});

test('A picture that cannot be read is told by its name, and what is no picture is left out: the others are in the box, in their order', async (t) => {
  const [first, broken, last] = [picture('first.png'), picture('broken.png'), picture('last.png')];
  Object.assign(globalThis, { createImageBitmap: async (/** @type {Blob} */ file) => (file === broken ? Promise.reject(new Error('no picture')) : { width: 8, height: 8, close: nothing }) });
  const page = openPage(t);
  await page.open();

  await page.box.attach([first, broken, last, new File(['words'], 'notes.txt', { type: 'text/plain' })]);

  assert.deepEqual([page.shown().images.map(({ blob }) => blob), page.shown().reading], [[first, last], undefined]);
  assert.match(page.shown().notice?.text ?? '', /broken\.png/);
});

// ---------- What the agent gives back

test('A prompt given back is not sent before its pictures have come; one that does not come is told of', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  page.box.stop();
  const shots = ['a1b2-c3.png', 'd4e5-f6.png'].map((name) => `/home/ann/.agent-lampboard/uploads/${name}`);
  await page.viewer.next('POST /api/interrupt').answer({ ok: true, pane: 'w1:p1', prompt: `Look at this\n\nAttached images:\n${shots.join('\n')}` });
  const meanwhile = [page.shown().text, page.shown().can.send];

  await page.viewer.next('GET /api/upload/a1b2-c3.png').answer(new Blob(['png'], { type: 'image/png' }));
  await page.viewer.next('GET /api/upload/d4e5-f6.png').fail();
  await settled();

  assert.deepEqual(meanwhile, ['Look at this', false]);
  assert.deepEqual([page.shown().images.length, page.shown().can.send, page.shown().notice?.tone], [1, true, 'error']);
});

test('What is in the box stays there as the agent is stopped and gives a prompt back, as one set aside comes in, as the side answers are shown again', async (t) => {
  const page = openPage(t);
  const answered = [{ question: 'Which clock?', answer: 'A real one.' }];
  window.localStorage.setItem(`viewer.btw-answered.${page.session}`, JSON.stringify(answered));
  await page.open(busy);
  await page.box.attach([picture('shot.png')]);

  page.box.type('Keep it short');
  page.box.stop();
  await page.viewer.next('POST /api/interrupt').answer({ ok: true, pane: 'w1:p1', prompt: 'Run the tests' });
  const givenBack = [page.shown().text, page.shown().images.length];
  page.box.takeLater({ id: 'p1', text: 'Then commit', at: '2026-11-10T12:00:00.000Z' });
  const takenOut = [page.shown().text, page.shown().images.length];
  await page.write('/btw');

  assert.deepEqual([givenBack, takenOut], [['Run the tests\n\nKeep it short', 1], ['Run the tests\n\nKeep it short\n\nThen commit', 1]]);
  assert.deepEqual([page.shown().sideQuestion?.answer, page.shown().images.length], ['A real one.', 1]);
});

test('A prompt that came cut short comes back whole once each time, sent the same again too and cut short at the same place', async (t) => {
  const page = openPage(t);
  const cut = { id: 'c1', text: 'Check the totals', lost: 6, after: 'Check' };
  await page.open({ ...idle, cut });
  // told until the viewer knows that it was taken: the box says so each time
  await page.isLookedAt({ ...idle, cut });
  const once = [page.shown().text, page.told(), page.viewer.next('POST /api/cut-taken').body];
  await page.send();
  await page.viewer.next('POST /api/send').answer(taken);
  const sent = page.shown().text;

  await page.viewer.next('GET /api/live').answer({ ...idle, cut: { ...cut, id: 'c2' } });

  assert.deepEqual([once, sent], [['Check the totals', ['POST /api/cut-taken', 'POST /api/cut-taken'], { session: page.session, id: 'c1' }], '']);
  assert.deepEqual([page.shown().text, page.shown().wasCut], ['Check the totals', true]);
  assert.equal(page.shown().notice?.text, 'Claude Code got the message without 6 characters after “Check”. The whole message is back in the box.');
});

test('A prompt that came cut short is in the box once, whichever tabs are told of it, a page loaded anew too; each says so', async (t) => {
  const page = openPage(t);
  const cut = { ...idle, cut: { id: 'c1', text: 'Check the totals', lost: 6, after: 'Check' } };
  await page.open(cut);
  const beside = openPage(t, { after: page });
  await beside.open(cut);
  const [here, there] = [page.shown(), beside.shown()];
  beside.isGone();
  const anew = openPage(t, { after: beside });

  await anew.open(cut);

  for (const { text, wasCut, notice } of [here, there, anew.shown()]) {
    assert.deepEqual([text, wasCut, notice?.tone], ['Check the totals', true, 'error']);
  }
});

test('What went wrong is told in the name of the agent whose session it is', async (t) => {
  const page = openPage(t, { agent: 'agy' });

  await page.open({ ...idle, cut: { id: 'c1', text: 'Check the totals', lost: 6, after: 'Check' } });

  assert.match(page.shown().notice?.text ?? '', /^Antigravity CLI got the message without/);
});

test('A prompt that came cut short is not put back again because the viewer was out of reach before it heard so', async (t) => {
  const page = openPage(t);
  const cut = { ...idle, cut: { id: 'c1', text: 'Check the totals', lost: 6, after: 'Check' } };
  await page.open(cut);
  page.box.type('');
  await page.viewer.next('POST /api/cut-taken').fail();
  await page.isLookedAt(outOfReach);
  page.leave();

  await page.open(cut);

  assert.deepEqual([page.shown().text, page.shown().notice, page.told()], ['', undefined, ['POST /api/cut-taken']]);
});

test('A prompt that came cut short is left with the viewer by a page that shows its box no more as it hears of it', async (t) => {
  const page = openPage(t);
  await page.open();
  page.box.poke();
  const late = page.viewer.next('GET /api/live');
  page.leave();
  const other = openPage(t, { after: page });
  await other.open();
  other.box.type('Then commit');

  await late.answer({ ...idle, cut: { id: 'c1', text: 'Run the tests', lost: 4, after: 'Run' } });
  const kept = [page.draft(), page.told()];
  await page.open();

  assert.deepEqual([kept, page.shown().text], [['Then commit', []], 'Then commit']);
});

test('A prompt cut short may go through a file for as long as it is in the box, or on its way from it', async (t) => {
  /** @type {Record<string, (page: Page) => Promise<void> | void>} */
  const ways = {
    deleted: (page) => page.box.type(''),
    'set aside': (page) => page.box.setAside(),
    async 'gone to wait'(page) {
      await page.isLookedAt(outOfReach);
      await page.send();
    },
    async refused(page) {
      await page.send({ throughFile: true });
      await page.viewer.next('POST /api/send').answer(refused);
    },
    async taken(page) {
      await page.send({ throughFile: true });
      await page.viewer.next('POST /api/send').answer(taken);
    },
  };
  const offered = [];

  for (const [what, act] of Object.entries(ways)) {
    const page = openPage(t);
    await page.open({ ...idle, cut: { id: 'c1', text: 'Check the totals', lost: 6, after: 'Check' } });
    const before = page.shown().wasCut;
    await act(page);
    offered.push([what, before, page.shown().wasCut]);
    page.leave();
  }

  assert.deepEqual(offered, [['deleted', true, false], ['set aside', true, false], ['gone to wait', true, false], ['refused', true, true], ['taken', true, false]]);
});

// ---------- Prompts set aside, and side questions

test('A prompt set aside is in the list of the box shown by then, and out of the draft', async (t) => {
  const page = openPage(t);
  await page.open();
  page.box.type('Then commit');
  page.box.setAside();
  const change = page.viewer.next('POST /api/later');
  const seen = () => [wordsOf(page.shown().later), page.draft()];

  page.leave();
  await page.open();
  const meanwhile = seen();
  await change.answer([{ id: 'p1', text: 'Then commit', at: '2026-11-10T12:00:00.000Z' }]);

  assert.deepEqual([meanwhile, seen()], [[['Then commit'], ''], [['Then commit'], '']]);
});

test('A prompt set aside and taken into the box again, or dropped, before the viewer had it does not come back a second time as the viewer refuses it', async (t) => {
  const page = openPage(t);
  await page.open();
  const seen = [];

  for (const goOn of /** @type {const} */ (['takeLater', 'dropLater'])) {
    page.box.type('Then commit');
    page.box.setAside();
    const change = page.viewer.next('POST /api/later');
    const [aside] = page.shown().later;
    assert.ok(aside);
    page.box[goOn](aside);
    await change.answer({ ok: false, error: 'Too long' }, 413);
    seen.push([page.shown().text, page.draft()]);
    page.box.type('');
  }

  assert.deepEqual(seen, [['Then commit', 'Then commit'], ['', '']]);
});

test('A prompt set aside that the viewer refuses is back in the box once, though another one was taken out of the list meanwhile, or another tab told of it too', async (t) => {
  const page = openPage(t);
  await page.open();
  page.box.type('Then commit');
  page.box.setAside();
  page.box.dropLater({ id: 'l1', text: 'Run the tests', at: '2026-11-10T12:00:00.000Z' });
  const beside = openPage(t, { after: page });
  await beside.open();

  const refusal = { ok: false, error: 'Too long' };
  await page.viewer.answersEach('POST /api/later', [refusal, [], refusal, []]);

  assert.deepEqual([page.shown().text, page.draft()], ['Then commit', 'Then commit']);
});

test('A prompt set aside that the viewer refuses comes back before what another tab has written in the box since', async (t) => {
  const page = openPage(t);
  await page.open();
  page.box.type('Then commit');
  page.box.setAside();
  openPage(t, { after: page }).box.type('Half a thought');

  await page.viewer.next('POST /api/later').answer({ ok: false, error: 'Too long' }, 413);

  assert.deepEqual([page.shown().text, page.draft()], Array(2).fill('Then commit\n\nHalf a thought'));
});

test('Of two prompts set aside the browser keeps the one that was not answered for, for the next page to tell of it', async (t) => {
  const page = openPage(t);
  await page.open();
  for (const words of ['Then commit', 'And push']) {
    page.box.type(words);
    page.box.setAside();
  }

  await page.viewer.next('POST /api/later').answer([]);

  const kept = JSON.parse(window.localStorage.getItem(`viewer.later.${page.session}`) ?? '[]');
  assert.deepEqual(kept.map((/** @type {{ change: { prompt: { text: string } } }} */ { change }) => change.prompt.text), ['And push']);
});

test('A side question refused is back in the box when that is empty; beside words written there since it stays over the box with the reason, to be asked again', async (t) => {
  const page = openPage(t);
  await page.open();
  const refuse = () => page.viewer.next('POST /api/btw').answer({ ok: false, error: 'box-not-empty' });
  const seen = () => [page.shown().text, page.shown().sideQuestion];

  await page.write('/btw Which clock?');
  await refuse();
  const inEmpty = [...seen(), page.shown().notice?.text];
  await page.send();
  page.box.type('Then commit');
  await refuse();
  const beside = [...seen(), page.shown().can.send];
  page.box.askAgain();
  const again = page.viewer.next('POST /api/btw');
  const asked = seen();
  await again.answer({ ok: true, answer: 'A real one.' });
  const answeredThen = seen();
  page.box.type('');
  await page.write('/btw Which clock?');
  await page.box.attach([picture('shot.png')]);
  await refuse();
  const besidePicture = seen();

  const question = 'Which clock?';
  const why = 'The terminal’s input box holds text — send or clear it there first.';
  assert.deepEqual(inEmpty, ['/btw Which clock?', undefined, `${why} The question is back in the box.`]);
  assert.deepEqual(beside, ['Then commit', { question, answer: undefined, refused: why }, true]);
  assert.deepEqual([again.body.question, asked], [question, ['Then commit', { question, answer: undefined }]]);
  assert.deepEqual(answeredThen, ['Then commit', { question, answer: 'A real one.' }]);
  assert.deepEqual(besidePicture, ['', { question, answer: undefined, refused: why }]);
});

test('A side question refused stays over the box once another tab has written in it, too', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('/btw Which clock?');
  openPage(t, { after: page }).box.type('Half a thought');

  await page.viewer.next('POST /api/btw').answer({ ok: false, error: 'box-not-empty' });

  assert.deepEqual([page.shown().text, page.draft(), page.shown().sideQuestion?.question], ['Half a thought', 'Half a thought', 'Which clock?']);
});

test('A refused side question is not asked again while a prompt is on its way: the terminal takes one thing at a time', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('/btw Which clock?');
  page.box.type('Run the tests');
  await page.viewer.next('POST /api/btw').answer({ ok: false, error: 'box-not-empty' });
  await page.send();
  page.viewer.next('POST /api/send');

  page.box.askAgain();
  await settled();

  assert.deepEqual([page.told(), page.shown().sideQuestion?.question], [[], 'Which clock?']);
});

test('Nothing is set aside from an empty box, and one set aside is not sent over the words in the box', async (t) => {
  const page = openPage(t);
  await page.open();
  const aside = { id: 'p1', text: 'Then commit', at: '2026-11-10T12:00:00.000Z' };
  await page.viewer.next('GET /api/later').answer([aside]);

  page.box.setAside();
  page.box.type('Half a thought');
  page.box.sendLater(aside);

  assert.deepEqual([page.shown().text, wordsOf(page.shown().later), page.told()], ['Half a thought', ['Then commit'], []]);
});

test('What was asked of the prompts set aside as the session was looked at before does not take the place of what was read since', async (t) => {
  const page = openPage(t);
  await page.open();
  const before = page.viewer.next('GET /api/later');
  page.leave();
  await page.open();
  await page.viewer.next('GET /api/later').answer([{ id: 'p1', text: 'Then commit', at: '2026-11-10T12:00:00.000Z' }]);

  await before.answer([]);

  assert.deepEqual(wordsOf(page.shown().later), ['Then commit']);
});

test('A prompt let go of stays out of the list, its session opened again before the viewer has answered', async (t) => {
  const page = openPage(t);
  await page.open();
  const aside = { id: 'p1', text: 'Then commit', at: '2026-11-10T12:00:00.000Z' };
  await page.viewer.next('GET /api/later').answer([aside]);

  page.box.dropLater(aside);
  page.leave();
  await page.open();
  // read now, the list would come with it still
  const asked = page.viewer.waiting().filter((name) => name === 'GET /api/later');
  await page.viewer.next('POST /api/later').answer([]);

  assert.deepEqual([asked, page.shown().later], [[], []]);
});

test('A side question takes no pictures, which stay in the box with it; refused, it says why; answered, it can be leafed back to', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  await page.write('/btw Which clock?');
  const withPicture = [page.told(), page.shown().text, page.shown().images.length];
  const [shot] = page.shown().images;
  assert.ok(shot);
  page.box.detach(shot);

  page.box.send();
  const whileAsked = page.shown().notice;
  await page.viewer.next('POST /api/btw').answer({ ok: false, error: 'box-not-empty' });
  const whenRefused = page.shown().text;
  const why = page.shown().notice?.text ?? '';
  for (const question of ['/btw Which clock?', '/btw And the port?']) {
    await page.write(question);
    await page.viewer.next('POST /api/btw').answer({ ok: true, answer: 'It is.' });
  }

  assert.deepEqual([withPicture, whileAsked, whenRefused], [[[], '/btw Which clock?', 1], undefined, '/btw Which clock?']);
  assert.match(why, /holds text/);
  assert.deepEqual(page.shown().answered.map(({ question }) => question), ['Which clock?', 'And the port?']);
});

test('The answer to a side question that a page before this one asked is waited for once, however often its session is opened', async (t) => {
  const before = openPage(t);
  await before.open();
  await before.write('/btw Which clock?');
  before.viewer.next('POST /api/btw');

  // the page is loaded anew: its request went with it
  const page = openPage(t, { after: before });
  await page.open();
  const again = page.viewer.next('POST /api/btw');
  page.leave();
  await page.open();
  const more = page.told();
  await again.answer({ ok: false, error: 'box-not-empty' });

  assert.deepEqual([again.body.resume, more, page.shown().text], [true, [], '/btw Which clock?']);
});

// ---------- The box shown, and put away

test('What became of a prompt while its session was left is told as it is come back to, and once', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('Run the tests');
  page.leave();
  await page.viewer.next('POST /api/send').answer(refused);

  await page.open();
  const said = page.shown().notice;
  page.leave();
  await page.open();

  assert.deepEqual([said?.tone, said?.text.includes('no longer running')], ['error', true]);
  assert.equal(page.shown().notice, undefined);
});

test('A session opened again is not taken for what it was: its terminal and its queue are heard of anew; what was set aside shows at once', async (t) => {
  const page = openPage(t);
  await page.open({ ...busy, queued: ['Then commit'] });
  const aside = [{ id: 'p1', text: 'Then push', at: '2026-11-10T12:00:00.000Z' }];
  await page.viewer.next('GET /api/later').answer(aside);
  page.leave();

  page.show();

  const { terminal, queued, later } = page.shown();
  assert.deepEqual([terminal.live, terminal.view.canInterrupt, queued, later], [undefined, false, [], aside]);
});

test('Nothing is asked for a box put away, once the viewer has answered what was changed in it', async (t) => {
  const page = openPage(t);
  await page.open();
  page.viewer.next('GET /api/later');
  page.box.type('Then commit');
  page.box.setAside();
  page.leave();
  await page.viewer.next('POST /api/later').answer([]);

  page.box.poke();
  for (const event of ['online', 'focus']) window.dispatchEvent(new window.Event(event));
  const asTold = page.viewer.waiting();
  await page.passes(15_000);

  assert.deepEqual([asTold, page.viewer.waiting()], [[], []]);
});

test('What is done with the words goes on though the box cannot be drawn', async (t) => {
  const page = openPage(t);
  const { mock: consoleError } = t.mock.method(console, 'error', nothing);
  t.after(
    page.box.show('claude', () => {
      throw new Error('The view is broken');
    }),
  );
  await page.viewer.next('GET /api/live').answer(idle);

  await page.write('Run the tests');
  await page.viewer.next('POST /api/send').answer(taken);

  assert.deepEqual(page.inFeed, ['Run the tests']);
  assert.ok(consoleError.callCount() > 0, 'the console is told');
});

// ---------- What the browser keeps, for other tabs and for a page opened after this one

test('A prompt with a picture on its way is not in the box as its session is come back to, nor among those that wait', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  await page.write('Look at this');

  page.leave();
  await page.open();
  await settled();

  assert.deepEqual([page.shown().text, page.shown().sending?.text, page.shown().waiting], ['', 'Look at this', []]);
});

test('Nothing of a prompt with pictures or of one set aside is left in the browser once it is known what became of it', async (t) => {
  const page = openPage(t);
  await page.open();
  /** @type {number[]} */
  const kept = [];
  for (const answers of [{ later: [], sent: taken }, { later: { ok: false, error: 'Too long' }, sent: refused }]) {
    page.box.type('Then commit');
    page.box.setAside();
    await page.box.attach([picture('shot.png')]);
    await page.write('Look at this');
    kept.push(window.localStorage.length);
    await page.viewer.next('POST /api/later').answer(answers.later);
    await (await uploaded(page)).answer(answers.sent);
    kept.push(window.localStorage.length);
  }

  assert.deepEqual(page.shown().text.split('\n\n'), ['Look at this', 'Then commit']);
  assert.deepEqual([kept, page.draft()], [[2, 0, 2, 1], page.shown().text]);
});

test('A prompt refused after another tab wrote in the box stands beside those words with its pictures, to be sent again or taken back', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.box.attach([picture('shot.png')]);
  await page.write('Look at this');
  const request = await uploaded(page);
  page.leave();
  const other = openPage(t, { after: page });
  await other.open();
  other.box.type('Half a thought');

  await request.answer(refused);
  // the other tab was at it, too
  await other.viewer.next('POST /api/send').answer(isBack);
  await page.open();
  const [stands] = page.shown().waiting;
  const seen = [page.draft(), page.shown().text, page.shown().images, stands?.text, stands?.refused];
  const saidThere = other.shown().notice;
  page.box.sendWaitingAgain(stands?.id ?? '');
  await settled();
  const again = page.viewer.next('POST /api/send');

  assert.deepEqual(seen, ['Half a thought', 'Half a thought', [], 'Look at this', 'The session is no longer running.']);
  assert.deepEqual([again.body.text, again.body.uploads, saidThere], ['Look at this', ['shot.png'], undefined]);
  assert.notEqual(again.body.id, request.body.id, 'nothing is typed any more under the id it was refused by');
});

test('A prompt refused stands beside what another tab wrote in the box since, told of that or not, and before what was typed there since in this one', async (t) => {
  const seen = [];
  for (const how of /** @type {const} */ (['nothing written', 'not told', 'told', 'typed on'])) {
    const page = openPage(t);
    await page.open();
    await page.write('Run the tests');
    const other = openPage(t, { after: page });
    if (how !== 'nothing written') other.box.type('Half a thought');
    if (how !== 'not told') window.dispatchEvent(new window.StorageEvent('storage', { key: `viewer.box.${page.session}` }));
    if (how === 'typed on') page.box.type('Half a thought more');

    await page.viewer.next('POST /api/send').answer(refused);

    seen.push([page.shown().text, wordsOf(page.shown().waiting), page.shown().notice?.tone]);
    page.leave();
  }

  assert.deepEqual(seen, [
    ['Run the tests', [], 'error'],
    ['', ['Run the tests'], undefined],
    ['Half a thought', ['Run the tests'], undefined],
    ['Run the tests\n\nHalf a thought more', [], 'error'],
  ]);
});

test('Pictures that did not go up, or that the viewer has no longer, are in the box of their page before those that came since, though the words stand beside those that another tab wrote', async (t) => {
  const seen = [];
  for (const how of /** @type {const} */ (['cancelled', 'missing'])) {
    const page = openPage(t);
    await page.open();
    await page.box.attach([picture('shot.png')]);
    await page.write('Look at this');
    const request = how === 'missing' ? await uploaded(page) : undefined;
    const other = openPage(t, { after: page });
    other.box.type('Half a thought');
    await page.box.attach([picture('since.png')]);

    if (request === undefined) page.box.cancelUpload();
    else await request.answer({ ok: false, error: 'missing-uploads', missing: ['shot.png'] }, 409);
    await settled();

    seen.push([page.shown().images.map(({ blob, uploaded: name }) => [blob instanceof File && blob.name, name]), page.shown().sending, page.draft()]);
    seen.push(page.shown().waiting.map(({ text, refused: why }) => [text, why]));
    page.leave();
  }

  const box = [[['shot.png', undefined], ['since.png', undefined]], undefined, 'Half a thought'];
  assert.deepEqual(seen, [
    box, [['Look at this', 'Upload cancelled.']],
    box, [['Look at this', 'The viewer has some of its images no longer: take it back, and attach them again.']],
  ]);
});

test('Pictures alone that did not go up are in the box again, whichever tab wrote there last, and no row is left without anything to send', async (t) => {
  const page = openPage(t);
  await page.open();
  const other = openPage(t, { after: page });
  other.box.type('Half a thought');
  window.dispatchEvent(new window.StorageEvent('storage', { key: 'any' }));
  other.box.type('');
  window.dispatchEvent(new window.StorageEvent('storage', { key: 'any' }));
  await page.box.attach([picture('shot.png')]);
  await page.send();

  page.box.cancelUpload();
  await settled();

  const { images, sending, waiting, notice } = page.shown();
  assert.deepEqual([images.length, sending, waiting, notice?.text], [1, undefined, [], 'Upload cancelled. The images stay in the box.']);
});

test('What the agent gives back comes before what another tab wrote in the box since, and one set aside after it', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  page.box.type('Old');
  page.box.stop();
  const other = openPage(t, { after: page });
  other.box.type('Half a thought');

  await page.viewer.next('POST /api/interrupt').answer({ ok: true, pane: 'w1:p1', prompt: 'Run the tests' });
  const givenBack = [page.shown().text, page.draft()];
  await other.open();
  other.box.type('A whole one');
  page.box.takeLater({ id: 'l1', text: 'Then commit', at: '2026-11-10T12:00:00.000Z' });

  assert.deepEqual(givenBack, Array(2).fill('Run the tests\n\nHalf a thought'));
  assert.deepEqual([page.shown().text, page.draft()], Array(2).fill('A whole one\n\nThen commit'));
});

test('What another tab writes in the box, and what waits to be sent from it, shows here as the browser tells of it, or as the session is opened', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  const beside = openPage(t, { after: page });
  await beside.open(outOfReach);
  /** The browser tells the tabs that another one changed what it keeps. */
  const tells = () => window.dispatchEvent(new window.StorageEvent('storage'));
  const seen = [];

  beside.box.type('Run the tests');
  tells();
  seen.push([page.shown().text, wordsOf(page.shown().waiting)]);
  await beside.send();
  tells();
  seen.push([page.shown().text, wordsOf(page.shown().waiting)]);
  page.leave();
  await beside.write('Then commit');
  tells();
  await page.open(outOfReach);
  seen.push([page.shown().text, wordsOf(page.shown().waiting)]);

  assert.deepEqual(seen, [['Run the tests', []], ['', ['Run the tests']], ['', ['Run the tests', 'Then commit']]]);
});

// the browser tells a tab a moment later of what another one has kept
/**
 * A page of an older version, open in another tab still or gone, writes the words of its box under a name of its own, at each letter.
 * @param {Page} page @param {string} words
 */
function olderWrites({ session }, words) {
  window.localStorage.setItem(`viewer.draft.${session}`, words);
  window.dispatchEvent(new window.StorageEvent('storage', { key: `viewer.draft.${session}` }));
}
/** What it finds there, its box opened again. @param {Page} page */
const olderFinds = ({ session }) => window.localStorage.getItem(`viewer.draft.${session}`) ?? '';
/** Its session is opened again: the words in the box. @param {Page} page */
async function reopened(page) {
  page.leave();
  await page.open();
  return page.shown().text;
}

test('What a page of an older version has in the box is in this one as its session is opened, as it goes on and sends it, and taken from it once written on here', async (t) => {
  const page = openPage(t);
  olderWrites(page, 'Half a');
  await page.open();
  const followed = [page.shown().text];
  for (const words of ['Half a thought', '']) {
    olderWrites(page, words);
    followed.push(page.shown().text);
  }

  olderWrites(page, 'Then commit');
  followed.push(await reopened(page));
  page.box.type('Then commit it');

  assert.deepEqual(followed, ['Half a', 'Half a thought', '', 'Then commit']);
  assert.deepEqual([page.draft(), olderFinds(page)], ['Then commit it', '']);
});

test('What a page of an older version writes comes among no words written here, in this tab or another: it waits until the box is empty, its session opened', async (t) => {
  const page = openPage(t);
  await page.open();
  openPage(t, { after: page }).box.type('Run the');
  olderWrites(page, 'Then commit');
  page.box.type('Run the tests');
  const seen = [page.shown().text, await reopened(page)];

  await page.send();
  await page.viewer.next('POST /api/send').answer(taken);
  page.box.type('And');
  seen.push(page.shown().text);
  page.box.type('');
  seen.push(await reopened(page));

  assert.deepEqual(seen, ['Run the tests', 'Run the tests', 'And', 'Then commit']);
});

test('What a page of an older version has in the box stays there while the browser has no room for what is written on here', async (t) => {
  const page = openPage(t);
  olderWrites(page, 'Half a thought');
  await page.open();
  hasNoMoreRoom(t);

  page.box.type('Half a thought, and the rest of it');

  assert.deepEqual([page.draft(), olderFinds(page)], ['', 'Half a thought']);
});

test('A page of an older version finds nothing of this one: neither words of the box, which it would write over, nor prompts, which it would send as words alone', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  page.box.type('Half a thought');

  assert.deepEqual([page.shown().waiting.length, page.draft()], [1, 'Half a thought']);
  assert.deepEqual([window.localStorage.getItem(`viewer.outbox.${page.session}`), olderFinds(page)], [null, '']);
});

test('What another tab put in the box as the reader typed in this one is there still where it was put, before the words typed or after them', async (t) => {
  const page = openPage(t);
  await page.open();
  const beside = openPage(t, { after: page });
  await beside.open();

  beside.box.type('Half a thought');
  page.box.type('Then');
  const seen = [[page.shown().text, page.draft()]];
  beside.box.giveBack('Run the tests');
  page.box.type('Half a thought\n\nThen commit');
  seen.push([page.shown().text, page.draft()]);
  const commits = 'Run the tests\n\nHalf a thought\n\nThen commit';
  beside.box.takeLater({ id: 'l1', text: 'And push', at: '2026-11-10T12:00:00.000Z' });
  page.box.type(`${commits} it`);
  seen.push([page.shown().text, page.draft()]);

  assert.deepEqual(seen, ['Half a thought\n\nThen', commits, `${commits} it\n\nAnd push`].map((words) => [words, words]));
});

// a tab behind others may hear late of what is done in another one
test('Words that another tab has added are seen in the box before they go from it', async (t) => {
  const page = openPage(t);
  await page.open();
  page.box.type('Run the tests');
  const beside = openPage(t, { after: page });
  await beside.open();
  const seen = [];
  for (const [words, act] of /** @type {const} */ ([['Run the tests and commit', 'send'], ['Run the tests and commit it', 'setAside']])) {
    beside.box.type(words);
    page.box[act]();
    await settled();
    seen.push([page.told(), page.shown().text]);
  }

  assert.deepEqual(seen, [[[], 'Run the tests and commit'], [[], 'Run the tests and commit it']]);
});

test('A prompt set aside does not go by a box that another tab has written in, though it looks empty here', async (t) => {
  const page = openPage(t);
  await page.open();
  openPage(t, { after: page }).box.type('Half a thought');

  page.box.sendLater({ id: 'l1', text: 'Then commit', at: '2026-11-10T12:00:00.000Z' });
  await settled();

  assert.deepEqual([page.told(), page.shown().text, page.draft()], [[], 'Half a thought', 'Half a thought']);
});

test('Words that another tab has sent, or set aside, do not go from a box that shows them still', async (t) => {
  const page = openPage(t);
  await page.open();
  const beside = openPage(t, { after: page });
  await beside.open();
  const seen = [];
  for (const act of /** @type {const} */ (['send', 'setAside'])) {
    page.box.type('Run the tests');
    beside.leave();
    await beside.open();
    const shown = beside.shown().text;
    for (const tab of [page, beside]) tab.box[act]();
    await settled();
    seen.push([shown, page.told(), beside.shown().text]);
    await page.viewer.next(act === 'send' ? 'POST /api/send' : 'POST /api/later').answer(act === 'send' ? taken : []);
  }

  assert.deepEqual(seen, [['Run the tests', ['POST /api/send'], ''], ['Run the tests', ['POST /api/later'], '']]);
});

test('Where the browser has no more room a prompt that cannot go now stays in the box', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  page.box.type('Keep this');
  hasNoMoreRoom(t);

  await page.send();

  assert.deepEqual([page.shown().text, page.shown().waiting, page.draft()], ['Keep this', [], 'Keep this']);
  assert.equal(page.shown().notice?.text, 'This browser has no room to keep the prompt until it goes: it stays in the box.');
});

test('Where the browser has no more room a prompt on its way is kept with the box until it is there, whatever else waits here, or other words are in the box', async (t) => {
  const page = openPage(t);
  await page.open();
  await page.write('Run the tests');
  await page.viewer.next('POST /api/send').fail();
  hasNoMoreRoom(t);
  page.box.takeWaiting(page.shown().waiting[0]?.id ?? '');
  await page.viewer.next('POST /api/send/back').fail();

  await page.write('Then commit');
  const kept = [page.draft()];
  await page.viewer.next('POST /api/send').answer(taken);
  kept.push(page.draft());
  await page.write('And push');
  page.box.type('Go on');
  kept.push(page.draft());

  assert.deepEqual([kept, page.inFeed], [['Then commit', '', 'Go on'], ['Then commit']]);
  assert.deepEqual(wordsOf(page.shown().waiting), ['Run the tests']);
});

test('Words are kept with the page where the browser keeps none, and go from there', async (t) => {
  const storage = Object.getPrototypeOf(window.localStorage);
  for (const name of ['getItem', 'setItem', 'removeItem']) {
    t.mock.method(storage, name, () => {
      throw new Error('storage refused');
    });
  }
  const page = openPage(t);
  await page.open(outOfReach);
  await page.write('Run the tests');
  page.box.type('Then commit');

  page.leave();
  await page.open(outOfReach);
  const kept = [page.shown().text, wordsOf(page.shown().waiting)];
  page.leave();
  page.boxes.sendWaiting();
  await page.viewer.next('GET /api/live').answer(idle);
  await settled();

  assert.deepEqual(kept, ['Then commit', ['Run the tests']]);
  assert.equal(page.viewer.next('POST /api/send').body.text, 'Run the tests');
});

test('What another tab of the browser wrote in the box, or sent from it, is so here once the session is opened again', async (t) => {
  const page = openPage(t);
  await page.open();
  page.leave();
  const elsewhere = openPage(t, { after: page });
  await elsewhere.open();

  elsewhere.box.type('Run the tests');
  await page.open();
  const written = page.shown().text;
  page.leave();
  await elsewhere.send();
  await page.open();

  assert.deepEqual([written, page.shown().text], ['Run the tests', '']);
});

test('What another tab has waiting is shown once the terminal is looked at, or the session opened; the same list, it is not drawn anew', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);
  const elsewhere = openPage(t, { after: page });
  await elsewhere.open(outOfReach);
  await elsewhere.write('Run the tests');

  await page.isLookedAt(outOfReach);
  const looked = page.shown().waiting;
  await page.isLookedAt(outOfReach);
  const isTheSame = page.shown().waiting === looked;
  page.leave();
  await elsewhere.write('Then commit');
  page.show();

  assert.deepEqual([wordsOf(looked), isTheSame, wordsOf(page.shown().waiting)], [['Run the tests'], true, ['Run the tests', 'Then commit']]);
});
