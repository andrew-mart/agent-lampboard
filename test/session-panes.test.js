import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { agyStartedId } from '../server/agy-live.js';
import { paneIoOf } from '../server/herdr.js';
import { createTerminals } from '../server/terminal.js';
import { openViewerState } from '../server/viewer-state.js';
import { composerOver, herdrViewOver } from '../test-support/agents.js';
import { pressing } from '../test-support/dialogs.js';
import { simulatedAgy, simulatedClaude, simulatedCodex } from '../test-support/simulated-agents.js';
import { simulatedHerdr } from '../test-support/simulated-herdr.js';
import { placeOf } from '../test-support/session-place.js';
import { tempDir } from '../test-support/temp-dir.js';

/**
 * @typedef {import('../test-support/simulated-herdr.js').Session} Session
 * @typedef {ReturnType<typeof simulatedHerdr>} SimulatedHerdr
 * @typedef {import('../server/composer.js').HerdrReply} HerdrReply
 * @typedef {{ beans: Session, apples: Session }} Pair
 */

const beansId = '7d4e1b20-2222-4333-8444-955566667777';
const applesId = '0b1c2d3e-4444-4555-8666-977788899900';

/** Each agent's sessions, one on the beans and one on the apples. @type {readonly [Pair, Pair, Pair]} */
const agents = [
  {
    beans: { agent: 'claude', id: beansId, title: 'Water the beans', starts: () => simulatedClaude() },
    apples: { agent: 'claude', id: applesId, title: 'Pick the apples', starts: () => simulatedClaude() },
  },
  {
    beans: { agent: 'codex', id: beansId, title: 'Water the beans | garden', starts: () => simulatedCodex() },
    apples: { agent: 'codex', id: applesId, title: 'Pick the apples | garden', starts: () => simulatedCodex() },
  },
  {
    beans: { agent: 'agy', id: beansId, title: '/usr/bin/agy', starts: () => simulatedAgy() },
    apples: { agent: 'agy', id: applesId, title: '/usr/bin/agy', starts: () => simulatedAgy() },
  },
];

/**
 * The viewer over herdr: what the page types into sessions, and what it is told of the tabs.
 * What the agents keep themselves — Claude Code's records, Codex's threads, agy's logs — tells of those that live.
 * @param {Pick<SimulatedHerdr, 'run' | 'living' | 'end'>} herdr
 * @param {object} [viewer]
 * @param {number} [viewer.refreshMs] - how long the tabs are shown as they were last seen
 * @param {readonly Session[]} [viewer.elsewhere] - the sessions the agents have open outside herdr
 * @param {import('../test-support/agents.js').ToldOfTabs['codexThreads']} [viewer.codexThreads] - told by a test itself
 * @param {import('../test-support/agents.js').ToldOfTabs['agyRuns']} [viewer.agyRuns] - likewise
 * @param {() => { status: string, statusUpdatedAt?: number }} [viewer.claudeIs] - what Claude Code's record tells that it does: it is at
 *   rest, unless told
 */
function viewerOver(herdr, { refreshMs = 3000, elsewhere = [], codexThreads, agyRuns, claudeIs = () => ({ status: 'idle' }) } = {}) {
  /**
   * The sessions an agent has open, each with its process, the first started first. Codex holds on to those it went on from.
   * @param {Session['agent']} agent
   */
  const open = (agent) => [
    ...herdr
      .living(agent)
      .flatMap(({ pid, session, earlier, parked }) => [...(agent === 'codex' ? earlier : []), parked ?? session].map((one) => ({ pid, isParked: parked !== undefined, ...one })))
      .sort((a, b) => a.pid - b.pid),
    ...elsewhere.filter((session) => session.agent === agent).map((session) => ({ pid: 999, isParked: false, ...session })),
  ];
  /** The prompts of a thread, as its file has them. @param {string} id */
  const promptsOf = (id) => (open('codex').find((thread) => thread.id === id)?.said ?? []).flatMap((line) => (line.startsWith('› ') ? [line.slice(2)] : []));
  /** The processes the page had ended. @type {number[]} */
  const ended = [];
  const view = herdrViewOver({
    herdr: herdr.run,
    readRecords: async () => open('claude').map(({ pid, id, isParked }) => ({ pid, startedAt: pid, sessionId: id, kind: 'interactive', ...claudeIs(), updatedAt: pid, ...(isParked ? { parkedJobId: '9e46a9be' } : {}) })),
    codexPrompts: { last: async (id) => promptsOf(id).at(-1), has: async (id, isIt) => promptsOf(id).some(isIt) },
    codexThreads: codexThreads ?? (async () => [...new Map(open('codex').map(({ id, title }) => [id, { id, cwd: '/home/ann/garden', name: title.replace(' | garden', ''), activeAt: 1 }])).values()]),
    agyRuns: agyRuns ?? (async () => open('agy').map(({ pid, id }) => ({ serverPid: pid, startedAt: pid, folder: '/home/ann/shed', conversation: id, print: false, ended: false }))),
    // none is opened again here, which would ask for its folder
    sessions: { list: async () => [], info: async () => undefined },
    state: openViewerState(tempDir('ccw-session-panes-')),
    refreshMs,
    agyCommand: 'agy',
    trust: { looks: 60, stepMs: 500 },
    restart: {
      env: [],
      shell: 'posix',
      async endProcess(pid) {
        ended.push(pid);
        herdr.end(pid);
        return true;
      },
    },
  });
  const composer = composerOver({ herdr: herdr.run, panes: view.panes });
  /** The sessions the page is told of, by their panes. */
  const shown = async () => {
    const { workspaces } = await view.layout();
    return Object.fromEntries(workspaces.flatMap(({ tabs }) => tabs.flatMap(({ panes }) => panes.flatMap(({ id, session }) => (session === undefined ? [] : [[id, session]])))));
  };
  return { view, composer, ended, shown };
}

/**
 * @typedef {import('../test-support/simulated-herdr.js').Tab} Tab
 */

/** All that was sent to the agent in a tab. @param {Tab} tab */
const sentTo = (tab) => tab.runs?.terminal.sent;

/**
 * What may come in the place of a session in its tab: the tab that has the other session then.
 * @type {Record<string, (herdr: SimulatedHerdr, tab: Tab, other: Session) => Tab>}
 */
