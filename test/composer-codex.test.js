import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComposer } from '../server/composer.js';
import { parseOutcome } from '../public/model/composer.js';
import { dialogPrint } from '../public/model/dialog.js';

const thread = '01a13a06-5376-7481-9aa7-ec19297d2f7c';
const footer = ['', '  D:\\gits\\shop · main · No changes · GPT-6-Astra xhigh', '  ← for agents · ? for shortcuts'];
/** @param {string} box */
const codexScreen = (box) => ['› Add a rate limit', '', '• Added.', '', '', `› ${box}`, ...footer].join('\n');
/** What Codex shows a sub-agent's thread with, once something was typed into it. */
const subagentBanner = ['■ This sub-agent is controlled by its parent. Direct input is', 'disabled.', ''];

/**
 * A fake herdr whose pane shows Codex's screen: its box empty until text is typed, then with the text, until Enter or
 * Tab takes it — or a picker in its place. Records the calls that change something.
 * @param {{ initial?: string, picker?: string, stuck?: 'subagent' | 'silently' | 'newline' | 'burst' | 'pasting', blank?: number, long?: 'pasted' | 'scrolled' }} [options] - picker:
 *   what the screen shows instead of the box; stuck: Codex takes nothing typed — a sub-agent's thread shows, saying so
 *   once something was typed, or it says nothing; blank: how many reads find the screen blank first, Codex drawing it
 *   anew; long: how a long text shows in the box — as a paste's mark, taken out whole by one backspace, or its end only,
 *   the box scrolled, ↑ at the edge of the first line in view
 */
function fakeHerdr({ initial, picker, stuck, blank = 0, long } = {}) {
  let blanks = blank;
  const placeholder = 'Ask Codex to do anything';
  let box = initial ?? placeholder;
  /** @type {string[]} */
  const submitted = [];
  let refused = false;
  let bursting = false;
  let settling = false;
  /** @type {string[]} */
  const changes = [];
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [, command, pane, argument] = args;
    const keys = args.slice(3);
    if (command === 'list') return { ok: true, json: { result: { panes: [{ agent: 'codex', pane_id: 'w4:p1' }] } }, text: '' };
    if (command === 'read' && blanks > 0) {
      blanks -= 1;
      return { ok: true, json: undefined, text: '' };
    }
    const shown = long === 'scrolled' && box.length > 100 ? `${box.slice(-100, -50)}      ↑\n  ${box.slice(-50)}` : box;
    if (command === 'read' && stuck === 'pasting' && box !== placeholder && !settling) {
      settling = true;
      setTimeout(() => { bursting = false; }, 120);
    }
    if (command === 'read' && stuck === 'newline') return { ok: true, json: undefined, text: ['─────────', '› ' + shown, '─────────', ...footer].join('\n') };
    if (command === 'read') return { ok: true, json: undefined, text: picker ?? [...(refused && stuck === 'subagent' ? subagentBanner : []), codexScreen(shown)].join('\n') };
    const typed = long === 'pasted' && argument !== undefined && argument.length > 1000 ? `[Pasted Content ${argument.length} chars]` : argument;
    if ((command === 'send-text' || command === 'paste-text') && typed !== undefined) {
      bursting = stuck === 'pasting' || (command === 'send-text' && typed.includes('\n'));
      box = box === placeholder ? typed : box + typed;
    }
    if (command === 'send-keys' && (keys.includes('enter') || keys.includes('tab'))) {
      if (stuck === undefined || ((stuck === 'burst' || stuck === 'pasting') && !bursting)) {
        submitted.push(box);
        box = placeholder;
      } else if (stuck === 'newline') box += '\n';
      else refused = true;
    }
    const erased = keys.filter((key) => key === 'backspace').length;
    const paste = /\[Pasted Content \d+ chars\]$/.exec(box);
    if (command === 'send-keys' && erased > 0 && paste !== null) box = box.slice(0, -paste[0].length) === '' ? placeholder : box.slice(0, -paste[0].length);
    else if (command === 'send-keys' && erased > 0) box = box.slice(0, -erased) === '' ? placeholder : box.slice(0, -erased);
    changes.push(command === 'send-keys' && erased > 0 ? `send-keys ${pane} backspace ×${erased}` : `${command} ${pane} ${keys.join(' ')}`);
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };
  return { run, changes, box: () => box, submitted };
}

/**
 * @param {import('../server/herdr-view.js').AgentPlace} place — where the Codex session runs
 * @param {ReturnType<typeof fakeHerdr>} herdr
 */
const composerOf = (place, herdr) => createComposer({ readRecords: async () => [], herdr: herdr.run, codexPlace: async (id) => (id === thread ? place : { found: 'none' }) });

// A Codex session runs in its herdr pane, at work or waiting for a prompt; Codex has it open outside herdr; or it is closed
test('liveState_Should_FindCodexSessionInItsPane_OrTellItRunsElsewhere_OrIsClosed', async () => {
  const herdr = fakeHerdr();
  /** @type {readonly import('../server/herdr-view.js').AgentPlace[]} */
  const places = [{ found: 'pane', pane: 'w4:p1', working: true }, { found: 'pane', pane: 'w4:p1', working: false }, { found: 'elsewhere' }, { found: 'none' }];

  assert.deepEqual(await Promise.all(places.map((place) => composerOf(place, herdr).liveState(thread))), [
    { state: 'live', status: 'busy', pane: 'w4:p1', dialog: undefined, queued: [] },
    { state: 'live', status: 'idle', pane: 'w4:p1', dialog: undefined, queued: [] },
    { state: 'outside-herdr', status: 'idle' },
    { state: 'offline' },
  ]);
});

