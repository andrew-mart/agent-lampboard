// @ts-check
// What the box of a session offers beside its words, by whose session it is: what each agent's terminal can do.
import { agentOfSession } from './herdr.js';

/**
 * What an agent has queued to send next, shown over the box. Claude Code's queue shows in its feed.
 * @typedef {object} QueueOffer
 * @property {string} note — over it
 * @property {string} sendNow — what sending it now does, told on hover
 * @property {string} takeBack — what taking it back does, told on hover
 * @property {boolean} givesBackLast — its terminal gives back the last one alone, and the viewer is told which that is;
 *   else all of them
 */

/**
 * @typedef {object} BoxOffer
 * @property {boolean} hasVoice — a call with the agent, from a microphone by the box
 * @property {boolean} hasSendNow — a button that sends into the turn under way, beside the one that queues
 * @property {boolean} takesResume — a conversation of its is gone back to by /resume typed in another one
 * @property {QueueOffer | undefined} queue
 */

/** @type {Readonly<Record<import('./composer.js').Agent, BoxOffer>>} */
export const boxOffers = {
  claude: { hasVoice: false, hasSendNow: false, takesResume: true, queue: undefined },
  codex: {
    hasVoice: true,
    hasSendNow: false,
    takesResume: false,
    queue: {
      note: 'Codex sends these next, once its turn is over.',
      sendNow: 'Into Codex’s turn under way, not waiting for it to end',
      takeBack: 'Edit the last queued message (Shift+← in an empty box)',
      givesBackLast: true,
    },
  },
  agy: {
    hasVoice: false,
    hasSendNow: true,
    takesResume: false,
    queue: {
      note: 'agy sends these next, once its turn is over.',
      sendNow: 'Send immediately into agy’s current turn',
      takeBack: 'Back into this box, to change or drop: agy takes its queue back from its terminal (↑ there)',
      givesBackLast: false,
    },
  },
};

/**
 * Whether a session can be called: an agent with a voice runs it in a pane now.
 * @param {import('./herdr.js').HerdrLayout} layout
 * @param {string} session
 * @returns {boolean}
 */
export function takesCalls(layout, session) {
  const agent = agentOfSession(layout, session);
  return agent !== undefined && boxOffers[agent].hasVoice;
}
