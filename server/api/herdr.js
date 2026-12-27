// @ts-check
// herdr as the page shows it: its workspaces and tabs with the agents in them, how those stand, where sessions ran; the
// commands of the page's to herdr; and a pane's terminal, its screen and its keys.
import { commandsAddress, readCommand } from '../../public/model/herdr-commands.js';
import { isPaneId } from '../../public/model/ids.js';
import { endingOf } from '../../public/model/open-tabs.js';
import { createAttempts } from '../attempts.js';
import { eventStream, fieldsOf, refuse, sendJson, sendOnceDone, sendRevalidated } from '../http.js';
import { subagentsWorkOn, withSubagentsAtWork } from '../subagent-turns.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 * @typedef {import('../http.js').Told} Told
 * @typedef {import('../../public/model/herdr.js').HerdrLayout} HerdrLayout
 *
 * @typedef {object} HerdrDeps
 * @property {Pick<import('../herdr-view.js').HerdrView, 'layout' | 'workspacesOf' | 'history' | 'carryOut'>} herdrView
 * @property {Pick<import('../sessions.js').SessionIndex, 'list'>} sessions
 * @property {import('../transcripts.js').Transcripts} transcripts
 * @property {Pick<import('../terminal.js').Terminals, 'stream' | 'type'>} terminals
 * @property {import('../tab-memory.js').ReadTabMemory} tabMemory
 */

/**
 * @param {HerdrDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function herdrAddresses({ herdrView, sessions, transcripts, terminals, tabMemory }) {
  const attempt = createAttempts();

  return {
    get: {
      // The page asks about these every few seconds: an unchanged reply goes without its body.
      '/api/herdr': async ({ response }) => sendRevalidated(response, await shownLayout()),
      '/api/workspaces': async ({ response }) => sendRevalidated(response, await herdrView.workspacesOf(await sessions.list())),
      // where sessions ran in herdr, closed ones included: the session list finds them by workspace and tab
      '/api/history': async ({ response }) => sendRevalidated(response, await herdrView.history()),
      // the open tabs summed up (public/model/open-tabs.js): how their sessions' last answers end, the memory they hold
      '/api/tabs/endings': async ({ response }) => sendJson(response, await tabEndings()),
      '/api/tabs/memory': async ({ response }) => {
        const tabs = tabsOf(await herdrView.layout()).map(({ id, panes }) => ({ id, panes: panes.map((pane) => pane.id) }));
        return sendJson(response, await tabMemory(tabs));
      },
      '/api/pane/stream': streamPane,
    },
    topics: {
      herdr: (read) => shownLayout(async () => (await read()).sessions),
      workspaces: async (read) => herdrView.workspacesOf((await read()).sessions),
      history: herdrView.history,
    },
    post: {
      '/api/pane/input': typeIntoPane,
      [`${commandsAddress}*`]: carryOut,
    },
  };

  /**
   * herdr's layout as the page shows it: an agent at rest whose subagents work on — it ended a turn told one's report,
   * waiting for the others — shown at work, its lamp not lit green, no chime (subagent-turns.js).
   * @param {Parameters<typeof herdrView.layout>[0]} [readSessions]
   * @returns {Promise<HerdrLayout>}
   */
  async function shownLayout(readSessions) {
    const layout = await herdrView.layout(readSessions);
    const resting = panesOf(layout).filter(({ status }) => status === 'done' || status === 'idle');
    const now = Date.now();
    /** @type {Set<string>} */
    const working = new Set();
    await eachSessionIn(resting, 'whether its subagents work on', async (session) => {
      if (await subagentsWorkOn(transcripts, session, now)) working.add(session);
    });
    return working.size === 0 ? layout : withSubagentsAtWork(layout, working);
  }

  /** How the last answer of each session open in a herdr tab ends: a session with none, or answered since, left out. */
  async function tabEndings() {
    /** @type {Record<string, import('../../public/model/open-tabs.js').Ending>} */
    const endings = {};
    await eachSessionIn(panesOf(await herdrView.layout()), 'how its last answer ends', async (session) => {
      const answer = await transcripts.of(session).lastAnswer();
      if (answer !== undefined) endings[session] = endingOf(answer);
    });
    return endings;
  }

  /**
   * Looks into the transcript of each session open in these panes. One that cannot be read — another user's, or held by another
   * program — is passed over: its error would be the answer about all the others.
   * @param {readonly import('../../public/model/herdr.js').HerdrPane[]} panes
   * @param {string} sought What is looked for there, as the log tells of it.
   * @param {(session: string) => Promise<void>} look
   */
  async function eachSessionIn(panes, sought, look) {
    const open = new Set(panes.map((pane) => pane.session).filter((session) => session !== undefined));
    await Promise.all([...open].map((session) => attempt(`The transcript of session ${session} does not tell ${sought}: it cannot be read`, () => look(session), undefined)));
  }

  /** A command of the page's to herdr (public/model/herdr-commands.js). @param {Told} told — rest: its name; body: what goes with it */
  async function carryOut({ rest, body, response }) {
    const asked = readCommand(rest, body);
    if (asked === undefined) return refuse(response, 404, 'Not found');
    if ('refusal' in asked) return refuse(response, 400, asked.refusal);
    return sendOnceDone(response, herdrView.carryOut(asked.name, asked.parts));
  }

  /**
   * A pane's screen for the page's terminal, as it changes, until the pane is gone or the page closes the stream.
   * @param {Asked} asked — ?pane=<its id>
   */
  async function streamPane({ url, request, response }) {
    const pane = url.searchParams.get('pane');
    if (!isPaneId(pane)) return refuse(response, 400, 'Bad pane id');
    const events = eventStream(request, response);
    await terminals.stream(pane, events.send, events.signal);
    events.end();
  }

  /** Keys from the page's terminal, typed into a pane. @param {Told} told — { pane, data, typist, turn } (terminal.js: KeysTurn) */
  async function typeIntoPane({ body, response }) {
    const { pane, data, typist, turn } = fieldsOf(body);
    if (!isPaneId(pane) || typeof data !== 'string') return refuse(response, 400, 'Bad pane input');
    const order = typeof typist === 'string' && typeof turn === 'number' ? { typist, turn } : undefined;
    return sendJson(response, await terminals.type(pane, data, order));
  }
}

/** @param {HerdrLayout} layout */
function tabsOf(layout) {
  return layout.workspaces.flatMap((workspace) => workspace.tabs);
}

/** @param {HerdrLayout} layout */
function panesOf(layout) {
  return tabsOf(layout).flatMap((tab) => tab.panes);
}
