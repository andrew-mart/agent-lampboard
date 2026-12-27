// @ts-check
// Where each session runs in herdr: the one place that knows, whichever agent a session is of. What the page shows of herdr's
// tabs, what it types into a session and what it ends there go by it.
//
// The pane of a session is the one its agent is in front of, now. A look at herdr tells which session each pane runs, each
// agent's in its own way (claude-tabs.js, codex-tabs.js, agy-tabs.js), and is out of date soon: an agent quits, or is suspended
// with Ctrl+Z, and leaves its shell in front; another session is started there; the tab moves to another workspace, its pane
// under a new id; herdr, killed before it saved its tabs, gives the old id to another. A session may be shown where a look saw
// it. A prompt typed there would be run by the shell as a command, or go to someone else's session. So find asks herdr once
// more, after the question came, which processes are in front of that one pane, and the agent whether it has the session
// open there still. Where it is not so any more, it looks anew.
import { foregroundPids, foregroundPrograms, overShell, paneIdIn, shellPid, snapshotOf, succeeded, terminalOf } from './herdr.js';

/**
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {import('../public/model/composer.js').Agent} AgentName
 */

/**
 * @typedef {object} PanePlace — an agent's pane, as herdr told of it when it was asked
 * @property {'pane'} kind
 * @property {string} pane
 * @property {readonly number[]} pids — the agent's processes that have the pane's keys
 *
 * @typedef {PanePlace & SessionThere} SessionPlace — a session's pane, as herdr and its agent told of it when they were asked
 *
 * @typedef {object} SessionThere — what its agent told of the session there
 * @property {string} session
 * @property {AgentName} agent
 * @property {string} status — busy, idle; or as Claude Code has it
 * @property {number | undefined} [statusSince] - since when, in ms, where its agent tells that
 * @property {'side'} [column] - its column of the terminal, for a side conversation Codex draws beside the thread it forks
 * @property {string} [side] - the side conversation open beside it
 *
 * @typedef {import('../public/model/refusals.js').NoPaneAlone} NoPaneAlone
 * @typedef {import('../public/model/refusals.js').NoPaneWithStatus} NoPaneWithStatus
 * @typedef {{ kind: NoPaneAlone } | { kind: NoPaneWithStatus, status: string }} NoPlace — why nothing can be typed into a session
 */

/**
 * How an agent's sessions are told in herdr's panes. There is one adapter for each agent.
 * @typedef {object} PaneAgent
 * @property {AgentName} name — as herdr names it in a pane
 * @property {(panes: readonly Pane[], fronts: Fronts) => Promise<PanesRun>} look — which session each of its panes runs
 * @property {(session: string, pane: Pane) => Promise<OpenSession | undefined>} stillIn — a session a look saw in the pane, as
 *   the agent has it now; none: it goes on with another one there. The one process may, after /clear or /new
 * @property {(session: string) => Promise<OpenSession | undefined>} open — a session as the agent has it open now, in a pane
 *   or not
 *
 * @typedef {{ status?: string, statusSince?: number | undefined, pid?: number, isParked?: boolean }} OpenSession — what an agent itself
 *   keeps of a session it has open, each left out by one that does not keep it: what it does there, and since when, its process,
 *   and whether it moved the session to the background, its terminal showing another now
 */

/**
 * @typedef {object} PanesRun — what an agent's panes run, each told by its pane's id
 * @property {ReadonlyMap<string, string>} sessions
 * @property {ReadonlyMap<string, string>} [fresh] - sessions before their first message, for an agent that gives them no id
 *   until then: the viewer makes one up. A tab is never resumed by it
 * @property {ReadonlyMap<string, string>} [sides] - the side conversation open beside a pane's session
 * @property {ReadonlySet<string>} [working] - the panes at work though herdr has them at rest
 * @property {ReadonlyMap<string, number>} [done] - those herdr has at rest whose answer is finished, and when, ms
 * @property {ReadonlyMap<string, boolean>} [throughGpt] - whether Claude Code runs through GPT, where that is known
 */

/**
 * What is in front of herdr's panes, remembered by their terminals' ids: a pane's may change, or go to another.
 * @typedef {object} Fronts
 * @property {(pane: Pane) => Front | undefined} told — as herdr told it last; none: it was not asked about this terminal
 * @property {(pane: Pane, isEnough?: (front: Front) => boolean) => Promise<Front | undefined>} of — herdr is asked about a
 *   terminal once, and again when what it told is not enough; none: it does not tell
 * @property {(panes: readonly Pane[]) => void} doubt — herdr is asked about these again, once that is wanted
 *
 * @typedef {object} Front
 * @property {readonly number[]} pids — the processes that have the pane's keys, but for a shell known to be one
 * @property {unknown} info — all that it told (the `herdr pane process-info` reply)
 */

