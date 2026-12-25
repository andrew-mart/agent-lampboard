import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutOutside } from '../public/model/folder-filter.js';
import { groupsShownNow, leftOutOfGroups, markHiddenGroups, parseGroupsShown, withGroupHidden, withGroupRenamed, withGroupShown } from '../public/model/group-filter.js';
import { sessionsByActivity, tabBeside } from '../public/model/herdr.js';
import { openTabGroups } from '../public/model/open-tabs.js';
import { switcherEntries } from '../public/model/recent-tabs.js';

/** @typedef {import('../public/model/herdr.js').AgentStatus} AgentStatus */

/**
 * A workspace of one tab with an agent, its session named after it.
 * @param {string} id
 * @param {string | undefined} group
 * @param {AgentStatus} [status]
 * @returns {import('../public/model/herdr.js').HerdrWorkspace}
 */
const workspaceOf = (id, group, status = 'idle') => ({
  id,
  number: 1,
  label: id,
  status,
  activeTab: undefined,
  ...(group === undefined ? {} : { group }),
  tabs: [{ id: `${id}:t`, number: 1, label: 'one', status, panes: [{ id: `${id}:p`, agent: 'claude', status, title: undefined, session: `s-${id}`, size: undefined, activity: 1 }] }],
});
/** Trips in Home, api and web in Work, notes in no group. @type {import('../public/model/herdr.js').HerdrLayout} */
const layout = { herdr: true, groups: ['Home', 'Work'], workspaces: [workspaceOf('api', 'Work', 'blocked'), workspaceOf('notes', undefined, 'done'), workspaceOf('trips', 'Home'), workspaceOf('web', 'Work', 'working')] };
/** @param {import('../public/model/herdr.js').HerdrLayout} marked */
const shownIn = (marked) => marked.workspaces.filter((workspace) => workspace.groupHidden !== true).map(({ id }) => id);

// The workspaces in no group are a group like the others: shown alone, or hidden
test('One group is shown alone, or the ones hidden are left out, the workspaces in no group being one of them', () => {
  /** @type {readonly (readonly [import('../public/model/group-filter.js').GroupsShown, readonly string[]])[]} */
  const cases = [
    [{ kind: 'all' }, ['api', 'notes', 'trips', 'web']],
    [{ kind: 'only', group: 'Work' }, ['api', 'web']],
    [{ kind: 'only', group: undefined }, ['notes']],
    [{ kind: 'without', groups: ['Work'] }, ['notes', 'trips']],
    [{ kind: 'without', groups: ['Home', undefined] }, ['api', 'web']],
  ];
  for (const [shown, workspaces] of cases) assert.deepEqual(shownIn(markHiddenGroups(layout, shown)), workspaces, JSON.stringify(shown));
});

// A group renamed on another device, or closed with its last workspace, is not there to show alone: the lists would be
// empty with nothing to bring them back by. With no groups at all the workspaces are in none, and all are shown
test('A choice of a group that is not there leaves nothing out', () => {
  const ungrouped = { herdr: true, workspaces: [workspaceOf('notes', undefined)] };
  const allGrouped = { herdr: true, groups: ['Work'], workspaces: [workspaceOf('api', 'Work')] };
  /** @type {readonly (readonly [import('../public/model/group-filter.js').GroupsShown, import('../public/model/herdr.js').HerdrLayout, import('../public/model/group-filter.js').GroupsShown])[]} */
  const cases = [
    [{ kind: 'only', group: 'Work' }, layout, { kind: 'only', group: 'Work' }],
    [{ kind: 'only', group: 'Gone' }, layout, { kind: 'all' }],
    [{ kind: 'only', group: undefined }, allGrouped, { kind: 'all' }],
    [{ kind: 'without', groups: ['Gone', 'Home'] }, layout, { kind: 'without', groups: ['Home'] }],
    [{ kind: 'without', groups: ['Gone'] }, layout, { kind: 'all' }],
    [{ kind: 'without', groups: [undefined] }, ungrouped, { kind: 'all' }],
  ];
  for (const [chosen, there, shown] of cases) assert.deepEqual(groupsShownNow(chosen, there), shown, JSON.stringify(chosen));
});

