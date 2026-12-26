import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComposer } from '../server/composer.js';
import { choiceDialog } from '../server/dialog.js';
import { dialogPrint } from '../public/model/dialog.js';

const sessionId = '7d4e1b20-2222-4333-8444-955566667777';
const record = { pid: 94168, sessionId, kind: 'interactive', status: 'busy', updatedAt: 1791541557691 };

/**
 * A fake herdr: two panes with Claude, the target one is w3D:p1 with process 94168. Records every call.
 * fail — herdr is installed but does not answer; missing — herdr is not installed at all; screens — what the pane
 * shows, one per read, the last one stays; runsIn — the pane process 94168 runs in now.
 * @param {{ fail?: boolean, missing?: boolean, screens?: readonly string[], runsIn?: () => string }} [options]
 */
function fakeHerdr({ fail = false, missing = false, screens = [''], runsIn = () => 'w3D:p1' } = {}) {
  let reads = 0;
  /** @type {string[][]} */
  const calls = [];
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    calls.push([...args]);
    if (missing) return { ok: false, error: 'spawn herdr ENOENT', missing: true };
    if (fail) return { ok: false, error: 'no herdr server is running', missing: false };
    const [, command, , pane] = args;
    if (command === 'list') return { ok: true, json: { result: { panes: [{ agent: 'claude', pane_id: 'w2:p1' }, { agent: 'claude', pane_id: 'w3D:p1' }] } }, text: '' };
    if (command === 'read') return { ok: true, json: undefined, text: screens[Math.min(reads++, screens.length - 1)] ?? '' };
    if (command === 'process-info') return { ok: true, json: { result: { process_info: { foreground_processes: [{ pid: pane === runsIn() ? 94168 : 555 }] } } }, text: '' };
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };
  return { run, calls };
}

/** @param {readonly unknown[]} records @param {ReturnType<typeof fakeHerdr>} herdr */
const composerOf = (records, herdr) => createComposer({ readRecords: async () => records, herdr: herdr.run, codexPlace: async () => ({ found: 'none' }) });

/**
 * Claude Code at work in pane w3D:p1: a message entered goes into its queue; its empty box tells so, dim — under the
 * cursor, its first letter in reverse video, as a live Claude Code draws it; ↑ on the empty box puts the queue into it, a
 * line each, and a backspace takes a character off it. A run of backspaces is told as one.
 * @param {{ said?: string, hint?: 'dim' | 'under-cursor' }} [options] a line of the conversation over the box, and how the
 *   box's hint is drawn
 */
