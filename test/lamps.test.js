import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answersSeen, finishedAgents, groupLamp, keptLit, keepToggled, mergeSeen, paneLamp, parseMarks, withMark, withTabLampsOff } from '../public/model/lamps.js';

/**
 * @param {import('../public/model/herdr.js').AgentStatus} status
 * @param {number} activity
 * @returns {import('../public/model/herdr.js').HerdrPane}
 */
const pane = (status, activity) => ({ id: 'w1:p1', agent: 'claude', status, title: undefined, session: 's1', size: undefined, activity });
/** @param {import('../public/model/herdr.js').HerdrPane} one */
const layoutOf = (one) => ({ herdr: true, workspaces: [{ id: 'w1', number: 1, label: 'web', status: one.status, activeTab: 'w1:t1', tabs: [{ id: 'w1:t1', number: 1, label: '1', status: one.status, panes: [one] }] }] });

// An agent that finished lights up as ready until its session is seen — opened in the page — then goes out; finishing
// again lights it again; working, it is working — what was seen of it stays, its count telling it from the next answer
test('lamps_Should_LightReadyUntilSeen_AndAgainWhenAgentFinishesAgain', () => {
  const opened = /** @type {const} */ ({ kind: 'session', id: 's1' });
  const done = pane('done', 5);
  const unseen = paneLamp(done, new Map());
  const seen = answersSeen(layoutOf(done), opened, new Map()).reduce(withMark, new Map());

  assert.deepEqual([...seen], [['w1:p1', 5]]);
  assert.deepEqual(
    [unseen, paneLamp(done, seen), paneLamp(pane('working', 6), seen), paneLamp(pane('done', 7), seen)],
    ['ready', 'idle', 'working', 'ready'],
  );
});

// The viewer is told of each answer once: with the page still open at it, nothing more is told of it, nor of an agent at
// work or one the page does not show
test('answersSeen_Should_TellTheOpenAgentsAnswerAlone_AndOnce', () => {
  const session = /** @type {const} */ ({ kind: 'session', id: 's1' });
  const terminal = /** @type {const} */ ({ kind: 'pane', id: 'w1:p1' });
  const [done, seen] = [layoutOf(pane('done', 5)), new Map([['w1:p1', 5]])];

  assert.deepEqual(
    [
      answersSeen(done, session, new Map([['w1:p1', 3]])),
      answersSeen(done, terminal, new Map()),
      answersSeen(done, session, seen),
      answersSeen(layoutOf(pane('working', 6)), session, seen),
      answersSeen(done, { kind: 'session', id: 's2' }, new Map()),
      answersSeen(done, undefined, new Map()),
    ],
    [[{ pane: 'w1:p1', count: 5 }], [{ pane: 'w1:p1', count: 5 }], [], [], [], []],
  );
});

// A tab or a workspace that finished is ready while one of its agents' answers is not seen, else it is out
test('groupLamp_Should_BeReadyWhileAnyOfItsAnswersIsUnseen', () => {
  const panes = [pane('done', 5), { ...pane('done', 3), id: 'w1:p2' }];

  assert.deepEqual(
    [groupLamp('done', panes, new Map([['w1:p1', 5]])), groupLamp('done', panes, new Map([['w1:p1', 5], ['w1:p2', 3]])), groupLamp('blocked', panes, new Map())],
    ['ready', 'idle', 'blocked'],
  );
});

