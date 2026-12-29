import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composerOver as createComposer } from '../test-support/agents.js';
import { overTheWire, pressing } from '../test-support/dialogs.js';
import { inPane } from '../test-support/session-place.js';
import { simulatedAgy } from '../test-support/simulated-agents.js';

const conversation = 'c2da1db1-1271-4baa-aac2-0f4026b2453a';
const rule = '─'.repeat(60);
const banner = ['      ▄▀▀▄        Antigravity CLI 1.5.4', '     ▀▀▀▀▀▀       ann@example.com (Google AI Pro)', '   ▄▀▀    ▀▀▄     ~/shop', ''];
/** @param {string} box */
const agyScreen = (box) => [...banner, rule, `> ${box}`.trimEnd(), rule, `? for shortcuts${' '.repeat(30)}Gemini 4 Argon · high`].join('\n');
const permission = [...banner, rule, 'Run command?', '  npm test', '', '> Allow once', '  Deny', '', '  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command', 'esc to cancel'].join('\n');

/**
 * A fake herdr whose pane shows agy's screen: its box empty until text is typed, then with the text, until Enter takes
 * it — or a permission dialog in its place. Records the calls that change something.
 * @param {{ asking?: true, takes?: number, scrolled?: true, panel?: (sent: number) => readonly string[] }} [options] - asking:
 *   agy asks to run a command; panel: the lines of a panel of agy's under its box — /mcp — the keys going to it, once so many
 *   things were sent; takes: the characters typed that agy's box takes between two looks at the screen — all at once if not
 *   told; scrolled: the pane scrolled up in herdr, what is in view its earlier lines, its box under them — the screen's last
 *   lines are as ever
 */
function fakeHerdr({ asking, takes = Number.POSITIVE_INFINITY, scrolled, panel } = {}) {
  let box = '';
  // typed, not in the box yet
  let coming = '';
  /** @type {string[]} */
  const changes = [];
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [, command, pane, argument] = args;
    const keys = args.slice(3);
    if (command === 'read') {
      box += coming.slice(0, takes);
      coming = coming.slice(takes);
      const inView = scrolled === true && args.includes('visible');
      return { ok: true, json: undefined, text: asking === true ? permission : inView ? banner.join('\n') : panel !== undefined ? [agyScreen(box), ...panel(changes.length)].join('\n') : agyScreen(box) };
    }
    if ((command === 'send-text' || command === 'paste-text') && argument !== undefined) coming += argument;
    if (command === 'send-keys' && (keys.includes('enter') || keys.includes('alt+m'))) box = '';
    changes.push(`${command} ${pane} ${keys.join(' ')}`);
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };
  return { run, changes };
}

/** The agy conversation in its pane, at work, and at rest. */
const atWork = inPane({ agent: 'agy', pane: 'w2:p1', status: 'busy' });
const atRest = inPane({ agent: 'agy', pane: 'w2:p1', status: 'idle' });

/** @param {import('../server/composer.js').Find} find @param {{ run: import('../server/composer.js').RunHerdr }} herdr */
const composerOf = (find, herdr) => createComposer({ herdr: herdr.run, find });

// What agy does in its pane, and what it asks there, read off its screen
test('liveState_Should_TellWhetherAgyWorksInItsPane_AndWhatItAsks', async () => {
  const states = await Promise.all([atWork, atRest].map((find) => composerOf(find, fakeHerdr()).liveState(conversation)));
  const asking = overTheWire(await composerOf(atRest, fakeHerdr({ asking: true })).liveState(conversation));

  assert.deepEqual(
    { states, asking },
    {
      states: [{ state: 'live', status: 'busy', pane: 'w2:p1', dialog: undefined, queued: [] }, { state: 'live', status: 'idle', pane: 'w2:p1', dialog: undefined, queued: [] }],
      asking: {
        state: 'live',
        status: 'idle',
        pane: 'w2:p1',
        dialog: {
          id: asking.dialog.id,
          question: asking.dialog.question,
          lines: ['Run command?', 'npm test'],
          options: [{ label: 'Allow once', current: true, takesWords: false }, { label: 'Deny', current: false, takesWords: false }],
          ways: [{ label: 'Cancel (Esc)', leaves: true }],
          sessionOnly: false,
        },
        queued: [],
      },
    },
  );
});