const inItsPlace = {
  ItsPaneClosedAndTheIdWentToAnotherSession(herdr, tab, other) {
    herdr.close(tab);
    return herdr.open('w1', other);
  },
  AnotherSessionRunsInItsPane(herdr, tab, other) {
    herdr.quit(tab);
    herdr.start(tab, other);
    return tab;
  },
  ItsAgentGoesOnWithAnotherSession(herdr, tab, other) {
    herdr.goOn(tab, other);
    return tab;
  },
  HerdrStartedAgainAndAnotherSessionRunsInItsPane(herdr, tab, other) {
    herdr.startAgain();
    herdr.start(tab, other);
    return tab;
  },
};

/** How an agent may leave its shell in front. @type {Record<string, { leave: (herdr: SimulatedHerdr, tab: Tab) => void, hasJobControl?: boolean }>} */
const waysBackToTheShell = {
  ItQuit: { leave: (herdr, tab) => herdr.quit(tab) },
  ItIsSuspended: { leave: (herdr, tab) => herdr.suspend(tab) },
  ItIsSuspendedAndHerdrHasNotNoticed: { leave: (herdr, tab) => herdr.suspend(tab, { isNoticed: false }) },
  ItIsGoneUnnoticedFromAShellWithoutJobControl: { leave: (herdr, tab) => herdr.suspend(tab, { isNoticed: false }), hasJobControl: false },
  ItIsSuspendedInAShellWithinTheShell: {
    leave(herdr, tab) {
      herdr.startShell(tab);
      herdr.suspend(tab, { isNoticed: false });
    },
  },
};

/** @type {Record<string, (view: ReturnType<typeof viewerOver>['view'], session: string) => Promise<{ ok: boolean }>>} */
const waysToEndIt = {
  Quit: (view, session) => view.carryOut('exitSession', { session }),
  StartedAgain: (view, session) => view.carryOut('restartSession', { session, variables: 'none', launcher: 'as-it-ran' }),
};

