import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composerOver as createComposer } from '../test-support/agents.js';
import { pressing } from '../test-support/dialogs.js';
import { inPane } from '../test-support/session-place.js';

const thread = '01a292aa-45b0-73c3-a69b-ba3e41adc40a';
const side = '01a292ae-3e02-7252-9e03-e31e82094a06';
const mainHint = 'Ask Codex to do anything';
const sideHint = 'Ask a follow-up question';
/** What Windows Terminal hands ConPTY for Ctrl+/ — down, then up — as win32-input-mode records. */
const win32Toggle = '\u001b[191;53;47;1;8;1_\u001b[191;53;47;0;8;1_';

/**
 * A fake herdr whose pane shows Codex with a side conversation open beside the thread: two boxes, the keys going to the
 * one Codex draws between rules, or says whose it is under — Ctrl+/ moves them — what is typed into it and Enter sending it. /btw sent in the
 * thread opens one, the keys going to it; Ctrl+C in it asks whether to archive it, → and Enter archive it.
 * @param {{ focus: 'main' | 'side', toggle: 'keys' | 'win32', sideWorking?: boolean, open?: boolean, question?: boolean, since179?: boolean }} start —
 *   open: the side conversation is open, unless told; question: one waits in the thread's queue, shown while the keys go
 *   there and opened by Shift+Left; since179: Codex 0.179 on Linux, its keys named "^/", its archive asked for with a list,
 *   and no rules drawn, for it knows the colours of its terminal and tints the box that has the keys
 */
function splitCodex({ focus: first, toggle, sideWorking = false, open: openFirst = true, question = false, since179 = false }) {
  let focus = first;
  let asking = false;
  let open = openFirst;
  /** @type {'none' | 'asked' | 'archive'} */
  let archiving = 'none';
  /** @type {{ main: string, side: string }} */
  const boxes = { main: '', side: '' };
  /** @type {{ main: string[], side: string[] }} */
  const sent = { main: [], side: [] };
  /** @type {string[]} */
  const toggles = [];
  /** Esc pressed, with the box the keys went to. @type {string[]} */
  const stops = [];
  /** Shift+Left where it opens nothing. @type {string[]} */
  const strays = [];
  /** @param {'main' | 'side'} column */
  const boxLines = (column) => {
    const typed = boxes[column];
    const shown = typed !== '' ? `› ${typed}` : focus === column ? `› ${column === 'main' ? mainHint : sideHint}` : '›';
    const rule = focus === column && !since179 ? '─'.repeat(30) : '';
    const whose = focus === column && since179 ? ` · ${column === 'main' ? 'Main [default]' : 'Agent'}` : '';
    return [rule, shown, rule, `  D:\\dev\\garden · GPT-6-Luna low${whose}`];
  };
  const screen = () => {
    if (!open) return ['› Name the vegetable', '', '• Tomatoes', '  Worked for 4s', '', ...boxLines('main')].join('\n');
    if (archiving !== 'none' && since179) {
      const [no, yes] = archiving === 'archive' ? [' ', '›'] : ['›', ' '];
      return ['› Name the vegetable', '', '• Tomatoes                 Archive this session?', '                           This will remove it from Side chats.', '', `                         ${no} 1. No, don't archive  Return to the current session`, `                         ${yes} 2. Yes, archive       Archive this session now`, '', '                           enter select · esc back', `${'›'.padEnd(40)}│› Ask a follow-up question`].join('\n');
    }
    if (archiving !== 'none') return [' Answer tomato colour ×', '', ' This will remove it from Side chats. Archive “Answer tomato colour”?', '', '  Cancel    Archive', ' ←/→ choose · Enter confirm · Esc cancel'].map((line, at) => `${(at === 1 ? '› Name the vegetable' : '').padEnd(40)}│${line}`).join('\n');
    const waiting = question && focus === 'main' ? ['• Queued follow-up inputs', '  ? 1 question', '  shift+← to answer'] : [];
    const main = asking ? ['Which bed?', '', '› 1. The sunny one', '  2. The other', '', 'enter submit · esc skip'] : ['› Name the vegetable', '', '• Tomatoes', '  Worked for 4s', '', ...waiting, ...boxLines('main')];
    const right = [' Answer tomato colour ×      +  ›', '', '› What colour is a ripe tomato?', '• Red', sideWorking ? 'Working (2s • esc to interrupt)' : '  Worked for 5s', ...boxLines('side'), focus === 'side' ? `  Side from main thread · ${since179 ? '^/ to switch · ^c' : 'ctrl+/ to switch · ctrl+c'} to archive` : ''];
    return Array.from({ length: Math.max(main.length, right.length) }, (_, at) => `${(main[at] ?? '').padEnd(40)}│${right[at] ?? ''}`).join('\n');
  };
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [, command, , argument] = args;
    const keys = args.slice(3);
    if (command === 'read') return { ok: true, json: undefined, text: screen() };
    // herdr knows no key by Codex's short name
    if (keys.some((key) => key.startsWith('^'))) return { ok: false, error: 'unsupported key', missing: false };
    if ((command === 'send-text' || command === 'paste-text') && argument === win32Toggle && toggle === 'win32') {
      toggles.push('win32');
      focus = focus === 'main' ? 'side' : 'main';
    } else if (command === 'send-text' || command === 'paste-text') boxes[focus] += argument ?? '';
    if (command === 'send-keys' && keys.includes('ctrl+/') && toggle === 'keys') {
      toggles.push('ctrl+/');
      focus = focus === 'main' ? 'side' : 'main';
    }
    if (command === 'send-keys' && keys.includes('esc')) stops.push(`esc@${focus}`);
    if (command === 'send-keys' && keys.includes('shift+left')) {
      if (question && focus === 'main') asking = true;
      else strays.push(`shift+left@${focus}`);
    }
    if (command === 'send-keys' && keys.includes('ctrl+u')) boxes[focus] = '';
    if (command === 'send-keys' && keys.includes('ctrl+c') && open && focus === 'side') archiving = 'asked';
    if (command === 'send-keys' && keys.includes(since179 ? 'down' : 'right') && archiving === 'asked') archiving = 'archive';
    if (command === 'send-keys' && keys.includes('enter') && archiving !== 'none') {
      open = archiving !== 'archive';
      focus = open ? 'side' : 'main';
      archiving = 'none';
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    }
    if (command === 'send-keys' && keys.includes('enter') && focus === 'main' && boxes.main.startsWith('/btw ')) {
      sent.main.push(boxes.main);
      boxes.main = '';
      open = true;
      focus = 'side';
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    }
    if (command === 'send-keys' && (keys.includes('enter') || keys.includes('tab'))) {
      sent[focus].push(boxes[focus]);
      boxes[focus] = '';
    }
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };
  return { run, sent, toggles, boxes, stops, strays, isOpen: () => open };
}

