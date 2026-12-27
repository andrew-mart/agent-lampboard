import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, prompt, session } from '../test-support/memory-viewer.js';
import { checkout, icons, questions } from '../test-support/sessions.js';

const knows = { sessions: [checkout, icons], herdr: { shop: { tests: { session: checkout }, icons: { session: icons }, server: {} } } };

test('On a phone the list has the screen until a session is chosen, and again once it is gone back to', async (t) => {
  const page = await openPage(t, knows, { device: 'phone' });
  const opened = page.view();

  await page.open(checkout);
  const chosen = page.view();
  await page.back();

  assert.deepEqual([opened, chosen, page.view()], ['list', 'session', 'list']);
});

test('On a phone the list slides in over a session, and away as another is chosen in it; Back finds it as it was left', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });

  await page.press('Sessions');
  const slidIn = page.drawer();
  await page.open(icons);
  const chosen = [page.title(), page.drawer()];
  await page.back();

  assert.equal(slidIn, 'sessions');
  assert.deepEqual([chosen, [page.title(), page.drawer()]], [[icons.title, undefined], [checkout.title, 'sessions']]);
});

test('On a phone a swipe over the feed goes to the tab beside, a session or a terminal, and no further than the last', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  const titles = [];

  for (const way of /** @type {const} */ (['left', 'left', 'left', 'right'])) {
    await page.swipe(way);
    titles.push(page.title());
  }

  assert.deepEqual(titles, [icons.title, 'shop · server', 'shop · server', icons.title]);
  assert.deepEqual(page.feed(), ['Draw the icons', 'Which size?']);
});

test('On a phone what is written in a session waits while a finger draws it aside: nothing holds the page up under it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  /** @type {readonly string[]} */
  let underFinger = [];

  await page.swipe('left', {
    async meanwhile() {
      await page.viewer.writes(checkout, answer('Fixed.'));
      underFinger = page.feed();
    },
  });
  await page.swipe('right');

  assert.deepEqual(underFinger, ['Why is it flaky?', 'It waits for a real clock.']);
  assert.deepEqual(page.feed(), ['Why is it flaky?', 'It waits for a real clock.', 'Fixed.']);
});

test('On a phone a long list shows its first part, the rest as asked for', async (t) => {
  const sessions = Array.from({ length: 200 }, (_, at) => session({ title: `Session ${at}`, cwd: '/home/ann/shop', minutesAgo: at }));
  const page = await openPage(t, { sessions }, { device: 'phone' });
  const first = page.list().length;

  await page.press('Show 50 more sessions');

  assert.deepEqual([first, page.list().length], [150, 200]);
});

test('On a phone a search in a list drawn further starts from its first part again', async (t) => {
  const sessions = Array.from({ length: 200 }, (_, at) => session({ title: `Session ${at}`, cwd: '/home/ann/shop', minutesAgo: at }));
  const page = await openPage(t, { sessions }, { device: 'phone' });
  await page.press('Show 50 more sessions');
  const further = page.list().length;

  await page.press("Search the sessions by title, folder or the start of a session's id");
  await page.type('session');

  assert.deepEqual([further, page.list().length], [200, 150]);
});

test('On a phone the list gone back to marks the session that stays open behind it', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] }, { device: 'phone' });
  const marked = () => page.texts('.session-item.selected .session-title');
  const before = marked();
  await page.open(checkout);

  await page.back();

  assert.deepEqual([page.view(), before, marked()], ['list', [], [checkout.title]]);
});

test('On a phone the feeds of the tabs beside are put together ahead of a swipe that brings one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  const feedsAsked = () => page.viewer.asked('POST /api/feeds/watch').map(({ body }) => body.session);
  await page.passes(2000);
  const ahead = feedsAsked();

  await page.swipe('left');

  assert.deepEqual([ahead, page.title(), feedsAsked()], [[checkout.id, icons.id], icons.title, [checkout.id, icons.id]]);
});

test('On a phone a swipe from the left edge slides the list in, one from the right edge the outline', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });

  await page.swipe('right', { from: 'edge' });
  const fromLeft = page.drawer();
  await page.open(icons);
  const chosen = page.drawer();
  await page.swipe('left', { from: 'edge' });

  assert.deepEqual([fromLeft, chosen, page.drawer()], ['sessions', undefined, 'outline']);
});

