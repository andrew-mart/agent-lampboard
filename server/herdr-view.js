// @ts-check
// What herdr shows, as the page needs it: which herdr workspace each session belongs to, for grouping and searching the
// session list.
//   ~/.claude/sessions/<pid>.json  → the process that has the session open
//   herdr pane process-info        → the pane that runs that process
//   Codex's threads open now       → the Codex pane that runs each (codex-live.js)
//   herdr api snapshot             → workspaces, their tabs and panes
// A session seen running keeps its workspace in a file after it ends; one never seen running is put into the workspace
// whose panes are open in its folder, if just one workspace has panes there.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isRecord, text } from '../public/model/narrow.js';
import { agyPanes, isAgyProgram } from './agy-live.js';
import { showsWorking } from './codex-screen.js';
import { codexPanes } from './codex-live.js';
import { folderKey } from './folders.js';
import { foregroundPids, foregroundPrograms, forkedFrom, overShell, shellAtPrompt, snapshotOf, succeeded } from './herdr.js';
import { latestRecords, processKey } from './registry.js';
import { acceptTrust } from './trust.js';
import { parseHistory, tabToContinue } from '../public/model/history.js';
import { splitTabIcon } from '../public/model/tab-icon.js';
import { observed } from './session-history.js';

/**
 * @typedef {{ id: string, cwd: string | undefined }} ListedSession
 * @typedef {{ herdr: boolean, sessions: Readonly<Record<string, string>>, icons: Readonly<Record<string, string>> }} SessionWorkspaces — the
 *   /api/workspaces reply.
 *   herdr: whether herdr answers; without it the page shows no workspaces. sessions: the workspace's name, by session id
 * @typedef {{ snapshot: import('./herdr.js').HerdrSnapshot, sessionByPane: ReadonlyMap<string, string>, sideByPane: ReadonlyMap<string, string>, agyStarted: ReadonlySet<string>, byFolder: ReadonlyMap<string, string>, icons: ReadonlyMap<string, string>, hidden: ReadonlySet<string>, hiddenWorkspaces: ReadonlySet<string>, unlitTabs: ReadonlySet<string>, groups: readonly import('./workspace-groups.js').WorkspaceGroup[] } | undefined} HerdrView
 *   what herdr showed, the sessions running in its panes, the agy panes before their first message (whose session id is
 *   made up until agy creates a conversation), the workspace of each folder, and each workspace's icon by its id; the
 *   panes hidden from the page's list, and the workspaces, by their ids; the tabs whose lamps are off, by theirs;
 *   undefined: no herdr
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {{ found: 'pane', pane: string, working: boolean, column?: 'side' } | { found: 'elsewhere' | 'none' }} AgentPlace — where a
 *   Codex session runs, an agy conversation: in a herdr pane, its agent at work or not; elsewhere — the agent has it
 *   open outside herdr, or in a pane not told apart; none — closed
 * @typedef {{ name: string, value: string }} ShellVariable — set for a command typed into a shell: a name and value
 *   no shell reads otherwise than as written
 * @typedef {{ env: readonly ShellVariable[], shell: 'powershell' | 'posix', endProcess: (pid: number, client?: 'codex') => Promise<boolean> }} Restarting
 *   — how a session is restarted: env — the variables its agent starts again with; shell — the panes' shell, which
 *   sets them its way; endProcess — a process ended, true once it is gone
 * @typedef {{ launcher: 'claude' | 'claude-gpt', at: number }} Launch — a Claude Code session started by the viewer: in
 *   ordinary Claude Code or through GPT, and when, in ms
 */

/** A viewer told nothing of restarting: no process of its is ended, so no session restarts. */
/** @type {Restarting} */
const noRestarting = { env: [], shell: 'posix', endProcess: async () => false };
/** A viewer that keeps no icons used last: the pickers' usual ones are at hand. */
const noRecentIcons = { all: async () => [], use: async () => undefined };
/** A viewer that keeps no tab's lamps off: each is lit. */
const noUnlitTabs = { turnOff: async () => undefined, turnOn: async () => undefined, among: async () => new Set() };
/** A viewer that keeps no groups of workspaces: they are in none. */
/** @type {ReturnType<typeof import('./workspace-groups.js').createWorkspaceGroups>} */
const noWorkspaceGroups = { all: async () => [], put: async () => undefined, rename: async () => undefined, move: async () => undefined };
/** A viewer that keeps no thresholds for agy sessions: each compacts as agy itself has it. */
/** @type {import('./agy-compact.js').AgyCompact} */
const noAgyCompact = { get: async () => undefined, set: async () => undefined };

