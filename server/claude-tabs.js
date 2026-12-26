// @ts-check
// Claude Code in herdr's tabs: which session each pane runs, and how one is started, gone on with and ended there.
//   ~/.claude/sessions/<pid>.json  → the process that has the session open
//   herdr pane process-info        → the pane that runs that process
// The viewer may have two launchers for it, ordinary Claude Code and one through GPT: a session goes on in the one it ran
// in, unless asked otherwise.
import { setTimeout as delay } from 'node:timers/promises';
import { foregroundPids, forkedFrom, succeeded } from './herdr.js';
import { shellStepMs } from './pane-shell.js';
import { latestRecords, processKey } from './registry.js';

/**
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {import('./claude-model.js').LastAnswer} LastAnswer
 * @typedef {{ launcher: 'claude' | 'claude-gpt', at: number }} Launch — a session started by the viewer: in ordinary Claude
 *   Code or through GPT, and when, in ms
 */

/**
 * @typedef {object} ClaudeTabsDeps
 * @property {import('./composer.js').RunHerdr} herdr
 * @property {() => Promise<readonly unknown[]>} readRecords — contents of ~/.claude/sessions/*.json
 * @property {string} command
 * @property {string | undefined} gptCommand — what starts Claude Code through GPT; none: the viewer does not
 * @property {(session: string) => Promise<LastAnswer | undefined>} answerOf — a session's last answer: its model, when
 * @property {() => Promise<import('../public/model/history.js').History>} history
 * @property {import('./herdr-view.js').Restarting} restart
 * @property {(pane: string) => void} trustFolder — the question whether to trust the folder answered yes, if it is asked
 */

/**
 * @param {ClaudeTabsDeps} deps
 * @returns {import('./herdr-view.js').TabAgent & { forkedFrom: (session: string) => Promise<string | undefined> }} —
 *   forkedFrom: the session this one goes on from as a fork of it, while it runs in a pane; until its first new message
 *   Claude Code keeps its conversation in that one's transcript alone
 */
