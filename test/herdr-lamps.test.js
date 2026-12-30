import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { barAboveSession, createHerdrSidebar, drawnFrom, page, paneFacts, paneOf, partsOfViews, web, window } from '../test-support/herdr-views.js';

const { icon } = await import('../public/view/icons.js');
beforeEach(() => window.document.body.replaceChildren());

// An agent idle — its answer seen, or nothing done yet — has no drawing beside it; one at work has its robots, and so has
// its workspace
test('An idle agent has nothing drawn beside it, one at work its robots', () => {
  const element = window.document.createElement('div');
  const working = { ...web, status: /** @type {const} */ ('working'), tabs: web.tabs.map((tab) => (tab.id === 'w2:t2' ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) } : tab)) };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [working] }));

  const drawn = [...element.querySelectorAll('.herdr-status')].map((lamp) => `${lamp.getAttribute('data-status')}: ${lamp.querySelector('svg')?.classList[0] ?? 'nothing'}`);
  assert.deepEqual(drawn, ['working: robots', 'working: robots', 'idle: nothing', 'idle: nothing']);
});

test('An agent whose answer is not seen yet has a robot at rest beside it', () => {
  const element = window.document.createElement('div');
  const finished = { ...web, tabs: web.tabs.map((tab, index) => (index === 0 ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) } : tab)) };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [finished] }));

  assert.deepEqual(
    [...element.querySelectorAll('.herdr-tabs .herdr-status')].map((lamp) => `${lamp.getAttribute('data-status')}:${lamp.querySelector('svg.rests') === null ? 'lamp' : 'rest'}`),
    ['ready:rest', 'idle:lamp', 'idle:lamp'],
  );
});

// An agent that finished shows its answer ready — its workspace too — until it is seen
test('A ready answer lights the lamp of its session and of its workspace until it is seen', () => {
  const element = window.document.createElement('div');
  const finished = { ...web, status: /** @type {const} */ ('done'), tabs: web.tabs.map((tab, index) => (index === 0 ? { ...tab, status: /** @type {const} */ ('done'), panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) } : tab)) };
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  const lamps = () => [...element.querySelectorAll('.herdr-status')].map((lamp) => lamp.getAttribute('data-status'));

  sidebar.show(drawnFrom({ herdr: true, workspaces: [finished] }));
  const unseen = lamps();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [finished] }, { seen: new Map([['w2:p1', 5]]) }));

  assert.deepEqual({ unseen, seen: lamps() }, { unseen: ['ready', 'ready', 'idle', 'idle'], seen: ['idle', 'idle', 'idle', 'idle'] });
});

// A workspace's agents at work all show its story — the workspace's own, by its name — so a session tells its project
test('The agents at work in a workspace all show its own story', () => {
  const element = window.document.createElement('div');
  const busy = { ...web, status: /** @type {const} */ ('working'), tabs: web.tabs.map((tab) => ({ ...tab, status: /** @type {const} */ ('working'), panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) })) };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [busy] }));

  const stories = [...element.querySelectorAll('svg.robots')].map((robots) => [...robots.classList].find((name) => name.startsWith('story-')));
  assert.deepEqual({ count: stories.length, distinct: [...new Set(stories)].length }, { count: 4, distinct: 1 });
});

// A finished agent's face has its workspace's joke beside it, by the workspace's number: the second's is a joint
test("A robot at rest has its workspace's joke beside it", () => {
  const element = window.document.createElement('div');
  /** @param {import('../public/model/herdr.js').HerdrWorkspace} workspace */
  const done = (workspace) => ({ ...workspace, status: /** @type {const} */ ('done'), tabs: workspace.tabs.map((tab) => ({ ...tab, status: /** @type {const} */ ('done'), panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) })) });
  const fourth = { ...web, id: 'w4', number: 4, label: 'api', tabs: web.tabs.map((tab) => ({ ...tab, id: tab.id.replace('w2', 'w4'), panes: tab.panes.map((one) => ({ ...one, id: one.id.replace('w2', 'w4'), session: undefined })) })) };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [done(web), done(fourth)] }));

  const jokes = [...element.querySelectorAll('.herdr-workspace svg.rests')].map((face) => [...face.classList].find((name) => name.startsWith('joke-')));
  assert.deepEqual(jokes, ['joke-joint', 'joke-popper']);
});

