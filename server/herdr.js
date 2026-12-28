// @ts-check
// Adapter to herdr — the terminal multiplexer whose panes run Claude Code sessions.
// Verified on Windows with herdr inside WezTerm: send-text delivers the text as is, and Claude Code inserts
// a "\n" line break into its input box; send-keys enter produces "\r" — submit; esc — interrupt.
import { execFile } from 'node:child_process';
import { isRecord, text } from '../public/model/narrow.js';
import { lineEnds } from '../public/model/pasted.js';

/** herdr answers quickly; a hung call must not hold up a request from the browser. */
const herdrTimeoutMs = 5000;

/**
 * Runs the herdr CLI without a shell (arguments as an array, so the prompt text is never interpreted as a command).
 * The herdr server address is passed via HERDR_SOCKET_PATH — this is how the client finds the herdr running the sessions.
 * @param {HerdrTarget} target
 * @returns {import('./composer.js').RunHerdr}
 */
export function createHerdrRunner(target) {
  const env = target.socketPath === undefined ? process.env : { ...process.env, HERDR_SOCKET_PATH: target.socketPath };
  return (args) =>
    new Promise((resolve) => {
      execFile(target.bin, [...args], { env, timeout: herdrTimeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error !== null) {
          // ENOENT — no such program: herdr is not installed (or HERDR_BIN_PATH is wrong).
          resolve({
            ok: false,
            error: `${error.message}${stderr === '' ? '' : `: ${stderr.trim()}`}`,
            missing: error.code === 'ENOENT',
            // hung, and ended for it: what it was started for may have been done
            ...(error.killed === true ? { isLost: true } : {}),
          });
          return;
        }
        resolve({ ok: true, json: parseJson(stdout), text: stdout });
      });
    });
}

/**
 * @param {string} output
 * @returns {unknown}
 */
function parseJson(output) {
  try {
    return JSON.parse(output);
  } catch {
    return undefined; // commands like send-keys may print nothing — that is not an error
  }
}

/**
 * @typedef {{ binPath: string, socketPath: string }} SavedHerdr — a remembered herdr: its executable and server address
 * @typedef {{ bin: string, socketPath: string | undefined, source: 'env' | 'saved' | 'path' }} HerdrTarget
 */

/**
 * @param {unknown} json — contents of ~/.agent-lampboard/herdr.json
 * @returns {SavedHerdr | undefined}
 */
export function parseSavedHerdr(json) {
  if (!isRecord(json) || typeof json.binPath !== 'string' || typeof json.socketPath !== 'string') return undefined;
  return { binPath: json.binPath, socketPath: json.socketPath };
}

/**
 * Finds the herdr to call. In a pane herdr itself sets HERDR_BIN_PATH and HERDR_SOCKET_PATH, and nothing tells it better.
 * That herdr is remembered for a start outside it, by the shortcut in the Start menu. The viewer starts whether or not it
 * can be remembered.
 * @param {Readonly<Record<string, string | undefined>>} env
 * @param {import('./state-file.js').StateFile<SavedHerdr | undefined>} saved
 * @returns {Promise<HerdrTarget>} — the herdr on the PATH when there is no other
 */
export async function findHerdr(env, saved) {
  const { HERDR_BIN_PATH: bin, HERDR_SOCKET_PATH: socketPath } = env;
  if (bin !== undefined && socketPath !== undefined) {
    await saved.tryChange(() => ({ binPath: bin, socketPath }));
    return { bin, socketPath, source: 'env' };
  }
  const last = await saved.tryRead();
  if (last !== undefined) return { bin: last.binPath, socketPath: last.socketPath, source: 'saved' };
  return { bin: 'herdr', socketPath: undefined, source: 'path' };
}

/** What a terminal sends for a text that is pasted: every agent asks its terminal for these marks about it. @param {string} text */
export function asPaste(text) {
  return `\u001b[200~${text}\u001b[201~`;
}

/**
 * herdr's program with the one command of the viewer's it does not have: only its socket pastes (herdr-socket.js). A text to paste
 * is typed there as a terminal sends one: as plain text each letter would be a key, and answer what an agent may ask by then.
 * @param {import('./composer.js').RunHerdr} program
 * @returns {import('./composer.js').RunHerdr}
 */
export function withPaste(program) {
  return (args) => {
    const [subject, command, pane = '', text = ''] = args;
    return program(subject === 'pane' && command === 'paste-text' ? ['pane', 'send-text', pane, asPaste(text)] : args);
  };
}