// A prompt goes into agy's box and in with Enter, whether agy works or not — agy queues one that comes while it works;
// sent now while agy works, it goes in with alt+m (agy's immediate send); a stop is Esc, as in its terminal. The prompt
// goes in as a paste: typed, agy takes it a few characters at a time
test('send_sendNow_And_interrupt_Should_TypePromptIntoAgyWithEnter_SendNowWithAltM_AndStopItWithEsc', async () => {
  const idle = fakeHerdr();
  const busy = fakeHerdr();

  const outcomes = [
    await composerOf(atRest, idle).send(conversation, 'Add the price filter'),
    await composerOf(atWork, busy).send(conversation, 'Then cover it with a test'),
    await composerOf(atWork, busy).sendNow(conversation, 'Keep the old sort'),
    await composerOf(atWork, busy).interrupt(conversation),
  ];

  assert.deepEqual(
    { outcomes, idle: idle.changes, busy: busy.changes },
    {
      outcomes: [{ ok: true, pane: 'w2:p1' }, { ok: true, pane: 'w2:p1' }, { ok: true, pane: 'w2:p1' }, { ok: true, pane: 'w2:p1', prompt: undefined }],
      idle: ['paste-text w2:p1 Add the price filter', 'send-keys w2:p1 enter'],
      busy: ['paste-text w2:p1 Then cover it with a test', 'send-keys w2:p1 enter', 'paste-text w2:p1 Keep the old sort', 'send-keys w2:p1 alt+m', 'send-keys w2:p1 esc'],
    },
  );
});

// agy takes a long prompt a few characters at a time, drawing its box anew for each, when it comes typed — herdr's
// program has no paste — on Windows tens of seconds: while its box keeps growing the prompt is still coming, and Enter
// follows once its end is there
test('send_Should_WaitWhileAgyTakesALongPromptSlowly_ThenPressEnter', async () => {
  const slow = fakeHerdr({ takes: 4 });
  const prompt = 'Add the price filter to the catalogue page, the cheapest first, and keep the old sort for the admin list';

  const outcome = await composerOf(atRest, slow).send(conversation, prompt);

  assert.deepEqual({ outcome, typed: slow.changes }, { outcome: { ok: true, pane: 'w2:p1' }, typed: [`paste-text w2:p1 ${prompt}`, 'send-keys w2:p1 enter'] });
});

// agy's pane scrolled up in herdr — someone read its earlier lines there — shows its box out of view: a prompt still
// goes in, the screen's last lines read as they are
test('send_Should_TypePromptIntoAgy_ThoughItsPaneIsScrolledUp', async () => {
  const scrolled = fakeHerdr({ scrolled: true });

  const outcome = await composerOf(atRest, scrolled).send(conversation, 'Add the price filter');

  assert.deepEqual({ outcome, typed: scrolled.changes }, { outcome: { ok: true, pane: 'w2:p1' }, typed: ['paste-text w2:p1 Add the price filter', 'send-keys w2:p1 enter'] });
});

// agy rewound — its conversation and the files changed since — through its /rewind, typed into its box; not while it
// works: the keys would go into its turn
test('rewind_Should_TypeRewindIntoIdleAgy_AndNothingWhileItWorks', async () => {
  const idle = fakeHerdr();
  const busy = fakeHerdr();
  const request = { stepsUp: 1, prompt: 'Add the price filter', sentAt: undefined, action: /** @type {const} */ ('both') };

  const outcomes = [await composerOf(atWork, busy).rewind(conversation, request), await composerOf(atRest, idle).rewind(conversation, request)];

  // this agy shows no /rewind panel: the rewind gives up, nothing chosen in it
  assert.deepEqual({ outcomes, busy: busy.changes, idle: idle.changes }, { outcomes: [{ ok: false, error: 'busy' }, { ok: false, error: 'menu-not-shown' }], busy: [], idle: ['send-text w2:p1 /rewind', 'send-keys w2:p1 enter'] });
});

