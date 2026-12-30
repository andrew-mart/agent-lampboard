// @ts-check
// Claude Code in herdr's tabs: which session each pane runs, and how one is started, gone on with and ended there.
//   ~/.claude/sessions/<pid>.json  → the process that has the session open
//   herdr pane process-info        → the pane that runs that process
// The viewer may have two launchers for it, ordinary Claude Code and one through GPT: a session goes on in the one it ran
// in, unless asked otherwise.
import { setTimeout as delay } from 'node:timers/promises';
import { isSessionId } from '../public/model/ids.js';
import { forkedFrom } from './herdr.js';
import { shellStepMs } from './pane-shell.js';
import { latestRecords, processKey } from './registry.js';

/**
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {import('./claude-model.js').LastAnswer} LastAnswer
 * @typedef {{ launcher: 'claude' | 'claude-gpt', at: number }} Launch — a session started by the viewer: in ordinary Claude
 *   Code or through GPT, and when, in ms
 */

/**
 * @param {object} claude
 * @param {string} claude.command
 * @param {string | undefined} claude.gptCommand — what starts Claude Code through GPT; none: the viewer does not
 * @param {() => Promise<readonly unknown[]>} claude.readRecords — contents of ~/.claude/sessions/*.json
 * @param {import('./herdr-view.js').TabAgentDeps} deps
 * @returns {import('./herdr-view.js').TabAgent & { forkedFrom: (session: string) => Promise<string | undefined> }} —
 *   forkedFrom: the session this one goes on from as a fork of it, while it runs in a pane; until its first new message
 *   Claude Code keeps its conversation in that one's transcript alone
 */
