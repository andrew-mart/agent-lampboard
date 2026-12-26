// @ts-check
// An agent's turn ended while the subagents it set going work on is no turn finished: told a subagent's report, the
// agent says it waits for the others and stops — herdr takes it for done, the page would light its lamp green and
// chime. It is shown at work until its subagents are done; a command left running in the background — a server — keeps
// it at work no longer than its turn.

/**
 * @typedef {import('../public/model/herdr.js').AgentStatus} AgentStatus
 */

/**
 * herdr's layout with the agents at rest whose subagents work on shown at work — their panes, their tabs, their
 * workspaces; one asking is shown asking.
 * @param {import('../public/model/herdr.js').HerdrLayout} layout
 * @param {ReadonlySet<string>} working — the sessions whose subagents work on
 * @returns {import('../public/model/herdr.js').HerdrLayout}
 */
export function withSubagentsAtWork(layout, working) {
  return {
    ...layout,
    workspaces: layout.workspaces.map((workspace) => {
      const tabs = workspace.tabs.map((tab) => {
        const panes = tab.panes.map((pane) => ({ ...pane, status: atWork(pane.status, pane.session !== undefined && working.has(pane.session)) }));
        return { ...tab, status: atWork(tab.status, panes.some((pane) => waitsOn(pane, working))), panes };
      });
      return { ...workspace, status: atWork(workspace.status, tabs.some((tab) => tab.panes.some((pane) => waitsOn(pane, working)))), tabs };
    }),
  };
}

/**
 * @param {AgentStatus} status — as herdr tells it
 * @param {boolean} waits — subagents work on
 * @returns {AgentStatus}
 */
function atWork(status, waits) {
  return waits && (status === 'done' || status === 'idle') ? 'working' : status;
}

/**
 * @param {import('../public/model/herdr.js').HerdrPane} pane
 * @param {ReadonlySet<string>} working
 */
function waitsOn(pane, working) {
  return pane.session !== undefined && working.has(pane.session);
}

/** How long a subagent may write nothing and still be taken for at work: a long command of its runs that quiet. */
const quietMs = 15 * 60_000;

/**
 * Tells whether a session's subagents are still at work. A subagent is at work if the session's tasks take it for running
 * (tasks.js) and its own transcript was written to lately. The tasks alone do not tell: they may take for running a subagent
 * of a branch that was rewound, or one whose report never came because the agent was restarted.
 * @param {{
 *   of: (session: string) => { tasks: () => Promise<readonly import('./tasks.js').Task[]> },
 *   ofSubagent: (session: string, subagent: string) => { writtenAt: () => Promise<number | undefined> },
 * }} transcripts What is asked of transcripts.js.
 * @param {string} session
 * @param {number} now The time now, in ms.
 * @returns {Promise<boolean>}
 */
export async function subagentsWorkOn(transcripts, session, now) {
  const running = (await transcripts.of(session).tasks()).filter((task) => task.kind === 'agent' && task.state === 'running');
  const wrote = await Promise.all(running.map(({ taskId }) => (taskId === undefined ? undefined : transcripts.ofSubagent(session, taskId).writtenAt())));
  return wrote.some((at) => at !== undefined && now - at < quietMs);
}