/** What a terminal takes for keys, an Esc among them; a line break and a tab are a text's own. */
const keysInText = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/**
 * Prompt text for an agent's input box: "\r" would act as Enter and submit the prompt mid-text,
 * so every line break becomes "\n"; trailing blank lines are dropped, and so is what is no text.
 * @param {string} text
 * @returns {string}
 */
export function toTerminalInput(text) {
  return withoutCharacters(text.replace(lineEnds, '\n'), keysInText).replace(/\s+$/, '');
}

/**
 * A text without some of its characters. One that stood before a ! kept the text from being a command for the shell: a blank does so in
 * its place.
 * @param {string} text
 * @param {RegExp} characters
 */
export function withoutCharacters(text, characters) {
  const left = text.replace(characters, '');
  return left.startsWith('!') && !text.startsWith('!') ? ` ${left}` : left;
}

/**
 * A pane's foreground processes (the `herdr pane process-info` reply).
 * @param {unknown} json
 * @returns {readonly number[]}
 */
export function foregroundPids(json) {
  return foregroundProcesses(json).flatMap((process) => (typeof process.pid === 'number' ? [process.pid] : []));
}

/**
 * A pane's foreground processes with their programs (the `herdr pane process-info` reply): the name herdr gives each,
 * else the program its command line starts.
 * @param {unknown} json
 * @returns {readonly { pid: number, program: string }[]}
 */
export function foregroundPrograms(json) {
  return foregroundProcesses(json).flatMap((process) => {
    const argv = Array.isArray(process.argv) ? process.argv : [];
    const program = [process.name, process.argv0, argv[0]].find((one) => typeof one === 'string' && one !== '');
    return typeof process.pid === 'number' && typeof program === 'string' ? [{ pid: process.pid, program }] : [];
  });
}

/**
 * The command lines of a pane's foreground processes, their arguments one after another.
 * @param {unknown} json — the `herdr pane process-info` reply
 * @returns {readonly string[]}
 */
export function foregroundArguments(json) {
  return foregroundProcesses(json).flatMap(({ argv }) => (Array.isArray(argv) ? argv.filter((arg) => typeof arg === 'string') : []));
}

/**
 * Whether a pane's shell is at its prompt: nothing it started — Claude Code, an editor — runs in the foreground.
 * @param {unknown} json — the `herdr pane process-info` reply
 * @returns {boolean}
 */
export function shellAtPrompt(json) {
  const shell = shellPid(json);
  const pids = foregroundPids(json);
  return shell !== undefined && pids.length > 0 && pids.every((pid) => pid === shell);
}

/**
 * What runs in a pane over its shell — Claude Code, Codex, an editor: its foreground processes but the shell; none for a
 * pane whose shell herdr does not tell, what to end and what to leave unknown.
 * @param {unknown} json — the `herdr pane process-info` reply
 * @returns {readonly number[]}
 */
export function overShell(json) {
  const shell = shellPid(json);
  return shell === undefined ? [] : foregroundPids(json).filter((pid) => pid !== shell);
}

/**
 * The process of a pane's shell: all that runs in the pane runs under it.
 * @param {unknown} json — the `herdr pane process-info` reply
 * @returns {number | undefined}
 */
export function shellPid(json) {
  const { shell_pid: shell } = processInfo(json);
  return typeof shell === 'number' ? shell : undefined;
}

/**
 * The pane's id now, whatever id it was asked about by: herdr finds a pane that moved by its old one too.
 * @param {unknown} json — the `herdr pane process-info` reply
 * @returns {string | undefined}
 */
export function paneIdIn(json) {
  return text(processInfo(json).pane_id);
}

/**
 * The session a pane's process goes on from as a fork of its own — Claude Code started `--resume <id> --fork-session`,
 * as a tab duplicated from the page is: none for another process, or one that resumes a session without forking it.
 * Claude Code writes the fork's transcript only with its first new message; until then the session it was forked from
 * holds its conversation.
 * @param {unknown} json — the `herdr pane process-info` reply
 * @param {number} pid — the process's
 * @returns {string | undefined}
 */
export function forkedFrom(json, pid) {
  const argv = foregroundProcesses(json).find((process) => process.pid === pid)?.argv;
  if (!Array.isArray(argv) || !argv.includes('--fork-session')) return undefined;
  const resumed = argv[argv.indexOf('--resume') + 1];
  return argv.includes('--resume') && typeof resumed === 'string' && !resumed.startsWith('-') ? resumed : undefined;
}

