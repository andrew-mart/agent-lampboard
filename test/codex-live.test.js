import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { codexPanes, createCodexThreads, threadsFitting } from '../server/codex-live.js';

/**
 * @param {string} paneId
 * @param {string} cwd
 * @param {string} [title]
 * @returns {import('../server/herdr.js').Pane}
 */
const codexPane = (paneId, cwd, title) => ({ paneId, workspaceId: paneId.split(':')[0] ?? '', tabId: undefined, terminal: undefined, cwd, agent: 'codex', status: 'working', title, size: undefined, activity: 1 });

// Codex the page started in a pane runs the first thread not written yet made after it started — a thread's id tells
// when it was made (a UUID of version 7) — however many others not written yet Codex holds open elsewhere: Codex left
// open with nothing sent in another terminal, a side conversation. One made before the start is none of it; one taken by
// another pane started from the page later is that pane's
test('codexPanes_Should_GivePaneCodexWasStartedInFromThePage_TheFirstThreadMadeAfterItsStart', () => {
  const unwritten = (/** @type {string} */ id) => ({ id, cwd: undefined, name: undefined, activeAt: undefined });
  // made 2026-11-11 12:00:00, 2026-11-11 18:00:00, 2026-11-12 05:47:13 and 05:52:00 (UTC)
  const yesterday = unwritten('01a1ca7a-ae00-70aa-8bbb-000000000000');
  const evening = unwritten('01a1cbc4-4500-71aa-8bbb-111111111111');
  const fresh = unwritten('01a1ce4b-bee8-72aa-8bbb-222222222222');
  const later = unwritten('01a1ce50-2000-73aa-8bbb-333333333333');
  const threads = [yesterday, evening, later, fresh];
  const started = (/** @type {string} */ at) => Date.parse(at);

  assert.deepEqual(
    {
      one: [...codexPanes([codexPane('w6:p1', 'D:\\agent')], threads, { started: new Map([['w6:p1', started('2026-11-12T05:47:10Z')]]) }).sessions],
      two: [...codexPanes([codexPane('w6:p1', 'D:\\agent'), codexPane('w7:p1', 'D:\\agent')], threads, { started: new Map([['w6:p1', started('2026-11-12T05:47:10Z')], ['w7:p1', started('2026-11-12T05:51:58Z')]]) }).sessions].sort(),
      notStartedHere: [...codexPanes([codexPane('w6:p1', 'D:\\agent')], threads).sessions],
    },
    {
      one: [['w6:p1', fresh.id]],
      two: [['w6:p1', fresh.id], ['w7:p1', later.id]],
      notStartedHere: [],
    },
  );
});

// Codex opened in a tab writes its session's file only with the thread's first message: before it the thread is open —
// its folder unknown — and the one Codex pane left with no thread runs it, when there is only one of each; with more,
// they cannot be told apart and are left alone
test('codexPanes_Should_GiveThePaneLeftTheOneThreadNotWrittenYet', () => {
  const fresh = { id: 'fresh', cwd: undefined, name: undefined, activeAt: undefined };
  const shop = { id: 'thread-shop', cwd: 'D:\\dev\\shop', name: undefined, activeAt: 2 };
  const panes = [codexPane('w1:p1', 'D:\\dev\\shop'), codexPane('w2:p1', 'D:\\dev\\blog')];

  assert.deepEqual(
    {
      one: [...codexPanes(panes, [shop, fresh]).sessions],
      twoThreads: [...codexPanes(panes, [shop, fresh, { ...fresh, id: 'fresh-too' }]).sessions],
      twoPanes: [...codexPanes([...panes, codexPane('w3:p1', 'D:\\dev\\docs')], [shop, fresh]).sessions],
    },
    {
      one: [
        ['w1:p1', 'thread-shop'],
        ['w2:p1', 'fresh'],
      ],
      twoThreads: [['w1:p1', 'thread-shop']],
      twoPanes: [['w1:p1', 'thread-shop']],
    },
  );
});

