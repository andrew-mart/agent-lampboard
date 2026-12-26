// @ts-check
// Prompts from the web page into a live session — Claude Code's, Codex's or Antigravity CLI's (agy) — and the page's other
// commands in its terminal. Here the session is found in its herdr pane, by the agent it is of, its terminal is given one
// command at a time, and the prompts the page sent are remembered. How a command is carried out is each agent's own:
// claude-terminal.js, codex-terminal.js, agy-terminal.js.
import { agyInPanes } from './agy-terminal.js';
import { claudeInPanes } from './claude-terminal.js';
import { codexInPanes } from './codex-terminal.js';
import { succeeded, toTerminalInput } from './herdr.js';

/**
 * @typedef {{ ok: true, json: unknown, text: string } | { ok: false, error: string, missing: boolean }} HerdrReply — text:
 *   what herdr printed; missing: herdr is not installed (no such program)
 * @typedef {(args: readonly string[]) => Promise<HerdrReply>} RunHerdr
 * @typedef {import('../public/model/composer.js').LiveState} LiveState — the /api/live contract, shared with the page
 * @typedef {import('../public/model/composer.js').SendOutcome} SendOutcome
 * @typedef {import('../public/model/composer.js').TakeBackOutcome} TakeBackOutcome
 * @typedef {import('../public/model/composer.js').ClearInputOutcome} ClearInputOutcome
 * @typedef {import('../public/model/composer.js').ArchiveReply} ArchiveReply
 * @typedef {import('../public/model/composer.js').StopOutcome} StopReply
 * @typedef {import('../public/model/composer.js').BtwReply} BtwReply
 * @typedef {import('../public/model/dialog.js').Dialog} Dialog
 * @typedef {import('../public/model/dialog.js').DialogReply} DialogReply
 * @typedef {'present' | 'missing' | 'unreachable'} Presence — herdr's: missing — not installed
 * @typedef {'herdr-missing' | 'offline' | 'no-herdr' | 'outside-herdr'} NoPane — why a session has no pane to type into
 * @typedef {{ stepsUp: number, prompt: string, sentAt: number | undefined, action: import('./rewind.js').RewindAction }} RewindRequest
 *   sentAt — when the message was sent, ms: told apart from others of the same words by its age
 * @typedef {import('./rewind.js').RewindOutcome | { ok: false, error: NoPane | 'busy' | 'subagent' }} RewindReply
 */

/**
 * An agent as the composer reaches its sessions. There is one adapter for each agent, and all that is that agent's own is
 * in it.
 * @typedef {object} ComposedAgent
 * @property {(sessionId: string, herdrAnswers: boolean) => Promise<Found | undefined>} find — where the session runs; none:
 *   it is not this agent's, or it is closed
 */

/**
 * @typedef {{ kind: 'live', session: PaneSession } | { kind: 'no-herdr' | 'outside-herdr', status: string }} Found
 */

/**
 * A session in its herdr pane: the page's commands, as its agent carries them out. The composer sees to their order; a
 * command the session has not is left out, and the composer refuses it.
 * @typedef {object} PaneSession
 * @property {string} pane
 * @property {() => Promise<Look>} look
 * @property {(prompt: string) => Promise<import('./prompt-box.js').Sent & { picker?: true }>} send — queued by the agent
 *   while it works; picker: the text opened a picker of the agent's, it was no prompt
 * @property {(prompt: string) => Promise<import('./prompt-box.js').Sent>} sendNow — into the turn under way; an empty one:
 *   what waits in the agent's queue goes there
 * @property {(asked: QueueAsked) => Promise<TakeBackOutcome>} takeBackQueue
 * @property {() => Promise<ClearInputOutcome>} clearInput
 * @property {(question: string) => Promise<BtwReply>} btw
 * @property {(question: string) => Promise<BtwReply>} [resumeBtw] - the answer read off the panel open for the question
 * @property {(answer: DialogAnswer) => Promise<DialogReply>} answer
 * @property {() => Promise<ArchiveReply>} [archiveSide]
 * @property {(sent: readonly string[]) => Promise<import('./stop.js').StopOutcome>} interrupt — sent: the prompts the page
 *   sent the session, the latest last
 * @property {(request: RewindRequest) => Promise<RewindReply>} rewind
 */

