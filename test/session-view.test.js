import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createCodexReading } from '../server/codex.js';

// DOMPurify binds to window on import (through the feed's markdown), so the DOM is set up before the view loads.
const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });

/** A session's feed from the viewer, played by the test: it tells what the server sends. */
class FakeFeed {
  /** @param {import('../public/view/feed-hub.js').Wanted} wanted */
  constructor(wanted) {
    this.wanted = wanted;
    /** The token it was asked from, as the page's stream asks it. */
    this.from = wanted.from();
    /** @type {Record<string, ((data: unknown) => void)[]>} */
    this.listeners = {};
    this.letGo = false;
  }
  /** @param {string} type @param {(data: unknown) => void} listener */
  on(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }
  /** @param {string} type @param {unknown} [data] */
  emit(type, data) {
    for (const listener of this.listeners[type] ?? []) listener(JSON.parse(JSON.stringify(data ?? null)));
  }
  close() {
    this.letGo = true;
  }
}

/** Those that hear of the size of the feed: jsdom lays nothing out, and tells no one. @type {Set<() => void>} */
const resized = new Set();

Object.assign(globalThis, {
  window,
  document: window.document,
  NodeFilter: window.NodeFilter,
  Text: window.Text,
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  HTMLAnchorElement: window.HTMLAnchorElement,
  matchMedia: () => ({ matches: false }),
  ResizeObserver: class {
    /** @param {() => void} hear */
    constructor(hear) {
      this.hear = hear;
    }
    observe() {
      resized.add(this.hear);
    }
    disconnect() {
      resized.delete(this.hear);
    }
  },
});
const { mountSession } = await import('../public/view/session-view.js');
const { tailCheck } = await import('../public/model/feed-check.js');

const at = '2026-10-09T07:02:11.686Z';
/** @param {string} uuid @param {string} text */
const prompt = (uuid, text) => ({ type: 'user', uuid, timestamp: at, promptSource: 'typed', message: { role: 'user', content: text } });
const settled = () => new Promise((done) => setTimeout(done, 10));

test('sessionView_Should_ShowAsynchronousCodexQuestionOutsideCollapsedActions', async (t) => {
  const reading = createCodexReading();
  const entries = [
    { type: 'response_item', ordinal: 1, payload: { type: 'function_call', call_id: 'ask', name: 'request_user_input_async', arguments: JSON.stringify({ questions: [{ title: 'Include model selection and account usage?', options: ['Include both', 'Sessions only'] }] }) } },
    { type: 'response_item', ordinal: 2, payload: { type: 'function_call_output', call_id: 'ask', output: '{"accepted":true}' } },
    { type: 'response_item', ordinal: 3, payload: { type: 'function_call', call_id: 'work', name: 'exec_command', arguments: '{"cmd":"git status"}' } },
  ].flatMap((record) => reading.translate({ ...record, timestamp: at }));
  const { view } = await mounted(t, { entries, earlier: 0, lastActivity: undefined, savedAt: 1 });

  const shownAnswers = [...view.element.querySelectorAll('.md.answer')].filter((element) => !element.closest('[hidden]')).map((element) => element.textContent).join('\n');
  assert.match(shownAnswers, /Include model selection and account usage\?/);
  assert.match(shownAnswers, /Include both/);
  assert.match(shownAnswers, /Sessions only/);
});

/** @param {string} uuid @param {string} text */
const answer = (uuid, text) => ({ type: 'assistant', uuid, timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text }] } });

/**
 * What the viewer tells after what it sent, for the page to hold these.
 * @param {string} token @param {readonly unknown[]} held @param {number} [earlier]
 */
const cursor = (token, held, earlier = 0) => ({ token, shown: earlier + held.length, check: tailCheck(held.slice(-16)) });

/**
 * A session mounted with this copy kept from before, the viewer in reach; once the copy is read, its feed asked for. It
 * is let go of when the test ends, a failed one too: its timers would keep the tests running.
 * @param {import('node:test').TestContext} t
 * @param {import('../public/view/offline-store.js').SavedFeed | undefined} saved
 * @param {object} [how]
 * @param {import('../public/view/bookmark-store.js').BookmarkStore} [how.bookmarks]
 * @param {import('../public/view/check-store.js').CheckStore} [how.checks]
 * @param {Promise<ReadonlySet<string>>} [how.skills] - the session's skills called by $, as they come
 * @param {string} [how.program] - that writes the session down: Claude Code, unless told
 * @param {() => void} [how.onRewind] - offers to rewind: nothing does, unless told
 * @param {import('../public/view/session-view.js').FeedQueue} [how.queue] - what can be done with the prompts that wait: nothing, unless told
 * @param {import('../public/view/session-view.js').ReadingPlace} [how.startAt] - where the reader left it
 */
async function mounted(t, saved, { bookmarks, checks, skills, program = 'Claude Code', onRewind, queue, startAt } = {}) {
  /** The feeds asked for, the latest last. @type {FakeFeed[]} */
  const feeds = [];
  /** The copies kept. @type {import('../public/view/offline-store.js').SavedFeed[]} */
  const saves = [];
  /** @type {import('../public/view/session-view.js').SessionMeta[]} */
  const metas = [];
  /** The statuses told, the latest last. @type {import('../public/view/session-view.js').SessionStatus[]} */
  const statuses = [];
  /** The prompts of the earlier entries told, the latest last. @type {(readonly import('../public/view/session-view.js').Anchor[])[]} */
  const earlierPrompts = [];
  /** All that the listener was told, by name, in order. @type {string[]} */
  const heard = [];
  const scroller = window.document.createElement('div');
  window.document.body.append(scroller);
  const view = mountSession({
    scroller,
    sessionId: '3f2c9a50-1111-4222-8333-944455556666',
    program,
    bookmarks,
    checks,
    ...(skills === undefined ? {} : { skills }),
    onRewind,
    queue,
    startAt,
    keeping: { load: async () => saved, save: (feed) => void saves.push(feed), online: () => true },
    listener: {
      onMeta(meta) {
        heard.push('meta');
        metas.push(meta);
      },
      onStatus(status) {
        heard.push(status);
        statuses.push(status);
      },
      onPrompt: ({ label }) => void heard.push(label),
      onEarlierPrompts(prompts) {
        heard.push('earlier prompts');
        earlierPrompts.push(prompts);
      },
      onReset: () => void heard.push('reset'),
    },
    openFeed: (wanted) => {
      const feed = new FakeFeed(wanted);
      feeds.push(feed);
      return feed;
    },
  });
  scroller.append(view.element);
  t.after(() => view.dispose());
  await settled();
  const source = feeds[0];
  assert.ok(source);
  /** What the reader sees: the prompts shown, whether it says it loads or updates. */
  const seen = () => ({
    prompts: [...view.element.querySelectorAll('.msg.user .bubble-text')].filter((bubble) => !bubble.closest('[hidden]')).map((bubble) => bubble.textContent),
    loading: !(view.element.querySelector('.loading')?.hasAttribute('hidden') ?? true),
    updating: !(view.element.querySelector('.updating')?.hasAttribute('hidden') ?? true),
  });
  /** Whether the mark of being brought up to date sits under the session's latest message, the feed shown. */
  const markUnderFeed = () => view.element.querySelector('.updating')?.previousElementSibling?.matches('.thread:not(.kept)') === true;
  return { view, source, feeds, saves, seen, markUnderFeed, metas, statuses, earlierPrompts, heard };
}

// A session with nothing written down yet — Codex opened in a tab writes its conversation only with the first message —
// says so in place of its feed, and how it starts: with the first message, from the box; once it is written down the
// feed takes its place
test('sessionView_Should_SayNothingIsWrittenYet_UntilTheConversationComes', async (t) => {
  const { view, source } = await mounted(t, undefined);
  const told = () => {
    const empty = view.element.querySelector('.feed-empty');
    return empty === null || empty.closest('[hidden]') !== null ? undefined : empty.textContent;
  };

  source.emit('missing', null);
  const missing = told();
  const running = await mounted(t, undefined);
  running.source.emit('open');
  running.source.emit('ready');
  await settled();
  const runningEmpty = running.view.element.querySelector('.feed-empty:not([hidden])')?.textContent;
  running.source.emit('entries', [prompt('u1', 'Question')]);
  await settled();

  assert.deepEqual(
    { missing, runningEmpty, written: running.view.element.querySelector('.feed-empty:not([hidden])') },
    {
      missing: 'Nothing is written down yet: the conversation starts with its first message — write it in the box below.',
      runningEmpty: 'Nothing is written down yet: the conversation starts with its first message — write it in the box below.',
      written: null,
    },
  );
});

