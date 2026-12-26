import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subagentsWorkOn, withSubagentsAtWork } from '../server/subagent-turns.js';

/**
 * @param {string} id
 * @param {import('../public/model/herdr.js').AgentStatus} status
 * @param {string} [session]
 * @returns {import('../public/model/herdr.js').HerdrPane}
 */
const pane = (id, status, session) => ({ id, agent: 'claude', status, title: undefined, session, size: undefined, activity: 3 });

// An agent that ended a turn while its subagents work on — told one's report, it says it waits for the others — has not
// finished: its pane, its tab and its workspace show it at work, no lamp lit green, no chime; one whose subagents are
// done, or one asking, shows as herdr tells it
test('withSubagentsAtWork_Should_ShowAgentAtWork_WhileItsSubagentsWork', () => {
  const layout = {
    herdr: true,
    workspaces: [
      {
        id: 'w1',
        number: 1,
        label: 'shop',
        status: /** @type {const} */ ('done'),
        activeTab: 'w1:t1',
        tabs: [
          { id: 'w1:t1', number: 1, label: 'cart', status: /** @type {const} */ ('done'), panes: [pane('w1:p1', 'done', 's-waiting'), pane('w1:p2', 'idle', 's-alone')] },
          { id: 'w1:t2', number: 2, label: 'docs', status: /** @type {const} */ ('blocked'), panes: [pane('w1:p3', 'blocked', 's-waiting-asks'), pane('w1:p4', 'idle', 's-waiting-seen')] },
        ],
      },
    ],
  };

  const shown = withSubagentsAtWork(layout, new Set(['s-waiting', 's-waiting-asks', 's-waiting-seen']));

  assert.deepEqual(
    shown.workspaces.map((workspace) => [workspace.status, workspace.tabs.map((tab) => [tab.status, tab.panes.map((one) => one.status)])]),
    [['working', [['working', ['working', 'idle']], ['blocked', ['blocked', 'working']]]]],
  );
});

// A session's subagents are at work if its tasks take one for running and that one's own transcript was written to lately. A
// server left running in the background does not count. Nor does a subagent that went quiet, or that has no transcript: it
// was left in a branch that was rewound, or by a restart
test('subagentsWorkOn_Should_TellSubagentsAtWork_WhileTheyWriteLately', async () => {
  const now = 1_000_000_000;
  /** @param {{ kind: 'agent' | 'shell', state: 'running' | 'completed', taskId: string }} told @returns {import('../server/tasks.js').Task} */
  const task = (told) => ({ id: `call-${told.taskId}`, title: 'Review', detail: undefined, startedAt: '', endedAt: undefined, note: undefined, output: undefined, ...told });
  const [server, writing, quiet, lost, done] = [
    task({ kind: 'shell', state: 'running', taskId: 'b1' }),
    task({ kind: 'agent', state: 'running', taskId: 'writing' }),
    task({ kind: 'agent', state: 'running', taskId: 'quiet' }),
    task({ kind: 'agent', state: 'running', taskId: 'lost' }),
    task({ kind: 'agent', state: 'completed', taskId: 'writing' }),
  ];
  /** When each subagent's own transcript wrote last, ms. @type {Map<string, number>} */
  const wrote = new Map([['b1', now], ['writing', now - 2 * 60_000], ['quiet', now - 20 * 60_000]]);
  /** @param {readonly import('../server/tasks.js').Task[]} tasks */
  const workOn = (tasks) => subagentsWorkOn({ of: () => ({ tasks: async () => tasks }), ofSubagent: (_, id) => ({ writtenAt: async () => wrote.get(id) }) }, 's1', now);

  assert.deepEqual([await workOn([server]), await workOn([server, writing, lost]), await workOn([quiet, lost]), await workOn([done])], [false, true, false, false]);
});
