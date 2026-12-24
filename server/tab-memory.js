// @ts-check
// How much memory the processes of each herdr tab hold, for the open tabs summed up: its panes' shells and all that runs
// under them — an agent and the servers it started. On Windows what a process has for itself alone, in memory or paged
// out — what closing the tab gives back; on Linux what it holds in memory; elsewhere it is not told.
import { readdir, readFile } from 'node:fs/promises';
import { shellPid, succeeded } from './herdr.js';
import { powershell } from './processes.js';

/**
 * @typedef {{ pid: number, parent: number, startedAt: number, memory: number }} TreeProcess — startedAt: in the
 *   system's own count, to tell the earlier of two; memory: bytes
 * @typedef {{ id: string, panes: readonly string[] }} TabPanes — a tab and its panes' ids
 * @typedef {(tabs: readonly TabPanes[]) => Promise<Record<string, number>>} ReadTabMemory — bytes by the tab's id: a tab
 *   whose processes are not known left out
 */

/** Linux tells a process's memory in pages of 4 KB. */
const linuxPageBytes = 4096;
/** Windows' processes a line each: number, parent, when started, bytes of its own (PrivatePageCount is in bytes). */
const windowsScript = 'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,PrivatePageCount | ForEach-Object { $at = if ($_.CreationDate) { $_.CreationDate.Ticks } else { 0 }; "$($_.ProcessId) $($_.ParentProcessId) $at $($_.PrivatePageCount)" }';

/**
 * @param {{ herdr: import('./composer.js').RunHerdr, sample: () => Promise<readonly TreeProcess[]> }} parts — sample: the
 *   computer's processes now, none where they are not told
 * @returns {ReadTabMemory}
 */
export function createTabMemory({ herdr, sample }) {
  /** @param {string} pane */
  const shellOf = async (pane) => {
    const info = await herdr(['pane', 'process-info', '--pane', pane]);
    return succeeded(info) ? shellPid(info.json) : undefined;
  };
  return async (tabs) => {
    const processes = await sample();
    if (processes.length === 0) return {};
    const memoryUnder = treeMemory(processes);
    /** @type {Record<string, number>} */
    const held = {};
    // one pane after another: herdr answers each at once, and is not asked fifty things together
    for (const { id, panes } of tabs) {
      for (const pane of panes) {
        const shell = await shellOf(pane);
        const memory = shell === undefined ? undefined : memoryUnder(shell);
        if (memory !== undefined) held[id] = (held[id] ?? 0) + memory;
      }
    }
    return held;
  };
}

/**
 * The memory a process and all under it hold. A process keeps its parent's number once the parent is gone, and Windows
 * gives the number to another: one started before its parent is no child of it.
 * @param {readonly TreeProcess[]} processes
 * @returns {(pid: number) => number | undefined} — none for a process not among them
 */
function treeMemory(processes) {
  const byPid = new Map(processes.map((process) => [process.pid, process]));
  /** @type {Map<number, TreeProcess[]>} */
  const children = new Map();
  for (const process of processes) {
    const parent = byPid.get(process.parent);
    if (parent === undefined || parent === process || parent.startedAt > process.startedAt) continue;
    children.set(parent.pid, [...(children.get(parent.pid) ?? []), process]);
  }
  /** @param {TreeProcess} process @returns {number} */
  const under = (process) => (children.get(process.pid) ?? []).reduce((sum, child) => sum + under(child), process.memory);
  return (pid) => {
    const process = byPid.get(pid);
    return process === undefined ? undefined : under(process);
  };
}

/** This computer's tabs' memory. @param {import('./composer.js').RunHerdr} herdr */
export function createLocalTabMemory(herdr) {
  const platform = process.platform;
  return createTabMemory({ herdr, sample: platform === 'win32' ? async () => parseWindowsProcesses(await powershell(windowsScript)) : platform === 'linux' ? sampleLinux : async () => [] });
}

/**
 * @param {string} text — a line a process: number, parent, when started, bytes
 * @returns {TreeProcess[]} — a line of another shape left out
 */
export function parseWindowsProcesses(text) {
  return text.split(/\r?\n/).flatMap((line) => {
    const told = /^(\d+) (\d+) (\d+) (\d+)$/.exec(line.trim());
    return told === null ? [] : [{ pid: Number(told[1]), parent: Number(told[2]), startedAt: Number(told[3]), memory: Number(told[4]) }];
  });
}

/**
 * A Linux process as /proc/<pid>/stat tells it: its name in brackets — brackets and spaces may be in it, so the fields
 * are counted from the last closing one — its parent (field 4), when it started (22), its memory in pages (24).
 * @param {string} line
 * @returns {TreeProcess | undefined} — none for a line that is not that
 */
export function parseProcTree(line) {
  const closed = line.lastIndexOf(') ');
  const fields = line.slice(closed + 2).split(' ');
  const [pid, parent, startedAt, pages] = [line.slice(0, line.indexOf(' (')), fields[1], fields[19], fields[21]].map(Number);
  if (closed < 0 || pid === undefined || parent === undefined || startedAt === undefined || pages === undefined || ![pid, parent, startedAt, pages].every(Number.isFinite)) return undefined;
  return { pid, parent, startedAt, memory: pages * linuxPageBytes };
}

/** @returns {Promise<TreeProcess[]>} */
async function sampleLinux() {
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name));
  // a process may end between the list and its file: it is left out
  const lines = await Promise.all(pids.map((pid) => readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '')));
  return lines.flatMap((line) => parseProcTree(line) ?? []);
}
