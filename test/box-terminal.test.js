import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busy, eachInItsOwnBrowser, ended, idle, openPage, outOfReach, refused, settled, taken } from '../test-support/prompt-box.js';

/** What an agent asks in its terminal. */
const dialog = { id: 'proceed', lines: ['Do you want to proceed?'], options: [{ number: '1', label: 'Yes', current: true }], ways: [] };
/** Its Yes. @type {import('../public/model/dialog.js').DialogAnswer} */
const yes = { dialog: 'proceed', pressed: { option: 0 }, words: '' };

eachInItsOwnBrowser();

/** What is said of each command by what the viewer answers: in which tone, and a word of it. */
const outcomes = /** @type {const} */ ([
  ['stop', 'POST /api/interrupt', taken, 'ok', /will stop/],
  ['stop', 'POST /api/interrupt', refused, 'error', /no longer running\.$/],
  ['stop', 'POST /api/interrupt', outOfReach, 'error', /did not answer/],
  ['clearTerminal', 'POST /api/input/clear', { ok: true, cleared: true }, 'ok', /cleared/],
  ['clearTerminal', 'POST /api/input/clear', refused, 'error', /no longer running\.$/],
  ['clearTerminal', 'POST /api/input/clear', outOfReach, 'error', /not confirm/],
  ['takeBackQueue', 'POST /api/queue/back', { ok: false, error: 'empty' }, 'error', /Nothing waits/],
  ['takeBackQueue', 'POST /api/queue/back', outOfReach, 'error', /did not answer/],
  ['reopen', 'POST /api/herdr/reopenSession', { ok: true, target: '#/s1' }, 'ok', /resuming/],
  ['reopen', 'POST /api/herdr/reopenSession', { ok: false, error: 'failed' }, 'error', /did not open/],
  ['reopen', 'POST /api/herdr/reopenSession', outOfReach, 'error', /did not answer/],
  ['resumeIn', 'POST /api/send', taken, 'ok', /goes back/],
  ['resumeIn', 'POST /api/send', refused, 'error', /did not take/],
]);
for (const [command, request, answer, tone, words] of outcomes) {
  test(`${command}: what came of it is said, the viewer having answered ${JSON.stringify(answer)}`, async (t) => {
    const page = openPage(t);
    await page.open(busy);

    page.box[command]('s2');
    const isSaid = page.shown().notice !== undefined;
    await page.viewer.next(request).answer(answer);

    const { notice } = page.shown();
    assert.equal(notice?.tone, tone);
    assert.match(notice?.text ?? '', words);
    // taken back is shown by the words, which come at once
    assert.equal(isSaid, command !== 'takeBackQueue', 'that it is under way is said');
  });
}

test('What comes of a command is said in the name of the agent whose session it is', async (t) => {
  const page = openPage(t, { agent: 'agy' });
  await page.open(busy);
  const said = () => page.shown().notice?.text ?? '';

  page.box.stop();
  await page.viewer.next('POST /api/interrupt').answer({ ...taken, prompt: 'Run the tests' });
  const stopped = said();
  page.box.type('/btw Which clock?');
  page.box.send();
  await page.viewer.next('POST /api/btw').answer({ ok: false, error: 'screen-unreadable' });
  const askedAside = said();
  page.box.reopen();
  await page.viewer.next('POST /api/herdr/reopenSession').answer({ ok: true, target: '#/s1' });

  assert.match(stopped, /before agy started on it/);
  assert.match(askedAside, /^Antigravity CLI shows a menu/);
  assert.match(said(), /Antigravity CLI is resuming/);
});

test('One thing at a time is done in the terminal: none while a prompt goes, or a side question is answered, or another is done', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  /** What is asked of the terminal, all of it tried. */
  const all = async () => {
    page.box.takeBackQueue();
    page.box.clearTerminal();
    page.box.sendQueue();
    await page.box.typeCommand('/model');
    return page.told();
  };
  const seen = [];

  await page.write('Run the tests');
  const prompt = page.viewer.next('POST /api/send');
  seen.push(await all());
  await prompt.answer(taken);
  page.box.clearTerminal();
  const clearing = page.viewer.next('POST /api/input/clear');
  seen.push(await all());
  await clearing.answer({ ok: true, cleared: true });
  await page.write('/btw Which clock?');
  page.viewer.next('POST /api/btw');
  page.box.takeBackQueue();
  page.box.clearTerminal();
  page.box.sendQueue();
  seen.push([await page.box.typeCommand('/model'), page.told()]);

  assert.deepEqual(seen, [[], [], [false, []]]);
});

test('Stop is told to the terminal once, though pressed again before it is answered, and not while nothing runs', async (t) => {
  const page = openPage(t);
  await page.open(busy);

  const pressed = [page.box.stop(), page.box.stop()];
  const whileStopping = [page.shown().isStopping, page.shown().notice?.text];
  await page.viewer.next('POST /api/interrupt').answer(taken);
  await page.viewer.next('GET /api/live').answer(idle);
  pressed.push(page.box.stop());

  assert.deepEqual([pressed, whileStopping], [[true, false, false], [true, 'Stopping…']]);
  assert.deepEqual([page.told(), page.shown().isStopping], [[], false]);
});

