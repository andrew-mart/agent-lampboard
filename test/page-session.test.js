import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, askedAtOnce, prompt, session } from '../test-support/memory-viewer.js';
import { checkout, icons, questions } from '../test-support/sessions.js';

test('A session chosen in the list shows what was said in it, under its title, at an address of its own', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  const before = page.texts('.main');

  await page.open(icons);

  assert.deepEqual(before, ['Pick a session on the left']);
  assert.deepEqual([page.title(), page.address()], [icons.title, `#/${icons.id}`]);
  assert.deepEqual(page.feed(), ['Draw the icons', 'Which size?']);
  assert.deepEqual(page.texts('.session-item.selected .session-title'), [icons.title]);
});

test('A session opened after another stands in its place alone', async (t) => {
  const herdr = { shop: { tests: { session: checkout } }, site: { icons: { session: icons } } };
  const page = await openPage(t, { sessions: [checkout, icons], herdr }, { at: `#/${checkout.id}` });

  await page.open(icons);

  assert.deepEqual(page.parts(), ['feed', 'box', 'outline']);
  assert.deepEqual(page.texts('.outline-item.prompt .outline-label'), ['Draw the icons']);
});

test('The page opens on the session its address names, and Back returns to the one shown before', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] }, { at: `#/${icons.id}` });
  const opened = page.title();
  await page.open(checkout);
  const next = page.title();

  await page.back();

  assert.deepEqual([opened, next, page.title()], [icons.title, checkout.title, icons.title]);
});

test('Following the active session the page goes to the one written to last, at once and from then on, a reload between', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] }, { at: `#/${icons.id}` });
  await page.press('Options of the list');
  await page.press('Follow the active session');
  const titles = [page.title()];

  await page.viewer.writes(icons, answer('Drawn.'));
  titles.push(page.title());
  await page.reload();
  await page.viewer.writes(checkout, answer('Fixed.'));
  titles.push(page.title());

  assert.deepEqual(titles, [checkout.title, icons.title, checkout.title]);
});

test('Following goes to a session a program drives as soon as such are listed', async (t) => {
  const driven = session({ title: 'Nightly triage', cwd: '/home/ann/shop', minutesAgo: 1, kind: 'sdk' });
  const page = await openPage(t, { sessions: [checkout, icons, driven] }, { at: `#/${icons.id}` });
  await page.press('Options of the list');
  await page.press('Follow the active session');
  const followed = page.title();

  await page.press('Show SDK sessions');

  assert.deepEqual([followed, page.title()], [checkout.title, driven.title]);
});

test('A session gone to by following leaves the cursor out of its box: what is typed was meant for the one before', async (t) => {
  const herdr = { shop: { tests: { session: checkout } }, site: { icons: { session: icons } } };
  const page = await openPage(t, { sessions: [checkout, icons], herdr }, { at: `#/${checkout.id}` });
  const opened = page.cursor();
  await page.press('Every session, latest first');
  await page.press('Options of the list');
  await page.press('Follow the active session');
  await page.press('Prompt for Claude');

  await page.viewer.writes(icons, answer('Drawn.'));
  const followed = [page.title(), page.cursor()];
  await page.open(checkout);
  await page.open(icons);

  assert.deepEqual([opened, followed], ['Prompt for Claude', [icons.title, undefined]]);
  assert.deepEqual([page.title(), page.cursor()], [icons.title, 'Prompt for Claude'], 'gone to by its reader');
});

test('A session left goes on out of sight: come back to, it shows at once with what was said meanwhile', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  await page.open(checkout);
  await page.open(icons);
  await page.viewer.writes(checkout, prompt('Then use a fake one'), answer('Done.'));
  const whileAway = page.feed();
  const feedsAsked = page.viewer.asked('POST /api/feeds/watch').length;

  await page.open(checkout);

  assert.deepEqual(whileAway, ['Draw the icons', 'Which size?']);
  assert.deepEqual(page.feed(), ['Why is it flaky?', 'It waits for a real clock.', 'Then use a fake one', 'Done.']);
  assert.equal(page.viewer.asked('POST /api/feeds/watch').length, feedsAsked, 'its feed was asked for anew');
});