for (const { beans, apples } of agents) {
  const { agent } = beans;

  test(`${agent}_Should_GetPromptWhereItsTabMoved_When_ItsPanesIdWentToAnotherSession`, async () => {
    const herdr = simulatedHerdr({ givesIdsAgain: true });
    const tab = herdr.open('w1', beans);
    const { composer, shown } = viewerOver(herdr);
    await shown();
    await composer.send(beans.id, 'Water them twice');

    herdr.move(tab, 'w2');
    const other = herdr.open('w1', apples);
    const sent = await composer.send(beans.id, 'And the peas');

    assert.deepEqual({ sent, own: sentTo(tab), other: sentTo(other) }, { sent: { ok: true, pane: 'w2:p1' }, own: ['Water them twice', 'enter', 'And the peas', 'enter'], other: [] });
  });

  test(`${agent}_Should_BeShownWhereItsTabMoved_When_ItsPanesIdWentToAnotherSession`, async () => {
    const herdr = simulatedHerdr({ givesIdsAgain: true });
    const tab = herdr.open('w1', beans);
    const { shown } = viewerOver(herdr, { refreshMs: 0 });
    await shown();

    herdr.move(tab, 'w2');
    herdr.open('w1', apples);

    assert.deepEqual(await shown(), { 'w1:p1': apples.id, 'w2:p1': beans.id });
  });

  test(`${agent}_Should_QuitAloneWhereItsTabMoved_When_ItsPanesIdWentToAnotherSession`, async () => {
    const herdr = simulatedHerdr({ givesIdsAgain: true });
    const tab = herdr.open('w1', beans);
    const { view, shown, ended } = viewerOver(herdr);
    await shown();
    const own = tab.runs?.pid;

    herdr.move(tab, 'w2');
    herdr.open('w1', apples);
    const quit = await view.carryOut('exitSession', { session: beans.id });

    assert.deepEqual({ quit, ended }, { quit: { ok: true }, ended: [own] });
  });

  for (const [name, change] of Object.entries(inItsPlace)) {
    test(`${agent}_Should_LeaveTheOtherSessionAlone_When_${name}`, async () => {
      const herdr = simulatedHerdr({ givesIdsAgain: true });
      const tab = herdr.open('w1', beans);
      const { view, composer, shown, ended } = viewerOver(herdr);
      await shown();
      await composer.liveState(beans.id);

      const other = change(herdr, tab, apples);
      const sent = await composer.send(beans.id, 'And the peas');
      const live = await composer.liveState(beans.id);
      const quit = await view.carryOut('exitSession', { session: beans.id });
      const restarted = await view.carryOut('restartSession', { session: beans.id, variables: 'none', launcher: 'as-it-ran' });

      assert.deepEqual(
        { done: [sent.ok, live.state === 'live', quit.ok, restarted.ok], typed: sentTo(other), ended },
        { done: [false, false, false, false], typed: [], ended: [] },
      );
    });
  }

  // Each goes on with the other's, by /resume: both are open still, neither where it was
  test(`${agent}_Should_GetPromptWhereItIs_When_TwoSessionsChangedTheirTabs`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', beans);
    const other = herdr.open('w1', apples);
    const { composer, shown } = viewerOver(herdr);
    await shown();

    herdr.goOn(tab, apples);
    herdr.goOn(other, beans);
    const sent = await composer.send(beans.id, 'And the peas');

    assert.deepEqual({ sent, own: sentTo(other), apples: sentTo(tab) }, { sent: { ok: true, pane: 'w1:p2' }, own: ['And the peas', 'enter'], apples: [] });
  });

  for (const [name, { leave, hasJobControl }] of Object.entries(waysBackToTheShell)) {
    test(`${agent}_Should_LeaveTheShellAlone_When_${name}`, async () => {
      const herdr = simulatedHerdr({ hasJobControl });
      const tab = herdr.open('w1', beans);
      const { view, composer, shown, ended } = viewerOver(herdr);
      await shown();
      await composer.send(beans.id, 'Water them twice');

      leave(herdr, tab);
      const sent = await composer.send(beans.id, 'And the peas');
      const live = await composer.liveState(beans.id);
      const quit = await view.carryOut('exitSession', { session: beans.id });
      const restarted = await view.carryOut('restartSession', { session: beans.id, variables: 'none', launcher: 'as-it-ran' });

      assert.deepEqual({ done: [sent.ok, live.state === 'live', quit.ok, restarted.ok], typed: tab.typed, ended }, { done: [false, false, false, false], typed: [], ended: [] });
    });
  }

  // Nothing told before what was in front there then: a shell is no agent, though herdr names one a moment longer
  for (const [name, { leave, hasJobControl }] of Object.entries(waysBackToTheShell)) {
    test(`${agent}_Should_LeaveTheShellAlone_When_${name}BeforeTheFirstLook`, async () => {
      const herdr = simulatedHerdr({ hasJobControl });
      const tab = herdr.open('w1', beans);
      leave(herdr, tab);
      const { composer } = viewerOver(herdr);

      const outcomes = [await composer.send(beans.id, 'And the peas'), await composer.interrupt(beans.id)];

      assert.deepEqual([outcomes.map(({ ok }) => ok), tab.typed], [[false, false], []]);
    });
  }

  test(`${agent}_Should_GetPrompt_When_HerdrStartedAgainAndItGoesOnInAnotherPane`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', apples);
    const later = herdr.open('w1', beans);
    const { composer, shown } = viewerOver(herdr);
    await shown();
    await composer.send(beans.id, 'Water them twice');

    herdr.startAgain();
    herdr.start(tab, beans);
    herdr.start(later, apples);
    const sent = await composer.send(beans.id, 'And the peas');

    assert.deepEqual({ sent, own: sentTo(tab), other: sentTo(later) }, { sent: { ok: true, pane: 'w1:p1' }, own: ['And the peas', 'enter'], other: [] });
  });

  test(`${agent}_Should_GetPrompt_When_ItStartedSinceTheLastLookAtHerdr`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', apples);
    const { composer, shown } = viewerOver(herdr);
    await shown();

    const started = herdr.open('w1', beans);
    const sent = await composer.send(beans.id, 'Water them twice');

    assert.deepEqual({ sent, own: sentTo(started), other: sentTo(tab) }, { sent: { ok: true, pane: 'w1:p2' }, own: ['Water them twice', 'enter'], other: [] });
  });

  test(`${agent}_Should_GetPromptInFrontOfAnotherSession_When_ThatOneIsSuspendedBehindIt`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', beans);
    const { composer, shown } = viewerOver(herdr);
    await shown();

    herdr.suspend(tab);
    herdr.start(tab, apples);
    const sent = [await composer.send(beans.id, 'And the peas'), await composer.send(apples.id, 'And the plums')];

    assert.deepEqual({ sent, own: sentTo(tab) }, { sent: [{ ok: false, error: 'outside-herdr' }, { ok: true, pane: 'w1:p1' }], own: ['And the plums', 'enter'] });
  });

  // Suspended with Ctrl+Z, a session lives on behind its shell, or behind another one started there: the tab is the session's
  // that is in front, and nobody's while the shell is
  test(`${agent}_Should_BeShownOnlyWhileInFront_When_ItIsSuspendedAndBroughtBack`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', beans);
    const { shown } = viewerOver(herdr, { refreshMs: 0 });
    const looks = [await shown()];
    const changes = [
      () => herdr.suspend(tab),
      () => herdr.start(tab, apples),
      () => herdr.suspend(tab),
      () => herdr.bringBack(tab, beans),
    ];
    for (const change of changes) {
      change();
      looks.push(await shown());
    }

    assert.deepEqual(looks, [{ 'w1:p1': beans.id }, {}, { 'w1:p1': apples.id }, {}, { 'w1:p1': beans.id }]);
  });

  test(`${agent}_Should_GiveWayToAnotherSessionInItsTab_When_HerdrIsLookedAtOnlyLater`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', beans);
    const { shown } = viewerOver(herdr, { refreshMs: 0 });
    const looks = [await shown()];

    herdr.suspend(tab);
    herdr.start(tab, apples);
    looks.push(await shown());
    herdr.quit(tab);
    herdr.bringBack(tab, beans);
    looks.push(await shown());

    assert.deepEqual(looks, [{ 'w1:p1': beans.id }, { 'w1:p1': apples.id }, { 'w1:p1': beans.id }]);
  });

  test(`${agent}_Should_GetPrompt_When_HerdrStartedItWithoutAShell`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.openWithoutShell('w1', beans);
    const { composer } = viewerOver(herdr);

    assert.deepEqual([await composer.send(beans.id, 'And the peas'), sentTo(tab)], [{ ok: true, pane: 'w1:p1' }, ['And the peas', 'enter']]);
  });

  // Quit, or started again, as a prompt goes in: what is left of the prompt would go to the shell, which runs it
  for (const [what, end] of Object.entries(waysToEndIt)) {
    test(`${agent}_Should_GetThePromptWhole_When_${what}AtTheSameTime`, async () => {
      const herdr = simulatedHerdr();
      const tab = herdr.open('w1', beans);
      const { view, composer, shown } = viewerOver(herdr);
      await shown();
      const its = tab.runs?.terminal;

      const [sent, ended] = await Promise.all([composer.send(beans.id, 'Water them twice'), end(view, beans.id)]);
      const after = await composer.send(beans.id, 'And the peas');

      assert.deepEqual(
        { sent, ended, its: its?.sent, after: after.ok, shell: tab.typed.filter((typed) => /Water|peas/.test(typed)) },
        { sent: { ok: true, pane: 'w1:p1' }, ended: { ok: true }, its: ['Water them twice', 'enter'], after: false, shell: [] },
      );
    });
  }

  // While it asks something the page is to show that, and to answer it: Codex has its terminal's title change all the time then
  test(`${agent}_Should_BeFoundInItsPane_WhileItAsksSomething`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', beans);
    const { composer, shown } = viewerOver(herdr);
    await shown();

    tab.runs?.terminal.asks('npm test');
    const live = await composer.liveState(beans.id);
    const answer = await composer.answer(beans.id, pressing(live.state === 'live' ? live.dialog : undefined, 'Yes'), async () => []);

    assert.deepEqual({ answer, answered: tab.runs?.terminal.answer() }, { answer: { ok: true }, answered: 'Yes' });
  });

  // herdr is asked once more before a prompt, which processes are in front of the pane; a Codex pane's title as well. One
  // that moved it still finds by the id it had, and tells the new one
  test(`${agent}_Should_BeFoundByOneMoreQuestionToHerdr_ThoughItsTabMoved`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', beans);
    const { view, shown } = viewerOver(herdr);
    await shown();
    await view.panes.find(beans.id);

    herdr.move(tab, 'w2');
    const before = herdr.asked.length;
    const place = await view.panes.find(beans.id);

    assert.deepEqual(
      { pane: place.kind === 'pane' ? place.pane : place.kind, asked: herdr.asked.slice(before) },
      { pane: 'w2:p1', asked: ['pane process-info --pane w1:p1', ...(agent === 'codex' ? ['pane get w1:p1'] : [])] },
    );
  });
}