/**
 * @param {unknown} json — the `herdr pane process-info` reply
 * @returns {readonly Record<string, unknown>[]}
 */
function foregroundProcesses(json) {
  return recordsIn(processInfo(json).foreground_processes);
}

/**
 * @param {unknown} json — the `herdr pane process-info` reply
 * @returns {Record<string, unknown>}
 */
function processInfo(json) {
  return partOf(json, 'process_info') ?? {};
}

/**
 * What a new tab or workspace opened with.
 * @param {unknown} json — the `herdr tab create` or `herdr workspace create` reply
 * @returns {{ pane: string | undefined, tab: string | undefined }} — their ids
 */
export function openedWith(json) {
  return { pane: text(partOf(json, 'root_pane')?.pane_id), tab: text(partOf(json, 'tab')?.tab_id) };
}

/**
 * Where herdr moved a pane.
 * @param {unknown} json — the `herdr pane move` reply
 * @returns {{ pane: string | undefined, tab: string | undefined }} — pane: its id there, a new one; tab: the one made for it, none
 *   when it went into one there was
 */
export function movedTo(json) {
  const { pane, created_tab: tab } = partOf(json, 'move_result') ?? {};
  return { pane: isRecord(pane) ? text(pane.pane_id) : undefined, tab: isRecord(tab) ? text(tab.tab_id) : undefined };
}

/**
 * A part of what herdr replies with, by its name.
 * @param {unknown} json
 * @param {string} name
 * @returns {Record<string, unknown> | undefined} — none in an error, or in a reply to something else
 */
function partOf(json, name) {
  const result = isRecord(json) ? json.result : undefined;
  const part = isRecord(result) ? result[name] : undefined;
  return isRecord(part) ? part : undefined;
}

/**
 * @typedef {typeof agentStatuses[number]} AgentStatus — what herdr makes of the agent in a pane, a tab or a workspace
 * @typedef {{ id: string, number: number, label: string, status: AgentStatus, activeTab: string | undefined }} HerdrWorkspace
 * @typedef {{ id: string, workspaceId: string, number: number, label: string, status: AgentStatus }} HerdrTab
 * @typedef {{ cols: number, rows: number }} PaneSize
 * @typedef {{ paneId: string, workspaceId: string, tabId: string | undefined, terminal: string | undefined, cwd: string | undefined, agent: string | undefined, status: AgentStatus, title: string | undefined, size: PaneSize | undefined, activity: number | undefined, completedAt?: number }} Pane
 *   terminal: herdr's id of its terminal, one of its own for every terminal herdr opens. A pane's changes as its tab moves to
 *   another workspace, the old one leading to it until herdr is started again; and herdr 0.9.3, killed before it had saved
 *   the tabs opened last, was seen to give their panes' ids to the next ones; cwd: the folder of its shell or program; agent: the coding agent herdr recognized there (claude, codex, …);
 *   title: the terminal's title; size: its terminal's, from the tab's layout; activity: herdr's count of agents' state
 *   changes when this pane's agent changed state last — the larger, the more recent; none without an agent
 * @typedef {{ workspaces: readonly HerdrWorkspace[], tabs: readonly HerdrTab[], panes: readonly Pane[] }} HerdrSnapshot
 */

const agentStatuses = /** @type {const} */ (['idle', 'working', 'blocked', 'done', 'unknown']);

/**
 * What herdr shows: its workspaces, their tabs and the panes in them (the `herdr api snapshot` reply).
 * @param {unknown} json
 * @returns {HerdrSnapshot | undefined}
 */