function queueingClaude({ said = '● Working on it', hint = 'dim' } = {}) {
  let box = '';
  let queue = /** @type {string[]} */ ([]);
  /** @type {string[]} */
  const pressed = [];
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [, command, , pane] = args;
    const keys = args.slice(3);
    if (command === 'list') return { ok: true, json: { result: { panes: [{ agent: 'claude', pane_id: 'w3D:p1' }] } }, text: '' };
    if (command === 'process-info') return { ok: true, json: { result: { process_info: { foreground_processes: [{ pid: pane === 'w3D:p1' ? 94168 : 555 }] } } }, text: '' };
    if (command === 'read') {
      const lines = box.split('\n');
      const drawn = hint === 'dim' ? '\u001b[2mPress up to edit queued messages\u001b[22m' : '\u001b[0m\u001b[7mP\u001b[0m\u001b[2mress up to edit queued messages\u001b[0m';
      const boxLines = box === '' && queue.length > 0 ? [`❯ ${drawn}`] : lines.map((line, at) => (at === 0 ? `❯ ${line}` : `  ${line}`));
      return { ok: true, json: undefined, text: [said, '✶ Brewing…', '────────', ...boxLines, '────────', '  ⏵⏵ bypass permissions on'].join('\n') };
    }
    if (command === 'send-text' && keys[0] !== undefined) box += keys[0];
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

test('Opening the Claude model picker respects CLI drafts, queued prompts and an existing picker', async () => {
  const prompt = (/** @type {string} */ text) => ['────────', '❯ ' + text, '────────', '  ? for shortcuts'].join('\n');
  const menu = ['  Select model', '❯ 1. Sonnet ✔', '  2. Opus', '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'].join('\n');
  const draft = fakeHerdr({ screens: [prompt('Already typing')] });
  const queued = fakeHerdr({ screens: [prompt('Press up to edit queued messages')] });
  const open = fakeHerdr({ screens: [prompt(''), prompt('/model'), menu] });
  const terminal = composerOf([record], open);
  const keys = (/** @type {ReturnType<typeof fakeHerdr>} */ target) => target.calls.filter((args) => args[1]?.startsWith('send-')).map((args) => args.slice(3));

  assert.deepEqual(await composerOf([record], draft).send(sessionId, '/model'), { ok: false, error: 'box-not-empty' });
  assert.deepEqual(await composerOf([record], queued).send(sessionId, '/model'), { ok: false, error: 'box-not-empty' });
  assert.deepEqual([...keys(draft), ...keys(queued)], []);
  assert.equal((await terminal.send(sessionId, '/model')).ok, true);
  assert.equal((await terminal.send(sessionId, '/model')).ok, true);
  assert.deepEqual(keys(open), [['/model'], ['enter']]);
});

test('The Claude picker never presses the save key and verifies the highlighted model before applying', async () => {
  const menu = ['Select model', '❯ 1. Sonnet ✔', '  2. Opus', '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'].join('\n');
  const other = menu.replace('❯ 1.', '  1.').replace('  2. Opus', '❯ 2. Another model');
  const terminal = fakeHerdr({ screens: [menu, menu, other] });
  const composer = composerOf([record], terminal);
  const shown = shownOn(menu);
  assert.equal((await composer.answer(sessionId, [{ key: 'enter' }], shown, async () => [])).ok, false);
  assert.equal((await composer.answer(sessionId, [{ key: 'down' }, { key: 's' }], shown, async () => [])).ok, false);
  assert.deepEqual(terminal.calls.filter((args) => args[1] === 'send-keys').map((args) => args[3]), ['down']);
});

// An effort picked in Claude Code's model picker is gone to with ← or → one level at a time, each seen on the screen before
// the next key; then the session key, for this session alone. A level the screen does not come to is not applied
test('An effort is picked in the Claude picker level by level, for this session only', async () => {
  const at = (/** @type {string} */ level) => ['Select model', '❯ 1. Sonnet ✔', '  2. Opus', `  ◐ ${level} effort ←/→ to adjust`, '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'].join('\n');
  const pressed = (/** @type {ReturnType<typeof fakeHerdr>} */ terminal) => terminal.calls.filter((args) => args[1] === 'send-keys').map((args) => args[3]);
  const steps = /** @type {const} */ ([{ key: 'right' }, { key: 'right' }, { key: 's' }]);

  const takes = fakeHerdr({ screens: [at('Medium'), at('High'), at('xHigh')] });
  const taken = await composerOf([record], takes).answer(sessionId, steps, shownOn(at('Medium')), async () => []);
  const stays = fakeHerdr({ screens: [at('Medium'), at('High'), at('High')] });
  const refused = await composerOf([record], stays).answer(sessionId, steps, shownOn(at('Medium')), async () => []);

  assert.deepEqual([taken.ok, pressed(takes)], [true, ['right', 'right', 's']]);
  assert.deepEqual([refused.ok, pressed(stays)], [false, ['right', 'right']]);
});

test('Clearing CLI input never sends keys to a Claude side answer over the draft', async () => {
  const screen = ['────────', '❯ Keep this', '────────', '▔▔▔▔▔▔▔▔', '', '/btw Question', 'Answer', 'Esc to close'].join('\n');
  const terminal = fakeHerdr({ screens: [screen] });
  const result = await composerOf([record], terminal).clearInput(sessionId);
  assert.deepEqual(result, { ok: false, error: 'asking' });
  assert.equal(terminal.calls.some((args) => args[1] === 'send-keys'), false);
});

test('Clearing a Claude CLI draft does not treat the queued-message hint under the cursor as input', async () => {
  const terminal = queueingClaude({ hint: 'under-cursor' });
  const composer = composerOf([record], { run: terminal.run, calls: [] });
  await terminal.run(['pane', 'send-text', 'w3D:p1', 'Keep queued']);
  await terminal.run(['pane', 'send-keys', 'w3D:p1', 'enter']);
  const before = terminal.pressed.length;
  assert.deepEqual(await composer.clearInput(sessionId), { ok: true, cleared: false });
  assert.equal(terminal.pressed.length, before);
  await terminal.run(['pane', 'send-text', 'w3D:p1', 'Local draft\nSecond line']);
  assert.deepEqual(await composer.clearInput(sessionId), { ok: true, cleared: true });
  assert.deepEqual(terminal.left(), { box: '', queue: ['Keep queued'] });
});

// What waits in Claude Code's queue comes back out of its terminal for the page's box, as in agy's: ↑ on its empty box,
// then backspaces — the messages as the page sent them. Its queue is told by its empty box alone: the same words in the
// conversation over it mean nothing waits, and nothing is pressed

test('takeBackQueue_Should_TakeClaudeCodesQueuedMessagesOutOfItsTerminal', async () => {
  const sentFromPage = queueingClaude();
  const claude = composerOf([record], { run: sentFromPage.run, calls: [] });
  await claude.send(sessionId, 'Check the limits');
  await claude.send(sessionId, 'and the retries');
  const pressedBefore = sentFromPage.pressed.length;
  const tookBack = await claude.takeBackQueue(sessionId);
  const talkedOf = queueingClaude({ said: '● Press up to edit queued messages — Claude Code says so while messages wait' });
  const tookNothing = await composerOf([record], { run: talkedOf.run, calls: [] }).takeBackQueue(sessionId);
  const cursor = queueingClaude({ hint: 'under-cursor' });
  const cursorClaude = composerOf([record], { run: cursor.run, calls: [] });
  await cursorClaude.send(sessionId, 'Check the limits');
  const tookUnderCursor = await cursorClaude.takeBackQueue(sessionId);

  assert.deepEqual(
    { tookBack, pressed: sentFromPage.pressed.slice(pressedBefore), left: sentFromPage.left(), tookNothing, pressedForNothing: talkedOf.pressed, tookUnderCursor, leftUnderCursor: cursor.left() },
    { tookBack: { ok: true, text: 'Check the limits\n\nand the retries' }, pressed: ['up', 'backspaces'], left: { box: '', queue: [] }, tookNothing: { ok: false, error: 'empty' }, pressedForNothing: [], tookUnderCursor: { ok: true, text: 'Check the limits' }, leftUnderCursor: { box: '', queue: [] } },
  );
});

test('liveState_Should_FindPaneWhereSessionRuns', async () => {
  const herdr = fakeHerdr();

  assert.deepEqual(await composerOf([record], herdr).liveState(sessionId), { state: 'live', status: 'busy', pane: 'w3D:p1', dialog: undefined, queued: [] });
});

test('liveState_Should_ReportHerdrNotInstalledWhetherSessionRunsOrNot', async () => {
  const herdr = fakeHerdr({ missing: true });

  assert.deepEqual(await composerOf([record], herdr).liveState(sessionId), { state: 'herdr-missing' });
  assert.deepEqual(await composerOf([], herdr).liveState(sessionId), { state: 'herdr-missing' });
  assert.deepEqual(await composerOf([record], herdr).send(sessionId, 'some text'), { ok: false, error: 'herdr-missing' });
});

test('send_Should_TypeTextIntoSessionPaneAndPressEnter', async () => {
  const herdr = fakeHerdr();

  const outcome = await composerOf([record], herdr).send(sessionId, 'first\r\nsecond\n');

  assert.deepEqual(outcome, { ok: true, pane: 'w3D:p1' });
  assert.deepEqual(herdr.calls.filter(([, command]) => command === 'send-text' || command === 'send-keys'), [
    ['pane', 'send-text', 'w3D:p1', 'first\nsecond'],
    ['pane', 'send-keys', 'w3D:p1', 'enter'],
  ]);
});

// A long text comes into Claude Code as a paste, and an Enter that comes while it is still being pasted joins it as a
// line break — nothing is sent. Enter waits until the prompt box shows the text
test('send_Should_PressEnter_OnceTextHasLandedInPromptBox', async () => {
  const box = (/** @type {string} */ text) => ['● Done.', '────────', `❯ ${text}`, '────────'].join('\n');
  // the box before typing, as it is typed into, and with the paste in it
  const herdr = fakeHerdr({ screens: [box(''), box(''), box('[Pasted text #1 +40 lines]'), box('')] });
  const long = Array.from({ length: 40 }, (_, line) => `line ${line} of a long text`).join('\n');

  await composerOf([record], herdr).send(sessionId, long);

  const commands = herdr.calls.map(([, command]) => command);
  // the box looked at once more after Enter: it let the prompt go
  assert.deepEqual(commands.slice(commands.indexOf('send-text')), ['send-text', 'read', 'read', 'send-keys', 'read']);
});

// Claude Code's send-now key (Ctrl+X Ctrl+S, the spelling of Ctrl+Enter every terminal passes on) sends what waits in
// its queue at once, the box's text with it: the text goes into the box without Enter, which would only queue it; with no
// text the queue goes alone
test('sendNow_Should_TypeTextAndPressSendNowKey', async () => {
  const herdr = fakeHerdr();
  const composer = composerOf([record], herdr);

  const outcomes = [await composer.sendNow(sessionId, 'stop and check the logs'), await composer.sendNow(sessionId, '  ')];

  assert.deepEqual(outcomes, [{ ok: true, pane: 'w3D:p1' }, { ok: true, pane: 'w3D:p1' }]);
  assert.deepEqual(herdr.calls.filter((call) => call[1] === 'send-text' || call[1] === 'send-keys'), [
    ['pane', 'send-text', 'w3D:p1', 'stop and check the logs'],
    ['pane', 'send-keys', 'w3D:p1', 'ctrl+x'],
    ['pane', 'send-keys', 'w3D:p1', 'ctrl+s'],
    ['pane', 'send-keys', 'w3D:p1', 'ctrl+x'],
    ['pane', 'send-keys', 'w3D:p1', 'ctrl+s'],
  ]);
});

test('send_Should_RefuseEmptyTextAndOfflineSessionWithoutTouchingTerminal', async () => {
  const herdr = fakeHerdr();

  assert.deepEqual(await composerOf([record], herdr).send(sessionId, '  \n '), { ok: false, error: 'empty' });
  assert.deepEqual(await composerOf([], herdr).send(sessionId, 'some text'), { ok: false, error: 'offline' });
  assert.deepEqual(herdr.calls.filter((call) => call[1] === 'send-text' || call[1] === 'send-keys'), []);
});

test('interrupt_Should_PressEscapeInSessionPane', async () => {
  const herdr = fakeHerdr();

  assert.deepEqual(await composerOf([record], herdr).interrupt(sessionId), { ok: true, pane: 'w3D:p1', prompt: undefined });
  assert.deepEqual(herdr.calls.at(-1), ['pane', 'send-keys', 'w3D:p1', 'esc']);
});

test('interrupt_Should_GiveBackPromptThePageSentExactlyWhenClaudeHadNotStartedOnIt', async () => {
  const box = (/** @type {string} */ text) => `● Earlier answer\n────────\n❯ ${text}\n────────\n  ⏵⏵ auto mode on`;
  const sent = box('Explain the failing\n  test in detail');
  // the box before typing; the send waits for its text in it, and for the box to let it go after Enter; then the box
  // before Esc, the prompt given back into it, the box cleared
  const herdr = fakeHerdr({ screens: [box(''), sent, box(''), box(''), sent, box('')] });
  const composer = composerOf([record], herdr);
  await composer.send(sessionId, 'Explain the failing\ntest in detail');

  assert.deepEqual(await composer.interrupt(sessionId), { ok: true, pane: 'w3D:p1', prompt: 'Explain the failing\ntest in detail' });
});

test('liveState_Should_SearchPanesOnlyOnceForRunningProcess', async () => {
  const herdr = fakeHerdr();
  const composer = composerOf([record], herdr);

  await composer.liveState(sessionId);
  await composer.liveState(sessionId);

  assert.equal(herdr.calls.filter((call) => call[1] === 'process-info').length, 2, 'two panes with Claude — one request for each, and only the first time');
});

// A process's number goes to another once it is gone: a session of a new process under an old one's number is looked for
// anew — its prompt goes to its own pane, not to the one the old process ran in
test('send_Should_FindPaneAnew_When_ProcessNumberIsTakenByAnotherClaude', async () => {
  let runsIn = 'w3D:p1';
  let records = [{ ...record, startedAt: 1000 }];
  const herdr = fakeHerdr({ runsIn: () => runsIn });
  const composer = createComposer({ readRecords: async () => records, herdr: herdr.run, codexPlace: async () => ({ found: 'none' }) });
  const later = '9b1c2d30-1111-4222-8333-944455556666';

  const first = await composer.send(sessionId, 'one');
  runsIn = 'w2:p1';
  records = [{ ...record, sessionId: later, startedAt: 2000 }];
  const second = await composer.send(later, 'two');

  assert.deepEqual([first, second], [{ ok: true, pane: 'w3D:p1' }, { ok: true, pane: 'w2:p1' }]);
});

test('liveState_Should_ExplainWhySessionCannotReceiveText', async () => {
  const elsewhere = { ...record, pid: 777 };

  assert.deepEqual(await composerOf([], fakeHerdr()).liveState(sessionId), { state: 'offline' });
  assert.deepEqual(await composerOf([elsewhere], fakeHerdr()).liveState(sessionId), { state: 'outside-herdr', status: 'busy' });
  assert.deepEqual(await composerOf([record], fakeHerdr({ fail: true })).liveState(sessionId), { state: 'no-herdr', status: 'busy' });
});

test('liveState_Should_TreatHerdrErrorReplyAsUnavailable', async () => {
  // This is how herdr replies when the client is older than the running server.
  /** @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const mismatch = async () => ({ ok: true, json: { id: 'cli:pane:list', error: { code: 'protocol_mismatch', message: 'upgrade the Herdr client' } }, text: '' });
  const composer = createComposer({ readRecords: async () => [record], herdr: mismatch, codexPlace: async () => ({ found: 'none' }) });

  assert.deepEqual(await composer.liveState(sessionId), { state: 'no-herdr', status: 'busy' });
});

test('rewind_Should_TouchTerminalOnlyWhileClaudeWaitsForInput', async () => {
  const request = { stepsUp: 1, prompt: 'Now test it', sentAt: undefined, action: /** @type {const} */ ('conversation') };
  const busy = fakeHerdr();
  const offline = fakeHerdr();

  assert.deepEqual(await composerOf([record], busy).rewind(sessionId, request), { ok: false, error: 'busy' });
  assert.deepEqual(await composerOf([], offline).rewind(sessionId, request), { ok: false, error: 'offline' });
  assert.deepEqual([...busy.calls, ...offline.calls].filter(([, command]) => command === 'send-keys' || command === 'send-text'), []);
});