// A prompt goes into Codex's box and, once the box shows it, is sent with Enter; while Codex works, Tab queues it for
// the next turn — Enter would put it into the turn under way
test('send_Should_SendPromptToCodexWithEnter_OrQueueItWithTabWhileCodexWorks', async () => {
  const idle = fakeHerdr();
  const busy = fakeHerdr();

  const outcomes = [
    await composerOf({ found: 'pane', pane: 'w4:p1', working: false }, idle).send(thread, 'Cover the limit with a test'),
    await composerOf({ found: 'pane', pane: 'w4:p1', working: true }, busy).send(thread, 'Then update the docs'),
  ];

  assert.deepEqual(
    { outcomes, idle: idle.changes, busy: busy.changes },
    {
      outcomes: [
        { ok: true, pane: 'w4:p1' },
        { ok: true, pane: 'w4:p1' },
      ],
      idle: ['send-text w4:p1 Cover the limit with a test', 'send-keys w4:p1 enter'],
      busy: ['send-text w4:p1 Then update the docs', 'send-keys w4:p1 tab'],
    },
  );
});

// Sent now, a prompt goes into the turn under way — Enter in Codex's box; a stop is Esc, as in its terminal
test('sendNow_And_interrupt_Should_SteerCodexsTurnWithEnter_AndStopItWithEsc', async () => {
  const herdr = fakeHerdr();
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: true }, herdr);

  const outcomes = [await composer.sendNow(thread, 'Use the existing limiter'), await composer.interrupt(thread)];

  assert.deepEqual(
    { outcomes, changes: herdr.changes },
    {
      outcomes: [
        { ok: true, pane: 'w4:p1' },
        { ok: true, pane: 'w4:p1', prompt: undefined },
      ],
      changes: ['send-text w4:p1 Use the existing limiter', 'send-keys w4:p1 enter', 'send-keys w4:p1 esc'],
    },
  );
});

// While Codex asks something in its terminal — an update offer, a picker, its chosen option marked as its box is — a
// prompt is not typed: its Enter would pick the option
test('send_Should_NotTypeIntoCodex_WhileItAsksSomethingInItsTerminal', async () => {
  const herdr = fakeHerdr({ picker: ['  Update available · 0.162.0 → 0.162.1', '› 1. Update now (runs `npm install -g @openai/codex`)', '  2. Skip', '  enter continue · esc skip'].join('\n') });
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, herdr);

  const outcomes = [await composer.send(thread, 'Cover the limit with a test'), await composer.sendNow(thread, 'Use the existing limiter')];

  assert.deepEqual({ outcomes, changes: herdr.changes }, { outcomes: [{ ok: false, error: 'asking' }, { ok: false, error: 'asking' }], changes: [] });
});

// What Codex asks shows on the page with its options, and is answered from there — the keys go to its terminal; with
// its box back on the screen, nothing is asked and nothing is answered
test('liveState_And_answer_Should_ShowWhatCodexAsks_AndAnswerItFromThePage', async () => {
  const asking = fakeHerdr({ picker: ['  Trust this folder?', '', '› 1. Trust and continue', '  2. Quit', '', '  enter continue · esc quit'].join('\n') });
  const typing = fakeHerdr();
  const place = /** @type {const} */ ({ found: 'pane', pane: 'w4:p1', working: false });

  const live = await composerOf(place, asking).liveState(thread);
  const answered = await composerOf(place, asking).answer(thread, [{ key: 'down' }, { key: 'enter' }], live.state === 'live' && live.dialog !== undefined ? dialogPrint(live.dialog) : '', async () => []);
  const notAsked = await composerOf(place, typing).answer(thread, [{ key: 'enter' }], '', async () => []);

  assert.deepEqual(
    { dialog: live.state === 'live' ? live.dialog?.options.map((option) => option.label) : undefined, answered, notAsked, keys: asking.changes, untouched: typing.changes },
    { dialog: ['Trust and continue', 'Quit'], answered: { ok: true }, notAsked: { ok: false, error: 'no-dialog' }, keys: ['send-keys w4:p1 down', 'send-keys w4:p1 enter'], untouched: [] },
  );
});

// A long prompt Codex does not take is taken out as well: Codex shows a long paste by its mark, which goes whole, or the
// end of a long text, its box scrolled
test('send_Should_TakeLongPromptBackOut_When_CodexDoesNotTakeIt', async () => {
  const long = 'word '.repeat(300).trim();
  const pasted = fakeHerdr({ stuck: 'silently', long: 'pasted' });
  const scrolled = fakeHerdr({ stuck: 'silently', long: 'scrolled' });
  const place = /** @type {const} */ ({ found: 'pane', pane: 'w4:p1', working: false });

  const outcomes = [await composerOf(place, pasted).send(thread, long), await composerOf(place, scrolled).send(thread, long)];

  assert.deepEqual({ outcomes, boxes: [pasted.box(), scrolled.box()] }, { outcomes: [{ ok: false, error: 'not-taken' }, { ok: false, error: 'not-taken' }], boxes: ['Ask Codex to do anything', 'Ask Codex to do anything'] });
});