test('The last prompt queued is taken back from Codex, which is told which it is; from agy all of them', async (t) => {
  const queued = ['Then commit', 'Then push'];
  const seen = [];

  for (const agent of /** @type {const} */ (['codex', 'agy'])) {
    const page = openPage(t, { agent });
    await page.open({ ...busy, queued });
    page.box.say('Not stopped', 'error');
    page.box.takeBackQueue();
    const request = page.viewer.next('POST /api/queue/back');
    await request.answer({ ok: true, text: 'Then push' });
    seen.push([request.body.shown, page.shown().queued, page.shown().text, page.shown().notice]);
  }

  assert.deepEqual(seen, [
    ['Then push', ['Then commit'], 'Then push', undefined],
    [undefined, [], 'Then push', undefined],
  ]);
});

test('Nothing is taken back from Codex when nothing is queued', async (t) => {
  const page = openPage(t, { agent: 'codex' });
  await page.open(busy);

  page.box.takeBackQueue();

  assert.deepEqual(page.told(), []);
});

test('The menu of models is opened by a prompt that is counted for no phrase, the box held till it shows; refused, it is told why', async (t) => {
  const page = openPage(t);
  await page.open({ ...idle, dialog });
  const opening = page.box.typeCommand('/model');
  const request = page.viewer.next('POST /api/send');
  const held = page.shown().isDriving;
  await request.answer(taken);
  await page.viewer.next('GET /api/live').answer({ ...idle, dialog });
  const isOpen = await opening;
  const freed = page.shown().isDriving;

  const again = page.box.typeCommand('/model');
  await page.viewer.next('POST /api/send').answer(refused);

  assert.deepEqual([request.body.text, request.body.phrase, held, isOpen, freed], ['/model', false, true, true, false]);
  assert.deepEqual([await again, page.shown().isDriving], [false, false]);
  assert.match(page.shown().notice?.text ?? '', /no longer running/);
});

test('The menu of models is not asked for out of the reach of the viewer', async (t) => {
  const page = openPage(t);
  await page.open(outOfReach);

  assert.deepEqual([await page.box.typeCommand('/model'), page.told()], [false, []]);
});

test('An answer to the agent goes with the question it is for, what comes of it is told to who gave it, and the terminal is looked at again', async (t) => {
  const page = openPage(t);
  await page.open({ ...idle, dialog });

  const reply = page.box.answerDialog(yes);
  const request = page.viewer.next('POST /api/dialog');
  await request.answer({ ok: false, error: 'no-dialog' });
  await page.passes(400);
  await page.viewer.next('GET /api/live').answer(idle);

  assert.deepEqual([request.body.dialog, request.body.pressed, request.body.words], [yes.dialog, yes.pressed, yes.words]);
  assert.deepEqual(await reply, { ok: false, error: 'no-dialog' });
  assert.equal(page.shown().can.type, true, 'the question is no longer there');
});

for (const command of /** @type {const} */ (['reopen', 'resumeIn'])) {
  test(`${command}: the session is looked at as its agent starts, at once and a few times over the seconds that takes`, async (t) => {
    const page = openPage(t);
    await page.open(ended);
    page.box[command]('s2');
    const whileOpening = [page.shown().isReopening, page.shown().notice !== undefined];
    const [request] = page.told();
    await page.viewer.next(request ?? '').answer({ ...taken, target: '#/s1' });

    for (const [ms, live] of /** @type {const} */ ([[0, ended], [2000, ended], [3000, idle]])) {
      await page.passes(ms);
      await page.viewer.next('GET /api/live').answer(live);
    }

    assert.deepEqual([whileOpening, page.shown().isReopening, page.shown().can.type], [[true, true], false, true]);
  });
}

test('A request lost in the terminal frees the box after a while; words that it brings after all are in it', async (t) => {
  const page = openPage(t);
  await page.open(busy);
  page.box.takeBackQueue();
  const request = page.viewer.next('POST /api/queue/back');
  const held = page.shown().can.drive;

  await page.passes(30_000);
  const freed = [page.shown().can.drive, page.shown().notice?.tone];
  await request.answer({ ok: true, text: 'Then commit' });

  assert.deepEqual([held, freed, page.shown().text], [false, [true, 'error'], 'Then commit']);
});

test('An answer to the agent that is lost under way is told as one that did not come there; a message it puts back comes all the same', async (t) => {
  const page = openPage(t);
  await page.open({ ...idle, dialog });
  const reply = page.box.answerDialog(yes);
  const request = page.viewer.next('POST /api/dialog');

  await page.passes(30_000);
  const said = await Promise.race([reply, settled().then(() => 'nothing yet')]);
  await request.answer({ ok: true, prompt: 'Why is it flaky?' });

  assert.deepEqual(said, { ok: false, error: 'send-failed' });
  assert.equal(page.shown().text, 'Why is it flaky?');
});