// A Codex pane runs the thread open in its folder: the one Codex holds open there — a folder's case and slashes aside
test('codexPanes_Should_GiveCodexPaneTheThreadOpenInItsFolder', () => {
  const threads = [
    { id: 'thread-shop', cwd: 'D:\\dev\\shop', name: undefined, activeAt: 2 },
    { id: 'thread-blog', cwd: 'D:\\dev\\blog', name: undefined, activeAt: 3 },
  ];

  assert.deepEqual([...codexPanes([codexPane('w1:p1', 'd:/dev/shop/')], threads).sessions], [['w1:p1', 'thread-shop']]);
});

// Several Codex panes in one folder: each runs the thread its title names — Codex titles its terminal by the thread's
// name — and the one left the thread left; panes and threads that cannot be told apart are left alone
test('codexPanes_Should_TellThreadsOfOneFolderByPaneTitles_AndLeaveTheOnesItCannotTell', () => {
  const threads = [
    { id: 'rate', cwd: 'D:\\dev\\shop', name: 'Add a rate limit', activeAt: 1 },
    { id: 'login', cwd: 'D:\\dev\\shop', name: 'Fix the login', activeAt: 2 },
    { id: 'fresh', cwd: 'D:\\dev\\shop', name: undefined, activeAt: 3 },
    { id: 'blog-a', cwd: 'D:\\dev\\blog', name: undefined, activeAt: 4 },
    { id: 'blog-b', cwd: 'D:\\dev\\blog', name: undefined, activeAt: 5 },
  ];
  const panes = [
    codexPane('w1:p1', 'D:\\dev\\shop', 'Fix the login | shop'),
    codexPane('w1:p2', 'D:\\dev\\shop', 'shop'),
    codexPane('w1:p3', 'D:\\dev\\shop', 'Add a rate limit | shop'),
    codexPane('w2:p1', 'D:\\dev\\blog', 'blog'),
    codexPane('w2:p2', 'D:\\dev\\blog', 'blog'),
  ];

  assert.deepEqual([...codexPanes(panes, threads).sessions].sort(), [['w1:p1', 'login'], ['w1:p2', 'fresh'], ['w1:p3', 'rate']]);
});

// A pane whose title names no thread is given the one left in its folder only when that one has no name: a named thread
// would show its name in its pane's title — it runs elsewhere, the pane's own thread not listed yet
test('codexPanes_Should_LeavePaneAlone_When_TheThreadLeftInItsFolderHasANameItsTitleDoesNotShow', () => {
  const threads = [{ id: 'elsewhere', cwd: 'D:\\dev\\shop', name: 'Fix the login', activeAt: 1 }];

  assert.deepEqual([...codexPanes([codexPane('w1:p1', 'D:\\dev\\shop', 'shop')], threads).sessions], []);
});

// The threads Codex holds open — a lock it holds on each — that a person runs, with their folders and the names Codex
// gave them last; a subagent's thread, and one no longer open — its lock file left, held by no one — are not among them
test('codexThreads_Should_ListThreadsCodexHoldsOpen_ThatAPersonRuns_WithTheirLatestNames', async () => {
  const home = tempDir('ccw-codex-home-');
  await mkdir(join(home, 'thread-writer-locks'));
  for (const name of ['.coordination.lock', 'shop.lock', 'helper.lock', 'closed.lock', 'fresh.lock']) await writeFile(join(home, 'thread-writer-locks', name), '');
  const names = [
    { id: 'shop', thread_name: 'Add a limit', updated_at: '2026-10-14T10:00:00Z' },
    { id: 'gone', thread_name: 'Old work', updated_at: '2026-10-14T10:01:00Z' },
    { id: 'shop', thread_name: 'Add a rate limit', updated_at: '2026-10-14T10:02:00Z' },
  ];
  await writeFile(join(home, 'session_index.jsonl'), `${names.map((entry) => JSON.stringify(entry)).join('\n')}\n`);
  /** @type {Record<string, { cwd: string, kind: 'interactive' | 'sdk', activeAt: number }>} */
  const sessions = { shop: { cwd: 'D:\\dev\\shop', kind: 'interactive', activeAt: 7 }, helper: { cwd: 'D:\\dev\\shop', kind: 'sdk', activeAt: 8 }, gone: { cwd: 'D:\\dev\\shop', kind: 'interactive', activeAt: 1 }, closed: { cwd: 'D:\\dev\\shop', kind: 'interactive', activeAt: 2 } };
  const threads = createCodexThreads({ home, summaryOf: async (id) => sessions[id], held: async (lock) => !lock.endsWith('closed.lock') });

  assert.deepEqual(
    [...(await threads.open())].sort((one, other) => one.id.localeCompare(other.id)),
    [
      { id: 'fresh', cwd: undefined, name: undefined, activeAt: undefined },
      { id: 'shop', cwd: 'D:\\dev\\shop', name: 'Add a rate limit', activeAt: 7 },
    ],
  );
});

