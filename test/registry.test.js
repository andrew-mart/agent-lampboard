import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestRecords, runningRecords, startedSessions } from '../server/registry.js';

// Claude Code takes its record away when it ends; one ended with the computer, or killed, leaves it behind. A record
// counts while its process runs, and only if it started since the computer did: before that, its number may have gone
// to another process. One that does not tell when it started counts while a process of its number runs
test('runningRecords_Should_LeaveOutRecordsOfEndedProcesses_AndOfOnesStartedBeforeTheComputer', () => {
  const bootedAt = 1794888374000;
  /** @param {number} pid @param {number | undefined} startedAt */
  const record = (pid, startedAt) => ({ pid, sessionId: `9b1d2c30-5555-4666-8777-98889999${pid}`, cwd: '/home/ann/notes', ...(startedAt === undefined ? {} : { startedAt }), kind: 'interactive', status: 'idle', updatedAt: bootedAt + 9000 });
  const records = [record(1001, bootedAt + 1000), record(1002, bootedAt + 2000), record(1003, bootedAt - 60_000), record(1004, undefined)];

  assert.deepEqual(
    runningRecords(records, { alive: (pid) => pid !== 1002, bootedAt }).map((one) => (typeof one === 'object' && one !== null && 'pid' in one ? one.pid : undefined)),
    [1001, 1004],
  );
});

// ~/.claude/sessions/<pid>.json tells which sessions are open, in which folder, and since when. A session that a program drives
// (claude -p) is not among them
test('startedSessions_Should_GiveInteractiveSessionsOpen_InTheirFolders', () => {
  const records = [
    { pid: 3373897, sessionId: 'e4f79213-dcd2-4c6e-a3dc-084adb4e8756', cwd: '/home/ann/notes', startedAt: 1792412768319, kind: 'interactive', status: 'idle', updatedAt: 1792412964166 },
    { pid: 3373900, sessionId: '9b1d2c30-5555-4666-8777-988899990000', cwd: '/home/ann/notes', startedAt: 1792412768400, kind: 'sdk', status: 'busy', updatedAt: 1792412964200 },
    // this process went over to its session from another one (/resume)
    { pid: 3373911, sessionId: '5f0c2b7e-1111-4222-8333-944455556666', cwd: '/home/ann/shop', startedAt: 1792412768500, sessionSince: 1792412799000, kind: 'interactive', status: 'idle', updatedAt: 1792412964300 },
  ];

  assert.deepEqual(startedSessions(records), [
    { id: 'e4f79213-dcd2-4c6e-a3dc-084adb4e8756', cwd: '/home/ann/notes', startedAt: 1792412768319, agent: 'claude' },
    { id: '5f0c2b7e-1111-4222-8333-944455556666', cwd: '/home/ann/shop', startedAt: 1792412799000, agent: 'claude' },
  ]);
});

// A session Claude Code moved to the background may be resumed elsewhere: its record is the one of the process that shows it,
// though the other one writes its own on
test('latestRecords_Should_TellTheProcessThatShowsTheSession_NotTheOneThatMovedItToTheBackground', () => {
  const session = { sessionId: 'e4f79213-dcd2-4c6e-a3dc-084adb4e8756', kind: 'interactive', status: 'idle' };
  const [parked, resumed] = [{ ...session, pid: 1001, updatedAt: 30, parkedJobId: '7e46db4b' }, { ...session, pid: 1002, updatedAt: 20 }];

  assert.deepEqual([[parked, resumed], [resumed, parked]].map((records) => latestRecords(records).get(session.sessionId)?.pid), [1002, 1002]);
});