// Two questions of Claude Code's may be drawn alike: of a long plan a low terminal shows but the beginning. Its record tells since when it
// waits for an answer, which is another time for the second. While it waits for none, that time is no part of what it shows
test('Claude Code: an answer is not given to the next question, though it is drawn as the one before', async () => {
  const answered = async (/** @type {'question' | 'models'} */ shows, /** @type {string} */ name, /** @type {string} */ status) => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', { ...agents[0].beans, starts: () => simulatedClaude({ shows }) });
    let statusUpdatedAt = 1;
    const { composer } = viewerOver(herdr, { claudeIs: () => ({ status, statusUpdatedAt }) });
    const answer = async () => {
      const live = await composer.liveState(beansId);
      return pressing(live.state === 'live' ? live.dialog : undefined, name);
    };
    const early = await answer();
    statusUpdatedAt = 2;
    const late = await composer.answer(beansId, early, async () => []);
    return [late, late.ok ? 'taken' : await composer.answer(beansId, await answer(), async () => []), sentTo(tab)];
  };

  assert.deepEqual(
    [await answered('question', 'Green', 'waiting'), await answered('models', 'Opus', 'idle')],
    [[{ ok: false, error: 'no-dialog' }, { ok: true }, ['2']], [{ ok: true }, 'taken', ['down', 's']]],
  );
});

// herdr not installed is told of every session; one that does not answer, or answers with an error — its server newer than
// its program — only of a session that is open, as one in no pane of herdr's
test('find_Should_TellWhySessionIsInNoPane', async () => {
  /** @param {import('../server/composer.js').HerdrReply} reply */
  const answering = (reply) => ({ ...simulatedHerdr(), run: async () => reply });
  const herdrs = {
    missing: answering({ ok: false, error: 'spawn herdr ENOENT', missing: true }),
    unreachable: answering({ ok: false, error: 'no herdr server is running', missing: false }),
    mismatched: answering({ ok: true, json: { error: { code: 'protocol_mismatch' } }, text: '' }),
    answering: simulatedHerdr(),
  };

  const told = await Promise.all(Object.values(herdrs).map((herdr) => Promise.all([
    ...agents.map(async ({ beans }) => (await viewerOver(herdr, { elsewhere: [beans] }).view.panes.find(beansId)).kind),
    viewerOver(herdr).view.panes.find(beansId).then(({ kind }) => kind),
  ])));

  assert.deepEqual(told, [
    ['herdr-missing', 'herdr-missing', 'herdr-missing', 'herdr-missing'],
    ['no-herdr', 'no-herdr', 'no-herdr', 'offline'],
    ['no-herdr', 'no-herdr', 'no-herdr', 'offline'],
    ['outside-herdr', 'outside-herdr', 'outside-herdr', 'offline'],
  ]);
});

/** A thread of the first one's name, as a fork has it. @param {Session} thread @returns {Session} */
const forkOf = (thread) => ({ ...thread, id: applesId });

// Codex gives a fork the name of the thread it goes on from, in the title too: a copy of a tab, made by codex fork <id>, is told by
// that, whatever the order herdr lists the tabs in — it lists one moved to another workspace after the others
test('Codex threads of one name keep to their own tabs when one is moved to another workspace', async () => {
  const beans = { ...agents[1].beans, said: ['› Water the beans', '', '• Done.', ''] };
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', beans);
  const { composer, shown } = viewerOver(herdr, { refreshMs: 0 });
  await shown();
  const copy = herdr.open('w1', { ...forkOf(beans), argv: ['codex', 'fork', beansId] });
  await shown();

  herdr.move(tab, 'w2');
  const sent = [await composer.send(beansId, 'And the peas'), await composer.send(applesId, 'And the plums')];

  assert.deepEqual(
    { shown: await shown(), sent, typed: [sentTo(tab), sentTo(copy)] },
    { shown: { 'w2:p1': beansId, 'w1:p2': applesId }, sent: [{ ok: true, pane: 'w2:p1' }, { ok: true, pane: 'w1:p2' }], typed: [['And the peas', 'enter'], ['And the plums', 'enter']] },
  );
});

// Codex started again with `codex resume <id>`, as herdr brings its panes back: the command tells the thread, not its name alone
test('Codex threads of one name are told by what they were resumed as once herdr was started again', async () => {
  const { beans } = agents[1];
  const herdr = simulatedHerdr();
  const [first, second] = [herdr.open('w1', beans), herdr.open('w1', forkOf(beans))];
  const { shown } = viewerOver(herdr, { refreshMs: 0 });
  await shown();

  herdr.startAgain();
  herdr.start(second, { ...beans, argv: ['codex', 'resume', beansId] });
  herdr.start(first, { ...forkOf(beans), argv: ['codex', 'resume', applesId] });

  assert.deepEqual(await shown(), { 'w1:p1': applesId, 'w1:p2': beansId });
});

// Both quit, and each opened again in the other's tab, picked from Codex's list: where they ran before tells nothing now
test('Codex threads of one name are told by what their terminals show, though they ran in each other\'s tabs before', async () => {
  const beans = { ...agents[1].beans, said: ['› Water the beans', '', '• Done.', ''] };
  const fork = { ...forkOf(beans), said: [...beans.said, '› Prune the roses', '', '• Done.', ''] };
  const herdr = simulatedHerdr();
  const [first, second] = [herdr.open('w1', beans), herdr.open('w1', fork)];
  const { composer, shown } = viewerOver(herdr, { refreshMs: 0 });
  const before = await shown();

  for (const tab of [first, second]) herdr.quit(tab);
  await shown();
  herdr.start(first, fork);
  herdr.start(second, beans);
  const sent = await composer.send(beansId, 'And the peas');

  assert.deepEqual(
    { before, shown: await shown(), sent, typed: [sentTo(first), sentTo(second)] },
    { before: { 'w1:p1': beansId, 'w1:p2': applesId }, shown: { 'w1:p1': applesId, 'w1:p2': beansId }, sent: { ok: true, pane: 'w1:p2' }, typed: [[], ['And the peas', 'enter']] },
  );
});

// /fork, typed in Codex or sent from the page, opens a thread in the first one's place, with its name; /resume may lead back to the
// first. The page follows, and a prompt goes to the thread it is for or nowhere, though herdr was looked at just before
test('Codex gone on in a fork of its thread gets the prompts for the fork, and none for the thread before', async () => {
  const beans = { ...agents[1].beans, said: ['› Water the beans', '', '• Done.', ''] };
  const fork = { ...forkOf(beans), said: [...beans.said, '• Fork created. You can continue here.', ''] };
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', beans);
  const { view, composer } = viewerOver(herdr);
  const prompts = async (/** @type {string} */ words) => [(await composer.send(beansId, `${words} the first`)).ok, (await composer.send(applesId, `${words} the fork`)).ok];
  await view.layout();

  herdr.goOn(tab, fork);
  const forked = await prompts('Into');
  herdr.goOn(tab, { ...fork, said: [...fork.said, '› Prune the roses', '', '• Done.', ''] });
  const goneOn = await prompts('On in');
  herdr.goOn(tab, beans);
  const back = await prompts('Back in');

  assert.deepEqual(
    { forked, goneOn, back, typed: sentTo(tab) },
    { forked: [false, true], goneOn: [false, true], back: [true, false], typed: ['Into the fork', 'enter', 'On in the fork', 'enter', 'Back in the first', 'enter'] },
  );
});

