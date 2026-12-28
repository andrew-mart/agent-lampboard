// @ts-check
// herdr with tabs of its own, made up: a tab opens, moves to another workspace and closes, an agent starts in it
// (simulated-agents.js), quits or is suspended and leaves the shell in front, herdr itself is started again. What it tells,
// and by which ids, is as herdr tells it: a terminal's id is its own, new once herdr was started again; a pane's is new when
// its tab moves to another workspace, the old one still leading to it.

/**
 * @typedef {import('../server/composer.js').HerdrReply} HerdrReply
 * @typedef {import('./simulated-agents.js').SimulatedAgent} SimulatedAgent
 */

/**
 * @typedef {object} Session — an agent's, to be run in a tab
 * @property {'claude' | 'codex' | 'agy'} agent
 * @property {string} id
 * @property {string} title — its terminal's
 * @property {() => SimulatedAgent} starts
 * @property {readonly string[]} [argv] - what it is started with, where a test tells that
 * @property {readonly string[]} [said] - the end of the conversation in its terminal, over its box, where a test tells that
 */

/**
 * @typedef {object} Running — an agent in a tab
 * @property {Session} session
 * @property {readonly Session[]} earlier — it had open before, and went on from with /new or /resume
 * @property {number} pid
 * @property {SimulatedAgent} terminal — takes the keys and draws the screen
 * @property {boolean} isWorking
 * @property {Session | undefined} parked — the one Claude Code moved to the background, its record still telling of that one
 */

/**
 * @typedef {object} Tab
 * @property {string} pane — the id of its one pane, as it is now
 * @property {string} terminal — its terminal's id
 * @property {string} workspace
 * @property {number} shell — its shell's process; the agent's own in a tab opened without a shell
 * @property {number | undefined} innerShell — a shell started in that one, in front where no agent is
 * @property {string[]} typed — all that came to its shell: text and keys
 * @property {Running | undefined} runs — over the shell
 * @property {readonly Running[]} suspended — with Ctrl+Z: they live on behind the shell
 * @property {Session | undefined} named — the session whose agent and title herdr tells of it
 */

/**
 * @param {object} [herdr]
 * @param {boolean} [herdr.givesIdsAgain] - a pane's id left free goes to the next tab, as after herdr was killed before it had
 *   saved its last tabs; one that runs on numbers its panes further
 * @param {boolean} [herdr.hasJobControl] - a shell without it starts programs in its own process group: both are in front
 */
