// @ts-check
// The sessions there are, and what stands beside one: what git says of the folder it works in, the "/" commands that its agent
// has for it, the agents' models to choose from and how much of their accounts is used.
import { holderOf } from '../agents.js';
import { readBranch } from '../git.js';
import { sendJson } from '../http.js';
import { askedFolders } from './asked-folder.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 * @typedef {import('../agents.js').Agent} Agent
 *
 * @typedef {import('./where-it-is.js').ElsewhereDeps & OwnDeps} SessionsDeps
 * @typedef {object} OwnDeps
 * @property {Pick<import('../sessions.js').SessionIndex, 'list' | 'changes' | 'info'>} sessions
 * @property {Readonly<Record<import('../../public/model/composer.js').Agent, Pick<Agent, 'holds' | 'commands' | 'usage' | 'models'>>>} agents
 * @property {Pick<import('../herdr-view.js').HerdrView, 'layout'>} herdrView
 */

/**
 * @param {SessionsDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function sessionAddresses({ sessions, agents, herdrView, computersOf }) {
  const { inFolder } = askedFolders({ sessions, herdrView, computersOf });
  return {
    get: {
      '/api/sessions': sendSessions,
      // the branch checked out in the folder now, for the header
      '/api/branch': inFolder(async ({ response }, folder) => {
        return sendJson(response, { branch: folder === undefined ? undefined : await readBranch(folder) });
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
}
