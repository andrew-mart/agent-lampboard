import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTabMemory, parseProcTree, parseWindowsProcesses } from '../server/tab-memory.js';

const mb = 1024 * 1024;
/** @param {number} pid @param {number} parent @param {number} startedAt @param {number} memory — MB */
const process = (pid, parent, startedAt, memory) => ({ pid, parent, startedAt, memory: memory * mb });

/**
 * herdr with the shell of each pane, its pid by the pane's id; a pane not there is refused.
 * @param {Readonly<Record<string, number>>} shells
 * @returns {import('../server/composer.js').RunHerdr}
 */
const herdrWith = (shells) => async (args) => {
  const shell = shells[args.at(-1) ?? ''];
  return shell === undefined ? { ok: false, error: 'no such pane', missing: false } : { ok: true, text: '', json: { result: { process_info: { shell_pid: shell, foreground_processes: [] } } } };
};

// A tab holds what its panes' shells and everything started under them hold; Windows keeps the number of a parent long
// gone, which may be another process's now: one started before its "parent" is none of its children
test('A tab holds the memory of its shells and all that runs under them', async () => {
  const read = createTabMemory({
    herdr: herdrWith({ 'w1:p1': 10, 'w1:p2': 20, 'w1:p3': 30, 'w1:p4': 99 }),
    sample: async () => [process(10, 1, 100, 50), process(11, 10, 110, 700), process(12, 11, 120, 200), process(13, 10, 40, 5000), process(20, 1, 100, 30), process(30, 1, 100, 20), process(77, 1, 100, 900)],
  });

  assert.deepEqual(
    await read([{ id: 'agent', panes: ['w1:p1'] }, { id: 'split', panes: ['w1:p2', 'w1:p3'] }, { id: 'shell not among the processes', panes: ['w1:p4'] }, { id: 'pane gone', panes: ['w1:p9'] }]),
    { agent: 950 * mb, split: 50 * mb },
  );
});

test('Without a list of processes herdr is asked nothing', async () => {
  let asked = 0;
  const read = createTabMemory({ herdr: async () => { asked++; return { ok: false, error: '', missing: true }; }, sample: async () => [] });
  assert.deepEqual([await read([{ id: 'agent', panes: ['w1:p1'] }]), asked], [{}, 0]);
});

test('The processes are read as Windows and Linux tell them, a line of another shape left out', () => {
  assert.deepEqual(parseWindowsProcesses('10 1 638000 52428800\r\n11 10 0 1048576\r\nWARNING: slow\r\n'), [process(10, 1, 638000, 50), process(11, 10, 0, 1)]);
  assert.deepEqual(parseProcTree('4120 (node (main) x) S 4100 4120 4100 34816 4120 4194304 9000 0 0 0 1200 300 0 0 20 0 11 0 5550 1200000000 25600 18446744073709551615'), process(4120, 4100, 5550, 100));
  assert.equal(parseProcTree('no process'), undefined);
});