// A prompt Codex does not take — it shows a sub-agent's thread, whose input its parent controls, or Enter does nothing
// — is not left in its box to be joined by the next one: it is taken out again, and the page is told; once Codex says
// it shows a sub-agent, nothing is typed at all
test('send_Should_TakePromptBackOutOfCodexsBox_When_CodexDoesNotTakeIt', async () => {
  const subagent = fakeHerdr({ stuck: 'subagent' });
  const silent = fakeHerdr({ stuck: 'silently' });
  // its box says so as well, before anything is typed
  const viewing = fakeHerdr({ picker: codexScreen('Viewing sub-agent — direct input is disabled') });
  const place = /** @type {const} */ ({ found: 'pane', pane: 'w4:p1', working: false });

  const outcomes = [
    await composerOf(place, subagent).send(thread, 'unity installed'),
    await composerOf(place, subagent).send(thread, 'all installed'),
    await composerOf(place, silent).send(thread, 'unity installed'),
    await composerOf(place, viewing).send(thread, 'unity installed'),
  ];

  assert.deepEqual(
    { outcomes, subagent: subagent.changes, viewing: viewing.changes, boxes: [subagent.box(), silent.box()] },
    {
      outcomes: [
        { ok: false, error: 'not-taken' },
        { ok: false, error: 'subagent' },
        { ok: false, error: 'not-taken' },
        { ok: false, error: 'subagent' },
      ],
      subagent: ['send-text w4:p1 unity installed', 'send-keys w4:p1 enter', 'send-keys w4:p1 backspace ×15'],
      viewing: [],
      boxes: ['Ask Codex to do anything', 'Ask Codex to do anything'],
    },
  );
});

// While Codex's terminal shows a sub-agent's thread, the page is told at once, not on the next prompt
test('liveState_Should_TellCodexShowsSubagent', async () => {
  const viewing = fakeHerdr({ picker: codexScreen('Viewing sub-agent — direct input is disabled') });

  const live = await composerOf({ found: 'pane', pane: 'w4:p1', working: false }, viewing).liveState(thread);

  assert.deepEqual(live, { state: 'live', status: 'subagent', pane: 'w4:p1', dialog: undefined, queued: [] });
});

// Codex rewinds the conversation alone — its files stay as they are: restoring code is refused before any key, as is a
// rewind while Codex works or shows a sub-agent's thread
test('rewind_Should_RefuseWhatCodexCannotRewind_BeforeAnyKey', async () => {
  const idle = fakeHerdr();
  const busy = fakeHerdr();
  const viewing = fakeHerdr({ picker: codexScreen('Viewing sub-agent — direct input is disabled') });
  const at = /** @param {boolean} working */ (working) => /** @type {const} */ ({ found: 'pane', pane: 'w4:p1', working });

  const replies = [
    await composerOf(at(false), idle).rewind(thread, { stepsUp: 1, prompt: 'Add a rate limit', sentAt: undefined, action: 'both' }),
    await composerOf(at(true), busy).rewind(thread, { stepsUp: 1, prompt: 'Add a rate limit', sentAt: undefined, action: 'conversation' }),
    await composerOf(at(false), viewing).rewind(thread, { stepsUp: 1, prompt: 'Add a rate limit', sentAt: undefined, action: 'conversation' }),
  ];

  assert.deepEqual({ replies, keys: [...idle.changes, ...busy.changes, ...viewing.changes] }, { replies: [{ ok: false, error: 'option-not-found' }, { ok: false, error: 'busy' }, { ok: false, error: 'subagent' }], keys: [] });
});

// Codex answers a side question in a conversation of its own: there is no panel to read it off again, and the thread
// itself is no side conversation to archive
test('resumeBtw_And_archiveSide_Should_RefuseCodexThread_AndTypeNothing', async () => {
  const herdr = fakeHerdr();
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, herdr);

  const outcomes = [await composer.resumeBtw(thread, 'which word?'), await composer.archiveSide(thread)];

  assert.deepEqual({ outcomes, changes: herdr.changes }, { outcomes: [{ ok: false, error: 'panel-closed' }, { ok: false, error: 'offline' }], changes: [] });
});

// Left in a side conversation — its /btw — Codex's terminal would take a prompt for a follow-up question: the page is
// told, and nothing is typed
test('liveState_And_send_Should_TellCodexShowsSideConversation', async () => {
  const side = fakeHerdr({ picker: ['› which word?', '• one', '  Worked for 8s • 8:00 PM', '', '› Ask a follow-up question', '', '  ~ · GPT-6-Astra low', '  Side from main thread · ctrl+/ to switch'].join('\n') });
  const place = /** @type {const} */ ({ found: 'pane', pane: 'w4:p1', working: false });

  const live = await composerOf(place, side).liveState(thread);
  const sent = await composerOf(place, side).send(thread, 'Now the levels');

  assert.deepEqual({ status: live.state === 'live' ? live.status : undefined, sent, keys: side.changes }, { status: 'side', sent: { ok: false, error: 'side' }, keys: [] });
});

// A screen Codex is drawing anew — after a side conversation, a resize — shows no box for a moment: the prompt waits for
// it, it is not refused as though Codex asked something
test('send_Should_WaitForCodexsBox_WhileItDrawsItsScreenAnew', async () => {
  const herdr = fakeHerdr({ blank: 2 });

  const sent = await composerOf({ found: 'pane', pane: 'w4:p1', working: false }, herdr).send(thread, 'Now the levels');

  assert.deepEqual({ sent, keys: herdr.changes }, { sent: { ok: true, pane: 'w4:p1' }, keys: ['send-text w4:p1 Now the levels', 'send-keys w4:p1 enter'] });
});