// A side conversation Codex holds open — its /btw, beside the thread it forks — is listed with that thread; no pane is
// given it, though its pane's title names it: the pane runs the thread it forks
test('codexThreads_And_codexPanes_Should_ListSideConversationWithItsThread_AndGiveItNoPane', async () => {
  const home = tempDir('ccw-codex-home-');
  await mkdir(join(home, 'thread-writer-locks'));
  for (const name of ['garden.lock', 'tomato.lock']) await writeFile(join(home, 'thread-writer-locks', name), '');
  await writeFile(join(home, 'session_index.jsonl'), `${JSON.stringify({ id: 'tomato', thread_name: 'Answer tomato colour', updated_at: '2026-12-20T09:00:00Z' })}\n`);
  /** @type {Record<string, { cwd: string, kind: 'interactive', activeAt: number, side?: string }>} */
  const sessions = { garden: { cwd: 'D:\\dev\\garden', kind: 'interactive', activeAt: 7 }, tomato: { cwd: 'D:\\dev\\garden', kind: 'interactive', activeAt: 9, side: 'garden' } };
  const threads = await createCodexThreads({ home, summaryOf: async (id) => sessions[id], held: async () => true }).open();

  assert.deepEqual(
    {
      threads: [...threads].sort((one, other) => one.id.localeCompare(other.id)),
      panes: [...codexPanes([codexPane('w1:p1', 'D:\\dev\\garden', 'Answer tomato colour | garden')], threads).sessions],
    },
    {
      threads: [
        { id: 'garden', cwd: 'D:\\dev\\garden', name: undefined, activeAt: 7 },
        { id: 'tomato', cwd: 'D:\\dev\\garden', name: 'Answer tomato colour', activeAt: 9, side: 'garden' },
      ],
      panes: [['w1:p1', 'garden']],
    },
  );
});

// Codex may go over to a worktree while herdr tells the folder of its shell still: the terminal it was seen in and the name that the
// title begins with tell its thread there. While Codex asks something the name has a mark ahead of it, going on and off
test('codexPanes_Should_GivePaneTheThread_When_ItsTitleHasTheMarkOfAQuestion', () => {
  const seen = { workspace: 'Garden', tab: '1', earlierTabs: [], terminal: 'term_1', folder: 'D:\\dev\\garden', firstSeen: 1, lastSeen: 2, open: true, note: undefined };
  const threads = [
    { id: 'thread-beans', cwd: 'D:\\dev\\garden-beds', name: 'Water the beans', activeAt: 1 },
    { id: 'thread-peas', cwd: 'D:\\dev\\garden-beds', name: 'Pick the peas by the wall and then the beans behind the shed', activeAt: 2 },
  ];
  const history = { 'thread-beans': seen, 'thread-peas': seen };
  const paneOf = (/** @type {string} */ title) => ({ ...codexPane('w1:p1', 'D:\\dev\\garden', title), terminal: 'term_1' });

  const beans = ['Water the beans', 'Water the beans | garden', '[ ! ] Action Required | Water the beans | garden', '[ . ] Action Required | Water the beans'];
  const peas = ['Pick the peas by the wall and then the beans ...', '[ ! ] Action Required | Pick the peas by the wall and then the beans ... | garden'];
  const another = 'Water the beans and the roses | garden';

  assert.deepEqual(
    [...beans, ...peas, another].map((title) => [...codexPanes([paneOf(title)], threads, { history }).sessions]),
    [...beans.map(() => [['w1:p1', 'thread-beans']]), ...peas.map(() => [['w1:p1', 'thread-peas']]), []],
  );
});

