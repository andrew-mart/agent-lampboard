// @ts-check
// What herdr shows, as the page needs it: its workspaces, their tabs and panes, the session each pane runs — and which herdr
// workspace each session belongs to, for grouping and searching the session list. Which session a pane runs, and how one is
// started, gone on with and ended in a tab, is each agent's own: claude-tabs.js, codex-tabs.js, agy-tabs.js.
// A session seen running keeps its workspace in a file after it ends; one never seen running is put into the workspace
// whose panes are open in its folder, if just one workspace has panes there.
import { mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { onOneLine } from '../public/model/herdr.js';
import { isRecord, text } from '../public/model/narrow.js';
import { agyInTabs } from './agy-tabs.js';
import { claudeInTabs } from './claude-tabs.js';
import { codexInTabs } from './codex-tabs.js';
import { folderKey } from './folders.js';
import { succeeded } from './herdr.js';
import { paneShell } from './pane-shell.js';
import { createSessionPanes } from './session-panes.js';
import { acceptTrust } from './trust.js';
import { createTurnsByPlace } from './turns.js';
import { tabToContinue } from '../public/model/history.js';
import { splitTabIcon } from '../public/model/tab-icon.js';

/**
 * @typedef {{ id: string, cwd: string | undefined }} ListedSession
 * @typedef {{ herdr: boolean, sessions: Readonly<Record<string, string>>, icons: Readonly<Record<string, string>> }} SessionWorkspaces — the
 *   /api/workspaces reply.
 *   herdr: whether herdr answers; without it the page shows no workspaces. sessions: the workspace's name, by session id
 * @typedef {import('./herdr.js').Pane} Pane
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
 * @property {ReadonlyMap<string, string>} byFolder — the workspace of each folder
 * @property {ReadonlyMap<string, string>} icons — by workspace id
 * @property {ReadonlySet<string>} hidden — the panes hidden from the page's list
 * @property {ReadonlySet<string>} hiddenWorkspaces — the workspaces hidden from it, by id
 * @property {ReadonlySet<string>} unlitTabs — the tabs whose lamps are off, by id
 * @property {readonly import('./workspace-groups.js').WorkspaceGroup[]} groups — those with a workspace open
 */

/**
 * An agent in herdr's tabs, as the view needs it: how its sessions are told in the panes, and how they are started, gone on
 * with and ended there. There is one adapter for each agent, and all that is that agent's own is in it.
 * @typedef {import('./session-panes.js').PaneAgent & StartedAgent} TabAgent
 *
 * @typedef {object} StartedAgent
 * @property {readonly Exclude<import('../public/model/herdr.js').TabStart, 'shell'>[]} launchers — the starts of a new tab
 *   that start it; an empty list: this viewer cannot
 * @property {string} [program] - its native program, to be ended by name: npm's launcher may be in front of it (end-process.js)
 * @property {boolean} forks — whether its sessions can be forked; a copy of the tab has a shell otherwise
 * @property {boolean} titlesTerminal — whether its terminal's title is the conversation's
 * @property {boolean} tellsWhatIsOpen — whether a session it tells open is open: one that cannot tell for certain may take a
 *   closed one for open
 * @property {(asked: StartAsked) => Promise<AgentStart | undefined>} startOf — none: this viewer cannot start it so. A session
 *   before its first message, of which nothing is kept to go on with, is started anew
 * @property {(pane: string, session: string) => Promise<boolean>} end — the session's agent ended in its pane, the shell
 *   there back to take a command
 */

/**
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
 * @property {import('./codex-live.js').CodexPrompts} [codexPrompts] - tell Codex's threads of one name apart
 * @property {import('./viewer-state.js').ViewerState} state — is what the viewer keeps itself, some of it for herdr's
 *   panes, tabs and workspaces
 * @property {number} refreshMs — herdr is asked at most this often
 * @property {{ looks: number, stepMs: number }} trust — tells how long the question whether to trust a folder is waited for
 * @property {string} claudeCommand — starts Claude Code in a new tab
 * @property {string | undefined} [claudeGptCommand] - starts it through GPT, which is offered only when this is given
 * @property {((session: string) => Promise<import('./claude-model.js').LastAnswer | undefined>) | undefined} [claudeModelOf] -
 *   tells a session's last answer, for the model that it came from
 * @property {(session: string) => Promise<boolean>} [hasTranscript] - tells whether a Claude Code session has a transcript to
 *   go on with, which it has none of before its first message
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
 * @property {ReturnType<typeof createTurnsByPlace>} [turns] - are shared with what the page types into the sessions (composer.js)
 */

/** @param {HerdrViewParts} parts */
export function createHerdrView({
  herdr,
  readRecords,
  codexThreads,
  codexPrompts = { last: async () => undefined, has: async () => false },
  state,
  refreshMs,
  trust,
  claudeCommand,
  claudeGptCommand,
  claudeModelOf = async () => undefined,
  hasTranscript = async () => true,
  codexCommand,
  agyCommand,
  agyRuns = async () => [],
  agySeen = () => undefined,
  listed = async () => [],
  restart = noRestarting,
  turns = createTurnsByPlace(),
}) {
  /** @type {{ count: number, reply: SessionWorkspaces } | undefined} */
  let lastWorkspaces;
  /** The last look at herdr; its view: none without herdr. @type {{ at: number, view: Promise<HerdrView | undefined> } | undefined} */
  let latest;
  /**
   * The sessions being started, and how, until each shows in its pane; whether its agent was started is told at once.
   * @type {Map<string, { how: string, isStarted: Promise<boolean> }>}
   */
  const starting = new Map();

  /** @param {string} pane */
  const trustFolder = (pane) => void acceptTrust(herdr, pane, trust).catch(() => undefined); // herdr gone meanwhile: nothing to answer
  const claude = claudeInTabs({ readRecords, command: claudeCommand, gptCommand: claudeGptCommand, answerOf: claudeModelOf, hasTranscript, history: state.history.all, restart, trustFolder });
  const codex = codexInTabs({ herdr, threads: codexThreads, prompts: codexPrompts, command: codexCommand, history: state.history.all, restart });
  const agy = agyInTabs({ herdr, runs: agyRuns, seen: agySeen, command: agyCommand, compact: state.agyCompact, restart, trustFolder });
  /** @type {readonly TabAgent[]} */
  const agents = [claude, agy, codex];
  const sessionPanes = createSessionPanes({ herdr, agents, refreshMs });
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
    const seen = await sessionPanes.look();
    if (seen === undefined) return undefined;
    const { snapshot, sessions, fresh, sides, throughGpt } = seen;
    await rememberRunning(snapshot, sessions, throughGpt);
    return {
      snapshot,
      sessionByPane: new Map([...sessions, ...fresh]),
      sideByPane: sides,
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
   * A tab or a workspace opened, for the page to see at its next look.
   * @param {readonly string[]} args — herdr's command
   * @returns {Promise<{ pane: string, tab: string | undefined } | undefined>} — none: herdr did not open it
   */
  const opened = async (...args) => {
    const reply = await herdr(args);
    const pane = succeeded(reply) ? rootPaneOf(reply.json) : undefined;
    if (!succeeded(reply) || pane === undefined) return undefined;
    latest = undefined;
    return { pane, tab: tabOf(reply.json) };
  };

  /**
   * An agent started in a pane's shell.
   * @param {string} pane
   * @param {AgentStart | 'shell'} start — shell: that alone, with nothing started in it
   * @returns {Promise<boolean>} — whether herdr took the keys
   */
  const startIn = async (pane, start) => {
    if (start === 'shell') return true;
    const at = await paneShell(herdr, pane).run(start.line);
    if (at !== undefined) start.started(pane, at);
    return at !== undefined;
  };

  /**
   * What a new tab starts with. It is asked before the tab is opened: one with nothing to start would be left empty.
   * @param {import('../public/model/herdr.js').TabStart} start
   * @returns {Promise<AgentStart | 'shell' | undefined>} — none: this viewer cannot start it
   */
  const newSession = async (start) =>
    start === 'shell' ? start : agents.find((one) => one.launchers.includes(start))?.startOf({ goOn: undefined, launcher: start, variables: [] });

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

  /** Whether a session is open anywhere, as an agent that can tell so tells. @param {string} session */
  const isOpen = async (session) => {
    for (const agent of agents) if (agent.tellsWhatIsOpen && (await agent.open(session)) !== undefined) return true;
    return false;
  };

  /** Waits for a session just started to show in its pane: some seconds, or not at all. @param {string} session */
  const untilShown = async (session) => {
    for (let look = 0; look < shownLooks; look++) {
      if ((await sessionPanes.find(session)).kind === 'pane') return;
      await delay(shownStepMs, undefined, { ref: false });
    }
  };

  /**
   * A session started once, however many ask for it at once — on a phone and on a computer — or before its agent shows: its
   * command typed again would go into the agent just started, or start another on the same conversation. Each who asks for it
   * so is told how it went; one who asks for it another way meanwhile is refused.
   * @param {string} session
   * @param {string} how
   * @param {() => Promise<boolean>} start
   * @returns {Promise<boolean>}
   */
  const startOnce = async (session, how, start) => {
    // its id is typed into a shell: one that is no id is not
    if (!sessionIdPattern.test(session)) return false;
    const underWay = starting.get(session);
    if (underWay !== undefined) return underWay.how === how && underWay.isStarted;
    const isStarted = start();
    starting.set(session, { how, isStarted });
    const over = () => void starting.delete(session);
    void isStarted.then((started) => (started ? untilShown(session) : undefined)).then(over, over);
    return isStarted;
  };

  /**
   * Where a session's agent runs now, to be ended there: none for one in no pane, nor for a side conversation, which is in its
   * thread's agent.
   * @param {string} session
   */
  const ownPlace = async (session) => {
    const place = await sessionPanes.find(session);
    return place.kind === 'pane' && place.column === undefined ? place : undefined;
  };

  /**
   * Ends a session's agent, or more, in its turn with what the page types into the session: the rest of a prompt would go to the
   * shell. It does not wait for long: a side question may be answered for minutes, and an agent that hangs is to be ended.
   * @param {string} session
   * @param {(place: import('./session-panes.js').SessionPlace) => Promise<boolean>} work
   * @returns {Promise<boolean>} — false for a session whose agent runs in no pane, too
   */
  const inItsTurn = (session, work) => {
    const inItsPane = async () => {
      const place = await ownPlace(session);
      return place !== undefined && turns.take(place.pane, () => work(place), patienceMs);
    };
    return turns.take(session, inItsPane, patienceMs);
  };

  /**
   * A session ended where it runs and started again there; not ended when there is nothing to start it with.
   * @param {import('./session-panes.js').SessionPlace} place
   * @param {'given' | 'none'} variables
   * @param {import('../public/model/herdr.js').RestartLauncher} launcher
   * @returns {Promise<boolean>}
   */
  const restartSession = async (place, variables, launcher) => {
    const agent = agentNamed(place.agent);
    if (agent === undefined || (launcher !== 'as-it-ran' && !agent.launchers.includes(launcher))) return false;
    const start = await agent.startOf({
      goOn: { session: place.session, as: 'resume' },
      launcher,
      variables: variables === 'given' ? restart.env : [],
    });
    if (start === undefined) return false;
    const started = (await agent.end(place.pane, place.session)) && (await startIn(place.pane, start));
    latest = undefined;
    return started;
  };

  /**
   * A closed session resumed in a new tab where it ran; one that runs by now is there to go to in its tab, and is let be
   * elsewhere.
   * @param {string} sessionId
   * @param {string | undefined} cwd
   * @param {import('../public/model/composer.js').Agent} agent
   * @returns {Promise<boolean>}
   */
  const reopenSession = async (sessionId, cwd, agent) => {
    if ((await sessionPanes.find(sessionId)).kind === 'pane') return true;
    if (await isOpen(sessionId)) return false;
    const view = await currentView();
    const place = (await state.history.all())[sessionId];
    const folder = place?.folder ?? cwd;
    const label = place?.workspace ?? (folder === undefined ? undefined : folderName(folder));
    if (view === undefined || folder === undefined || label === undefined) return false;
    const start = await goingOn(agentNamed(agent), { session: sessionId, as: 'resume' });
    if (start === undefined) return false;
    const workspace = view.snapshot.workspaces.find((known) => known.label === label);
    const made = await (workspace === undefined ? opened('workspace', 'create', '--label', label, '--cwd', folder) : opened('tab', 'create', '--workspace', workspace.id, '--cwd', folder));
    if (made === undefined) return false;
    const { pane, tab } = made;
    const names = view.snapshot.tabs.filter((known) => known.workspaceId === workspace?.id).map((known) => known.label);
    // a tab nobody named went by its number, which the new tab has a new one of; one still open — another conversation
    // going on in it — is copied
    if (tab !== undefined && place?.tab !== undefined && !/^\d+$/.test(place.tab)) await herdr(['tab', 'rename', tab, names.includes(place.tab) ? copyName(place.tab, names) : place.tab]);
    return startIn(pane, start);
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
      const session = await newSession(start);
      if (session === undefined) return { ok: false, error: 'failed' };
      const cwd = asked ?? beside.cwd;
      const made = await opened('tab', 'create', '--workspace', beside.workspaceId, ...(cwd === undefined ? [] : ['--cwd', cwd]));
      if (made === undefined) return { ok: false, error: 'failed' };
      const { pane, tab } = made;
      if (tab !== undefined) await moveRightAfter(view.snapshot, tab, besideTab);
      const name = label?.replace(/\s+/g, ' ').trim();
      if (tab !== undefined && name !== undefined && name !== '') {
        await herdr(['tab', 'rename', tab, name]);
        await iconUsed(undefined, name);
      }
      return (await startIn(pane, session)) ? { ok: true, target: `#/pane/${pane}` } : { ok: false, error: 'failed' };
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
      const fork = session === undefined ? 'shell' : await goingOn(agent, { session, as: 'fork' });
      if (fork === undefined) return { ok: false, error: 'failed' };
      const made = await opened('tab', 'create', '--workspace', source.workspaceId, ...(source.cwd === undefined ? [] : ['--cwd', source.cwd]));
      if (made === undefined) return { ok: false, error: 'failed' };
      const { pane, tab: created } = made;
      if (created !== undefined) {
        await moveRightAfter(view.snapshot, created, tabId);
        const names = view.snapshot.tabs.filter((known) => known.workspaceId === source.workspaceId).map((known) => known.label);
        await herdr(['tab', 'rename', created, copyName(tab.label, names)]);
      }
      return (await startIn(pane, fork)) ? { ok: true, target: `#/pane/${pane}` } : { ok: false, error: 'failed' };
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
      const session = await newSession(start);
      if (session === undefined) return { ok: false, error: 'failed' };
      if (!isFolder && !(await mkdir(cwd, { recursive: true }).then(() => true, () => false))) return { ok: false, error: 'not-created' };
      const made = await opened('workspace', 'create', '--label', name, '--cwd', cwd);
      return made !== undefined && (await startIn(made.pane, session)) ? { ok: true, target: `#/pane/${made.pane}` } : { ok: false, error: 'failed' };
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
     * not end, is not restarted: nothing is typed over an agent still there.
     * @param {string} sessionId
     * @param {'given' | 'none'} variables — those given set ahead of Claude Code, or none: a plain restart
     * @param {import('../public/model/herdr.js').RestartLauncher} launcher
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async restart(sessionId, variables, launcher) {
      const started = await startOnce(sessionId, `restarted, ${variables} ${launcher}`, () => inItsTurn(sessionId, (place) => restartSession(place, variables, launcher)));
      return started ? { ok: true } : { ok: false, error: 'failed' };
    },
    /**
     * A session's agent quit to its tab's shell: what runs over the shell ends, its turn and its background commands with
     * it; the tab stays, at its shell's prompt. A session in no herdr tab, or a pane whose shell herdr does not tell, is
     * not touched.
     * @param {string} sessionId
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async exit(sessionId) {
      const ended = await inItsTurn(sessionId, (place) => {
        const program = agentNamed(place.agent)?.program;
        return paneShell(herdr, place.pane).clear((pid) => restart.endProcess(pid, program));
      });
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
      const started = await startOnce(sessionId, 'reopened', () => reopenSession(sessionId, cwd, agent));
      return started ? { ok: true, target: `#/${sessionId}` } : { ok: false, error: 'failed' };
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
      const { session } = next;
      const whose = sessions.find((listed) => listed.id === session)?.agent ?? 'claude';
      const started = await startOnce(session, `gone on with in ${tabId}`, async () => {
        if (await isOpen(session)) return false;
        for (const one of panes) if ((await paneShell(herdr, one.paneId).isAtPrompt()) !== true) return false;
        latest = undefined;
        const start = await goingOn(agentNamed(whose), { session, as: 'resume' });
        return start !== undefined && startIn(pane.paneId, start);
      });
      return started ? { ok: true } : { ok: false, error: 'failed' };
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
    /** Where a session runs now, to type into it (session-panes.js). */
    find: sessionPanes.find,
    /**
     * The pane a session was last seen in, for what is shown of it: up to refreshMs behind.
     * @param {string} sessionId — a side conversation's too: it is in its thread's
     * @returns {Promise<{ agent: string | undefined, pane: string } | undefined>}
     */
    async seenIn(sessionId) {
      const view = await currentView();
      const pane = view?.snapshot.panes.find((one) => view.sessionByPane.get(one.paneId) === sessionId || view.sideByPane.get(one.paneId) === sessionId);
      return pane === undefined ? undefined : { agent: pane.agent, pane: pane.paneId };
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

/** How long a session that is quit or restarted waits for what the page types into it, and for its pane. */
const patienceMs = 5000;

/** The looks for a session just started to show in its pane: some seconds go by till then on a slow computer. */
const shownLooks = 40;
const shownStepMs = 250;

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