export function claudeInTabs({ herdr, readRecords, command, gptCommand, answerOf, history, restart, trustFolder }) {
  /**
   * A process stays in its terminal while it runs: process-info is asked once for each Claude process — by its key
   * (registry.js): the number goes to another process once it is gone. By herdr's id of the terminal: the pane's changes
   * when its tab is moved to another workspace, and another pane may have it then.
   * @type {Map<string, string>}
   */
  const terminalByProcess = new Map();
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

  /** @param {string} session */
  const recordOf = async (session) => latestRecords(await readRecords()).get(session);

  /**
   * Which session runs in which pane: the processes of Claude Code's registry, found in herdr's panes.
   * @param {readonly Pane[]} panes
   * @returns {Promise<Map<string, string>>} — session ids by pane id
   */
  async function sessionsIn(panes) {
    const records = [...latestRecords(await readRecords()).values()];
    const claudePanes = panes.filter((pane) => pane.agent === 'claude');
    const lookedIn = claudePanes.map((pane) => pane.paneId).join(' ');
    const paneByTerminal = new Map(panes.map((pane) => [terminalOf(pane), pane.paneId]));
    for (const [process, terminal] of terminalByProcess) if (!paneByTerminal.has(terminal)) terminalByProcess.delete(process);
    const unknown = records.filter((record) => !terminalByProcess.has(processKey(record)) && outsideHerdr.get(processKey(record)) !== lookedIn);
    if (unknown.length > 0 && (await findPanes(claudePanes, unknown))) {
      for (const record of unknown) if (!terminalByProcess.has(processKey(record))) outsideHerdr.set(processKey(record), lookedIn);
    }
    /** @type {Map<string, string>} */
    const sessions = new Map();
    for (const record of records) {
      const pane = paneByTerminal.get(terminalByProcess.get(processKey(record)) ?? '');
      if (pane !== undefined) sessions.set(pane, record.sessionId);
    }
    return sessions;
  }

  /**
   * The panes of these processes, among herdr's Claude panes.
   * @param {readonly Pane[]} claudePanes
   * @param {readonly import('./registry.js').LiveRecord[]} records
   * @returns {Promise<boolean>} — whether every pane told its processes: one that did not may hold one of them
   */
  async function findPanes(claudePanes, records) {
    let told = true;
    for (const pane of claudePanes) {
      const info = await herdr(['pane', 'process-info', '--pane', pane.paneId]);
      if (!succeeded(info)) {
        told = false;
        continue;
      }
      for (const record of records.filter((one) => foregroundPids(info.json).includes(one.pid))) {
        terminalByProcess.set(processKey(record), terminalOf(pane));
        const parent = forkedFrom(info.json, record.pid);
        if (parent !== undefined) forkedByProcess.set(processKey(record), parent);
      }
    }
    return told;
  }

  /**
   * Which panes run Claude Code through GPT, and which do not: as the launch or the answer tells it. A pane where neither
   * does is left out, and so is each when the viewer has no such launcher.
   * @param {readonly Pane[]} panes
   * @param {ReadonlyMap<string, string>} sessions
   */
  async function throughGptIn(panes, sessions) {
    /** @type {Map<string, boolean>} */
    const throughGpt = new Map();
    if (gptCommand === undefined) return throughGpt;
    await Promise.all(panes.map(async ({ paneId, agent }) => {
      const session = sessions.get(paneId);
      if (agent !== 'claude' || session === undefined) return;
      const known = gptPanes.delete(paneId) || throughGptNow(await answerOf(session), launches.get(session));
      if (known !== undefined) throughGpt.set(paneId, known);
    }));
    return throughGpt;
  }

  /**
   * Whether a session ran through GPT: as its launch or its answer tells — neither telling, as the history does.
   * @param {string} session
   * @param {LastAnswer | undefined} answer
   */
  async function ranThroughGpt(session, answer) {
    return throughGptNow(answer, launches.get(session)) ?? (await history())[session]?.claudeGpt === true;
  }

  return {
    name: 'claude',
    launchers: gptCommand === undefined ? ['claude'] : ['claude', 'claude-gpt'],
    forks: true,
    titlesTerminal: true,
    async look(panes) {
      const sessions = await sessionsIn(panes);
      return { sessions, throughGpt: await throughGptIn(panes, sessions) };
    },
    hasOpen: async (session) => (await recordOf(session)) !== undefined,
    async startOf({ goOn, launcher, variables }) {
      const answer = goOn === undefined ? undefined : await answerOf(goOn.session);
      const throughGpt = launcher === 'as-it-ran' ? goOn !== undefined && (await ranThroughGpt(goOn.session, answer)) : launcher === 'claude-gpt';
      const program = throughGpt ? gptCommand : command;
      if (program === undefined) return undefined;
      // quoted: zsh takes the brackets of gpt-6-sol[1m] for a pattern
      const model = throughGpt && answer !== undefined && isGptModel(answer.model) ? ['--model', answer.model.includes('[') ? `'${answer.model}'` : answer.model] : [];
      return {
        line: `${shellVariables(variables, restart.shell)}${[program, ...goingOn(goOn), ...model].join(' ')}`,
        started(pane, at) {
          if (throughGpt) gptPanes.add(pane);
          if (goOn?.as === 'resume') launches.set(goOn.session, { launcher: throughGpt ? 'claude-gpt' : 'claude', at });
          trustFolder(pane);
        },
      };
    },
    async end(pane, session) {
      const record = await recordOf(session);
      if (record === undefined || !(await restart.endProcess(record.pid))) return false;
      // the shell is back once Claude Code is gone: what is typed meanwhile waits for it
      await delay(shellStepMs);
      return true;
    },
    async forkedFrom(session) {
      const record = await recordOf(session);
      return record === undefined ? undefined : forkedByProcess.get(processKey(record));
    },
  };
}

/** A pane's terminal, as herdr knows it; by the pane's own id where herdr tells none. @param {Pane} pane */
function terminalOf(pane) {
  return pane.terminal ?? pane.paneId;
}

/**
 * What follows Claude Code's command to go on with a session.
 * @param {import('./herdr-view.js').GoOn | undefined} goOn
 * @returns {string[]}
 */
function goingOn(goOn) {
  if (goOn === undefined) return [];
  return goOn.as === 'resume' ? ['--resume', goOn.session] : ['--resume', goOn.session, '--fork-session'];
}

/**
 * Variables set ahead of a command typed into a shell, as the shell sets them: PowerShell's for the rest of the shell's
 * life, a POSIX shell's for the command alone.
 * @param {readonly import('./herdr-view.js').ShellVariable[]} env
 * @param {'powershell' | 'posix'} shell
 * @returns {string}
 */
function shellVariables(env, shell) {
  return env.map(({ name, value }) => (shell === 'powershell' ? `$env:${name}='${value}'; ` : `${name}=${value} `)).join('');
}

/** @param {string | undefined} model @returns {boolean} */
function isGptModel(model) {
  return model !== undefined && /^gpt-[a-z0-9.-]+(?:\[1m\])?$/.test(model);
}

/**
 * Whether a session runs through GPT now: as the viewer last started it — unless it has answered since — else as its last
 * answer came; unknown while neither tells.
 * @param {LastAnswer | undefined} answer
 * @param {Launch | undefined} launch
 * @returns {boolean | undefined}
 */
function throughGptNow(answer, launch) {
  if (launch !== undefined && (answer === undefined || answer.at < launch.at)) return launch.launcher === 'claude-gpt';
  return answer === undefined ? undefined : isGptModel(answer.model);
}