/**
 * @typedef {object} Look — at herdr
 * @property {number} at — when, by the clock that is never set back, ms
 * @property {Promise<{ snapshot: import('./herdr.js').HerdrSnapshot | undefined, isMissing: boolean }>} shown — snapshot: none
 *   from a herdr that does not answer, or is not installed — isMissing
 * @property {(agent: PaneAgent) => Promise<{ run: PanesRun, inFront: ReadonlyMap<string, Front | undefined> }>} panesOf — what
 *   the agent's panes run, and what was in front of each as that was told; the agent is asked when that is wanted, once
 */

/**
 * @param {{ herdr: import('./composer.js').RunHerdr, agents: readonly PaneAgent[], refreshMs: number }} deps — agents: in the
 *   order they are asked whose a session is; refreshMs: how old a look at herdr may be for find to start from it
 */
export function createSessionPanes({ herdr, agents, refreshMs }) {
  const fronts = createFronts(herdr);
  /** @type {Look | undefined} */
  let latest;

  /** @returns {Look} */
  function lookNow() {
    const shown = herdr(['api', 'snapshot']).then((reply) => {
      const snapshot = succeeded(reply) ? snapshotOf(reply.json) : undefined;
      // an agent that comes to a terminal seen without one is another, or back from behind the shell
      if (snapshot !== undefined) fronts.keepOnly(snapshot.panes.filter((pane) => pane.agent !== undefined));
      return { snapshot, isMissing: !reply.ok && reply.missing };
    });
    /** @param {PaneAgent} agent */
    const ask = async (agent) => {
      const panes = (await shown).snapshot?.panes ?? [];
      const run = await agent.look(panes, fronts);
      return { run, inFront: new Map(panes.map((pane) => [pane.paneId, fronts.told(pane)])) };
    };
    /** @type {Map<PaneAgent, ReturnType<typeof ask>>} */
    const asked = new Map();
    latest = {
      at: performance.now(),
      shown,
      // asked one by one: a prompt to Claude Code does not wait for Codex's threads to be read
      panesOf(agent) {
        const told = asked.get(agent) ?? ask(agent);
        asked.set(agent, told);
        return told;
      },
    };
    return latest;
  }

  /**
   * Where a look saw a session, if it runs there still.
   * @param {Look} look
   * @param {PaneAgent} agent
   * @param {string} session
   * @returns {Promise<SessionPlace | undefined>}
   */
  async function placeAt(look, agent, session) {
    const { snapshot } = await look.shown;
    const { run, inFront } = await look.panesOf(agent);
    const besideThread = keyOf(run.sides, session);
    const paneId = keyOf(run.sessions, session) ?? keyOf(run.fresh, session) ?? besideThread;
    const pane = snapshot?.panes.find((one) => one.paneId === paneId);
    if (pane === undefined) return undefined;
    const [now, open] = await Promise.all([fronts.now(pane), agent.stillIn(session, pane)]);
    if (now === undefined || open === undefined) return undefined;
    const own = open.pid === undefined ? inFront.get(pane.paneId)?.pids ?? [] : [open.pid];
    const pids = own.filter((pid) => now.pids.includes(pid));
    if (pids.length === 0) return undefined;
    const isWorking = pane.status === 'working' || run.working?.has(pane.paneId) === true;
    const side = run.sides?.get(pane.paneId);
    return {
      kind: 'pane',
      session,
      agent: agent.name,
      pane: now.pane,
      pids,
      status: open.status ?? (isWorking ? 'busy' : 'idle'),
      ...(open.statusSince === undefined ? {} : { statusSince: open.statusSince }),
      ...(besideThread === undefined ? {} : { column: 'side' }),
      ...(side === undefined || side === session ? {} : { side }),
    };
  }

  /**
   * Where a session runs that its agent has open, and that is not where the last look saw it, if anywhere: it started since,
   * or moved. What is in front of each of the agent's panes is asked anew.
   * @param {Look} last
   * @param {PaneAgent} agent
   * @param {string} session
   * @param {string} status
   * @returns {Promise<SessionPlace | NoPlace>}
   */
  async function lookedForAnew(last, agent, session, status) {
    /** @param {Look} look */
    const panesIn = async (look) => (await look.shown).snapshot?.panes.filter((pane) => pane.agent === agent.name);
    fronts.doubt((await panesIn(last)) ?? []);
    const look = lookNow();
    const panes = await panesIn(look);
    if (panes === undefined) return { kind: 'no-herdr', status };
    const place = await placeAt(look, agent, session);
    if (place !== undefined) return place;
    // it may be in front of one herdr did not tell about
    return { kind: panes.every(fronts.isTold) ? 'outside-herdr' : 'no-herdr', status };
  }

  return {
    /**
     * What herdr shows now, and what its panes run — for the page to show; none without herdr.
     * @returns {Promise<PanesSeen | undefined>}
     */
    async look() {
      const look = lookNow();
      const { snapshot } = await look.shown;
      if (snapshot === undefined) return undefined;
      /** @type {PanesRun[]} */
      const runs = [];
      for (const agent of agents) runs.push((await look.panesOf(agent)).run);
      return {
        snapshot: withActivity(snapshot, { working: new Set(runs.flatMap((run) => [...(run.working ?? [])])), done: merged(runs.map((run) => run.done)) }),
        sessions: merged(runs.map((run) => run.sessions)),
        fresh: merged(runs.map((run) => run.fresh)),
        sides: merged(runs.map((run) => run.sides)),
        throughGpt: merged(runs.map((run) => run.throughGpt)),
      };
    },
    /**
     * Where a session runs now, to type into it or end it. It holds for what is done at once.
     * @param {string} session
     * @returns {Promise<SessionPlace | NoPlace>}
     */
    async find(session) {
      const last = latest !== undefined && performance.now() - latest.at < refreshMs ? latest : lookNow();
      if ((await last.shown).isMissing) return { kind: 'herdr-missing' };
      for (const agent of agents) {
        const place = await placeAt(last, agent, session);
        if (place !== undefined) return place;
        const open = await agent.open(session);
        if (open?.isParked === true) return { kind: 'parked', status: open.status ?? 'idle' };
        if (open !== undefined) return lookedForAnew(last, agent, session, open.status ?? 'idle');
      }
      return { kind: 'offline' };
    },
    /**
     * Where an agent runs now that was just started in a pane: it tells no session yet, and what is over the shell there is taken for it.
     * @param {string} pane
     * @returns {Promise<PanePlace | NoPlace>}
     */
    async startedIn(pane) {
      const info = await herdr(['pane', 'process-info', '--pane', pane]);
      if (!succeeded(info)) return { kind: 'offline' };
      const pids = overShell(info.json);
      return pids.length > 0 ? { kind: 'pane', pane: paneIdIn(info.json) ?? pane, pids } : { kind: 'offline' };
    },
    /**
     * Whether what was found holds still: one of those processes has the pane's keys. The pane may be another one's by now, or its
     * shell's.
     * @param {PanePlace} place
     */
    async isThere({ pane, pids }) {
      const info = await herdr(['pane', 'process-info', '--pane', pane]);
      return succeeded(info) && foregroundPids(info.json).some((pid) => pids.includes(pid));
    },
  };
}