// Lamps at work waver each in its own time — its own pace and moment, the same for it each time it is drawn — not all
// at once
test('Each lamp at work wavers in its own time, the same each time it is drawn', () => {
  const element = window.document.createElement('div');
  const working = { ...web, tabs: web.tabs.map((tab) => ({ ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) })) };
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  /** @returns {string[]} */
  const times = () => [...element.querySelectorAll('.herdr-tab .herdr-status[data-status="working"]')].map((lamp) => (lamp instanceof window.HTMLElement ? `${lamp.style.getPropertyValue('--waver-delay')} ${lamp.style.getPropertyValue('--waver-duration')}` : ''));

  sidebar.show(drawnFrom({ herdr: true, workspaces: [working] }));
  const first = times();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [working] }, { search: 'x' }));
  sidebar.show(drawnFrom({ herdr: true, workspaces: [working] }));

  assert.deepEqual({ distinct: new Set(first).size, again: times(), set: first.every((time) => /^-[\d.]+s [\d.]+s$/.test(time)) }, { distinct: 3, again: first, set: true });
});

test('Session rows show the active or muted microphone alongside the agent status', () => {
  const sidebar = document.createElement('div');
  const list = createHerdrSidebar(sidebar, partsOfViews(), page.overlays);
  const { bar } = barAboveSession('s1');
  for (const voice of /** @type {const} */ (['live', 'muted'])) {
    const pane = paneOf({ id: 'w2:p1', session: 's1', agent: 'codex', status: 'working', voice });
    const tab = { id: 'w2:t1', number: 1, label: 'Review', status: pane.status, panes: [pane] };
    const workspace = { ...web, tabs: [tab] };
    const layout = { herdr: true, workspaces: [workspace] };
    const opened = { kind: /** @type {const} */ ('session'), id: 's1' };
    list.show(drawnFrom(layout, { opened }));
    bar.show(drawnFrom(layout, { opened }));
    const switcher = list.rowOf(paneFacts({ workspace, tab, pane }, new Map()));
    const glyph = icon(voice === 'live' ? 'mic' : 'micOff');
    for (const row of [sidebar.querySelector('.herdr-tab'), switcher, bar.element.querySelector('.herdr-chip'), sidebar.querySelector('.herdr-workspace')]) {
      const indicator = row?.querySelector('.voice-lamp');
      assert.ok(indicator);
      assert.ok(indicator.querySelector('.icon')?.isEqualNode(glyph), 'Expected the microphone icon for ' + voice);
      assert.equal(indicator.getAttribute('aria-label'), voice === 'live' ? 'Voice mode · microphone on' : 'Voice mode · microphone muted');
    }
    assert.equal(sidebar.querySelector('.herdr-tab .herdr-status')?.getAttribute('data-status'), 'working');
  }
});

test('Tabs keep their agent lamp and show a separate voice lamp for each connected microphone, including muted calls', () => {
  const { bar } = barAboveSession('s1');
  const sidebar = document.createElement('div');
  const list = createHerdrSidebar(sidebar, partsOfViews(), page.overlays);
  const opened = { kind: /** @type {const} */ ('session'), id: 's1' };
  const show = (/** @type {boolean} */ enabled) => {
    const tabs = web.tabs.map((tab, index) => ({
      ...tab, panes: tab.panes.map((pane) => ({ ...pane, agent: 'codex', session: 's' + (index + 1),
        ...(enabled && index < 2 ? { voice: index === 0 ? /** @type {const} */ ('muted') : /** @type {const} */ ('live') } : {}) })),
    }));
    const layout = { herdr: true, workspaces: [{ ...web, tabs }] };
    bar.show(drawnFrom(layout, { opened }));
    list.show(drawnFrom(layout, { opened }));
  };
  show(true);
  const chips = [...bar.element.querySelectorAll('.herdr-chip')];
  assert.deepEqual(chips.map((chip) => chip.querySelector('.voice-lamp')?.getAttribute('data-voice')), ['muted', 'live', undefined]);
  assert.equal(chips[1]?.querySelector('.herdr-status')?.getAttribute('data-status'), 'working');
  assert.equal(sidebar.querySelector('.herdr-tab[href="#/s1"] .voice-lamp')?.getAttribute('data-voice'), 'muted');
  show(false);
  assert.equal(bar.element.querySelector('.voice-lamp'), null);
  assert.equal(sidebar.querySelector('.voice-lamp'), null);
});