// Until the next answer the header goes by what /model and /effort said: the model, the effort. The conversation is as long
// as it was: how full the context is stays told, by the new model's window
test('A Claude model switch reported by the CLI updates the header before another answer', async (t) => {
  const { source, metas } = await mounted(t, undefined);
  const earlier = { type: 'assistant', uuid: 'first', timestamp: at, message: { role: 'assistant', model: 'claude-sonnet-5-6', usage: { input_tokens: 123 }, content: [] } };
  source.emit('entries', [earlier]);
  const output = 'Set model to `Opus 5.6` for this session only';
  const stamp = new Date(Date.parse(at) + 10_000).toISOString();
  source.emit('entries', [{ type: 'user', uuid: 'shell', timestamp: stamp, message: { role: 'user', content: '<bash-stdout>' + output + '</bash-stdout>' } }]);
  assert.equal(metas.at(-1)?.model, 'claude-sonnet-5-6');
  source.emit('entries', [{ type: 'user', uuid: 'choice', timestamp: stamp, message: { role: 'user', content: '<local-command-stdout>' + output + '</local-command-stdout>' } }]);
  assert.equal(metas.at(-1)?.model, 'Opus 5.6');
  assert.equal(metas.at(-1)?.contextTokens, 123);
  source.emit('session-status', { at: Date.parse(at), model: 'claude-sonnet-5-6' });
  assert.equal(metas.at(-1)?.model, 'Opus 5.6');
  source.emit('entries', [{ ...earlier, uuid: 'next', timestamp: new Date(Date.parse(at) + 20_000).toISOString(), message: { ...earlier.message, model: 'claude-opus-5-6' } }]);
  assert.equal(metas.at(-1)?.model, 'claude-opus-5-6');
  assert.equal(metas.at(-1)?.contextTokens, 123);
});

test('An effort chosen in the CLI is told at once, the model and the context staying as they were', async (t) => {
  const { source, metas } = await mounted(t, undefined);
  let minute = 0;
  const stamp = () => new Date(Date.parse(at) + 60_000 * ++minute).toISOString();
  const said = (/** @type {string} */ output) => source.emit('entries', [{ type: 'user', uuid: `said-${minute}`, timestamp: stamp(), message: { role: 'user', content: `<local-command-stdout>${output}</local-command-stdout>` } }]);
  const facts = () => { const meta = metas.at(-1); return [meta?.model, meta?.effort, meta?.contextTokens, meta?.contextWindow]; };
  source.emit('entries', [{ type: 'assistant', uuid: 'first', timestamp: at, message: { role: 'assistant', model: 'claude-opus-5-6', usage: { input_tokens: 5000 }, content: [] } }]);
  source.emit('session-status', { at: Date.parse(at), model: 'claude-opus-5-6', contextTokens: 5000, contextWindow: 900_000, effort: 'xhigh' });

  said('Set model to `Opus 5.6 (default)` for this session only with `max` effort');
  assert.deepEqual(facts(), ['claude-opus-5-6', 'max', 5000, 900_000]);
  said('Set model to `Opus 5.6` for this session only');
  assert.deepEqual(facts(), ['claude-opus-5-6', 'max', 5000, 900_000]);
  said('Set effort level to low (saved as your default for new sessions): Quick, straightforward implementation');
  assert.deepEqual(facts(), ['claude-opus-5-6', 'low', 5000, 900_000]);
  said('Set model to `Haiku 5.5` and saved as your default for new sessions with `high` effort');
  assert.deepEqual(facts(), ['Haiku 5.5', 'high', 5000, undefined], "the window told was the other model's");
  said('Kept model as `Haiku 5.5`');
  assert.deepEqual(facts(), ['Haiku 5.5', 'high', 5000, undefined]);
});

// The same in a session opened with its history, the choice in one batch with the answer before it
test('A model and effort chosen after the last answer are told when the session is opened', async (t) => {
  const { source, metas } = await mounted(t, undefined);
  source.emit('entries', [
    { type: 'assistant', uuid: 'first', timestamp: at, message: { role: 'assistant', model: 'claude-opus-5-6', usage: { input_tokens: 5000 }, content: [] } },
    { type: 'user', uuid: 'choice', timestamp: new Date(Date.parse(at) + 10_000).toISOString(), message: { role: 'user', content: '<local-command-stdout>Set model to `Opus 5.6` for this session only with `max` effort</local-command-stdout>' } },
  ]);
  const meta = metas.at(-1);
  assert.deepEqual([meta?.model, meta?.effort, meta?.contextTokens], ['claude-opus-5-6', 'max', 5000]);
});

test('sessionView_Should_ShowLiveModelBeforeFirstAnswer_AndKeepNewerContextOverOldHistory', async (t) => {
  const { source, metas } = await mounted(t, undefined);
  const status = { at: Date.parse(at) + 10_000, model: 'gpt-6-sol', contextTokens: 0, contextWindow: 1_050_000 };
  const facts = () => { const meta = metas.at(-1); return [meta?.model, meta?.contextTokens, meta?.contextWindow]; };
  source.emit('session-status', status);
  assert.deepEqual(facts(), ['gpt-6-sol', 0, 1_050_000]);

  source.emit('entries', [{ type: 'assistant', uuid: 'old', timestamp: at, message: { role: 'assistant', model: 'gpt-6-astra', usage: { input_tokens: 100_000 }, content: [] } }]);
  assert.deepEqual(facts(), ['gpt-6-sol', 0, 1_050_000]);

  source.emit('entries', [{ type: 'assistant', uuid: 'new', timestamp: new Date(Date.parse(at) + 20_000).toISOString(), message: { role: 'assistant', model: 'gpt-6-sol', usage: { input_tokens: 400_000 }, content: [] } }]);
  assert.deepEqual(facts(), ['gpt-6-sol', 400_000, 1_050_000]);
});

// A session opens at once with the copy kept from the last time, marked as being brought up to date; once the viewer
// has sent the session, it shows that — the copy gone, the mark too
test('mountSession_Should_ShowKeptCopyAtOnce_MarkedAsUpdating_ThenTheFreshSession', async (t) => {
  const { view, source, seen } = await mounted(t, { entries: [prompt('u1', 'Old question')], earlier: 0, lastActivity: undefined, savedAt: 1 });
  await settled();
  const meanwhile = seen();

  source.emit('open');
  source.emit('entries', [prompt('u1', 'Old question'), prompt('u2', 'New question')]);
  source.emit('ready');
  await settled();
  view.dispose();

  assert.deepEqual({ meanwhile, after: seen() }, {
    meanwhile: { prompts: ['Old question'], loading: false, updating: true },
    after: { prompts: ['Old question', 'New question'], loading: false, updating: false },
  });
});

// A session never kept opens as before: it says it loads until the viewer has sent it
test('mountSession_Should_SayItLoads_When_NoCopyIsKept', async (t) => {
  const { view, source, seen } = await mounted(t, undefined);
  await settled();
  const meanwhile = seen();

  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question')]);
  source.emit('ready');
  await settled();
  view.dispose();

  assert.deepEqual({ meanwhile, after: seen() }, {
    meanwhile: { prompts: [], loading: true, updating: false },
    after: { prompts: ['Question'], loading: false, updating: false },
  });
});

// A session never kept opens with its latest entries alone, shown at once, then the rest of its tail: the latest stay in
// view meanwhile, marked over them where the earlier ones will come, until those are in; one whose latest entries are
// all there is is not asked for again
test('mountSession_Should_OpenWithLatestEntriesFirst_ThenEarlierOnes_MarkedWhereTheyWillCome', async (t) => {
  const { view, feeds, seen } = await mounted(t, undefined);
  const earlierMark = () => view.element.querySelector('.loading-earlier:not([hidden])') !== null;
  const latest = feeds[0];
  assert.ok(latest);

  latest.emit('open');
  latest.emit('earlier', { count: 2 });
  latest.emit('entries', [prompt('u3', 'Latest question')]);
  latest.emit('ready');
  await settled();
  const first = { tail: latest.wanted.tail, seen: seen(), earlierMark: earlierMark(), letGo: latest.letGo };
  const whole = feeds[1];
  assert.ok(whole, 'the rest of the tail not asked for');
  whole.emit('open');
  whole.emit('entries', [prompt('u1', 'First question'), prompt('u2', 'Second question'), prompt('u3', 'Latest question')]);
  whole.emit('ready');
  await settled();
  const then = { tail: whole.wanted.tail, seen: seen(), earlierMark: earlierMark() };
  view.dispose();
  const small = await mounted(t, undefined);
  small.source.emit('open');
  small.source.emit('entries', [prompt('u1', 'The only question')]);
  small.source.emit('ready');
  await settled();

  assert.deepEqual(
    { first, then, askedAgain: small.feeds.length > 1 },
    {
      first: { tail: 50, seen: { prompts: ['Latest question'], loading: false, updating: false }, earlierMark: true, letGo: true },
      then: { tail: 2000, seen: { prompts: ['First question', 'Second question', 'Latest question'], loading: false, updating: false }, earlierMark: false },
      askedAgain: false,
    },
  );
});