// agy's /mcp open under its box takes the keys, the box still on the screen: the page is told what it shows — its
// servers — and answers it with keys; a prompt is not typed into it
test('liveState_answer_And_send_Should_ShowAgysMcpServers_AnswerThemWithKeys_AndTypeNoPromptIntoThem', async () => {
  const [first, second] = ['✓ shop-db  Tools: list_orders, +12 more', '✓ browser  Tools: browser_open, +30 more'];
  const servers = (/** @type {number} */ sent) => (sent === 0 ? [`>  ${first}`, `   ${second}`] : [`   ${first}`, `>  ${second}`]);
  const herdr = fakeHerdr({ panel: (sent) => ['MCP Servers', ...servers(sent), 'Keyboard: ↑/↓ Navigate  enter Actions  esc Exit'] });
  const composer = composerOf(atRest, herdr);

  const live = await composer.liveState(conversation);
  const dialog = live.state === 'live' ? live.dialog : undefined;
  const answered = await composer.answer(conversation, pressing(dialog, '✓ browser'), async () => []);
  const sent = await composer.send(conversation, 'Add the price filter');

  assert.deepEqual(
    { servers: dialog?.options.map((option) => option.label), answered, sent, typed: herdr.changes },
    { servers: ['✓ shop-db', '✓ browser'], answered: { ok: true }, sent: { ok: false, error: 'asking' }, typed: ['send-keys w2:p1 down', 'send-keys w2:p1 enter'] },
  );
});

// An answer of one's own to an agy question — its "Write-in..." opened with Enter, the words, Enter — pastes the words
// into "Your answer:" as a prompt is pasted into agy's box, so Enter does not come before the words finish arriving
test('answer_Should_PasteOwnWordsIntoAgysWriteInQuestion', async () => {
  const choosing = (/** @type {readonly string[]} */ rows) => [...rows, '', '  ↑/↓ Navigate · enter Submit · esc Skip'];
  const shown = [
    choosing(['> 1. Catalog', '  2. Write-in...']),
    choosing(['  1. Catalog', '> 2. Write-in...']),
    ['  1. Catalog', '> 2. Write-in...', '', '  Your answer:', '  ', '', '  enter Submit · esc Back'],
  ];
  const herdr = fakeHerdr({ panel: (sent) => ['Question', rule, '', 'Question 1/1: Which page of the shop', 'do you mean?', '', ...(shown[sent] ?? shown.at(-1) ?? []), 'esc to cancel'] });
  const composer = composerOf(atRest, herdr);

  const live = await composer.liveState(conversation);
  const dialog = live.state === 'live' ? live.dialog : undefined;
  const answered = await composer.answer(conversation, pressing(dialog, 'Write-in', 'The checkout summary'), async () => []);

  assert.deepEqual(
    { answered, typed: herdr.changes },
    {
      answered: { ok: true },
      typed: ['send-keys w2:p1 down', 'send-keys w2:p1 enter', 'paste-text w2:p1 The checkout summary', 'send-keys w2:p1 enter'],
    },
  );
});

// While agy asks something — a permission, a question — neither a prompt nor /btw is typed: its keys would answer it.
// agy rewinds its conversation only with the files changed since: nothing is typed for conversation-only rewind
test('send_btw_And_rewind_Should_TypeNothingIntoAgy_WhileItAsks_OrForWhatAgyHasNot', async () => {
  const asking = fakeHerdr({ asking: true });
  const idle = fakeHerdr();
  const askingComposer = composerOf(atRest, asking);
  const idleComposer = composerOf(atRest, idle);

  const outcomes = [
    await askingComposer.send(conversation, 'Add the price filter'),
    await askingComposer.btw(conversation, 'Which page is busiest?'),
    await idleComposer.rewind(conversation, { stepsUp: 1, prompt: 'Add the price filter', sentAt: undefined, action: 'conversation' }),
  ];

  assert.deepEqual(
    { outcomes, typed: [...asking.changes, ...idle.changes] },
    {
      outcomes: [
        { ok: false, error: 'asking' },
        { ok: false, error: 'screen-unreadable' },
        { ok: false, error: 'option-not-found' },
      ],
      typed: [],
    },
  );
});