export function claudeInTabs({ command, gptCommand, readRecords }, { state, sessions, restart }) {
  /** The processes of Claude Code's registry at the last look at herdr, by their keys (registry.js). @type {ReadonlySet<string>} */
  let processesSeen = new Set();
  /**
   * The sessions in the panes that go on from another as a fork — a tab duplicated from the page — with that one, as the
   * command line of their process tells it.
   * @type {ReadonlyMap<string, string>}
   */
  let forks = new Map();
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
   * Which session runs in which pane: that of the process in front of it, as Claude Code's registry has it. One suspended
   * with Ctrl+Z is in no pane: its shell is in front, or another Claude Code started there since. Nor is one moved to the
   * background: which session that terminal shows is told nowhere.
   * @param {readonly Pane[]} panes
   * @param {import('./session-panes.js').Fronts} fronts
   * @returns {Promise<Map<string, string>>} — session ids by pane id
   */
  async function sessionsIn(panes, fronts) {
    const records = [...latestRecords(await readRecords()).values()];
    /** @param {import('./session-panes.js').Front | undefined} front */
    const recordIn = (front) => records.find(({ pid }) => front?.pids.includes(pid));
    // a process come since the last look may be in front where another was before
    if (records.some((record) => !processesSeen.has(processKey(record)))) fronts.doubt(panes);
    processesSeen = new Set(records.map(processKey));
    /** @type {Map<string, string>} */
    const byPane = new Map();
    /** @type {Map<string, string>} */
    const forked = new Map();
    for (const pane of panes) {
      const front = await fronts.of(pane, (told) => recordIn(told) !== undefined);
      const record = recordIn(front);
      if (record === undefined || record.isParked) continue;
      byPane.set(pane.paneId, record.sessionId);
      const parent = forkedFrom(front?.info, record.pid);
      if (parent !== undefined) forked.set(record.sessionId, parent);
    }
    forks = forked;
    return byPane;
  }

  /**
   * Which panes run Claude Code through GPT, and which do not: as the launch or the answer tells it. A pane where neither
   * does is left out, and so is each when the viewer has no such launcher.
   * @param {ReadonlyMap<string, string>} byPane — the sessions
   */
  async function throughGptIn(byPane) {
    /** @type {Map<string, boolean>} */
    const throughGpt = new Map();
    if (gptCommand === undefined) return throughGpt;
    await Promise.all([...byPane].map(async ([pane, session]) => {
      const known = gptPanes.delete(pane) || throughGptNow(await sessions.claudeModelOf(session), launches.get(session));
      if (known !== undefined) throughGpt.set(pane, known);
    }));
    return throughGpt;
  }

  /**
   * Whether a session ran through GPT: as its launch or its answer tells — neither telling, as the history does.
   * @param {string} session
   * @param {LastAnswer | undefined} answer
   */
  async function ranThroughGpt(session, answer) {
    return throughGptNow(answer, launches.get(session)) ?? (await state.history.all())[session]?.claudeGpt === true;
  }

  /**
   * What a session is gone on with from. Before its first message there is nothing of it to go on with: a copy of another one
   * is made of that one again, and a new one starts anew.
   * @param {import('./herdr-view.js').GoOn} goOn
   * @returns {Promise<import('./herdr-view.js').GoOn | undefined>}
   */
  async function goneOnFrom(goOn) {
    if ((await sessions.find(goOn.session)) !== undefined) return goOn;
    const parent = forks.get(goOn.session);
    return parent === undefined ? undefined : { session: parent, as: 'fork' };
  }

  return {
    name: 'claude',
    launchers: gptCommand === undefined ? ['claude'] : ['claude', 'claude-gpt'],
    forks: true,
    titlesTerminal: true,
    async look(panes, fronts) {
      const byPane = await sessionsIn(panes.filter((pane) => pane.agent === 'claude'), fronts);
      return { sessions: byPane, throughGpt: await throughGptIn(byPane) };
    },
    tellsWhatIsOpen: true,
    // its record names the process: /clear or /resume there, and that process's record has another session
    async stillIn(session) {
      const record = await recordOf(session);
      return record?.isParked === true ? undefined : record;
    },
    open: recordOf,
    async startOf({ goOn, launcher, variables }) {
      const from = goOn === undefined ? undefined : await goneOnFrom(goOn);
      // a copy may have been made of a session by its name, which is no word to type into a shell
      if (from !== undefined && !isSessionId(from.session)) return undefined;
      const answer = from === undefined ? undefined : await sessions.claudeModelOf(from.session);
      const throughGpt = launcher === 'as-it-ran' ? goOn !== undefined && (await ranThroughGpt(goOn.session, answer)) : launcher === 'claude-gpt';
      const program = throughGpt ? gptCommand : command;
      if (program === undefined) return undefined;
      // quoted: zsh takes the brackets of gpt-6-sol[1m] for a pattern
      const model = throughGpt && answer !== undefined && isGptModel(answer.model) ? ['--model', `'${answer.model}'`] : [];
      // Claude Code takes up the model of a session it resumes, but the effort is that of its settings again
      const effort = answer?.effort === undefined ? [] : ['--effort', answer.effort];
      // its models are Claude's: through GPT there are others
      const chosen = from === undefined && !throughGpt ? startingWith(await state.startChoices.get('claude')) : [];
      return {
        line: `${shellVariables(variables, restart.shell)}${[program, ...goingOn(from), ...model, ...effort, ...chosen].join(' ')}`,
        started(pane, at) {
          if (throughGpt) gptPanes.add(pane);
          if (from?.as === 'resume') launches.set(from.session, { launcher: throughGpt ? 'claude-gpt' : 'claude', at });
        },
        trustsFolder: true,
      };
    },
    async end(pane, session) {
      const record = await recordOf(session);
      if (record === undefined || !(await restart.endProcess(record.pid))) return false;
      // the shell is back once Claude Code is gone: what is typed meanwhile waits for it
      await delay(shellStepMs);
      return true;
    },
    forkedFrom: async (session) => forks.get(session),
  };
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
 * What follows Claude Code's command to start a new session with what was chosen for it.
 * @param {import('../public/model/start-choices.js').StartChoice | undefined} choice
 * @returns {string[]}
 */
function startingWith(choice) {
  if (choice === undefined) return [];
  return ['--model', choice.model, ...(choice.effort === undefined ? [] : ['--effort', choice.effort])];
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