test('A session come back to stands at the message its reader left it at, or at its end if it was left there', async (t) => {
  const page = await openPage(t, { sessions: [questions, icons] }, { at: `#/${questions.id}` });
  const inSight = [page.inSight()];
  /** The session left and come back to, one more prompt in it. @param {string} text */
  const comeBack = async (text) => {
    await page.open(icons);
    await page.viewer.writes(questions, prompt(text));
    await page.open(questions);
    inSight.push(page.inSight());
  };

  await comeBack('Question 9');
  await page.scrollTo('Question 3');
  await comeBack('Question 10');

  assert.deepEqual(inSight, [
    ['Question 6', 'Question 7', 'Question 8'],
    ['Question 7', 'Question 8', 'Question 9'],
    ['Question 3', 'Question 4', 'Question 5'],
  ]);
});

test('Shown at full width, a conversation stays at the message its reader is at', async (t) => {
  const page = await openPage(t, { sessions: [questions] }, { at: `#/${questions.id}` });
  await page.scrollTo('Question 1');
  const before = page.inSight();

  await page.press('Show the conversation at full width');

  assert.deepEqual([before.at(0), page.inSight().at(0)], ['Question 1', 'Question 1']);
  assert.ok(page.inSight().length > before.length, 'no more of it in sight');
});

test('A session read before can be read with the viewer out of reach, the page opened anew', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  await page.open(checkout);
  await page.viewer.leaves();

  await page.reload();
  const read = [page.title(), page.feed(), page.texts('.offline-notice')];
  await page.open(icons);

  assert.deepEqual(read, [checkout.title, ['Why is it flaky?', 'It waits for a real clock.'], ['Offline · reading saved copies']]);
  assert.match(page.texts('.loading').join(), /not saved to read offline/);
});

test('The session of the address shows at once from the copy the browser saved, before the viewer answers anything', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] }, { at: `#/${checkout.id}` });
  for (const request of askedAtOnce) page.viewer.hold(request);

  await page.reload();

  assert.deepEqual([page.title(), page.feed()], [checkout.title, ['Why is it flaky?', 'It waits for a real clock.']]);
});

test('A session whose feed had no stream at the viewer to go over shows all the same, soon after', async (t) => {
  const page = await openPage(t, { sessions: [checkout] });
  page.viewer.answers('POST /api/feeds/watch', { ok: false, error: 'no-stream' }, { status: 404, times: 1 });

  await page.open(checkout);
  const refused = page.feed();
  await page.passes(2000);

  assert.deepEqual([refused, page.feed()], [[], ['Why is it flaky?', 'It waits for a real clock.']]);
});

// A phone loses requests under way as its browser is put away: such a one neither ends nor fails
test('A session whose feed was asked for in vain, the request lost under way, shows once it is asked for again, over the same stream', async (t) => {
  const page = await openPage(t, { sessions: [checkout] });
  page.viewer.answers('POST /api/feeds/watch', undefined, { times: 1 });
  page.viewer.hold('POST /api/feeds/watch', { times: 1 });

  await page.open(checkout);
  const lost = page.feed();
  await page.passes(25_000);

  assert.deepEqual([lost, page.feed()], [[], ['Why is it flaky?', 'It waits for a real clock.']]);
  assert.deepEqual([page.viewer.asked('GET /api/feeds').length, page.viewer.waitedFor()], [1, []]);
});

test('Sessions worked on lately can be read out of reach though never opened', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  await page.passes(30_000);
  await page.viewer.writes(checkout, answer('Fixed.'));
  await page.viewer.leaves();

  await page.open(icons);

  assert.deepEqual(page.feed(), ['Draw the icons', 'Which size?']);
});

test('A session open, and one left that goes on out of sight, save their own copies: they are asked for no second time', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] }, { at: `#/${icons.id}` });
  await page.open(checkout);
  await page.passes(30_000);

  await page.viewer.writes(checkout, answer('Fixed.'));
  await page.passes(60_000);
  await page.viewer.writes(icons, answer('Drawn.'));

  assert.deepEqual(page.viewer.asked('POST /api/feeds/watch').map(({ body }) => body.session), [icons.id, checkout.id]);
});