test('Prompts of earlier entries that the viewer did not tell are not told to be none', async (t) => {
  serve(t, { '/api/prompts': async () => Promise.reject(new TypeError('Failed to fetch')) });
  const { feeds, earlierPrompts } = await mounted(t, undefined);

  // the latest entries first, then the rest of the tail
  for (const at of [0, 1]) {
    feeds[at]?.emit('open');
    feeds[at]?.emit('earlier', { count: 2 });
    feeds[at]?.emit('entries', [prompt('u53', 'Latest question')]);
    feeds[at]?.emit('ready');
  }
  await settled();

  assert.equal(feeds.length, 2);
  assert.deepEqual(earlierPrompts, []);
});

// A long session's feed opens without its earlier entries, counted: the prompts among them are asked of the viewer —
// as many entries as it counted — for the outline to list them all; the answer for a count the feed has since gone
// past, the rest of its tail in, is dropped
test('mountSession_Should_TellPromptsOfEarlierEntries_AskedOfViewer', async (t) => {
  /** @type {string[]} */
  const asked = [];
  const first = { id: 'u1', kind: 'prompt', label: 'First question', at };
  const before = globalThis.fetch;
  Object.assign(globalThis, {
    fetch: async (/** @type {string} */ url) => {
      asked.push(url);
      const count = new URL(url, 'http://localhost').searchParams.get('first');
      return new Response(JSON.stringify({ prompts: count === '2' ? [first] : [first, { id: 'u2', kind: 'prompt', label: 'Second question', at }] }), { headers: { 'Content-Type': 'application/json' } });
    },
  });
  t.after(() => Object.assign(globalThis, { fetch: before }));
  const { feeds, earlierPrompts } = await mounted(t, undefined);
  const latest = feeds[0];
  assert.ok(latest);
  latest.emit('open');
  latest.emit('earlier', { count: 52 });
  latest.emit('entries', [prompt('u53', 'Latest question')]);
  latest.emit('ready');
  const tail = feeds[1];
  assert.ok(tail, 'the rest of the tail not asked for');
  tail.emit('open');
  tail.emit('earlier', { count: 2 });
  tail.emit('entries', [prompt('u3', 'Third question'), prompt('u53', 'Latest question')]);
  tail.emit('ready');
  await settled();

  assert.deepEqual(
    { asked, told: earlierPrompts },
    {
      asked: ['/api/prompts?session=3f2c9a50-1111-4222-8333-944455556666&first=52', '/api/prompts?session=3f2c9a50-1111-4222-8333-944455556666&first=2'],
      told: [[first]],
    },
  );
});

// On a phone a session never kept opens with its latest entries alone and keeps to them while the reader stays away from
// their top — the rest of its tail, hundreds of entries laid out at once, would hold the page up while it is swiped
// through — and asks for the rest once the reader scrolls up near the top of those shown
test('mountSession_Should_AskForTheRestOfTheTailOnAPhone_OnlyOnceScrolledNearTheTop', async (t) => {
  const computer = globalThis.matchMedia;
  Object.assign(globalThis, { matchMedia: () => ({ matches: true }) });
  t.after(() => Object.assign(globalThis, { matchMedia: computer }));
  const { view, feeds } = await mounted(t, undefined);
  const scroller = view.element.parentElement;
  assert.ok(scroller !== null);
  let top = 0;
  Object.defineProperty(scroller, 'scrollHeight', { value: 5000 });
  Object.defineProperty(scroller, 'clientHeight', { value: 800 });
  Object.defineProperty(scroller, 'scrollTop', { get: () => top, set: (value) => void (top = Math.min(value, 4200)) });
  const scrollTo = (/** @type {number} */ at) => {
    top = at;
    scroller.dispatchEvent(new window.Event('scroll'));
  };
  const latest = feeds[0];
  assert.ok(latest);

  latest.emit('open');
  latest.emit('earlier', { count: 900 });
  latest.emit('entries', [prompt('u900', 'Latest question')]);
  latest.emit('ready');
  await settled();
  const atBottom = feeds.length;
  scrollTo(3000);
  await settled();
  const midway = feeds.length;
  scrollTo(600);
  await settled();

  assert.deepEqual({ atBottom, midway, nearTop: feeds.length, tail: feeds[1]?.wanted.tail }, { atBottom: 1, midway: 1, nearTop: 2, tail: 800 });
});

// "Show earlier" loads the entries before those shown a part at a time — as many as the session opened with — not the
// whole session: thousands in a long one, a phone's page thrown away for its size. The button tells how many it loads of
// how many are left; the last part, all that is left
test('mountSession_Should_LoadEarlierEntriesAPartAtATime_NotTheWholeSession', async (t) => {
  const { view, feeds } = await mounted(t, undefined);
  const button = () => view.element.querySelector('.earlier:not([hidden])')?.textContent;
  const latest = feeds[0];
  assert.ok(latest);
  latest.emit('open');
  latest.emit('earlier', { count: 5049 });
  latest.emit('entries', [prompt('u9', 'Latest question')]);
  latest.emit('ready');
  await settled();
  const tail = feeds[1];
  assert.ok(tail);
  tail.emit('open');
  tail.emit('earlier', { count: 3050 });
  tail.emit('entries', [prompt('u8', 'Question before'), prompt('u9', 'Latest question')]);
  tail.emit('ready');
  await settled();
  const first = button();

  void view.loadEarlier();
  const part = feeds[2];
  assert.ok(part);
  part.emit('open');
  part.emit('earlier', { count: 1050 });
  part.emit('entries', [prompt('u7', 'Older question'), prompt('u8', 'Question before'), prompt('u9', 'Latest question')]);
  part.emit('ready');
  await settled();

  assert.deepEqual({ first, asked: part.wanted.tail, then: button() }, { first: 'Show 2,000 of 3,050 earlier entries', asked: 4000, then: 'Show 1,050 earlier entries' });
});

// An answer is bookmarked from its corner or from under it — read to its end — both flags showing it bookmarked
test('mountSession_Should_OfferAnswersBookmarkUnderItToo_BothFlagsShowingIt', async (t) => {
  /** @type {Set<string>} */
  const marked = new Set();
  /** @type {(() => void)[]} */
  const listeners = [];
  /** @type {import('../public/view/bookmark-store.js').BookmarkStore} */
  const bookmarks = {
    list: () => [],
    has: (id) => marked.has(id),
    toggle: (anchor) => {
      if (!marked.delete(anchor.id)) marked.add(anchor.id);
      for (const listener of listeners) listener();
    },
    onChange: (listener) => {
      listeners.push(listener);
      return () => undefined;
    },
    dispose: () => undefined,
  };
  const { view, source } = await mounted(t, undefined, { bookmarks });
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question'), answer('a1', 'The answer.')]);
  source.emit('ready');
  await settled();
  const flags = () => [...view.element.querySelectorAll('.anchored > .bookmark-toggle')].map((flag) => `${flag.classList.contains('bookmark-under') ? 'under' : 'corner'} ${flag.getAttribute('aria-pressed')}`);

  const before = flags();
  const under = view.element.querySelector('.anchored > .bookmark-under');
  if (under instanceof window.HTMLElement) under.click();
  const after = flags();
  view.dispose();

  assert.deepEqual({ before, after }, { before: ['corner false', 'under false'], after: ['corner true', 'under true'] });
});

// Each prompt and answer has a button that copies it — the feed keeping no bookmarks too: the prompt as it was typed, the
// answer as it was written, its markdown, not the page's text of it; once copied the button says so for a moment
test('mountSession_Should_CopyEachMessage_AsItWasWritten', async (t) => {
  /** @type {string[]} */
  const copied = [];
  const clipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async (/** @type {string} */ text) => void copied.push(text) } });
  t.after(() => {
    if (clipboard === undefined) Reflect.deleteProperty(globalThis.navigator, 'clipboard');
    else Object.defineProperty(globalThis.navigator, 'clipboard', clipboard);
  });
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Rename the *shop* module\nto store'), answer('a1', 'Done: **shop** is `store` now.\n\n- tests pass')]);
  source.emit('ready');
  await settled();
  const buttons = [...view.element.querySelectorAll('.copy-toggle')].filter((button) => button instanceof window.HTMLElement);
  const before = buttons.map((button) => button.getAttribute('aria-label'));

  for (const button of buttons) button.click();
  await settled();
  const after = buttons.map((button) => button.getAttribute('aria-label'));
  view.dispose();

  assert.deepEqual(
    { copied, before, after },
    { copied: ['Rename the *shop* module\nto store', 'Done: **shop** is `store` now.\n\n- tests pass'], before: ['Copy this message', 'Copy this message'], after: ['Copied', 'Copied'] },
  );
});

