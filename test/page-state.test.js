import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paneLamp } from '../public/model/lamps.js';
import { createPageState } from '../public/view/page-state.js';
import { stillHeld } from '../test-support/still-held.js';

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

test('A part is given what it was drawn from last beside what it is drawn from now', () => {
  const state = createPageState({ search: 'api' });
  /** @type {(string | undefined)[][]} */
  const drawn = [];
  state.watch(['search'], (now, before) => void drawn.push([before?.search, now.search]));

  state.change({ search: 'docs' });
  state.change({ layout });
  state.change({ search: '' });

  assert.deepEqual(drawn, [[undefined, 'api'], ['api', 'docs'], ['docs', '']]);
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

test('A part that changes what it is drawn from itself is drawn to its end first, and then as it is now', () => {
  const state = createPageState();
  /** @type {string[]} */
  const drawn = [];
  state.watch(['search'], ({ search }) => {
    if (search === 'api') state.change({ search: 'docs' });
    drawn.push(search);
  });

  state.change({ search: 'api' });

  assert.deepEqual(drawn, ['', 'api', 'docs']);
});

// Drawn without an end, the page would stand still for good and say nothing
test('A part that changes, each time it is drawn, what it is drawn from is left off and named on the console, the others drawn', (t) => {
  const complaints = t.mock.method(console, 'error', () => undefined);
  const state = createPageState();
  let times = 0;
  state.watch(['rowsAtMost', 'folder'], ({ rowsAtMost }) => {
    times += 1;
    state.change({ rowsAtMost: rowsAtMost === 1 ? 2 : 1 });
  });
  /** @type {string[]} */
  const searches = [];
  state.watch(['search'], ({ search }) => void searches.push(search));

  state.change({ search: 'api', folder: '/srv/shop' });

  assert.ok(times < 100, `drawn ${times} times`);
  assert.deepEqual(searches, ['', 'api']);
  const said = complaints.mock.calls.map(({ arguments: [error] }) => String(error));
  // as it came, and as the folder changed
  assert.equal(said.length, 2);
  assert.match(String(said[0]), /rowsAtMost, folder/);
});

test('Of the parts drawn again and again the one that changes something is named, once, and the others show what it told last', (t) => {
  const complaints = t.mock.method(console, 'error', () => undefined);
  const state = createPageState();
  // it changed something too, to an end
  state.watch(['folder'], ({ folder }) => folder !== undefined && state.change({ closedOnly: true }));
  state.change({ folder: '/srv/shop' });
  // before the one that has no end, and so drawn as often
  /** @type {string | null | undefined} */
  let shown;
  state.watch(['build'], ({ build }) => (shown = build));
  state.watch(['minute'], ({ minute }) => minute > 0 && state.change({ minute: minute + 1, build: String(minute) }));

  state.change({ minute: 1, build: 'another' });

  const said = complaints.mock.calls.map(({ arguments: [error] }) => String(error));
  assert.equal(said.length, 1);
  assert.match(String(said[0]), /drawn from minute /);
  assert.equal(shown, state.now().build);
});

test('A part that comes anew each time another is drawn, and has that one drawn again, is left off too', (t) => {
  const complaints = t.mock.method(console, 'error', () => undefined);
  const state = createPageState();
  let made = 0;
  /** @type {(() => void) | undefined} */
  let letGo;
  state.watch(['opened'], () => {
    letGo?.();
    made += 1;
    // far past any bound, for the test to end without one
    letGo = made > 1000 ? undefined : state.watch(['minute'], () => state.change({ opened: { kind: 'session', id: `s-${made}` } }));
  });

  assert.ok(made < 100, `made ${made} times`);
  assert.deepEqual(complaints.mock.calls.map(({ arguments: [error] }) => /drawn from (\w+)/.exec(String(error))?.[1]), ['minute']);
});

test('A part that comes as another one is drawn is drawn with it', () => {
  const state = createPageState({ search: 'api' });
  /** @type {string[]} */
  const drawn = [];
  state.watch(['layout'], ({ layout: { herdr } }) => {
    if (herdr) state.watch(['search'], ({ search }) => void drawn.push(search));
  });

  state.change({ layout });

  assert.deepEqual(drawn, ['api']);
});

test('A part let go of is drawn no more', () => {
  const state = createPageState();
  let drawn = 0;
  const letGo = state.watch(['search'], () => (drawn += 1));

  letGo();
  state.change({ search: 'api' });

  assert.equal(drawn, 1);
});

// Each visit to a session has parts of its own, and whoever could let go of them may be there as long as the page is
test('A part let go of holds nothing of what it was drawn from', async () => {
  const state = createPageState();
  /** @type {(() => void)[]} */
  const letGo = [];
  /** @type {WeakRef<object>[]} */
  const lists = [];
  const visit = () => {
    /** @type {import('../public/model/session-list.js').SessionInfo[]} */
    const sessions = [];
    lists.push(new WeakRef(sessions));
    state.change({ sessions });
    letGo.push(state.watch(['search'], () => undefined));
    state.change({ sessions: [] });
  };
  for (let visits = 0; visits < 5; visits += 1) visit();

  for (const one of letGo) one();

  assert.equal(await stillHeld(lists), 0);
  assert.equal(letGo.length, 5, 'who could let go of them is there still');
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

/**
 * A session as the viewer lists it.
 * @param {string} id @param {Partial<import('../public/model/session-list.js').SessionInfo>} [more]
 * @returns {import('../public/model/session-list.js').SessionInfo}
 */
const session = (id, more) => ({
  id,
  project: 'p',
  agent: 'claude',
  title: id,
  cwd: '/srv/shop',
  branch: undefined,
  kind: 'interactive',
  modifiedAt: 1,
  size: 1,
  activeAt: 1,
  ...more,
});
const sessions = [session('driven', { kind: 'sdk' }), session('till'), session('trip', { cwd: '/srv/trips' }), session('cart')];
/** @param {string} workspace @param {boolean} open @returns {import('../public/model/history.js').Place} */
const ranIn = (workspace, open) => ({ workspace, tab: 'one', earlierTabs: [], terminal: undefined, folder: undefined, firstSeen: 1, lastSeen: 2, open, note: undefined });
/** The viewer reaches herdr; two sessions ran in it, one still does. */
const inHerdr = {
  workspaces: { herdr: true, of: new Map([['till', 'shop'], ['trip', 'trips'], ['cart', 'shop']]), icons: new Map() },
  history: { till: ranIn('shop', true), cart: ranIn('shop', false) },
};
/** The rows of the sessions' list, a workspace's head by its name and count. @param {ReturnType<typeof createPageState>} state */
const rows = (state) => state.now().listing?.rows.map((row) => (row.kind === 'head' ? `# ${row.workspace} ${row.count}` : row.session.id));

test('The sessions are listed as chosen: without those a program drives, in one folder, by workspaces, the closed ones alone', () => {
  const state = createPageState({ sessions, ...inHerdr });
  const listed = [rows(state)];
  /** @param {Partial<import('../public/view/page-state.js').Told>} chosen */
  const choose = (chosen) => {
    state.change(chosen);
    listed.push(rows(state));
  };

  choose({ withSdk: true });
  choose({ withSdk: false, folder: '/srv/shop' });
  choose({ folder: undefined, byWorkspace: true });
  choose({ byWorkspace: false, closedOnly: true });
  choose({ closedOnly: false, search: 'ti' });

  assert.deepEqual(listed, [
    ['till', 'trip', 'cart'],
    ['driven', 'till', 'trip', 'cart'],
    ['till', 'cart'],
    ['# shop 2', 'till', 'cart', '# trips 1', 'trip'],
    ['cart'],
    ['till'],
  ]);
});

test('Where the viewer has no herdr the list goes by no workspaces, and holds the sessions not closed too', () => {
  const state = createPageState({ sessions, byWorkspace: true, closedOnly: true });

  assert.deepEqual(rows(state), ['till', 'trip', 'cart']);
});

test("No session is listed while the sidebar shows herdr's list: a thousand rows are not found for nobody", () => {
  const state = createPageState({ sessions, layout });
  const inHerdrsList = state.now().listing;

  state.change({ listChosen: 'sessions' });

  assert.deepEqual([inHerdrsList, rows(state)], [undefined, ['till', 'trip', 'cart']]);
});

test('A long list has its first rows, more as asked for, and a search in it starts from the first ones again', () => {
  const state = createPageState({ sessions, rowsAtOnce: 2 });
  const shown = () => [rows(state), state.now().listing?.left];
  const first = shown();

  state.change({ rowsAtMost: 3 });
  const more = shown();
  state.change({ search: 'srv' });

  assert.deepEqual([first, more, shown()], [[['till', 'trip'], 1], [['till', 'trip', 'cart'], 0], [['till', 'trip'], 1]]);
});

test('The session to follow is the latest of those listed, whatever is searched for and whichever list is shown', () => {
  const state = createPageState({ sessions, ...inHerdr, layout, search: 'cart' });
  const followed = [state.now().latest?.id];

  for (const chosen of [{ folder: '/srv/trips' }, { folder: undefined, closedOnly: true }, { closedOnly: false, withSdk: true }]) {
    state.change(chosen);
    followed.push(state.now().latest?.id);
  }

  assert.deepEqual(followed, ['till', 'trip', 'cart', 'driven']);
});

test('Out of reach of the viewer the sessions with a copy can be read, in its reach every one', () => {
  const saved = new Map([['till', {}]]);
  const state = createPageState({ saved });
  const inReach = state.now().copies;

  state.change({ isInReach: false });

  assert.deepEqual([inReach, state.now().copies], [undefined, saved]);
});

test("The sessions' list stays the same while nothing it is made of changes", () => {
  const state = createPageState({ sessions, ...inHerdr });
  const { listing } = state.now();

  state.change({ layout: { herdr: false, workspaces: [] }, seen: new Map([['api:p', 1]]), minute: 1, shown: { kind: 'session', id: 'till', agent: 'claude' }, saved: new Map() });

  assert.equal(state.now().listing, listing);
});