// Messages queued in agy while it works come back in liveState.queued; sendNow with an empty box presses alt+m to flush
// them into the current turn, or returns empty when nothing is queued
test('liveState_And_sendNow_Should_ExposeAgyQueuedMessages_AndFlushThemWithAltM_WhenBoxIsEmpty', async () => {
  /** @param {readonly string[]} initial */
  const queuedHerdr = (initial) => {
    let sending = false;
    /** @type {string[]} */
    const changes = [];
    /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
    const run = async (args) => {
      const [, command, pane] = args;
      const keys = args.slice(3);
      if (command === 'read') {
        const queuedLines = initial.length === 0
          ? []
          : sending
            ? [...initial.map((item) => `▸ ${item}`), '  ⎿  Sending to agent...']
            : initial.map((item, at) => (at === initial.length - 1 ? `▸ ${item} (alt+m to send immediately)` : `▸ ${item}`));
        const footer = initial.length === 0 ? `esc to cancel${' '.repeat(25)}Gemini 4 Neon · xhigh` : `  Press up to edit queued messages${' '.repeat(10)}Gemini 4 Neon · xhigh`;
        return { ok: true, json: undefined, text: [...banner, '⢿  Generating...', ...queuedLines, rule, '>', rule, footer].join('\n') };
      }
      if (command === 'send-keys' && keys.includes('alt+m')) sending = true;
      changes.push(`${command} ${pane} ${keys.join(' ')}`);
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    };
    return { run, changes };
  };

  const withQueue = queuedHerdr(['Use no_proxy for browser', 'Also save raw JSON']);
  const withoutQueue = queuedHerdr([]);
  const composerWithQueue = createComposer({ herdr: withQueue.run, find: atWork });
  const composerWithoutQueue = createComposer({ herdr: withoutQueue.run, find: atWork });

  const liveBefore = await composerWithQueue.liveState(conversation);
  const flushed = await composerWithQueue.sendNow(conversation, '');
  const liveAfter = await composerWithQueue.liveState(conversation);
  const emptyOutcome = await composerWithoutQueue.sendNow(conversation, '');

  assert.deepEqual(
    {
      queuedBefore: liveBefore.state === 'live' ? liveBefore.queued : undefined,
      flushed,
      queuedAfter: liveAfter.state === 'live' ? liveAfter.queued : undefined,
      pressed: withQueue.changes,
      emptyOutcome,
      emptyPressed: withoutQueue.changes,
    },
    {
      queuedBefore: ['Use no_proxy for browser', 'Also save raw JSON'],
      flushed: { ok: true, pane: 'w2:p1' },
      queuedAfter: [],
      pressed: ['send-keys w2:p1 alt+m'],
      emptyOutcome: { ok: false, error: 'empty' },
      emptyPressed: [],
    },
  );
});

/**
 * agy at work in its pane: a message entered goes into its queue, listed over its box; ↑ on its empty box puts the queue
 * into the box, a line each — its long lines wrapped at 40 columns — and a backspace takes a character off it. A run of
 * backspaces is told as one, however many presses it took.
 * @param {{ typedThere?: readonly string[], draft?: string }} [options] the messages queued in the terminal itself, and
 *   what its box holds
 */
function queueingAgy({ typedThere = [], draft = '' } = {}) {
  let box = draft;
  let queue = [...typedThere];
  /** The keys pressed, a run of backspaces as one. @type {string[]} */
  const pressed = [];
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [, command, , argument] = args;
    const keys = args.slice(3);
    if (command === 'read') {
      const queued = queue.map((item, at) => (at === queue.length - 1 ? `▸ ${item} (alt+m to send immediately)` : `▸ ${item}`));
      const wrapped = box.split('\n').flatMap((line) => line.match(/.{1,40}/g) ?? ['']);
      const boxLines = wrapped.map((line, at) => (at === 0 ? `> ${line}` : `  ${line}`).trimEnd());
      const footer = queue.length > 0 ? '  Press up to edit queued messages' : 'esc to cancel';
      return { ok: true, json: undefined, text: [...banner, '⢿  Generating...', ...queued, rule, ...boxLines, rule, footer].join('\n') };
    }
    if ((command === 'send-text' || command === 'paste-text') && argument !== undefined) box += argument;
    if (command === 'send-keys') {
      for (const key of keys) {
        if (key === 'enter' && box !== '') {
          queue.push(box);
          box = '';
        }
        if (key === 'up' && box === '' && queue.length > 0) {
          box = queue.join('\n');
          queue = [];
        }
        if (key === 'backspace') box = box.slice(0, -1);
      }
      const backspaces = keys.every((key) => key === 'backspace');
      if (!backspaces || pressed.at(-1) !== 'backspaces') pressed.push(backspaces ? 'backspaces' : keys.join(' '));
    }
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };
  return { run, pressed, left: () => ({ box, queue }) };
}

