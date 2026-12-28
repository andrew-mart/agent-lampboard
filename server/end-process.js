// @ts-check
// A process ended as its user would end it: asked to stop — SIGTERM, on which Claude Code ends itself; Windows ends it
// outright — then waited for until it is gone.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { isRecord } from '../public/model/narrow.js';

const execute = promisify(execFile);
/** PowerShell answers within a second, but on a busy computer it takes some ten to start. */
const powershellMs = 30_000;

/**
 * On Windows npm's launcher can be the foreground process of a native program. Closing just the
 * launcher leaves the program reading from the same terminal.
 * @param {number} pid
 * @param {string} program
 */
async function windowsProgram(pid, program) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return undefined;
  const query = `(Get-CimInstance Win32_Process -Filter "Name='${program}.exe' AND (ProcessId=${pid} OR ParentProcessId=${pid})" -ErrorAction Stop).ProcessId`;
  const result = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, timeout: powershellMs }).catch(() => undefined);
  const clients = result?.stdout.trim().split(/\s+/).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0) ?? [];
  if (clients.includes(pid)) return pid;
  return clients.length === 1 ? clients[0] : undefined;
}

/**
 * @param {number} foreground
 * @param {{ waitMs: number, stepMs: number }} pace — how long it is waited for at most, and how often it is looked at
 * @param {string} [program] - the native program to end where npm's launcher of it may be in front: codex
 * @returns {Promise<boolean>} — true once it is gone, one gone already too; false for one still there, or not ours
 */
export async function endProcess(foreground, { waitMs, stepMs }, program) {
  const pid = program !== undefined && process.platform === 'win32' ? await windowsProgram(foreground, program) : foreground;
  // no such program there: another one, or gone with the launcher ended before it
  if (pid === undefined) return !isRunning(foreground);
  try {
    process.kill(pid);
  } catch (error) {
    return isGone(error);
  }
  for (let waited = 0; waited < waitMs; waited += stepMs) {
    if (!isRunning(pid)) return true;
    await delay(stepMs);
  }
  return !isRunning(pid);
}

/** @param {number} pid */
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !isGone(error);
  }
}

/**
 * Whether a signal failed for the process being gone — rather than for its being another user's.
 * @param {unknown} error
 */
function isGone(error) {
  return isRecord(error) && error.code === 'ESRCH';
}