/**
 * @typedef {object} Look — what a session's terminal shows
 * @property {string} status — busy, idle; or why no prompt goes there now: subagent, side
 * @property {Dialog | undefined} dialog — what the agent asks
 * @property {readonly string[]} queued — what waits in its queue, when nothing but its screen tells it
 * @property {() => Promise<Look>} [openQuestion] - a question the agent keeps out of sight until it is opened with keys:
 *   opens it
 *
 * @typedef {{ sent: readonly string[], offered: string | undefined }} QueueAsked — sent: the prompts the page sent the
 *   session, the latest last; offered: the message the page offered to edit, where it is one
 * @typedef {{ steps: readonly import('../public/model/dialog.js').DialogStep[], shown: string, messages: () => Promise<readonly string[]> }} DialogAnswer
 *   — shown: the options the page showed (dialogPrint): the keys go only while the terminal shows them; messages: those the
 *   rewind menu lists, whole, as the transcript has them — read only when an answer puts one back
 */

const presenceTtlMs = 30_000;
/** How many of the latest prompts sent from the page are kept per session: Esc gives back the one Claude had not started on. */
const keptPrompts = 5;

/**
 * @typedef {object} ComposerDeps
 * @property {() => Promise<readonly unknown[]>} readRecords — contents of ~/.claude/sessions/*.json
 * @property {RunHerdr} herdr — runs the herdr CLI with arguments
 * @property {(sessionId: string) => Promise<import('./herdr-view.js').AgentPlace>} codexPlace — where a Codex session runs
 * @property {(sessionId: string) => Promise<string | undefined>} [codexSideOf] - the side conversation open beside a Codex
 *   thread
 * @property {import('./codex-terminal.js').SideToggle} [codexSideToggle] - this computer's own, unless told
 * @property {(sessionId: string) => Promise<import('./herdr-view.js').AgentPlace>} [agyPlace] - where agy runs a
 *   conversation; none told: no agy here
 * @property {() => Promise<import('./agy-terminal.js').QueuedMode>} [agyQueuedMode]
 */