// Codex cuts a name longer than 48 letters to the first 45 for its title, and puts three dots after them. A name may have dots and
// bars of its own; the folder's is cut as well, to 24 letters, and /title may put it first
test('codexPanes_Should_GivePaneTheThread_When_CodexHasCutItsLongNameInTheTitle', () => {
  const cut = [
    ['Water the beans by the wall and then the peas behind the shed', 'Water the beans by the wall and then the peas... | garden'],
    ['Water the beans by the wall and then the peas behind the shed', '[ ! ] Action Required | Water the beans by the wall and then the peas... | garden'],
    ['Water the beans by the wall and then the peas behind the shed', 'Water the beans by the wall and then the peas... | the-garden-behind-the...'],
    ['Water the beans by the wall and then the peas behind the shed', 'garden | Water the beans by the wall and then the peas...'],
    ['Water the beans by the wall and the peas now or later on', 'Water the beans by the wall and the peas now ... | garden'],
    ['Water the beans by the wall and then the pea.... and so on', 'Water the beans by the wall and then the pea.... | garden'],
    ['Water the beans | and then the peas behind the shed, all of them', 'Water the beans | and then the peas behind th... | garden'],
    ['Water the beans by the wall... | and then the peas behind the shed', 'Water the beans by the wall... | and then the... | garden'],
  ];
  /** @param {string | undefined} name @param {string | undefined} title */
  const told = (name, title) => {
    const others = ['Water the beans', 'Water the beans by the wall...'].map((other) => ({ id: other, cwd: '/home/ann/garden', name: other, activeAt: 2 }));
    const threads = [{ id: 'long', cwd: '/home/ann/garden', name, activeAt: 1 }, ...others];
    return Object.fromEntries(codexPanes([codexPane('w1:p1', '/home/ann/garden', title)], threads).sessions);
  };

  assert.deepEqual(cut.map(([name, title]) => ({ title, told: told(name, title) })), cut.map(([, title]) => ({ title, told: { 'w1:p1': 'long' } })));
});

// Blanks in a row are one in the title, and what has no width is left out: what makes a sign an emoji, or one of several. A title
// that has it still names the thread as well
test('codexPanes_Should_GivePaneTheThread_When_CodexWritesItsNameOtherwiseInTheTitle', () => {
  const threads = [
    { id: 'blanks', cwd: '/home/ann/garden', name: 'Dig  the bed', activeAt: 1 },
    { id: 'emoji', cwd: '/home/ann/garden', name: '\u26a0\ufe0f Water the beans', activeAt: 2 },
    { id: 'both', cwd: '/home/ann/garden', name: 'Water the  beans \u{1f468}\u200d\u{1f33e} by the wall and then the peas behind the shed', activeAt: 3 },
    { id: 'whole', cwd: '/home/ann/garden', name: '\u26a0\ufe0f Pick the apples', activeAt: 4 },
  ];
  const titles = [
    'Dig the bed | garden',
    '\u26a0 Water the beans | garden',
    'Water the beans \u{1f468}\u{1f33e} by the wall and then the p... | garden',
    '\u26a0\ufe0f Pick the apples | garden',
  ];
  const panes = titles.map((title, at) => codexPane(`w1:p${at + 1}`, '/home/ann/garden', title));

  assert.deepEqual(Object.fromEntries(codexPanes(panes, threads).sessions), { 'w1:p1': 'blanks', 'w1:p2': 'emoji', 'w1:p3': 'both', 'w1:p4': 'whole' });
});