export function snapshotOf(json) {
  const snapshot = partOf(json, 'snapshot');
  if (snapshot === undefined) return undefined;
  const sizes = paneSizes(snapshot.layouts);
  const activity = agentActivity(snapshot.agents);
  return {
    workspaces: recordsIn(snapshot.workspaces).flatMap((workspace) =>
      typeof workspace.workspace_id === 'string' && typeof workspace.label === 'string' && typeof workspace.number === 'number'
        ? [{ id: workspace.workspace_id, number: workspace.number, label: workspace.label, status: statusOf(workspace.agent_status), activeTab: text(workspace.active_tab_id) }]
        : [],
    ),
    tabs: recordsIn(snapshot.tabs).flatMap((tab) =>
      typeof tab.tab_id === 'string' && typeof tab.workspace_id === 'string' && typeof tab.label === 'string' && typeof tab.number === 'number'
        ? [{ id: tab.tab_id, workspaceId: tab.workspace_id, number: tab.number, label: tab.label, status: statusOf(tab.agent_status) }]
        : [],
    ),
    panes: recordsIn(snapshot.panes).flatMap((pane) =>
      typeof pane.pane_id === 'string' && typeof pane.workspace_id === 'string'
        ? [{ paneId: pane.pane_id, workspaceId: pane.workspace_id, tabId: text(pane.tab_id), terminal: text(pane.terminal_id), cwd: text(pane.cwd), agent: text(pane.agent), status: statusOf(pane.agent_status), title: text(pane.terminal_title_stripped), size: sizes.get(pane.pane_id), activity: activity.get(pane.pane_id) }]
        : [],
    ),
  };
}

/** A pane's terminal, as herdr knows it; by the pane's own id where herdr tells none. @param {Pane} pane */
export function terminalOf(pane) {
  return pane.terminal ?? pane.paneId;
}

/**
 * The title of a pane's terminal.
 * @param {unknown} json — the `herdr pane get` reply
 * @returns {string | undefined}
 */
export function paneTitle(json) {
  return text(partOf(json, 'pane')?.terminal_title_stripped);
}

/**
 * When each pane's agent changed state last, as herdr counts its agents' state changes.
 * @param {unknown} agents
 * @returns {Map<string, number>} — by pane id
 */
function agentActivity(agents) {
  return new Map(recordsIn(agents).flatMap((agent) => (typeof agent.pane_id === 'string' && typeof agent.state_change_seq === 'number' ? [/** @type {const} */ ([agent.pane_id, agent.state_change_seq])] : [])));
}

/**
 * The size of each pane's terminal, in columns and rows, from the layouts of the tabs.
 * @param {unknown} layouts
 * @returns {Map<string, PaneSize>} — by pane id
 */
function paneSizes(layouts) {
  return new Map(
    recordsIn(layouts).flatMap((layout) =>
      recordsIn(layout.panes).flatMap((pane) => {
        const rect = isRecord(pane.rect) ? pane.rect : {};
        return typeof pane.pane_id === 'string' && typeof rect.width === 'number' && typeof rect.height === 'number' ? [/** @type {const} */ ([pane.pane_id, { cols: rect.width, rows: rect.height }])] : [];
      }),
    ),
  );
}

/**
 * @param {unknown} value
 * @returns {Record<string, unknown>[]}
 */
function recordsIn(value) {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/**
 * @param {unknown} value
 * @returns {AgentStatus}
 */
function statusOf(value) {
  return agentStatuses.find((status) => status === value) ?? 'unknown';
}

/**
 * herdr reports a failure either by its exit code or by an error field in the JSON (e.g. protocol_mismatch).
 * @param {import('./composer.js').HerdrReply} reply
 * @returns {reply is { ok: true, json: unknown, text: string }}
 */
export function succeeded(reply) {
  return reply.ok && !(isRecord(reply.json) && reply.json.error !== undefined);
}

/**
 * herdr turned off (--no-herdr): as if it were not installed, so the page only reads sessions.
 * @type {import('./composer.js').RunHerdr}
 */
export const herdrTurnedOff = async () => ({ ok: false, error: 'herdr is turned off with --no-herdr', missing: true });

/**
 * A pane's terminal through herdr's commands — given to its socket or its program (herdr-socket.js).
 * @param {import('./composer.js').RunHerdr} herdr
 * @returns {import('./terminal.js').PaneIo}
 */
export function paneIoOf(herdr) {
  return {
    async read(pane) {
      const reply = await herdr(['pane', 'read', pane, '--source', 'visible', '--format', 'ansi']);
      return reply.ok ? { ok: true, text: reply.text } : { ok: false, missing: reply.missing };
    },
    async type(pane, text) {
      const reply = await herdr(['pane', 'send-text', pane, text]);
      if (succeeded(reply)) return { ok: true };
      return { ok: false, error: !reply.ok && reply.missing ? 'herdr-missing' : 'gone' };
    },
    async inFront(pane) {
      const reply = await herdr(['pane', 'process-info', '--pane', pane]);
      return succeeded(reply) ? foregroundPids(reply.json) : [];
    },
  };
}