// A message's copy the browser refuses — or a page it gives no clipboard to — the button says so, not that it copied
test('mountSession_Should_SayMessageNotCopied_WhenBrowserRefuses', async (t) => {
  const clipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
  t.after(() => {
    if (clipboard === undefined) Reflect.deleteProperty(globalThis.navigator, 'clipboard');
    else Object.defineProperty(globalThis.navigator, 'clipboard', clipboard);
  });
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question'), answer('a1', 'The answer.')]);
  source.emit('ready');
  await settled();
  const [first, second] = [...view.element.querySelectorAll('.copy-toggle')].filter((button) => button instanceof window.HTMLElement);
  assert.ok(first !== undefined && second !== undefined);

  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async () => Promise.reject(new Error('NotAllowedError')) } });
  first.click();
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: undefined });
  second.click();
  await settled();
  const told = [first, second].map((button) => button.getAttribute('aria-label'));
  view.dispose();

  assert.deepEqual(told, ['The browser did not let the page copy', 'The browser did not let the page copy']);
});

// Beside each bookmark flag a message has a check: pressed, the message is checked — every check of it shows it —
// pressed again, it is not
test('mountSession_Should_OfferACheckBesideEachBookmarkFlag_AllShowingTheMessageChecked', async (t) => {
  /** @type {Set<string>} */
  const checked = new Set();
  /** @type {(() => void)[]} */
  const listeners = [];
  /** @type {import('../public/view/check-store.js').CheckStore} */
  const checks = {
    has: (id) => checked.has(id),
    toggle: (id) => {
      if (!checked.delete(id)) checked.add(id);
      for (const listener of listeners) listener();
    },
    onChange: (listener) => {
      listeners.push(listener);
      return () => undefined;
    },
    dispose: () => undefined,
  };
  /** @type {import('../public/view/bookmark-store.js').BookmarkStore} */
  const bookmarks = { list: () => [], has: () => false, toggle: () => undefined, onChange: () => () => undefined, dispose: () => undefined };
  const { view, source } = await mounted(t, undefined, { bookmarks, checks });
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question'), answer('a1', 'The answer.')]);
  source.emit('ready');
  await settled();
  const shown = () =>
    [...view.element.querySelectorAll('.check-toggle')].map((check) => {
      const flagBeside = [check.previousElementSibling, check.nextElementSibling].some((next) => next?.matches('.bookmark-toggle') === true);
      return `${check.closest('.msg.user') === null ? 'answer' : 'prompt'} ${flagBeside ? 'by its flag' : 'alone'} ${check.getAttribute('aria-pressed')}`;
    });
  /** @param {number} at */
  const press = (at) => {
    const check = view.element.querySelectorAll('.check-toggle')[at];
    if (check instanceof window.HTMLElement) check.click();
  };

  const before = shown();
  press(2);
  const answerChecked = shown();
  press(1);
  const unchecked = shown();
  view.dispose();

  assert.deepEqual(
    { before, answerChecked, unchecked },
    {
      before: ['prompt by its flag false', 'answer by its flag false', 'answer by its flag false'],
      answerChecked: ['prompt by its flag false', 'answer by its flag true', 'answer by its flag true'],
      unchecked: ['prompt by its flag false', 'answer by its flag false', 'answer by its flag false'],
    },
  );
});

// The points of an answer — a 👉 starting a line — are buttons that give what they point at, for the reader to answer
// it; a prompt's are not: the reader wrote them
test('mountSession_Should_MakeAnAnswersPointsButtons_NotAPromptsOwn', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', '👉 Keep the old sort?\n\nYes'), answer('a1', 'Kept.\n\n👉 Was the trip one or two?')]);
  source.emit('ready');
  await settled();

  assert.deepEqual(
    [...view.element.querySelectorAll('button.point-reply')].map((point) => point.closest('.msg.user, .md.answer')?.className),
    ['md answer'],
  );
});

// A skill of the session's an answer names by $ — Codex calls one so — is a button as a slash command is, once the
// session's skills come: the answers shown before that too, and those that come after
test('mountSession_Should_MakeSkillsAnAnswerNamesButtons_OnceTheSessionsSkillsCome', async (t) => {
  /** @type {(skills: ReadonlySet<string>) => void} */
  let tell = () => undefined;
  const skills = new Promise((done) => {
    tell = done;
  });
  const { view, source } = await mounted(t, undefined, { skills });
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Fix the buttons'), answer('a1', 'Fixed.\n\n👉 `$show` — update the page.')]);
  source.emit('ready');
  await settled();
  const before = view.element.querySelectorAll('button.command-mention').length;
  tell(new Set(['$show']));
  await settled();
  source.emit('entries', [prompt('u2', 'And the list?'), answer('a2', 'Done: $show it again.')]);
  await settled();

  assert.deepEqual(
    { before, after: [...view.element.querySelectorAll('button.command-mention')].map((button) => button.getAttribute('data-command')) },
    { before: 0, after: ['$show', '$show'] },
  );
});

// The end of a turn says how long it took and when it ended, by the reader's clock: day, month and time
test('mountSession_Should_SayWhenATurnEnded_BesideHowLongItTook', async (t) => {
  const ended = new Date(2026, 9, 9, 7, 2, 11).toISOString();
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Count the tests'), answer('a1', 'There are 12.'), { type: 'system', subtype: 'turn_duration', uuid: 'e1', timestamp: ended, durationMs: 41_000 }]);
  source.emit('ready');
  await settled();

  assert.equal(view.element.querySelector('.turn-end')?.textContent, '✻41s · 9 Oct, 07:02');
});

// A prompt sent from the page shows in the feed at once, as sent — the terminal took it — until Claude Code writes it
// down: then it is the prompt itself, once
test('mountSession_Should_ShowPromptSentFromPage_UntilClaudeWritesItDown', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question')]);
  source.emit('ready');
  await settled();
  const sentShown = () => [...view.element.querySelectorAll('.msg.user.sent .bubble-text')].map((bubble) => bubble.textContent);

  view.expectPrompt('Check the  limits\nagain', 'u1');
  const meanwhile = sentShown();
  source.emit('entries', [prompt('u2', 'Check the limits again')]);
  await settled();
  const after = { sent: sentShown(), prompts: [...view.element.querySelectorAll('.msg.user:not(.waiting) .bubble-text')].map((bubble) => bubble.textContent) };
  view.dispose();

  assert.deepEqual({ meanwhile, after }, { meanwhile: ['Check the  limits\nagain'], after: { sent: [], prompts: ['Question', 'Check the limits again'] } });
});

test('Of two prompts sent from the page the one written down is not shown as sent any more, the other is', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('ready');
  await settled();
  for (const words of ['Check the limits', 'Then commit']) view.expectPrompt(words, undefined);

  source.emit('entries', [prompt('u1', 'Check the limits')]);
  await settled();
  const shown = [...view.element.querySelectorAll('.msg.user.sent .bubble-text')].map((bubble) => bubble.textContent);
  view.dispose();

  assert.deepEqual(shown, ['Then commit']);
});

test('A prompt sent is looked for after the one that stood last in the feed when it went: the same words from before are not it, and each is found once', async (t) => {
  const { view, source } = await mounted(t, undefined);
  const sentShown = () => view.element.querySelectorAll('.msg.user.sent').length;
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Go on')]);
  source.emit('ready');
  await settled();
  const last = view.lastPrompt();

  view.expectPrompt('Go on', last);
  const seen = [sentShown()];
  source.emit('entries', [prompt('u2', 'Go on'), prompt('u3', 'Go on')]);
  seen.push(sentShown());
  // the answers to these came late: written down, one was, the other was not
  view.expectPrompt('Go on', last);
  seen.push(sentShown());
  view.expectPrompt('Go on', last);
  seen.push(sentShown());

  assert.deepEqual([last, seen, view.lastPrompt()], ['u1', [1, 0, 0, 1], 'u3']);
});

test('A prompt sent before the feed is all there is looked for once it is: the latest entries first, then those before them, a part at a time', async (t) => {
  const { view, feeds, source } = await mounted(t, undefined);
  const sentShown = () => view.element.querySelectorAll('.msg.user.sent').length;
  view.expectPrompt('Go on', 'u5');
  const seen = [sentShown()];

  source.emit('open');
  source.emit('earlier', { count: 4 });
  source.emit('entries', [prompt('u5', 'Go on')]);
  source.emit('ready');
  seen.push(sentShown());
  const wider = feeds[1];
  assert.ok(wider);
  const last = view.lastPrompt();
  wider.emit('open');
  wider.emit('entries', [prompt('u1', 'Go on'), prompt('u2', 'Then commit')]);
  seen.push(sentShown());
  wider.emit('entries', [prompt('u4', 'Go on'), prompt('u5', 'Go on')]);
  wider.emit('ready');
  seen.push(sentShown());
  wider.emit('entries', [prompt('u6', 'Go on')]);
  seen.push(sentShown());

  assert.deepEqual([seen, last], [[1, 1, 1, 1, 0], 'u5']);
});

test('A prompt sent after one that the feed does not go back to is looked for in all of it', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u8', 'Go on'), prompt('u9', 'Then commit')]);
  source.emit('ready');

  view.expectPrompt('Go on', 'u2');
  view.expectPrompt('Edited in the terminal since', 'u2');

  assert.equal(view.element.querySelectorAll('.msg.user.sent').length, 0);
});