/** @param {string[]} queue */
const queuedHerdr = (queue) => {
  const state = { queue, box: '' };
  /** @type {string[]} */
  const changes = [];
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [, command, pane] = args;
    const keys = args.slice(3);
    if (command === 'list') return { ok: true, json: { result: { panes: [{ agent: 'codex', pane_id: 'w4:p1' }] } }, text: '' };
    const queued = state.queue.length === 0 ? [] : ['• Queued follow-up inputs', ...state.queue.map((input) => `  ↳ ${input.replaceAll('\n', '\n    ')}`), '    shift+← edit last queued message'];
    if (command === 'read') return { ok: true, json: undefined, text: ['Working (7s • esc to interrupt)', ...queued, `› ${state.box === '' ? 'Ask Codex to do anything' : state.box}`, ...footer].join('\n') };
    if (keys.includes('shift+left')) state.box = state.queue.pop() ?? state.box;
    if (command === 'send-text' || command === 'paste-text') state.box += keys.join('');
    if (keys.includes('tab')) {
      state.queue.push(state.box);
      state.box = '';
    }
    if (keys.includes('enter')) state.box = '';
    for (const key of keys) {
      if (key === 'ctrl+u') state.box = state.box.endsWith('\n') ? state.box.slice(0, -1) : state.box.slice(0, state.box.lastIndexOf('\n') + 1);
    }
    if (keys.includes('backspace')) state.box = state.box.slice(0, -keys.length);
    changes.push(`${command} ${pane} ${keys.join(' ')}`);
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };
  return { run, changes, state };
};

test('Clearing a busy Codex prompt removes only its multiline draft and leaves the queue alone', async () => {
  const terminal = queuedHerdr(['Follow up later']);
  terminal.state.box = 'Unsent first line\n\nFourth word\nLast part';
  const composer = createComposer({ readRecords: async () => [], herdr: terminal.run, codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: true }) });
  assert.deepEqual(await composer.clearInput(thread), { ok: true, cleared: true });
  assert.deepEqual(terminal.state, { queue: ['Follow up later'], box: '' });
  assert.ok(terminal.changes.every((change) => !/enter|esc|ctrl\+c|shift\+left|tab/.test(change)));
  const pressed = terminal.changes.length;
  assert.deepEqual(await composer.clearInput(thread), { ok: true, cleared: false });
  assert.equal(terminal.changes.length, pressed);
});

test('Clearing a Codex draft also removes the text after a cursor in the middle', async () => {
  const terminal = queuedHerdr([]);
  terminal.state.box = 'Before cursor';
  let suffix = ' after cursor\nOne more line';
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: async (args) => {
      if (args[1] === 'read' && suffix) return { ok: true, json: undefined, text: codexScreen(terminal.state.box + suffix) };
      if (args[1] === 'send-keys') {
        for (const key of args.slice(3)) {
          if (key === 'delete') suffix = suffix.slice(1);
          if (key === 'ctrl+k') suffix = suffix.replace(/^[^\n]+|^\n/, '');
        }
      }
      return terminal.run(args);
    },
  });
  assert.deepEqual(await composer.clearInput(thread), { ok: true, cleared: true });
  assert.equal(terminal.state.box + suffix, '');
});

test('Clearing a scrolled Codex draft also removes lines above the visible prompt', async () => {
  const terminal = queuedHerdr(['Keep queued']);
  terminal.state.box = 'Hidden one\nHidden two\nVisible three\nVisible four';
  const composer = createComposer({
    readRecords: async () => [], codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: true }),
    herdr: async (args) => {
      if (args[1] === 'read' && terminal.state.box.split('\n').length > 2) {
        return { ok: true, json: undefined, text: codexScreen('Visible three                 ↑\n  Visible four') };
      }
      return terminal.run(args);
    },
  });
  assert.deepEqual(await composer.clearInput(thread), { ok: true, cleared: true });
  assert.deepEqual(terminal.state, { queue: ['Keep queued'], box: '' });
});

test('A changing draft, a question or a subagent never receives clear keys', async () => {
  const place = /** @type {const} */ ({ found: 'pane', pane: 'w4:p1', working: true });
  const changing = queuedHerdr([]);
  changing.state.box = 'Old draft';
  const composer = createComposer({
    readRecords: async () => [], codexPlace: async () => place,
    herdr: async (args) => {
      const reply = await changing.run(args);
      if (args[1] === 'read') changing.state.box = 'Changed from the keyboard';
      return reply;
    },
  });
  assert.deepEqual(await composer.clearInput(thread), { ok: false, error: 'input-changed' });
  assert.deepEqual(changing.changes, []);
  const question = fakeHerdr({ picker: ['• Queued follow-up inputs', '  ? 1 question', '  shift+← to answer', '', '› Draft', ...footer].join('\n') });
  const subagent = fakeHerdr({ picker: [...subagentBanner, '› Draft', ...footer].join('\n') });
  assert.deepEqual(await composerOf(place, question).clearInput(thread), { ok: false, error: 'asking' });
  assert.deepEqual(await composerOf(place, subagent).clearInput(thread), { ok: false, error: 'subagent' });
  assert.deepEqual([...question.changes, ...subagent.changes], []);
});