/**
 * herdr in front of Claude Code with /btw: the session's pane shows the prompt box, or after Enter on "/btw …" the side
 * panel with its answer, until Esc closes it. Records every call.
 * @param {string} answer
 * @param {string} [suggested] - a reply Claude Code suggests in its empty box: dim when read in ansi, read as text it
 *   looks typed
 * @param {string} [open] - a side question whose panel is open already, asked before
 */
function sidePanelHerdr(answer, suggested = '', open = undefined) {
  const herdr = fakeHerdr();
  let box = '';
  /** @type {string | undefined} */
  let asked = open;
  /** @param {'ansi' | 'text'} format */
  const shownInBox = (format) => (box !== '' || suggested === '' ? box : format === 'ansi' ? `\u001b[2m${suggested}\u001b[0m` : suggested);
  const screen = (/** @type {'ansi' | 'text'} */ format) =>
    asked === undefined
      ? ['● Done.', '────────', `❯ ${shownInBox(format)}`, '────────'].join('\n')
      : ['● Done.', '▔'.repeat(20), `    /btw ${asked}`, `      ${answer}`, '    ↑/↓ to scroll · c to copy · f to fork · Esc to close'].join('\n');
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    const [, command, , ...rest] = args;
    if (command === 'read') {
      herdr.calls.push([...args]);
      return { ok: true, json: undefined, text: screen(args.includes('ansi') ? 'ansi' : 'text') };
    }
    if (command === 'send-text') box += rest.join('');
    for (const key of command === 'send-keys' ? rest : []) {
      if (key === 'enter' && box.startsWith('/btw ')) asked = box.slice('/btw '.length);
      if (key === 'enter') box = '';
      if (key === 'esc') asked = undefined;
    }
    return herdr.run(args);
  };
  return { run, calls: herdr.calls };
}

