import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempDir } from '../test-support/temp-dir.js';
import { findHerdr, foregroundPids, forkedFrom, movedTo, openedWith, paneIoOf, parseSavedHerdr, toTerminalInput, withPaste } from '../server/herdr.js';
import { openViewerState } from '../server/viewer-state.js';

// herdr tells its program and its socket in the environment of its panes. The shortcut in the Start menu starts the viewer
// outside them.
test('The viewer calls the herdr of the pane it is started in, else the one it was started in last, else the one on the PATH', async () => {
  const { savedHerdr } = openViewerState(tempDir('herdr-'));
  const pane = { HERDR_BIN_PATH: 'C:\\tools\\herdr\\herdr.exe', HERDR_SOCKET_PATH: 'C:\\Users\\dev\\.config\\herdr\\sessions\\main\\herdr.sock' };

  const found = [await findHerdr({}, savedHerdr), await findHerdr(pane, savedHerdr), await findHerdr({}, savedHerdr)];

  assert.deepEqual(found, [
    { bin: 'herdr', socketPath: undefined, source: 'path' },
    { bin: pane.HERDR_BIN_PATH, socketPath: pane.HERDR_SOCKET_PATH, source: 'env' },
    { bin: pane.HERDR_BIN_PATH, socketPath: pane.HERDR_SOCKET_PATH, source: 'saved' },
  ]);
});

test('parseSavedHerdr_Should_AcceptOnlyCompleteSettings', () => {
  assert.deepEqual(parseSavedHerdr({ binPath: 'D:\\h\\herdr.exe', socketPath: 'D:\\h\\herdr.sock' }), { binPath: 'D:\\h\\herdr.exe', socketPath: 'D:\\h\\herdr.sock' });
  assert.equal(parseSavedHerdr({ binPath: 'D:\\h\\herdr.exe' }), undefined);
  assert.equal(parseSavedHerdr(undefined), undefined);
});

test('toTerminalInput_Should_KeepLinesAsLineFeedsSoEnterDoesNotSubmitEarly', () => {
  assert.equal(toTerminalInput('first\r\nsecond\rthird\n\n'), 'first\nsecond\nthird');
  // Codex draws its box wrong around these, and takes the letter behind the last for a part of a key
  assert.equal(toTerminalInput('first\u2028second\u2029third\u0085and\u009bbed'), 'first\nsecond\nthird\nandbed');
});

// Copied from a log, a text may hold an Esc before its colours: in a terminal it is the key, and what follows could end a paste
test('A prompt has no characters that a terminal takes for keys', () => {
  assert.equal(toTerminalInput('see \u001b[31mthe beans\u001b[201~\u0003 \u007fin\ttwo rows'), 'see [31mthe beans[201~ in\ttwo rows');
});

test('foregroundPids_Should_ReadProcessesInPane', () => {
  const info = {
    id: 'cli:pane:process_info',
    result: {
      process_info: {
        foreground_process_group_id: 94168,
        foreground_processes: [{ argv0: 'claude.exe', name: 'claude.exe', pid: 94168 }],
        pane_id: 'w3D:p1',
        shell_pid: 81448,
      },
      type: 'pane_process_info',
    },
  };

  assert.deepEqual(foregroundPids(info), [94168]);
  assert.deepEqual(foregroundPids({ error: { code: 'protocol_mismatch' } }), []);
});

// A pane moved into a tab there is already has no new tab told with it. herdr may reply with an error, and another version of it with
// something else
test('What herdr opened, and where a pane of its went, is read off its replies, or is not known', () => {
  const opened = { id: 'cli:tab:create', result: { type: 'tab_created', tab: { tab_id: 'w2:t4', workspace_id: 'w2' }, root_pane: { pane_id: 'w2:p7', tab_id: 'w2:t4' } } };
  /** @param {unknown} tab */
  const moved = (tab) => ({ id: 'cli:pane:move', result: { type: 'pane_moved', move_result: { changed: true, created_tab: tab, pane: { pane_id: 'w3:p2', tab_id: 'w3:t2' } } } });

  assert.deepEqual([openedWith(opened), movedTo(moved({ tab_id: 'w3:t2' })), movedTo(moved(null))], [{ pane: 'w2:p7', tab: 'w2:t4' }, { pane: 'w3:p2', tab: 'w3:t2' }, { pane: 'w3:p2', tab: undefined }]);
  for (const odd of [undefined, 'moved', { error: { code: 'protocol_mismatch' } }, { result: null }, { result: { move_result: null, root_pane: 'w2:p7', tab: 4 } }, { result: { move_result: { pane: 'w3:p2', created_tab: 't2' } } }]) {
    assert.deepEqual([openedWith(odd), movedTo(odd)], Array(2).fill({ pane: undefined, tab: undefined }), JSON.stringify(odd));
  }
});