test('Clearing a failed paste revokes permission to resume over the same words later typed in the CLI', async () => {
  const terminal = queuedHerdr([]);
  const prompt = 'Can you check this?';
  const composer = createComposer({
    readRecords: async () => [], codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: async (args) => args[1] === 'send-text' && args[3] === prompt
      ? terminal.run(['pane', 'send-text', 'w4:p1', 'Can you'])
      : terminal.run(args),
  });
  assert.deepEqual(await composer.send(thread, prompt), { ok: false, error: 'partial-draft' });
  assert.deepEqual(await composer.clearInput(thread), { ok: true, cleared: true });
  terminal.state.box = 'Can you';
  const before = terminal.changes.length;
  assert.deepEqual(await composer.send(thread, prompt), { ok: false, error: 'box-not-empty' });
  assert.equal(terminal.changes.length, before);
});

test('takeBackQueue_Should_ReturnOnlyTheLastCodexFollowUpForEditing', async () => {
  const terminal = queuedHerdr(['Earlier follow-up', 'Check this?\nhttps://example.org/item']);
  const composer = createComposer({ readRecords: async () => [], herdr: terminal.run, codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: true }) });

  const result = await composer.takeBackQueue(thread);

  assert.deepEqual(result, { ok: true, text: 'Check this?\nhttps://example.org/item' });
  assert.deepEqual(terminal.state, { queue: ['Earlier follow-up'], box: '' });
  assert.deepEqual(terminal.changes.filter((change) => !change.includes('backspace')), ['send-keys w4:p1 shift+left']);
});

test('takeBackQueue_Should_RestoreTheExactPromptBehindAShortCodexPreviewAndSoftWraps', async () => {
  const prompt = 'Check this?\n\nMore detail on the first change.\nAnd cover it.';
  const terminal = queuedHerdr(['Earlier']);
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: true }),
    herdr: async (args) => {
      const reply = await terminal.run(args);
      if (args.includes('shift+left')) terminal.state.box = 'Check this?\n\nMore detail on the\nfirst change.\nAnd cover it.';
      return reply;
    },
  });
  assert.equal((await composer.send(thread, prompt)).ok, true);
  terminal.state.queue[1] = 'Check this?\n\nMore detail\n…';

  const result = await composer.takeBackQueue(thread, 'Check this? More detail …');

  assert.deepEqual(result, { ok: true, text: prompt });
  assert.deepEqual(terminal.state, { queue: ['Earlier'], box: '' });
});

test('takeBackQueue_Should_HandleLongCodexMessagesOnASlowTerminal', async () => {
  const prompt = 'Instructions\n\n' + 'Long follow-up with more detail. '.repeat(22) + 'End';
  const terminal = queuedHerdr([prompt]);
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: true }),
    // Hundreds of individual backspaces take longer to reach this terminal than the request lasts.
    herdr: async (args) => args.includes('backspace') ? { ok: true, text: '', json: { result: { type: 'ok' } } } : terminal.run(args),
  });

  const result = await composer.takeBackQueue(thread);

  assert.deepEqual(result, { ok: true, text: prompt });
  assert.deepEqual(terminal.state, { queue: [], box: '' });
});

test('takeBackQueue_Should_LeaveAChangedCodexDraftInTheTerminal', async () => {
  const terminal = queuedHerdr(['The original']);
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: true }),
    herdr: async (args) => {
      const reply = await terminal.run(args);
      if (args[1] === 'read' && terminal.state.box === 'The original') terminal.state.box = 'Edited in the terminal';
      return reply;
    },
  });

  const result = await composer.takeBackQueue(thread);

  assert.equal(result.ok, false);
  assert.deepEqual(terminal.changes, ['send-keys w4:p1 shift+left']);
  assert.equal(terminal.state.box, 'Edited in the terminal');
});

test('takeBackQueue_Should_KeepAnEllipsisTypedAtTheEndOfACodexMessage', async () => {
  const terminal = queuedHerdr(['Continue…']);
  const composer = createComposer({ readRecords: async () => [], herdr: terminal.run, codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: true }) });
  assert.deepEqual(await composer.takeBackQueue(thread), { ok: true, text: 'Continue…' });
});

test('takeBackQueue_Should_NotRemoveAPasteWhenCodexOnlyShowsAMarker', async () => {
  const terminal = queuedHerdr(['[Pasted Content 3000 chars]']);
  const composer = createComposer({ readRecords: async () => [], herdr: terminal.run, codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: true }) });

  assert.equal((await composer.takeBackQueue(thread)).ok, false);
  assert.deepEqual(terminal.changes, []);
});

test('takeBackQueue_Should_NotTouchADraftOrAnotherCodexFollowUpIfTheQueueChanged', async () => {
  const place = /** @type {const} */ ({ found: 'pane', pane: 'w4:p1', working: true });
  const changed = queuedHerdr(['Another message']);
  const drafting = queuedHerdr(['Original']);
  drafting.state.box = 'My terminal draft';
  const empty = queuedHerdr([]);
  const edit = (/** @type {ReturnType<typeof queuedHerdr>} */ terminal) =>
    createComposer({ readRecords: async () => [], herdr: terminal.run, codexPlace: async () => place }).takeBackQueue(thread, 'Original');

  assert.deepEqual(await edit(changed), { ok: false, error: 'queue-changed' });
  assert.deepEqual(await edit(drafting), { ok: false, error: 'box-not-empty' });
  assert.deepEqual(await edit(empty), { ok: false, error: 'empty' });
  assert.deepEqual([...changed.changes, ...drafting.changes, ...empty.changes], []);
});