// A call left without its output once the agent is at its prompt — agy, stopped, writes nothing of it — shows cut
// short, not running; the agent at work again, it runs as far as the feed can tell
test('mountSession_Should_ShowCallLeftWaiting_CutShort_WhileAgentIsAtItsPrompt', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Write the notes'), { type: 'assistant', uuid: 'a1', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: 'D:\\shop\\notes.md', content: '# Notes' } }] } }]);
  source.emit('ready');
  await settled();
  const states = () => [...view.element.querySelectorAll('.tool')].map((tool) => tool.getAttribute('data-state'));

  const working = states();
  view.agentAtPrompt(true);
  const atPrompt = states();
  view.agentAtPrompt(false);
  const again = states();

  assert.deepEqual({ working, atPrompt, again }, { working: ['pending'], atPrompt: ['stopped'], again: ['pending'] });
});

// A turn with no end while the agent is at its prompt — agy, stopped, writes nothing of it — is not at work: no
// "Working…" under it; the agent at work again, it is
test('mountSession_Should_SayNothingWorks_WhileAgentIsAtItsPrompt', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  // sent just now: a turn left alone long enough is taken for stopped anyway
  source.emit('entries', [{ ...prompt('u1', 'Write the notes'), timestamp: new Date().toISOString() }]);
  source.emit('ready');
  await settled();
  const working = () => !(view.element.querySelector('.working')?.hasAttribute('hidden') ?? true);

  const before = working();
  view.agentAtPrompt(true);
  const atPrompt = working();
  view.agentAtPrompt(false);
  const again = working();

  assert.deepEqual({ before, atPrompt, again }, { before: true, atPrompt: false, again: true });
});

// /clear, /new or /resume sent from the page: the tab goes on with another session, and what was sent and not written
// down here never will be — it is let go of
test('mountSession_Should_LetGoOfPromptsSentAndNotWrittenDown_When_TabWentOnWithAnotherSession', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question')]);
  source.emit('ready');
  await settled();
  view.expectPrompt('/new', 'u1');

  view.forgetSent();
  const shown = [...view.element.querySelectorAll('.msg.user.sent')].length;
  view.dispose();

  assert.equal(shown, 0);
});

// A slash command sent from the page that opens a dialog in the terminal — /mcp — is written down only once the dialog
// does something, and not at all when it is left with Esc: the dialog showing, the slash commands sent are let go of;
// a prompt sent stays until it is written down
test('mountSession_Should_LetGoOfSlashCommandsSent_When_TerminalShowsDialog', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question')]);
  source.emit('ready');
  await settled();
  view.expectPrompt('/mcp', 'u1');
  view.expectPrompt('Check the limits', 'u1');

  view.forgetSentCommands();
  const shown = [...view.element.querySelectorAll('.msg.user.sent .bubble-text')].map((bubble) => bubble.textContent);
  view.dispose();

  assert.deepEqual(shown, ['Check the limits']);
});

// Over the feed — above its earliest entries and the button that loads earlier ones — the page puts the conversation
// the tab went on from; another takes its place, none leaves nothing there
test('mountSession_Should_ShowLeadAboveEverything_ReplacingTheOneBefore', async (t) => {
  const { view, source } = await mounted(t, { entries: [prompt('u1', 'Question')], earlier: 3, lastActivity: undefined, savedAt: 1 });
  source.emit('open');
  source.emit('ready');
  await settled();
  /** @param {string} text */
  const lead = (text) => Object.assign(window.document.createElement('a'), { textContent: text });
  const first = () => view.element.firstElementChild?.textContent;

  view.setLead(lead('Earlier: rate limits'));
  const set = first();
  view.setLead(lead('Earlier: checkout'));
  const replaced = [first(), view.element.textContent?.includes('rate limits')];
  view.setLead(undefined);
  const cleared = view.element.textContent?.includes('checkout');
  view.dispose();

  assert.deepEqual({ set, replaced, cleared }, { set: 'Earlier: rate limits', replaced: ['Earlier: checkout', false], cleared: false });
});

// A shell command or a slash command sent from the page is written down as a command, not a prompt: it is no longer
// shown as sent then either — a shell command typed right after its "!" too
test('mountSession_Should_StopShowingCommandSentFromPage_When_ClaudeWritesItDown', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question')]);
  source.emit('ready');
  await settled();
  const sentShown = () => [...view.element.querySelectorAll('.msg.user.sent .bubble-text')].map((bubble) => bubble.textContent);

  for (const text of ["! npm run deploy -- --env 'shop prod'", '!git status', '/model opus']) view.expectPrompt(text, 'u1');
  const meanwhile = sentShown();
  source.emit('entries', [
    prompt('u2', "<bash-input> npm run deploy -- --env 'shop prod'</bash-input>"),
    prompt('u3', '<bash-input>git status</bash-input>'),
    prompt('u4', '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>'),
  ]);
  await settled();
  const after = sentShown();
  view.dispose();

  assert.deepEqual({ meanwhile, after }, { meanwhile: ["! npm run deploy -- --env 'shop prod'", '!git status', '/model opus'], after: [] });
});

// A copy kept with the viewer's token shows at once as the session itself — marked as being brought up to date under
// its latest message — and the viewer, asked from the token, sends what came since alone: no entry twice, the session
// not asked for again — a long one's copy, earlier entries not in it, as it is; the copy is kept again with the
// viewer's new token
test('mountSession_Should_GoOnFromKeptCopyWithToken_ShowingItAtOnceAsTheSession', async (t) => {
  const old = prompt('u1', 'Old question');
  const { view, source, feeds, saves, seen, markUnderFeed } = await mounted(t, { entries: [old], earlier: 900, token: 't1', lastActivity: undefined, savedAt: 1 });
  const meanwhile = { ...seen(), from: source.from, markUnderFeed: markUnderFeed() };

  source.emit('open', { resumed: true });
  source.emit('entries', [prompt('u2', 'New question')]);
  source.emit('cursor', cursor('t2', [old, prompt('u2', 'New question')], 900));
  source.emit('ready');
  await settled();
  const asked = feeds.length;
  view.dispose();

  assert.deepEqual(
    { meanwhile, after: seen(), asked, keptToken: saves.at(-1)?.token },
    { meanwhile: { prompts: ['Old question'], loading: false, updating: true, from: 't1', markUnderFeed: true }, after: { prompts: ['Old question', 'New question'], loading: false, updating: false }, asked: 1, keptToken: 't2' },
  );
});

/**
 * The session's scroller laid out as jsdom does not: an entry of the feed 100 px tall, a mark 40 px, none of it in view
 * but its bottom edge.
 * @param {{ element: HTMLElement }} view
 */
function laidOut(view) {
  const scroller = view.element.parentElement;
  assert.ok(scroller);
  Object.defineProperty(scroller, 'scrollHeight', { get: () => 100 * view.element.querySelectorAll('.thread:not([hidden]) > *').length + 40 * view.element.querySelectorAll('.updating:not([hidden])').length });
  Object.defineProperty(scroller, 'clientHeight', { get: () => 0 });
  return scroller;
}

// What shows under the feed once it is brought to the bottom — the mark of being brought up to date, under a copy kept
// — lets go of nothing: the reader did not scroll up, and what came since brings them to the latest message
test('mountSession_Should_EndAtLatestMessage_When_MarkShowsUnderCopyBroughtToBottom', async (t) => {
  const old = prompt('u1', 'Old question');
  const { view, source } = await mounted(t, { entries: [old], earlier: 0, token: 't1', lastActivity: undefined, savedAt: 1 });
  const scroller = laidOut(view);
  // the browser tells of the feed brought to the bottom as the copy showed — after the mark showed under it
  scroller.dispatchEvent(new window.Event('scroll'));

  source.emit('open', { resumed: true });
  const since = [prompt('u2', 'New question'), prompt('u3', 'Newer question')];
  source.emit('entries', since);
  source.emit('cursor', cursor('t2', [old, ...since]));
  source.emit('ready');
  await settled();
  const below = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  const jumpShown = view.element.querySelector('.jump:not([hidden])') !== null;
  view.dispose();

  assert.deepEqual({ atLatest: below <= 0, jumpShown }, { atLatest: true, jumpShown: false });
});

// The reader scrolling up is let go of the bottom: what comes next leaves them where they read, the button back to the
// latest message showing
test('A session opens at the message its reader left it at, and at its end once that is not in it any more', async (t) => {
  /** @param {string} id */
  const openedAt = async (id) => {
    const { view, source } = await mounted(t, undefined, { startAt: { kind: 'message', id, offset: -300 } });
    source.emit('open');
    source.emit('entries', [prompt('u1', 'Question'), answer('a1', 'Answer'), prompt('u2', 'And then?')]);
    source.emit('ready');
    return [view.element.parentElement?.scrollTop, view.element.querySelector('.jump')?.hasAttribute('hidden')];
  };

  assert.deepEqual([await openedAt('u1'), await openedAt('gone')], [[300, false], [0, true]]);
});