/** What was typed into the pane: text and keys, in order. @param {readonly string[][]} calls */
const typedInto = (calls) => calls.filter(([, command]) => command === 'send-text' || command === 'send-keys').flatMap(([, , , ...typed]) => typed);

// A side question goes to the session's own terminal as /btw, and its answer comes back from the side panel
test('btw_Should_AskInSessionPane_And_GiveAnswerFromSidePanel', async () => {
  const herdr = sidePanelHerdr('The limit is in src/config.ts.');

  const outcome = await composerOf([record], herdr).btw(sessionId, 'where is the retry limit?');

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: true, answer: 'The limit is in src/config.ts.' }, typed: ['/btw where is the retry limit?', 'enter', 'down', 'esc'] });
});

// An empty box showing a reply Claude Code suggests — dim, Tab takes it — is empty: the side question goes, the
// suggestion giving way to it as to anything typed
test('btw_Should_Ask_When_BoxShowsOnlyClaudeCodesSuggestion', async () => {
  const herdr = sidePanelHerdr('The limit is in src/config.ts.', 'да, запускай тесты');

  const outcome = await composerOf([record], herdr).btw(sessionId, 'where is the retry limit?');

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: true, answer: 'The limit is in src/config.ts.' }, typed: ['/btw where is the retry limit?', 'enter', 'down', 'esc'] });
});

