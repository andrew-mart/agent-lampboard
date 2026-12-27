// @ts-check
// The sessions there are, and what stands beside one: what git says of the folder it works in, the "/" commands that its agent
// has for it, the agents' models to choose from and how much of their accounts is used.
import { terminalFolder } from '../../public/model/herdr.js';
import { isPaneId, isSessionId } from '../../public/model/ids.js';
import { holderOf } from '../agents.js';
import { branchChanges, branchFileDiff } from '../branch-changes.js';
import { isCommit, readBranch } from '../git.js';
import { refuse, sendJson } from '../http.js';
import { sessionFolder } from '../session-folder.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 * @typedef {import('../agents.js').Agent} Agent
 *
 * @typedef {object} SessionsDeps
 * @property {Pick<import('../sessions.js').SessionIndex, 'list' | 'changes' | 'info'>} sessions
 * @property {Readonly<Record<import('../../public/model/composer.js').Agent, Pick<Agent, 'holds' | 'commands' | 'usage' | 'models'>>>} agents
 * @property {Pick<import('../herdr-view.js').HerdrView, 'layout'>} herdrView
 */

/**
 * @param {SessionsDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function sessionAddresses({ sessions, agents, herdrView }) {
  return {
    get: {
      '/api/sessions': sendSessions,
      // the branch checked out in the folder now, for the header
      '/api/branch': inFolder(async ({ response }, folder) => {
        return sendJson(response, { branch: folder === undefined ? undefined : await readBranch(folder) });
      }),
      // what that branch changed since it was made: its commits and files, what is not committed yet too; ?base=<a branch to
      // compare with instead>
      '/api/changes': inFolder(async ({ url, response }, folder) => {
        const base = url.searchParams.get('base') || undefined;
        return sendJson(response, folder === undefined ? noRepository : await branchChanges(folder, { base }));
      }),
      // one changed file's diff since the base the page was given
      '/api/changes/file': inFolder(async ({ url, response }, folder) => {
        const file = changedFileIn(url);
        if (file === undefined) return refuse(response, 400, 'Bad file or base');
        return sendJson(response, folder === undefined ? noRepository : await branchFileDiff(folder, file));
      }),
      ...ofAgents(),
    },
    topics: { sessions: async (read) => (await read()).revision },
    ofSession: {
      get: {
        // its agent's commands, and the skills of the folder it started in — its project's, where Claude Code finds them, though
        // the session moved on with cd
        '/api/commands': async ({ session, response }) => {
          const known = await sessions.info(session);
          // a thread of Codex's just started is not listed until something is said in it
          const agent = known === undefined ? ((await holderOf(agents, session)) ?? agents.claude) : agents[known.agent];
          return sendJson(response, await agent.commands(known?.startedIn));
        },
      },
    },
  };

  /**
   * What each agent tells of itself, at addresses of its own. Its account's usage: /api/usage is Claude Code's, /api/usage/codex
   * and /api/usage/agy the others'. The models to choose from in a session, with their efforts, where it lists them:
   * /api/codex/models and /api/agy/models.
   */
  function ofAgents() {
    /** @type {Record<string, (asked: Asked) => Promise<void>>} */
    const addresses = {};
    for (const [name, { usage, models }] of Object.entries(agents)) {
      const usageAddress = name === 'claude' ? '/api/usage' : `/api/usage/${name}`;
      addresses[usageAddress] = async ({ response }) => sendJson(response, (await usage()) ?? {});
      if (models !== undefined) addresses[`/api/${name}/models`] = async ({ response }) => sendJson(response, { models: await models() });
    }
    return addresses;
  }

  /**
   * The list of sessions.
   * @param {Asked} asked — ?since=<version from the last reply>&run=<its run>: only what changed since; an empty version, or
   *   another run: everything; a page loaded before runs were told names none; &observed=<the look the page was told of>
   */
  async function sendSessions({ url, response }) {
    const since = url.searchParams.get('since');
    if (since === null) return sendJson(response, await sessions.list());
    const from = since === '' || !Number.isFinite(Number(since)) ? undefined : { run: url.searchParams.get('run') ?? undefined, version: Number(since) };
    return sendJson(response, await sessions.changes(from, url.searchParams.get('observed') ?? undefined));
  }

  /**
   * A question about the folder a session works in, or a pane of herdr's, for a terminal's header.
   * @param {(asked: Asked, folder: string | undefined) => Promise<void> | void} answer
   * @returns {(asked: Asked) => Promise<void>} — asked: ?session=<id> or ?pane=<id>
   */
  function inFolder(answer) {
    return async (asked) => {
      const { url, response } = asked;
      const pane = url.searchParams.get('pane');
      if (pane !== null) {
        if (!isPaneId(pane)) return refuse(response, 400, 'Bad pane id');
        return answer(asked, terminalFolder(await herdrView.layout(), { kind: 'pane', id: pane }));
      }
      const session = url.searchParams.get('session');
      if (!isSessionId(session)) return refuse(response, 400, 'Bad session id');
      return answer(asked, await sessionFolder(session, { sessions, herdrView }));
    };
  }
}

const noRepository = { ok: false, error: 'not-a-repository' };

/** @typedef {import('../../public/model/branch-changes.js').ChangeStatus} ChangeStatus */
/** @type {readonly ChangeStatus[]} */
const changeStatuses = ['modified', 'added', 'deleted', 'renamed', 'copied', 'type-changed', 'untracked'];

/**
 * The changed file a diff is asked for.
 * @param {URL} url — ?base=<a commit>&path=<the file>&old=<its path before it was renamed>&status=<how it changed>
 * @returns {{ base: string, path: string, oldPath: string | undefined, status: ChangeStatus } | undefined}
 */
function changedFileIn({ searchParams }) {
  const base = searchParams.get('base') ?? '';
  const path = searchParams.get('path') ?? '';
  const status = changeStatuses.find((one) => one === searchParams.get('status'));
  if (!isCommit(base) || path === '' || status === undefined) return undefined;
  return { base, path, oldPath: searchParams.get('old') || undefined, status };
}