test('Clearing CLI input refuses an agy side answer above a draft', async () => {
  const overlay = [' ┃ /btw Question', ' ┃', ' ┃   Answer', ' ┃ Tab to expand · Enter/Esc to dismiss'];
  const terminal = fakeHerdr();
  const read = terminal.run;
  terminal.run = async (args) => args[1] === 'read'
    ? { ok: true, json: undefined, text: [...overlay, rule, '> Keep this', rule, '? for shortcuts'].join('\n') }
    : read(args);
  const result = await composerOf(atRest, terminal).clearInput(conversation);
  assert.deepEqual(result, { ok: false, error: 'asking' });
  assert.deepEqual(terminal.changes, []);
});

test('Clearing the agy input removes the draft without taking back queued messages', async () => {
  const agy = simulatedAgy({ queue: ['Next'], box: 'Partial message' });
  assert.deepEqual(await composerOf(atWork, agy).clearInput(conversation), { ok: true, cleared: true });
  assert.deepEqual([agy.box(), agy.queued()], ['', ['Next']]);
});

// What waits in agy's queue comes back out of its terminal for the page's box, to be changed or dropped there: ↑ on its
// empty box puts the queued messages into it and backspaces clear it, the turn under way going on. They come back as the
// page sent them — a long one whole, though the box wraps it — and one queued in the terminal as its box shows it.
// Nothing queued, or a draft in its box: nothing is pressed — ↑ would bring back an old prompt, or move in the draft

test('takeBackQueue_Should_TakeAgyQueuedMessagesOutOfItsTerminal_AsThePageSentThem', async () => {
  /** @param {ReturnType<typeof queueingAgy>} agy */
  const composerFor = (agy) => createComposer({ herdr: agy.run, find: atWork });
  const long = 'Use no_proxy for the browser and keep the shop cookies between the runs';

  const sentFromPage = queueingAgy();
  const fromPage = composerFor(sentFromPage);
  await fromPage.send(conversation, long);
  await fromPage.send(conversation, 'Also save raw JSON');
  const queuedBefore = sentFromPage.left().queue.length;
  const pressedBefore = sentFromPage.pressed.length;
  const tookBack = await fromPage.takeBackQueue(conversation);
  const typedThere = queueingAgy({ typedThere: ['Check the logs too'] });
  const tookTyped = await composerFor(typedThere).takeBackQueue(conversation);
  const nothing = queueingAgy();
  const tookNothing = await composerFor(nothing).takeBackQueue(conversation);
  const drafting = queueingAgy({ typedThere: ['Check the logs too'], draft: 'half a thought' });
  const tookDraft = await composerFor(drafting).takeBackQueue(conversation);

  assert.deepEqual(
    {
      fromPage: { queuedBefore, outcome: tookBack, pressed: sentFromPage.pressed.slice(pressedBefore), left: sentFromPage.left() },
      typedThere: { outcome: tookTyped, left: typedThere.left() },
      nothing: { outcome: tookNothing, pressed: nothing.pressed },
      drafting: { outcome: tookDraft, pressed: drafting.pressed, left: drafting.left() },
    },
    {
      fromPage: { queuedBefore: 2, outcome: { ok: true, text: `${long}\n\nAlso save raw JSON` }, pressed: ['up', 'backspaces'], left: { box: '', queue: [] } },
      typedThere: { outcome: { ok: true, text: 'Check the logs too' }, left: { box: '', queue: [] } },
      nothing: { outcome: { ok: false, error: 'empty' }, pressed: [] },
      drafting: { outcome: { ok: false, error: 'box-not-empty' }, pressed: [], left: { box: 'half a thought', queue: ['Check the logs too'] } },
    },
  );
});

