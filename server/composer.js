// @ts-check
// Prompts from the web page into a live session — Claude Code's, Codex's or Antigravity CLI's (agy) — and the page's other
// commands in its terminal. Here a session's terminal is given one command at a time, and the prompts the page sent are
// remembered. Where the session runs is told by session-panes.js; how a command is carried out is each agent's own
// (agents.js): claude-terminal.js, codex-terminal.js, agy-terminal.js.
import { oneSpaced } from '../public/model/composer.js';
import { onOneLine } from '../public/model/herdr.js';
import { paneTerminal } from './agent-terminal.js';
import { toldOf } from './dialog-answer.js';
import { toTerminalInput } from './herdr.js';

/**
 * @typedef {{ ok: true, json: unknown, text: string } | { ok: false, error: string, missing: boolean, isLost?: true }} HerdrReply —
 *   text: what herdr printed; missing: herdr is not installed (no such program); isLost: its answer was, and it may have done what
 *   it was asked
 * @typedef {(args: readonly string[]) => Promise<HerdrReply>} RunHerdr
 * @typedef {import('../public/model/composer.js').LiveState} LiveState — the /api/live contract, shared with the page
 * @typedef {import('../public/model/composer.js').SendOutcome} SendOutcome
 * @typedef {import('../public/model/composer.js').TakeBackOutcome} TakeBackOutcome
 * @typedef {import('../public/model/composer.js').ClearInputOutcome} ClearInputOutcome
 * @typedef {import('../public/model/composer.js').ArchiveReply} ArchiveReply
 * @typedef {import('../public/model/composer.js').StopOutcome} StopReply
 * @typedef {import('../public/model/composer.js').BtwReply} BtwReply
 * @typedef {import('../public/model/dialog.js').DialogReply & { rewind?: import('./branch.js').Rewind }} AnswerOutcome The
 *   reply to the page. If the answer rewound the session, `rewind` is what the viewer has to note of it.
 * @typedef {(session: string) => Promise<import('./session-panes.js').SessionPlace | import('./session-panes.js').NoPlace>} Find
 * @typedef {{ stepsUp: number, prompt: string, sentAt: number | undefined, action: import('./rewind.js').RewindAction }} RewindRequest
 *   sentAt — when the message was sent, ms: told apart from others of the same words by its age
 */

/**
 * An agent as the composer drives its sessions: the page's commands for one, over its pane's terminal. There is one adapter
 * for each agent, and all that is that agent's own is in it. A command that takes a while may find the place anew.
 * @typedef {(terminal: import('./agent-terminal.js').PaneTerminal, place: import('./session-panes.js').SessionPlace, find: Find) => PaneSession} ComposedAgent
 */

/**
 * A session in its herdr pane: the page's commands, as its agent carries them out. The composer sees to their order; a
 * command the session has not is left out, and the composer refuses it.
 * @typedef {object} PaneSession
 * @property {string} pane
 * @property {() => Promise<Look>} look
 * @property {(prompt: string, how: HowToSend) => Promise<import('./prompt-box.js').Sent & { picker?: true }>} send — queued by the
 *   agent while it works; picker: the text opened a picker of the agent's, it was no prompt
 * @property {(prompt: string, how: HowToSend) => Promise<import('./prompt-box.js').Sent>} sendNow — into the turn under way; an
 *   empty one: what waits in the agent's queue goes there
 * @property {(prompt: string) => Promise<boolean>} takeOut — a prompt that was left in the box; false: it may be there still, or a
 *   part of it
 * @property {(asked: QueueAsked) => Promise<TakeBackOutcome>} takeBackQueue
 * @property {() => Promise<ClearInputOutcome>} clearInput
 * @property {(question: string) => Promise<BtwReply>} btw — question: on one line
 * @property {(question: string) => Promise<BtwReply>} [resumeBtw] - the answer read off the panel open for the question
 * @property {(answer: import('../public/model/dialog.js').DialogAnswer, menu: RewindMenu) => Promise<AnswerOutcome>} answer
 * @property {() => Promise<ArchiveReply>} [archiveSide]
 * @property {(sent: readonly string[], unanswered: Unanswered) => Promise<import('./stop.js').StopOutcome>} interrupt — sent: the
 *   prompts the page sent the session, the latest last
 * @property {(request: RewindRequest) => Promise<import('./rewind.js').RewindOutcome>} rewind
 */