/** @param {ComposerDeps} deps */
export function createComposer({ readRecords, herdr, codexPlace, codexSideOf, codexSideToggle, agyPlace, agyQueuedMode }) {
  /** In the order they are asked whose a session is. @type {readonly ComposedAgent[]} */
  const agents = [
    claudeInPanes({ herdr, readRecords }),
    ...(agyPlace === undefined ? [] : [agyInPanes({ herdr, placeOf: agyPlace, queuedMode: agyQueuedMode })]),
    codexInPanes({ herdr, placeOf: codexPlace, sideOf: codexSideOf, sideToggle: codexSideToggle }),
  ];
  /** Prompts the page typed into each session, newest last. */
  /** @type {Map<string, readonly string[]>} */
  const sentPrompts = new Map();
  /** The side questions being answered, by session: the page asking again — its request lost — joins the one asked. */
  /** @type {Map<string, { question: string, reply: Promise<BtwReply> }>} */
  const asidesAnswered = new Map();
  /**
   * What the page does in a session's terminal goes one thing at a time: the keys of a prompt typed while a side
   * panel or the /rewind menu is open would be the panel's or the menu's. By session, and by pane as well: two sessions may
   * have one terminal between them, as a Codex thread and its side conversation do.
   */
  const turns = createTurns();

  /** Whether herdr is installed is cached briefly: the page asks about the session every few seconds. */
  /** @type {{ at: number, presence: Presence } | undefined} */
  let presenceCache;

  /** @returns {Promise<Presence>} */
  async function herdrPresence() {
    if (presenceCache !== undefined && Date.now() - presenceCache.at < presenceTtlMs) return presenceCache.presence;
    const presence = presenceIn(await herdr(['pane', 'list']));
    presenceCache = { at: Date.now(), presence };
    return presence;
  }

  /**
   * Where the session is: without herdr it cannot be written to at all (and no input box is needed); one no agent has open
   * is not running.
   * @param {string} sessionId
   * @returns {Promise<Found | { kind: 'herdr-missing' | 'offline' }>}
   */
  async function locate(sessionId) {
    const presence = await herdrPresence();
    if (presence === 'missing') return { kind: 'herdr-missing' };
    for (const agent of agents) {
      const found = await agent.find(sessionId, presence === 'present');
      if (found !== undefined) return found;
    }
    return { kind: 'offline' };
  }

  /**
   * A command in the session's terminal, in its turn; refused when the session has no pane to carry it out in.
   * @template T
   * @param {string} sessionId
   * @param {(session: PaneSession) => Promise<T>} command
   * @returns {Promise<T | { ok: false, error: NoPane }>}
   */
  function drive(sessionId, command) {
    return turns.take(sessionId, async () => {
      const where = await locate(sessionId);
      if (where.kind !== 'live') return { ok: false, error: where.kind };
      const { session } = where;
      return turns.take(session.pane, () => command(session));
    });
  }

  /** @param {string} sessionId */
  const sentTo = (sessionId) => sentPrompts.get(sessionId) ?? [];
  /** @param {string} sessionId @param {string} prompt */
  const remember = (sessionId, prompt) => sentPrompts.set(sessionId, [...sentTo(sessionId), prompt].slice(-keptPrompts));

  return {
    /**
     * @param {string} sessionId
     * @returns {Promise<LiveState>}
     */
    async liveState(sessionId) {
      const where = await locate(sessionId);
      if (where.kind !== 'live') return 'status' in where ? { state: where.kind, status: where.status } : { state: where.kind };
      const { session } = where;
      const sessionDriven = turns.watch(sessionId);
      const paneDriven = turns.watch(session.pane);
      const seen = await session.look();
      // While the viewer itself drives the terminal (rewind, /btw, typing, answering), transient panels on screen
      // (such as agy's "Rewind Conversation") belong to that operation — never surface them as a dialog card.
      const driving = sessionDriven();
      const { openQuestion } = seen;
      const look = openQuestion === undefined || driving || paneDriven() ? seen : await turns.take(sessionId, () => turns.take(session.pane, openQuestion));
      return { state: 'live', status: look.status, pane: session.pane, dialog: driving ? undefined : look.dialog, queued: look.queued };
    },
    /**
     * A prompt into the session: the text into its input box, and in with the key that sends it; an agent at work queues it.
     * @param {string} sessionId
     * @param {string} text
     * @returns {Promise<SendOutcome>}
     */
    async send(sessionId, text) {
      const prompt = toTerminalInput(text);
      if (prompt === '') return { ok: false, error: 'empty' };
      return drive(sessionId, async (session) => {
        const sent = await session.send(prompt);
        if (!sent.ok) return sent;
        if (sent.picker === undefined) remember(sessionId, prompt);
        return { ok: true, pane: session.pane };
      });
    },
    /**
     * A prompt into the session's turn under way, not left in the agent's queue for its end; with none, what waits in the
     * queue goes there instead.
     * @param {string} sessionId
     * @param {string} text — none: the queue goes alone
     * @returns {Promise<SendOutcome>}
     */
    async sendNow(sessionId, text) {
      const prompt = toTerminalInput(text);
      return drive(sessionId, async (session) => {
        const sent = await session.sendNow(prompt);
        if (!sent.ok) return sent;
        if (prompt !== '') remember(sessionId, prompt);
        return { ok: true, pane: session.pane };
      });
    },
    /**
     * Clear the unsent draft in the session's terminal without submitting or interrupting a turn.
     * @param {string} sessionId
     * @returns {Promise<ClearInputOutcome>}
     */
    clearInput: (sessionId) => drive(sessionId, (session) => session.clearInput()),
    /**
     * What waits in the agent's queue taken back out of its terminal for the page's box — to be changed there, or dropped:
     * all of it from Claude Code and agy, the last message alone from Codex; as the page sent the messages, or as the
     * terminal shows them when they were queued there. The turn under way goes on.
     * @param {string} sessionId
     * @param {string} [offered] The Codex follow-up the page offered to edit.
     * @returns {Promise<TakeBackOutcome>}
     */
    takeBackQueue: (sessionId, offered) => drive(sessionId, (session) => session.takeBackQueue({ sent: sentTo(sessionId), offered })),
    /**
     * A side question, as /btw in the session's terminal: the agent answers from the conversation without adding to it.
     * @param {string} sessionId
     * @param {string} question
     * @returns {Promise<BtwReply>}
     */
    async btw(sessionId, question) {
      if (question.trim() === '') return { ok: false, error: 'empty' };
      const reply = drive(sessionId, (session) => session.btw(question));
      asidesAnswered.set(sessionId, { question, reply });
      try {
        return await reply;
      } finally {
        if (asidesAnswered.get(sessionId)?.reply === reply) asidesAnswered.delete(sessionId);
      }
    },
    /**
     * The answer of a side question asked before, the page's request for it lost — the viewer restarted, the network
     * dropped: the question still answered here is joined; else its answer is read off the panel still open for it in the
     * terminal, nothing asked again.
     * @param {string} sessionId
     * @param {string} question
     * @returns {Promise<BtwReply>}
     */
    resumeBtw(sessionId, question) {
      const answering = asidesAnswered.get(sessionId);
      if (answering !== undefined && answering.question === question) return answering.reply;
      return drive(sessionId, async (session) => session.resumeBtw?.(question) ?? { ok: false, error: 'panel-closed' });
    },
    /**
     * An answer to the choice the agent waits for — Claude Code's AskUserQuestion dialog, what Codex asks — typed as the
     * terminal would get it.
     * @param {string} sessionId
     * @param {DialogAnswer['steps']} steps
     * @param {string} shown
     * @param {DialogAnswer['messages']} messages
     * @returns {Promise<DialogReply>}
     */
    answer: (sessionId, steps, shown, messages) => drive(sessionId, (session) => session.answer({ steps, shown, messages })),
    /**
     * A side conversation archived in its terminal.
     * @param {string} sessionId — the side conversation's
     * @returns {Promise<ArchiveReply>}
     */
    archiveSide: (sessionId) => drive(sessionId, async (session) => session.archiveSide?.() ?? { ok: false, error: 'offline' }),
    /**
     * Interrupt the current turn — Esc in the session's terminal. A prompt Claude had not started on comes back, as
     * the page sent it, and leaves the terminal's box.
     * @param {string} sessionId
     * @returns {Promise<StopReply>}
     */
    interrupt: (sessionId) =>
      drive(sessionId, async (session) => {
        const stopped = await session.interrupt(sentTo(sessionId));
        return stopped.ok ? { ok: true, pane: session.pane, prompt: stopped.prompt } : stopped;
      }),
    /**
     * Rewind the session to before a message, by the keys its agent has for it in the terminal; only while it waits for
     * input: they would interrupt a turn in progress.
     * @param {string} sessionId
     * @param {RewindRequest} request
     * @returns {Promise<RewindReply>}
     */
    rewind: (sessionId, request) => drive(sessionId, (session) => session.rewind(request)),
  };
}