/**
 * @param {ReturnType<typeof splitCodex>} herdr
 * @param {'keys' | 'win32'} toggle
 */
const composerOf = (herdr, toggle) =>
  createComposer({
    herdr: herdr.run,
    codexCtrlKeys: toggle,
    find: (session) => inPane({ agent: 'codex', pane: 'w4:p1', status: 'idle', ...(session === side ? { column: 'side' } : herdr.isOpen() ? { side } : {}) })(session),
  });

test('Clearing a Codex side conversation leaves the main prompt and the current turn untouched', async () => {
  const herdr = splitCodex({ focus: 'main', toggle: 'keys', sideWorking: true });
  herdr.boxes.main = 'Keep this';
  herdr.boxes.side = 'Clear this';
  const result = await composerOf(herdr, 'keys').clearInput(side);
  assert.deepEqual({ result, boxes: herdr.boxes, stops: herdr.stops, sent: herdr.sent }, {
    result: { ok: true, cleared: true }, boxes: { main: 'Keep this', side: '' }, stops: [], sent: { main: [], side: [] },
  });
});

// With a side conversation open beside the thread, a prompt for the thread goes into the thread's box — the keys moved
// there first when they went to the side conversation's — and one for the side conversation into its box: each sent
// where it is meant, the other box left alone