// When agy's settings.json has queuedMessages set to "send-immediately", Enter sends immediately and alt+m queues:
// while agy works, send uses alt+m and sendNow uses enter; while idle, Enter always sends
test('send_And_sendNow_Should_SwapEnterAndAltM_WhenAgyIsInSendImmediatelyMode', async () => {
  const busyHerdr = fakeHerdr();
  const idleHerdr = fakeHerdr();
  const mode = async () => /** @type {const} */ ('send-immediately');
  const busyComposer = createComposer({ herdr: busyHerdr.run, find: atWork, agyQueuedMode: mode });
  const idleComposer = createComposer({ herdr: idleHerdr.run, find: atRest, agyQueuedMode: mode });

  await busyComposer.send(conversation, 'Queue this one');
  await busyComposer.sendNow(conversation, 'Send this right away');
  await idleComposer.send(conversation, 'Idle message');

  assert.deepEqual(
    { busy: busyHerdr.changes, idle: idleHerdr.changes },
    {
      busy: ['paste-text w2:p1 Queue this one', 'send-keys w2:p1 alt+m', 'paste-text w2:p1 Send this right away', 'send-keys w2:p1 enter'],
      idle: ['paste-text w2:p1 Idle message', 'send-keys w2:p1 enter'],
    },
  );
});

// agy answers /btw in a heavy-bar (┃) overlay above its prompt box: composer.btw pastes /btw <question>, reads the
// answer and dismisses with Enter; composer.resumeBtw picks up an already-open overlay without re-typing
test('btw_And_resumeBtw_Should_DriveAgySideQuestion_AndResumeOpenOverlay', async () => {
  /** @param {string | undefined} preOpen */
  const btwHerdr = (preOpen) => {
    let box = '';
    /** @type {string | undefined} */
    let overlay = preOpen;
    let looks = 0;
    /** @type {string[]} */
    const changes = [];
    /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
    const run = async (args) => {
      const [, command, pane, argument] = args;
      const keys = args.slice(3);
      if (command === 'read') {
        const isAnsi = args.includes('ansi');
        const ready = isAnsi ? looks > 0 : looks++ > 0;
        const panel =
          overlay === undefined
            ? []
            : !ready
              ? [` ┃ /btw ${overlay}`, ' ┃', ' ┃ ⣽  Working... (Enter/Esc to cancel)']
              : isAnsi
                ? [` \x1b[38;5;3m┃\x1b[0m \x1b[1m/btw ${overlay}\x1b[0m`, ' \x1b[38;5;3m┃\x1b[0m', ' \x1b[38;5;3m┃\x1b[0m   Yes, \x1b[1m955k\x1b[0m is \x1b[38;5;12mrevenue\x1b[0m.', ' \x1b[38;5;3m┃\x1b[0m Tab to expand · Enter/Esc to dismiss']
                : [` ┃ /btw ${overlay}`, ' ┃', ' ┃   Yes, 955k is revenue.', ' ┃ Tab to expand · Enter/Esc to dismiss'];
        return { ok: true, json: undefined, text: [...banner, ...panel, rule, `> ${box}`.trimEnd(), rule, `? for shortcuts${' '.repeat(20)}Gemini 4 Argon · high`].join('\n') };
      }
      if ((command === 'send-text' || command === 'paste-text') && argument !== undefined) box += argument;
      if (command === 'send-keys' && keys.includes('enter')) {
        if (overlay !== undefined && box === '') overlay = undefined;
        else if (box.startsWith('/btw ')) {
          overlay = box.slice('/btw '.length);
          looks = 0;
          box = '';
        }
      }
      changes.push(`${command} ${pane} ${keys.join(' ')}`);
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    };
    return { run, changes };
  };

  const ask = btwHerdr(undefined);
  const resume = btwHerdr('Is 955k revenue?');

  const asked = await composerOf(atWork, ask).btw(conversation, 'Is 955k revenue?');
  const resumed = await composerOf(atWork, resume).resumeBtw(conversation, 'Is 955k revenue?');

  assert.deepEqual(
    { asked, askChanges: ask.changes, resumed, resumeChanges: resume.changes },
    {
      asked: { ok: true, answer: 'Yes, **955k** is `revenue`.' },
      askChanges: ['paste-text w2:p1 /btw Is 955k revenue?', 'send-keys w2:p1 enter', 'send-keys w2:p1 enter'],
      resumed: { ok: true, answer: 'Yes, **955k** is `revenue`.' },
      resumeChanges: ['send-keys w2:p1 enter'],
    },
  );
});