/**
 * @typedef {object} PanesSeen
 * @property {import('./herdr.js').HerdrSnapshot} snapshot — with what herdr has at rest as its agent has it: at work, or done
 * @property {ReadonlyMap<string, string>} sessions — by pane, as all that follow
 * @property {ReadonlyMap<string, string>} fresh
 * @property {ReadonlyMap<string, string>} sides
 * @property {ReadonlyMap<string, boolean>} throughGpt
 */

/** @param {import('./composer.js').RunHerdr} herdr */
function createFronts(herdr) {
  /** By terminal. @type {Map<string, Front>} */
  const told = new Map();
  /** The terminals to be asked about again. @type {Set<string>} */
  const doubted = new Set();
  /** Those herdr did not tell about when it was asked last: too slow, or it failed. @type {Set<string>} */
  const untold = new Set();
  /** @param {Pane} pane */
  const ask = async (pane) => {
    const reply = await herdr(['pane', 'process-info', '--pane', pane.paneId]);
    if (succeeded(reply)) {
      untold.delete(terminalOf(pane));
      return reply.json;
    }
    untold.add(terminalOf(pane));
    return undefined;
  };
  return {
    /** @type {Fronts['told']} */
    told: (pane) => told.get(terminalOf(pane)),
    /** Whether herdr told of this one when it was asked last. @param {Pane} pane */
    isTold: (pane) => !untold.has(terminalOf(pane)),
    /** @type {Fronts['of']} */
    async of(pane, isEnough = () => true) {
      const terminal = terminalOf(pane);
      const known = told.get(terminal);
      if (known !== undefined && !doubted.has(terminal) && isEnough(known)) return known;
      const info = await ask(pane);
      if (info === undefined) return known;
      doubted.delete(terminal);
      const front = { pids: inFront(info, known), info };
      told.set(terminal, front);
      return front;
    },
    /**
     * What is in front of a pane now, and the id the pane has now: herdr finds one that moved by its old id too.
     * @param {Pane} pane
     */
    async now(pane) {
      const info = await ask(pane);
      return info === undefined ? undefined : { pane: paneIdIn(info) ?? pane.paneId, pids: foregroundPids(info) };
    },
    /** @type {Fronts['doubt']} */
    doubt(panes) {
      for (const pane of panes) doubted.add(terminalOf(pane));
    },
    /** @param {readonly Pane[]} panes */
    keepOnly(panes) {
      const there = new Set(panes.map(terminalOf));
      for (const known of [told, doubted, untold]) for (const terminal of known.keys()) if (!there.has(terminal)) known.delete(terminal);
    },
  };
}