// The page shows the tab open now wherever it is, and its workspace's tabs beside it: hidden is the workspace, whole
test('The lists leave the hidden groups out, but the tab open now and its neighbours', () => {
  const session = (/** @type {string} */ id) => ({ kind: /** @type {const} */ ('session'), id });
  const second = { ...workspaceOf('later', undefined).tabs[0], id: 'api:t2', label: 'two' };
  const twoTabs = { ...layout, workspaces: layout.workspaces.map((workspace) => (workspace.id === 'api' ? { ...workspace, tabs: [...workspace.tabs, second] } : workspace)) };
  const marked = markHiddenGroups(/** @type {typeof layout} */ (twoTabs), { kind: 'without', groups: ['Work'] });
  const recent = (/** @type {string[]} */ ...ids) => switcherEntries(ids.map(session), marked).map(({ workspace }) => workspace.id);

  assert.deepEqual(withoutOutside(marked.workspaces).map(({ id }) => id), ['notes', 'trips']);
  assert.deepEqual(sessionsByActivity(marked.workspaces, '', new Map(), 'activity').map(({ workspace }) => workspace.id), ['notes', 'trips']);
  assert.deepEqual(openTabGroups(marked, { sessions: new Map(), endings: new Map(), seen: new Map(), now: 0 }).flatMap(({ tabs }) => tabs.map(({ workspace }) => workspace.id)), ['notes', 'trips']);
  assert.deepEqual(recent('s-trips', 's-web', 's-notes'), ['trips', 'notes']);
  assert.deepEqual(recent('s-web', 's-api', 's-notes'), ['web', 'notes']);
  assert.equal(tabBeside(marked, session('s-api'), 'next'), '#/s-later');
});

// A question or an answer not seen in a group left out is told, for its user not to miss it
test('What the hidden groups hold is told: their tabs, and those waiting for their user', () => {
  assert.deepEqual(leftOutOfGroups(markHiddenGroups(layout, { kind: 'only', group: 'Home' }), new Map()), { count: 3, waiting: 2 });
  assert.deepEqual(leftOutOfGroups(markHiddenGroups(layout, { kind: 'only', group: 'Home' }), new Map([['notes:p', 1]])), { count: 3, waiting: 1 });
  assert.deepEqual(leftOutOfGroups(layout, new Map()), { count: 0, waiting: 0 });
});

test('Groups are hidden one by one and shown again one by one, the last one shown again leaving nothing hidden', () => {
  const home = withGroupHidden({ kind: 'all' }, 'Home');
  const both = withGroupHidden(home, undefined);
  assert.deepEqual([home, both], [{ kind: 'without', groups: ['Home'] }, { kind: 'without', groups: ['Home', undefined] }]);
  assert.deepEqual(withGroupHidden({ kind: 'only', group: 'Work' }, 'Work'), { kind: 'without', groups: ['Work'] });

  assert.deepEqual([withGroupShown(both, 'Home'), withGroupShown(home, 'Home')], [{ kind: 'without', groups: [undefined] }, { kind: 'all' }]);
});

test('A renamed group stays shown alone, or hidden; joined to a hidden one, it is hidden with it once', () => {
  const names = { from: 'Home', to: 'House' };
  assert.deepEqual(withGroupRenamed({ kind: 'only', group: 'Home' }, names), { kind: 'only', group: 'House' });
  assert.deepEqual(withGroupRenamed({ kind: 'only', group: 'Work' }, names), { kind: 'only', group: 'Work' });
  assert.deepEqual(withGroupRenamed({ kind: 'without', groups: ['Home', undefined] }, names), { kind: 'without', groups: ['House', undefined] });
  assert.deepEqual(withGroupRenamed({ kind: 'without', groups: ['House', 'Home'] }, names), { kind: 'without', groups: ['House'] });
});

test('The choice is read back as it was kept; what is no choice shows every group', () => {
  /** @type {readonly import('../public/model/group-filter.js').GroupsShown[]} */
  const choices = [{ kind: 'all' }, { kind: 'only', group: 'Work' }, { kind: 'only', group: undefined }, { kind: 'without', groups: ['Home', undefined] }];
  for (const choice of choices) assert.deepEqual(parseGroupsShown(JSON.stringify(choice)), choice);
  for (const broken of [undefined, '', '{', 'null', '{"kind":"some"}', '{"kind":"only","group":7}', '{"kind":"without"}', '{"kind":"without","groups":[]}']) assert.deepEqual(parseGroupsShown(broken), { kind: 'all' }, broken);
});