// The page lost its request while Claude answered and asks again: the question still answered here is joined — asked
// once, its one answer given to both
test('resumeBtw_Should_JoinQuestionStillAnswered', async () => {
  const herdr = sidePanelHerdr('The limit is in src/config.ts.');
  const composer = composerOf([record], herdr);

  const outcomes = await Promise.all([composer.btw(sessionId, 'where is the retry limit?'), composer.resumeBtw(sessionId, 'where is the retry limit?')]);

  assert.deepEqual({ outcomes, typed: typedInto(herdr.calls) }, { outcomes: [{ ok: true, answer: 'The limit is in src/config.ts.' }, { ok: true, answer: 'The limit is in src/config.ts.' }], typed: ['/btw where is the retry limit?', 'enter', 'down', 'esc'] });
});

// The viewer restarted while Claude answered: asked again, the answer is read off the panel still open for the question,
// nothing typed — none open for it, it says so
test('resumeBtw_Should_ReadPanelStillOpen_When_ViewerRestartedMeanwhile', async () => {
  const open = sidePanelHerdr('The limit is in src/config.ts.', '', 'where is the retry limit?');
  const closed = sidePanelHerdr('The limit is in src/config.ts.');

  const outcomes = [await composerOf([record], open).resumeBtw(sessionId, 'where is the retry limit?'), await composerOf([record], closed).resumeBtw(sessionId, 'where is the retry limit?')];

  assert.deepEqual({ outcomes, typed: [typedInto(open.calls), typedInto(closed.calls)] }, { outcomes: [{ ok: true, answer: 'The limit is in src/config.ts.' }, { ok: false, error: 'panel-closed' }], typed: [['down', 'esc'], []] });
});