// While Codex and agy work a prompt goes in by another key than at rest, and herdr tells which it is: not by a look at it
// older than what is shown
test('What an agent does is told by a look at herdr no older than the page is shown', async () => {
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', agents[1].beans);
  const { view, shown } = viewerOver(herdr, { refreshMs: 0 });
  await shown();

  herdr.setsToWork(tab);

  assert.deepEqual(await placeOf(view, beansId), { kind: 'pane', session: beansId, agent: 'codex', pane: 'w1:p1', status: 'busy' });
});

// Two threads of one name again, one started in the pane of the other, which is asked for: while herdr is asked who is in
// front, another session is looked for, and herdr tells of the pane for that one too — no word on the one asked for
test('Codex started anew is not taken for the thread before it when another session is looked for meanwhile', { timeout: 5000 }, async () => {
  const { beans } = agents[1];
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', beans);
  const elsewhere = { ...beans, id: 'c2da1db1-1271-4baa-aac2-0f4026b2453a', title: 'Dig the bed | garden' };
  /** @type {Promise<unknown> | undefined} */
  let meanwhile;
  const { view, shown } = viewerOver(
    {
      ...herdr,
      async run(args) {
        const isFirstAsked = args[1] === 'process-info' && meanwhile === undefined && tab.runs?.session.id === applesId;
        if (isFirstAsked) await (meanwhile = view.panes.find(elsewhere.id));
        return herdr.run(args);
      },
    },
    { elsewhere: [elsewhere] },
  );
  await shown();

  herdr.quit(tab);
  herdr.start(tab, forkOf(beans));

  assert.deepEqual(await view.panes.find(beansId), { kind: 'offline' });
});

// ← in the empty box of Claude Code 2.1.358 moves its session to the background, where it goes on under another id, and shows
// the agents view: another session may be opened from it in that terminal, while the record of its process goes on naming
// the first one, with the job that became of it
test('Nothing is typed for a session Claude Code moved to the background, nor is the one its terminal shows ended', async () => {
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', agents[0].beans);
  const { view, composer, shown, ended } = viewerOver(herdr, { refreshMs: 0 });
  await shown();

  herdr.park(tab, agents[0].apples);
  const told = [await composer.send(beansId, 'And the peas'), await composer.liveState(beansId), await view.carryOut('exitSession', { session: beansId }), await view.carryOut('restartSession', { session: beansId, variables: 'none', launcher: 'as-it-ran' })];

  assert.deepEqual(
    { told, shown: await shown(), typed: sentTo(tab), ended },
    { told: [{ ok: false, error: 'parked' }, { state: 'parked', status: 'idle' }, { ok: false, error: 'failed' }, { ok: false, error: 'failed' }], shown: {}, typed: [], ended: [] },
  );
});

// A side question may be answered for minutes, or never: an agent that hangs is quit all the same
test('A session is quit though a side question asked from the page is not answered yet', async () => {
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', agents[0].beans);
  const { composer, view, shown } = viewerOver({
    ...herdr,
    async run(args) {
      const reply = await herdr.run(args);
      return args[1] === 'read' && reply.ok ? { ...reply, text: reply.text.replace('It is in src/config.ts.', '✻ Answering…') } : reply;
    },
  });
  await shown();

  /** @type {string[]} */
  const over = [];
  const aside = composer.btw(beansId, 'where is the limit?').finally(() => over.push('the side question'));
  while (tab.runs?.terminal.sent.includes('enter') === false) await new Promise(setImmediate);
  const quit = await view.carryOut('exitSession', { session: beansId }).finally(() => over.push('the session'));
  await aside;

  assert.deepEqual({ quit, over, shell: tab.typed }, { quit: { ok: true }, over: ['the side question', 'the session'], shell: [] });
});

// A thread of Codex's and its side conversation have one terminal between them: what is done in the one waits for the other
test('What waited for its turn in a pane does nothing there once another session runs in it', async () => {
  const herdr = simulatedHerdr();
  const { beans, apples } = agents[1];
  const sideId = '9c0d7f7e-5555-4666-8777-988899900011';
  const tab = herdr.open('w1', { ...beans, starts: () => simulatedCodex({ keys: 'side', sideBox: 'half a thought' }) });
  /** @param {string} id @param {string} name */
  const thread = (id, name) => ({ id, cwd: '/home/ann/garden', name, activeAt: 1 });
  const codexThreads = async () => (tab.runs?.session.id === apples.id ? [thread(apples.id, 'Pick the apples')] : [thread(beans.id, 'Water the beans'), { ...thread(sideId, 'Count the peas'), side: beans.id }]);
  /** @type {(() => void) | undefined} */
  let goOn;
  let isSlow = false;
  const { composer, view, shown, ended } = viewerOver({
    ...herdr,
    async run(args) {
      if (isSlow && args[1] === 'read' && goOn === undefined) await new Promise((resolve) => (goOn = () => resolve(undefined)));
      return herdr.run(args);
    },
  }, { codexThreads });
  await shown();

  isSlow = true;
  const cleared = composer.clearInput(sideId);
  while (goOn === undefined) await new Promise(setImmediate);
  const waiting = [composer.send(beans.id, 'And the peas'), view.carryOut('exitSession', { session: beans.id })];
  for (let turn = 0; turn < 50; turn++) await new Promise(setImmediate);
  herdr.quit(tab);
  herdr.start(tab, apples);
  goOn?.();
  await cleared;

  assert.deepEqual({ done: (await Promise.all(waiting)).map(({ ok }) => ok), typed: sentTo(tab), ended }, { done: [false, false], typed: [], ended: [] });
});