test('A session goes on with what was written meanwhile soon after the viewer is back, a proxy having answered for it', async (t) => {
  const page = await openPage(t, { sessions: [checkout] }, { at: `#/${checkout.id}` });
  await page.viewer.leaves({ isBehindProxy: true });
  await page.passes(60_000);
  await page.viewer.writes(checkout, answer('Fixed.'));
  const away = page.feed();

  await page.viewer.comesBack();
  await page.passes(5000);

  assert.deepEqual([away, page.feed()], [['Why is it flaky?', 'It waits for a real clock.'], ['Why is it flaky?', 'It waits for a real clock.', 'Fixed.']]);
});

test('A session rewound to a prompt goes on from before it, the prompt back in the box; Escape leaves it as it is', async (t) => {
  const said = [prompt('Why is it flaky?'), answer('It waits for a real clock.'), prompt('Then use a fake one'), answer('Done.')];
  const fixed = session({ title: 'Fix the test', cwd: '/home/ann/shop', minutesAgo: 5, said });
  const page = await openPage(t, { sessions: [fixed], herdr: { shop: { tests: { session: fixed } } } }, { at: `#/${fixed.id}` });
  /** The feed, the prompts in the outline, and the box. */
  const shows = () => [page.feed(), page.texts('.outline-item.prompt .outline-label'), page.box().text];
  const before = shows();

  await page.press('Rewind to before this message', { of: 'Then use a fake one' });
  // so that Enter, pressed too soon, restores nothing
  const atHand = page.texts('.rewind-dialog :focus');
  await page.key('Escape');
  const left = [...shows(), page.texts('.rewind-dialog')];
  await page.press('Rewind to before this message', { of: 'Then use a fake one' });
  const looks = page.viewer.asked('GET /api/live').length;
  await page.press('Restore conversation');

  assert.deepEqual([atHand, left], [['Never mind'], [...before, []]]);
  assert.deepEqual(shows(), [['Why is it flaky?', 'It waits for a real clock.'], ['Why is it flaky?'], 'Then use a fake one']);
  assert.match(page.texts('.composer-status').join(), /Rewound/);
  assert.equal(page.viewer.asked('GET /api/live').length, looks + 1, 'the box did not look at once what its terminal is at');
});

test('The session left longest ago is followed no longer once the page keeps no more, and asked for anew as it is come back to', async (t) => {
  const sessions = Array.from({ length: 22 }, (_, at) => session({ title: `Session ${at}`, cwd: '/home/ann/shop', minutesAgo: at, said: [answer(`Said in ${at}`)] }));
  const page = await openPage(t, { sessions });
  for (const one of sessions) await page.open(one);
  const feeds = (/** @type {'watch' | 'unwatch'} */ what) => page.viewer.asked(`POST /api/feeds/${what}`).length;
  const [first, second] = sessions;
  assert.ok(first && second);
  const followed = [feeds('watch') - feeds('unwatch')];
  const flagsAsked = page.viewer.asked('GET /api/bookmarks').length;
  await page.isComeBackTo();
  const goingOn = page.viewer.asked('GET /api/bookmarks').slice(flagsAsked).map(({ query }) => query.session);

  for (const one of [second, first]) {
    const before = feeds('watch');
    await page.open(one);
    followed.push(feeds('watch') - before);
  }

  assert.deepEqual(followed, [21, 0, 1], 'the one shown and twenty; the second goes on still, the first does not');
  assert.deepEqual(new Set(goingOn), new Set(sessions.slice(1).map(({ id }) => id)), 'whose flags are asked for as the page is come back to');
  assert.equal(document.querySelectorAll('.scroller').length, 21, 'feeds on the page');
  assert.deepEqual(page.feed(), ['Said in 0']);
});

test('Of a session left only the feed goes on: what stood around it is asked for no more', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] }, { at: `#/${checkout.id}` });
  await page.open(icons);
  /** How often the page has asked for what stands around each of the two. */
  const asked = () => [checkout, icons].map(({ id }) => {
    const requests = ['GET /api/live', 'GET /api/tasks', 'GET /api/branch', 'GET /api/desk', 'GET /api/notes', 'GET /api/pins'];
    return requests.flatMap(page.viewer.asked).filter(({ query }) => query.session === id).length;
  });
  const [left, shown] = asked();

  await page.passes(120_000);
  await page.isComeBackTo();

  const [leftSince, shownSince] = asked();
  assert.equal(leftSince, left);
  assert.ok(Number(shownSince) > Number(shown), 'nothing asked for the session shown either');
});