// A terminal through the herdr program: the screen with its colours, the keys as they are
test('paneIoOf_Should_ReadScreenWithColours_AndTypeKeys', async () => {
  /** @type {string[][]} */
  const calls = [];
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const run = async (args) => {
    calls.push([...args]);
    return { ok: true, json: undefined, text: args[1] === 'read' ? '$ ls' : '' };
  };
  const io = paneIoOf(run);

  assert.deepEqual([await io.read('w2:p2'), await io.type('w2:p2', 'ls\r')], [{ ok: true, text: '$ ls' }, { ok: true }]);
  assert.deepEqual(calls, [
    ['pane', 'read', 'w2:p2', '--source', 'visible', '--format', 'ansi'],
    ['pane', 'send-text', 'w2:p2', 'ls\r'],
  ]);
});

// The page tells "herdr is not running" from "this pane is closed"
test('paneIoOf_Should_TellHerdrMissing_FromPaneGone', async () => {
  const missing = paneIoOf(async () => ({ ok: false, error: 'spawn herdr ENOENT', missing: true }));
  const gone = paneIoOf(async () => ({ ok: false, error: 'pane not found', missing: false }));

  assert.deepEqual(
    [await missing.read('w2:p2'), await missing.type('w2:p2', 'x'), await gone.read('w2:p2'), await gone.type('w2:p2', 'x')],
    [{ ok: false, missing: true }, { ok: false, error: 'herdr-missing' }, { ok: false, missing: false }, { ok: false, error: 'gone' }],
  );
});

// A tab duplicated from the page runs Claude Code as `--resume <id> --fork-session`: the session it goes on from is read
// off the process's command line, as herdr tells it — none for a process that resumes without forking, or another one
test('forkedFrom_Should_ReadSessionProcessForkedFrom', () => {
  /** @param {readonly string[]} argv */
  const infoOf = (argv) => ({
    id: 'cli:pane:process_info',
    result: { process_info: { foreground_process_group_id: 135764, foreground_processes: [{ argv, argv0: 'claude.exe', name: 'claude.exe', pid: 135764 }], pane_id: 'w4B:pE', shell_pid: 131508 }, type: 'pane_process_info' },
  });
  const fork = infoOf(['claude.exe', '--dangerously-skip-permissions', '--resume', 'f791c874-a87b-4d29-bc69-06f248ac2bce', '--fork-session']);

  assert.deepEqual(
    [
      forkedFrom(fork, 135764),
      forkedFrom(infoOf(['claude.exe', '--resume', 'f791c874-a87b-4d29-bc69-06f248ac2bce']), 135764),
      forkedFrom(fork, 94168),
      forkedFrom({ error: { code: 'protocol_mismatch' } }, 135764),
    ],
    ['f791c874-a87b-4d29-bc69-06f248ac2bce', undefined, undefined, undefined],
  );
});

// herdr's program has no paste — only its socket has
test('A text to paste goes in by the program of herdr within the marks of a paste, every other command as it is', async () => {
  /** @type {string[][]} */
  const started = [];
  const run = withPaste(async (args) => {
    started.push([...args]);
    return { ok: true, json: undefined, text: '' };
  });

  await run(['pane', 'paste-text', 'w2:p1', 'Go on\nand cover it']);
  await run(['pane', 'send-text', 'w2:p1', 'ls']);
  await run(['pane', 'send-keys', 'w2:p1', 'enter']);

  assert.deepEqual(started, [
    ['pane', 'send-text', 'w2:p1', '\u001b[200~Go on\nand cover it\u001b[201~'],
    ['pane', 'send-text', 'w2:p1', 'ls'],
    ['pane', 'send-keys', 'w2:p1', 'enter'],
  ]);
});