// herdr may take seconds for a call, and what is done in a pane as many calls: whoever quits it does not wait for all of them
test('Quit has what is typed in the pane at the time give up first, however long that would take', async () => {
  const herdr = simulatedHerdr();
  const beans = { ...agents[0].beans, starts: () => simulatedClaude({ shows: 'transcript' }) };
  const tab = herdr.open('w1', beans);
  let isSlow = false;
  const { composer, view, shown } = viewerOver({
    ...herdr,
    async run(args) {
      if (isSlow && args[0] === 'pane' && args[1] !== 'process-info') await delay(3700);
      return herdr.run(args);
    },
  });
  await shown();
  const { terminal } = tab.runs ?? {};

  isSlow = true;
  const [sent, quit] = await Promise.all([composer.send(beans.id, 'please review\nthe index'), view.carryOut('exitSession', { session: beans.id })]);

  assert.deepEqual({ sent: sent.ok, quit, shell: tab.typed, entered: terminal?.sent.includes('enter') }, { sent: false, quit: { ok: true }, shell: [], entered: false });
});

for (const { beans } of agents) {
  // herdr killed and started again gives a pane's id to another; an agent may be gone from its pane at any moment
  test(`${beans.agent}_Should_GetNothingMore_When_ItIsInFrontNoLongerAsAKeyGoes`, async () => {
    const lost = [];
    for (const key of [1, 2]) {
      const herdr = simulatedHerdr();
      const tab = herdr.open('w1', beans);
      let looks = 0;
      const { composer, shown } = viewerOver({
        ...herdr,
        async run(args) {
          const reply = await herdr.run(args);
          // after the look that lets the text go in, and after the one that shows it there
          const isItsLook = args[1] === 'read' && (tab.runs?.terminal.sent.length ?? 0) === key - 1;
          if (isItsLook && ++looks === 1) herdr.quit(tab);
          return reply;
        },
      });
      await shown();
      looks = 0;
      lost.push({ sent: (await composer.send(beans.id, 'touch the beans')).ok, shell: tab.typed });
    }

    assert.deepEqual(lost, [{ sent: false, shell: [] }, { sent: false, shell: [] }]);
  });
}

/**
 * A viewer with the terminal of a tab open on the page as well, where keys are typed once herdr has been asked this while a command
 * of the page is under way there.
 * @param {Pick<SimulatedHerdr, 'run' | 'living' | 'end'>} herdr @param {Tab} tab
 * @param {{ keys: string, after: (args: readonly string[]) => boolean }} typed
 */
function viewerTypedIn(herdr, tab, { keys, after }) {
  /** @type {Promise<{ ok: boolean }> | undefined} */
  let typing;
  const viewer = viewerOver({
    ...herdr,
    async run(args) {
      const reply = await herdr.run(args);
      if (after(args) && !viewer.view.panes.isFree(tab.pane)) typing ??= terminals.type(tab.pane, keys);
      return reply;
    },
  });
  const terminals = createTerminals({ io: paneIoOf(herdr.run), commands: viewer.view.panes, quickMs: 40, slowMs: 500, quickForMs: 4000 });
  return { ...viewer, areTyped: async () => (await typing)?.ok };
}

for (const { beans } of agents) {
  // They would come between its text and its Enter, and be sent with it
  test(`${beans.agent}_Should_GetThePromptAlone_When_KeysAreTypedInThePagesTerminalMeanwhile`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', beans);
    const { composer, shown, areTyped } = viewerTypedIn(herdr, tab, { keys: ' and the peas', after: (args) => args.includes('Water them twice') });
    await shown();

    const { ok } = await composer.send(beans.id, 'Water them twice');

    assert.deepEqual({ ok, areTyped: await areTyped(), got: sentTo(tab) }, { ok: true, areTyped: true, got: ['Water them twice', 'enter', ' and the peas'] });
  });

  test(`${beans.agent}_Should_LeaveNoKeysToTheShell_When_ItIsQuitAsTheyAreTypedInThePagesTerminal`, async () => {
    const herdr = simulatedHerdr();
    const tab = herdr.open('w1', beans);
    const { view, shown, areTyped } = viewerTypedIn(herdr, tab, { keys: 'rm -r old\r', after: (args) => args[1] === 'process-info' });
    await shown();

    const quit = await view.carryOut('exitSession', { session: beans.id });

    assert.deepEqual({ quit, areTyped: await areTyped(), shell: tab.typed }, { quit: { ok: true }, areTyped: false, shell: [] });
  });
}

// It may take minutes to be answered, and its reader may want to close it in the terminal
test('Keys typed in the page\'s terminal do not wait for a side question to be answered', async () => {
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', agents[0].beans);
  const unanswered = {
    ...herdr,
    /** @param {readonly string[]} args */
    async run(args) {
      const reply = await herdr.run(args);
      return args[1] === 'read' && reply.ok ? { ...reply, text: reply.text.replace('It is in src/config.ts.', '✻ Answering…') } : reply;
    },
  };
  const { composer, shown, areTyped } = viewerTypedIn(unanswered, tab, { keys: 'c', after: () => tab.runs?.terminal.sent.includes('enter') === true });
  await shown();

  await composer.btw(beansId, 'where is the limit?');
  await areTyped();

  assert.deepEqual(tab.runs?.terminal.sent, ['/btw where is the limit?', 'enter', 'c', 'esc']);
});

/** How an agent asks whether to trust the folder it starts in, its cursor on the first answer. */
const trustQuestions = {
  claude: { asks: ['Trust this folder?', '', ' │ /home/ann/garden'], answers: ['No, exit', 'Yes, I trust this folder'], mark: '❯', keys: 'enter to confirm · esc to cancel' },
  agy: { asks: ['      Antigravity CLI 1.5.9', '', 'Do you trust the contents of this project?'], answers: ['Yes, I trust this folder', 'No, exit'], mark: '>', keys: '  ↑/↓ Navigate · enter Confirm' },
};

/**
 * An agent in a folder it was never in: it asks that first, and has its box once it is answered. Its pane is scrolled up in herdr.
 * @param {keyof typeof trustQuestions} agent
 * @param {object} [told]
 * @param {() => boolean} [told.isDrawn] - whether the question is on its screen yet
 * @param {number} [told.anewAfterMs] - so long after it was drawn it is drawn anew, the cursor back on the first answer: until then Enter
 *   is lost
 * @param {readonly string[]} [told.asksThen] - what it asks next, under this question, in place of its box
 */
