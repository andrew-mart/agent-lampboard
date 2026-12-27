import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupedSessions, latestSession, listedSessions, mergeSessions, rowsToDraw } from '../public/model/session-list.js';

/** @type {readonly { id: string, title: string | undefined, cwd: string | undefined, kind: 'interactive' | 'sdk' }[]} */
const sessions = [
  { id: 'naming', title: 'Name this document', cwd: 'D:\\dev\\notes', kind: 'sdk' },
  { id: 'viewer', title: 'Build a viewer', cwd: 'D:\\dev\\viewer', kind: 'interactive' },
  { id: 'blank', title: undefined, cwd: undefined, kind: 'interactive' },
];

/** @param {readonly { id: string }[]} listed */
const ids = (listed) => listed.map((session) => session.id);

test('listing skips search fields for hidden sessions and empty queries', () => {
  let reads = 0;
  const rows = sessions.map((session) => ({
    ...session,
    get title() { reads++; return session.title; },
  }));
  const options = { withSdk: false, workspaces: new Map(), history: {}, closedOnly: false };
  assert.deepEqual(ids(listedSessions(rows, { ...options, search: '  ' })), ['viewer', 'blank']);
  assert.equal(reads, 0);
  assert.deepEqual(ids(listedSessions(rows, { ...options, search: 'build' })), ['viewer']);
  assert.equal(reads, 2);
});

test('following stops at the first visible session', () => {
  let visits = 0;
  const rows = sessions.map((session) => ({
    ...session,
    get kind() { visits++; return session.kind; },
  }));
  assert.equal(latestSession(rows, { withSdk: false, closedOnly: false, history })?.id, 'viewer');
  assert.equal(visits, 2);
  assert.equal(latestSession(rows, { withSdk: false, closedOnly: true, history }), undefined);
  assert.equal(latestSession(rows, { withSdk: true, closedOnly: true, history })?.id, 'naming');
});

test('listedSessions_Should_HideSdkSessionsUnlessShown', () => {
  assert.deepEqual(ids(listedSessions(sessions, { withSdk: false, search: '', workspaces: new Map(), history: {}, closedOnly: false })), ['viewer', 'blank']);
  assert.deepEqual(ids(listedSessions(sessions, { withSdk: true, search: '', workspaces: new Map(), history: {}, closedOnly: false })), ['naming', 'viewer', 'blank']);
});

// The list narrowed to a folder has only the sessions that ran in it, and following goes to no other
test('Narrowed to a folder, only its sessions are listed and followed', () => {
  const visibility = { withSdk: true, closedOnly: false, history: {}, folder: 'D:\\dev\\viewer' };
  assert.deepEqual(ids(listedSessions(sessions, { ...visibility, search: '', workspaces: new Map() })), ['viewer']);
  assert.equal(latestSession(sessions, visibility)?.id, 'viewer');
});

test('listedSessions_Should_MatchSearchInTitleOrFolderIgnoringCase', () => {
  assert.deepEqual(ids(listedSessions(sessions, { withSdk: true, search: 'NOTES', workspaces: new Map(), history: {}, closedOnly: false })), ['naming']);
  assert.deepEqual(ids(listedSessions(sessions, { withSdk: true, search: '  viewer ', workspaces: new Map(), history: {}, closedOnly: false })), ['viewer']);
  assert.deepEqual(ids(listedSessions(sessions, { withSdk: false, search: 'document', workspaces: new Map(), history: {}, closedOnly: false })), []);
});

test('mergeSessions_Should_PutChangedSessionsInPlaceOfOldOnesLatestActivityFirst', () => {
  const known = [
    { id: 'b', title: 'Busiest', activeAt: 400 },
    { id: 'a', title: 'First', activeAt: 100 },
  ];

  const merged = mergeSessions(known, [
    { id: 'a', title: 'First, renamed', activeAt: 300 },
    { id: 'c', title: 'Brand new', activeAt: 250 },
  ]);

  assert.deepEqual(merged, [
    { id: 'b', title: 'Busiest', activeAt: 400 },
    { id: 'a', title: 'First, renamed', activeAt: 300 },
    { id: 'c', title: 'Brand new', activeAt: 250 },
  ]);
});

/** The herdr workspace of each session, by its id (server/workspaces.js); empty without herdr. */
const workspaces = new Map([
  ['viewer', 'claude-webview'],
  ['naming', 'notes'],
]);