// A few words with dots after them are a name of their own, or that of the folder: not every thread that begins so is meant
test('codexPanes_Should_TellNoThreadByAShortBeginningOfItsName', () => {
  const threads = [
    { id: 'rain', cwd: '/home/ann/garden', name: 'Wait for the rain, then water the beans by the wall and the peas', activeAt: 1 },
    { id: 'house', cwd: '/home/ann/garden', name: 'the-garden-behind-the-old-house has beans to be watered, and peas', activeAt: 2 },
    { id: 'bed', cwd: '/home/ann/garden', name: 'Dig the bed', activeAt: 3 },
  ];
  const panes = ['Wait... | garden', 'Dig the bed | the-garden-behind-the...'].map((title, at) => codexPane(`w1:p${at + 1}`, '/home/ann/garden', title));

  assert.deepEqual(Object.fromEntries(codexPanes(panes, threads).sessions), { 'w1:p2': 'bed' });
});

// What Codex leaves of a long name may begin several, and be the whole of one that ends in dots: the conversation in the terminal
// tells which of them it runs. A name with no dots after it is whole, though others begin with it
test('codexPanes_Should_AskTheTerminal_When_SeveralNamesAreCutToTheSame', () => {
  const thread = (/** @type {string} */ id, /** @type {string} */ name) => ({ id, cwd: '/home/ann/garden', name, activeAt: 1 });
  const threads = [
    thread('shed', 'Water the beans by the wall and then the peas behind the shed'),
    thread('gate', 'Water the beans by the wall and then the peas at the gate'),
    thread('dots', 'Water the beans by the wall and then the peas...'),
    thread('peas', 'Water the beans by the wall and then the peas'),
    thread('beans', 'Water the beans'),
  ];
  const pane = codexPane('w1:p1', '/home/ann/garden', 'Water the beans by the wall and then the peas... | garden');
  const whole = codexPane('w1:p2', '/home/ann/garden', 'Water the beans by the wall and then the peas | garden');
  const asked = codexPanes([pane], threads);

  assert.deepEqual(
    {
      sessions: [...asked.sessions],
      toAsk: asked.doubtful.map((one) => one.threads.map(({ id }) => id)),
      shown: [...codexPanes([pane], threads, { mayShow: new Map([['w1:p1', ['gate']]]) }).sessions],
      whole: [...codexPanes([whole], threads).sessions],
    },
    { sessions: [], toAsk: [['shed', 'gate', 'dots']], shown: [['w1:p1', 'gate']], whole: [['w1:p2', 'peas']] },
  );
});