test('On a phone nothing slides in over the list: it has the screen, the session it was gone back to from behind it', async (t) => {
  const page = await openPage(t, knows, { device: 'phone' });
  await page.open(checkout);
  await page.back();

  await page.swipe('right', { from: 'edge' });

  assert.deepEqual([page.view(), page.drawer()], ['list', undefined]);
});

test('A swipe from an edge of a wide screen slides nothing in', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.swipe('right', { from: 'edge' });
  const fromLeft = page.drawer();
  await page.swipe('left', { from: 'edge' });

  assert.deepEqual([fromLeft, page.drawer()], [undefined, undefined]);
});

test('On a phone the outline swiped from the right edge again gives way to the document the side panel showed last', async (t) => {
  const files = { '/home/ann/shop/notes.md': 'Freeze on Friday' };
  const linked = session({ title: 'Plan the release', cwd: '/home/ann/shop', minutesAgo: 1, said: [answer('See /home/ann/shop/notes.md')] });
  const page = await openPage(t, { sessions: [linked], files }, { at: `#/${linked.id}`, device: 'phone' });
  await page.press('/home/ann/shop/notes.md');
  await page.pullDown();
  const putAway = page.texts('.panel-name');

  await page.swipe('left', { from: 'edge' });
  const outline = [page.drawer(), page.texts('.panel-name')];
  await page.swipe('left', { from: 'edge' });

  assert.deepEqual([putAway, outline], [[], ['outline', []]]);
  assert.deepEqual([page.drawer(), page.texts('.panel-name')], [undefined, ['notes.md']]);
});

test('On a phone the outline swiped from the right edge again goes though the document is under it already, and at once though that is a note still to be read', async (t) => {
  const release = { name: 'Release', folder: '/home/ann/shop', notes: ['Freeze on Friday'], pins: ['/home/ann/shop/CHANGELOG.md'] };
  const page = await openPage(t, { ...knows, desks: [release], files: { '/home/ann/shop/CHANGELOG.md': 'Faster checkout.' } }, { at: `#/${checkout.id}`, device: 'phone' });
  /** The drawer there is after a swipe from the edge, and after the next. */
  const swipeTwice = async () => {
    await page.swipe('left', { from: 'edge' });
    const once = page.drawer();
    await page.swipe('left', { from: 'edge' });
    return [once, page.drawer()];
  };

  await page.press('Outline');
  await page.press('CHANGELOG.md', { in: '.outline' });
  const overTheDocument = await swipeTwice();
  await page.press('Outline');
  await page.press('Freeze on Friday', { in: '.outline' });
  page.viewer.hold('GET /api/notes');
  await page.reload();
  const overNothingYet = [...(await swipeTwice()), ...page.texts('.panel-name')];
  await page.viewer.release('GET /api/notes');

  assert.deepEqual([overTheDocument, overNothingYet], [['outline', undefined], ['outline', undefined]]);
  assert.deepEqual([page.drawer(), page.texts('.panel-name')], [undefined, ['Freeze on Friday']]);
});

test('On a phone the session shown chosen in the list again shows, the list gone', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  await page.press('Sessions');
  await page.press('Every session, latest first');

  await page.press(checkout.title, { in: '.sidebar' });

  assert.deepEqual([page.drawer(), page.title()], [undefined, checkout.title]);
});

test('On a phone a conversation chosen in the history shows, the history gone', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  await page.press("The tab's conversations, and the tabs closed");
  await page.press('Search the history');
  await page.type('icons');

  await page.press(icons.title, { in: '.history' });

  assert.deepEqual([page.title(), page.texts('.panel-name')], [icons.title, []]);
});

test('On a phone a drawer goes back by a swipe toward its side, and the side panel pulled down is put away', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  await page.press('Sessions');
  await page.swipe('left');
  const [drawer, title] = [page.drawer(), page.title()];
  await page.press("The tab's conversations, and the tabs closed");
  const opened = page.texts('.panel-name');

  await page.pullDown();

  assert.deepEqual([drawer, title], [undefined, checkout.title]);
  assert.deepEqual([opened, page.texts('.panel-name')], [['History'], []]);
});