// Sent now with nothing in the box, the message Codex queued last goes into its turn under way, not waiting for the turn
// to end: Codex takes it back into its box — shift+← — and Enter puts it in. Nothing queued, nothing is pressed
test('sendNow_Should_PutCodexsLastQueuedMessageIntoItsTurn_WhenBoxIsEmpty', async () => {
  const one = queuedHerdr(['Then update the docs.', 'And the changelog.']);
  const none = queuedHerdr([]);
  const place = /** @type {const} */ ({ found: 'pane', pane: 'w4:p1', working: true });
  const composerOver = (/** @type {ReturnType<typeof queuedHerdr>} */ herdr) => createComposer({ readRecords: async () => [], herdr: herdr.run, codexPlace: async () => place });

  const outcomes = [await composerOver(one).sendNow(thread, ''), await composerOver(none).sendNow(thread, '')];

  assert.deepEqual(
    { outcomes, pressed: one.changes, left: one.state.queue, nothing: none.changes },
    {
      outcomes: [{ ok: true, pane: 'w4:p1' }, { ok: false, error: 'empty' }],
      pressed: ['send-keys w4:p1 shift+left', 'send-keys w4:p1 enter'],
      left: ['Then update the docs.'],
      nothing: [],
    },
  );
});

// What Codex queued to send next — Tab while it works — comes with its live state, for the page to show
test('liveState_Should_TellWhatCodexQueued', async () => {
  const queued = fakeHerdr({ picker: ['Working (7s • esc to interrupt)', '• Queued follow-up inputs', '  ↳ Then update the docs.', '    shift+← edit last queued message', '› Ask Codex to do anything', ...footer].join('\n') });

  const live = await composerOf({ found: 'pane', pane: 'w4:p1', working: true }, queued).liveState(thread);

  assert.deepEqual(live, { state: 'live', status: 'busy', pane: 'w4:p1', dialog: undefined, queued: ['Then update the docs.'] });
});

// A question Codex asked while working waits in its queued follow-up inputs ("? 1 question / shift+← to answer") until
// shift+← opens it: liveState opens it so the page gets the dialog and answers it
test('liveState_Should_OpenCodexsQueuedQuestionWithShiftLeft_ForThePageToAnswer', async () => {
  let opened = false;
  /** @type {string[]} */
  const changes = [];
  const waiting = ['• Waiting for background terminal (32m 38s • esc to interrupt)', '', '• Queued follow-up inputs', '  ? 1 question', '  shift+← to answer', '', '› Ask Codex to do anything', ...footer].join('\n');
  const question = ['• Waiting for background terminal (32m 38s • esc to interrupt)', '', '👉 Оставить исходные файлы на ПК?                                   1 of 1', '', '› 1. Оставить исходники на ПК', '  2. Удалить после проверки переноса', '  3. Other', '', 'option 1/3 · enter submit · esc skip · shift+→ main prompt'].join('\n');
  const herdr = {
    changes,
    /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
    run: async (args) => {
      const [, command, pane] = args;
      const keys = args.slice(3);
      if (command === 'list') return { ok: true, json: { result: { panes: [{ agent: 'codex', pane_id: 'w4:p1' }] } }, text: '' };
      if (command === 'read') return { ok: true, json: undefined, text: opened ? question : waiting };
      if (keys.includes('shift+left')) opened = true;
      changes.push(`${command} ${pane} ${keys.join(' ')}`);
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    },
  };
  const composer = createComposer({ readRecords: async () => [], herdr: herdr.run, codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: true }) });

  const live = await composer.liveState(thread);
  const dialog = live.state === 'live' ? live.dialog : undefined;
  const answered = await composer.answer(thread, [{ key: 'down' }, { key: 'enter' }], dialog === undefined ? '' : dialogPrint(dialog), async () => []);

  assert.deepEqual(
    { question: dialog?.lines, options: dialog?.options.map((option) => option.label), answered, changes },
    {
      question: ['👉 Оставить исходные файлы на ПК?'],
      options: ['Оставить исходники на ПК', 'Удалить после проверки переноса', 'Other'],
      answered: { ok: true },
      changes: ['send-keys w4:p1 shift+left', 'send-keys w4:p1 down', 'send-keys w4:p1 enter'],
    },
  );
});

test('Sending a bare Codex skill submits it once instead of letting the skill picker consume Enter', async () => {
  /** @type {string[]} */
  const sent = [];
  let draft = '';
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: async ([, command, , ...keys]) => {
      const picking = draft === '$review-notes';
      if (command === 'read') {
        const menu = picking ? ['› review-notes [Skill] Review notes', '  enter insert · esc close'] : [];
        const text = [...menu, '─────────', '› ' + (draft.trimEnd() || 'Ask Codex to do anything'), '─────────', ...footer].join('\n');
        return { ok: true, text, json: undefined };
      }
      if (command === 'send-text') draft += keys.join('');
      if (command === 'send-keys' && (keys.includes('tab') || keys.includes('enter'))) {
        if (picking) draft += ' ';
        else {
          sent.push(draft.trimEnd());
          draft = '';
        }
      }
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    },
  });

  const outcome = await composer.send(thread, '$review-notes');
  assert.deepEqual({ outcome, sent }, { outcome: { ok: true, pane: 'w4:p1' }, sent: ['$review-notes'] });
});