test('send_Should_SendIntoThreadOrSideConversation_MovingTheKeysToItsBoxFirst', async () => {
  const fromSide = splitCodex({ focus: 'side', toggle: 'keys' });
  const toMain = await composerOf(fromSide, 'keys').send(thread, 'Which month do tomatoes ripen?');
  const fromMain = splitCodex({ focus: 'main', toggle: 'keys' });
  const toSide = await composerOf(fromMain, 'keys').send(side, 'And an unripe one?');

  assert.deepEqual(
    { toMain, mainSent: fromSide.sent, mainToggles: fromSide.toggles, toSide, sideSent: fromMain.sent, sideToggles: fromMain.toggles },
    {
      toMain: { ok: true, pane: 'w4:p1' },
      mainSent: { main: ['Which month do tomatoes ripen?'], side: [] },
      mainToggles: ['ctrl+/'],
      toSide: { ok: true, pane: 'w4:p1' },
      sideSent: { main: [], side: ['And an unripe one?'] },
      sideToggles: ['ctrl+/'],
    },
  );
});

// The thread and its side conversation have one terminal between them: what the page sends both at once goes in one prompt
// after the other, each into its own box — not both into the box the keys go to at the moment
test('Prompts sent at once to a thread and to its side conversation go in one after the other', async () => {
  const terminal = splitCodex({ focus: 'main', toggle: 'keys' });
  const composer = composerOf(terminal, 'keys');

  const outcomes = await Promise.all([composer.send(thread, 'Which month do tomatoes ripen?'), composer.send(side, 'And an unripe one?')]);

  assert.deepEqual({ outcomes, sent: terminal.sent, left: terminal.boxes }, {
    outcomes: [{ ok: true, pane: 'w4:p1' }, { ok: true, pane: 'w4:p1' }],
    sent: { main: ['Which month do tomatoes ripen?'], side: ['And an unripe one?'] },
    left: { main: '', side: '' },
  });
});

// On Windows the key herdr names does not reach Codex: Ctrl+/ goes as Windows Terminal hands it on, win32-input-mode
test('send_Should_MoveCodexsKeysByWin32InputRecords_OnWindows', async () => {
  const terminal = splitCodex({ focus: 'main', toggle: 'win32' });

  const outcome = await composerOf(terminal, 'win32').send(side, 'And an unripe one?');

  assert.deepEqual({ outcome, toggles: terminal.toggles, sent: terminal.sent }, { outcome: { ok: true, pane: 'w4:p1' }, toggles: ['win32'], sent: { main: [], side: ['And an unripe one?'] } });
});

// Esc stops the turn of the thread — or of the side conversation — it is pressed for: the keys moved to its box first.
// A side conversation has no earlier prompts to go back to: Codex rewinds the thread alone
test('interrupt_And_rewind_Should_KeepToTheirOwnColumn', async () => {
  const terminal = splitCodex({ focus: 'side', toggle: 'keys' });
  const composer = composerOf(terminal, 'keys');

  const stopped = await composer.interrupt(thread);
  const rewound = await composer.rewind(side, { stepsUp: 1, prompt: 'What colour is a ripe tomato?', sentAt: undefined, action: 'conversation' });

  assert.deepEqual({ stopped, stops: terminal.stops, toggles: terminal.toggles, rewound }, { stopped: { ok: true, pane: 'w4:p1', prompt: undefined }, stops: ['esc@main'], toggles: ['ctrl+/'], rewound: { ok: false, error: 'option-not-found' } });
});

// The keys do not come over to the column they are meant for — Codex's key for it does not reach it: nothing is typed into
// the other one, and each command says so its own way
test('Every command keeps out of the other column when Codexs keys do not come over', async () => {
  /** @param {(composer: ReturnType<typeof createComposer>) => Promise<unknown>} command */
  const kept = async (command) => {
    const terminal = splitCodex({ focus: 'side', toggle: 'win32' });
    terminal.boxes.side = 'Keep this';
    const outcome = await command(composerOf(terminal, 'keys'));
    return { outcome, untouched: terminal.boxes.side === 'Keep this' && terminal.sent.side.length === 0 && terminal.stops.length === 0 };
  };

  const outcomes = await Promise.all([
    kept((composer) => composer.send(thread, 'Which month do tomatoes ripen?')),
    kept((composer) => composer.sendNow(thread, '')),
    kept((composer) => composer.takeBackQueue(thread)),
    kept((composer) => composer.clearInput(thread)),
    kept((composer) => composer.answer(thread, { dialog: 'gone', pressed: { option: 0 }, words: '' }, async () => [])),
    kept((composer) => composer.interrupt(thread)),
    kept((composer) => composer.rewind(thread, { stepsUp: 1, prompt: 'Name the vegetable', sentAt: undefined, action: 'conversation' })),
  ]);

  assert.deepEqual(outcomes, ['asking', 'asking', 'asking', 'asking', 'no-dialog', 'send-failed', 'busy'].map((error) => ({ outcome: { ok: false, error }, untouched: true })));
});

