// @ts-check
// What is done in the terminal of a session from its prompt box, besides sending a prompt: the agent stopped, its queue taken
// back, its questions answered, the session opened again. The box is held meanwhile, and gets the words that come of it.
import { boxOffers } from '../model/box-offers.js';
import { isAskedAside, isBusy, whatCan } from '../model/box-state.js';
import { askerNames, clearInputMessage, noAnswer, parseClearInput, parseStopOutcome, parseTakeBack, stopMessage, takeBackMessage } from '../model/composer.js';
import { parseDialogReply } from '../model/dialog.js';
import { whyNotDone } from '../model/herdr-commands.js';
import { newId } from '../model/new-id.js';
import { tellHerdr, tellViewer } from './ask-viewer.js';
import { sendPrompt } from './send-prompt.js';

/**
 * How long the box is held: a phone loses requests under way as its browser is put away, and nothing comes of one, not even
 * that it failed.
 */
const heldMs = 30_000;
/** For so long an answer is taken that comes after that: it may give words back, and what goes first in the terminal takes minutes. */
const takenMs = 10 * 60_000;
/** After an answer to the agent's question the terminal redraws: the next question, or the box again. */
const redrawMs = 400;
/** The agent of a session opened again takes a few seconds to start: its terminal is looked at after each of these. */
const startsMs = [2000, 5000, 9000];

/**
 * The box, for the parts it is made of.
 * @typedef {object} BoxInside
 * @property {() => import('../model/composer.js').Agent} agent — whose session it is
 * @property {() => import('../model/box-state.js').Held} held
 * @property {(change: Partial<import('../model/box-state.js').Held>) => void} set
 * @property {(text: string, tone: import('../model/box-state.js').Notice['tone']) => void} say
 * @property {(prompt: string) => void} giveBack — a prompt the agent gave back goes into it
 * @property {() => Promise<void>} look — the terminal is looked at
 */

/**
 * @param {string} session
 * @param {BoxInside} box
 */
export function createTerminalCommands(session, { agent, held, set, say, giveBack, look }) {
  /** @param {string} path @param {Readonly<Record<string, unknown>>} [what] */
  const tell = (path, what = {}) => tellViewer(path, { session, ...what }, { withinMs: takenMs });
  /**
   * The box is held until the viewer answers, or for so long.
   * @template Answer
   * @param {'isDriving' | 'isStopping' | 'isReopening'} hold
   * @param {Promise<Answer>} answer
   * @param {(answer: Answer) => void} take
   */
  const drive = async (hold, answer, take) => {
    set({ [hold]: true });
    const isInTime = await isAnswered(answer, heldMs);
    set({ [hold]: false });
    if (!isInTime) say(noAnswer, 'error');
    take(await answer);
    void look();
  };
  const lookAsItStarts = () => {
    for (const ms of startsMs) setTimeout(() => void look(), ms);
  };

  return {
    /**
     * Stops the agent, as Esc in its terminal does. A prompt it had not begun on comes back to the box.
     * @returns {boolean} — whether there was anything to stop
     */
    stop() {
      if (!held().terminal.view.canInterrupt || held().isStopping) return false;
      say('Stopping…', 'ok');
      void drive('isStopping', tell('/api/interrupt'), (json) => {
        const outcome = parseStopOutcome(json);
        if (outcome?.ok && outcome.prompt !== undefined) giveBack(outcome.prompt);
        say(outcome === undefined ? noAnswer : stopMessage(outcome, agent()), outcome?.ok ? 'ok' : 'error');
      });
      return true;
    },
    /** What the agent queued, taken back out of its terminal into the box: to be changed there, or dropped. */
    takeBackQueue() {
      const isLastAlone = boxOffers[agent()].queue?.givesBackLast === true;
      const last = held().queued.at(-1);
      if (!whatCan(held()).drive || (isLastAlone && last === undefined)) return;
      void drive('isDriving', tell('/api/queue/back', isLastAlone ? { shown: last } : {}), (json) => {
        const outcome = parseTakeBack(json);
        if (!outcome?.ok) return say(outcome === undefined ? noAnswer : takeBackMessage(outcome, agent()), 'error');
        set({ queued: isLastAlone ? held().queued.slice(0, -1) : [], notice: undefined });
        giveBack(outcome.text);
      });
    },
    /** The draft in the terminal's own box cleared; the one here stays. */
    clearTerminal() {
      if (!whatCan(held()).drive) return;
      say('Clearing CLI input…', 'busy');
      void drive('isDriving', tell('/api/input/clear'), (json) => {
        const outcome = parseClearInput(json);
        say(outcome === undefined ? 'Could not confirm the result. Check the terminal.' : clearInputMessage(outcome), outcome?.ok ? 'ok' : 'error');
      });
    },
    /**
     * A command of the agent's typed into its terminal past the box: /model, by which Claude Code opens a menu of its own.
     * @param {string} command
     * @returns {Promise<boolean>} — whether the terminal took it: what it opened is shown over the box by then
     */
    async typeCommand(command) {
      // not only while the terminal takes prompts: the menu may be open already
      if (!held().terminal.isReachable || isBusy(held()) || isAskedAside(held())) return false;
      set({ isDriving: true });
      const sent = await sendPrompt(session, { id: newId(), text: command, phrase: false });
      set({ isDriving: false, notice: undefined });
      if (sent.kind === 'taken') await look();
      else say(sent.kind === 'refused' ? sent.why : noAnswer, 'error');
      return sent.kind === 'taken';
    },
    /**
     * An answer to what the agent asks, for the viewer to give while its terminal shows the same question still.
     * @param {import('../model/dialog.js').DialogAnswer} given
     * @returns {Promise<import('../model/dialog.js').DialogReply>}
     */
    async answerDialog(given) {
      const answer = tell('/api/dialog', given).then((json) => {
        const reply = parseDialogReply(json);
        // the confirmation of a rewind answered: the message it put back
        if (reply.ok && reply.prompt !== undefined) giveBack(reply.prompt);
        setTimeout(() => void look(), redrawMs);
        return reply;
      });
      return (await isAnswered(answer, heldMs)) ? answer : { ok: false, error: 'send-failed' };
    },
    /** A session that does not run opened again in herdr, where it ran. */
    reopen() {
      say('Opening in herdr…', 'ok');
      void drive('isReopening', tellHerdr('reopenSession', { session }), (opened) => {
        if (opened.ok) say(`Opened in herdr — ${askerNames[agent()]} is resuming the session.`, 'ok');
        else say(whyNotDone(opened, 'herdr did not open the session.'), 'error');
        lookAsItStarts();
      });
    },
    /**
     * The session gone back to in the tab it ran in: /resume typed into the conversation the tab runs now, which takes it
     * once its turn is over.
     * @param {string} runningNow
     */
    resumeIn(runningNow) {
      say('Sending /resume to its tab…', 'busy');
      void drive('isReopening', sendPrompt(runningNow, { id: newId(), text: `/resume ${session}` }), (sent) => {
        if (sent.kind === 'taken') say('Sent — Claude Code goes back to this conversation in its tab, once its turn is over if it is working.', 'ok');
        else say('Its tab did not take /resume — open the conversation in a new tab instead.', 'error');
        lookAsItStarts();
      });
    },
  };
}

/**
 * Whether an answer comes within so long; it is waited for no longer than that.
 * @param {Promise<unknown>} answer @param {number} ms
 * @returns {Promise<boolean>}
 */
function isAnswered(answer, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    void answer.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}