test('mountSession_Should_LeaveReaderWhereTheyRead_When_TheyScrollUp', async (t) => {
  const { view, source } = await mounted(t, undefined);
  const scroller = laidOut(view);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'First question'), prompt('u2', 'Second question'), prompt('u3', 'Third question')]);
  source.emit('ready');
  await settled();
  scroller.dispatchEvent(new window.Event('scroll'));

  scroller.scrollTop = 50;
  scroller.dispatchEvent(new window.Event('scroll'));
  source.emit('entries', [prompt('u4', 'Fourth question')]);
  await settled();
  const read = { scrollTop: scroller.scrollTop, jumpShown: view.element.querySelector('.jump:not([hidden])') !== null };
  view.dispose();

  assert.deepEqual(read, { scrollTop: 50, jumpShown: true });
});

// A copy the viewer cannot go on from — the file rewritten, another build — stays in view, marked as being brought up
// to date, while the session comes whole; then the session shows in its place, no entry twice
test('mountSession_Should_KeepCopyInView_When_ViewerCannotGoOnFromIt_ThenShowSessionWhole', async (t) => {
  const { view, source, seen } = await mounted(t, { entries: [prompt('u1', 'Old question')], earlier: 0, token: 't1', lastActivity: undefined, savedAt: 1 });

  source.emit('open', { resumed: true });
  source.emit('reset');
  const meanwhile = seen();
  const whole = [prompt('u1', 'Old question'), prompt('u9', 'Another question')];
  source.emit('entries', whole);
  source.emit('cursor', cursor('t9', whole));
  source.emit('ready');
  await settled();
  view.dispose();

  assert.deepEqual({ meanwhile, after: seen() }, { meanwhile: { prompts: ['Old question'], loading: false, updating: true }, after: { prompts: ['Old question', 'Another question'], loading: false, updating: false } });
});

// The viewer says the page should hold other entries than it does — whatever went wrong: the session is read anew from
// its start, asked for with no token, the feed out of step let go of
test('mountSession_Should_ReadSessionAnew_When_ItsCopyIsOutOfStepWithViewer', async (t) => {
  const { view, source, feeds, seen } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question')]);

  source.emit('cursor', { token: 't1', shown: 5, check: 'x' });
  const anew = feeds[1];
  assert.ok(anew);
  const whole = [prompt('u1', 'Question'), prompt('u2', 'Next question')];
  anew.emit('open');
  anew.emit('entries', whole);
  anew.emit('cursor', cursor('t2', whole));
  anew.emit('ready');
  await settled();
  view.dispose();

  assert.deepEqual({ firstLetGo: source.letGo, from: anew.from, after: seen().prompts }, { firstLetGo: true, from: undefined, after: ['Question', 'Next question'] });
});

// The stream reconnected: the feed goes on from its copy, nothing sent again; reconnected while entries past the last
// token are held — they would come twice — it starts over and the session comes whole, no entry twice either
test('mountSession_Should_GoOnAfterReconnect_FromItsCopy_OrStartOverWithEntriesPastToken', async (t) => {
  const { view, source, seen } = await mounted(t, undefined);
  const first = [prompt('u1', 'First')];
  source.emit('open');
  source.emit('entries', first);
  source.emit('cursor', cursor('t1', first));
  source.emit('ready');
  await settled();

  const goesOnFrom = source.wanted.from();
  source.emit('open', { resumed: true });
  source.emit('entries', [prompt('u2', 'Second')]);
  source.emit('cursor', cursor('t2', [...first, prompt('u2', 'Second')]));
  const wentOn = seen().prompts;
  source.emit('entries', [prompt('u3', 'Third')]);
  const pastToken = source.wanted.from();
  source.emit('open', { resumed: false });
  const whole = [...first, prompt('u2', 'Second'), prompt('u3', 'Third')];
  source.emit('entries', whole);
  source.emit('cursor', cursor('t3', whole));
  source.emit('ready');
  await settled();
  view.dispose();

  assert.deepEqual({ goesOnFrom, wentOn, pastToken, after: seen().prompts }, { goesOnFrom: 't1', wentOn: ['First', 'Second'], pastToken: undefined, after: ['First', 'Second', 'Third'] });
});

// The page's stream lost — a phone's app put away and brought back, the link gone a while — the session shown is behind
// it, and says so: under its latest message, as being brought up to date, its status no longer the one it had — not
// "Working" over a feed that stopped moving — until the stream is back and the viewer tells it is up to date again
test('mountSession_Should_SayItIsBehind_WhileTheStreamIsLostAndBack_UntilTheViewerTellsItIsUpToDate', async (t) => {
  const { view, source, seen, statuses, markUnderFeed } = await mounted(t, undefined);
  const first = [prompt('u1', 'First')];
  source.emit('open');
  source.emit('entries', first);
  source.emit('cursor', cursor('t1', first));
  source.emit('ready');
  await settled();
  const upToDate = { ...seen(), status: statuses.at(-1) };

  /** What the mark under the feed says. */
  const said = () => view.element.querySelector('.updating')?.textContent;
  source.emit('error');
  const lost = { ...seen(), status: statuses.at(-1), markUnderFeed: markUnderFeed(), said: said() };
  source.emit('open', { resumed: true });
  source.emit('entries', [prompt('u2', 'Second')]);
  const back = { ...seen(), status: statuses.at(-1), said: said() };
  source.emit('cursor', cursor('t2', [...first, prompt('u2', 'Second')]));
  source.emit('ready');
  await settled();
  view.dispose();

  assert.deepEqual(
    { upToDate, lost, back, again: { ...seen(), status: statuses.at(-1) } },
    {
      upToDate: { prompts: ['First'], loading: false, updating: false, status: 'idle' },
      lost: { prompts: ['First'], loading: false, updating: true, status: 'connecting', markUnderFeed: true, said: '✻Reconnecting…' },
      back: { prompts: ['First', 'Second'], loading: false, updating: true, status: 'connecting', said: '✻Updating…' },
      again: { prompts: ['First', 'Second'], loading: false, updating: false, status: 'idle' },
    },
  );
});

// A prompt sent from the page and written down otherwise — edited in the terminal before it went, Esc having brought it
// back to the box — will not come as it was sent: a new prompt written down in its place lets it go; the session laid
// out anew — its prompts coming again after a reset — lets go of nothing
test('mountSession_Should_LetGoOfPromptSent_When_AnotherIsWrittenDownInItsPlace', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Question')]);
  source.emit('ready');
  await settled();
  const sentShown = () => [...view.element.querySelectorAll('.msg.user.sent .bubble-text')].map((bubble) => bubble.textContent);

  view.expectPrompt('Check the limits', 'u1');
  source.emit('reset', null);
  source.emit('entries', [prompt('u1', 'Question')]);
  source.emit('cursor', cursor('t2', [prompt('u1', 'Question')]));
  await settled();
  const laidAnew = sentShown();
  source.emit('entries', [prompt('u2', 'Check the limits again — edited in the terminal')]);
  await settled();
  const after = sentShown();
  view.dispose();

  assert.deepEqual({ laidAnew, after }, { laidAnew: ['Check the limits'], after: [] });
});

