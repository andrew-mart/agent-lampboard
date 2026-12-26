// @ts-check
// What herdr shows, as the page needs it: its workspaces, their tabs and panes, the session each pane runs — and which herdr
// workspace each session belongs to, for grouping and searching the session list. Which session a pane runs, and how one is
// started, gone on with and ended in a tab, is each agent's own: claude-tabs.js, codex-tabs.js, agy-tabs.js.
// A session seen running keeps its workspace in a file after it ends; one never seen running is put into the workspace
// whose panes are open in its folder, if just one workspace has panes there.
import { mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { onOneLine } from '../public/model/herdr.js';
import { isRecord, text } from '../public/model/narrow.js';
import { agyInTabs } from './agy-tabs.js';
import { claudeInTabs } from './claude-tabs.js';
import { codexInTabs } from './codex-tabs.js';
import { folderKey } from './folders.js';
import { snapshotOf, succeeded } from './herdr.js';
import { paneShell } from './pane-shell.js';
import { acceptTrust } from './trust.js';
import { tabToContinue } from '../public/model/history.js';
import { splitTabIcon } from '../public/model/tab-icon.js';

/**
 * @typedef {{ id: string, cwd: string | undefined }} ListedSession
 * @typedef {{ herdr: boolean, sessions: Readonly<Record<string, string>>, icons: Readonly<Record<string, string>> }} SessionWorkspaces — the
 *   /api/workspaces reply.
 *   herdr: whether herdr answers; without it the page shows no workspaces. sessions: the workspace's name, by session id
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {{ found: 'pane', pane: string, working: boolean, column?: 'side' } | { found: 'elsewhere' | 'none' }} AgentPlace — where a
 *   Codex session runs, an agy conversation: in a herdr pane, its agent at work or not; elsewhere — the agent has it
 *   open outside herdr, or in a pane not told apart; none — closed
 * @typedef {{ name: string, value: string }} ShellVariable — set for a command typed into a shell: a name and value
 *   no shell reads otherwise than as written
 * @typedef {{ env: readonly ShellVariable[], shell: 'powershell' | 'posix', endProcess: (pid: number, program?: string) => Promise<boolean> }} Restarting
 *   — how a session is restarted: env — the variables Claude Code starts again with; shell — the panes' shell, which
 *   sets them its way; endProcess — a process ended (end-process.js), true once it is gone
 */

/**
 * @typedef {object} HerdrView — what herdr showed, and what the page is told with it
 * @property {import('./herdr.js').HerdrSnapshot} snapshot
 * @property {ReadonlyMap<string, string>} sessionByPane
 * @property {ReadonlyMap<string, string>} sideByPane — the side conversation open beside a pane's session
 * @property {ReadonlySet<string>} fresh — the panes whose session has no message yet, and an id the viewer made up
 * @property {ReadonlyMap<string, string>} byFolder — the workspace of each folder
 * @property {ReadonlyMap<string, string>} icons — by workspace id
 * @property {ReadonlySet<string>} hidden — the panes hidden from the page's list
 * @property {ReadonlySet<string>} hiddenWorkspaces — the workspaces hidden from it, by id
 * @property {ReadonlySet<string>} unlitTabs — the tabs whose lamps are off, by id
 * @property {readonly import('./workspace-groups.js').WorkspaceGroup[]} groups — those with a workspace open
 */

/**
 * An agent in herdr's tabs, as the view needs it. There is one adapter for each agent, and all that is that agent's own is
 * in it.
 * @typedef {object} TabAgent
 * @property {string} name — as herdr names it in a pane
 * @property {readonly Exclude<import('../public/model/herdr.js').TabStart, 'shell'>[]} launchers — the starts of a new tab
 *   that start it; an empty list: this viewer cannot
 * @property {boolean} forks — whether its sessions can be forked; a copy of the tab has a shell otherwise
 * @property {boolean} titlesTerminal — whether its terminal's title is the conversation's
 * @property {(panes: readonly Pane[]) => Promise<PanesRun>} look
 * @property {(session: string) => Promise<boolean>} [hasOpen] - whether it has the session open now, in a pane or not; left
 *   out by an agent that cannot tell
 * @property {(asked: StartAsked) => Promise<AgentStart | undefined>} startOf — none: this viewer cannot start it so
 * @property {(pane: string, session: string) => Promise<boolean>} end — the session's agent ended in its pane, the shell
 *   there back to take a command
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
 *
 * @typedef {{ session: string, as: 'resume' | 'fork' }} GoOn — a session an agent goes on with: resumed, or forked into
 *   a new session of its own
 * @typedef {object} StartAsked
 * @property {GoOn | undefined} goOn — none: a new session
 * @property {TabAgent['launchers'][number] | 'as-it-ran'} launcher — one of the agent's; as it ran: the session's own
 * @property {readonly ShellVariable[]} variables — to be set ahead of an agent that is started with any
 * @typedef {{ line: string, started: (pane: string, at: number) => void }} AgentStart — line: what starts the agent, typed
 *   into a shell; started: to be called once it is typed, at — when, ms
 */

/** A viewer told nothing of restarting: no process of its is ended, so no session restarts. */
/** @type {Restarting} */
const noRestarting = { env: [], shell: 'posix', endProcess: async () => false };

/**
 * @typedef {object} HerdrViewParts
 * @property {import('./composer.js').RunHerdr} herdr
 * @property {() => Promise<readonly unknown[]>} readRecords — tells what ~/.claude/sessions/*.json hold
 * @property {() => Promise<readonly import('./codex-live.js').LiveThread[]>} codexThreads — tells the threads that Codex
 *   has open now
 * @property {import('./viewer-state.js').ViewerState} state — is what the viewer keeps itself, some of it for herdr's
 *   panes, tabs and workspaces
 * @property {number} refreshMs — herdr is asked at most this often
 * @property {{ looks: number, stepMs: number }} trust — tells how long the question whether to trust a folder is waited for
 * @property {string} claudeCommand — starts Claude Code in a new tab
 * @property {string | undefined} [claudeGptCommand] - starts it through GPT, which is offered only when this is given
 * @property {((session: string) => Promise<import('./claude-model.js').LastAnswer | undefined>) | undefined} [claudeModelOf] -
 *   tells a session's last answer, for the model that it came from
 * @property {string} codexCommand — starts Codex in a new tab
 * @property {string | undefined} [agyCommand] - starts Antigravity CLI in a new tab, which is offered only when this is
 *   given
 * @property {() => Promise<readonly import('./agy-live.js').AgyRun[]>} [agyRuns] - tells agy's processes that are alive now
 *   (agy-live.js)
 * @property {(pids: readonly number[]) => void} [agySeen] - is told the processes that herdr names agy in agy panes. They
 *   are agy's, though the system's list of processes has not said so yet (agy-live.js createAgyCheck)
 * @property {() => Promise<readonly { id: string, title: string | undefined }[]>} [listed] - tells the sessions listed. An
 *   agy pane is titled by its conversation's title there
 * @property {Restarting} [restart] - tells how a session is restarted where it runs
 */

/** @param {HerdrViewParts} parts */
export function createHerdrView({
  herdr,
  readRecords,
  codexThreads,
  state,
  refreshMs,
  trust,
  claudeCommand,
  claudeGptCommand,
  claudeModelOf = async () => undefined,
  codexCommand,
  agyCommand,
  agyRuns = async () => [],
  agySeen = () => undefined,
  listed = async () => [],
  restart = noRestarting,
}) {
  /** @type {{ count: number, reply: SessionWorkspaces } | undefined} */
  let lastWorkspaces;
  /** The last look at herdr; its view: none without herdr. @type {{ at: number, view: Promise<HerdrView | undefined> } | undefined} */
  let latest;
  /** The sessions being restarted, and how. @type {Map<string, { how: string, outcome: Promise<import('../public/model/herdr.js').TabChange> }>} */
  const restarts = new Map();

  /** @param {string} pane */
  const trustFolder = (pane) => void acceptTrust(herdr, pane, trust).catch(() => undefined); // herdr gone meanwhile: nothing to answer
  const claude = claudeInTabs({ herdr, readRecords, command: claudeCommand, gptCommand: claudeGptCommand, answerOf: claudeModelOf, history: state.history.all, restart, trustFolder });
  const codex = codexInTabs({ herdr, threads: codexThreads, command: codexCommand, history: state.history.all, restart });
  const agy = agyInTabs({ herdr, runs: agyRuns, seen: agySeen, command: agyCommand, compact: state.agyCompact, restart, trustFolder });
  /** @type {readonly TabAgent[]} */
  const agents = [claude, codex, agy];
  /** @param {string | undefined} name — as herdr names it; none for a shell, or an agent the viewer knows nothing of */
  const agentNamed = (name) => agents.find((agent) => agent.name === name);

  /**
   * The workspaces of the sessions running now are remembered.
   * @param {import('./herdr.js').HerdrSnapshot} snapshot
   * @param {ReadonlyMap<string, string>} sessionByPane
   * @param {ReadonlyMap<string, boolean>} throughGpt — by pane; where it is not told, the history keeps what it knew
   */
  const rememberRunning = async (snapshot, sessionByPane, throughGpt) => {
    const labels = workspaceLabels(snapshot);
    const tabLabels = new Map(snapshot.tabs.map((tab) => [tab.id, tab.label]));
    const running = snapshot.panes.flatMap((pane) => {
      const session = sessionByPane.get(pane.paneId);
      const workspace = labels.get(pane.workspaceId);
      const tab = pane.tabId === undefined ? undefined : tabLabels.get(pane.tabId);
      const gpt = throughGpt.get(pane.paneId);
      if (session === undefined || workspace === undefined) return [];
      return [{ session, workspace, tab, terminal: pane.terminal, folder: pane.cwd, ...(gpt === undefined ? {} : { claudeGpt: gpt }) }];
    });
    await state.history.saw(running);
  };

  /** @returns {Promise<HerdrView | undefined>} — none: no herdr */
  const lookAtHerdr = async () => {
    const reply = await herdr(['api', 'snapshot']);
    const told = succeeded(reply) ? snapshotOf(reply.json) : undefined;
    if (told === undefined) return undefined;
    /** @type {PanesRun[]} */
    const runs = [];
    for (const agent of agents) runs.push(await agent.look(told.panes));
    const snapshot = withActivity(told, { working: new Set(runs.flatMap((run) => [...(run.working ?? [])])), done: merged(runs.map((run) => run.done)) });
    const sessions = merged(runs.map((run) => run.sessions));
    await rememberRunning(snapshot, sessions, merged(runs.map((run) => run.throughGpt)));
    const fresh = merged(runs.map((run) => run.fresh));
    const sessionByPane = new Map([...sessions, ...fresh]);
    const sideByPane = merged(runs.map((run) => run.sides));
    return {
      snapshot,
      sessionByPane,
      sideByPane,
      fresh: new Set(fresh.keys()),
      byFolder: workspaceByFolder(snapshot.panes, workspaceLabels(snapshot)),
      icons: await state.workspaceIcons.iconsOf(snapshot.workspaces.map(({ id, label }) => ({ id, label, folder: workspaceFolder(snapshot, id) }))),
      hidden: stillHidden(snapshot.panes, await state.hiddenPanes.all()),
      hiddenWorkspaces: await state.hiddenWorkspaces.all(),
      unlitTabs: await state.unlitTabs.all(),
      groups: groupsOpen(await state.workspaceGroups.all(), snapshot),
    };
  };

  /**
   * After a tab is renamed or closed the next look at herdr is a fresh one: the page shows the change at once.
   * @param {import('./composer.js').HerdrReply} reply
   * @returns {import('../public/model/herdr.js').TabChange}
   */
  const changed = (reply) => {
    if (!succeeded(reply)) return { ok: false, error: 'failed' };
    latest = undefined;
    return { ok: true };
  };

  /**
   * An agent started in a pane's shell.
   * @param {string} pane
   * @param {AgentStart} start
   * @returns {Promise<boolean>} — whether herdr took the keys
   */
  const startIn = async (pane, start) => {
    const at = await paneShell(herdr, pane).run(start.line);
    if (at !== undefined) start.started(pane, at);
    return at !== undefined;
  };

  /**
   * What a new tab starts with. It is asked before the tab is opened: one with nothing to start would be left empty.
   * @param {import('../public/model/herdr.js').TabStart} start
   * @returns {Promise<{ agent: AgentStart | undefined } | undefined>} — agent: none, a shell alone; none at all: this viewer
   *   cannot start it
   */
  const newSession = async (start) => {
    if (start === 'shell') return { agent: undefined };
    const agent = await agents.find((one) => one.launchers.includes(start))?.startOf({ goOn: undefined, launcher: start, variables: [] });
    return agent === undefined ? undefined : { agent };
  };

  /**
   * A session gone on with as it ran.
   * @param {TabAgent | undefined} agent — none: no agent of the viewer's
   * @param {GoOn} goOn
   */
  const goingOn = async (agent, goOn) => agent?.startOf({ goOn, launcher: 'as-it-ran', variables: [] });

  /**
   * The emoji leading a tab's or a workspace's name, used now if it was not there before: a name changed alone uses none.
   * @param {string | undefined} before — the name it had
   * @param {string} name — the one it has now
   */
  const iconUsed = async (before, name) => {
    const icon = splitTabIcon(name).icon;
    if (icon !== undefined && icon !== (before === undefined ? undefined : splitTabIcon(before).icon)) await state.recentIcons.use(icon);
  };

  /**
   * Moves a tab just opened right after the one it is opened from: herdr opens it after its workspace's last tab.
   * @param {import('./herdr.js').HerdrSnapshot} snapshot — herdr as it was before the tab opened
   * @param {string} opened
   * @param {string} from — the tab it is opened from, in the same workspace
   */
  const moveRightAfter = async (snapshot, opened, from) => {
    const workspace = snapshot.tabs.find((known) => known.id === from)?.workspaceId;
    const fromAt = snapshot.tabs.filter((known) => known.workspaceId === workspace).findIndex((known) => known.id === from);
    if (fromAt >= 0) await herdr(['tab', 'move', opened, String(fromAt + 1)]);
  };

  /**
   * A session ended where it runs and started again there; not ended when there is nothing to start it with.
   * @param {string} sessionId
   * @param {'given' | 'none'} variables
   * @param {import('../public/model/herdr.js').RestartLauncher} launcher
   * @returns {Promise<import('../public/model/herdr.js').TabChange>}
   */
  const restartSession = async (sessionId, variables, launcher) => {
    const view = await lookAtHerdr();
    const pane = view?.snapshot.panes.find((one) => view.sessionByPane.get(one.paneId) === sessionId);
    const agent = agentNamed(pane?.agent);
    // a session's id is typed into a shell: one that is no id is not
    if (view === undefined || pane === undefined || agent === undefined || !sessionIdPattern.test(sessionId)) return { ok: false, error: 'failed' };
    if (launcher !== 'as-it-ran' && !agent.launchers.includes(launcher)) return { ok: false, error: 'failed' };
    const start = await agent.startOf({
      goOn: view.fresh.has(pane.paneId) ? undefined : { session: sessionId, as: 'resume' },
      launcher,
      variables: variables === 'given' ? restart.env : [],
    });
    if (start === undefined) return { ok: false, error: 'failed' };
    const started = (await agent.end(pane.paneId, sessionId)) && (await startIn(pane.paneId, start));
    latest = undefined;
    return started ? { ok: true } : { ok: false, error: 'failed' };
  };

  /** Pages that ask at once, or within refreshMs, share one look at herdr. */
  const currentView = () => {
    const now = performance.now(); // unlike the clock of the computer, it is never set back
    if (latest === undefined || now - latest.at >= refreshMs) latest = { at: now, view: lookAtHerdr() };
    return latest.view;
  };

  /**
   * The panes' titles on the page: the one its terminal has — Claude Code and Codex title theirs by the conversation — but
   * for an agent that titles none, the title of the conversation the pane runs; none before its first message, or while the
   * list names none — its tab's name shows then.
   * @param {HerdrView} view
   * @param {typeof listed} readSessions — read only for the titles of such panes
   * @returns {Promise<Map<string, string | undefined>>} — by pane id
   */
  const titlesOf = async ({ snapshot, sessionByPane }, readSessions) => {
    const untitled = snapshot.panes.filter((pane) => agentNamed(pane.agent)?.titlesTerminal === false);
    const sessions = untitled.some((pane) => sessionByPane.has(pane.paneId)) ? await readSessions() : [];
    /** @param {Pane} pane */
    const conversationOf = (pane) => sessions.find(({ id }) => id === sessionByPane.get(pane.paneId));
    return new Map(snapshot.panes.map((pane) => [pane.paneId, untitled.includes(pane) ? conversationOf(pane)?.title : pane.title]));
  };

  return {
    forkedFrom: claude.forkedFrom,
    /**
     * @param {readonly ListedSession[]} sessions — the session list
     * @returns {Promise<SessionWorkspaces>}
     */
    async workspacesOf(sessions) {
      const view = await currentView();
      if (view === undefined) return { herdr: false, sessions: {}, icons: {} };
      const places = await state.history.all();
      /** @param {ListedSession} session */
      const labelOf = ({ id, cwd }) => places[id]?.workspace ?? (cwd === undefined ? undefined : view.byFolder.get(folderKey(cwd)));
      // a session's icon is its workspace's, while the workspace is open
      const iconByLabel = new Map(view.snapshot.workspaces.flatMap((workspace) => {
        const icon = view.icons.get(workspace.id);
        return icon === undefined ? [] : [/** @type {const} */ ([workspace.label, icon])];
      }));
      // Session activity changes insertion order. Keep the same JSON (and tag) while the mappings agree.
      if (lastWorkspaces && sameWorkspaces(lastWorkspaces, sessions, labelOf, iconByLabel)) return lastWorkspaces.reply;
      lastWorkspaces = workspaceListing(sessions, labelOf, iconByLabel);
      return lastWorkspaces.reply;
    },
    /**
     * A new tab beside one — in its workspace, in the folder asked for or else in that of its pane — named, or numbered by
     * herdr, with a shell, or Claude Code or Codex started in it. A folder asked for that is not there opens nothing.
     * @param {string} besideTab
     * @param {import('../public/model/herdr.js').TabStart} start
     * @param {string | undefined} label
     * @param {string | undefined} folder — as typed in the page, ~ for the home folder; none: the pane's beside
     * @returns {Promise<import('../public/model/herdr.js').NewTab>}
     */
    async createTab(besideTab, start, label, folder) {
      const view = await currentView();
      const beside = view?.snapshot.panes.find((pane) => pane.tabId === besideTab);
      if (view === undefined || beside === undefined) return { ok: false, error: 'failed' };
      const asked = folder === undefined ? undefined : typedFolder(folder);
      if (asked !== undefined && !(await isFolderAt(asked))) return { ok: false, error: 'no-folder' };
      const begun = await newSession(start);
      if (begun === undefined) return { ok: false, error: 'failed' };
      const cwd = asked ?? beside.cwd;
      const reply = await herdr(['tab', 'create', '--workspace', beside.workspaceId, ...(cwd === undefined ? [] : ['--cwd', cwd])]);
      const pane = succeeded(reply) ? rootPaneOf(reply.json) : undefined;
      if (pane === undefined) return { ok: false, error: 'failed' };
      latest = undefined;
      const tab = succeeded(reply) ? tabOf(reply.json) : undefined;
      if (tab !== undefined) await moveRightAfter(view.snapshot, tab, besideTab);
      const name = label?.replace(/\s+/g, ' ').trim();
      if (tab !== undefined && name !== undefined && name !== '') {
        await herdr(['tab', 'rename', tab, name]);
        await iconUsed(undefined, name);
      }
      if (begun.agent !== undefined && !(await startIn(pane, begun.agent))) return { ok: false, error: 'failed' };
      return { ok: true, target: `#/pane/${pane}` };
    },
    /**
     * A copy of a tab: a new tab right after it, in its workspace and folder, named "<its name>::<the first number not taken>" — a copy
     * of a copy counted on from the same name — with the session in it forked: Claude Code resumes it as a new session of
     * its own, Codex forks its thread; a tab with no session gets a shell. The page goes to the new tab.
     * @param {string} tabId
     * @returns {Promise<import('../public/model/herdr.js').NewTab>}
     */
    async duplicateTab(tabId) {
      const view = await currentView();
      const tab = view?.snapshot.tabs.find((known) => known.id === tabId);
      const panes = view?.snapshot.panes.filter((pane) => pane.tabId === tabId) ?? [];
      const source = panes.find((pane) => view?.sessionByPane.has(pane.paneId)) ?? panes[0];
      if (view === undefined || tab === undefined || source === undefined) return { ok: false, error: 'failed' };
      const agent = agentNamed(source.agent);
      const session = agent?.forks === true ? view.sessionByPane.get(source.paneId) : undefined;
      // a session's id is typed into a shell: one that is no id is not
      if (session !== undefined && !sessionIdPattern.test(session)) return { ok: false, error: 'failed' };
      const fork = session === undefined ? undefined : await goingOn(agent, { session, as: 'fork' });
      if (session !== undefined && fork === undefined) return { ok: false, error: 'failed' };
      const reply = await herdr(['tab', 'create', '--workspace', source.workspaceId, ...(source.cwd === undefined ? [] : ['--cwd', source.cwd])]);
      const pane = succeeded(reply) ? rootPaneOf(reply.json) : undefined;
      if (pane === undefined) return { ok: false, error: 'failed' };
      latest = undefined;
      const created = succeeded(reply) ? tabOf(reply.json) : undefined;
      if (created !== undefined) await moveRightAfter(view.snapshot, created, tabId);
      const names = view.snapshot.tabs.filter((known) => known.workspaceId === source.workspaceId).map((known) => known.label);
      if (created !== undefined) await herdr(['tab', 'rename', created, copyName(tab.label, names)]);
      if (fork !== undefined && !(await startIn(pane, fork))) return { ok: false, error: 'failed' };
      return { ok: true, target: `#/pane/${pane}` };
    },
    /**
     * A new workspace, named on one line, in a folder — ~ for the home folder — with a shell, or Claude Code or Codex
     * started in it. A folder that is not there is made first when asked, with the folders above it.
     * @param {string} label
     * @param {string} folder
     * @param {import('../public/model/herdr.js').TabStart} start
     * @param {import('../public/model/herdr.js').MissingFolder} missing
     * @returns {Promise<import('../public/model/herdr.js').NewWorkspace>}
     */
    async createWorkspace(label, folder, start, missing) {
      const name = onOneLine(label);
      if (name === '') return { ok: false, error: 'empty' };
      const cwd = typedFolder(folder);
      const isFolder = await isFolderAt(cwd);
      if (!isFolder && (missing === 'refuse' || !isAbsolute(cwd))) return { ok: false, error: 'no-folder' };
      const begun = await newSession(start);
      if (begun === undefined) return { ok: false, error: 'failed' };
      if (!isFolder && !(await mkdir(cwd, { recursive: true }).then(() => true, () => false))) return { ok: false, error: 'not-created' };
      const reply = await herdr(['workspace', 'create', '--label', name, '--cwd', cwd]);
      const pane = succeeded(reply) ? rootPaneOf(reply.json) : undefined;
      if (pane === undefined) return { ok: false, error: 'failed' };
      latest = undefined;
      if (begun.agent !== undefined && !(await startIn(pane, begun.agent))) return { ok: false, error: 'failed' };
      return { ok: true, target: `#/pane/${pane}` };
    },
    /**
     * Names a tab, as herdr's own rename does.
     * @param {string} tabId
     * @param {string} label
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async renameTab(tabId, label) {
      // a tab's name is one line
      const name = onOneLine(label);
      if (name === '') return { ok: false, error: 'empty' };
      const before = (await currentView())?.snapshot.tabs.find((tab) => tab.id === tabId)?.label;
      const outcome = changed(await herdr(['tab', 'rename', tabId, name]));
      if (outcome.ok) await iconUsed(before, name);
      return outcome;
    },
    /**
     * Moves a tab among its workspace's tabs, as herdr does when one is dragged in its own bar.
     * @param {string} tabId
     * @param {number} place — between the tabs as they stand: 0 before the first, their count after the last
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async moveTab(tabId, place) {
      return changed(await herdr(['tab', 'move', tabId, String(place)]));
    },
    /**
     * Moves a workspace among the others, as herdr does when one is dragged in its own list.
     * @param {string} workspaceId
     * @param {number} place — between the workspaces as they stand: 0 before the first, their count after the last
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async moveWorkspace(workspaceId, place) {
      return changed(await herdr(['workspace', 'move', workspaceId, String(place)]));
    },
    /**
     * Moves a tab into another workspace, after its tabs: herdr moves its first pane into a new tab there, named as the tab
     * was — one nobody named, numbered by herdr by its place, numbered there anew — and its other panes into that tab beside
     * it; what runs in them goes on, their panes' ids new. herdr closes the workspace it leaves when it was its last tab.
     * @param {string} tabId
     * @param {string} workspaceId — where it goes: another workspace
     * @returns {Promise<import('../public/model/herdr.js').TabMoved>}
     */
    async moveTabToWorkspace(tabId, workspaceId) {
      const view = await currentView();
      const tab = view?.snapshot.tabs.find((known) => known.id === tabId);
      const [first, ...rest] = view?.snapshot.panes.filter((pane) => pane.tabId === tabId) ?? [];
      const there = view?.snapshot.workspaces.some((workspace) => workspace.id === workspaceId) ?? false;
      if (view === undefined || tab === undefined || first === undefined || !there || tab.workspaceId === workspaceId) return { ok: false, error: 'failed' };
      const place = view.snapshot.tabs.filter((known) => known.workspaceId === tab.workspaceId).findIndex((known) => known.id === tabId);
      const named = tab.label !== String(place + 1);
      const moved = await herdr(['pane', 'move', first.paneId, '--new-tab', '--workspace', workspaceId, ...(named ? ['--label', tab.label] : []), '--no-focus']);
      latest = undefined;
      const told = succeeded(moved) ? moved.json : undefined;
      const created = createdTabOf(told);
      if (created === undefined) return { ok: false, error: 'failed' };
      // its lamps stay off under the id herdr gives it there; a look at herdr meanwhile had them on
      if (view.unlitTabs.has(tabId)) {
        // the log tells when they cannot be kept off, and the tab's other panes are still to be moved
        await state.unlitTabs.add(created).catch(() => undefined);
        latest = undefined;
      }
      const panes = [...paneMovedOf(first.paneId, told)];
      for (const pane of rest) {
        const beside = await herdr(['pane', 'move', pane.paneId, '--tab', created, '--split', 'right', '--no-focus']);
        if (!succeeded(beside)) return { ok: false, error: 'failed' };
        panes.push(...paneMovedOf(pane.paneId, beside.json));
      }
      return { ok: true, panes };
    },
    /**
     * Names a workspace, as herdr's own rename does.
     * @param {string} workspaceId
     * @param {string} label
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async renameWorkspace(workspaceId, label) {
      // a workspace's name is one line
      const name = onOneLine(label);
      if (name === '') return { ok: false, error: 'empty' };
      const view = await currentView();
      const before = view === undefined ? undefined : workspaceLabels(view.snapshot).get(workspaceId);
      const outcome = changed(await herdr(['workspace', 'rename', workspaceId, name]));
      if (outcome.ok) await iconUsed(before, name);
      return outcome;
    },
    /**
     * A workspace's icon picked by hand — one its name cannot hold, Lucide's — kept for its folder, or taken back.
     * @param {string} workspaceId
     * @param {string | undefined} icon — as kept (model/icon-choice.js); none: one at random again
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async setWorkspaceIcon(workspaceId, icon) {
      const view = await currentView();
      const folder = view === undefined ? undefined : workspaceFolder(view.snapshot, workspaceId);
      if (folder === undefined) return { ok: false, error: 'failed' };
      await state.workspaceIcons.setIcon(folder, icon);
      if (icon !== undefined) await state.recentIcons.use(icon);
      latest = undefined;
      return { ok: true };
    },
    /**
     * Hides a workspace from the page's list — that one alone, kept by its id — until shown again.
     * @param {string} workspaceId
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async hideWorkspace(workspaceId) {
      const view = await currentView();
      if (view?.snapshot.workspaces.some((workspace) => workspace.id === workspaceId) !== true) return { ok: false, error: 'failed' };
      await state.hiddenWorkspaces.add(workspaceId);
      latest = undefined;
      return { ok: true };
    },
    /**
     * Shows a hidden workspace in the page's list again.
     * @param {string} workspaceId
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async showWorkspace(workspaceId) {
      const view = await currentView();
      if (view?.snapshot.workspaces.some((workspace) => workspace.id === workspaceId) !== true) return { ok: false, error: 'failed' };
      await state.hiddenWorkspaces.delete(workspaceId);
      latest = undefined;
      return { ok: true };
    },
    /**
     * Puts a workspace in a group of the page's list, made if it is not there, or in none.
     * @param {string} workspaceId
     * @param {string | undefined} name
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async groupWorkspace(workspaceId, name) {
      const group = name === undefined ? undefined : onOneLine(name);
      if (group === '') return { ok: false, error: 'empty' };
      const view = await currentView();
      if (view?.snapshot.workspaces.some((workspace) => workspace.id === workspaceId) !== true) return { ok: false, error: 'failed' };
      await state.workspaceGroups.put(workspaceId, group);
      latest = undefined;
      return { ok: true };
    },
    /**
     * Renames a group of the page's list; given the name of another one, it joins that one.
     * @param {string} name
     * @param {string} to
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async renameGroup(name, to) {
      const renamed = onOneLine(to);
      if (renamed === '') return { ok: false, error: 'empty' };
      await state.workspaceGroups.rename(name, renamed);
      latest = undefined;
      return { ok: true };
    },
    /**
     * Moves a group of the page's list among the others.
     * @param {string} name
     * @param {string | undefined} before — the group it goes before; none: after them all
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async moveGroup(name, before) {
      await state.workspaceGroups.move(name, before);
      latest = undefined;
      return { ok: true };
    },
    /**
     * Turns a tab's lamps off in the page, whatever its agents do, or on again.
     * @param {string} tabId
     * @param {'on' | 'off'} lamps
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async setTabLamps(tabId, lamps) {
      const view = await currentView();
      if (view?.snapshot.tabs.some((tab) => tab.id === tabId) !== true) return { ok: false, error: 'failed' };
      await (lamps === 'off' ? state.unlitTabs.add(tabId) : state.unlitTabs.delete(tabId));
      latest = undefined;
      return { ok: true };
    },
    /**
     * Hides a pane's session from the page's list until its agent changes state.
     * @param {string} paneId
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async hidePane(paneId) {
      const view = await currentView();
      const pane = view?.snapshot.panes.find((one) => one.paneId === paneId);
      if (pane === undefined) return { ok: false, error: 'failed' };
      await state.hiddenPanes.set(pane.paneId, pane.activity ?? null);
      latest = undefined;
      return { ok: true };
    },
    /**
     * Shows every pane hidden again, before its agent changes state.
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async showHidden() {
      await state.hiddenPanes.clear();
      latest = undefined;
      return { ok: true };
    },
    /**
     * Closes a workspace with its tabs: what runs in them stops — Claude Code sessions can be resumed, their
     * transcripts stay.
     * @param {string} workspaceId
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async closeWorkspace(workspaceId) {
      return changed(await herdr(['workspace', 'close', workspaceId]));
    },
    /**
     * Closes a tab: what runs in it stops — a Claude Code session can be resumed, its transcript stays.
     * @param {string} tabId
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async closeTab(tabId) {
      return changed(await herdr(['tab', 'close', tabId]));
    },
    /**
     * Takes herdr to a tab — its workspace with it — as a click on it in herdr would.
     * @param {string} tabId
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async focusTab(tabId) {
      return changed(await herdr(['tab', 'focus', tabId]));
    },
    /**
     * A session restarted where it runs: its agent ended — its turn and its background commands with it — and started
     * again in its tab, resuming it; one before its first message starts anew, with no conversation to go on with yet.
     * Claude Code starts with the variables given (--restart-env) set ahead of it, or none, and in the launcher it ran in,
     * or in the one asked. A session running in no herdr tab, one the viewer has nothing to start with, or whose agent did
     * not end, is not restarted: nothing is typed over an agent still there. Asked again while it is being restarted — on
     * another device — it is restarted once; one asked to start it another way is refused.
     * @param {string} sessionId
     * @param {'given' | 'none'} variables — those given set ahead of Claude Code, or none: a plain restart
     * @param {import('../public/model/herdr.js').RestartLauncher} launcher
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async restart(sessionId, variables, launcher) {
      const how = `${variables} ${launcher}`;
      const underWay = restarts.get(sessionId);
      if (underWay !== undefined) return underWay.how === how ? underWay.outcome : { ok: false, error: 'failed' };
      const outcome = restartSession(sessionId, variables, launcher).finally(() => restarts.delete(sessionId));
      restarts.set(sessionId, { how, outcome });
      return outcome;
    },
    /**
     * A session's agent quit to its tab's shell: what runs over the shell ends, its turn and its background commands with
     * it; the tab stays, at its shell's prompt. A session in no herdr tab, or a pane whose shell herdr does not tell, is
     * not touched.
     * @param {string} sessionId
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async exit(sessionId) {
      const view = await currentView();
      const pane = view?.snapshot.panes.find((one) => view.sessionByPane.get(one.paneId) === sessionId);
      if (pane === undefined) return { ok: false, error: 'failed' };
      const ended = await paneShell(herdr, pane.paneId).clear(restart.endProcess);
      latest = undefined;
      return ended ? { ok: true } : { ok: false, error: 'failed' };
    },
    /**
     * A closed session opened again where it ran: a new tab of its workspace — the workspace opened again if it is gone,
     * or named after the folder for a session never seen in herdr — named as the tab was, or as a copy of it while it is
     * open, in its folder, Claude Code — or Codex — resuming it there. The page stays on the session's feed.
     * @param {string} sessionId
     * @param {string | undefined} cwd — the session's folder, as its transcript tells it
     * @param {import('../public/model/composer.js').Agent} agent — whose session
     * @returns {Promise<import('../public/model/herdr.js').NewTab>}
     */
    async reopen(sessionId, cwd, agent) {
      const view = await currentView();
      const place = (await state.history.all())[sessionId];
      const folder = place?.folder ?? cwd;
      const label = place?.workspace ?? (folder === undefined ? undefined : folderName(folder));
      if (view === undefined || folder === undefined || label === undefined) return { ok: false, error: 'failed' };
      const start = await goingOn(agentNamed(agent), { session: sessionId, as: 'resume' });
      if (start === undefined) return { ok: false, error: 'failed' };
      const workspace = view.snapshot.workspaces.find((known) => known.label === label);
      const reply = await herdr(workspace === undefined ? ['workspace', 'create', '--label', label, '--cwd', folder] : ['tab', 'create', '--workspace', workspace.id, '--cwd', folder]);
      const pane = succeeded(reply) ? rootPaneOf(reply.json) : undefined;
      if (pane === undefined) return { ok: false, error: 'failed' };
      latest = undefined;
      const tab = succeeded(reply) ? tabOf(reply.json) : undefined;
      const names = view.snapshot.tabs.filter((known) => known.workspaceId === workspace?.id).map((known) => known.label);
      // a tab nobody named went by its number, which the new tab has a new one of; one still open — another conversation
      // going on in it — is copied
      if (tab !== undefined && place?.tab !== undefined && !/^\d+$/.test(place.tab)) await herdr(['tab', 'rename', tab, names.includes(place.tab) ? copyName(place.tab, names) : place.tab]);
      if (!(await startIn(pane, start))) return { ok: false, error: 'failed' };
      return { ok: true, target: `#/${sessionId}` };
    },
    /**
     * A tab with nothing running in it — its shell at its prompt, as herdr brings tabs back after a restart of the
     * computer — goes on with the conversation that ran last in it (model/history.js): Claude Code resumes it there,
     * through GPT when it ran so, or Codex does, or agy; a tab the history does not know goes on with its folder's latest
     * Claude Code conversation, as claude --continue would, resumed by its id. Nothing is typed into a tab where
     * something runs, nor is a conversation Claude Code or agy runs anywhere now started twice.
     * @param {string} tabId
     * @param {readonly Pick<import('./sessions.js').SessionInfo, 'id' | 'agent' | 'cwd' | 'kind' | 'modifiedAt'>[]} sessions
     *   — the session list: whose each session is, and the folder's latest
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async continueTab(tabId, sessions) {
      const view = await currentView();
      if (view === undefined) return { ok: false, error: 'failed' };
      const tab = view.snapshot.tabs.find((known) => known.id === tabId);
      const workspace = tab === undefined ? undefined : workspaceLabels(view.snapshot).get(tab.workspaceId);
      const panes = view.snapshot.panes.filter((pane) => pane.tabId === tabId);
      const [pane] = panes;
      if (tab === undefined || workspace === undefined || pane === undefined) return { ok: false, error: 'failed' };
      const next = tabToContinue(await state.history.all(), sessions, { workspace, tab: tab.label, folder: pane.cwd });
      if (next.kind === 'running' || next.kind === 'none') return { ok: false, error: 'failed' };
      const session = next.session;
      // a session's id is typed into a shell: one that is no id is not
      if (!sessionIdPattern.test(session)) return { ok: false, error: 'failed' };
      for (const agent of agents) if (await agent.hasOpen?.(session)) return { ok: false, error: 'failed' };
      for (const one of panes) if ((await paneShell(herdr, one.paneId).isAtPrompt()) !== true) return { ok: false, error: 'failed' };
      latest = undefined;
      const whose = sessions.find((listed) => listed.id === session)?.agent ?? 'claude';
      const start = await goingOn(agentNamed(whose), { session, as: 'resume' });
      return start !== undefined && (await startIn(pane.paneId, start)) ? { ok: true } : { ok: false, error: 'failed' };
    },
    /**
     * Where the sessions ran in herdr, the ones closed since included. An open session's place leaves out when it was
     * last seen — it is seen now: the reply stays the same while nothing changes, and the page's poll of it comes back
     * as 304.
     * @returns {Promise<import('../public/model/history.js').History>}
     */
    async history() {
      await currentView();
      return Object.fromEntries(Object.entries(await state.history.all()).map(([session, place]) => [session, place.open ? { ...place, lastSeen: undefined } : place]));
    },
    /**
     * Where a Codex session runs, for the composer to type into it.
     * @param {string} sessionId
     * @param {'pane' | 'all'} [scope] A screen reader has no use for a thread outside herdr.
     * @returns {Promise<AgentPlace>}
     */
    async codexPlace(sessionId, scope = 'all') {
      const view = await currentView();
      const place = placeIn(view, codex, sessionId);
      if (place !== undefined) return place;
      // a side conversation: in its thread's pane, the right column
      const beside = view?.snapshot.panes.find((one) => view.sideByPane.get(one.paneId) === sessionId);
      if (beside !== undefined) return { found: 'pane', pane: beside.paneId, working: beside.status === 'working', column: 'side' };
      if (scope === 'pane') return { found: 'none' };
      return (await codexThreads()).some((thread) => thread.id === sessionId) ? { found: 'elsewhere' } : { found: 'none' };
    },
    /**
     * The side conversation open beside a Codex thread — its /btw, a session of its own — none while none is.
     * @param {string} sessionId — the thread's
     * @returns {Promise<string | undefined>}
     */
    async codexSideOf(sessionId) {
      const view = await currentView();
      const pane = view?.snapshot.panes.find((one) => view.sessionByPane.get(one.paneId) === sessionId);
      return pane === undefined ? undefined : view?.sideByPane.get(pane.paneId);
    },
    /**
     * Where agy runs a conversation, for the composer to type into it: in its pane; elsewhere — a program's run, a pane
     * not told apart from another agy's in its folder; or closed.
     * @param {string} sessionId
     * @returns {Promise<AgentPlace>}
     */
    async agyPlace(sessionId) {
      return placeIn(await currentView(), agy, sessionId) ?? { found: (await agy.hasOpen?.(sessionId)) === true ? 'elsewhere' : 'none' };
    },
    /** @returns {Promise<import('../public/model/herdr.js').HerdrLayout>} */
    async layout(readSessions = listed) {
      const view = await currentView();
      if (view === undefined) return { herdr: false, workspaces: [] };
      const titles = await titlesOf(view, readSessions);
      const recent = await state.recentIcons.all();
      return {
        herdr: true,
        ...(claude.launchers.includes('claude-gpt') ? { claudeGpt: true } : {}),
        ...(agy.launchers.includes('agy') ? { agy: true } : {}),
        ...(restart.env.length === 0 ? {} : { restartEnv: restart.env.map(({ name, value }) => `${name}=${value}`) }),
        ...(recent.length === 0 ? {} : { recentIcons: recent }),
        ...(view.groups.length === 0 ? {} : { groups: view.groups.map((group) => group.name) }),
        workspaces: layoutOf(view, titles),
      };
    },
  };
}

/**
 * Sort only when rebuilding, and only the sessions with a workspace. A lookup for a single session can
 * replace the last listing between polls, so a rebuilt mapping must also have deterministic key order.
 * @param {readonly ListedSession[]} sessions
 * @param {(session: ListedSession) => string | undefined} labelOf
 * @param {ReadonlyMap<string, string>} iconByLabel
 * @returns {{ count: number, reply: SessionWorkspaces }}
 */
function workspaceListing(sessions, labelOf, iconByLabel) {
  const found = sessions.flatMap((session) => {
    const label = labelOf(session);
    return label === undefined ? [] : [/** @type {const} */ ([session.id, label])];
  });
  found.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const iconed = found.flatMap(([id, label]) => {
    const icon = iconByLabel.get(label);
    return icon === undefined ? [] : [/** @type {const} */ ([id, icon])];
  });
  return { count: found.length, reply: { herdr: true, sessions: Object.fromEntries(found), icons: Object.fromEntries(iconed) } };
}

/**
 * @param {ReturnType<typeof workspaceListing>} previous
 * @param {readonly ListedSession[]} sessions
 * @param {(session: ListedSession) => string | undefined} labelOf
 * @param {ReadonlyMap<string, string>} iconByLabel
 */
function sameWorkspaces(previous, sessions, labelOf, iconByLabel) {
  let count = 0;
  for (const session of sessions) {
    const label = labelOf(session);
    if (label === undefined) continue;
    if (previous.reply.sessions[session.id] !== label || previous.reply.icons[session.id] !== iconByLabel.get(label)) return false;
    count++;
  }
  return count === previous.count;
}

/**
 * The pane an agent runs a session in; none when it runs it in no pane told apart.
 * @param {HerdrView | undefined} view
 * @param {TabAgent} agent
 * @param {string} sessionId
 * @returns {AgentPlace | undefined}
 */
function placeIn(view, agent, sessionId) {
  const pane = view?.snapshot.panes.find((one) => one.agent === agent.name && view.sessionByPane.get(one.paneId) === sessionId);
  return pane === undefined ? undefined : { found: 'pane', pane: pane.paneId, working: pane.status === 'working' };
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

/**
 * Tells the panes that stay hidden from the page's list, by their ids: their agents are idle or done, and have not changed
 * state since they were hidden.
 * @param {readonly Pane[]} panes
 * @param {Readonly<Record<string, number | null>>} hiddenAt — tells herdr's count of an agent's changes when its pane was
 *   hidden, by the pane's id. It is null where herdr tells none
 * @returns {ReadonlySet<string>}
 */
function stillHidden(panes, hiddenAt) {
  const hidden = panes.filter((pane) => (pane.status === 'idle' || pane.status === 'done') && hiddenAt[pane.paneId] === (pane.activity ?? null));
  return new Set(hidden.map((pane) => pane.paneId));
}

/**
 * The groups with a workspace open in herdr, in their order.
 * @param {readonly import('./workspace-groups.js').WorkspaceGroup[]} groups
 * @param {import('./herdr.js').HerdrSnapshot} snapshot
 */
function groupsOpen(groups, snapshot) {
  const open = new Set(snapshot.workspaces.map((workspace) => workspace.id));
  return groups.filter((group) => group.workspaces.some((id) => open.has(id)));
}

/**
 * The group a workspace is in, for the page.
 * @param {readonly import('./workspace-groups.js').WorkspaceGroup[]} groups
 * @param {string} workspaceId
 * @returns {{ group?: string }}
 */
function groupedIn(groups, workspaceId) {
  const group = groups.find((one) => one.workspaces.includes(workspaceId));
  return group === undefined ? {} : { group: group.name };
}

/**
 * herdr's workspaces and tabs in its own order — the workspaces by their numbers, the tabs as herdr lists them: a tab
 * keeps the number it was opened with when it is moved — with the panes in each tab.
 * @param {HerdrView} view
 * @param {ReadonlyMap<string, string | undefined>} titles — the panes', by id
 * @returns {import('../public/model/herdr.js').HerdrWorkspace[]}
 */
function layoutOf(view, titles) {
  const { snapshot, icons, hiddenWorkspaces, unlitTabs, groups } = view;
  const byNumber = (/** @type {{ number: number }} */ a, /** @type {{ number: number }} */ b) => a.number - b.number;
  return [...snapshot.workspaces].sort(byNumber).map((workspace) => ({
    id: workspace.id,
    number: workspace.number,
    label: workspace.label,
    ...(icons.has(workspace.id) ? { icon: icons.get(workspace.id) } : {}),
    status: workspace.status,
    activeTab: workspace.activeTab,
    ...(hiddenWorkspaces.has(workspace.id) ? { hidden: true } : {}),
    ...groupedIn(groups, workspace.id),
    tabs: snapshot.tabs
      .filter((tab) => tab.workspaceId === workspace.id)
      .map((tab) => {
        const panes = snapshot.panes.filter((pane) => pane.tabId === tab.id);
        const folder = panes[0]?.cwd;
        return {
          id: tab.id,
          number: tab.number,
          label: tab.label,
          status: tab.status,
          ...(folder === undefined ? {} : { folder }),
          ...(unlitTabs.has(tab.id) ? { lamps: 'off' } : {}),
          // the first pane's folder is told as its tab's
          panes: panes.map((pane, index) => shownPane(view, pane, { title: titles.get(pane.paneId), folder: index === 0 ? undefined : pane.cwd })),
        };
      }),
  }));
}

/**
 * A pane as the page is told of it.
 * @param {HerdrView} view
 * @param {Pane} pane
 * @param {{ title: string | undefined, folder: string | undefined }} told
 * @returns {import('../public/model/herdr.js').HerdrPane}
 */
function shownPane({ sessionByPane, sideByPane, hidden }, pane, { title, folder }) {
  const side = sideByPane.get(pane.paneId);
  return {
    id: pane.paneId,
    ...(folder === undefined ? {} : { folder }),
    agent: pane.agent,
    status: pane.status,
    title,
    session: sessionByPane.get(pane.paneId),
    size: pane.size,
    activity: pane.activity,
    ...(pane.completedAt === undefined ? {} : { completedAt: pane.completedAt }),
    ...(hidden.has(pane.paneId) ? { hidden: true } : {}),
    ...(side === undefined ? {} : { side }),
  };
}

/**
 * A workspace's folder: the one most of its panes are in — a tab may be opened elsewhere by the way — as its first such
 * pane writes it; even, the one its first tab's pane is in, panes of no tab after; none without a pane.
 * @param {import('./herdr.js').HerdrSnapshot} snapshot
 * @param {string} workspaceId
 * @returns {string | undefined}
 */
function workspaceFolder(snapshot, workspaceId) {
  const tabNumbers = new Map(snapshot.tabs.map((tab) => [tab.id, tab.number]));
  const order = (/** @type {Pane} */ pane) => (pane.tabId === undefined ? Infinity : (tabNumbers.get(pane.tabId) ?? Infinity));
  const panes = snapshot.panes.filter((pane) => pane.workspaceId === workspaceId && pane.cwd !== undefined).sort((a, b) => order(a) - order(b));
  /** @type {Map<string, { cwd: string, count: number }>} — in the order first met */
  const byFolder = new Map();
  for (const pane of panes) {
    if (pane.cwd === undefined) continue;
    const key = folderKey(pane.cwd);
    const known = byFolder.get(key);
    byFolder.set(key, { cwd: known?.cwd ?? pane.cwd, count: (known?.count ?? 0) + 1 });
  }
  let most;
  for (const folder of byFolder.values()) if (most === undefined || folder.count > most.count) most = folder;
  return most?.cwd;
}

/**
 * @param {import('./herdr.js').HerdrSnapshot} snapshot
 * @returns {Map<string, string>} — workspace names by id
 */
function workspaceLabels(snapshot) {
  return new Map(snapshot.workspaces.map((workspace) => [workspace.id, workspace.label]));
}

/**
 * The workspace of each folder where panes of just one workspace are open.
 * @param {readonly Pane[]} panes
 * @param {ReadonlyMap<string, string>} labels — workspace names by id
 * @returns {Map<string, string>} — by folderKey
 */
function workspaceByFolder(panes, labels) {
  /** @type {Map<string, Set<string>>} */
  const byFolder = new Map();
  for (const pane of panes) {
    const label = labels.get(pane.workspaceId);
    if (pane.cwd === undefined || label === undefined) continue;
    const key = folderKey(pane.cwd);
    byFolder.set(key, new Set([...(byFolder.get(key) ?? []), label]));
  }
  return new Map([...byFolder].flatMap(([folder, found]) => (found.size === 1 ? [...found].map((label) => /** @type {const} */ ([folder, label])) : [])));
}


/**
 * The pane a new tab opened with, as herdr's tab.create tells it.
 * @param {unknown} json
 * @returns {string | undefined}
 */
function rootPaneOf(json) {
  const result = isRecord(json) && isRecord(json.result) ? json.result : undefined;
  return result !== undefined && isRecord(result.root_pane) ? text(result.root_pane.pane_id) : undefined;
}

/**
 * The tab herdr made for a pane it moved into a new tab, as it tells it.
 * @param {unknown} json — the `herdr pane move` reply
 * @returns {string | undefined}
 */
function createdTabOf(json) {
  const result = isRecord(json) && isRecord(json.result) && isRecord(json.result.move_result) ? json.result.move_result : undefined;
  return result !== undefined && isRecord(result.created_tab) ? text(result.created_tab.tab_id) : undefined;
}

/**
 * A folder as typed in the page: the spaces around it dropped, ~ ahead of it the home folder.
 * @param {string} folder
 * @returns {string}
 */
function typedFolder(folder) {
  return folder.trim().replace(/^~(?=$|[\\/])/, homedir());
}

/**
 * @param {string} path
 * @returns {Promise<boolean>} — whether it is a folder there, a whole path to it
 */
async function isFolderAt(path) {
  return isAbsolute(path) && (await stat(path).then((found) => found.isDirectory(), () => false));
}

/**
 * A pane herdr moved, under the new id it gave it, as it tells it.
 * @param {string} from — its id before
 * @param {unknown} json — the `herdr pane move` reply
 * @returns {import('../public/model/herdr.js').PaneMoved[]} — none: herdr told no new id
 */
function paneMovedOf(from, json) {
  const result = isRecord(json) && isRecord(json.result) && isRecord(json.result.move_result) ? json.result.move_result : undefined;
  const to = result !== undefined && isRecord(result.pane) ? text(result.pane.pane_id) : undefined;
  return to === undefined ? [] : [{ from, to }];
}

/**
 * The tab a new tab or workspace opened with, as herdr tells it.
 * @param {unknown} json
 * @returns {string | undefined}
 */
function tabOf(json) {
  const result = isRecord(json) && isRecord(json.result) ? json.result : undefined;
  return result !== undefined && isRecord(result.tab) ? text(result.tab.tab_id) : undefined;
}

/**
 * The last part of a folder's path: what a workspace opened for it is named.
 * @param {string} folder
 * @returns {string | undefined}
 */
function folderName(folder) {
  return folder.split(/[\\/]/).filter((part) => part !== '').at(-1);
}

/** A session's id, as Claude Code, Codex and Antigravity CLI make them. */
const sessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The name of a tab's copy: "<its name>::<n>", n the first number the workspace's tabs leave free; a copy of a copy is
 * counted on from the same name — "checkout fix::1" copied is "checkout fix::2", or on.
 * @param {string} label
 * @param {readonly string[]} names — of the workspace's tabs
 * @returns {string}
 */
function copyName(label, names) {
  const base = label.replace(/::.*$/s, '').trim();
  const taken = new Set(names.flatMap((name) => (name.startsWith(`${base}::`) ? [name.slice(base.length + 2)] : [])));
  let number = 1;
  while (taken.has(String(number))) number++;
  return `${base}::${number}`;
}