// A side panel left open in the terminal — a side question the page gave up on, an answer read there — covers the box and
// would take the prompt's keys as its own: it is closed first, then the prompt typed
test('send_Should_CloseSidePanelLeftOpen_ThenType', async () => {
  const herdr = sidePanelHerdr('The limit is in src/config.ts.', '', 'where is the retry limit?');

  const outcome = await composerOf([record], herdr).send(sessionId, 'fix the flaky test');

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: true, pane: 'w3D:p1' }, typed: ['esc', 'fix the flaky test', 'enter'] });
});

// Claude Code may take an Enter that comes right after a long paste for none: the prompt stays in its box. Enter is
// pressed again until the box lets the prompt go — sent, or queued
test('send_Should_PressEnterAgain_When_ClaudeCodeLeftPromptInItsBox', async () => {
  const box = (/** @type {string} */ typed) => ['● Done.', '────────', `❯ ${typed}`, '────────'].join('\n');
  const typed = 'nothing extra in the porridge, it seems';
  // the box before typing, with the text; after the first Enter still with it, after the second empty
  const herdr = fakeHerdr({ screens: [box(''), box(typed), ...Array.from({ length: 8 }, () => box(typed)), box('')] });

  const outcome = await composerOf([record], herdr).send(sessionId, typed);

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: true, pane: 'w3D:p1' }, typed: [typed, 'enter', 'enter'] });
});

// The prompt still in the box after Enter thrice: the page is told it was not sent — the terminal holds it — to keep it
test('send_Should_RefuseAsNotSent_When_PromptStaysInBoxAfterEnters', async () => {
  const box = (/** @type {string} */ typed) => ['● Done.', '────────', `❯ ${typed}`, '────────'].join('\n');
  const herdr = fakeHerdr({ screens: [box(''), box('fix the flaky test')] });

  const outcome = await composerOf([record], herdr).send(sessionId, 'fix the flaky test');

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: false, error: 'not-sent' }, typed: ['fix the flaky test', 'enter', 'enter', 'enter'] });
});

// A Claude Code slow to draw — its computer short of memory — shows the text typed only seconds later, its box standing
// still meanwhile: the wait goes on, and the prompt is sent once it shows
test('send_Should_WaitForSlowBox_ToShowTextTyped_ThenSend', async () => {
  const box = (/** @type {string} */ typed) => ['● Done.', '────────', `❯ ${typed}`, '────────'].join('\n');
  const typed = 'fix the flaky test';
  const herdr = fakeHerdr({ screens: [box(''), ...Array.from({ length: 25 }, () => box('')), box(typed), box('')] });

  const outcome = await composerOf([record], herdr).send(sessionId, typed);

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: true, pane: 'w3D:p1' }, typed: [typed, 'enter'] });
});

// The box in view, and the text typed never shows in it — something on the screen took the keys, a dialog over the box:
// Enter is not pressed, and the page is told the prompt was not typed, to keep it
test('send_Should_NotPressEnter_When_TextNeverShowsInBox', async () => {
  const box = ['● Done.', '────────', '❯ ', '────────'].join('\n');
  const herdr = fakeHerdr({ screens: [box] });

  const outcome = await composerOf([record], herdr).send(sessionId, 'fix the flaky test');

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: false, error: 'not-typed' }, typed: ['fix the flaky test'] });
});

// The keys of a prompt typed into an open side panel would be the panel's own (f forks, c copies): the prompt waits
test('send_Should_WaitUntilSidePanelIsClosed', async () => {
  const herdr = sidePanelHerdr('The limit is in src/config.ts.');
  const composer = composerOf([record], herdr);

  await Promise.all([composer.btw(sessionId, 'where is the retry limit?'), composer.send(sessionId, 'fix the flaky test')]);

  assert.deepEqual(typedInto(herdr.calls), ['/btw where is the retry limit?', 'enter', 'down', 'esc', 'fix the flaky test', 'enter']);
});