// A thread and its fork have one name. Which of them a tab runs is told by the conversation in its terminal; where that is no answer,
// by what Codex was started with there; and one that is told in another tab is not in this one. Where they were seen before is no
// answer: they may have been opened again the other way round
test('codexPanes_Should_TellThreadsOfOneNameApart_ByTheConversationInTheirTerminals_ThenByWhatTheyWereStartedWith', () => {
  const named = { cwd: '/home/ann/garden', name: 'Water the beans', activeAt: 1 };
  const [first, copy, fork] = [{ ...named, id: 'first' }, { ...named, id: 'copy' }, { ...named, id: 'fork' }];
  const paneOf = (/** @type {string} */ paneId, /** @type {string} */ terminal) => ({ ...codexPane(paneId, '/home/ann/garden', 'Water the beans | garden'), terminal });
  const [one, other] = [paneOf('w1:p1', 'term_1'), paneOf('w1:p2', 'term_2')];
  const seenIn = (/** @type {string} */ terminal) => ({ workspace: 'Garden', tab: '1', earlierTabs: [], terminal, folder: '/home/ann/garden', firstSeen: 1, lastSeen: 2, open: true, note: undefined });
  const history = { first: seenIn('term_1'), copy: seenIn('term_2') };
  /** @param {Record<string, readonly string[]>} panes */
  const showing = (panes) => ({ history, mayShow: new Map(Object.entries(panes)) });
  /** @param {Parameters<typeof codexPanes>} asked */
  const told = (...asked) => {
    const { sessions, doubtful } = codexPanes(...asked);
    return { sessions: Object.fromEntries(sessions), toAsk: Object.fromEntries(doubtful.map(({ pane, threads }) => [pane.paneId, threads.map(({ id }) => id)])) };
  };
  const both = ['first', 'copy'];

  assert.deepEqual(
    {
      notAsked: told([one, other], [first, copy], { history }),
      resumedAndNotAsked: told([one], [first, fork], { history, startedWith: new Map([['w1:p1', { resumed: 'first' }]]) }),
      theOtherWayRound: told([one, other], [first, copy], showing({ 'w1:p1': ['copy'], 'w1:p2': ['first'] })),
      oneTold: told([one, other], [first, copy], showing({ 'w1:p1': both, 'w1:p2': ['first'] })),
      noneTold: told([one, other], [first, copy], showing({ 'w1:p1': both, 'w1:p2': both })),
      resumed: told([one, other], [first, copy], { ...showing({ 'w1:p1': both, 'w1:p2': both }), startedWith: new Map([['w1:p1', { resumed: 'copy' }]]) }),
      startedAsAFork: told([one, other], [first, copy], { ...showing({ 'w1:p1': both, 'w1:p2': both }), startedWith: new Map([['w1:p2', { forked: 'first' }]]) }),
      goneOverSinceItWasResumed: told([one], [first, fork], { ...showing({ 'w1:p1': ['fork'] }), startedWith: new Map([['w1:p1', { resumed: 'first' }]]) }),
      anotherConversation: told([one, other], [first, copy], showing({ 'w1:p1': [], 'w1:p2': ['copy'] })),
    },
    {
      notAsked: { sessions: {}, toAsk: { 'w1:p1': both, 'w1:p2': both } },
      resumedAndNotAsked: { sessions: {}, toAsk: { 'w1:p1': ['first', 'fork'] } },
      theOtherWayRound: { sessions: { 'w1:p1': 'copy', 'w1:p2': 'first' }, toAsk: {} },
      oneTold: { sessions: { 'w1:p1': 'copy', 'w1:p2': 'first' }, toAsk: {} },
      noneTold: { sessions: {}, toAsk: {} },
      resumed: { sessions: { 'w1:p1': 'copy', 'w1:p2': 'first' }, toAsk: {} },
      startedAsAFork: { sessions: { 'w1:p1': 'first', 'w1:p2': 'copy' }, toAsk: {} },
      goneOverSinceItWasResumed: { sessions: { 'w1:p1': 'fork' }, toAsk: {} },
      anotherConversation: { sessions: { 'w1:p2': 'copy' }, toAsk: {} },
    },
  );
});