/** The call of a subagent. @type {{ type: string } & Record<string, unknown>} */
const agentCall = { type: 'assistant', uuid: 'a1', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { description: 'Look', prompt: 'Look into it', subagent_type: 'Explore' } }] } };
/** Its result, what it reports. @param {Record<string, unknown>} [block] */
const agentResult = (block = { content: 'Done looking' }) => ({ type: 'user', uuid: 'u2', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', ...block }] }, toolUseResult: { status: 'completed' } });

/**
 * The viewer's answers for a test: the session's subagents, and an entry asked for whole.
 * @param {import('node:test').TestContext} t
 * @param {Record<string, () => Promise<unknown>>} replies — by the address's path
 */
function serve(t, replies) {
  const before = globalThis.fetch;
  Object.assign(globalThis, { fetch: async (/** @type {string} */ url) => new Response(JSON.stringify((await replies[new URL(url, 'http://localhost').pathname]?.()) ?? {})) });
  t.after(() => Object.assign(globalThis, { fetch: before }));
}
const subagentsListed = { '/api/subagents': async () => [{ toolUseId: 'toolu_1', agentId: 'a1' }] };

/**
 * The transcript of the subagent called, asked for in the call's row.
 * @param {HTMLElement} shown — where the call is shown
 */
async function askForTranscript(shown) {
  const header = shown.querySelector('.activity-header');
  const row = shown.querySelector('details.tool');
  assert.ok(header instanceof window.HTMLElement && row instanceof window.HTMLDetailsElement);
  header.click();
  row.open = true;
  row.dispatchEvent(new window.Event('toggle'));
  const button = row.querySelector('.open-subagent');
  assert.ok(button instanceof window.HTMLButtonElement, 'no transcript to ask for');
  button.click();
  await settled();
  return row;
}

/** A session at work, the transcript of a subagent it called opened in the call's row. @param {import('node:test').TestContext} t */
async function withTranscriptOpened(t) {
  const session = await mounted(t, undefined);
  session.source.emit('open');
  session.source.emit('entries', [prompt('u1', 'Look into it'), agentCall]);
  session.source.emit('ready');
  const row = await askForTranscript(session.view.element);
  const feed = session.feeds.find((one) => one.wanted.agent === 'a1');
  const transcript = row.querySelector('.subagent');
  assert.ok(feed && transcript, 'the transcript not opened');
  feed.emit('open');
  feed.emit('entries', [answer('s1', 'Looking')]);
  feed.emit('ready');
  /** How the row stands: the transcript in it, never taken out of the page — put back, it would be at its beginning. */
  let taken = 0;
  new window.MutationObserver((changes) => {
    taken += changes.filter((change) => [...change.removedNodes].some((node) => node.contains(transcript))).length;
  }).observe(row, { childList: true, subtree: true });
  const textOf = (/** @type {string} */ part) => row.querySelector(part)?.textContent?.trim();
  const standing = () => ({ transcript: textOf('.subagent .md.answer'), taken, followed: !feed.letGo, report: textOf('.agent-report'), told: textOf('.tool-loading'), offered: row.querySelector('.open-subagent') !== null });
  return { ...session, feed, standing };
}

// The result of a subagent's call draws the call's row anew: the transcript opened in it is what its reader reads. That of
// one sent to the background is no report, only word that it was launched
test("A subagent's transcript opened in its call's row stays in its place there as the call's result comes", async (t) => {
  serve(t, subagentsListed);
  const done = await withTranscriptOpened(t);
  const launched = await withTranscriptOpened(t);

  done.source.emit('entries', [agentResult()]);
  launched.source.emit('entries', [{ ...agentResult({ content: 'Async agent launched successfully.' }), toolUseResult: { status: 'async_launched' } }]);
  await settled();

  const stays = { transcript: 'Looking', taken: 0, followed: true, told: undefined, offered: false };
  assert.deepEqual([done.standing(), launched.standing()], [{ ...stays, report: 'Done looking' }, { ...stays, report: undefined }]);
});

// A long report is left out of the stream, and asked for as the row shows it: the transcript stays meanwhile, and stays
// if the viewer does not answer
test("A subagent's transcript stays in its place while the report left out of the stream is asked for, and if it is not got", async (t) => {
  /** @type {((entry: unknown) => void)[]} */
  const answers = [];
  const refused = { entry: false };
  serve(t, {
    ...subagentsListed,
    '/api/entry': () => {
      if (refused.entry) throw new Error('out of reach');
      return new Promise((resolve) => answers.push(resolve));
    },
  });
  const leftOut = { ...agentResult({ deferred: {} }), full: 7 };
  const { source, standing } = await withTranscriptOpened(t);
  const lost = await withTranscriptOpened(t);

  source.emit('entries', [leftOut]);
  await settled();
  const meanwhile = standing();
  answers[0]?.(agentResult());
  await settled();
  refused.entry = true;
  lost.source.emit('entries', [leftOut]);
  await settled();

  const stays = { transcript: 'Looking', taken: 0, followed: true, offered: false };
  assert.deepEqual(
    { meanwhile, got: standing(), lost: lost.standing() },
    {
      meanwhile: { ...stays, report: undefined, told: 'Loading…' },
      got: { ...stays, report: 'Done looking', told: undefined },
      lost: { ...stays, report: undefined, told: 'Could not load the output — the viewer server did not answer.' },
    },
  );
});

test("A subagent's transcript is followed no longer than the session it was opened in", async (t) => {
  /** @type {((agents: unknown) => void)[]} */
  const answers = [];
  serve(t, { '/api/subagents': () => (answers.length === 0 ? new Promise((resolve) => answers.push(resolve)) : subagentsListed['/api/subagents']()) });
  // one let go of before the viewer said which transcript it is
  const early = await mounted(t, undefined);
  early.source.emit('open');
  early.source.emit('entries', [agentCall]);
  early.source.emit('ready');
  await askForTranscript(early.view.element);
  early.view.dispose();
  answers[0]?.(await subagentsListed['/api/subagents']());
  await settled();

  const { view, feed } = await withTranscriptOpened(t);
  const open = feed.letGo;
  view.dispose();

  assert.deepEqual({ early: early.feeds.filter((one) => one.wanted.agent !== undefined).length, open, letGo: feed.letGo }, { early: 0, open: false, letGo: true });
});

// The stream back with nothing to go on from, the session comes whole again, its rows made anew: there the transcript is
// to be asked for again
test("A subagent's transcript is followed no longer than the row it was opened in", async (t) => {
  serve(t, subagentsListed);
  const { view, source, feeds, feed } = await withTranscriptOpened(t);

  source.emit('open');
  const gone = feed.letGo;
  source.emit('entries', [prompt('u1', 'Look into it'), agentCall]);
  source.emit('ready');
  await askForTranscript(view.element);
  const again = feeds.filter((one) => one.wanted.agent === 'a1').map((one) => one.letGo);

  assert.deepEqual({ gone, again }, { gone: true, again: [true, false] });
});

// What was shown stays in sight until the session has come again: its rows are gone already as a transcript is asked for
test('A transcript asked for in a row about to go is not followed', async (t) => {
  serve(t, subagentsListed);
  const { view, source, feeds } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Look into it'), agentCall]);
  source.emit('ready');
  source.emit('open');

  await askForTranscript(view.element);

  assert.equal(feeds.filter((one) => one.wanted.agent !== undefined).length, 0);
});

/** All that a page can do in the feed of a session: its bookmarks, to rewind it, to send its queue. */
const abilities = {
  bookmarks: { list: () => [], has: () => false, toggle: () => undefined, onChange: () => () => undefined, dispose: () => undefined },
  onRewind: () => undefined,
  queue: { sendNow: () => undefined, takeBack: () => undefined },
};
/** The buttons for that in a feed, by what each does. @param {Element | null | undefined} shown */
const offeredIn = (shown) => [...(shown?.querySelectorAll('.bookmark-toggle, .rewind-toggle, .waiting-send-now') ?? [])].map((button) => button.classList[0]);
/** @param {string} text */
const waiting = (text) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: at, content: text });

test("A subagent's transcript offers nothing of what can be done in the feed of the session, and the page hears nothing of it", async (t) => {
  let askedForPrompts = 0;
  serve(t, { ...subagentsListed, '/api/prompts': async () => void (askedForPrompts += 1) });
  const { view, source, feeds, heard } = await mounted(t, undefined, abilities);
  source.emit('open');
  source.emit('entries', [prompt('u1', 'Look into it'), agentCall, waiting('And the tests')]);
  source.emit('ready');
  const row = await askForTranscript(view.element);
  const offered = offeredIn(view.element);
  const before = heard.length;

  // its latest entries come first, then the rest, for which it starts over
  for (const earlier of [4, 0]) {
    const feed = feeds.filter((one) => one.wanted.agent === 'a1').at(-1);
    feed?.emit('open');
    if (earlier > 0) feed?.emit('earlier', { count: earlier });
    feed?.emit('entries', [prompt('s1', 'Look for the clock'), answer('s2', 'Looking'), { type: 'ai-title', aiTitle: 'The clock' }, waiting('And the port')]);
    feed?.emit('ready');
  }
  await settled();

  const transcript = row.querySelector('.subagent');
  assert.deepEqual([transcript?.querySelectorAll('.msg.user').length, transcript?.querySelector('.notice'), offeredIn(transcript)], [2, null, []]);
  assert.deepEqual(offered.toSorted(), ['bookmark-toggle', 'icon-button', 'rewind-toggle']);
  assert.deepEqual([heard.slice(before), askedForPrompts], [[], 0]);
});

test('The copy shown until the session comes offers nothing of what can be done in its feed, and its prompts are not told of', async (t) => {
  const { view, source, heard } = await mounted(t, { entries: [prompt('u1', 'Look into it'), answer('a1', 'Done')], earlier: 0, lastActivity: undefined, savedAt: 1 }, abilities);
  const copy = view.element.querySelector('.thread.kept');
  const inCopy = [copy?.querySelectorAll('.msg.user, .md.answer').length, copy?.querySelector('.notice'), offeredIn(copy)];
  const before = heard.includes('Look into it');

  source.emit('open');
  source.emit('entries', [prompt('u1', 'Look into it'), answer('a1', 'Done')]);
  source.emit('ready');

  assert.deepEqual([inCopy, before], [[2, null, []], false]);
  assert.deepEqual([offeredIn(view.element).toSorted(), heard.includes('Look into it')], [['bookmark-toggle', 'bookmark-toggle', 'bookmark-toggle', 'rewind-toggle'], true]);
});

