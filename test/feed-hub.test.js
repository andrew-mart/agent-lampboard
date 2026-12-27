import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFeedHub } from '../public/view/feed-hub.js';

// of the page the hub needs whether it is in sight, and whether the network is there (retry.js)
Object.assign(globalThis, { window: new EventTarget(), document: Object.assign(new EventTarget(), { visibilityState: 'visible' }) });

/** The page's stream from the viewer, played by the test: it tells what the server sends. */
class FakeSource {
  static CLOSED = 2;
  readyState = 0;
  /** @param {string} url */
  constructor(url) {
    this.url = url;
    /** @type {Record<string, ((message: { data: string }) => void)[]>} */
    this.listeners = {};
  }
  /** @param {string} type @param {(message: { data: string }) => void} listener */
  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }
  /** @param {string} type @param {unknown} [data] */
  emit(type, data) {
    if (type === 'open') this.readyState = 1;
    for (const listener of this.listeners[type] ?? []) listener({ data: JSON.stringify(data ?? null) });
  }
  close() {
    this.readyState = FakeSource.CLOSED;
  }
}

/**
 * A hub over fake streams, the requests it makes recorded.
 * @param {{ answer?: (path: string) => string | undefined | Promise<string | undefined>, now?: () => number, current?: () => string | undefined }} [viewer]
 *   answer — why the viewer refuses a request, as it does nothing unless told; now — the page's clock
 */
function hubOf({ answer = () => undefined, now = () => 0, current } = {}) {
  /** The page brought back into sight, as the test tells. @type {(() => void)[]} */
  const backs = [];
  /** @type {(() => void)[]} */
  const hides = [];
  /** @type {FakeSource[]} */
  const sources = [];
  /** @type {{ path: string, body: Record<string, unknown> }[]} */
  const asked = [];
  const hub = createFeedHub({
    page: 'p1',
    ...(current ? { foreground: { session: current, timeoutMs: 1500 } } : {}),
    connect: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    post: async (path, body) => {
      asked.push({ path, body });
      return answer(path);
    },
    onBackInSight: (listener, hide) => {
      backs.push(listener);
      hides.push(hide);
    },
    now,
    silentMs: 25_000,
  });
  /** @type {string[]} */
  const heard = [];
  /**
   * A feed opened, what it hears recorded under its name.
   * @param {string} name @param {{ session: string, tail?: number }} wants @param {() => string | undefined} from
   */
  const feed = (name, wants, from = () => undefined) => {
    const opened = hub.open({ ...wants, from });
    for (const event of ['open', 'error', 'entries', 'cursor', 'reset', 'ready']) opened.on(event, (data) => heard.push(`${name} ${event} ${JSON.stringify(data)}`));
    return opened;
  };
  // not by a timer: a test may have the page's timers in its hands
  const settle = async () => {
    for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  const backInSight = () => {
    for (const listener of backs) listener();
  };
  return { hub, sources, asked, heard, feed, settle, backInSight, hide: () => hides.forEach((hide) => hide()) };
}

// Two sessions followed over one stream: each feed asked for with its own name and what it wants — the session, how
// much of it, the token of the copy it goes on from — and each hears its own events alone
test('feedHub_Should_FollowFeedsOverOneStream_EachHearingItsOwn', async () => {
  const page = hubOf();
  page.feed('a', { session: 's1', tail: 800 }, () => 't1');
  page.feed('b', { session: 's2' });
  const [source] = page.sources;
  assert.ok(source);

  source.emit('open');
  await page.settle();
  source.emit('entries', { feed: 'f1', data: [{ uuid: 'u1' }] });
  source.emit('cursor', { feed: 'f2', data: { token: 't9' } });

  assert.deepEqual(
    { sources: page.sources.map((one) => one.url), asked: page.asked, heard: page.heard },
    {
      sources: ['/api/feeds?page=p1'],
      asked: [
        { path: '/api/feeds/watch', body: { page: 'p1', feed: 'f1', session: 's1', tail: 800, from: 't1' } },
        { path: '/api/feeds/watch', body: { page: 'p1', feed: 'f2', session: 's2' } },
      ],
      heard: ['a open {"resumed":true}', 'b open {"resumed":false}', 'a entries [{"uuid":"u1"}]', 'b cursor {"token":"t9"}'],
    },
  );
});

// The request for it may have been given up, and be longer on its way than the word that lets go of it: the viewer follows it then
test('A feed closed is let go of, and once more as the viewer tells of it after that; nothing of it is heard', async () => {
  const page = hubOf();
  const a = page.feed('a', { session: 's1' });
  const [source] = page.sources;
  assert.ok(source);
  source.emit('open');
  await page.settle();
  const asked = () => page.asked.map((one) => `${one.path} ${one.body.feed}`);

  a.close();
  await page.settle();
  const closed = asked();
  for (const event of ['entries', 'cursor', 'ready']) source.emit(event, { feed: 'f1', data: null });
  await page.settle();

  assert.deepEqual([closed, asked().slice(closed.length)], [['/api/feeds/watch f1', '/api/feeds/unwatch f1'], ['/api/feeds/unwatch f1']]);
  assert.deepEqual(page.heard, ['a open {"resumed":false}']);
});

test('A feed the viewer tells of over a stream opened since is let go of at once, though it was being told so over the one before', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = hubOf({ answer: (path) => (path === '/api/feeds/unwatch' ? 'no-answer' : undefined) });
  const a = page.feed('a', { session: 's1' });
  const [source] = page.sources;
  assert.ok(source);
  source.emit('open');
  await page.settle();
  const letGo = () => page.asked.filter(({ path }) => path === '/api/feeds/unwatch').length;
  a.close();
  await page.settle();
  const before = letGo();

  source.emit('open');
  source.emit('entries', { feed: 'f1', data: [] });
  await page.settle();

  assert.deepEqual([before, letGo()], [1, 2]);
});