// The page is told what a side conversation does by its own column — at work while Codex works on its answer there —
// and the thread's by its own: a side conversation beside it is no reason to hold the thread's box
test('liveState_Should_TellSideConversationAndThreadEachByItsOwnColumn', async () => {
  const terminal = splitCodex({ focus: 'side', toggle: 'keys', sideWorking: true });
  const composer = composerOf(terminal, 'keys');

  const [ofSide, ofThread] = [await composer.liveState(side), await composer.liveState(thread)];

  assert.deepEqual([ofSide, ofThread].map((live) => (live.state === 'live' ? { status: live.status, dialog: live.dialog } : live)), [
    { status: 'busy', dialog: undefined },
    { status: 'idle', dialog: undefined },
  ]);
  assert.deepEqual(terminal.toggles, []);
});

// The page asks about a session every few seconds. A question waiting in the thread's queue is opened for it only while the
// keys go to the thread: brought over from the side conversation, they would be taken from someone typing there. Nor once
// someone moved them over in the terminal right after the page's look: Shift+Left would go there
test('liveState_Should_OpenTheThreadsQueuedQuestion_OnlyWhileTheKeysGoToTheThread', async () => {
  const options = async (/** @type {ReturnType<typeof splitCodex>} */ terminal) => {
    const live = await composerOf(terminal, 'keys').liveState(thread);
    return live.state === 'live' ? live.dialog?.options.map((option) => option.label) : undefined;
  };
  const there = splitCodex({ focus: 'main', toggle: 'keys', question: true });
  const elsewhere = splitCodex({ focus: 'side', toggle: 'keys', question: true });
  const leaving = splitCodex({ focus: 'main', toggle: 'keys', question: true });
  /** @type {typeof leaving.run} */
  const thenMoved = async (args) => {
    const reply = await leaving.run(args);
    if (args[1] === 'read' && leaving.toggles.length === 0) await leaving.run(['pane', 'send-keys', 'w4:p1', 'ctrl+/']);
    return reply;
  };

  assert.deepEqual(
    { there: await options(there), elsewhere: await options(elsewhere), leaving: await options({ ...leaving, run: thenMoved }), toggles: [...there.toggles, ...elsewhere.toggles], strays: [...there.strays, ...elsewhere.strays, ...leaving.strays] },
    { there: ['The sunny one', 'The other'], elsewhere: undefined, leaving: undefined, toggles: [], strays: [] },
  );
});

// Nor while a prompt goes to the side conversation: Shift+Left would come between its keys. The page asks about the thread
// as the sending looks at the pane for the first time
test('liveState_Should_KeepOutOfThePromptForTheOtherSession', async () => {
  const terminal = splitCodex({ focus: 'main', toggle: 'keys', question: true });
  /** @type {Promise<unknown> | undefined} */
  let poll;
  const composer = composerOf({
    ...terminal,
    run: async (args) => {
      if (args[1] === 'read' && poll === undefined) {
        poll = Promise.resolve();
        poll = composer.liveState(thread);
      }
      // the poll's key, were it pressed, would come in once the keys have moved
      await new Promise((resolve) => setTimeout(resolve, args.includes('shift+left') ? 100 : args.includes('ctrl+/') ? 50 : 1));
      return terminal.run(args);
    },
  }, 'keys');

  const outcome = await composer.send(side, 'And an unripe one?');
  await poll;

  assert.deepEqual({ outcome, sent: terminal.sent, toggles: terminal.toggles, strays: terminal.strays }, { outcome: { ok: true, pane: 'w4:p1' }, sent: { main: [], side: ['And an unripe one?'] }, toggles: ['ctrl+/'], strays: [] });
});