test('On a phone with the lists narrowed to a folder neither the tabs opened lately nor a swipe bring one from outside it', async (t) => {
  const elsewhere = { ...icons, cwd: '/home/ann/site' };
  const tabs = { tests: { session: checkout }, icons: { session: elsewhere } };
  const page = await openPage(t, { sessions: [checkout, elsewhere], herdr: { shop: tabs } }, { at: `#/${elsewhere.id}`, device: 'phone', kept: { localStorage: { 'viewer.folderFilter': '/home/ann/shop' } } });
  await page.open(checkout);

  await page.press('Recent tabs');
  const recent = page.texts('.tab-switcher-item .herdr-tab-title');
  await page.press(checkout.title, { in: '.tab-switcher-list' });
  await page.swipe('left');

  assert.deepEqual([recent, page.title()], [[checkout.title], checkout.title]);
});

test('On a phone the tabs opened lately slide up from the grip under the box, and the one chosen opens', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  await page.open(icons);

  await page.press('Recent tabs');
  const recent = page.texts('.tab-switcher-item .herdr-tab-title');
  await page.press(checkout.title, { in: '.tab-switcher-list' });

  assert.deepEqual([recent, page.title()], [[icons.title, checkout.title], checkout.title]);
});

test('On a phone a prompt chosen in the outline shows in the feed, the outline gone', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  await page.press('Outline');

  await page.press('Why is it flaky?');

  assert.deepEqual([page.drawer(), page.texts('.flash .bubble-text')], [undefined, ['Why is it flaky?']]);
});

// More of a session comes once its reader is near the top of what is shown: on the way to a prompt it would stop the feed there
for (const { which, chosen, asked } of [
  { which: 'near the top of what is shown', chosen: 'Question 41', asked: [20, 800] },
  { which: 'at the top of what is shown', chosen: 'Question 40', asked: [20, 800] },
  { which: 'of the part before what is shown', chosen: 'Question 1', asked: [20, 820] },
]) {
  test(`On a phone the feed goes all the way to a prompt chosen in the outline ${which}, and more of the session comes then`, async (t) => {
    const said = Array.from({ length: 60 }, (_, at) => prompt(`Question ${at}`));
    const long = session({ title: 'Ask on and on', cwd: '/home/ann/shop', minutesAgo: 1, said });
    const page = await openPage(t, { sessions: [long] }, { at: `#/${long.id}`, device: 'phone' });
    await page.press('Outline');

    await page.press(chosen, { in: '.outline' });

    assert.equal(page.inSight().at(0), chosen);
    assert.deepEqual(page.viewer.asked('POST /api/feeds/watch').map(({ body }) => body.tail), asked);
  });
}

// The browser says no more of a feed that stands at its top: what was not asked for by then never would be
for (const { which, chosen } of [
  { which: 'far below', chosen: 'Question 50' },
  { which: 'right under that', chosen: 'Question 41' },
]) {
  test(`On a phone a feed drawn up to its top, while it was on its way to a prompt ${which}, brings the rest of the session`, async (t) => {
    const said = Array.from({ length: 60 }, (_, at) => prompt(`Question ${at}`));
    const long = session({ title: 'Ask on and on', cwd: '/home/ann/shop', minutesAgo: 1, said });
    const page = await openPage(t, { sessions: [long] }, { at: `#/${long.id}`, device: 'phone' });
    await page.press('Outline');

    const goes = page.press(chosen, { in: '.outline' });
    await page.scrollTo('Question 40');
    await goes;
    await page.passes(5000);

    assert.deepEqual(page.viewer.asked('POST /api/feeds/watch').map(({ body }) => body.tail), [20, 800]);
  });
}