// The two requests go each by a way of its own. The viewer would go on for good with a feed asked for after it was let go of
test('A feed closed at once is let go of only when the viewer has heard that it was asked for', async () => {
  /** @type {(() => void)[]} */
  const waiting = [];
  const page = hubOf({ answer: () => new Promise((resolve) => void waiting.push(() => resolve(undefined))) });
  const paths = () => page.asked.map(({ path }) => path);
  const feed = page.feed('a', { session: 's1' });
  page.sources[0]?.emit('open');

  feed.close();
  await page.settle();
  const before = paths();
  waiting[0]?.();
  await page.settle();

  assert.deepEqual([before, paths()], [['/api/feeds/watch'], ['/api/feeds/watch', '/api/feeds/unwatch']]);
});

for (const { until, answers, isOpenedAgain, times } of [
  { until: 'the viewer has heard it', answers: ['no-answer', 'viewer-failed'], isOpenedAgain: false, times: 3 },
  { until: 'the stream is opened again, which goes on with none', answers: Array(9).fill('no-answer'), isOpenedAgain: true, times: 2 },
]) {
  test(`A feed let go of in vain is let go of again until ${until}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = hubOf({ answer: (path) => (path === '/api/feeds/unwatch' ? answers.shift() : undefined) });
    const feed = page.feed('a', { session: 's1' });
    page.sources[0]?.emit('open');

    feed.close();
    await page.settle();
    t.mock.timers.tick(2000);
    await page.settle();
    if (isOpenedAgain) page.sources[0]?.emit('open');
    for (const seconds of [4, 60]) {
      t.mock.timers.tick(seconds * 1000);
      await page.settle();
    }

    assert.equal(page.asked.filter(({ path }) => path === '/api/feeds/unwatch').length, times);
  });
}

// The stream reconnected — the viewer restarted, the network came back — every feed opens again and is asked for anew,
// from the token of its copy as it is now: it goes on where it stopped
test('feedHub_Should_AskForEveryFeedAgain_FromItsCopyNow_When_StreamReconnects', async () => {
  const page = hubOf();
  let token = 't1';
  page.feed('a', { session: 's1' }, () => token);
  const [source] = page.sources;
  assert.ok(source);
  source.emit('open');
  await page.settle();

  token = 't5';
  source.emit('error');
  source.emit('open');
  await page.settle();

  assert.deepEqual(
    { froms: page.asked.map((one) => one.body.from), heard: page.heard },
    { froms: ['t1', 't5'], heard: ['a open {"resumed":true}', 'a error null', 'a open {"resumed":true}'] },
  );
});

// The viewer refuses a feed — it no longer knows the page's stream, restarted under it: the stream is opened anew, and
// every feed asked for again over it
test('feedHub_Should_OpenStreamAnew_When_ViewerRefusesFeed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = hubOf({ answer: () => 'no-stream' });
  page.feed('a', { session: 's1' });
  const [first] = page.sources;
  assert.ok(first);
  first.emit('open');
  await page.settle();
  t.mock.timers.tick(2000);

  assert.deepEqual({ sources: page.sources.length, firstClosed: first.readyState === FakeSource.CLOSED }, { sources: 2, firstClosed: true });
});

// A request lost under way says nothing of the stream, which may be well
test('A feed asked for in vain is asked for again over the same stream, from its copy as it is by then, until that is heard', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answers = ['no-answer', 'viewer-failed', undefined];
  const page = hubOf({ answer: () => answers.shift() });
  let token = 't1';
  page.feed('a', { session: 's1' }, () => token);
  page.sources[0]?.emit('open');
  await page.settle();

  token = 't2';
  for (const seconds of [2, 4, 60]) {
    t.mock.timers.tick(seconds * 1000);
    await page.settle();
  }

  assert.deepEqual(page.asked.map(({ body }) => [body.from, body.again]), [['t1', undefined], ['t2', true], ['t2', true]]);
  assert.deepEqual([page.sources.length, page.heard], [1, ['a open {"resumed":true}']]);
});

for (const { since, becomes, asked } of [
  { since: 'closed since', becomes: (/** @type {ReturnType<typeof hubOf>} */ _, /** @type {{ close: () => void }} */ feed) => feed.close(), asked: ['watch', 'unwatch'] },
  { since: 'asked for over a stream opened since', becomes: (/** @type {ReturnType<typeof hubOf>} */ page) => page.sources[0]?.emit('open'), asked: ['watch', 'watch'] },
]) {
  test(`A feed asked for in vain and ${since} is not asked for again`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const answers = ['no-answer'];
    const page = hubOf({ answer: () => answers.shift() });
    const feed = page.feed('a', { session: 's1' });
    page.sources[0]?.emit('open');
    await page.settle();

    becomes(page, feed);
    t.mock.timers.tick(60_000);
    await page.settle();

    assert.deepEqual([page.asked.map(({ path }) => path.replace('/api/feeds/', '')), page.asked.some(({ body }) => body.again)], [asked, false]);
  });
}

// A stream the browser gave up on — refused outright, a proxy's error page — is opened again at once for a feed opened
// meanwhile, and not a second time after
test('feedHub_Should_OpenStreamAgain_ForFeedOpenedAfterItClosed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = hubOf();
  page.feed('a', { session: 's1' });
  const [first] = page.sources;
  assert.ok(first);
  first.close();
  first.emit('error');

  page.feed('b', { session: 's2' });
  const atOnce = page.sources.length;
  t.mock.timers.tick(60_000);

  assert.deepEqual({ atOnce, after: page.sources.length }, { atOnce: 2, after: 2 });
});

test('a foreground resume asks for the visible conversation before warm feeds and list refreshes', () => {
  let current = 's1';
  const page = hubOf({ current: () => current });
  page.feed('old', { session: 's1' });
  page.feed('visible', { session: 's2' }, () => 'saved');
  const [first] = page.sources;
  assert.ok(first);
  first.emit('open');
  current = 's2';
  first.close();
  page.hub.onChanged(() => page.asked.push({ path: 'refresh', body: {} }));
  page.backInSight();
  page.sources[1]?.emit('open');
  assert.deepEqual(page.asked.slice(2).map(({ path, body }) => body.session ?? path), ['s2', 'refresh', 's1']);
  assert.equal(page.asked[2]?.body.from, 'saved');
});

test('a foreground check keeps a healthy feed but reopens a silent one even after a recent ping', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = hubOf({ current: () => 's1' });
  page.feed('a', { session: 's1' }, () => 'last');
  const [first] = page.sources;
  assert.ok(first);
  first.emit('open');
  first.emit('ping');
  page.backInSight();
  const probe = page.asked[1];
  assert.equal(probe?.path, '/api/feeds/probe');
  assert.equal(probe.body.feed, 'f1');
  assert.equal(probe.body.page, 'p1');
  assert.equal(typeof probe.body.check, 'string');
  first.emit('ping', probe.body.check);
  t.mock.timers.tick(2000);
  assert.equal(page.sources.length, 1);
  page.backInSight();
  first.emit('ping', probe.body.check);
  first.emit('ping');
  t.mock.timers.tick(1500);
  assert.equal(page.sources.length, 2);
  page.sources[1]?.emit('open');
  assert.equal(page.asked.at(-1)?.body.from, 'last');
});

test('a phone returning during browser retries replaces the broken stream only once and ignores its late events', () => {
  const page = hubOf({ current: () => 's1' });
  page.feed('a', { session: 's1' }, () => 'latest');
  const [first] = page.sources;
  assert.ok(first);
  first.emit('open');
  first.readyState = 0;
  first.emit('error');
  page.backInSight();
  page.backInSight();
  assert.equal(page.sources.length, 2);
  page.sources[1]?.emit('open');
  first.emit('entries', { feed: 'f1', data: [{ uuid: 'late' }] });
  first.emit('open');
  assert.equal(page.asked.length, 2);
  assert.equal(page.heard.some((event) => event.includes('late')), false);
});

test('a connection still opening when the phone was put away gets one fresh attempt on return', () => {
  const page = hubOf({ current: () => 's1' });
  page.feed('a', { session: 's1' });
  page.hide();
  page.backInSight();
  page.backInSight();
  assert.equal(page.sources.length, 2);
  page.sources[1]?.emit('open');
  assert.equal(page.asked.length, 1);
});

test('putting the app away cancels the outstanding check and a late echo cannot confirm a later return', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = hubOf({ current: () => 's1' });
  page.feed('a', { session: 's1' });
  const [first] = page.sources;
  assert.ok(first);
  first.emit('open');
  page.backInSight();
  page.backInSight();
  assert.equal(page.asked.length, 2);
  page.hide();
  t.mock.timers.tick(5000);
  assert.equal(page.sources.length, 1);
  page.backInSight();
  first.emit('ping', page.asked[1]?.body.check);
  t.mock.timers.tick(1500);
  assert.equal(page.sources.length, 2);
});

test('closing the checked feed does not restart another conversation when its check expires', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = hubOf({ current: () => 's1' });
  const a = page.feed('a', { session: 's1' });
  page.feed('b', { session: 's2' });
  page.sources[0]?.emit('open');
  page.backInSight();
  a.close();
  t.mock.timers.tick(2000);
  assert.equal(page.sources.length, 1);
});

test('a late watch refusal from the old stream cannot reopen the replacement', async () => {
  const page = hubOf({ answer: () => 'no-stream', current: () => 's1' });
  page.feed('a', { session: 's1' });
  const [first] = page.sources;
  assert.ok(first);
  first.emit('open');
  first.close();
  page.backInSight();
  await page.settle();
  assert.equal(page.sources.length, 2);
  assert.equal(page.sources[1]?.readyState, 0);
});

test('returning to a closed stream resumes immediately even after a short absence, and once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  const page = hubOf({ now: () => now });
  let token = 'first';
  page.feed('a', { session: 's1' }, () => token);
  const [first] = page.sources;
  assert.ok(first);
  first.emit('open');
  token = 'latest';
  first.close();
  first.emit('error');
  now = 5000;
  page.backInSight();
  t.mock.timers.tick(60_000);
  page.sources[1]?.emit('open');
  await page.settle();
  assert.deepEqual(page.asked.map((item) => item.body.from), ['first', 'latest']);
  assert.equal(page.sources.length, 2);
});

for (const { how, pings, streams } of [
  { how: 'went dead unnoticed is opened anew once nothing more comes over it', pings: 0, streams: [1, 2] },
  { how: 'is alive is kept', pings: 1, streams: [1, 1] },
]) {
  test(`A page back in sight after a moment, a stream that ${how}`, (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 0;
    const page = hubOf({ now: () => now });
    page.feed('a', { session: 's1' });
    page.sources[0]?.emit('open');
    /** @param {number} seconds */
    const passes = (seconds) => {
      now += seconds * 1000;
      t.mock.timers.tick(seconds * 1000);
    };
    passes(10);
    page.hide();
    page.backInSight();

    passes(14);
    for (let ping = 0; ping < pings; ping += 1) page.sources[0]?.emit('ping');
    const soon = page.sources.length;
    passes(2);

    assert.deepEqual([soon, page.sources.length], streams);
  });
}

// A page brought back into sight — a phone's app put away a while — whose stream has heard nothing for longer than the
// viewer's pings come apart opens it anew at once, every feed told it was lost and asked for again: the browser may not
// notice a stream gone while the app was away, and the feeds would stand still meanwhile. One that heard a ping lately
// keeps its stream
test('feedHub_Should_OpenStreamAnew_WhenBackInSight_AfterHearingNothingAWhile', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  const page = hubOf({ now: () => now });
  page.feed('a', { session: 's1' });
  const [first] = page.sources;
  assert.ok(first);
  first.emit('open');
  await page.settle();

  now = 20_000;
  first.emit('ping');
  now = 40_000;
  page.backInSight();
  const keptAfterPing = page.sources.length;
  now = 80_000;
  page.backInSight();
  page.sources[1]?.emit('open');
  await page.settle();

  assert.deepEqual(
    { keptAfterPing, sources: page.sources.length, firstClosed: first.readyState === FakeSource.CLOSED, heard: page.heard },
    { keptAfterPing: 1, sources: 2, firstClosed: true, heard: ['a open {"resumed":false}', 'a error null', 'a open {"resumed":false}'] },
  );
});

test('feedHub passes the observed session snapshot only with the notice that carried it', () => {
  const page = hubOf();
  /** @type {(string | undefined)[]} */
  const snapshots = [];
  page.hub.onChanged((topics, observed) => snapshots.push(observed));
  const [source] = page.sources;
  assert.ok(source);
  source.emit('open');
  source.emit('changed', { topics: ['sessions'], observed: 'scan-1' });
  source.emit('changed', { topics: ['sessions'] });
  source.emit('changed', { topics: ['sessions'], observed: 123 });
  source.emit('open');
  assert.deepEqual(snapshots, ['scan-1', undefined, undefined, undefined]);
});

// The viewer tells the page what changed of what it shows — herdr's tabs, the answers seen, the sessions — over the
// page's stream, open for that with no feed followed: a listener hears the names; once the stream is opened again it
// hears all may have, the page having heard nothing meanwhile. One that stopped listening — its session put away —
// hears no more
test('feedHub_Should_TellWhatChanged_AndThatAllMayHave_OnceTheStreamIsOpenedAgain', () => {
  const page = hubOf();
  /** @type {(readonly string[] | 'all')[]} */
  const heard = [];
  page.hub.onChanged((topics) => void heard.push(topics));
  /** @type {(readonly string[] | 'all')[]} */
  const heardByAway = [];
  const stopHearing = page.hub.onChanged((topics) => void heardByAway.push(topics));
  const [source] = page.sources;
  assert.ok(source, 'no stream opened to hear what changed');

  source.emit('open');
  source.emit('changed', { topics: ['seen', 'herdr'] });
  stopHearing();
  source.emit('error');
  source.emit('open');

  assert.deepEqual({ streams: page.sources.length, heard, heardByAway }, { streams: 1, heard: [['seen', 'herdr'], 'all'], heardByAway: [['seen', 'herdr']] });
});

// A stream that opens at the first try is no news: the page has asked for everything itself. One that opens after it
// failed is: the page was opened out of reach, and learns that the viewer is back
test('The first stream of a page is news once it opens after a failure, and not at the first try', () => {
  /** What a page hears of its first stream as these come of it. @param {readonly string[]} events */
  const heardOf = (...events) => {
    const page = hubOf();
    /** @type {(readonly string[] | 'all')[]} */
    const heard = [];
    page.hub.onChanged((topics) => void heard.push(topics));
    for (const event of events) page.sources[0]?.emit(event);
    return heard;
  };

  assert.deepEqual([heardOf('open'), heardOf('error', 'error', 'open')], [[], ['all']]);
});

test('A stream lost is left to the browser, which connects it again itself', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = hubOf();
  page.hub.onChanged(() => undefined);
  page.sources[0]?.emit('open');

  Object.assign(page.sources[0] ?? {}, { readyState: 0 });
  page.sources[0]?.emit('error');
  t.mock.timers.tick(60_000);

  assert.equal(page.sources.length, 1);
});

// The viewer off, a proxy in front of it answers with a page of its error, which closes the stream for good: the browser
// does not try it again, as it does one that nothing answers
test('A stream refused is opened anew, again and again until it opens, and is news then; refused later, soon again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = hubOf();
  /** @type {(readonly string[] | 'all')[]} */
  const heard = [];
  page.hub.onChanged((topics) => void heard.push(topics));
  /** The latest stream refused, how long until another is opened, s: a minute, none was. */
  const untilAnother = () => {
    const opened = page.sources.length;
    page.sources.at(-1)?.close();
    page.sources.at(-1)?.emit('error');
    let seconds = 0;
    for (; page.sources.length === opened && seconds < 60; seconds += 1) t.mock.timers.tick(1000);
    return seconds;
  };

  const waits = [1, 2, 3, 4].map(untilAnother);
  page.sources.at(-1)?.emit('open');

  assert.deepEqual([waits, heard, untilAnother()], [[2, 4, 5, 5], ['all'], 2]);
});

// While the page holds them — a feed swiped to the tab beside, not to stand still meanwhile — what the feeds are told
// waits, each in its order, and is told once let go; let go twice, nothing is told twice
test('feedHub_Should_HoldWhatTheFeedsAreTold_WhileHeld_AndTellItInOrderOnceLetGo', async () => {
  const page = hubOf();
  page.feed('a', { session: 's1' });
  page.feed('b', { session: 's2' });
  const [source] = page.sources;
  assert.ok(source);
  source.emit('open');
  await page.settle();

  const letGo = page.hub.hold();
  source.emit('entries', { feed: 'f1', data: [{ uuid: 'u1' }] });
  source.emit('entries', { feed: 'f2', data: [{ uuid: 'u2' }] });
  source.emit('ready', { feed: 'f1', data: null });
  const whileHeld = [...page.heard];
  letGo();
  letGo();
  source.emit('cursor', { feed: 'f1', data: { token: 't2' } });

  assert.deepEqual(
    { whileHeld, after: page.heard },
    {
      whileHeld: ['a open {"resumed":false}', 'b open {"resumed":false}'],
      after: ['a open {"resumed":false}', 'b open {"resumed":false}', 'a entries [{"uuid":"u1"}]', 'b entries [{"uuid":"u2"}]', 'a ready null', 'a cursor {"token":"t2"}'],
    },
  );
});
