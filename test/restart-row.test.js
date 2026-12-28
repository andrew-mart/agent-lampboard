import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
// the icons are drawn as their module loads: the DOM is set up first
Object.assign(globalThis, { window, document: window.document });
const { createRestartRow } = await import('../public/view/restart-row.js');

/** @typedef {import('../public/model/herdr.js').HerdrLayout} HerdrLayout */
/** @typedef {import('../public/model/herdr-commands.js').Done} Done */

const session = '6f1c2a3b-5d4e-4f60-8a7b-9c0d1e2f3a4b';
/** The session in a tab of herdr. @param {'claude' | 'codex' | 'agy'} agent @param {Partial<HerdrLayout>} [viewer] @returns {HerdrLayout} */
const runningIn = (agent, viewer = {}) => ({
  herdr: true,
  ...viewer,
  workspaces: [
    {
      id: 'w2',
      number: 1,
      label: 'web',
      status: 'idle',
      activeTab: 'w2:t1',
      tabs: [{ id: 'w2:t1', number: 1, label: 'shop', status: 'idle', panes: [{ id: 'w2:p1', agent, status: 'idle', title: undefined, session, size: undefined, activity: undefined }] }],
    },
  ],
});
/** @type {HerdrLayout} */
const inNoTab = { herdr: true, workspaces: [] };
/** What a viewer may have for a restart, agy apart. @satisfies {Partial<HerdrLayout>} */
const forClaude = { restartEnv: ['SHOP_ENV=test'], claudeGpt: /** @type {const} */ (true) };
/** @satisfies {Partial<HerdrLayout>} */
const all = { ...forClaude, agy: /** @type {const} */ (true) };

/** Lets what was started on its own come to its end. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/** Where the session compacts, as the viewer keeps it. @type {Promise<string | undefined>} */
let kept = Promise.resolve(undefined);
beforeEach(() => {
  kept = Promise.resolve(undefined);
});
globalThis.fetch = async () => Response.json({ compactAt: await kept });

/** @param {(asked: readonly unknown[]) => Promise<Done>} [comes] - of what is asked of herdr */
function rowOfSession(comes = async () => ({ ok: true })) {
  /** @type {unknown[][]} */
  const asked = [];
  /** Where the page is led. @type {string[]} */
  const led = [];
  const { row, show } = createRestartRow(session, {
    carryOut: /** @type {import('../public/model/herdr-commands.js').CarryOut} */ ((...command) => (asked.push(command), comes(command))),
    willLead: () => (hash) => led.push(hash) > 0,
  });
  const buttons = () => [...row.querySelectorAll('button')].filter((button) => !button.hidden);
  const box = row.querySelector('input');
  assert.ok(box);
  return {
    asked,
    led,
    box,
    /** @param {HerdrLayout} layout @param {boolean} [isThroughGpt] */
    show: (layout, isThroughGpt = false) => show(layout, { isThroughGpt }),
    /** What the row is called, and what it offers. */
    offers: () => [row.querySelector('dt')?.textContent, ...buttons().map((button) => button.textContent)],
    /** @param {string} words */
    button: (words) => buttons().find((button) => button.textContent === words) ?? assert.fail(`no ${words} among ${buttons().map((button) => button.textContent).join(', ')}`),
    /** @param {string} words */
    async pressTwice(words) {
      const button = this.button(words);
      button.click();
      button.click();
      await settled();
    },
  };
}