// An agent its user keeps lit to come back to has a lamp of its own, lit steadily — its tab's and its workspace's too —
// once its answer is seen, in the page or in herdr (idle there); not seen yet, it is ready as any; once the agent changes
// state the mark is done with, and the lamp is as ever: working while it works, out once its next answer is seen
test('keptLit_Should_KeepSeenAgentLitSteadily_UntilItChangesState', () => {
  const kept = new Map([['w1:p1', 5]]);
  /** @param {import('../public/model/herdr.js').HerdrPane} one @param {import('../public/model/lamps.js').SeenPanes} seen */
  const lamps = (one, seen) => {
    const workspace = keptLit(layoutOf(one), kept).workspaces[0];
    const tab = workspace?.tabs[0];
    const shown = tab?.panes[0];
    return workspace === undefined || tab === undefined || shown === undefined ? [] : [paneLamp(shown, seen), groupLamp(tab.status, tab.panes, seen), groupLamp(workspace.status, tab.panes, seen)];
  };

  assert.deepEqual(
    {
      notSeenYet: lamps(pane('done', 5), new Map()),
      seenInPage: lamps(pane('done', 5), new Map([['w1:p1', 5]])),
      seenInHerdr: lamps(pane('idle', 5), new Map([['w1:p1', 5]])),
      workingAgain: lamps(pane('working', 6), new Map([['w1:p1', 5]])),
      nextAnswerSeen: lamps(pane('done', 7), new Map([['w1:p1', 7]])),
    },
    {
      notSeenYet: ['ready', 'ready', 'ready'],
      seenInPage: ['kept', 'kept', 'kept'],
      seenInHerdr: ['kept', 'kept', 'kept'],
      workingAgain: ['working', 'working', 'working'],
      nextAnswerSeen: ['idle', 'idle', 'idle'],
    },
  );
});

// A tab whose user turned its lamps off shows none — working, asking, done, kept lit, on a call — and lights none of its
// workspace's: that one's lamp is what its other tabs tell, the most urgent first, as herdr has it
test('withTabLampsOff_Should_PutTabsLampsOut_AndLeaveWorkspacesToItsOtherTabs', () => {
  const off = { lamps: /** @type {const} */ ('off') };
  /** @param {string} id @param {import('../public/model/herdr.js').HerdrPane} one @param {{ lamps?: 'off' }} [lamps] */
  const tabOf = (id, one, lamps = {}) => ({ id, number: 1, label: id, status: one.status, ...lamps, panes: [{ ...one, id: `${id}:p` }] });
  /** @param {import('../public/model/herdr.js').AgentStatus} status — herdr's, for the workspace @param {readonly import('../public/model/herdr.js').HerdrTab[]} tabs */
  const lampsOf = (status, tabs) => {
    const [workspace] = withTabLampsOff({ herdr: true, workspaces: [{ id: 'w1', number: 1, label: 'web', status, activeTab: 'a', tabs }] }).workspaces;
    assert.ok(workspace !== undefined);
    const panes = workspace.tabs.flatMap((tab) => tab.panes);
    return {
      panes: panes.map((one) => paneLamp(one, new Map())),
      tabs: workspace.tabs.map((tab) => groupLamp(tab.status, tab.panes, new Map())),
      workspace: groupLamp(workspace.status, panes, new Map()),
      voices: panes.map((one) => one.voice),
    };
  };

  assert.deepEqual(
    {
      askingBesideWorking: lampsOf('blocked', [tabOf('a', pane('blocked', 1), off), tabOf('b', pane('idle', 2)), tabOf('c', pane('working', 3))]),
      askingBesideDone: lampsOf('blocked', [tabOf('a', pane('blocked', 1), off), tabOf('b', pane('working', 2)), tabOf('c', pane('done', 3))]),
      keptOnCallAlone: lampsOf('idle', [tabOf('a', { ...pane('idle', 1), kept: true, voice: 'live' }, off)]),
      noneOff: lampsOf('blocked', [tabOf('a', { ...pane('blocked', 1), voice: 'muted' })]),
    },
    {
      askingBesideWorking: { panes: ['idle', 'idle', 'working'], tabs: ['idle', 'idle', 'working'], workspace: 'working', voices: [undefined, undefined, undefined] },
      askingBesideDone: { panes: ['idle', 'working', 'ready'], tabs: ['idle', 'working', 'ready'], workspace: 'ready', voices: [undefined, undefined, undefined] },
      keptOnCallAlone: { panes: ['idle'], tabs: ['idle'], workspace: 'idle', voices: [undefined] },
      noneOff: { panes: ['blocked'], tabs: ['blocked'], workspace: 'blocked', voices: ['muted'] },
    },
  );
});