// Codex empties its terminal as it goes over to another thread, and shows that one's conversation there: its last prompt is the last
// one of the thread in front. A rewind is not written down until the next prompt: the one shown is an earlier one then
test('threadsFitting_Should_TellTheThreadWhoseConversationTheTerminalShows', async () => {
  const named = { cwd: '/home/ann/garden', name: 'Water the beans', activeAt: 1 };
  // made one after the other, as their ids tell
  const [first, fork] = [{ ...named, id: '01a2b4b1-1f27-71d2-9b76-82d0833b7fb1' }, { ...named, id: '01a2b4b1-3145-70d0-bd3d-a23442e67f19' }];
  const box = ['──────────', '› Ask Codex to do anything', '──────────', '', '  ~/garden · GPT-6-Luna low'];
  const terminal = (/** @type {readonly string[]} */ ...said) => ['  >_ OpenAI Codex (v0.179.0)', '', ...said, '', ...box].join('\n');
  const beans = ['› Water the beans, all four beds of', '  them', '', '  and say when it is done', '', '• Done.', '  Worked for 2s'];
  const beansSaid = 'Water the beans, all four beds of them\n\nand say when it is done';
  const [forked, rewound] = ['• Fork created. You can continue here.', '• Conversation reverted to this point. File changes are unchanged.'];
  const [roses, bed] = [['', '› Prune the roses', '', '• Done.'], ['', '› Dig the bed', '', '• Done.']];
  /** @param {string} text @param {readonly string[]} inFirst @param {readonly string[]} inFork — the prompts, as their files have them */
  const shown = async (text, inFirst, inFork) => {
    const said = new Map([[first.id, inFirst], [fork.id, inFork]]);
    const ids = await threadsFitting(text, [first, fork], { last: async (thread) => said.get(thread)?.at(-1), has: async (thread, isIt) => said.get(thread)?.some(isIt) === true });
    return ids.map((id) => (id === first.id ? 'the first' : 'the fork')).join(' or ');
  };

  assert.deepEqual(
    {
      forkGoneOnWith: await shown(terminal(...beans, forked, ...roses), [beansSaid], [beansSaid, 'Prune the roses']),
      backInTheFirst: await shown(terminal(...beans), [beansSaid], [beansSaid, 'Prune the roses']),
      forkNobodyWroteIn: await shown(terminal(...beans, forked), [beansSaid], [beansSaid]),
      firstOrFork: await shown(terminal(...beans), [beansSaid], [beansSaid]),
      forkRewound: await shown(terminal(...beans, forked, ...roses, rewound), [beansSaid], [beansSaid, 'Prune the roses', 'Dig the bed']),
      forkRewoundToWhereItBegan: await shown(terminal(...beans, forked, rewound), [beansSaid], [beansSaid, 'Prune the roses']),
      rewoundAndOn: await shown(terminal(...beans, forked, rewound, ...bed), [beansSaid], [beansSaid, 'Dig the bed']),
      anotherPrompt: await shown(terminal(...beans, ...bed), [beansSaid], [beansSaid, 'Prune the roses']),
      noPrompt: await shown(terminal('• A long answer'), [beansSaid], [beansSaid, 'Prune the roses']),
      forkNotKnown: await shown(terminal(...beans), [beansSaid], []),
      commandForTheShellInTheBox: await shown(terminal(...beans, forked, ...roses).replace('› Ask Codex to do anything', '! ls beds'), [beansSaid], [beansSaid, 'Prune the roses']),
      asksSomething: await shown(['› Prune the roses', '', '• Working', '', '  Would you like to run it?', '', '› 1. Yes', '  2. No'].join('\n'), [beansSaid], [beansSaid, 'Prune the roses']),
    },
    {
      forkGoneOnWith: 'the fork',
      backInTheFirst: 'the first',
      forkNobodyWroteIn: 'the fork',
      firstOrFork: 'the first or the fork',
      forkRewound: 'the fork',
      forkRewoundToWhereItBegan: 'the fork',
      rewoundAndOn: 'the fork',
      anotherPrompt: '',
      noPrompt: 'the first or the fork',
      forkNotKnown: 'the first or the fork',
      commandForTheShellInTheBox: 'the fork',
      asksSomething: 'the fork',
    },
  );
});

// Codex titles its terminal by the thread its keys go to: with them in a side conversation, the title names it — the
// pane runs the thread it forks, named otherwise
test('codexPanes_Should_GivePaneTheThread_When_ItsTitleNamesTheSideConversationBesideIt', () => {
  const threads = [
    { id: 'garden', cwd: 'D:\\dev\\garden', name: 'Identify vegetable in notes.md', activeAt: 2 },
    { id: 'spider', cwd: 'D:\\dev\\garden', name: 'Count spider legs', activeAt: 3, side: 'garden' },
    { id: 'bed', cwd: 'D:\\dev\\garden', name: 'Is this bed too dry for beans, or is it the wall that takes…', activeAt: 4, side: 'garden' },
  ];
  const titles = ['Count spider legs | garden', 'Is this bed too dry for beans, or is it the w... | garden'];

  assert.deepEqual(titles.map((title) => [...codexPanes([codexPane('w1:p1', 'D:\\dev\\garden', title)], threads).sessions]), titles.map(() => [['w1:p1', 'garden']]));
});

// A thread Codex holds open now — its lock held, its session's file written yet or not — is one Codex runs; one whose
// lock is left, held by no one, and one with no lock at all are not
test('codexThreads_Should_TellWhetherCodexHoldsThreadOpen', async () => {
  const home = tempDir('ccw-codex-home-');
  await mkdir(join(home, 'thread-writer-locks'));
  for (const name of ['fresh.lock', 'closed.lock']) await writeFile(join(home, 'thread-writer-locks', name), '');
  const threads = createCodexThreads({ home, summaryOf: async () => undefined, held: async (lock) => !lock.endsWith('closed.lock') });

  assert.deepEqual([await threads.holds('fresh'), await threads.holds('closed'), await threads.holds('nowhere')], [true, false, false]);
});