/**
 * @param {{ herdr: import('./composer.js').RunHerdr, readRecords: () => Promise<readonly unknown[]>, codexThreads: () => Promise<readonly import('./codex-live.js').LiveThread[]>, icons: { iconsOf: (workspaces: readonly import('./workspace-icons.js').IconedWorkspace[]) => Promise<ReadonlyMap<string, string>>, setIcon: (folder: string, icon: string | undefined) => Promise<void> }, hidden: ReturnType<typeof import('./hidden-panes.js').createHiddenPanes>, hiddenWorkspaces: ReturnType<typeof import('./hidden-workspaces.js').createHiddenWorkspaces>, file: string, refreshMs: number, claudeCommand: string, claudeGptCommand?: string | undefined, claudeModelOf?: ((session: string) => Promise<import('./claude-model.js').LastAnswer | undefined>) | undefined, codexCommand: string, agyCommand?: string | undefined, agyRuns?: () => Promise<readonly import('./agy-live.js').AgyRun[]>, listed?: () => Promise<readonly { id: string, title: string | undefined }[]>, agySeen?: (pids: readonly number[]) => void, trust: { looks: number, stepMs: number }, restart?: Restarting, recentIcons?: { all: () => Promise<string[]>, use: (icon: string) => Promise<void> }, agyCompact?: import('./agy-compact.js').AgyCompact, unlitTabs?: ReturnType<typeof import('./unlit-tabs.js').createUnlitTabs>, workspaceGroups?: ReturnType<typeof import('./workspace-groups.js').createWorkspaceGroups> }} deps
 *   readRecords — contents of ~/.claude/sessions/*.json; codexThreads — the threads Codex has open now; agyRuns — agy's
 *   processes alive now (agy-live.js), none told — no agy; listed — the sessions listed, with their titles: an agy
 *   pane is titled by its conversation's; agySeen — told the processes herdr names agy in agy panes: they are agy's,
 *   though the system's list of processes has not said so yet (agy-live.js createAgyCheck); icons — each
 *   workspace's (workspace-icons.js); hidden — the panes hidden from the page's list (hidden-panes.js);
 *   hiddenWorkspaces — the workspaces hidden from it, by their ids (hidden-workspaces.js); workspaceGroups — the groups
 *   they are listed in (workspace-groups.js), none told: they are in none; file — where the
 *   workspaces of sessions seen running are kept; refreshMs — herdr is asked at most this often; claudeCommand,
 *   codexCommand, agyCommand — what starts Claude Code, Codex and Antigravity CLI in a new tab — none, no agy;
 *   restart — how a session is restarted where it runs; recentIcons — the icons put on tabs and workspaces last
 *   (recent-icons.js); agyCompact — where each agy session compacts, set in the page (agy-compact.js): an agy
 *   conversation the viewer resumes goes on so — none kept, as agy itself has it; unlitTabs — the tabs whose lamps
 *   their user turned off (unlit-tabs.js)
 */