function askingToTrust(agent, { isDrawn = () => true, anewAfterMs = 0, asksThen } = {}) {
  const { asks, answers, mark, keys } = trustQuestions[agent];
  const own = agent === 'claude' ? simulatedClaude() : simulatedAgy();
  /** When it was looked at first. @type {number | undefined} */
  let drawnAt;
  let isDrawnAnew = false;
  let cursor = 0;
  /** @type {string | undefined} */
  let answered;
  const draw = () => {
    drawnAt ??= Date.now();
    if (isDrawnAnew || Date.now() - drawnAt < anewAfterMs) return;
    isDrawnAnew = true;
    cursor = 0;
  };
  /** @param {string} key */
  const press = (key) => {
    own.sent.push(key);
    if (key === 'down') cursor = (cursor + 1) % answers.length;
    if (key === 'enter' && isDrawnAnew) answered = answers[cursor];
  };
  return {
    ...own,
    answered: () => answered,
    /** @type {typeof own.run} */
    async run(args) {
      const [, command, , ...rest] = args;
      if (answered !== undefined && asksThen === undefined) return own.run(args);
      draw();
      const question = [...asks, '', ...answers.map((answer, at) => `${at === cursor ? mark : ' '} ${answer}`), ''];
      const last = isDrawn() ? [...question, ...(answered === undefined ? [keys] : asksThen ?? [])] : [];
      if (command === 'read') return { ok: true, json: undefined, text: args.includes('visible') ? '$ ls' : last.join('\n') };
      rest.forEach(press);
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    },
  };
}

/**
 * A tab that the page opened with an agent, which asks that there.
 * @param {keyof typeof trustQuestions} agent
 * @param {Parameters<typeof askingToTrust>[1]} [asked]
 * @param {(args: readonly string[], done: { herdr: SimulatedHerdr, tab: Tab, reply: HerdrReply }) => Promise<HerdrReply> | HerdrReply} [replied] - what the
 *   viewer hears once herdr has done this in the tab: its reply, unless told
 */
async function openedAsking(agent, asked, replied = (_, { reply }) => reply) {
  const herdr = simulatedHerdr();
  herdr.open('w1');
  const asking = askingToTrust(agent, asked);
  let isStarted = false;
  const viewer = viewerOver({
    ...herdr,
    async run(args) {
      const reply = await herdr.run(args);
      if (isStarted) return replied(args, { herdr, tab: herdr.tab('w1:p2'), reply });
      // its command is entered in the shell of the new tab
      isStarted = args[1] === 'send-keys';
      if (isStarted) herdr.start(herdr.tab('w1:p2'), { agent, id: beansId, title: 'Water the beans', starts: () => asking });
      return reply;
    },
  });
  await viewer.view.carryOut('createTab', { tab: 'w1:t1', start: agent });
  return { ...viewer, herdr, asking, tab: herdr.tab('w1:p2') };
}

/** The viewer waits no longer than that for the question. */
const askedByThen = () => delay(60_000);

for (const { agent, keys } of /** @type {const} */ ([{ agent: 'claude', keys: ['down', 'enter'] }, { agent: 'agy', keys: ['enter'] }])) {
  // The user chose the folder, and a phone cannot get through such a question
  test(`${agent}_Should_BeToldToTrustItsFolder_When_ItAsksInATabThePageOpened`, async () => {
    const { asking, tab } = await openedAsking(agent);
    await askedByThen();

    assert.deepEqual({ keys: asking.sent, answered: asking.answered(), shell: tab.typed }, { keys, answered: 'Yes, I trust this folder', shell: [agent, 'enter'] });
  });

  // Claude Code 2.1.358 draws the question twice, up to a third of a second apart. What was pressed before the second one is lost with the
  // first, and an Enter that meets it chooses the answer that the cursor is back on
  test(`${agent}_Should_BeToldToTrustItsFolder_When_ItDrawsItsQuestionAnew`, async () => {
    const [soon, late] = [await openedAsking(agent, { anewAfterMs: 300 }), await openedAsking(agent, { anewAfterMs: 900 })];
    await askedByThen();

    assert.deepEqual(
      [soon, late].map(({ asking }) => ({ keys: asking.sent, answered: asking.answered() })),
      [{ keys, answered: 'Yes, I trust this folder' }, { keys: [...keys, ...keys], answered: 'Yes, I trust this folder' }],
    );
  });
}

// One more Enter would answer what it asks next, whatever that is
test('A question whether to trust a folder is answered once, though it stays in view over the next one', async () => {
  const { asking } = await openedAsking('agy', { asksThen: ['Send usage reports?', '> Yes', '  No'] });
  await askedByThen();

  assert.deepEqual({ keys: asking.sent, answered: asking.answered() }, { keys: ['enter'], answered: 'Yes, I trust this folder' });
});

// Suspended with Ctrl+Z at any moment, it leaves the shell in front, and its question in view over that. Another agent asks for whoever
// started that one
test('A question whether to trust a folder gets no key once the agent that asked is not in front of its pane', async () => {
  /** @type {Record<string, { looks: number, comes?: keyof typeof trustQuestions }>} */
  const gone = { afterItIsSeen: { looks: 1 }, afterItIsSeenAgain: { looks: 2 }, asItIsAnswered: { looks: 3 }, asItsCursorIsOnYes: { looks: 5 }, forAnother: { looks: 3, comes: 'claude' } };
  /** @type {Record<string, object>} */
  const got = {};
  for (const [when, { looks, comes }] of Object.entries(gone)) {
    const other = comes === undefined ? undefined : askingToTrust(comes);
    let seen = 0;
    /** @type {HerdrReply | undefined} */
    let inView;
    const { asking, tab } = await openedAsking('claude', {}, ([, command], { herdr, tab: its, reply }) => {
      if (command !== 'read') return reply;
      if (inView !== undefined) return other === undefined ? inView : reply;
      if (!reply.ok || !reply.text.includes('trust') || ++seen !== looks) return reply;
      inView = reply;
      herdr.suspend(its);
      if (other !== undefined) herdr.start(its, { agent: 'claude', id: applesId, title: 'Pick the apples', starts: () => other });
      return reply;
    });
    await askedByThen();
    got[when] = { keys: asking.sent, shell: tab.typed.slice(2), other: other?.sent };
  }

  assert.deepEqual(got, {
    afterItIsSeen: { keys: [], shell: [], other: undefined },
    afterItIsSeenAgain: { keys: [], shell: [], other: undefined },
    asItIsAnswered: { keys: [], shell: [], other: undefined },
    asItsCursorIsOnYes: { keys: ['down'], shell: [], other: undefined },
    forAnother: { keys: [], shell: [], other: [] },
  });
});

// The page shows what agy asks as a card. The keys of its answer and the viewer's own would choose what neither meant. The tab may
// be in another workspace by then, its pane under a new id
test('A question whether to trust a folder that is being answered on the page gets that answer alone', async () => {
  let isDrawn = false;
  // herdr takes its time to say that a key went in: the viewer's own looks come in between
  const { herdr, tab, composer, asking } = await openedAsking('agy', { isDrawn: () => isDrawn }, async ([, command], { reply }) => {
    if (command === 'send-keys') await delay(1200);
    return reply;
  });
  herdr.move(tab, 'w2');
  isDrawn = true;
  const asked = await composer.liveState(beansId);

  const reply = await composer.answer(beansId, pressing(asked.state === 'live' ? asked.dialog : undefined, 'No, exit'), async () => []);
  await askedByThen();

  assert.deepEqual({ reply, keys: asking.sent, answered: asking.answered() }, { reply: { ok: true }, keys: ['down', 'enter'], answered: 'No, exit' });
});