export function simulatedHerdr({ givesIdsAgain = false, hasJobControl = true } = {}) {
  /** @type {Tab[]} */
  let tabs = [];
  let processes = 100;
  let terminals = 0;
  /** The number of the latest pane of each workspace. @type {Map<string, number>} */
  const counted = new Map();
  /** The tabs moved, by the ids their panes had. @type {Map<string, Tab>} */
  let moved = new Map();
  /** The commands given to it, as the program would get them. @type {string[]} */
  const asked = [];

  /** @param {string} workspace */
  const newPaneId = (workspace) => {
    let number = givesIdsAgain ? 1 : (counted.get(workspace) ?? 0) + 1;
    while (tabs.some((tab) => tab.pane === `${workspace}:p${number}`)) number++;
    counted.set(workspace, number);
    return `${workspace}:p${number}`;
  };
  const newTerminal = () => `term_${++terminals}`;
  /** @param {string | undefined} pane */
  const tabOf = (pane) => tabs.find((tab) => tab.pane === pane) ?? moved.get(pane ?? '');
  let isMarked = false;
  /**
   * What herdr tells of the agent in a tab. While Codex asks something it has a mark ahead of its terminal's title, which goes on
   * and off each second: here with each time herdr is asked.
   * @param {Session} named @param {Running | undefined} runs
   */
  const agentTold = ({ agent, title }, runs) => {
    if (runs?.terminal.isAsking() !== true) return { agent, agent_status: runs?.isWorking === true ? 'working' : 'idle', terminal_title_stripped: title };
    isMarked = !isMarked;
    return { agent, agent_status: 'blocked', terminal_title_stripped: agent === 'codex' ? `[ ${isMarked ? '!' : '.'} ] Action Required | ${title}` : title };
  };
  /** @param {Tab} tab */
  const paneTold = ({ pane, terminal, workspace, named, runs }) => ({
    pane_id: pane,
    terminal_id: terminal,
    workspace_id: workspace,
    tab_id: pane.replace(':p', ':t'),
    cwd: '/home/ann/garden',
    ...(named === undefined ? { agent_status: 'unknown' } : agentTold(named, runs)),
  });
  const snapshot = () => ({
    workspaces: [...new Set(tabs.map((tab) => tab.workspace))].map((id, at) => ({ workspace_id: id, label: id, number: at + 1 })),
    tabs: tabs.map((tab) => ({ tab_id: tab.pane.replace(':p', ':t'), workspace_id: tab.workspace, number: 1, label: tab.terminal })),
    panes: tabs.map(paneTold),
    agents: [],
    layouts: [],
  });
  /** @param {object} result @returns {HerdrReply} */
  const told = (result) => ({ ok: true, json: { result }, text: '' });

  /** What a command to a tab's shell comes to. @param {Tab} tab @param {readonly string[]} args @returns {HerdrReply} */
  const toShell = (tab, [, command, , ...rest]) => {
    if (command === 'read') return { ok: true, json: undefined, text: `$ ${tab.typed.at(-1) ?? ''}` };
    tab.typed.push(rest.join(' '));
    return told({ type: 'ok' });
  };

  /** @param {Tab} tab @param {Session} session */
  const start = (tab, session) => {
    tab.runs = { session, earlier: [], pid: ++processes, terminal: session.starts(), isWorking: false, parked: undefined };
    tab.named = session;
  };
  /** @param {Tab} tab */
  const quit = (tab) => {
    tab.runs = undefined;
    tab.named = undefined;
  };
  /** @param {string} workspace @param {Session} [session] - started in it; none: its shell alone */
  const open = (workspace, session) => {
    /** @type {Tab} */
    const tab = { pane: newPaneId(workspace), terminal: newTerminal(), workspace, shell: ++processes, innerShell: undefined, typed: [], runs: undefined, suspended: [], named: undefined };
    tabs.push(tab);
    if (session !== undefined) start(tab, session);
    return tab;
  };

  return {
    asked,
    open,
    start,
    quit,
    /** @param {readonly string[]} args @returns {Promise<HerdrReply>} */
    async run(args) {
      const [subject, command, first, second] = args;
      asked.push(args.join(' '));
      if (subject === 'api') return told({ snapshot: snapshot() });
      if (subject === 'tab' && command === 'create') return told({ root_pane: paneTold(open(second ?? '')) });
      const tab = tabOf(command === 'process-info' ? second : first);
      if (subject !== 'pane' || tab === undefined) return { ok: false, error: `pane_not_found: ${args.join(' ')}`, missing: false };
      if (command === 'get') return told({ pane: paneTold(tab) });
      const agent = tab.runs;
      if (command === 'process-info') {
        const running = agent === undefined ? [] : [{ pid: agent.pid, argv: agent.session.argv ?? [agent.session.agent] }];
        const shell = tab.innerShell === undefined ? { pid: tab.shell, name: 'bash', argv: ['-bash'] } : { pid: tab.innerShell, name: 'bash', argv: ['bash', '--norc'] };
        return told({ process_info: { pane_id: tab.pane, shell_pid: tab.shell, foreground_processes: [...(agent === undefined || !hasJobControl ? [shell] : []), ...running] } });
      }
      if (agent === undefined) return toShell(tab, args);
      const reply = await agent.terminal.run(args);
      if (!args.includes('recent') || !reply.ok) return reply;
      const lines = reply.text.split('\n');
      // the box is under its last rule but one
      const box = lines.findLastIndex((line) => line.startsWith('› ')) - 1;
      return { ...reply, text: lines.toSpliced(box, 0, ...(agent.session.said ?? [])).join('\n') };
    },
    /** As a layout of herdr's opens one: the agent its first process, no shell under it. @param {string} workspace @param {Session} session */
    openWithoutShell(workspace, session) {
      const tab = open(workspace, session);
      tab.shell = tab.runs?.pid ?? 0;
      return tab;
    },
    /** bash typed in the tab's shell: what is suspended there leaves this one in front. @param {Tab} tab */
    startShell(tab) {
      tab.innerShell = ++processes;
    },
    /** The tab of a pane, by its id. @param {string} pane */
    tab(pane) {
      const tab = tabOf(pane);
      if (tab === undefined) throw new Error(`herdr has no pane ${pane}`);
      return tab;
    },
    /** The agent in a tab goes on with another session, in the same process. @param {Tab} tab @param {Session} session */
    goOn(tab, session) {
      if (tab.runs === undefined) return;
      tab.runs = { ...tab.runs, session, earlier: [...tab.runs.earlier, tab.runs.session].filter(({ id }) => id !== session.id) };
      tab.named = session;
    },
    /**
     * ← in Claude Code's empty box: its session goes on in the background, and the terminal shows the agents view, or another
     * session opened from it.
     * @param {Tab} tab @param {Session} shown
     */
    park(tab, shown) {
      if (tab.runs !== undefined) tab.runs = { ...tab.runs, session: shown, parked: tab.runs.session };
    },
    /** @param {Tab} tab */
    setsToWork(tab) {
      if (tab.runs !== undefined) tab.runs.isWorking = true;
    },
    /** @param {Tab} tab @param {{ isNoticed: boolean }} [herdr] - isNoticed: not yet, and herdr names the agent a moment longer */
    suspend(tab, { isNoticed } = { isNoticed: true }) {
      if (tab.runs !== undefined) tab.suspended = [...tab.suspended, tab.runs];
      tab.runs = undefined;
      if (isNoticed) tab.named = undefined;
    },
    /** As fg does it. @param {Tab} tab @param {Session} session */
    bringBack(tab, session) {
      tab.runs = tab.suspended.find((one) => one.session === session);
      tab.suspended = tab.suspended.filter((one) => one !== tab.runs);
      tab.named = tab.runs?.session;
    },
    /** @param {Tab} tab @param {string} workspace */
    move(tab, workspace) {
      if (!givesIdsAgain) moved.set(tab.pane, tab);
      tab.pane = newPaneId(workspace);
      tab.workspace = workspace;
      // listed after the tabs that were there
      tabs = [...tabs.filter((one) => one !== tab), tab];
    },
    /** @param {Tab} tab */
    close(tab) {
      tabs = tabs.filter((one) => one !== tab);
      moved = new Map([...moved].filter(([, one]) => one !== tab));
      tab.runs = undefined;
    },
    /** Its tabs come back under their panes' ids, each with a new terminal, a shell alone in it. */
    startAgain() {
      moved.clear();
      for (const tab of tabs) Object.assign(tab, { terminal: newTerminal(), shell: ++processes, innerShell: undefined, typed: [], runs: undefined, suspended: [], named: undefined });
    },
    /** The agents that live, suspended ones among them. @param {Session['agent']} agent @returns {Running[]} */
    living: (agent) => tabs.flatMap((tab) => [...tab.suspended, ...(tab.runs === undefined ? [] : [tab.runs])]).filter(({ session }) => session.agent === agent),
    /** A process ended. @param {number} pid */
    end(pid) {
      for (const tab of tabs) if (tab.runs?.pid === pid) quit(tab);
    },
  };
}