// Claude Code asking — its AskUserQuestion dialog in the session's pane — is part of what the page learns about it
test('liveState_Should_TellChoiceClaudeCodeWaitsFor', async () => {
  const asking = ['● Let me ask.', '─'.repeat(40), 'Which colour do you prefer?', '❯ 1. Red', '  2. Green', '', 'Enter to select · ↑/↓ to navigate · Esc to cancel'].join('\n');
  const herdr = fakeHerdr({ screens: [asking] });

  const live = await composerOf([record], herdr).liveState(sessionId);

  assert.deepEqual(live, {
    state: 'live',
    status: 'busy',
    pane: 'w3D:p1',
    dialog: {
      lines: ['Which colour do you prefer?'],
      options: [
        { key: '1', label: 'Red', detail: undefined, checked: undefined, current: true },
        { key: '2', label: 'Green', detail: undefined, checked: undefined, current: false },
      ],
      tabs: false,
      previews: false,
    },
    queued: [],
  });
});

/**
 * The options the page showed for a screen, as it sends them with its answer.
 * @param {string} screen
 */
const shownOn = (screen) => {
  const dialog = choiceDialog(screen);
  if (dialog === undefined) throw new Error('no dialog on the screen');
  return dialogPrint(dialog);
};

/** Claude Code's AskUserQuestion dialog in the session's pane. */
const askingScreen = ['● Let me ask.', '─'.repeat(40), 'Which colour do you prefer?', '❯ 1. Red', '  2. Green', '  3. Type something.', '', 'Enter to select · ↑/↓ to navigate · Esc to cancel'].join('\n');

// An answer from the page is the keys and text the terminal would get: the digit of a choice, or "Type something",
// the words, Enter
test('answer_Should_TypeAnswerIntoDialog_StepByStep', async () => {
  const herdr = fakeHerdr({ screens: [askingScreen] });

  const outcome = await composerOf([record], herdr).answer(sessionId, [{ key: '3' }, { text: 'Purple' }, { key: 'enter' }], shownOn(askingScreen), async () => []);

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: true }, typed: ['3', 'Purple', 'enter'] });
});

/** Draws /rewind's confirmation of a message, as Claude Code 2.1.358 does. @param {readonly string[]} rows @param {string} age */
const confirmationOf = (rows, age) => [
  '● OK',
  '▔'.repeat(40),
  '  Rewind',
  '',
  '  Restore to the point before you sent this message:',
  '',
  ...rows.map((row) => `  │ ${row}`),
  `  │ (${age} ago)`,
  '',
  '  The conversation goes back to before this message.',
  '  The code will be unchanged.',
  '',
  '  ❯ 1. Restore conversation',
  '    2. Summarize from here',
  '    3. Summarize up to here',
  '    4. Never mind',
].join('\n');
const rewindConfirmation = confirmationOf(['Add a price filter to the list'], '3m');
/** Claude Code's prompt box holding this text. @param {string} text */
const boxHolding = (text) => ['● OK', '─'.repeat(40), `❯ ${text.replaceAll('\n', '\n  ')}`, '─'.repeat(40), '  ⏵⏵ auto mode on'].join('\n');

/**
 * Makes a message as /rewind lists it.
 * @param {string} prompt
 * @param {{ id?: string, minutesAgo?: number }} [sent]
 * @returns {import('../server/rewind.js').MenuMessage}
 */
const listed = (prompt, { id = `id of "${prompt}"`, minutesAgo } = {}) => ({ prompt, sentAt: minutesAgo === undefined ? undefined : Date.now() - minutesAgo * 60_000, rewind: { rewoundFrom: id, lastPrompt: 'the latest' } });

/**
 * Restores the conversation to before the message that the confirmation shows, and gives the outcome.
 * @param {string} confirmation
 * @param {readonly import('../server/rewind.js').MenuMessage[]} messages What the menu lists.
 * @param {string} box What Claude Code puts back into its box.
 */
const rewoundTo = (confirmation, messages, box) =>
  composerOf([record], fakeHerdr({ screens: [confirmation, boxHolding(box), boxHolding('')] })).answer(sessionId, [{ key: '1' }], shownOn(confirmation), async () => messages);

// The page answers the rewind's confirmation, and Claude Code puts the message back into its box. The message is taken out of
// that box and goes to the page's, whole as the transcript has it. The outcome tells what was rewound, so that the viewer
// can note it
test('answer_Should_TakeMessageTheRewindPutsBack_OutOfTerminalBoxForThePage', async () => {
  const herdr = fakeHerdr({ screens: [rewindConfirmation, boxHolding('Add a price filter to the list'), boxHolding('')] });

  const outcome = await composerOf([record], herdr).answer(sessionId, [{ key: '1' }], shownOn(rewindConfirmation), async () => [listed('Add a price filter to the list'), listed('Now sort it by date')]);

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: true, prompt: 'Add a price filter to the list', rewind: listed('Add a price filter to the list').rewind }, typed: ['1', 'esc', 'esc'] });
});