/** One turn at a time at each place, whatever a place is named by. */
function createTurns() {
  /** The latest turn taken at a place, until it is over. @type {Map<string, Promise<unknown>>} */
  const latest = new Map();
  /** How many turns were taken at a place. @type {Map<string, number>} */
  const taken = new Map();
  return {
    /**
     * The action, once the turns taken at the place before it are over.
     * @template T
     * @param {string} place
     * @param {() => Promise<T>} action
     * @returns {Promise<T>}
     */
    take(place, action) {
      taken.set(place, (taken.get(place) ?? 0) + 1);
      const done = (latest.get(place) ?? Promise.resolve()).then(action);
      const over = done.catch(() => undefined);
      latest.set(place, over);
      void over.then(() => {
        if (latest.get(place) === over) latest.delete(place);
      });
      return done;
    },
    /**
     * @param {string} place
     * @returns {() => boolean} — whether a turn has been under way at the place at any moment since
     */
    watch(place) {
      const underWay = latest.has(place);
      const before = taken.get(place) ?? 0;
      return () => underWay || (taken.get(place) ?? 0) !== before;
    },
  };
}

/**
 * @param {HerdrReply} reply
 * @returns {Presence}
 */
function presenceIn(reply) {
  if (succeeded(reply)) return 'present';
  return !reply.ok && reply.missing ? 'missing' : 'unreachable';
}