// One press marks an agent to come back to at its count now, the next takes the mark off; a mark the agent outlived is
// taken for none, and a press marks it anew
test('keepToggled_Should_MarkAtCountNow_TakeMarkOff_AndMarkAnewOverOneOutlived', () => {
  const marked = new Map([['w1:p1', 5]]);

  assert.deepEqual(
    [keepToggled(pane('idle', 5), new Map()), keepToggled(pane('idle', 5), marked), keepToggled(pane('done', 7), marked)],
    [{ pane: 'w1:p1', count: 5 }, { pane: 'w1:p1', count: undefined }, { pane: 'w1:p1', count: 7 }],
  );
});

// What one device saw counts on another: the viewer's answers seen take the place of the page's own — the latest any
// device saw, a lower count too: herdr started anew counts again from the start, the page's higher count from before
// would keep the lamp lit for ever — the page's own the viewer has not got stay; a reply of another shape is nothing seen
test('seenAnswers_Should_TakeViewersOverPagesOwn_AndKeepPagesTheViewerHasNot', () => {
  const fromViewer = parseMarks({ 'w1:p1': 5, 'w1:p2': 3, odd: 'x' });
  const page = new Map([['w1:p2', 7], ['w2:p1', 1]]);

  assert.deepEqual(
    { merged: [...mergeSeen(page, fromViewer)].sort(), other: [...parseMarks([1, 2])] },
    { merged: [['w1:p1', 5], ['w1:p2', 3], ['w2:p1', 1]], other: [] },
  );
});

// An agent finished a turn between two looks at herdr — at work or asking before, done or at rest now; or done before
// and done again, herdr having counted its changes since: the page chimes for it. One that was done and stays so, one
// at work still or again, a terminal with no agent, and a pane not there before — the page just opened — did not
test('finishedAgents_Should_TellAgentsThatFinishedATurnBetweenTwoLooks', () => {
  /** @param {string} id @param {import('../public/model/herdr.js').AgentStatus} status @param {number} activity */
  const paneAt = (id, status, activity) => ({ ...pane(status, activity), id });
  /** @param {readonly import('../public/model/herdr.js').HerdrPane[]} panes */
  const layoutWith = (panes) => ({ herdr: true, workspaces: [{ id: 'w1', number: 1, label: 'web', status: /** @type {const} */ ('idle'), activeTab: 'w1:t1', tabs: [{ id: 'w1:t1', number: 1, label: '1', status: /** @type {const} */ ('idle'), panes }] }] });
  const before = layoutWith([
    paneAt('w1:p1', 'working', 3),
    paneAt('w1:p2', 'working', 3),
    paneAt('w1:p3', 'done', 4),
    paneAt('w1:p4', 'done', 4),
    paneAt('w1:p5', 'blocked', 2),
    paneAt('w1:p6', 'working', 3),
    paneAt('w1:p7', 'done', 4),
    { ...paneAt('w1:p8', 'working', 3), agent: undefined },
  ]);
  const after = layoutWith([
    paneAt('w1:p1', 'done', 4),
    paneAt('w1:p2', 'idle', 4),
    paneAt('w1:p3', 'done', 6),
    paneAt('w1:p4', 'done', 4),
    paneAt('w1:p5', 'done', 3),
    paneAt('w1:p6', 'working', 3),
    paneAt('w1:p7', 'working', 5),
    { ...paneAt('w1:p8', 'idle', 4), agent: undefined },
    paneAt('w1:p9', 'done', 1),
  ]);

  assert.deepEqual(finishedAgents(before, after), ['w1:p1', 'w1:p2', 'w1:p3', 'w1:p5']);
});

// An agent of a tab whose lamps its user turned off finishes silently; turned on again by the time it finishes, it chimes
test('finishedAgents_Should_LeaveOutAgentsOfTabsWithLampsOff', () => {
  /** @param {import('../public/model/herdr.js').AgentStatus} status @param {{ lamps?: 'off' }} lamps */
  const look = (status, lamps) => {
    const layout = layoutOf(pane(status, 1));
    return { ...layout, workspaces: layout.workspaces.map((workspace) => ({ ...workspace, tabs: workspace.tabs.map((tab) => ({ ...tab, ...lamps })) })) };
  };
  const off = { lamps: /** @type {const} */ ('off') };

  assert.deepEqual([finishedAgents(look('working', off), look('done', off)), finishedAgents(look('working', off), look('done', {}))], [[], ['w1:p1']]);
});