test('A new Codex receives the whole first prompt after its startup box becomes interactive', async () => {
  const terminal = fakeHerdr();
  const opening = ['>_ OpenAI Codex (v0.178.0)', '', '─────────', '› Ask Codex to do anything', '─────────', '  ? for shortcuts'].join('\n');
  const prompt = 'Can you check this?\nhttps://example.org/item';
  let starting = true;
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: async (args) => {
      if (starting && args[1] === 'read') {
        setTimeout(() => { starting = false; }, 90);
        return { ok: true, text: opening, json: undefined };
      }
      if (starting && args[1] === 'paste-text') return terminal.run(['pane', 'paste-text', 'w4:p1', 'Can you check thishttps://example.org/item']);
      return terminal.run(args);
    },
  });

  const result = await composer.send(thread, prompt);

  assert.deepEqual({ result, submitted: terminal.submitted }, { result: { ok: true, pane: 'w4:p1' }, submitted: [prompt] });
});

for (const stage of ['during paste', 'before submit']) {
  test(`A partial Codex redraw ${stage} is not a conflicting terminal draft`, async () => {
    const terminal = fakeHerdr();
    const prompt = 'Can you check this?\nhttps://example.org/item';
    const redraw = [stage === 'during paste' ? '' : codexScreen(prompt), codexScreen('Can you'), codexScreen('Can you check')];
    let pasting = false;
    const composer = createComposer({
      readRecords: async () => [],
      codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
      herdr: async (args) => {
        if (args[1] === 'paste-text') pasting = true;
        if (pasting && args[1] === 'read') {
          const text = redraw.shift();
          if (text !== undefined) return { ok: true, text, json: undefined };
        }
        return terminal.run(args);
      },
    });

    const result = await composer.send(thread, prompt);

    assert.deepEqual({ result, submitted: terminal.submitted }, { result: { ok: true, pane: 'w4:p1' }, submitted: [prompt] });
  });
}

test('A matching first line typed independently in Codex is left untouched', async () => {
  const terminal = fakeHerdr({ initial: 'Can you check this?' });
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, terminal);
  const result = await composer.send(thread, 'Can you check this?\nhttps://example.org/item');
  assert.deepEqual({ result, changes: terminal.changes }, { result: { ok: false, error: 'box-not-empty' }, changes: [] });
});

test('Retrying the same interrupted Codex paste completes its own prefix exactly once', async () => {
  const prompt = 'Can you check this?\nhttps://example.org/item';
  const terminal = fakeHerdr();
  let interrupted = false;
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: async (args) => {
      if (!interrupted && args[1] === 'paste-text') {
        interrupted = true;
        return terminal.run(['pane', 'paste-text', 'w4:p1', 'Can you']);
      }
      return terminal.run(args);
    },
  });

  const first = parseOutcome(await composer.send(thread, prompt));
  const retry = await composer.send(thread, prompt);

  assert.deepEqual({ first, retry, submitted: terminal.submitted }, {
    first: { ok: false, error: 'partial-draft' },
    retry: { ok: true, pane: 'w4:p1' },
    submitted: [prompt],
  });
});

// A prompt with more lines than Codex's box has scrolls in it, an ↑ at the edge telling so: that is no letter of the prompt
test('A prompt taller than the Codex box is sent', async () => {
  const terminal = fakeHerdr({ long: 'scrolled' });
  const prompt = 'Water the sunny beds first, the shady ones in the evening. '.repeat(5).trim();

  const outcome = await composerOf({ found: 'pane', pane: 'w4:p1', working: false }, terminal).send(thread, prompt);

  assert.deepEqual({ outcome, submitted: terminal.submitted }, { outcome: { ok: true, pane: 'w4:p1' }, submitted: [prompt] });
});

// The beginning of a paste that stopped is gone on with for two minutes: the same words in the box later are someone's own
test('An interrupted Codex paste is not gone on with after two minutes', async (t) => {
  const terminal = fakeHerdr();
  const prompt = 'Can you check this?\nhttps://example.org/item';
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: (args) => terminal.run(args[1] === 'paste-text' ? ['pane', 'paste-text', 'w4:p1', 'Can you'] : args),
  });
  const first = await composer.send(thread, prompt);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 121_000);

  const later = await composer.send(thread, prompt);

  assert.deepEqual({ first, later, submitted: terminal.submitted, box: terminal.box() }, { first: { ok: false, error: 'partial-draft' }, later: { ok: false, error: 'box-not-empty' }, submitted: [], box: 'Can you' });
});

test('A failed Codex send that inserted a newline leaves no first letter for the next message', async () => {
  const terminal = fakeHerdr({ stuck: 'newline' });
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, terminal);
  const result = await composer.send(thread, 'agent reference\nОбсудим варианты?');
  assert.deepEqual({ result, box: terminal.box() }, { result: { ok: false, error: 'not-taken' }, box: 'Ask Codex to do anything' });
});