/** The programs of shells: a pane's own, or one started within it. */
const shells = new Set(['bash', 'dash', 'fish', 'ksh', 'nu', 'sh', 'tcsh', 'zsh']);

/**
 * The processes that have a pane's keys. Nobody's while a shell alone is in front: the agent is gone, or suspended there, though
 * herdr may name it a moment longer, or all the time. A shell not known by its program is told by something else having been in
 * front before; an agent herdr started without a shell is told as the pane's shell from the first.
 * @param {unknown} info — the `herdr pane process-info` reply
 * @param {Front | undefined} before
 */
function inFront(info, before) {
  const shell = shellPid(info);
  const known = new Set(foregroundPrograms(info).flatMap(({ pid, program }) => (shells.has(program) ? [pid] : [])));
  const pids = foregroundPids(info).filter((pid) => !known.has(pid));
  const overShell = pids.filter((pid) => pid !== shell);
  if (overShell.length > 0) return overShell;
  return before === undefined || before.pids.some((pid) => pid === shell) ? pids : [];
}

/** @param {ReadonlyMap<string, string> | undefined} map @param {string} value */
function keyOf(map, value) {
  return [...(map ?? [])].find(([, one]) => one === value)?.[0];
}

/**
 * What several maps hold, as one; a later one's words on a key stand.
 * @template T
 * @param {readonly (ReadonlyMap<string, T> | undefined)[]} maps
 * @returns {Map<string, T>}
 */
function merged(maps) {
  return new Map(maps.flatMap((map) => [...(map ?? [])]));
}

/**
 * herdr's snapshot with what it has at rest as its agent has it — at work, or done — the pane, its tab and its workspace. A
 * question waiting for the user keeps priority over background work.
 * @param {import('./herdr.js').HerdrSnapshot} snapshot
 * @param {{ working: ReadonlySet<string>, done: ReadonlyMap<string, number> }} activity — by pane; done: when, ms
 * @returns {import('./herdr.js').HerdrSnapshot}
 */
function withActivity(snapshot, { working, done }) {
  if (working.size === 0 && done.size === 0) return snapshot;
  /** @param {import('./herdr.js').AgentStatus} status @param {readonly Pane[]} panes @returns {import('./herdr.js').AgentStatus} */
  const statusOf = (status, panes) => {
    if (status === 'blocked' || status === 'working') return status;
    if (panes.some((pane) => working.has(pane.paneId))) return 'working';
    return panes.some((pane) => done.has(pane.paneId)) ? 'done' : status;
  };
  return {
    panes: snapshot.panes.map((pane) => {
      const status = statusOf(pane.status, [pane]);
      const completedAt = done.get(pane.paneId);
      return status === 'done' && completedAt !== undefined ? { ...pane, status, completedAt } : { ...pane, status };
    }),
    tabs: snapshot.tabs.map((tab) => ({ ...tab, status: statusOf(tab.status, snapshot.panes.filter((pane) => pane.tabId === tab.id)) })),
    workspaces: snapshot.workspaces.map((workspace) => ({ ...workspace, status: statusOf(workspace.status, snapshot.panes.filter((pane) => pane.workspaceId === workspace.id)) })),
  };
}