test('On a phone a session left on the way to a prompt asks for no more of itself out of sight', async (t) => {
  const said = Array.from({ length: 60 }, (_, at) => prompt(`Question ${at}`));
  const long = session({ title: 'Ask on and on', cwd: '/home/ann/shop', minutesAgo: 1, said });
  const page = await openPage(t, { sessions: [long, icons, checkout] }, { at: `#/${long.id}`, device: 'phone' });
  await page.press('Outline');

  const goes = page.press('Question 50', { in: '.outline' });
  // the one left last stays laid out beside the one shown
  for (const other of [icons, checkout]) await page.open(other);
  await goes;
  await page.passes(5000);

  assert.deepEqual(page.viewer.asked('POST /api/feeds/watch').filter(({ body }) => body.session === long.id).map(({ body }) => body.tail), [20]);
});

test('On a phone what is opened from the outline beside the feed shows, the outline gone', async (t) => {
  const release = { name: 'Release', folder: '/home/ann/shop', notes: ['Freeze on Friday'], pins: ['/home/ann/shop/CHANGELOG.md', '/home/ann/shop/src/'] };
  const files = { '/home/ann/shop/CHANGELOG.md': 'Faster checkout.', '/home/ann/shop/src/clock.ts': '' };
  const page = await openPage(t, { ...knows, desks: [release], files }, { at: `#/${checkout.id}`, device: 'phone' });
  const shown = [];

  for (const name of ['Freeze on Friday', 'CHANGELOG.md', 'src', "The notes' changes"]) {
    await page.press('Outline');
    await page.press(name, { in: '.outline' });
    shown.push([page.texts('.panel-name').join(), page.drawer()]);
    await page.key('Escape');
  }

  assert.deepEqual(shown, [['Freeze on Friday', undefined], ['CHANGELOG.md', undefined], ['Files', undefined], ['Notes history', undefined]]);
});

for (const device of /** @type {const} */ (['phone', 'computer'])) {
  test(`On a ${device} the page ${device === 'phone' ? 'keeps its scale' : 'is zoomed'} as two fingers are drawn over it`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}`, device });

    assert.equal(page.pinch(), device === 'computer');
  });
}

test('In the home-screen app of a phone a session takes the place of the one before, none left to go back to', async (t) => {
  const page = await openPage(t, knows, { device: 'home-screen app' });
  await page.open(checkout);
  await page.open(icons);

  await page.back();

  assert.equal(page.title(), icons.title);
});

/**
 * A page away, its stream gone dead meanwhile, and the last message of its feed: while it is away, once it is back.
 * @param {Awaited<ReturnType<typeof openPage>>} page @param {{ awayMs: number }} how
 */
async function lastMessages(page, { awayMs }) {
  await page.goesOutOfSight();
  page.viewer.dropsStreams();
  await page.viewer.writes(checkout, answer('Fixed.'));
  await page.passes(awayMs);
  const away = page.feed().at(-1);
  await page.comesIntoSight();
  await page.passes(2000);
  return [away, page.feed().at(-1)];
}

test('On a phone a page come back to after a while shows what it missed, though its stream went dead unnoticed', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });

  assert.deepEqual(await lastMessages(page, { awayMs: 60_000 }), ['It waits for a real clock.', 'Fixed.']);
});

test('The home-screen app come back to after a moment asks whether its stream still delivers, and shows what it missed', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'home-screen app' });

  assert.deepEqual(await lastMessages(page, { awayMs: 5000 }), ['It waits for a real clock.', 'Fixed.']);
});

for (const { how, event } of [
  { how: 'back on the line', event: { type: 'online' } },
  { how: 'taken from the pages the phone had put by', event: { type: 'pageshow', persisted: true } },
]) {
  test(`The home-screen app ${how} asks whether its stream still delivers, and shows what it missed`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'home-screen app' });
    page.viewer.dropsStreams();
    await page.viewer.writes(checkout, answer('Fixed.'));
    const before = page.feed().at(-1);

    await page.hears(event);
    await page.passes(2000);

    assert.deepEqual([before, page.feed().at(-1)], ['It waits for a real clock.', 'Fixed.']);
  });
}

test('In the home-screen app a session the phone let go of opens at the message it was read at', async (t) => {
  const page = await openPage(t, { sessions: [questions] }, { at: `#/${questions.id}`, device: 'home-screen app' });
  await page.scrollTo('Question 3');

  await page.goesOutOfSight();
  await page.reload();

  assert.deepEqual(page.inSight(), ['Question 3', 'Question 4', 'Question 5']);
});
