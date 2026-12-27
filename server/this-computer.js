// @ts-check
// The computer a viewer runs on, as the viewer asks it and acts on it: its processes, how busy it is, its file manager. A
// viewer of a made-up computer is given another of these (viewer.js).
import { uptime } from 'node:os';
import { agyProcessesAmong, processAlive } from './agy-live.js';
import { readAgyModelsOutput } from './agy-models.js';
import { lockHeld } from './codex-live.js';
import { endProcess } from './end-process.js';
import { openInFileManager } from './file-manager.js';
import { createLocalProcesses } from './processes.js';
import { createLocalSystemUsage } from './system-usage.js';
import { processTree } from './tab-memory.js';

/** @typedef {ReturnType<typeof thisComputer>} ThisComputer */

/** An agent is waited for this long to end before it is started again. */
const endPace = { waitMs: 10_000, stepMs: 100 };

export function thisComputer() {
  return {
    /** Whether a process of this number runs. */
    isAlive: processAlive,
    /** When the computer started, ms: a process's number goes to another one after that. */
    bootedAt: Date.now() - uptime() * 1000,
    /** Which of these processes are agy's. */
    agyAmong: agyProcessesAmong,
    /** What agy lists of the models there are, asked by the command that starts it. */
    agyModels: readAgyModelsOutput,
    /** Whether Codex holds on to this lock of its. */
    isLockHeld: lockHeld,
    /** @param {number} pid @param {string} [program] - the one to end, where a launcher of it may be in front (end-process.js) */
    endProcess: (pid, program) => endProcess(pid, endPace, program),
    /** Every process with the one that started it, and the memory it holds. */
    processTree,
    system: createLocalSystemUsage(),
    processes: createLocalProcesses(),
    openInFileManager,
  };
}
