import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { endProcess } from '../server/end-process.js';

// A process running ends, and is waited for: told gone once it is; one gone already is gone too
test('endProcess_Should_EndRunningProcess_AndTellItGone', async () => {
  const running = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { stdio: 'ignore' });
  const exited = once(running, 'exit');
  const brief = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await once(brief, 'exit');
  assert.ok(running.pid !== undefined && brief.pid !== undefined);

  const ended = await endProcess(running.pid, { waitMs: 10_000, stepMs: 50 });
  const [code, signal] = await exited;

  assert.deepEqual({ ended, stopped: code !== 0 || signal !== null, goneAlready: await endProcess(brief.pid, { waitMs: 1_000, stepMs: 50 }) }, { ended: true, stopped: true, goneAlready: true });
});

test('A Windows Codex restart ends the client under its Node launcher and lets the launcher exit normally', { skip: process.platform !== 'win32' }, async (t) => {
  const client = join(tempDir('ccw-client-'), 'codex.exe');
  await copyFile(process.execPath, client);
  const launcher = spawn(process.execPath, ['-e', `
    const child = require('node:child_process').spawn(process.argv[1], ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore', windowsHide: true });
    console.log(child.pid);
    child.once('exit', () => process.exit(17));
  `, client], { windowsHide: true });
  const exited = once(launcher, 'exit');
  const [output] = await once(launcher.stdout, 'data');
  const pid = Number(output.toString());
  assert.ok(launcher.pid && pid > 0);
  t.after(() => {
    if (launcher.exitCode === 17) return;
    try { process.kill(pid); } catch { /* already gone */ }
    launcher.kill();
  });
  assert.ok(await endProcess(launcher.pid, { waitMs: 10000, stepMs: 50 }, 'codex'));
  assert.equal((await exited)[0], 17);
});