test('A session is offered the restarts its agent and the viewer have, and the way out to the shell', () => {
  const row = rowOfSession();
  /** @param {[HerdrLayout, boolean?]} known */
  const offeredIn = (...known) => (row.show(...known), row.offers());

  assert.deepEqual(
    [
      offeredIn(inNoTab),
      offeredIn(runningIn('claude')),
      offeredIn(runningIn('claude', { restartEnv: [] })),
      offeredIn(runningIn('claude', all)),
      offeredIn(runningIn('claude', all), true),
      offeredIn(runningIn('codex', all)),
      offeredIn(runningIn('agy', all)),
      offeredIn(runningIn('agy', forClaude)),
    ],
    [
      ['Exit'],
      ['Restart', 'Restart the session', 'Exit to the terminal'],
      ['Restart', 'Restart the session', 'Exit to the terminal'],
      ['Restart', 'Restart the session', 'Restart with SHOP_ENV=test', 'Restart in Claude GPT', 'Exit to the terminal'],
      ['Restart', 'Restart the session', 'Restart with SHOP_ENV=test', 'Restart in Claude Code', 'Exit to the terminal'],
      ['Restart', 'Restart the session', 'Exit to the terminal'],
      ['Restart', 'Restart the session', 'Exit to the terminal'],
      ['Exit', 'Exit to the terminal'],
    ],
  );
});

test('A button says on hover whose agent quits, how the session goes on, and that a second press does it', () => {
  const row = rowOfSession();
  row.show(runningIn('claude', all));
  const inClaude = ['Restart with SHOP_ENV=test', 'Restart in Claude GPT'].map((words) => row.button(words).title);
  row.show(runningIn('agy', all));
  const restart = row.button('Restart the session');
  const ready = restart.title;
  restart.click();

  const quits = 'quits in its tab — its turn and background commands end — and resumes the session there';
  assert.deepEqual([...inClaude, ready, restart.title, row.button('Exit to the terminal').title], [
    `Restart the session: Claude Code ${quits}, with SHOP_ENV=test`,
    `Restart the session: Claude Code ${quits} through GPT`,
    `Restart the session: Antigravity CLI ${quits}`,
    `Press again to restart: Antigravity CLI ${quits}`,
    'Exit to the terminal: Antigravity CLI quits in its tab — its turn and background commands end — and the tab stays at its shell',
  ]);
});

test('A second press restarts the session, as the button pressed says', async () => {
  const row = rowOfSession();
  row.show(runningIn('claude', all));

  row.button('Restart the session').click();
  const pressedOnce = [row.offers()[1], row.asked.length];
  row.button('Press again to restart').click();
  await settled();
  await row.pressTwice('Restart with SHOP_ENV=test');
  await row.pressTwice('Restart in Claude GPT');
  row.show(runningIn('claude', all), true);
  await row.pressTwice('Restart in Claude Code');

  assert.deepEqual(pressedOnce, ['Press again to restart', 0]);
  assert.deepEqual(row.asked, [
    ['restartSession', { session, variables: 'none', launcher: 'as-it-ran' }],
    ['restartSession', { session, variables: 'given', launcher: 'as-it-ran' }],
    ['restartSession', { session, variables: 'none', launcher: 'claude-gpt' }],
    ['restartSession', { session, variables: 'none', launcher: 'claude' }],
  ]);
});

test('A press no second one follows within a few seconds is forgotten', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const row = rowOfSession();
  row.show(runningIn('claude'));

  for (const button of [row.button('Restart the session'), row.button('Exit to the terminal')]) button.click();
  t.mock.timers.tick(4000);
  const soon = row.offers();
  t.mock.timers.tick(2000);

  assert.deepEqual([soon, row.offers()], [['Restart', 'Press again to restart', 'Press again to exit'], ['Restart', 'Restart the session', 'Exit to the terminal']]);
});

test('What was pressed once asks for the second press though herdr is looked at meanwhile, and no more once the session is in no tab', () => {
  const row = rowOfSession();
  row.show(runningIn('claude'));
  for (const button of [row.button('Restart the session'), row.button('Exit to the terminal')]) button.click();

  row.show(runningIn('claude'));
  const looked = row.offers();
  row.show(inNoTab);
  row.show(runningIn('claude'));

  assert.deepEqual([looked, row.offers()], [['Restart', 'Press again to restart', 'Press again to exit'], ['Restart', 'Restart the session', 'Exit to the terminal']]);
});

