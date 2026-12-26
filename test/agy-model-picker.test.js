import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document, Node: window.Node });
const { createAgyModelPicker } = await import('../public/view/agy-model-picker.js');

const { createSessionModelPicker } = await import('../public/view/session-model-picker.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);

const session = '6f1c2a3b-5d4e-4f60-8a7b-9c0d1e2f3a4b';

/** @type {readonly import('../public/model/agy-models.js').AgyModel[]} */
const catalog = [
  {
    name: 'Gemini 4 Hydrogen',
    defaultId: 'gemini-4-hydrogen-high',
    defaultEffort: 'high',
    efforts: [
      { level: 'low', id: 'gemini-4-hydrogen-low' },
      { level: 'medium', id: 'gemini-4-hydrogen-medium' },
      { level: 'high', id: 'gemini-4-hydrogen-high' },
      { level: 'xhigh', id: 'gemini-4-hydrogen-xhigh' },
    ],
  },
  {
    name: 'Claude Opus 5.5',
    defaultId: 'claude-opus-5-5-low',
    defaultEffort: 'low',
    efforts: [
      { level: 'low', id: 'claude-opus-5-5-low' },
      { level: 'medium', id: 'claude-opus-5-5-medium' },
      { level: 'high', id: 'claude-opus-5-5-high' },
    ],
  },
  {
    name: 'Orchestrator (Neon)',
    defaultId: 'gemini-pro-orchestrator-neon',
    efforts: [],
  },
];

/** @param {'claude' | 'codex' | 'agy'} agent @returns {import('../public/model/herdr.js').HerdrLayout} */
const runningIn = (agent) => ({
  herdr: true,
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

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Mount a picker in the document body, recording every `/model <id>` sent and every catalog load.
 * @param {{ takes?: boolean, models?: readonly import('../public/model/agy-models.js').AgyModel[] }} [options]
 */
function pickerOf({ takes = true, models = catalog } = {}) {
  /** @type {string[]} */
  const sent = [];
  let loads = 0;
  let activeChanges = 0;
  let opens = 0;
  const host = window.document.createElement('header');
  const picker = createAgyModelPicker(session, {
    load: async () => {
      loads += 1;
      return models;
    },
    set: async (modelId) => {
      sent.push(modelId);
      return takes;
    },
    onActiveChange: () => {
      activeChanges += 1;
    },
    onOpen: () => {
      opens += 1;
    },
  }, page.overlays);
  host.append(picker.trigger, picker.panel);
  window.document.body.append(host);
  const effortButtons = () => [...picker.panel.querySelectorAll('.agy-effort-section button.segment')];
  const pressedEffort = () => effortButtons().filter((one) => one.getAttribute('aria-pressed') === 'true').map((one) => one.textContent);
  const pressedModel = () => [...picker.panel.querySelectorAll('button.agy-model-option[aria-pressed="true"] .agy-model-name')].map((one) => one.textContent);
  /** @param {string} level */
  const clickEffort = (level) => {
    const button = effortButtons().find((one) => one.textContent === level);
    assert.ok(button instanceof window.HTMLButtonElement, `no effort button ${level}`);
    button.click();
  };
  /** @param {string} name */
  const clickModel = (name) => {
    const button = [...picker.panel.querySelectorAll('button.agy-model-option')].find((one) => one.querySelector('.agy-model-name')?.textContent === name);
    assert.ok(button instanceof window.HTMLButtonElement, `no model button ${name}`);
    button.click();
  };
  const cleanup = () => {
    picker.dispose();
    host.remove();
  };
  return { picker, sent, loads: () => loads, activeChanges: () => activeChanges, opens: () => opens, effortButtons, pressedEffort, pressedModel, clickEffort, clickModel, cleanup };
}

// The header picker appears only for a live agy session in herdr, loads models lazily when opened, filters effort
// buttons to what the active model supports, switches effort and model optimistically via `/model <slug>`, skips
// no-op clicks, and hides efforts for models without effort (Orchestrators)
test('agyModelPicker_Should_ShowOnlyForLiveAgy_LoadModelsOnOpen_AndSwitchEffortAndModelOptimistically', async (t) => {
  const ctx = pickerOf();
  t.after(ctx.cleanup);

  ctx.picker.show(runningIn('claude'));
  const inClaude = ctx.picker.trigger.hidden;
  ctx.picker.show(runningIn('agy'));
  ctx.picker.showCurrent('Gemini 4 Hydrogen', 'high');
  const triggerBefore = ctx.picker.trigger.textContent;
  const loadsBeforeOpen = ctx.loads();

  ctx.picker.trigger.click();
  await settled();
  const hydrogenEfforts = ctx.effortButtons().map((one) => one.textContent);

  // Clicking already-active effort is a no-op
  ctx.clickEffort('high');
  await settled();
  // Switching effort to xhigh sends the exact xhigh slug and lights it immediately
  ctx.clickEffort('xhigh');
  const afterXhighTrigger = ctx.picker.trigger.textContent;
  const afterXhighPressed = ctx.pressedEffort();
  await settled();
  // Switching from xhigh to Claude Opus 5.5 picks high (nearest supported), updating effort buttons to low..high
  ctx.clickModel('Claude Opus 5.5');
  const opusEfforts = ctx.effortButtons().map((one) => one.textContent);
  const opusPressed = { model: ctx.pressedModel(), effort: ctx.pressedEffort() };
  await settled();
  // Switching to Orchestrator hides the effort section altogether
  ctx.clickModel('Orchestrator (Neon)');
  const effortSection = ctx.picker.panel.querySelector('.agy-effort-section');
  const orchestratorEffortHidden = effortSection instanceof window.HTMLElement && effortSection.hidden;
  await settled();
  // Confirming via session status keeps the active state clean
  ctx.picker.showCurrent('Orchestrator (Neon)', undefined);

  assert.deepEqual(
    {
      inClaude,
      inAgy: !ctx.picker.trigger.hidden,
      activeChanges: ctx.activeChanges(),
      opens: ctx.opens(),
      loadsBeforeOpen,
      loadsAfterOpen: ctx.loads(),
      triggerBefore,
      hydrogenEfforts,
      afterXhighTrigger,
      afterXhighPressed,
      opusEfforts,
      opusPressed,
      orchestratorEffortHidden,
      sent: ctx.sent,
    },
    {
      inClaude: true,
      inAgy: true,
      activeChanges: 1,
      opens: 1,
      loadsBeforeOpen: 0,
      loadsAfterOpen: 1,
      triggerBefore: 'Gemini 4 Hydrogenhigh',
      hydrogenEfforts: ['low', 'medium', 'high', 'xhigh'],
      afterXhighTrigger: 'Gemini 4 Hydrogenxhigh',
      afterXhighPressed: ['xhigh'],
      opusEfforts: ['low', 'medium', 'high'],
      opusPressed: { model: ['Claude Opus 5.5'], effort: ['high'] },
      orchestratorEffortHidden: true,
      sent: ['gemini-4-hydrogen-xhigh', 'claude-opus-5-5-high', 'gemini-pro-orchestrator-neon'],
    },
  );
});

// When the terminal refuses `/model <id>`, the picker reverts to the session's real model and effort and reports the
// refusal; a late refusal from an earlier click does not undo a newer selection
test('agyModelPicker_Should_RevertOnRefusal_AndIgnoreStaleRefusalAfterNewerPick', async (t) => {
  const refused = pickerOf({ takes: false });
  t.after(refused.cleanup);
  refused.picker.show(runningIn('agy'));
  refused.picker.showCurrent('Gemini 4 Hydrogen', 'high');
  refused.picker.trigger.click();
  await settled();

  refused.clickEffort('xhigh');
  await settled();
  const afterRefusal = {
    trigger: refused.picker.trigger.textContent,
    pressedEffort: refused.pressedEffort(),
    status: refused.picker.panel.querySelector('[role="status"]')?.textContent,
  };

  // Race: first pick hangs and later fails, while a second pick succeeds in the meantime
  /** @type {((ok: boolean) => void) | undefined} */
  let finishFirst;
  const host = window.document.createElement('header');
  let call = 0;
  const race = createAgyModelPicker(session, {
    load: async () => catalog,
    set: () => {
      call += 1;
      if (call === 1) return new Promise((resolve) => { finishFirst = resolve; });
      return Promise.resolve(true);
    },
  }, page.overlays);
  host.append(race.trigger, race.panel);
  window.document.body.append(host);
  t.after(() => {
    race.dispose();
    host.remove();
  });
  race.show(runningIn('agy'));
  race.showCurrent('Gemini 4 Hydrogen', 'high');
  race.trigger.click();
  await settled();
  const pickOption = (/** @type {string} */ name) => {
    const button = [...race.panel.querySelectorAll('button.agy-model-option')].find((one) => one.querySelector('.agy-model-name')?.textContent === name);
    assert.ok(button instanceof window.HTMLButtonElement);
    button.click();
  };
  pickOption('Claude Opus 5.5');
  pickOption('Orchestrator (Neon)');
  await settled();
  finishFirst?.(false);
  await settled();

  assert.deepEqual(
    {
      afterRefusal,
      raceTrigger: race.trigger.textContent,
      raceStatus: race.panel.querySelector('[role="status"]')?.textContent,
    },
    {
      afterRefusal: {
        trigger: 'Gemini 4 Hydrogenhigh',
        pressedEffort: ['high'],
        status: 'Not set — the terminal did not take /model gemini-4-hydrogen-xhigh',
      },
      raceTrigger: 'Orchestrator (Neon)',
      raceStatus: '',
    },
  );
});

// A press in the popover keeps it open so the user can change both model and effort in one go; a press outside or Escape
// closes it — Escape alone, the agent going on, the focus back on the trigger — and so does the session's agent changing
test('agyModelPicker_Should_StayOpenOnInsideClick_AndCloseOnOutsidePointerDownOrEscape', async (t) => {
  const ctx = pickerOf();
  t.after(ctx.cleanup);
  ctx.picker.show(runningIn('agy'));
  ctx.picker.showCurrent('Gemini 4 Hydrogen', 'high');
  const now = () => ({ open: !ctx.picker.panel.hidden, told: ctx.picker.trigger.getAttribute('aria-expanded') });
  const open = async () => {
    page.press(ctx.picker.trigger);
    await settled();
    return now();
  };

  const opened = await open();
  page.press(ctx.picker.panel.querySelector('button.agy-model-option'));
  const pressedInside = now();
  page.press(window.document.body);
  const pressedOutside = now();
  await open();
  page.press(ctx.picker.panel.querySelector('button.segment'));
  page.escape();
  const escaped = { ...now(), agentStopped: page.agentStopped(), focus: window.document.activeElement === ctx.picker.trigger };
  await open();
  ctx.picker.show(runningIn('claude'));

  const closed = { open: false, told: 'false' };
  assert.deepEqual(
    { opened, pressedInside, pressedOutside, escaped, leftAgy: now() },
    { opened: { open: true, told: 'true' }, pressedInside: { open: true, told: 'true' }, pressedOutside: closed, escaped: { ...closed, agentStopped: 0, focus: true }, leftAgy: closed },
  );
});

test('Clicking the live Claude model opens the session picker without naming a new default or loading another agent catalog', async (t) => {
  /** @type {string[]} */
  const actions = [];
  const picker = createSessionModelPicker(session, {
    agent: 'claude',
    loadAgy: async () => { actions.push('agy'); return []; },
    loadCodex: async () => { actions.push('codex'); return {}; },
    send: async (command) => { actions.push(command); return true; },
    onActiveChange: () => {}, onOpen: () => {},
  }, page.overlays);
  t.after(picker.dispose);
  picker.show(runningIn('claude'));
  assert.equal(picker.trigger.hidden, false);
  assert.equal(picker.trigger.textContent, 'Model');
  picker.showCurrent('claude-sonnet-5-6', 'high');
  assert.equal(picker.trigger.textContent, 'Sonnet 5.6high');
  picker.trigger.click();
  picker.trigger.click();
  await settled();
  assert.deepEqual(actions, ['/model']);
  picker.show({ herdr: false, workspaces: [] });
  assert.equal(picker.trigger.hidden, true);
});

// While Claude Code opens its models in the terminal the header says so: a press elsewhere leaves the word there, Escape
// closes it alone, and it goes by itself once they are open
test('The word that Claude Code opens its models closes on Escape, the agent going on', async (t) => {
  /** @type {((sent: boolean) => void)[]} */
  const answers = [];
  const picker = createSessionModelPicker(session, { agent: 'claude', loadAgy: async () => [], loadCodex: async () => ({}), send: () => new Promise((resolve) => void answers.push(resolve)), onActiveChange: () => {}, onOpen: () => {} }, page.overlays);
  const host = window.document.createElement('header');
  host.append(picker.trigger, picker.panel);
  window.document.body.append(host);
  t.after(() => {
    picker.dispose();
    host.remove();
  });
  picker.show(runningIn('claude'));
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

test('A live Codex session can change reasoning without leaving the header or switching model', async (t) => {
  const ctx = codexPicker();
  t.after(ctx.picker.dispose);
  ctx.picker.show(runningIn('codex'));
  ctx.picker.showCurrent('gpt-test', 'high');
  assert.equal(ctx.picker.trigger.hidden, false);
  ctx.picker.trigger.click();
  await settled();
  ctx.click('high');
  ctx.click('persistent');
  await settled();
  assert.deepEqual(ctx.sent, ['/model gpt-test --reasoning=persistent']);
  assert.equal(ctx.picker.trigger.textContent, 'gpt-testpersistent');
});

function codexPicker() {
  /** @type {string[]} */
  const sent = [];
  const picker = createSessionModelPicker(session, {
    agent: 'codex', loadAgy: async () => [],
    loadCodex: async () => ({ models: [
      { slug: 'gpt-test', levels: ['low', 'high', 'persistent'], defaultLevel: 'high' },
      { slug: 'gpt-other', levels: ['low', 'medium'], defaultLevel: 'medium' },
    ] }),
    send: async (command) => { sent.push(command); return true; },
    onOpen: () => {}, onActiveChange: () => {},
  }, page.overlays);
  /** @param {string} label */
  function click(label) {
    const button = [...picker.panel.querySelectorAll('button')].find((one) => one.textContent.startsWith(label));
    assert.ok(button, label);
    button.click();
  }
  return { picker, sent, click };
}

test('Changing Codex model keeps supported effort and uses the model default otherwise', async (t) => {
  const ctx = codexPicker();
  t.after(ctx.picker.dispose);
  ctx.picker.show(runningIn('codex'));
  ctx.picker.showCurrent('gpt-test', 'persistent');
  ctx.picker.trigger.click();
  await settled();
  ctx.click('gpt-other');
  await settled();
  ctx.click('low');
  await settled();
  ctx.click('gpt-test');
  assert.deepEqual(ctx.sent, ['/model gpt-other --reasoning=medium', '/model gpt-other --reasoning=low', '/model gpt-test --reasoning=low']);
});

test('The open Codex menu stays inside the header when the window narrows', async (t) => {
  const { picker } = codexPicker();
  const host = document.createElement('header');
  host.append(picker.trigger, picker.panel);
  window.document.body.append(host);
  t.after(() => {
    picker.dispose();
    host.remove();
  });
  let width = 1100;
  host.getBoundingClientRect = () => new window.DOMRect(0, 0, width, 80);
  picker.trigger.getBoundingClientRect = () => new window.DOMRect(180, 10, 100, 20);
  picker.panel.getBoundingClientRect = () => new window.DOMRect(0, 80, 340, 300);
  picker.show(runningIn('codex'));
  picker.trigger.click();
  await settled();
  const wide = picker.panel.style.left;
  width = 390;
  window.dispatchEvent(new window.Event('resize'));

  assert.deepEqual([wide, picker.panel.style.left], ['180px', '42px']);
});