export function createHerdrView({ herdr, readRecords, codexThreads, icons, hidden, hiddenWorkspaces, file, refreshMs, claudeCommand, claudeGptCommand, claudeModelOf = async () => undefined, codexCommand, agyCommand, agyRuns = async () => [], listed = async () => [], agySeen = () => undefined, trust, restart = noRestarting, recentIcons = noRecentIcons, agyCompact = noAgyCompact, unlitTabs = noUnlitTabs, workspaceGroups = noWorkspaceGroups }) {
  /**
   * A process's pane does not change while it runs: process-info is asked once for each Claude process — by its key
   * (registry.js): the number goes to another process once it is gone.
   * @type {Map<string, string>}
   */
  const paneByProcess = new Map();
  /** @type {{ count: number, reply: SessionWorkspaces } | undefined} */
  let lastWorkspaces;
  /**
   * The session a Claude process goes on from as a fork — a tab duplicated from the page — read off its command line as
   * its pane is found, by the process's key.
   * @type {Map<string, string>}
   */
  const forkedByProcess = new Map();
  /**
   * Claude Code processes in no pane — run in an IDE, a plain terminal: not looked for again on every look at herdr, only
   * once herdr's Claude panes are other than those looked in — one told for Claude's later, as Claude starts in it.
   * @type {Map<string, string>} — the Claude panes looked in, by process
   */
  const outsideHerdr = new Map();
  /** New GPT panes not yet associated with a session in Claude Code's registry. @type {Set<string>} */
  const gptPanes = new Set();
  /**
   * The launcher each session the viewer resumed was last started in, and when: it runs there — until it answers again,
   * which tells it anew.
   * @type {Map<string, Launch>}
   */
  const launches = new Map();
  /**
   * When the page started Codex in a pane, ms, by pane id: before its first message Codex's thread names no folder,
   * and the pane runs the first one made after it started (codex-live.js).
   * @type {Map<string, number>}
   */
  const codexStarts = new Map();
  /** Where every session seen running was — read from the file once, then kept here and written back. */
  /** @type {Promise<{ history: import('../public/model/history.js').History, writtenAt: number }> | undefined} */
  let kept;
  /** @type {{ at: number, view: Promise<HerdrView> } | undefined} */
  let latest;

  const keptHistory = () => {
    kept ??= readHistory(file).then((history) => ({ history, writtenAt: Date.now() }));
    return kept;
  };

  /**
   * Which session runs in which pane: the processes of Claude Code's registry, found in herdr's panes.
   * @param {readonly Pane[]} panes
   * @returns {Promise<Map<string, string>>} — session ids by pane id
   */
  const runningSessions = async (panes) => {
    const records = [...latestRecords(await readRecords()).values()];
    const claudePanes = panes.filter((pane) => pane.agent === 'claude');
    const lookedIn = claudePanes.map((pane) => pane.paneId).join(' ');
    const unknown = records.filter((record) => !paneByProcess.has(processKey(record)) && outsideHerdr.get(processKey(record)) !== lookedIn);
    if (unknown.length > 0 && (await findPanes(claudePanes, unknown))) {
      for (const record of unknown) if (!paneByProcess.has(processKey(record))) outsideHerdr.set(processKey(record), lookedIn);
    }
    const shown = new Set(panes.map((pane) => pane.paneId));
    return new Map(
      records.flatMap((record) => {
        const pane = paneByProcess.get(processKey(record));
        return pane !== undefined && shown.has(pane) ? [/** @type {const} */ ([pane, record.sessionId])] : [];
      }),
    );
  };

  /**
   * The workspaces of the sessions running now are remembered.
   * @param {import('./herdr.js').HerdrSnapshot} snapshot
   * @param {ReadonlyMap<string, string>} sessionByPane
   */
  const rememberRunning = async (snapshot, sessionByPane) => {
    const store = await keptHistory();
    const labels = workspaceLabels(snapshot);
    const tabLabels = new Map(snapshot.tabs.map((tab) => [tab.id, tab.label]));
    const sightings = await Promise.all(snapshot.panes.map(async (pane) => {
      const session = sessionByPane.get(pane.paneId);
      const workspace = labels.get(pane.workspaceId);
      const tab = pane.tabId === undefined ? undefined : tabLabels.get(pane.tabId);
      if (session === undefined || workspace === undefined) return undefined;
      // through GPT or not as the launch or the answer tells it; neither telling, the history keeps what it knew
      const gpt = pane.agent !== 'claude' || claudeGptCommand === undefined ? undefined : gptPanes.delete(pane.paneId) ? true : throughGptNow(await claudeModelOf(session), launches.get(session));
      return { session, workspace, tab, terminal: pane.terminal, folder: pane.cwd, ...(gpt === undefined ? {} : { claudeGpt: gpt }) };
    }));
    const running = sightings.filter((sighting) => sighting !== undefined);
    const now = Date.now();
    const { history, changed } = observed(store.history, running, now);
    store.history = history;
    // when running sessions were last seen is written now and then: a session closed meanwhile keeps a time near it
    if (!changed && (running.length === 0 || now - store.writtenAt < sightingsWriteMs)) return;
    store.writtenAt = now;
    await writeHistory(file, history);
  };

  /**
   * The panes of these processes, among herdr's Claude panes.
   * @param {readonly Pane[]} claudePanes
   * @param {readonly import('./registry.js').LiveRecord[]} records
   * @returns {Promise<boolean>} — whether every pane told its processes: one that did not may hold one of them
   */
  const findPanes = async (claudePanes, records) => {
    let told = true;
    for (const pane of claudePanes) {
      const info = await herdr(['pane', 'process-info', '--pane', pane.paneId]);
      if (!succeeded(info)) told = false;
      else {
        for (const record of records.filter((one) => foregroundPids(info.json).includes(one.pid))) {
          paneByProcess.set(processKey(record), pane.paneId);
          const parent = forkedFrom(info.json, record.pid);
          if (parent !== undefined) forkedByProcess.set(processKey(record), parent);
        }
      }
    }
    return told;
  };

  /**
   * The processes herdr told in each agy pane, by pane id: asked once for a pane while they hold an agy run's process —
   * a pane's process does not change while it runs — and asked again once they hold none: agy not logged its run yet,
   * quit there, or started anew.
   * @type {Map<string, readonly number[]>}
   */
  const agyProcessesTold = new Map();

  /**
   * The processes in the agy panes, for agy's runs to be told apart by them (agy-live.js agyPanes).
   * @param {readonly Pane[]} panes
   * @param {readonly import('./agy-live.js').AgyRun[]} runs
   * @returns {Promise<ReadonlyMap<string, readonly number[]>>}
   */
  const agyProcessesIn = async (panes, runs) => {
    const agyOnes = panes.filter((pane) => pane.agent === 'agy');
    for (const pane of agyProcessesTold.keys()) if (!agyOnes.some((one) => one.paneId === pane)) agyProcessesTold.delete(pane);
    for (const pane of agyOnes) {
      const known = agyProcessesTold.get(pane.paneId);
      if (known !== undefined && runs.some((run) => known.includes(run.serverPid))) continue;
      const info = await herdr(['pane', 'process-info', '--pane', pane.paneId]);
      if (!succeeded(info)) continue;
      agyProcessesTold.set(pane.paneId, foregroundPids(info.json));
      // herdr's word that agy runs there: the system's list of processes is slow to say so on Windows
      agySeen(foregroundPrograms(info.json).flatMap(({ pid, program }) => (isAgyProgram(program) ? [pid] : [])));
    }
    return agyProcessesTold;
  };

  /**
   * What the agy panes run, told apart by their processes.
   * @param {readonly Pane[]} panes
   */
  const agyPanesNow = async (panes) => {
    const runs = await agyRuns();
    return agyPanes(panes, runs, await agyProcessesIn(panes, runs));
  };

  /**
   * Herdr can report idle while Codex still offers to interrupt a turn. Check the bottom of the terminal
   * even when scrolled up. A question waiting for the user keeps priority over background work.
   * @param {import('./herdr.js').HerdrSnapshot} snapshot
   * @param {ReadonlyMap<string, number>} completed — Codex answer timestamps by pane
   * @returns {Promise<import('./herdr.js').HerdrSnapshot>}
   */
  const withCodexActivity = async (snapshot, completed) => {
    const candidates = snapshot.panes.filter((pane) => pane.agent === 'codex' && pane.status !== 'working' && pane.status !== 'blocked');
    const readings = await Promise.all(candidates.map(async (pane) => {
      const result = await herdr(['pane', 'read', pane.paneId, '--source', 'detection', '--format', 'text']);
      return result.ok && showsWorking(result.text) ? pane : undefined;
    }));
    const working = readings.filter((pane) => pane !== undefined);
    const done = candidates.filter((pane) => completed.has(pane.paneId));
    if (working.length === 0 && done.length === 0) return snapshot;
    /** @param {import('./herdr.js').AgentStatus} status @param {(pane: Pane) => boolean} contains @returns {import('./herdr.js').AgentStatus} */
    const statusOf = (status, contains) => {
      if (status === 'blocked' || status === 'working') return status;
      if (working.some(contains)) return 'working';
      return done.some(contains) ? 'done' : status;
    };
    return {
      panes: snapshot.panes.map((pane) => {
        const status = statusOf(pane.status, (one) => one === pane);
        const completedAt = completed.get(pane.paneId);
        return status === 'done' && completedAt !== undefined ? { ...pane, status, completedAt } : { ...pane, status };
      }),
      tabs: snapshot.tabs.map((tab) => ({ ...tab, status: statusOf(tab.status, (pane) => pane.tabId === tab.id) })),
      workspaces: snapshot.workspaces.map((workspace) => ({ ...workspace, status: statusOf(workspace.status, (pane) => pane.workspaceId === workspace.id) })),
    };
  };

  /** @returns {Promise<HerdrView>} */
  const lookAtHerdr = async () => {
    const reply = await herdr(['api', 'snapshot']);
    const raw = succeeded(reply) ? snapshotOf(reply.json) : undefined;
    if (raw === undefined) return undefined;
    const claude = await runningSessions(raw.panes);
    // Codex's threads are looked at only while a pane runs Codex; agy's runs, while one runs agy
    // a pane gone forgets when Codex was started in it
    for (const pane of codexStarts.keys()) if (!raw.panes.some((one) => one.paneId === pane)) codexStarts.delete(pane);
    const threads = raw.panes.some((pane) => pane.agent === 'codex') ? await codexThreads() : [];
    const codex = threads.length ? codexPanes(raw.panes, threads, codexStarts, (await keptHistory()).history) : new Map();
    // a side conversation open — /btw — runs in the pane of the thread it forks
    const sideByPane = new Map(threads.flatMap((thread) => {
      const pane = thread.side === undefined ? undefined : [...codex].find(([, id]) => id === thread.side)?.[0];
      return pane === undefined ? [] : [/** @type {const} */ ([pane, thread.id])];
    }));
    const finished = new Map(threads.map((thread) => [thread.id, thread.completedAt]));
    /** @type {Map<string, number>} */
    const completed = new Map();
    for (const [pane, id] of codex) {
      const at = finished.get(id);
      if (at !== undefined) completed.set(pane, at);
    }
    const snapshot = await withCodexActivity(raw, completed);
    const agy = snapshot.panes.some((pane) => pane.agent === 'agy') ? await agyPanesNow(snapshot.panes) : { conversations: new Map(), started: new Map() };
    const sessions = new Map([...claude, ...codex, ...agy.conversations]);
    // an agy run before its first message shows by its own id, which no tab goes on with: agy makes the conversation
    await rememberRunning(snapshot, sessions);
    const sessionByPane = new Map([...sessions, ...agy.started]);
    const iconed = await icons.iconsOf(snapshot.workspaces.map((workspace) => ({ id: workspace.id, label: workspace.label, folder: workspaceFolder(snapshot, workspace.id) })));
    const hiddenIds = await hiddenWorkspaces.hiddenAmong(snapshot.workspaces.map((workspace) => workspace.id));
    return { snapshot, sessionByPane, sideByPane, agyStarted: new Set(agy.started.keys()), byFolder: workspaceByFolder(snapshot.panes, workspaceLabels(snapshot)), icons: iconed, hidden: await hidden.hiddenAmong(snapshot.panes), hiddenWorkspaces: hiddenIds, unlitTabs: await unlitTabs.among(snapshot.tabs.map((tab) => tab.id)), groups: groupsOpen(await workspaceGroups.all(), snapshot) };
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
   * Claude Code, Codex or Antigravity CLI in a new tab's shell: its command typed once the shell shows its prompt — what is typed before
   * it may be lost. Claude Code or Antigravity CLI asked whether to trust the folder the user chose for it is answered
   * yes, out of the reply's way.
   * @param {string} pane
   * @param {Exclude<import('../public/model/herdr.js').TabStart, 'shell'>} agent
   * @param {GoOn | undefined} goOn — the session it goes on with: resumed, or forked into a new one; none for a new session
   * @param {string} [ahead] - typed ahead of the command in the same line: the variables it starts with
   * @param {'as-it-ran' | 'as-asked'} [launcher] - as-it-ran: ordinary Claude Code starts through GPT if the session it
   *   goes on with ran so; as-asked: it starts in ordinary Claude Code all the same
   * @returns {Promise<boolean>} — whether herdr took the keys
   */
  const startAgent = async (pane, agent, goOn, ahead = '', launcher = 'as-it-ran') => {
    const claude = agent === 'claude' || agent === 'claude-gpt';
    const answer = claude && goOn !== undefined ? await claudeModelOf(goOn.session) : undefined;
    const gptModel = answer !== undefined && isGptModel(answer.model) ? answer.model : undefined;
    // the session it goes on with ran through GPT as its launch or its answer tells — neither telling, as the history does
    const told = goOn === undefined ? undefined : throughGptNow(answer, launches.get(goOn.session));
    const ranThroughGpt = told === undefined ? goOn !== undefined && (await keptHistory()).history[goOn.session]?.claudeGpt === true : told;
    const gpt = agent === 'claude-gpt' || (agent === 'claude' && launcher === 'as-it-ran' && ranThroughGpt);
    const startCommand = agent === 'codex' ? codexCommand : agent === 'agy' ? agyCommand : gpt ? claudeGptCommand : claudeCommand;
    if (startCommand === undefined) return false;
    for (let look = 0; look < shellLooks; look++) {
      const screen = await herdr(['pane', 'read', pane, '--source', 'visible', '--format', 'text']);
      if (screen.ok && screen.text.trim() !== '') break;
      await delay(shellStepMs);
    }
    const goingOn = agent === 'codex' ? codexGoingOn(goOn) : agent === 'agy' ? agyGoingOn(goOn) : claudeGoingOn(goOn);
    const command = [startCommand, ...goingOn, ...(gpt && gptModel !== undefined ? ['--model', gptModel] : [])];
    // an agy conversation goes on compacting where it was set to, for this start alone
    const compactAt = agent === 'agy' && goOn?.as === 'resume' ? await agyCompact.get(goOn.session) : undefined;
    const around = compactAt === undefined ? { before: '', after: '' } : compactingAt(compactAt, restart.shell);
    const startedAt = Date.now();
    const started = succeeded(await herdr(['pane', 'send-text', pane, `${ahead}${around.before}${command.join(' ')}${around.after}`])) && succeeded(await herdr(['pane', 'send-keys', pane, 'enter']));
    if (started && gpt) gptPanes.add(pane);
    if (started && agent === 'codex') codexStarts.set(pane, startedAt);
    if (started && claude && goOn?.as === 'resume') launches.set(goOn.session, { launcher: gpt ? 'claude-gpt' : 'claude', at: Date.now() });
    if (started && (claude || agent === 'agy')) void acceptTrust(herdr, pane, trust).catch(() => undefined); // herdr gone meanwhile: nothing to answer
    return started;
  };

  /**
   * The emoji leading a tab's or a workspace's name, used now if it was not there before: a name changed alone uses none.
   * @param {string | undefined} before — the name it had
   * @param {string} name — the one it has now
   */
  const iconUsed = async (before, name) => {
    const icon = splitTabIcon(name).icon;
    if (icon !== undefined && icon !== (before === undefined ? undefined : splitTabIcon(before).icon)) await recentIcons.use(icon);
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
   * Ends what runs in a pane over its shell — leaving the shell there; false if herdr does not tell the shell, nothing
   * runs over it, or a process did not end.
   * @param {string} paneId
   * @param {'codex'} [client]
   * @returns {Promise<boolean>}
   */
  const endOverShell = async (paneId, client) => {
    const info = await herdr(['pane', 'process-info', '--pane', paneId]);
    const running = succeeded(info) ? overShell(info.json) : [];
    if (running.length === 0 || (client === 'codex' && running.length !== 1)) return false;
    latest = undefined;
    agyProcessesTold.delete(paneId);
    for (const pid of running) if (!(await restart.endProcess(pid, client))) return false;
    return true;
  };

  /** Pages that ask at once, or within refreshMs, share one look at herdr. */
  const currentView = () => {
    if (latest === undefined || Date.now() - latest.at >= refreshMs) latest = { at: Date.now(), view: lookAtHerdr() };
    return latest.view;
  };

  return {
    /**
     * The session this one goes on from as a fork of it, while it runs in a pane — a tab duplicated from the page: until
     * its first new message Claude Code keeps its conversation in that one's transcript alone. None for any other session.
     * @param {string} sessionId
     * @returns {Promise<string | undefined>}
     */
    async forkedFrom(sessionId) {
      const record = latestRecords(await readRecords()).get(sessionId);
      return record === undefined ? undefined : forkedByProcess.get(processKey(record));
    },
    /**
     * @param {readonly ListedSession[]} sessions — the session list
     * @returns {Promise<SessionWorkspaces>}
     */
    async workspacesOf(sessions) {
      const view = await currentView();
      if (view === undefined) return { herdr: false, sessions: {}, icons: {} };
      const { history } = await keptHistory();
      /** @param {ListedSession} session */
      const labelOf = ({ id, cwd }) => history[id]?.workspace ?? (cwd === undefined ? undefined : view.byFolder.get(folderKey(cwd)));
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
      if (start !== 'shell' && !(await startAgent(pane, start, undefined))) return { ok: false, error: 'failed' };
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
      const forked = forkOf(source, view.sessionByPane.get(source.paneId));
      // a session's id is typed into a shell: one that is no id is not
      if (forked === 'not-an-id') return { ok: false, error: 'failed' };
      const reply = await herdr(['tab', 'create', '--workspace', source.workspaceId, ...(source.cwd === undefined ? [] : ['--cwd', source.cwd])]);
      const pane = succeeded(reply) ? rootPaneOf(reply.json) : undefined;
      if (pane === undefined) return { ok: false, error: 'failed' };
      latest = undefined;
      const created = succeeded(reply) ? tabOf(reply.json) : undefined;
      if (created !== undefined) await moveRightAfter(view.snapshot, created, tabId);
      const names = view.snapshot.tabs.filter((known) => known.workspaceId === source.workspaceId).map((known) => known.label);
      if (created !== undefined) await herdr(['tab', 'rename', created, copyName(tab.label, names)]);
      if (forked !== undefined && !(await startAgent(pane, forked.agent, { session: forked.session, as: 'fork' }))) return { ok: false, error: 'failed' };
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
      if (!isFolder && !(await mkdir(cwd, { recursive: true }).then(() => true, () => false))) return { ok: false, error: 'not-created' };
      const reply = await herdr(['workspace', 'create', '--label', name, '--cwd', cwd]);
      const pane = succeeded(reply) ? rootPaneOf(reply.json) : undefined;
      if (pane === undefined) return { ok: false, error: 'failed' };
      latest = undefined;
      if (start !== 'shell' && !(await startAgent(pane, start, undefined))) return { ok: false, error: 'failed' };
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
        await unlitTabs.turnOff(created);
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
      await icons.setIcon(folder, icon);
      if (icon !== undefined) await recentIcons.use(icon);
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
      await hiddenWorkspaces.hide(workspaceId);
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
      await hiddenWorkspaces.show(workspaceId);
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
      await workspaceGroups.put(workspaceId, group);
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
      await workspaceGroups.rename(name, renamed);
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
      await workspaceGroups.move(name, before);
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
      await (lamps === 'off' ? unlitTabs.turnOff(tabId) : unlitTabs.turnOn(tabId));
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
      await hidden.hide(pane.paneId, pane.activity);
      latest = undefined;
      return { ok: true };
    },
    /**
     * Shows every pane hidden again, before its agent changes state.
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async showHidden() {
      await hidden.showAll();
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
     * A Claude Code, Codex or Antigravity CLI session restarted where it runs: its process ended — its turn and its background
     * commands with it — and the agent started again in its tab resuming it; for Claude Code, the variables given
     * (--restart-env) set ahead of it, or none, and in the launcher it ran in, or in the one asked — ordinary Claude
     * Code, or Claude Code through GPT; for agy before its first message, started anew with no conversation id yet. A
     * session running in no herdr tab, or whose process did not end, is not: nothing is typed over an agent still there.
     * @param {string} sessionId
     * @param {'given' | 'none'} variables — those given set ahead of Claude Code, or none: a plain restart
     * @param {import('../public/model/herdr.js').RestartLauncher} launcher
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async restart(sessionId, variables, launcher) {
      const view = await lookAtHerdr();
      const pane = view?.snapshot.panes.find((one) => (one.agent === 'claude' || one.agent === 'codex' || one.agent === 'agy') && view.sessionByPane.get(one.paneId) === sessionId);
      // a session's id is typed into a shell: one that is no id is not
      if (view === undefined || pane === undefined || !sessionIdPattern.test(sessionId)) return { ok: false, error: 'failed' };
      if (pane.agent === 'codex') {
        if (launcher !== 'as-it-ran' || !(await endOverShell(pane.paneId, 'codex'))) return { ok: false, error: 'failed' };
        // A launcher may still own the terminal while its Codex client is exiting.
        for (let look = 0; look < shellLooks; look++) {
          await delay(shellStepMs);
          const info = await herdr(['pane', 'process-info', '--pane', pane.paneId]);
          if (!succeeded(info)) break;
          if (!shellAtPrompt(info.json)) continue;
          if (await startAgent(pane.paneId, 'codex', { session: sessionId, as: 'resume' })) return { ok: true };
          break;
        }
        return { ok: false, error: 'failed' };
      }
      if (pane.agent === 'agy') {
        if (agyCommand === undefined || launcher !== 'as-it-ran') return { ok: false, error: 'failed' };
        if (!(await endOverShell(pane.paneId))) return { ok: false, error: 'failed' };
        // Give the pane's shell a moment to take input again.
        await delay(shellStepMs);
        const started = await startAgent(pane.paneId, 'agy', view.agyStarted.has(pane.paneId) ? undefined : { session: sessionId, as: 'resume' });
        return started ? { ok: true } : { ok: false, error: 'failed' };
      }
      const record = latestRecords(await readRecords()).get(sessionId);
      if (record === undefined) return { ok: false, error: 'failed' };
      if (!(await restart.endProcess(record.pid))) return { ok: false, error: 'failed' };
      latest = undefined;
      // the shell is back once Claude Code is gone: what is typed meanwhile waits for it
      await delay(shellStepMs);
      const ahead = shellVariables(variables === 'given' ? restart.env : [], restart.shell);
      const started = await startAgent(pane.paneId, launcher === 'claude-gpt' ? 'claude-gpt' : 'claude', { session: sessionId, as: 'resume' }, ahead, launcher === 'as-it-ran' ? 'as-it-ran' : 'as-asked');
      return started ? { ok: true } : { ok: false, error: 'failed' };
    },
    /**
     * A session's agent quit to its tab's shell: what runs over the shell — Claude Code, Codex, or Antigravity CLI —
     * ends, its turn and its background commands with it; the tab stays, at its shell's prompt. A session in no herdr
     * tab, or a pane whose shell herdr does not tell, is not touched.
     * @param {string} sessionId
     * @returns {Promise<import('../public/model/herdr.js').TabChange>}
     */
    async exit(sessionId) {
      const view = await currentView();
      const pane = view?.snapshot.panes.find((one) => view.sessionByPane.get(one.paneId) === sessionId);
      if (pane === undefined) return { ok: false, error: 'failed' };
      return (await endOverShell(pane.paneId)) ? { ok: true } : { ok: false, error: 'failed' };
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
      const place = (await keptHistory()).history[sessionId];
      const folder = place?.folder ?? cwd;
      const label = place?.workspace ?? (folder === undefined ? undefined : folderName(folder));
      if (view === undefined || folder === undefined || label === undefined) return { ok: false, error: 'failed' };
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
      if (!(await startAgent(pane, agent, { session: sessionId, as: 'resume' }))) return { ok: false, error: 'failed' };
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
      const next = tabToContinue((await keptHistory()).history, sessions, { workspace, tab: tab.label, folder: pane.cwd });
      if (next.kind === 'running' || next.kind === 'none') return { ok: false, error: 'failed' };
      const session = next.session;
      // a session's id is typed into a shell: one that is no id is not
      if (!sessionIdPattern.test(session) || latestRecords(await readRecords()).has(session)) return { ok: false, error: 'failed' };
      if ((await agyRuns()).some((run) => run.conversation === session)) return { ok: false, error: 'failed' };
      for (const one of panes) {
        const info = await herdr(['pane', 'process-info', '--pane', one.paneId]);
        if (!succeeded(info) || !shellAtPrompt(info.json)) return { ok: false, error: 'failed' };
      }
      latest = undefined;
      const agent = sessions.find((listed) => listed.id === session)?.agent ?? 'claude';
      return (await startAgent(pane.paneId, agent, { session, as: 'resume' })) ? { ok: true } : { ok: false, error: 'failed' };
    },
    /**
     * Where the sessions ran in herdr, the ones closed since included. An open session's place leaves out when it was
     * last seen — it is seen now: the reply stays the same while nothing changes, and the page's poll of it comes back
     * as 304.
     * @returns {Promise<import('../public/model/history.js').History>}
     */
    async history() {
      await currentView();
      const { history } = await keptHistory();
      return Object.fromEntries(Object.entries(history).map(([session, place]) => [session, place.open ? { ...place, lastSeen: undefined } : place]));
    },
    /**
     * Where a Codex session runs, for the composer to type into it.
     * @param {string} sessionId
     * @param {'pane' | 'all'} [scope] A screen reader has no use for a thread outside herdr.
     * @returns {Promise<AgentPlace>}
     */
    async codexPlace(sessionId, scope = 'all') {
      const view = await currentView();
      const pane = view?.snapshot.panes.find((one) => one.agent === 'codex' && view.sessionByPane.get(one.paneId) === sessionId);
      if (pane !== undefined) return { found: 'pane', pane: pane.paneId, working: pane.status === 'working' };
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
      const view = await currentView();
      const pane = view?.snapshot.panes.find((one) => one.agent === 'agy' && view.sessionByPane.get(one.paneId) === sessionId);
      if (pane !== undefined) return { found: 'pane', pane: pane.paneId, working: pane.status === 'working' };
      return (await agyRuns()).some((run) => run.conversation === sessionId) ? { found: 'elsewhere' } : { found: 'none' };
    },
    /** @returns {Promise<import('../public/model/herdr.js').HerdrLayout>} */
    async layout(readSessions = listed) {
      const view = await currentView();
      /** @type {{ agy?: true }} */
      const agy = agyCommand === undefined ? {} : { agy: true };
      if (view === undefined) return { herdr: false, workspaces: [] };
      const conversations = new Set(view.snapshot.panes.filter((pane) => pane.agent === 'agy')
        .map((pane) => view.sessionByPane.get(pane.paneId)).filter((id) => id !== undefined));
      /** @type {Map<string, string>} */
      const titles = new Map();
      if (conversations.size > 0) {
        for (const { id, title } of await readSessions()) {
          if (title !== undefined && conversations.has(id)) titles.set(id, title);
        }
      }
      const recent = await recentIcons.all();
      return { herdr: true, ...(claudeGptCommand === undefined ? {} : { claudeGpt: /** @type {const} */ (true) }), ...agy, ...(restart.env.length === 0 ? {} : { restartEnv: restart.env.map(({ name, value }) => `${name}=${value}`) }), ...(recent.length === 0 ? {} : { recentIcons: recent }), ...(view.groups.length === 0 ? {} : { groups: view.groups.map((group) => group.name) }), workspaces: layoutOf(view.snapshot, { groups: view.groups, sessionByPane: view.sessionByPane, sideByPane: view.sideByPane, icons: view.icons, hidden: view.hidden, hiddenWorkspaces: view.hiddenWorkspaces, unlitTabs: view.unlitTabs, titles }) };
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

/** @param {string | undefined} model @returns {boolean} */
function isGptModel(model) {
  return model !== undefined && /^gpt-[a-z0-9.-]+(?:\[1m\])?$/.test(model);
}

/**
 * Whether a Claude Code session runs through GPT now: as the viewer last started it — unless it has answered since —
 * else as its last answer came; unknown while neither tells.
 * @param {import('./claude-model.js').LastAnswer | undefined} answer
 * @param {Launch | undefined} launch
 * @returns {boolean | undefined}
 */
function throughGptNow(answer, launch) {
  if (launch !== undefined && (answer === undefined || answer.at < launch.at)) return launch.launcher === 'claude-gpt';
  return answer === undefined ? undefined : isGptModel(answer.model);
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

/** A name typed on the page as the viewer keeps it, on one line. @param {string} name */
function onOneLine(name) {
  return name.replace(/\s+/g, ' ').trim();
}

/**
 * herdr's workspaces and tabs in its own order — the workspaces by their numbers, the tabs as herdr lists them: a tab
 * keeps the number it was opened with when it is moved — with the panes in each tab.
 * @param {import('./herdr.js').HerdrSnapshot} snapshot
 * @param {{ sessionByPane: ReadonlyMap<string, string>, sideByPane: ReadonlyMap<string, string>, icons: ReadonlyMap<string, string>, hidden: ReadonlySet<string>, hiddenWorkspaces: ReadonlySet<string>, unlitTabs: ReadonlySet<string>, titles: ReadonlyMap<string, string>, groups: readonly import('./workspace-groups.js').WorkspaceGroup[] }} shown
 *   sideByPane — the side conversation open beside a Codex pane's thread, by the pane's id;
 *   icons — by workspace id; hidden — the panes hidden from the page's list; hiddenWorkspaces — the workspaces hidden
 *   from it, by id; unlitTabs — the tabs whose lamps are off, by id; titles — the sessions' titles, by their ids;
 *   groups — the workspaces' groups
 * @returns {import('../public/model/herdr.js').HerdrWorkspace[]}
 */
function layoutOf(snapshot, { sessionByPane, sideByPane, icons, hidden, hiddenWorkspaces, unlitTabs, titles, groups }) {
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
          panes: panes.map((pane, index) => ({ id: pane.paneId, ...(index > 0 && pane.cwd !== undefined ? { folder: pane.cwd } : {}), agent: pane.agent, status: pane.status, title: paneTitle(pane, sessionByPane.get(pane.paneId), titles), session: sessionByPane.get(pane.paneId), size: pane.size, activity: pane.activity, ...(pane.completedAt === undefined ? {} : { completedAt: pane.completedAt }), ...(hidden.has(pane.paneId) ? { hidden: true } : {}), ...sideBeside(sideByPane, pane.paneId) })),
        };
      }),
  }));
}