/**
 * @typedef {object} HowToSend — what may stand in the box of the prompts that the page typed there before
 * @property {boolean} wasLeft — this one, not seen to go
 * @property {boolean} isOldThere — another one in the place of which this one goes, or a part of it: it is not to go along
 *
 * @typedef {object} Look — what a session's terminal shows
 * @property {string} status — busy, idle; or why no prompt goes there now: subagent, side
 * @property {import('./dialog-steps.js').TerminalDialog | undefined} dialog — what the agent asks
 * @property {readonly string[]} queued — what waits in its queue, when nothing but its screen tells it
 * @property {string | undefined} [draftKey] - by which key a draft comes back into its box that the agent keeps since a command had
 *   the box: none, unless it does
 * @property {boolean} [waitsForTyping] - whether a command waits for somebody to rest who is typing in the box
 * @property {() => Promise<Look>} [openQuestion] - a question the agent keeps out of sight until it is opened with keys:
 *   opens it
 *
 * @typedef {object} QueueAsked
 * @property {readonly string[]} sent — the prompts the page sent the session, the latest last
 * @property {string | undefined} offered — the message the page offered to edit, where it is one
 * @property {QueueNow} queue
 *
 * @typedef {() => Promise<{ waiting: readonly string[], takenBack: () => Promise<readonly string[]> }>} QueueNow — Claude Code's queue, as
 *   its transcript has it, which tells of no other agent's. waiting: the messages in it, those of a Claude Code that was killed among
 *   them; takenBack: those that went back into the box since. A command for the shell is there without its !
 * @typedef {() => Promise<readonly import('./rewind.js').MenuMessage[]>} RewindMenu — the messages the rewind menu lists; read only
 *   when an answer puts one back
 * @typedef {() => Promise<{ uuid: string, text: string } | undefined>} Unanswered — the last prompt of the conversation, where the
 *   agent has written nothing after it
 */

/** How many of the latest prompts from the page are kept per session: Esc gives back the one Claude had not started on. */
const keptPrompts = 5;

/**
 * @typedef {object} ComposerDeps
 * @property {RunHerdr} herdr — runs the herdr CLI with arguments
 * @property {import('./pane-turns.js').PaneTurns} panes — shared with what ends the sessions, or starts them again (herdr-view.js)
 * @property {Readonly<Record<import('../public/model/composer.js').Agent, { inPane: ComposedAgent }>>} agents
 */

/** @typedef {ReturnType<typeof createComposer>} Composer */