test('A herdr started after the viewer is found once it is there', async () => {
  const herdr = simulatedHerdr();
  herdr.open('w1', agents[0].beans);
  let isThere = false;
  const { view } = viewerOver({ ...herdr, run: async (args) => (isThere ? herdr.run(args) : { ok: false, error: 'spawn herdr ENOENT', missing: true }) }, { refreshMs: 0 });

  const before = await view.panes.find(beansId);
  isThere = true;

  assert.deepEqual([before.kind, (await view.panes.find(beansId)).kind], ['herdr-missing', 'pane']);
});

// herdr may fail to tell what runs in a pane, busy or just started: the session is there again as soon as it tells
for (const { beans } of agents) {
  test(`${beans.agent}: a session herdr failed to tell of is shown at the next look`, async () => {
    const herdr = simulatedHerdr();
    herdr.open('w1', beans);
    let isTold = false;
    const { shown } = viewerOver({ ...herdr, run: async (args) => (isTold || args[1] !== 'process-info' ? herdr.run(args) : { ok: false, error: 'timed out', missing: false }) }, { refreshMs: 0 });

    await shown();
    isTold = true;

    assert.deepEqual(await shown(), { 'w1:p1': beansId });
  });
}

// "It runs outside herdr" would send the reader to look for it elsewhere
for (const { beans, apples } of agents) {
  test(`${beans.agent}: a session is told to be outside herdr only once herdr tells what runs in its panes`, async () => {
    const herdr = simulatedHerdr();
    herdr.open('w1', beans);
    let isTold = false;
    const { view } = viewerOver(
      { ...herdr, run: async (args) => (isTold || args[1] !== 'process-info' ? herdr.run(args) : { ok: false, error: 'timed out', missing: false }) },
      { refreshMs: 0, elsewhere: [apples] },
    );
    /** @type {string[][]} */
    const found = [];
    for (const tells of [false, true, false]) {
      isTold = tells;
      found.push([(await view.panes.find(beans.id)).kind, (await view.panes.find(apples.id)).kind]);
    }

    assert.deepEqual(found, [['no-herdr', 'no-herdr'], ['pane', 'outside-herdr'], ['no-herdr', 'no-herdr']]);
  });
}

test('A session closed is told so with nothing asked of herdr', async () => {
  const herdr = simulatedHerdr();
  herdr.open('w1', agents[0].apples);
  const { view, shown } = viewerOver(herdr);
  await shown();
  const before = herdr.asked.length;

  assert.deepEqual([await view.panes.find(beansId), herdr.asked.slice(before)], [{ kind: 'offline' }, []]);
});

// Codex's threads take a while to read the first time
test('A prompt to Claude Code waits for no other agent to tell its sessions', { timeout: 5000 }, async () => {
  const herdr = simulatedHerdr();
  herdr.open('w1', agents[1].apples);
  herdr.open('w1', agents[0].beans);
  const { composer } = viewerOver(herdr, { codexThreads: () => new Promise(() => undefined) });

  assert.deepEqual(await composer.send(beansId, 'And the peas'), { ok: true, pane: 'w1:p2' });
});

/**
 * agy in a tab before its first message, the page told of it by its run's own id; says — its first message said, agy makes
 * the conversation it goes by from then on.
 */
async function agyBeforeItsFirstMessage() {
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', agents[2].beans);
  /** @type {import('../server/agy-live.js').AgyRun} */
  const run = { serverPid: tab.runs?.pid ?? 0, startedAt: 1000, folder: '/home/ann/garden', conversation: undefined, print: false, ended: false };
  const viewer = viewerOver(herdr, { agyRuns: async () => [{ ...run }] });
  const id = agyStartedId(run);
  assert.deepEqual(await viewer.shown(), { 'w1:p1': id });
  return { ...viewer, tab, id, says: () => (run.conversation = beansId) };
}

test('A prompt sent right after agy\'s first message reaches it by the id the page still has', async () => {
  const { composer, tab, id, says } = await agyBeforeItsFirstMessage();
  says();

  assert.deepEqual([await composer.send(id, 'And the peas'), sentTo(tab)], [{ ok: true, pane: 'w1:p1' }, ['And the peas', 'enter']]);
});

test('agy restarted by the id it had before its first message goes on with its conversation', async () => {
  const { view, tab, id, says } = await agyBeforeItsFirstMessage();
  says();

  assert.deepEqual([await view.carryOut('restartSession', { session: id, variables: 'none', launcher: 'as-it-ran' }), tab.typed], [{ ok: true }, [`agy --conversation ${beansId}`, 'enter']]);
});

/** The id Codex gives a thread it makes at a time. @param {number} ms @param {number} which */
const threadMadeAt = (ms, which) => `${ms.toString(16).padStart(12, '0').replace(/^(.{8})/, '$1-')}-7000-8000-00000000000${which}`;

// Before its first message a thread of Codex's names no folder: a tab the page started Codex in runs the first one made since,
// also moved to another workspace meanwhile
test('Codex started from the page is told by its start in the tab it moved with, not in the one that got its pane\'s id', async () => {
  const herdr = simulatedHerdr({ givesIdsAgain: true });
  herdr.open('w1');
  /** @type {import('../server/codex-live.js').LiveThread[]} */
  const threads = [];
  const { view, shown } = viewerOver(herdr, { refreshMs: 0, codexThreads: async () => threads });
  const { beans, apples } = agents[1];
  const opened = await view.carryOut('createTab', { tab: 'w1:t1', start: 'codex' });
  assert.deepEqual(opened, { ok: true, target: '#/pane/w1:p2' });
  const tab = herdr.tab('w1:p2');
  herdr.start(tab, { ...beans, title: 'garden' });
  await shown();

  herdr.move(tab, 'w2');
  herdr.start(herdr.open('w1'), { ...apples, title: 'garden' });
  const now = Date.now();
  const [own, others] = [threadMadeAt(now, 1), threadMadeAt(now + 5, 2)];
  threads.push({ id: others, cwd: undefined, name: undefined, activeAt: undefined }, { id: own, cwd: undefined, name: undefined, activeAt: undefined });

  assert.deepEqual(await shown(), { 'w2:p1': own, 'w1:p2': others });
});