// The confirmation shows three rows of a message at most. A message of several short lines is known by them, and is not taken
// for an earlier one that they begin with
test('answer_Should_TellTheMessageOfSeveralShortLines_NotAnEarlierOneItBeginsWith', async () => {
  const [short, list] = ['Go on', 'Go on like this:\n- the tests first\n- then the fix\n- then the release'];
  const messages = [listed(short), listed('Tell me about the shop'), listed(list), listed('Publish it')];

  const outcome = await rewoundTo(confirmationOf(['Go on like this:', '- the tests first', '- then the fix…'], '3m'), messages, list);

  assert.deepEqual(outcome, { ok: true, prompt: list, rewind: listed(list).rewind });
});

// The same words may be sent twice. The confirmation tells how long ago the message was sent, so a later one is not taken for it
test('answer_Should_TellTheEarlierOfTwoMessagesOfTheSameWords_ByItsAge', async () => {
  const [first, second] = [listed('Go on', { id: 'first', minutesAgo: 20 }), listed('Go on', { id: 'second', minutesAgo: 5 })];

  const outcome = await rewoundTo(confirmationOf(['Go on'], '19m'), [first, listed('Show the result'), second], 'Go on');

  assert.deepEqual(outcome, { ok: true, prompt: 'Go on', rewind: first.rewind });
});

// A fork that is rewound before its first message gets a transcript of its own, and the message is not in it. So the message
// has to be looked up before the keys go
test('answer_Should_LookTheMessageUp_BeforeTheTerminalIsRewound', async () => {
  const herdr = fakeHerdr({ screens: [rewindConfirmation, boxHolding('Add a price filter to the list'), boxHolding('')] });
  const messages = async () => (typedInto(herdr.calls).length === 0 ? [listed('Add a price filter to the list')] : []);

  const outcome = await composerOf([record], herdr).answer(sessionId, [{ key: '1' }], shownOn(rewindConfirmation), messages);

  assert.equal(outcome.ok && outcome.prompt, 'Add a price filter to the list');
});

// A pasted message comes back as a mark of it, which does not tell that it is the message. Nothing is told of the rewind then, and
// the terminal's box is left as it is
test('answer_Should_TellNoMessage_When_TheBoxDoesNotHoldIt', async () => {
  const herdr = fakeHerdr({ screens: [rewindConfirmation, boxHolding('[Pasted text #2 +59 lines]')] });

  const outcome = await composerOf([record], herdr).answer(sessionId, [{ key: '1' }], shownOn(rewindConfirmation), async () => [listed('Add a price filter to the list')]);

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: true }, typed: ['1'] });
});

// "Summarize from here" puts the message back too, but the transcript tells of the summary by itself: no rewind is to be noted
test('answer_Should_TellNoRewind_When_TheMessageIsPutBackByASummary', async () => {
  const herdr = fakeHerdr({ screens: [rewindConfirmation, boxHolding('Add a price filter to the list'), boxHolding('')] });

  const outcome = await composerOf([record], herdr).answer(sessionId, [{ key: '2' }], shownOn(rewindConfirmation), async () => [listed('Add a price filter to the list')]);

  assert.deepEqual(outcome, { ok: true, prompt: 'Add a price filter to the list' });
});

// A summary up to the message puts nothing back: the terminal's box is left as it is
test('answer_Should_LeaveTerminalBoxAlone_When_RewindPutsNoMessageBack', async () => {
  const herdr = fakeHerdr({ screens: [rewindConfirmation, boxHolding('')] });

  const outcome = await composerOf([record], herdr).answer(sessionId, [{ key: '3' }], shownOn(rewindConfirmation), async () => [listed('Add a price filter to the list')]);

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: true }, typed: ['3'] });
});

// A card clicked again once its keys opened the next screen — /rewind's message opened, its confirmation shown — is
// answered nothing: the arrows and Enter of a message would pick one of the confirmation's actions
test('answer_Should_TypeNothing_When_TerminalShowsOtherOptionsThanThePageShowed', async () => {
  const herdr = fakeHerdr({ screens: [rewindConfirmation] });

  const outcome = await composerOf([record], herdr).answer(sessionId, [{ key: 'up' }, { key: 'up' }, { key: 'enter' }], shownOn(askingScreen), async () => []);

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: false, error: 'no-dialog' }, typed: [] });
});

// The dialog may be gone — answered in the terminal: then the digits would be typed into the prompt box as text
test('answer_Should_TypeNothing_When_NoDialogIsShown', async () => {
  const herdr = fakeHerdr({ screens: [['● Done.', '────────', '❯ ', '────────'].join('\n')] });

  const outcome = await composerOf([record], herdr).answer(sessionId, [{ key: '2' }], shownOn(askingScreen), async () => []);

  assert.deepEqual({ outcome, typed: typedInto(herdr.calls) }, { outcome: { ok: false, error: 'no-dialog' }, typed: [] });
});