/** @param {ComposerDeps} deps */
export function createComposer({ herdr, panes, agents }) {
  /** Prompts the page typed into each session, newest last. */
  /** @type {Map<string, readonly string[]>} */
  const sentPrompts = new Map();
  /** The one typed into each session's box and not seen to go: it may stand there still. @type {Map<string, string>} */
  const leftPrompts = new Map();
  /** The side questions being answered, by session: the page asking again — its request lost — joins the one asked. */
  /** @type {Map<string, { question: string, reply: Promise<BtwReply> }>} */
  const asidesAnswered = new Map();

  /** @param {import('./pane-turns.js').HeldPane} held @returns {PaneSession} */
  function sessionIn(held) {
    const { place } = held;
    const statusNow = async () => {
      const now = await panes.find(place.session);
      return now.kind === 'pane' ? now.status : undefined;
    };
    return agents[place.agent].inPane(paneTerminal(herdr, held, statusNow), place, panes.find);
  }

  /**
   * A command in the session's terminal, in its turn; refused when the session has no pane to carry it out in.
   * @template T
   * @param {string} sessionId
   * @param {(session: PaneSession) => Promise<T>} command
   * @returns {Promise<T | { ok: false, error: import('./session-panes.js').NoPlace['kind'] }>}
   */
  const drive = (sessionId, command) => panes.take(sessionId, (held) => command(sessionIn(held)));

  /**
   * A question that the agent keeps out of sight, opened if it waits there still.
   * @param {string} sessionId
   * @param {Look} seen
   * @returns {Promise<Look>}
   */
  async function openQuestionIn(sessionId, seen) {
    const opened = await drive(sessionId, async (session) => {
      const now = await session.look();
      return now.openQuestion?.() ?? now;
    });
    return 'error' in opened ? seen : opened;
  }

  /** @param {string} sessionId */
  const sentTo = (sessionId) => sentPrompts.get(sessionId) ?? [];
  /** @param {string} sessionId @param {string} prompt */
  const remember = (sessionId, prompt) => sentPrompts.set(sessionId, [...sentTo(sessionId), prompt].slice(-keptPrompts));

  /**
   * A prompt from the page into a session, by one of its agent's two ways. One that did not go before — the agent asked
   * something over it — may be in the terminal's box still: changed in the page since, the prompt takes its place there.
   * @param {string} sessionId
   * @param {string} prompt
   * @param {(session: PaneSession, how: HowToSend) => ReturnType<PaneSession['send']>} send
   * @returns {Promise<SendOutcome>}
   */
  function sendPrompt(sessionId, prompt, send) {
    return drive(sessionId, async (session) => {
      const left = leftPrompts.get(sessionId);
      const isAnother = left !== undefined && left !== prompt;
      const sent = await send(session, { wasLeft: left === prompt, isOldThere: isAnother && !(await session.takeOut(left)) });
      if (!sent.ok) {
        if (sent.isTyped === true && prompt !== '') leftPrompts.set(sessionId, prompt);
        return { ok: false, error: sent.error };
      }
      leftPrompts.delete(sessionId);
      if (prompt !== '' && sent.picker === undefined) remember(sessionId, prompt);
      return { ok: true, pane: session.pane };
    });
  }

  return {
    /**
     * @param {string} sessionId
     * @returns {Promise<LiveState>}
     */
    async liveState(sessionId) {
      const place = await panes.find(sessionId);
      if (place.kind !== 'pane') return 'status' in place ? { state: place.kind, status: place.status } : { state: place.kind };
      const sessionDriven = panes.watch(sessionId);
      const paneDriven = panes.watch(place.pane);
      const seen = await sessionIn(onlyLookedAt(place)).look();
      // While the viewer itself drives the terminal (rewind, /btw, typing, answering), transient panels on screen
      // (such as agy's "Rewind Conversation") belong to that operation — never surface them as a dialog card.
      const driving = sessionDriven();
      const look = seen.openQuestion === undefined || driving || paneDriven() ? seen : await openQuestionIn(sessionId, seen);
      const dialog = driving || look.dialog === undefined ? undefined : toldOf(look.dialog);
      // while a command has the box to itself the draft is out of it, to be back in a moment
      const draftKey = driving ? undefined : look.draftKey;
      const waits = look.waitsForTyping === true ? { waitsForTyping: /** @type {const} */ (true) } : {};
      return { state: 'live', status: look.status, pane: place.pane, dialog, queued: look.queued, ...(draftKey === undefined ? {} : { draftKey }), ...waits };
    },
    /**
     * A prompt into the session: the text into its input box, and in with the key that sends it; an agent at work queues it.
     * @param {string} sessionId
     * @param {string} text
     * @returns {Promise<SendOutcome>}
     */
    async send(sessionId, text) {
      const prompt = promptOf(text);
      return prompt === '' ? { ok: false, error: 'empty' } : sendPrompt(sessionId, prompt, (session, how) => session.send(prompt, how));
    },
    /**
     * A prompt into the session's turn under way, not left in the agent's queue for its end; with none, what waits in the
     * queue goes there instead.
     * @param {string} sessionId
     * @param {string} text — none: the queue goes alone
     * @returns {Promise<SendOutcome>}
     */
    async sendNow(sessionId, text) {
      const prompt = promptOf(text);
      return sendPrompt(sessionId, prompt, (session, how) => session.sendNow(prompt, how));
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
     * @param {QueueNow} [queue]
     * @returns {Promise<TakeBackOutcome>}
     */
    takeBackQueue: (sessionId, offered, queue = async () => ({ waiting: [], takenBack: async () => [] })) =>
      drive(sessionId, (session) => session.takeBackQueue({ sent: sentTo(sessionId), offered, queue })),
    /**
     * A side question, as /btw in the session's terminal: the agent answers from the conversation without adding to it.
     * @param {string} sessionId
     * @param {string} question
     * @returns {Promise<BtwReply>}
     */
    async btw(sessionId, question) {
      const asked = asideOf(question);
      if (asked === '') return { ok: false, error: 'empty' };
      const reply = drive(sessionId, (session) => session.btw(asked));
      asidesAnswered.set(sessionId, { question: asked, reply });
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
      const asked = asideOf(question);
      const answering = asidesAnswered.get(sessionId);
      if (answering !== undefined && answering.question === asked) return answering.reply;
      return drive(sessionId, async (session) => session.resumeBtw?.(asked) ?? { ok: false, error: 'panel-closed' });
    },
    /**
     * An answer to the choice the agent waits for — Claude Code's AskUserQuestion dialog, what Codex asks — typed as the
     * terminal would get it.
     * @param {string} sessionId
     * @param {import('../public/model/dialog.js').DialogAnswer} answer
     * @param {RewindMenu} menu
     * @returns {Promise<AnswerOutcome>}
     */
    answer: (sessionId, answer, menu) => drive(sessionId, (session) => session.answer(answer, menu)),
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
     * @param {Unanswered} [unanswered]
     * @returns {Promise<StopReply>}
     */
    interrupt: (sessionId, unanswered = async () => undefined) =>
      drive(sessionId, async (session) => {
        const stopped = await session.interrupt(sentTo(sessionId), unanswered);
        return stopped.ok ? { ok: true, pane: session.pane, prompt: stopped.prompt } : stopped;
      }),
    /**
     * Rewind the session to before a message, by the keys its agent has for it in the terminal; only while it waits for
     * input: they would interrupt a turn in progress.
     * @param {string} sessionId
     * @param {RewindRequest} request
     * @returns {Promise<import('./rewind.js').RewindOutcome>}
     */
    rewind: (sessionId, request) => drive(sessionId, (session) => session.rewind(request)),
  };
}

/** A text as it goes into a terminal: none, where there is nothing of it to see. @param {string} text */
function promptOf(text) {
  const prompt = toTerminalInput(text);
  return oneSpaced(prompt) === '' ? '' : prompt;
}

/** A side question as it is asked in the terminal: a command is one line, and Enter in it would ask too early. @param {string} question */
function asideOf(question) {
  return onOneLine(promptOf(question));
}

/**
 * A pane looked at beside whatever is done in it: nothing is typed there.
 * @param {import('./session-panes.js').SessionPlace} place
 * @returns {import('./pane-turns.js').HeldPane}
 */
function onlyLookedAt(place) {
  return { place, isHeld: async () => false, signal: new AbortController().signal };
}