test('A multiline Codex prompt arrives as one paste so Enter submits rather than extending the burst', async () => {
  const terminal = fakeHerdr({ stuck: 'burst' });
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, terminal);
  const result = await composer.send(thread, 'agent reference\nОбсудим варианты?');
  assert.deepEqual(result, { ok: true, pane: 'w4:p1' });
  assert.deepEqual(terminal.changes, ['paste-text w4:p1 agent reference\nОбсудим варианты?', 'send-keys w4:p1 enter']);
});

test('Codex gets a single submit key after the visible draft stops absorbing Enter as a line break', async () => {
  const terminal = fakeHerdr({ stuck: 'pasting' });
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, terminal);
  const sent = await composer.send(thread, 'a first line\nвторая строка');
  assert.deepEqual(sent, { ok: true, pane: 'w4:p1' });
  assert.equal(terminal.changes.filter((change) => change.endsWith(' enter')).length, 1);
});

test('Resending a Codex prompt over its leftover first letter does not repeat the letter', async () => {
  const terminal = fakeHerdr({ initial: 'a' });
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, terminal);
  const outcome = await composer.send(thread, 'agent reference\nТекст запроса');
  assert.deepEqual(outcome, { ok: true, pane: 'w4:p1' });
  assert.deepEqual(terminal.submitted, ['agent reference\nТекст запроса']);
});

// A prompt the page typed into Codex's box before, left there by a send that failed, is sent as it is when the page
// sends it again — not typed a second time, nor refused as a draft of the terminal's own
test('send_Should_SendPromptLeftInCodexsBoxByAFailedSend_AsItIs', async () => {
  const prompt = 'The details open from a button\n\nAttached images:\n/home/me/.agent-lampboard/uploads/20261219_165320-6094c509.jpg';
  const terminal = fakeHerdr({ initial: prompt });
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, terminal);

  const result = await composer.send(thread, prompt);

  assert.deepEqual({ result, changes: terminal.changes, submitted: terminal.submitted }, { result: { ok: true, pane: 'w4:p1' }, changes: ['send-keys w4:p1 enter'], submitted: [prompt] });
});

test('WebView leaves a different terminal draft untouched instead of submitting a mixed Codex prompt', async () => {
  const terminal = fakeHerdr({ initial: 'Draft from the terminal' });
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, terminal);
  const result = await composer.sendNow(thread, 'From the browser');
  assert.deepEqual({ result: parseOutcome(result), changes: terminal.changes, box: terminal.box() }, {
    result: { ok: false, error: 'box-not-empty' }, changes: [], box: 'Draft from the terminal',
  });
});

test('A short message contained in the empty Codex placeholder is still a successful send', async () => {
  const terminal = fakeHerdr();
  const composer = composerOf({ found: 'pane', pane: 'w4:p1', working: false }, terminal);
  const result = await composer.send(thread, 'a');
  assert.deepEqual(result, { ok: true, pane: 'w4:p1' });
});

test('A failed cleanup is reported as still in the terminal and never retried with another Enter', async () => {
  const terminal = fakeHerdr({ stuck: 'silently' });
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: (args) => args.includes('backspace') ? Promise.resolve({ ok: true, text: '', json: { result: { type: 'ok' } } }) : terminal.run(args),
  });
  const result = await composer.send(thread, 'A draft');
  assert.deepEqual(result, { ok: false, error: 'not-sent' });
  assert.equal(terminal.changes.filter((change) => change.endsWith(' enter')).length, 1);
});

test('Codex does not receive Enter if the draft acquires another letter while the paste settles', async () => {
  const terminal = fakeHerdr();
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: async (args) => {
      const reply = await terminal.run(args);
      if (args[1] === 'send-text') await terminal.run(['pane', 'send-text', 'w4:p1', 'x']);
      return reply;
    },
  });
  const result = await composer.send(thread, 'Review the report');
  assert.deepEqual({ result, box: terminal.box(), sent: terminal.submitted }, {
    result: { ok: false, error: 'box-not-empty' }, box: 'Review the reportx', sent: [],
  });
});

test('A partial Codex redraw after Enter is not a receipt for a multiline message', async () => {
  const terminal = fakeHerdr({ stuck: 'newline' });
  let drawing = false;
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: async (args) => {
      const reply = await terminal.run(args);
      if (args.includes('enter')) drawing = true;
      if (drawing && args[1] === 'read') {
        drawing = false;
        return { ok: true, json: undefined, text: codexScreen('agent reference') };
      }
      return reply;
    },
  });
  const result = await composer.send(thread, 'agent reference\nОбсудим ещё раз?');
  assert.deepEqual({ result, box: terminal.box() }, { result: { ok: false, error: 'not-taken' }, box: 'Ask Codex to do anything' });
});

test('A slow terminal may still be removing the failed Codex draft when the next reads arrive', async () => {
  const terminal = fakeHerdr({ stuck: 'silently' });
  let removing = 0;
  const composer = createComposer({
    readRecords: async () => [],
    codexPlace: async () => ({ found: 'pane', pane: 'w4:p1', working: false }),
    herdr: async (args) => {
      const reply = await terminal.run(args);
      if (args.includes('backspace')) removing = 10;
      if (removing > 0 && args[1] === 'read') {
        return { ok: true, json: undefined, text: codexScreen('abcdefghij'.slice(0, removing--)) };
      }
      return reply;
    },
  });
  assert.deepEqual(await composer.send(thread, 'abcdefghij'), { ok: false, error: 'not-taken' });
});