test("A subagent's transcript opened in the copy kept from before goes with the copy, as the session comes or is let go of", async (t) => {
  serve(t, subagentsListed);
  const openedInCopy = async () => {
    const session = await mounted(t, { entries: [prompt('u1', 'Look into it'), agentCall], earlier: 0, lastActivity: undefined, savedAt: 1 });
    await askForTranscript(session.view.element);
    const feed = session.feeds.find((one) => one.wanted.agent === 'a1');
    assert.ok(feed, 'the transcript not opened');
    return { ...session, feed };
  };
  const come = await openedInCopy();
  const left = await openedInCopy();
  const inCopy = [come.feed.letGo, left.feed.letGo];

  come.source.emit('open');
  come.source.emit('entries', [prompt('u1', 'Look into it'), agentCall]);
  come.source.emit('ready');
  left.view.dispose();

  assert.deepEqual({ inCopy, after: [come.feed.letGo, left.feed.letGo] }, { inCopy: [false, false], after: [true, true] });
});

// Codex gives its model instructions of its own as well, and may be a while writing a prompt down
test('What the program of a session says on its own, and what it has yet to write down, is told in its name', async (t) => {
  serve(t, subagentsListed);
  const instructions = { type: 'user', uuid: 'm1', timestamp: at, isMeta: true, message: { role: 'user', content: 'Read AGENTS.md first' } };
  const { view, source, feeds } = await mounted(t, { entries: [instructions], earlier: 0, lastActivity: undefined, savedAt: 1 }, { program: 'Codex' });
  const told = () => [...view.element.querySelectorAll('.card.meta summary, .msg.sent .queued')].map((one) => one.textContent);
  const inCopy = told();

  source.emit('open');
  source.emit('entries', [instructions, agentCall]);
  source.emit('ready');
  await askForTranscript(view.element);
  const subagents = feeds.find((one) => one.wanted.agent === 'a1');
  for (const [type, data] of /** @type {const} */ ([['open'], ['entries', [instructions]], ['ready']])) subagents?.emit(type, data);
  view.expectPrompt('Check the limits', undefined);

  assert.deepEqual([inCopy, told()], [['Codex service message'], ['Codex service message', 'Codex service message', 'Sent — the terminal took it; waiting for Codex to write it down']]);
});

test("A subagent's transcript the viewer does not give is told of in its place", async (t) => {
  serve(t, {
    '/api/subagents': () => {
      throw new Error('out of reach');
    },
  });
  const { view, source } = await mounted(t, undefined);
  source.emit('open');
  source.emit('entries', [agentCall]);
  source.emit('ready');

  const row = await askForTranscript(view.element);

  assert.match(row.querySelector('.notice')?.textContent ?? 'nothing said', /the viewer did not answer/);
});

// jsdom lays nothing out and scrolls nowhere
window.Element.prototype.scrollTo = () => undefined;
/** What the feed went to last, in sight: it shows that by a flash, which each time is taken away here. @param {HTMLElement} feed */
function flashed(feed) {
  const lit = [...feed.querySelectorAll('.flash')].filter((element) => element.closest('[hidden]') === null);
  for (const element of lit) element.classList.remove('flash');
  return lit.map(({ textContent }) => textContent).join('\n');
}
/** @param {string} uuid @param {string} id @param {string} name @param {Record<string, unknown>} input @param {string} [timestamp] */
const call = (uuid, id, name, input, timestamp = at) => ({ type: 'assistant', uuid, timestamp, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });

/** @param {string} uuid @param {string} id @param {string} [timestamp] */
const result = (uuid, id, timestamp = at) => ({ type: 'user', uuid, timestamp, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] } });

test('A call that brought the rules of a folder, or at which a hook spoke, says so in its row, and with what once it is opened', async (t) => {
  /** @param {string} uuid @param {Record<string, unknown>} attachment */
  const came = (uuid, attachment) => ({ type: 'attachment', uuid, timestamp: at, attachment });
  const entries = [
    prompt('p1', 'Fix it'),
    call('c1', 't1', 'Read', { file_path: '/shop/api/a.js' }),
    result('r1', 't1'),
    came('n1', { type: 'nested_memory', path: '/shop/api/CLAUDE.md' }),
    call('c2', 't2', 'Bash', { command: 'npm test' }),
    result('r2', 't2'),
    came('h1', { type: 'hook_additional_context', hookName: 'PostToolUse:Bash', toolUseID: 't2', content: 'Two warnings.' }),
  ];
  const { view, source } = await mounted(t, undefined);
  source.emit('entries', entries);
  source.emit('ready');
  await settled();
  const summary = view.element.querySelector('.activity-header');
  assert.ok(summary instanceof window.HTMLElement);
  const told = summary.textContent;
  summary.click();
  const rows = [...view.element.querySelectorAll('.tool')].filter((row) => row instanceof window.HTMLDetailsElement);
  const marks = rows.map((row) => [...row.querySelectorAll('.tool-extra')].map((mark) => `${mark.textContent}|${mark.getAttribute('title')}`));
  for (const row of rows) {
    row.open = true;
    row.dispatchEvent(new window.Event('toggle'));
  }
  const inside = rows.map((row) => row.querySelector('.tool-came')?.textContent);

  assert.match(told ?? '', /1 command, 1 read, 1 file of rules/);
  assert.deepEqual(marks, [['+ CLAUDE.md|Rules that came with it: /shop/api/CLAUDE.md'], ['|PostToolUse:Bash hook: Two warnings.']]);
  assert.deepEqual(inside, ['Rules that came with it: api/CLAUDE.md', 'PostToolUse:Bash hook:Two warnings.']);
});

test('The feed goes to a call, its group unfolded, or to a message; what is not there is looked for by its moment', async (t) => {
  const [asked, worked, done] = ['2026-10-09T07:00:00.000Z', '2026-10-09T07:02:00.000Z', '2026-10-09T07:03:00.000Z'];
  const entries = [{ ...prompt('p1', 'Fix it'), timestamp: asked }, call('c1', 't1', 'Bash', { command: 'echo one' }, worked), result('r1', 't1', worked), call('c2', 't2', 'Bash', { command: 'echo two' }, worked), result('r2', 't2', worked), { ...answer('a1', 'Fixed.'), timestamp: done }];
  const { view, source } = await mounted(t, undefined);
  source.emit('entries', entries);
  source.emit('ready');
  await settled();
  /** @param {{ place?: string, at?: string }} where */
  const landedOn = async ({ place, at: moment }) => {
    await view.goToPlace({ place, at: moment === undefined ? undefined : Date.parse(moment) });
    return flashed(view.element);
  };

  assert.match(await landedOn({ place: 'call:t2' }), /echo two/);
  assert.match(await landedOn({ place: 'entry:a1' }), /Fixed\./);
  assert.match(await landedOn({ place: 'call:gone', at: '2026-10-09T07:02:30.000Z' }), /Fix it/);
});

test('Gone to from the end of the feed, a place stays in view as its group unfolds: the feed follows its end no more', async (t) => {
  const { view, source } = await mounted(t, undefined);
  source.emit('entries', [prompt('p1', 'Fix it'), call('c1', 't1', 'Bash', { command: 'echo one' }), result('r1', 't1'), call('c2', 't2', 'Bash', { command: 'echo two' }), result('r2', 't2')]);
  source.emit('ready');
  await settled();
  const scroller = view.element.parentElement;
  assert.ok(scroller);
  Object.defineProperties(scroller, { scrollHeight: { value: 5000 }, clientHeight: { value: 500 } });
  const grow = () => {
    for (const hear of resized) hear();
    return scroller.scrollTop;
  };
  const followed = grow();
  scroller.scrollTop = 100;
  await view.goToPlace({ place: 'call:t1', at: undefined });

  assert.deepEqual([followed, grow()], [5000, 100]);
});

test('A place in the part of the feed that is not loaded is gone to once that part is in', async (t) => {
  const { view, feeds } = await mounted(t, undefined);
  const latest = prompt('p9', 'Latest question');
  /** @param {FakeFeed | undefined} feed @param {number} count @param {readonly unknown[]} entries */
  const tell = async (feed, count, entries) => {
    for (const [type, data] of /** @type {const} */ ([['open', null], ['earlier', { count }], ['entries', entries], ['ready', null]])) feed?.emit(type, data);
    await settled();
  };
  // the latest entries, and the tail that is asked for after them
  await tell(feeds[0], 2500, [latest]);
  await tell(feeds[1], 500, [latest]);

  const going = view.goToPlace({ place: 'call:t1', at: Date.parse('2026-10-09T07:01:00.000Z') });
  await settled();
  await tell(feeds[2], 0, [call('c1', 't1', 'Bash', { command: 'echo one' }, '2026-10-09T07:01:00.000Z'), latest]);
  await going;

  assert.match(flashed(view.element), /echo one/);
});