// An answer goes to the thread that asks, though the keys are at its side conversation: a draft there is not sent for it
test('answer_Should_GoToTheThreadThatAsks_ThoughTheKeysAreAtItsSideConversation', async () => {
  const terminal = splitCodex({ focus: 'main', toggle: 'keys', question: true });
  const composer = composerOf(terminal, 'keys');
  const live = await composer.liveState(thread);
  await terminal.run(['pane', 'send-keys', 'w4:p1', 'ctrl+/']);
  terminal.boxes.side = 'Half a thought';

  const outcome = await composer.answer(thread, pressing(live.state === 'live' ? live.dialog : undefined, 'The sunny one'), async () => []);

  assert.deepEqual({ outcome, side: { box: terminal.boxes.side, sent: terminal.sent.side } }, { outcome: { ok: true }, side: { box: 'Half a thought', sent: [] } });
});

// On Linux Codex names its keys in short — "^/", which herdr does not know — and since 0.179 it asks whether to archive with a
// list drawn over both conversations, no chosen first. The box that has the keys it only tints there: no rules tell it from the other
test('Codex_0_179_Should_BeSwitchedAndArchived_AsTheOnesBefore', async () => {
  const terminal = splitCodex({ focus: 'side', toggle: 'keys', since179: true });
  const composer = composerOf(terminal, 'keys');

  const outcomes = [await composer.send(thread, 'Which month?'), await composer.archiveSide(side)];

  assert.deepEqual({ outcomes, sent: terminal.sent, open: terminal.isOpen() }, { outcomes: [{ ok: true, pane: 'w4:p1' }, { ok: true }], sent: { main: ['Which month?'], side: [] }, open: false });
});

// /btw from the page opens a side conversation as Codex's own does — typed in the thread's box — and the page is told
// which one, to go to it; with one open already Codex opens no other, and nothing is typed; in a side conversation
// there is none to open — it is asked there directly
test('btw_Should_OpenCodexSideConversation_AndTellIt_OrSayOneIsOpen', async () => {
  const closed = splitCodex({ focus: 'main', toggle: 'keys', open: false });
  const opened = await composerOf(closed, 'keys').btw(thread, 'What colour is a ripe tomato?');
  const busy = splitCodex({ focus: 'side', toggle: 'keys' });
  const refused = [await composerOf(busy, 'keys').btw(thread, 'And a cucumber?'), await composerOf(busy, 'keys').btw(side, 'And a cucumber?')];

  assert.deepEqual(
    { opened, typed: closed.sent, refused, untouched: busy.sent },
    { opened: { ok: true, side }, typed: { main: ['/btw What colour is a ripe tomato?'], side: [] }, refused: [{ ok: false, error: 'side-open' }, { ok: false, error: 'side-open' }], untouched: { main: [], side: [] } },
  );
});

// A side conversation is archived from the page as Codex archives it: Ctrl+C in it, its question answered Archive —
// the keys moved to it first; its pane shows the thread alone again
test('archiveSide_Should_ArchiveCodexSideConversation_AsCodexAsks', async () => {
  const terminal = splitCodex({ focus: 'main', toggle: 'keys' });

  const outcome = await composerOf(terminal, 'keys').archiveSide(side);

  assert.deepEqual({ outcome, open: terminal.isOpen(), toggles: terminal.toggles }, { outcome: { ok: true }, open: false, toggles: ['ctrl+/'] });
});

// A screen herdr fails to tell for a moment says nothing of the side conversation: one Codex did not archive is not told
// archived for that
test('archiveSide_Should_NotTakeAnUnreadScreenForArchived', async () => {
  const terminal = splitCodex({ focus: 'side', toggle: 'keys' });
  let unread = false;
  // Codex misses the Enter that archives, and herdr does not tell the screen right after it
  const missing = {
    ...terminal,
    run: async (/** @type {readonly string[]} */ args) => {
      const entered = args[1] === 'send-keys' && args.includes('enter');
      const failed = args[1] === 'read' && unread;
      unread = entered;
      if (failed) return { ok: /** @type {const} */ (false), error: 'timed out', missing: false };
      return entered ? { ok: /** @type {const} */ (true), json: { result: { type: 'ok' } }, text: '' } : terminal.run(args);
    },
  };

  const outcome = await composerOf(missing, 'keys').archiveSide(side);

  assert.deepEqual({ outcome, open: terminal.isOpen() }, { outcome: { ok: false, error: 'not-taken' }, open: true });
});