test('Herdr is asked once while it is at a restart, or has the agent quit', async () => {
  const row = rowOfSession(() => new Promise(() => undefined));
  row.show(runningIn('claude'));

  for (const words of ['Restart the session', 'Exit to the terminal']) for (let time = 0; time < 2; time += 1) await row.pressTwice(words);

  assert.deepEqual(row.asked.map(([name]) => name), ['restartSession', 'exitSession']);
});

test('A restart that failed says so until it is pressed again', async () => {
  const row = rowOfSession(async () => ({ ok: false, error: 'failed' }));
  row.show(runningIn('claude'));

  await row.pressTwice('Restart the session');
  row.show(runningIn('claude'));
  const failed = row.offers()[1];
  row.button('Not restarted — try again').click();

  assert.deepEqual([failed, row.offers()[1]], ['Not restarted — try again', 'Press again to restart']);
});

// herdr takes a few seconds to see the agent gone, and tells it in the tab until then
test('An agent that quit is not asked to quit again while herdr tells it in its tab still', async () => {
  /** @type {Done[]} */
  const outcomes = [{ ok: false, error: 'failed' }, { ok: true }];
  const row = rowOfSession(async () => outcomes.shift() ?? { ok: true });
  row.show(runningIn('codex'));
  const said = [];

  await row.pressTwice('Exit to the terminal');
  said.push(row.offers().at(-1));
  await row.pressTwice('Not exited — try again');
  row.show(runningIn('codex'));
  said.push(row.offers().at(-1));
  await row.pressTwice('Exited to the terminal');
  row.show(inNoTab);
  row.show(runningIn('codex'));
  said.push(row.offers().at(-1));

  assert.deepEqual(said, ['Not exited — try again', 'Exited to the terminal', 'Exit to the terminal']);
  assert.deepEqual(row.asked, Array(2).fill(['exitSession', { session }]));
});

test('The page goes on to the pane the agent ran in once it quit, though herdr tells the session in none by then', async () => {
  const quit = rowOfSession(async () => (quit.show(inNoTab), { ok: true }));
  const stayed = rowOfSession(async () => ({ ok: false, error: 'failed' }));

  for (const row of [quit, stayed]) {
    row.show(runningIn('claude'));
    await row.pressTwice('Exit to the terminal');
  }

  assert.deepEqual([quit.led, stayed.led], [['#/pane/w2:p1'], []]);
});

test('A session of agy is restarted with the threshold it compacts at: the one kept, or the one typed; what is none restarts nothing', async () => {
  kept = Promise.resolve('800K');
  const row = rowOfSession();
  row.show(runningIn('agy', all));
  await settled();
  const marked = [];

  for (const typed of [undefined, ' 0.5m ', '', 'rm -rf ~', '80%']) {
    if (typed !== undefined) {
      row.box.value = typed;
      row.box.dispatchEvent(new window.Event('input', { bubbles: true }));
    }
    marked.push(row.box.classList.contains('invalid'));
    await row.pressTwice(typed === '80%' ? 'Not restarted — try again' : 'Restart the session');
  }

  assert.deepEqual(marked, [false, false, false, true, false]);
  assert.deepEqual(row.asked.map(([, parts]) => parts), ['800K', '0.5M', null, '80%'].map((compactAt) => ({ session, variables: 'none', launcher: 'as-it-ran', compactAt })));
});

test('The threshold is asked for with a session of agy alone, and one typed before the one kept comes stays', async () => {
  let tell = (/** @type {string} */ _) => {};
  kept = new Promise((resolve) => void (tell = resolve));
  const row = rowOfSession();
  const isThere = [runningIn('claude', all), runningIn('agy', forClaude), runningIn('agy', all)].map((layout) => (row.show(layout), !row.box.hidden));

  row.box.value = '70%';
  row.box.dispatchEvent(new window.Event('input', { bubbles: true }));
  tell('800K');
  await settled();

  assert.deepEqual([isThere, row.box.value], [[false, false, true], '70%']);
});
