import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paneLamp } from '../public/model/lamps.js';
import { createPageState } from '../public/view/page-state.js';

/**
 * A tab of herdr's with one agent, its session named after it.
 * @param {string} id @param {string} folder
 * @param {{ status?: import('../public/model/herdr.js').AgentStatus, lamps?: 'off' }} [how]
 * @returns {import('../public/model/herdr.js').HerdrTab}
 */
const tab = (id, folder, { status = 'idle', lamps } = {}) => ({
  id,
  number: 1,
  label: id,
  status,
  folder,
  ...(lamps && { lamps }),
  panes: [{ id: `${id}:p`, agent: 'claude', status, title: undefined, session: `s-${id}`, size: undefined, activity: 1 }],
});
/** @param {string} label @param {readonly import('../public/model/herdr.js').HerdrTab[]} tabs @param {string} [group] */
const workspace = (label, tabs, group) => ({
  id: label,
  number: 1,
  label,
  status: /** @type {const} */ ('idle'),
  activeTab: undefined,
  ...(group && { group }),
  tabs,
});
/** Two workspaces, one in a group. @type {import('../public/model/herdr.js').HerdrLayout} */
const layout = {
  herdr: true,
  groups: ['Work'],
  workspaces: [workspace('shop', [tab('api', '/srv/shop'), tab('docs', '/srv/docs')], 'Work'), workspace('trips', [tab('may', '/srv/trips')])],
};

test('A part of the page is drawn at once, then each time something it is drawn from is another, and only then', () => {
  const state = createPageState();
  /** @type {string[]} */
  const drawn = [];
  state.watch(['search'], ({ search }) => void drawn.push(search));

  state.change({ search: 'api' });
  state.change({ search: 'api' });
  state.change({ layout });
  state.change({ search: '' });

  assert.deepEqual(drawn, ['', 'api', '']);
});

test('What changes together is drawn once', () => {
  const state = createPageState();
  let drawn = 0;
  state.watch(['search', 'layout', 'lit'], () => (drawn += 1));

  state.change({ search: 'api', layout });

  assert.equal(drawn, 2, 'at first, and for the change');
});

test('A part that changes something as it is drawn has it drawn everywhere, in the parts before it as in those after', () => {
  const state = createPageState();
  /** @type {string[]} */
  const drawn = [];
  state.watch(['search'], ({ search }) => void drawn.push(`before: ${search}`));
  state.watch(['layout'], ({ layout: { herdr } }) => {
    if (herdr) state.change({ search: 'told' });
  });
  state.watch(['search', 'layout'], ({ search }) => void drawn.push(`after: ${search}`));
  drawn.length = 0;

  state.change({ layout });

  assert.deepEqual(drawn, ['before: told', 'after: told']);
});

test('A part let go of is drawn no more', () => {
  const state = createPageState();
  let drawn = 0;
  const letGo = state.watch(['search'], () => (drawn += 1));

  letGo();
  state.change({ search: 'api' });

  assert.equal(drawn, 1);
});

test('A part that cannot be drawn says so on the console, and keeps no other from being drawn', (t) => {
  const complaints = t.mock.method(console, 'error', () => undefined);
  const state = createPageState();
  let drawn = 0;
  state.watch(['search'], ({ search }) => {
    if (search !== '') throw new Error('it cannot be drawn');
  });
  state.watch(['search'], () => (drawn += 1));

  state.change({ search: 'api' });
  state.change({ search: 'docs' });

  assert.deepEqual([drawn, complaints.mock.callCount()], [3, 2]);
});

test("The sidebar shows herdr's list once herdr is there, unless every session's is chosen", () => {
  const state = createPageState({ listChosen: 'herdr' });
  const modes = [state.now().mode];

  state.change({ layout });
  modes.push(state.now().mode);
  state.change({ listChosen: 'sessions' });
  modes.push(state.now().mode);

  assert.deepEqual(modes, ['sessions', 'herdr', 'sessions']);
});

test("The groups chosen are shown alone in herdr's list, while they are there; the sessions are in none", () => {
  /** @type {import('../public/model/group-filter.js').GroupsShown} */
  const work = { kind: 'only', group: 'Work' };
  const state = createPageState({ layout, groupsChosen: work });
  const inHerdr = state.now().groups;
  state.change({ layout: { herdr: true, workspaces: layout.workspaces.slice(1) } });
  const gone = state.now().groups;
  state.change({ layout, listChosen: 'sessions' });

  assert.deepEqual([inHerdr, gone, state.now().groups], [work, { kind: 'all' }, { kind: 'all' }]);
});

test("herdr's layout is lit: an agent kept lit, one on a call, none in a tab with its lamps off; what the lists leave out marked", () => {
  const unlit = tab('quiet', '/srv/shop', { status: 'working', lamps: 'off' });
  const state = createPageState({
    layout: { ...layout, workspaces: [...layout.workspaces, workspace('night', [unlit], 'Work')] },
    kept: new Map([['api:p', 1], ['quiet:p', 1]]),
    calls: new Map([['s-docs', 'live'], ['s-quiet', 'live']]),
    groupsChosen: { kind: 'without', groups: ['Work'] },
    folder: '/srv/trips',
  });

  const shown = state.now().lit.workspaces.map(({ label, groupHidden, tabs }) => [
    label,
    groupHidden === true,
    tabs.map(({ id, outside, panes }) => [id, outside === true, ...panes.map((pane) => [paneLamp(pane, new Map()), pane.voice])]),
  ]);
  assert.deepEqual(shown, [
    ['shop', true, [['api', true, ['kept', undefined]], ['docs', true, ['idle', 'live']]]],
    ['trips', false, [['may', false, ['idle', undefined]]]],
    ['night', true, [['quiet', true, ['idle', undefined]]]],
  ]);
});

// A thousand rows, the sidebar, the tabs: none is drawn anew for a search typed, or an answer seen
test("herdr's layout as it is lit stays the same while nothing it is made of changes", () => {
  const state = createPageState({ layout });
  const { lit } = state.now();

  state.change({ search: 'api', opened: { kind: 'session', id: 's-api' }, isInSight: false, seen: new Map([['api:p', 1]]) });

  assert.equal(state.now().lit, lit);
});