// A session is found by its id's start — as its chip and a tab nobody named show it — not by a stretch from its
// middle
test('listedSessions_Should_FindSessionByItsIdStart_IgnoringCase', () => {
  const byIds = [
    { id: '3f9c0d12-1111-4222-8333-944455556666', title: 'Plan a trip', cwd: 'D:\\trips', kind: /** @type {const} */ ('interactive') },
    { id: 'c0ffee00-1111-4222-8333-944455556666', title: 'Brew notes', cwd: 'D:\\notes', kind: /** @type {const} */ ('interactive') },
  ];
  const found = (/** @type {string} */ search) => ids(listedSessions(byIds, { withSdk: true, search, workspaces: new Map(), history: {}, closedOnly: false }));

  assert.deepEqual([found(' 3F9C0D12 '), found('0d12')], [['3f9c0d12-1111-4222-8333-944455556666'], []]);
});

test('listedSessions_Should_MatchSearchInHerdrWorkspaceToo', () => {
  assert.deepEqual(ids(listedSessions(sessions, { withSdk: true, search: 'WEBVIEW', workspaces, history: {}, closedOnly: false })), ['viewer']);
});

// A workspace stands where its latest session would in the plain list; the sessions outside herdr's workspaces — most of
// the old ones — come after all workspaces, so as not to push the workspaces behind them far down
test('groupedSessions_Should_GatherSessionsOfEachWorkspace_LatestActivityFirst_TheRestLast', () => {
  const listed = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }];
  const of = new Map([
    ['a', 'web'],
    ['c', 'api'],
    ['d', 'web'],
  ]);

  assert.deepEqual(
    groupedSessions(listed, of).map((group) => ({ workspace: group.workspace, ids: ids(group.sessions) })),
    [
      { workspace: 'web', ids: ['a', 'd'] },
      { workspace: 'api', ids: ['c'] },
      { workspace: undefined, ids: ['b', 'e'] },
    ],
  );
});

/**
 * Where a session ran in herdr.
 * @param {string} tab
 * @param {Partial<import('../public/model/history.js').Place>} [more]
 * @returns {import('../public/model/history.js').Place}
 */
const ranIn = (tab, more = {}) => ({ workspace: 'claude-webview', tab, earlierTabs: [], terminal: undefined, folder: undefined, firstSeen: 1, lastSeen: 2, open: false, note: undefined, ...more });

/** naming ran in the tab "drafts", once called "notes-tab", with a note; viewer still runs in "ui"; blank never ran in herdr. */
const history = { naming: ranIn('drafts', { earlierTabs: ['notes-tab'], note: 'wording of the README' }), viewer: ranIn('ui', { open: true }) };

// A session is found by the tab it ran in — its name now or before — and by the note it has
test('listedSessions_Should_FindSessionByItsTabOrNote', () => {
  assert.deepEqual(
    ['DRAFTS', 'notes-tab', 'readme', ' ui '].map((search) => ids(listedSessions(sessions, { withSdk: true, search, workspaces: new Map(), history, closedOnly: false }))),
    [['naming'], ['naming'], ['naming'], ['viewer']],
  );
});

// Only the closed ones: the sessions that ran in a herdr tab and do not any more — to find one and open it again
test('listedSessions_Should_ListOnlySessionsClosedInHerdr_WhenAsked', () => {
  assert.deepEqual(ids(listedSessions(sessions, { withSdk: true, search: '', workspaces: new Map(), history, closedOnly: true })), ['naming']);
});

// On a phone the sidebar draws the first so many sessions, not a thousand — its rows were most of the page's elements: a
// workspace's head counts its whole group, drawn or not; what is left undrawn is counted for the button that draws more
test('rowsToDraw_Should_DrawTheFirstSessions_UnderHeadsCountingTheirWholeGroups_AndCountTheRest', () => {
  /** @param {ReturnType<typeof rowsToDraw<string>>} drawn */
  const shown = (drawn) => ({ rows: drawn.rows.map((row) => (row.kind === 'head' ? `# ${row.workspace ?? 'none'} ${row.count}` : row.session)), left: drawn.left });
  const groups = [
    { workspace: 'shop', sessions: ['s1', 's2', 's3'] },
    { workspace: 'billing', sessions: ['b1', 'b2', 'b3'] },
    { workspace: undefined, sessions: ['n1'] },
  ];

  assert.deepEqual(
    [shown(rowsToDraw(groups, { limit: 4, isGrouped: true })), shown(rowsToDraw(groups, { limit: 100, isGrouped: true })), shown(rowsToDraw([{ workspace: undefined, sessions: ['x1', 'x2', 'x3', 'x4', 'x5'] }], { limit: 2, isGrouped: false }))],
    [
      { rows: ['# shop 3', 's1', 's2', 's3', '# billing 3', 'b1'], left: 3 },
      { rows: ['# shop 3', 's1', 's2', 's3', '# billing 3', 'b1', 'b2', 'b3', '# none 1', 'n1'], left: 0 },
      { rows: ['x1', 'x2'], left: 3 },
    ],
  );
});