// While composer.rewind drives agy's /rewind panel in the terminal, concurrent /api/live polls must not leak that
// transient "Rewind Conversation" panel as a dialog card for the user to click; when no turn is driving the terminal
// (e.g. the user typed /rewind manually), liveState still exposes the panel.
test('liveState_Should_NotLeakRewindPanelAsDialog_While_RewindIsDrivingAgy', async () => {
  const rewindPanelLines = ['Rewind Conversation', '', '> Run the tests', '  (current)', 'Keyboard: ↑/↓ Navigate  enter Select  esc Cancel'];
  let mode = /** @type {'input' | 'rewind' | 'restored'} */ ('input');
  let box = '';
  let pausedOnce = false;
  /** @type {(() => void) | undefined} */
  let panelOpened;
  const opened = new Promise((resolve) => {
    panelOpened = () => resolve(undefined);
  });
  /** @type {(() => void) | undefined} */
  let releaseRewind;
  const canProceed = new Promise((resolve) => {
    releaseRewind = () => resolve(undefined);
  });

  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [, command, , argument] = args;
    const keys = args.slice(3);
    if (command === 'read') {
      if (mode === 'rewind') return { ok: true, json: undefined, text: [agyScreen(''), ...rewindPanelLines].join('\n') };
      return { ok: true, json: undefined, text: agyScreen(box) };
    }
    if ((command === 'send-text' || command === 'paste-text') && argument !== undefined) box += argument;
    if (command === 'send-keys') {
      if (mode === 'input' && keys.includes('enter') && box === '/rewind') {
        mode = 'rewind';
        box = '';
      } else if (mode === 'rewind' && keys.includes('up') && !pausedOnce) {
        pausedOnce = true;
        panelOpened?.();
        await canProceed;
      } else if (mode === 'rewind' && keys.includes('enter')) {
        mode = 'restored';
        box = 'Run the tests';
      } else if (mode === 'restored' && keys.includes('backspace')) {
        box = '';
      }
    }
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };

  const composer = createComposer({ herdr: run, find: atRest });

  const rewinding = composer.rewind(conversation, { stepsUp: 1, prompt: 'Run the tests', sentAt: undefined, action: 'both' });
  await opened;
  const duringRewind = await composer.liveState(conversation);
  releaseRewind?.();
  const outcome = await rewinding;

  // Outside a viewer-driven turn (e.g. user ran /rewind manually), liveState still surfaces the panel
  mode = 'rewind';
  const manualPanel = await composer.liveState(conversation);

  assert.deepEqual(outcome, { ok: true, restoredPrompt: true });
  assert.equal(duringRewind.state, 'live');
  assert.equal(duringRewind.dialog, undefined);
  assert.equal(manualPanel.state, 'live');
  assert.equal(manualPanel.dialog?.lines[0], 'Rewind Conversation');
});

// It was left there as agy asked something over it, and cannot be taken out: the key that sends the queue would send both
test('agy: its queue is not sent on over a prompt of the page that somebody typed behind', async () => {
  const terminal = simulatedAgy({ queue: ['Mind the mice'], trouble: { at: 1, what: 'asked' } });
  const composer = createComposer({ herdr: terminal.run, find: atWork });
  await composer.send(conversation, 'Rake the paths');
  await terminal.run(['pane', 'send-keys', 'w2:p1', 'down', 'enter']);
  await terminal.run(['pane', 'send-text', 'w2:p1', ' and half a thought']);

  const told = await composer.sendNow(conversation, '');

  assert.deepEqual([told, terminal.box(), terminal.sent.includes('alt+m')], [{ ok: false, error: 'box-not-empty' }, 'Rake the paths and half a thought', false]);
});
