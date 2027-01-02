// A session's harness in the side panel (public/view/harness-view.js, context-view.js, harness-lists.js), as its user reads and presses it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document });
const { createHarnessView } = await import('../public/view/harness-view.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);

/** @typedef {import('../public/model/harness.js').Harness} Harness */

const now = Date.UTC(2026, 2, 1, 12, 0);
/** @param {number} minutes */
const ago = (minutes) => now - minutes * 60_000;
const nothing = { times: 0, tokens: 0, gave: 0, failures: 0, ms: 0 };
const readAt = { line: 40, part: 2 };
/** What a command gave, which is the most of the context. @type {import('../public/model/harness.js').PieceTold} */
const logs = { kind: 'output', name: 'Read the logs', tokens: 6000, at: ago(20), place: 'call:t7', source: readAt };

/** A session of the shop, twenty minutes ago. @type {Harness} */
const shop = {
  agent: 'claude',
  cwd: '/shop',
  isSetUpKnown: true,
  context: {
    tokens: 10_000,
    shares: [
      { kind: 'output', tokens: 7000, sources: [{ name: 'Bash', tokens: 6500, count: 2, pieces: [logs, { kind: 'output', name: 'List the files', tokens: 500 }] }, { name: 'docs · find', tokens: 500, count: 1, pieces: [{ kind: 'output', name: 'tabs', tokens: 500 }] }] },
      { kind: 'thinking', tokens: 0, sources: [{ name: 'Thinking', tokens: 0, count: 9, pieces: [{ kind: 'thinking', name: 'Thinking', tokens: 300, at: ago(25), source: { line: 50, part: 0 } }] }] },
      { kind: 'rules', tokens: 3000, sources: [{ name: '/shop/CLAUDE.md', tokens: 3000, count: 1, pieces: [{ kind: 'rules', name: '/shop/CLAUDE.md', path: '/shop/CLAUDE.md', tokens: 3000 }] }] },
    ],
    largest: [logs],
    repeated: [],
    requests: [
      { at: ago(30), tokens: 4000, cached: 0, grown: 4000, isAnew: true, most: undefined },
      { at: ago(20), tokens: 10_000, cached: 4000, grown: 6000, isAnew: false, most: logs },
    ],
    cacheLosses: [],
  },
  rules: [
    { key: 'rules:/shop/CLAUDE.md', path: '/shop/CLAUDE.md', scope: 'project', state: 'read', times: 1, tokens: 3000, copies: 1 },
    { key: 'rules:/shop/api/CLAUDE.md', path: '/shop/api/CLAUDE.md', scope: 'folder', state: 'unread', why: 'by-command', times: 0, tokens: 0, copies: 0 },
  ],
  skills: [
    { key: 'skill:tidy', name: 'tidy', about: 'Cleans up.', source: 'personal', path: '/home/ann/.claude/skills/tidy/SKILL.md', state: 'on', times: 1, listed: 40, opened: 900, line: { line: 7, part: 0 } },
    { key: 'skill:kit:plan', name: 'kit:plan', about: 'Plans.', source: 'kit', plugin: 'kit@official', state: 'on', times: 0, listed: 30, opened: 0 },
  ],
  servers: [{ key: 'server:plugin_kit_docs', name: 'plugin:kit:docs', scope: 'plugin', how: 'docs', isOff: false, plugin: 'kit@official', status: 'connected', tools: 2, ...nothing, times: 1, tokens: 200, gave: 500 }],
  hooks: [{ key: 'hook:PostToolUse:node lint.cjs', event: 'PostToolUse', type: 'command', runs: 'node lint.cjs', scope: 'user', places: [{ runsFor: 'Bash', path: '/home/ann/.claude/settings.json', line: 9 }, { runsFor: 'Edit', path: '/shop/.claude/settings.json', line: 3 }], ...nothing, times: 2, gave: 120, matched: 2 }],
  plugins: [{ id: 'kit@official', name: 'kit', marketplace: 'official', isOn: true, brings: { skills: 1, servers: 1, hooks: 0, agents: 0 } }],
  firings: [
    { of: 'rules', key: 'rules:/shop/CLAUDE.md', name: '/shop/CLAUDE.md', why: 'start', at: ago(31), tokens: 3000 },
    { of: 'skill', key: 'skill:tidy', name: 'tidy', why: 'agent', at: ago(25), place: 'call:t3', tokens: 900 },
    { of: 'hook', key: 'hook:PostToolUse:node lint.cjs', name: 'PostToolUse:Bash', why: 'Bash', at: ago(22), place: 'call:t6', tokens: 60 },
    { of: 'hook', key: 'hook:PostToolUse:node lint.cjs', name: 'PostToolUse:Bash', why: 'Bash', at: ago(20), place: 'call:t7', tokens: 60 },
  ],
};

/**
 * The view over a session, and what it had done there.
 * @param {{ harness?: Harness, switched?: { command: string | undefined } | { error: string }, types?: boolean }} [session] - types: a command
 *   typed into its terminal is taken there
 */
async function viewOf({ harness = shop, switched = { command: undefined }, types = true } = {}) {
  /** @type {unknown[]} */
  const done = [];
  const told = { harness };
  const view = createHarnessView(page.overlays);
  /** @param {() => Promise<Harness | undefined>} load @returns {import('../public/view/harness-view.js').HarnessSource} */
  const sourceOf = (load) => ({
    load,
    text: async (place) => (done.push(['text', place]), place.line === 50 ? '' : 'GET /cart 500'),
    switchTo: async (asked) => (done.push(['switch', asked]), switched),
    typeCommand: async (command) => (done.push(['type', command]), types),
    askAside: () => void done.push(['ask']),
    goTo: (place) => void done.push(['go', place]),
    windowSize: () => 200_000,
    now: () => now,
  });
  window.document.body.replaceChildren(view.element);
  view.follow(sourceOf(async () => told.harness));
  await view.reload();
  const all = (/** @type {string} */ selector) => [...view.element.querySelectorAll(selector)].filter((one) => one instanceof window.HTMLElement);
  /** The rows there are, each as it reads but for the moment, which the time zone decides. */
  const rows = () => all('.harness-row-head, .harness-firing').map((row) => [...row.children].map(({ textContent }) => textContent ?? '').filter((words) => words !== '' && !/^\d+ \w+, \d+:\d+$/.test(words)).join(' | '));
  const row = (/** @type {string} */ name) => all('.harness-row-head, .harness-firing').find((one) => one.textContent?.includes(name)) ?? assert.fail(`no row ${name}`);
  return {
    view,
    done,
    told,
    sourceOf,
    all,
    rows,
    row,
    words: (/** @type {string} */ selector) => all(selector).map(({ textContent }) => textContent),
    openTab: (/** @type {string} */ name) => page.press(all('.harness-tab').find(({ textContent }) => textContent?.startsWith(name))),
    press: (/** @type {string} */ name) => page.press(row(name)),
  };
}
/** What was asked for meanwhile is done. */
const settled = () => new Promise((resolve) => void setImmediate(resolve));

test('The context is told by its shares, each with its sources, and a piece with its text as the model has it', async () => {
  const { rows, press, words, done } = await viewOf();
  const atFirst = rows();
  press('Tool output');
  press('Bash');
  press('Read the logs');
  await settled();

  assert.deepEqual(words('.harness-total'), ['10k of 200k tokens · 190k left']);
  assert.deepEqual(atFirst.slice(0, 3), ['Tool output | 70% | 7k', 'Thinking | <1%', 'Rules and memory | 30% | 3k']);
  assert.deepEqual(rows().slice(1, 5), ['Bash | × 2 | 7k', 'Read the logs | 6k', 'List the files | 500', 'docs · find | × 1 | 500']);
  assert.deepEqual([words('.harness-text'), done], [['GET /cart 500'], [['text', readAt]]]);
});

test('What is all of one source is told piece by piece at once, and that there were more of them; one that has no words says why', async () => {
  const { rows, press, words, all } = await viewOf();
  press('Thinking');
  page.press(all('.harness-row-more .harness-row-head')[0]);
  await settled();

  assert.deepEqual([rows()[2], words('.harness-row-more > .harness-about')], ['Thinking | 300', ['The largest 1 of 9.']]);
  assert.match(words('.harness-text')[0] ?? '', /keeps no words of it/);
});

test('What was unfolded stays so as the context grows, its text not read anew, and nothing is drawn while nothing changed', async () => {
  const { view, told, press, words, done, all } = await viewOf();
  press('Tool output');
  press('Bash');
  press('Read the logs');
  await settled();
  const [text] = all('.harness-text');
  await view.reload();
  const isSame = all('.harness-text')[0] === text;
  assert.ok(shop.context);
  told.harness = { ...shop, context: { ...shop.context, tokens: 20_000 } };
  await view.reload();
  await settled();

  assert.deepEqual([isSame, words('.harness-total strong'), words('.harness-text'), done.length], [true, ['20k'], ['GET /cart 500'], 1]);
});

test('A piece and whatever came into use lead to their places in the feed', async () => {
  const { all, openTab, press, done } = await viewOf();
  page.press(all('.harness-go')[0]);
  openTab('Events');
  press('tidy');
  press('shop/CLAUDE.md');

  assert.deepEqual(done, [['go', { place: 'call:t7', at: ago(20) }], ['go', { place: 'call:t3', at: ago(25) }], ['go', { place: undefined, at: ago(31) }]]);
});

test('How the context grew is told request by request as the chart is pointed at, and a press goes to what came with it', async () => {
  const { all, words, done } = await viewOf();
  const [plot] = all('.context-chart-plot');
  // nothing is laid out here: the chart is taken to be a pixel wide, its first request at its left and the last at its right
  const at = (/** @type {string} */ type, /** @type {number} */ clientX) => plot?.dispatchEvent(new window.PointerEvent(type, { clientX, bubbles: true }));
  at('pointermove', 1);
  const pointed = words('.context-chart-told')[0]?.replace(/^.* · /, '');
  at('click', 1);
  at('pointerleave', 1);

  assert.equal(pointed, '10k, +6k, most of it Read the logs 6k');
  assert.match(words('.context-chart-told')[0] ?? '', /^Highest 10k of 200k/);
  assert.deepEqual(done, [['go', { place: 'call:t7', at: ago(20) }]]);
});

test('What came into use is told the latest first: what came again and again is one row, and of the kinds pressed alone', async () => {
  const { openTab, rows, press, all } = await viewOf();
  openTab('Events');
  const everything = rows();
  press('lint.cjs');
  const unfolded = rows().slice(0, 3);
  page.press(all('.harness-kind').find(({ textContent }) => textContent === 'Skills'));

  assert.deepEqual(everything, ['lint.cjs | twice | 120', 'tidy | opened by the agent | 900', '/shop/CLAUDE.md | read at the start | 3k']);
  assert.deepEqual(unfolded, ['lint.cjs | twice | 120', 'PostToolUse:Bash | 60', 'PostToolUse:Bash | 60']);
  assert.deepEqual(rows(), ['tidy | opened by the agent | 900']);
});

test('The rules that the session goes by stand apart from those that it does not see, with why; it can be asked which it went by', async () => {
  const { openTab, all, words, done } = await viewOf();
  openTab('Rules');
  page.press(all('.harness-ask')[0]);

  assert.deepEqual(all('.harness-section').map((section) => [...section.querySelectorAll('.harness-heading, .harness-name')].map(({ textContent }) => textContent)), [['The session goes by', '/shop/CLAUDE.md'], ['It does not see', 'api/CLAUDE.md']]);
  assert.match(words('.harness-section > .harness-about')[0] ?? '', /by commands alone/);
  assert.deepEqual(done, [['ask']]);
});

test('What is turned off says what becomes of it: the command it takes is typed in the session, or is to be typed by its user', async () => {
  const typed = await viewOf({ switched: { command: '/mcp disable plugin:kit:docs' } });
  typed.openTab('MCP');
  page.press(typed.all('.harness-toggle')[0]);
  await settled();
  const [saidTyped] = typed.words('.harness-said');
  const untyped = await viewOf({ switched: { command: '/reload-plugins' }, types: false });
  untyped.openTab('Plugins');
  page.press(untyped.all('.harness-toggle')[0]);
  await settled();
  const [saidUntyped] = untyped.words('.harness-said');

  assert.deepEqual(typed.done, [['switch', { of: 'server', key: 'server:plugin_kit_docs', isOn: false }], ['type', '/mcp disable plugin:kit:docs']]);
  assert.match(saidTyped ?? '', /^\/mcp disable plugin:kit:docs is typed in the session\./);
  assert.match(saidUntyped ?? '', /^Type \/reload-plugins in a session/);
});

test('What a switch takes is typed in the session that it was pressed over, though another is open by then', async () => {
  const { view, openTab, all, words, done, sourceOf } = await viewOf();
  /** @type {(outcome: { command: string }) => void} */
  let answer = () => undefined;
  view.follow({ ...sourceOf(async () => shop), switchTo: () => new Promise((resolve) => void (answer = resolve)), typeCommand: async (command) => (done.push(['type in the cart', command]), true) });
  await view.reload();
  openTab('MCP');
  page.press(all('.harness-toggle')[0]);
  view.follow(sourceOf(async () => shop));
  await view.reload();
  answer({ command: '/mcp disable docs' });
  await settled();

  assert.deepEqual([done, words('.harness-said')], [[['type in the cart', '/mcp disable docs']], ['']]);
});

test('What the viewer refuses is told with why, and nothing is typed', async () => {
  const { openTab, all, words, done } = await viewOf({ switched: { error: 'no-json' } });
  openTab('Hooks');
  page.press(all('.harness-toggle')[0]);
  await settled();

  assert.deepEqual([words('.harness-said'), done], [['Not changed: the settings file is no valid JSON now: mend it first.'], [['switch', { of: 'hook', key: 'hook:PostToolUse:node lint.cjs', isOn: false }]]]);
});

test('How the agent sees a skill is chosen for all projects or for this one; one that a plugin brings goes by the plugin', async () => {
  const { openTab, all, done } = await viewOf();
  openTab('Skills');
  const states = all('.harness-state');
  page.press(states[0]);
  const choices = [...window.document.querySelectorAll('.context-menu [role^="menuitem"]')];
  page.press(choices.find(({ textContent }) => textContent === 'Name only in this project'));
  await settled();

  assert.deepEqual(states.map((state) => state instanceof window.HTMLButtonElement && state.disabled), [false, true]);
  assert.deepEqual(done, [['switch', { of: 'skill', key: 'skill:tidy', state: 'name-only', scope: 'project' }]]);
});

test('A hook is one row wherever it is set up, and tells each place once it is unfolded', async () => {
  const { openTab, rows, press, words } = await viewOf();
  openTab('Hooks');
  press('lint.cjs');

  assert.equal(rows()[0], 'lint.cjs | Bash | +1 | yours | for 2 calls · spoke twice | 120');
  assert.deepEqual(words('.harness-row-more > .harness-about'), ['.claude/settings.json:9 for Bash', '.claude/settings.json:3 for Edit']);
});

test('With another session open, what was asked for of the one before is not drawn', async () => {
  const { view, sourceOf, words } = await viewOf();
  /** @type {(harness: Harness) => void} */
  let tell = () => undefined;
  view.follow(sourceOf(() => new Promise((resolve) => void (tell = resolve))));
  const late = view.reload();
  view.follow(sourceOf(async () => ({ ...shop, context: undefined })));
  await view.reload();
  tell(shop);
  await late;

  assert.match(words('.harness-body')[0] ?? '', /^Nothing was sent to the model yet/);
});