/**
 * The side conversation open beside a pane's thread, for its pane on the page.
 * @param {ReadonlyMap<string, string>} sideByPane
 * @param {string} pane
 * @returns {{ side?: string }}
 */
function sideBeside(sideByPane, pane) {
  const side = sideByPane.get(pane);
  return side === undefined ? {} : { side };
}

/**
 * A pane's title on the page: the one its terminal has — Claude Code and Codex title theirs by the conversation — but an
 * agy pane's, the title of the conversation it runs: agy titles no terminal, and what its pane's title holds is its
 * shell's, a program's path; none before its first message, or while the list names none — its tab's name shows then.
 * @param {Pane} pane
 * @param {string | undefined} session — the one it runs
 * @param {ReadonlyMap<string, string>} titles — the sessions' titles, by their ids
 * @returns {string | undefined}
 */
function paneTitle(pane, session, titles) {
  if (pane.agent !== 'agy') return pane.title;
  return session === undefined ? undefined : titles.get(session);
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
 * The history kept in the file; a missing or broken file is an empty history — it is learned again from what runs.
 * Older viewers kept a session's workspace alone in the same file.
 * @param {string} file
 * @returns {Promise<import('../public/model/history.js').History>}
 */
async function readHistory(file) {
  const content = await readFile(file, 'utf8').catch(() => undefined);
  if (content === undefined) return {};
  try {
    return parseHistory(JSON.parse(content));
  } catch {
    return {}; // a corrupt file
  }
}

/**
 * @param {string} file
 * @param {import('../public/model/history.js').History} history
 */
async function writeHistory(file, history) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(history, undefined, 1)}\n`);
}

/** How often the last sightings of running sessions are written down. */
const sightingsWriteMs = 60_000;

/** A new tab's shell shows its prompt within a few seconds. */
const shellStepMs = 150;
const shellLooks = 30;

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

/**
 * @typedef {{ session: string, as: 'resume' | 'fork' }} GoOn — a session an agent goes on with: resumed, or forked into
 *   a new session of its own
 */

/**
 * Variables set ahead of a command typed into a shell, as the shell sets them: PowerShell's for the rest of the shell's
 * life, a POSIX shell's for the command alone.
 * @param {readonly ShellVariable[]} env
 * @param {'powershell' | 'posix'} shell
 * @returns {string}
 */
function shellVariables(env, shell) {
  return env.map(({ name, value }) => (shell === 'powershell' ? `$env:${name}='${value}'; ` : `${name}=${value} `)).join('');
}

/** The variable agy reads where to compact a conversation at (agy 1.5.15). */
const agyCompactVariable = 'AGY_CLI_AUTO_COMPACT_OVERRIDE';

/**
 * What goes around agy's command for it to compact at a threshold, for that start alone: in a POSIX shell the variable
 * ahead of the command; in PowerShell set ahead and taken away once agy is done — the tab's shell left as it was.
 * @param {string} at — a threshold (public/model/agy-compact.js): nothing a shell reads otherwise than as written
 * @param {'powershell' | 'posix'} shell
 * @returns {{ before: string, after: string }}
 */
function compactingAt(at, shell) {
  return shell === 'powershell' ? { before: `$env:${agyCompactVariable}='${at}'; `, after: `; Remove-Item Env:${agyCompactVariable}` } : { before: `${agyCompactVariable}=${at} `, after: '' };
}

/**
 * What follows Claude Code's command to go on with a session.
 * @param {GoOn | undefined} goOn
 * @returns {string[]}
 */
function claudeGoingOn(goOn) {
  if (goOn === undefined) return [];
  return goOn.as === 'resume' ? ['--resume', goOn.session] : ['--resume', goOn.session, '--fork-session'];
}

/**
 * What follows Codex's command to go on with a thread.
 * @param {GoOn | undefined} goOn
 * @returns {string[]}
 */
function codexGoingOn(goOn) {
  if (goOn === undefined) return [];
  return goOn.as === 'resume' ? ['resume', goOn.session] : ['fork', goOn.session];
}

/**
 * What follows Antigravity CLI's command to go on with a conversation: agy goes on with it by its id; it makes no copy of
 * one, and a copy goes on with it as well.
 * @param {GoOn | undefined} goOn
 * @returns {string[]}
 */
function agyGoingOn(goOn) {
  return goOn === undefined ? [] : ['--conversation', goOn.session];
}

/** A session's id, as Claude Code, Codex and Antigravity CLI make them. */
const sessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What a copy of a pane forks: the session its agent runs — none for a shell; not-an-id for a session whose id is not
 * one, as it would be typed into a shell.
 * @param {import('./herdr.js').Pane} pane
 * @param {string | undefined} session
 * @returns {{ agent: import('../public/model/composer.js').Agent, session: string } | 'not-an-id' | undefined}
 */
function forkOf(pane, session) {
  if (session === undefined || (pane.agent !== 'claude' && pane.agent !== 'codex')) return undefined;
  return sessionIdPattern.test(session) ? { agent: pane.agent, session } : 'not-an-id';
}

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
