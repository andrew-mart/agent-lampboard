import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComposer } from '../server/composer.js';

const thread = '01a292aa-45b0-73c3-a69b-ba3e41adc40a';
const side = '01a292ae-3e02-7252-9e03-e31e82094a06';
const mainHint = 'Ask Codex to do anything';
const sideHint = 'Ask a follow-up question';
/** What Windows Terminal hands ConPTY for Ctrl+/ — down, then up — as win32-input-mode records. */
const win32Toggle = '\u001b[191;53;47;1;8;1_\u001b[191;53;47;0;8;1_';

/**
 * A fake herdr whose pane shows Codex with a side conversation open beside the thread: two boxes, the keys going to the
 * one Codex draws between rules — Ctrl+/ moves them — what is typed into it and Enter sending it. /btw sent in the
 * thread opens one, the keys going to it; Ctrl+C in it asks whether to archive it, → and Enter archive it.
 * @param {{ focus: 'main' | 'side', toggle: 'keys' | 'win32', sideWorking?: boolean, open?: boolean }} start — open: the
 *   side conversation is open, unless told
 */
function splitCodex({ focus: first, toggle, sideWorking = false, open: openFirst = true }) {
  let focus = first;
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
  /** @param {'main' | 'side'} column */
  const boxLines = (column) => {
    const typed = boxes[column];
    const shown = typed !== '' ? `› ${typed}` : focus === column ? `› ${column === 'main' ? mainHint : sideHint}` : '›';
    const rule = focus === column ? '─'.repeat(30) : '';
    return [rule, shown, rule];
  };
  const screen = () => {
    if (!open) return ['› Name the vegetable', '', '• Tomatoes', '  Worked for 4s', '', ...boxLines('main'), '  D:\\dev\\garden · GPT-6-Luna low'].join('\n');
    if (archiving !== 'none') return [' Answer tomato colour ×', '', ' This will remove it from Side chats. Archive “Answer tomato colour”?', '', '  Cancel    Archive', ' ←/→ choose · Enter confirm · Esc cancel'].map((line, at) => `${(at === 1 ? '› Name the vegetable' : '').padEnd(40)}│${line}`).join('\n');
    const main = ['› Name the vegetable', '', '• Tomatoes', '  Worked for 4s', '', ...boxLines('main'), '  D:\\dev\\garden · GPT-6-Luna low'];
    const right = [' Answer tomato colour ×      +  ›', '', '› What colour is a ripe tomato?', '• Red', sideWorking ? 'Working (2s • esc to interrupt)' : '  Worked for 5s', ...boxLines('side'), focus === 'side' ? '  Side from main thread · ctrl+/ to switch · ctrl+c to archive' : ''];
    return main.map((line, at) => `${line.padEnd(40)}│${right[at] ?? ''}`).join('\n');
  };
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [, command, , argument] = args;
    const keys = args.slice(3);
    if (command === 'list') return { ok: true, json: { result: { panes: [{ agent: 'codex', pane_id: 'w4:p1' }] } }, text: '' };
    if (command === 'read') return { ok: true, json: undefined, text: screen() };
    if ((command === 'send-text' || command === 'paste-text') && argument === win32Toggle && toggle === 'win32') {
      toggles.push('win32');
      focus = focus === 'main' ? 'side' : 'main';
    } else if (command === 'send-text' || command === 'paste-text') boxes[focus] += argument ?? '';
    if (command === 'send-keys' && keys.includes('ctrl+/') && toggle === 'keys') {
      toggles.push('ctrl+/');
      focus = focus === 'main' ? 'side' : 'main';
    }
    if (command === 'send-keys' && keys.includes('esc')) stops.push(`esc@${focus}`);
    if (command === 'send-keys' && keys.includes('ctrl+u')) boxes[focus] = '';
    if (command === 'send-keys' && keys.includes('ctrl+c') && open && focus === 'side') archiving = 'asked';
    if (command === 'send-keys' && keys.includes('right') && archiving === 'asked') archiving = 'archive';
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
  return { run, sent, toggles, boxes, stops, isOpen: () => open };
}

/**
 * @param {ReturnType<typeof splitCodex>} herdr
 * @param {'keys' | 'win32'} toggle
 */
const composerOf = (herdr, toggle) =>
  createComposer({
    readRecords: async () => [],
    herdr: herdr.run,
    codexSideToggle: toggle,
    codexSideOf: async (id) => (id === thread && herdr.isOpen() ? side : undefined),
    codexPlace: async (id) => (id === thread ? { found: 'pane', pane: 'w4:p1', working: false } : id === side ? { found: 'pane', pane: 'w4:p1', working: false, column: 'side' } : { found: 'none' }),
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
    kept((composer) => composer.answer(thread, [{ key: 'enter' }], '', async () => [])),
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
