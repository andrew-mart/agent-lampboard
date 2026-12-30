import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document, Node: window.Node });
const { createSessionModelPicker } = await import('../public/view/session-model-picker.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);

const session = '6f1c2a3b-5d4e-4f60-8a7b-9c0d1e2f3a4b';

/** What the viewer tells of the models of each agent. */
const catalogs = {
  agy: [
    {
      name: 'Gemini 4 Hydrogen',
      defaultId: 'gemini-4-hydrogen-high',
      defaultEffort: 'high',
      efforts: ['low', 'medium', 'high', 'xhigh'].map((level) => ({ level, id: `gemini-4-hydrogen-${level}` })),
    },
    {
      name: 'Claude Opus 5.5',
      defaultId: 'claude-opus-5-5-low',
      defaultEffort: 'low',
      efforts: ['low', 'medium', 'high'].map((level) => ({ level, id: `claude-opus-5-5-${level}` })),
    },
    { name: 'Orchestrator (Neon)', defaultId: 'gemini-pro-orchestrator-neon', efforts: [] },
  ],
  codex: [
    { slug: 'gpt-test', levels: ['low', 'high', 'persistent'], defaultLevel: 'high' },
    { slug: 'gpt-other', levels: ['low', 'medium'], defaultLevel: 'medium' },
  ],
  claude: [],
};

/** @typedef {'claude' | 'codex' | 'agy'} Agent */

/** A pane at rest. @param {string} id @param {Agent} agent @returns {import('../public/model/herdr.js').HerdrPane} */
const paneOf = (id, agent) => ({ id, agent, status: 'idle', title: undefined, session: undefined, size: undefined, activity: undefined });
/**
 * The session in a pane, by its agent.
 * @param {Agent} agent
 * @param {Agent} [beside] - another one's pane, before it in the tab
 * @returns {import('../public/model/herdr.js').HerdrLayout}
 */
const runningIn = (agent, beside) => ({
  herdr: true,
  workspaces: [
    {
      id: 'w2',
      number: 1,
      label: 'web',
      status: 'idle',
      activeTab: 'w2:t1',
      tabs: [
        {
          id: 'w2:t1',
          number: 1,
          label: 'shop',
          status: 'idle',
          panes: [...(beside === undefined ? [] : [paneOf('w2:p2', beside)]), { ...paneOf('w2:p1', agent), session }],
        },
      ],
    },
  ],
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The picker in the head over a session of an agent, which runs in herdr.
 * @param {import('node:test').TestContext} t
 * @param {Agent} agent
 * @param {{ takes?: (command: string) => Promise<boolean> }} [terminal] - whether it takes a command typed into it: it does,
 *   unless told
 */
function pickerOver(t, agent, { takes = async () => true } = {}) {
  /** What was typed into the terminal. @type {string[]} */
  const typed = [];
  /** What the viewer was asked for. @type {string[]} */
  const loaded = [];
  /** What the head was told of the picker. @type {string[]} */
  const told = [];
  const { fetch } = globalThis;
  globalThis.fetch = async (address) => {
    loaded.push(String(address));
    return Response.json(address === '/api/start-choices' ? { ok: true, choices: {} } : { models: catalogs[agent] });
  };
  const picker = createSessionModelPicker(session, {
    agent,
    typeCommand(command) {
      typed.push(command);
      return takes(command);
    },
    onActiveChange: () => void told.push('active changed'),
    onOpen: () => void told.push('opened'),
  }, page.overlays);
  const host = window.document.createElement('header');
  host.append(picker.trigger, picker.panel);
  window.document.body.append(host);
  t.after(() => {
    globalThis.fetch = fetch;
    picker.dispose();
    host.remove();
  });
  picker.show(runningIn(agent));
  /** @param {string} selector */
  const texts = (selector) => [...picker.panel.querySelectorAll(selector)].map((one) => one.textContent);
  return {
    picker,
    host,
    typed,
    loaded,
    told,
    trigger: () => picker.trigger.textContent,
    said: () => texts('[role="status"]').join(),
    efforts: () => texts('.agy-effort-section:not([hidden]) button.segment'),
    /** What the panel shows as chosen: the model, and its effort. */
    chosen: () => [...texts('button.agy-model-option[aria-pressed="true"] .agy-model-name'), ...texts('.agy-effort-section:not([hidden]) button.segment[aria-pressed="true"]')],
    async open() {
      page.press(picker.trigger);
      await settled();
    },
    /** A model or an effort chosen by its name. @param {string} name */
    choose(name) {
      const named = [...picker.panel.querySelectorAll('button')].find((button) => (button.querySelector('.agy-model-name') ?? button).textContent === name);
      assert.ok(named, `no ${name} to choose`);
      named.click();
    },
  };
}

test('The picker is there while the agent of the session runs in herdr, and the models are asked for once it is opened', async (t) => {
  const over = pickerOver(t, 'agy');
  const inAgy = !over.picker.trigger.hidden;
  const before = [...over.loaded];

  await over.open();
  await over.open();
  await over.open();
  over.picker.show(runningIn('claude'));

  assert.deepEqual([inAgy, before, over.loaded, over.picker.trigger.hidden], [true, [], ['/api/agy/models'], true]);
  assert.deepEqual(over.told, ['active changed', 'opened', 'opened', 'active changed']);
});

/** @type {readonly (readonly [Agent, Agent])[]} */
const andAnother = [['claude', 'codex'], ['codex', 'claude'], ['agy', 'claude']];
for (const [agent, another] of andAnother) {
  test(`The picker of a session of ${agent} goes by the agent in its own pane, not by the one beside it`, (t) => {
    const { picker } = pickerOver(t, agent);
    const isThere = [];

    for (const layout of [runningIn(agent, another), runningIn(another, agent)]) {
      picker.show(layout);
      isThere.push(!picker.trigger.hidden);
    }

    assert.deepEqual(isThere, [true, false]);
  });
}

test('A model or an effort chosen shows at once, by /model typed into the terminal: the effort goes along as near as the model has it', async (t) => {
  const over = pickerOver(t, 'agy');
  over.picker.showCurrent('Gemini 4 Hydrogen', 'high');
  await over.open();
  const shown = [[over.trigger(), over.efforts()]];

  // the effort it runs with already is nothing to type
  for (const name of ['high', 'xhigh', 'Claude Opus 5.5', 'Orchestrator (Neon)']) {
    over.choose(name);
    shown.push([over.chosen().join(' '), over.efforts()]);
    await settled();
  }

  assert.deepEqual(shown, [
    ['Gemini 4 Hydrogenhigh', ['low', 'medium', 'high', 'xhigh']],
    ['Gemini 4 Hydrogen high', ['low', 'medium', 'high', 'xhigh']],
    ['Gemini 4 Hydrogen xhigh', ['low', 'medium', 'high', 'xhigh']],
    ['Claude Opus 5.5 high', ['low', 'medium', 'high']],
    ['Orchestrator (Neon)', []],
  ]);
  assert.deepEqual(over.typed, ['/model gemini-4-hydrogen-xhigh', '/model claude-opus-5-5-high', '/model gemini-pro-orchestrator-neon']);
});

test('What was chosen shows until the session tells that it runs on that; from then on shows what its terminal changes it to', async (t) => {
  const over = pickerOver(t, 'agy');
  over.picker.showCurrent('Gemini 4 Hydrogen', 'high');
  await over.open();
  over.choose('xhigh');

  const shown = [['Gemini 4 Hydrogen', 'high'], ['Gemini 4 Hydrogen', 'xhigh'], ['Claude Opus 5.5', 'low']].map(([model, effort]) => (over.picker.showCurrent(model, effort), over.trigger()));

  assert.deepEqual(shown, ['Gemini 4 Hydrogenxhigh', 'Gemini 4 Hydrogenxhigh', 'Claude Opus 5.5low']);
});

test('A choice the terminal does not take is taken back, and told', async (t) => {
  const over = pickerOver(t, 'agy', { takes: async () => false });
  over.picker.showCurrent('Gemini 4 Hydrogen', 'high');
  await over.open();

  over.choose('xhigh');
  await settled();

  assert.deepEqual([over.trigger(), over.chosen(), over.said()], ['Gemini 4 Hydrogenhigh', ['Gemini 4 Hydrogen', 'high'], 'Not set — the terminal did not take /model gemini-4-hydrogen-xhigh']);
});

test('A choice refused late takes back nothing chosen since', async (t) => {
  /** @type {((taken: boolean) => void)[]} */
  const answers = [];
  const over = pickerOver(t, 'agy', { takes: () => new Promise((resolve) => void answers.push(resolve)) });
  over.picker.showCurrent('Gemini 4 Hydrogen', 'high');
  await over.open();

  over.choose('Claude Opus 5.5');
  over.choose('Orchestrator (Neon)');
  await settled();
  answers[1]?.(true);
  answers[0]?.(false);
  await settled();

  assert.deepEqual([over.trigger(), over.said()], ['Orchestrator (Neon)', '']);
});

// A press in the popover keeps it open so the user can change both model and effort in one go; a press outside or Escape
// closes it — Escape alone, the agent going on, the focus back on the trigger — and so does the session's agent changing
test('The models stay open at a press among them, and close at a press elsewhere, on Escape or with the agent gone', async (t) => {
  const over = pickerOver(t, 'agy');
  over.picker.showCurrent('Gemini 4 Hydrogen', 'high');
  const now = () => ({ open: !over.picker.panel.hidden, told: over.picker.trigger.getAttribute('aria-expanded') });
  const before = page.agentStopped();

  await over.open();
  const opened = now();
  page.press(over.picker.panel.querySelector('button.agy-model-option'));
  const pressedInside = now();
  page.press(window.document.body);
  const pressedOutside = now();
  await over.open();
  page.press(over.picker.panel.querySelector('button.segment'));
  page.escape();
  const escaped = { ...now(), agentStopped: page.agentStopped() - before, focus: window.document.activeElement === over.picker.trigger };
  await over.open();
  over.picker.show(runningIn('claude'));

  const closed = { open: false, told: 'false' };
  assert.deepEqual(
    { opened, pressedInside, pressedOutside, escaped, leftAgy: now() },
    { opened: { open: true, told: 'true' }, pressedInside: { open: true, told: 'true' }, pressedOutside: closed, escaped: { ...closed, agentStopped: 0, focus: true }, leftAgy: closed },
  );
});

test('The model of a session of Claude Code is chosen in the menu that /model opens in its terminal: no list is asked for', async (t) => {
  const over = pickerOver(t, 'claude');
  const named = [over.trigger()];
  over.picker.showCurrent('claude-sonnet-5-6', 'high');
  named.push(over.trigger());

  over.picker.trigger.click();
  over.picker.trigger.click();
  await settled();
  const pressedTwice = [...over.typed];
  over.picker.trigger.click();
  await settled();
  over.picker.show({ herdr: false, workspaces: [] });

  assert.deepEqual([named, pressedTwice, over.typed, over.loaded], [['Model', 'Sonnet 5.6high'], ['/model'], ['/model', '/model'], []]);
  assert.equal(over.picker.trigger.hidden, true);
});

// While Claude Code opens its models in the terminal the header says so: a press elsewhere leaves the word there, Escape
// closes it alone, and it goes by itself once they are open
test('The word that Claude Code opens its models closes on Escape, the agent going on', async (t) => {
  /** @type {((taken: boolean) => void)[]} */
  const answers = [];
  const { picker } = pickerOver(t, 'claude', { takes: () => new Promise((resolve) => void answers.push(resolve)) });
  const said = () => (picker.panel.hidden ? '' : picker.panel.textContent);
  const before = page.agentStopped();

  page.press(picker.trigger);
  page.press(window.document.body);
  const pressedElsewhere = said();
  page.escape(window.document.body);
  const escaped = said();
  answers.shift()?.(true);
  await settled();
  page.press(picker.trigger);
  answers.shift()?.(true);
  await settled();

  assert.deepEqual(
    { pressedElsewhere, escaped, opened: said(), agentStopped: page.agentStopped() - before },
    { pressedElsewhere: 'Opening Claude Code models…', escaped: '', opened: '', agentStopped: 0 },
  );
});

test('A session of Codex changes its effort without another model, and keeps the effort with another model that has it', async (t) => {
  const over = pickerOver(t, 'codex');
  over.picker.showCurrent('gpt-test', 'high');
  await over.open();

  for (const name of ['high', 'persistent', 'gpt-other', 'low', 'gpt-test']) {
    over.choose(name);
    await settled();
  }

  assert.deepEqual(over.typed, ['/model gpt-test --reasoning=persistent', '/model gpt-other --reasoning=medium', '/model gpt-other --reasoning=low', '/model gpt-test --reasoning=low']);
  assert.equal(over.trigger(), 'gpt-testlow');
});

// What a session runs on is left alone by what is chosen for the new ones; the menu opens at the session again
test('The menu of a session of Codex goes over to what new sessions start with, and back', async (t) => {
  const over = pickerOver(t, 'codex');
  over.picker.showCurrent('gpt-test', 'high');
  await over.open();
  const scopes = () => [...over.picker.panel.querySelectorAll('.scope-choice .segment[aria-pressed="true"]')].map((one) => one.textContent);
  const shown = [[...scopes(), ...over.chosen()]];

  over.choose('New sessions');
  await settled();
  shown.push([...scopes(), ...over.chosen()]);
  over.choose('gpt-other');
  await settled();
  over.choose('This session');
  shown.push([...scopes(), ...over.chosen()]);
  over.choose('New sessions');
  page.press(over.picker.trigger);
  await over.open();
  shown.push([...scopes(), ...over.chosen()]);

  assert.deepEqual(shown, [['This session', 'gpt-test', 'high'], ['New sessions', 'As Codex is set'], ['This session', 'gpt-test', 'high'], ['This session', 'gpt-test', 'high']]);
  assert.deepEqual([over.typed, over.trigger()], [[], 'gpt-testhigh']);
});

test('The open Codex menu stays inside the header when the window narrows', async (t) => {
  const { picker, host, open } = pickerOver(t, 'codex');
  let width = 1100;
  host.getBoundingClientRect = () => new window.DOMRect(0, 0, width, 80);
  picker.trigger.getBoundingClientRect = () => new window.DOMRect(180, 10, 100, 20);
  picker.panel.getBoundingClientRect = () => new window.DOMRect(0, 80, 340, 300);
  await open();
  const wide = picker.panel.style.left;
  width = 390;
  window.dispatchEvent(new window.Event('resize'));

  assert.deepEqual([wide, picker.panel.style.left], ['180px', '42px']);
});
