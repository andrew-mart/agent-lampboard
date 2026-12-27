// @ts-check
// What is done in the terminal of a session from its prompt box, besides sending a prompt: the agent stopped, its queue taken
// back, its questions answered, the session opened again. The box is held meanwhile, and gets the words that come of it.
import { boxOffers } from '../model/box-offers.js';
import { isAsking, isBusy, whatCan } from '../model/box-state.js';
import { clearInputMessage, noAnswer, parseClearInput, parseOutcome, parseStopOutcome, parseTakeBack, stopMessage, takeBackMessage } from '../model/composer.js';
import { parseDialogReply } from '../model/dialog.js';
import { parseNewTab } from '../model/herdr.js';
import { newId } from '../model/new-id.js';
import { tellViewer } from './ask-viewer.js';
import { sendWords } from './send-prompt.js';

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
  const tell = (path, what = {}) => tellViewer(path, { session, ...what });
  /**
   * The box is held until the viewer answers.
   * @param {'isDriving' | 'isStopping' | 'isReopening'} hold
   * @param {Promise<unknown>} answer
   * @param {(json: unknown) => void} take
   */
  const drive = async (hold, answer, take) => {
    set({ [hold]: true });
    const json = await answer;
    set({ [hold]: false });
    take(json);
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
     * The agent's own menu of models opened in its terminal, by /model typed past the box.
     * @returns {Promise<boolean>} — whether it is open, and shown over the box
     */
    async openModels() {
      // not only while the terminal takes prompts: the menu may be open already
      if (!held().terminal.isReachable || isBusy(held()) || isAsking(held())) return false;
      set({ isDriving: true });
      const sent = await sendWords(session, { id: newId(), text: '/model', phrase: false });
      set({ isDriving: false, notice: undefined });
      if (sent.kind === 'taken') await look();
      else say(sent.kind === 'refused' ? sent.why : noAnswer, 'error');
      return sent.kind === 'taken';
    },
    /**
     * An answer to what the agent asks: keys for its terminal, while it shows the same question still.
     * @param {readonly import('../model/dialog.js').DialogStep[]} steps
     * @param {string} shown — the question, as dialogPrint tells it
     * @returns {Promise<import('../model/dialog.js').DialogReply>}
     */
    async answerDialog(steps, shown) {
      const reply = parseDialogReply(await tell('/api/dialog', { steps, shown }));
      // the confirmation of a rewind answered: the message it put back
      if (reply.ok && reply.prompt !== undefined) giveBack(reply.prompt);
      setTimeout(() => void look(), redrawMs);
      return reply;
    },
    /** A session that does not run opened again in herdr, where it ran. */
    reopen() {
      say('Opening in herdr…', 'ok');
      void drive('isReopening', tell('/api/history/reopen'), (json) => {
        if (parseNewTab(json).ok) say('Opened in herdr — Claude Code is resuming the session.', 'ok');
        else say('herdr did not open the session.', 'error');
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
      void drive('isReopening', tellViewer('/api/send', { session: runningNow, text: `/resume ${session}` }), (json) => {
        if (parseOutcome(json)?.ok) say('Sent — Claude Code goes back to this conversation in its tab, once its turn is over if it is working.', 'ok');
        else say('Its tab did not take /resume — open the conversation in a new tab instead.', 'error');
        lookAsItStarts();
      });
    },
  };
}
