// @ts-check
// What the prompt box of a session holds, and what its reader can do with it now.
import { messagePlaceholder } from './composer.js';

/**
 * @typedef {import('./image-upload.js').UploadItem} AttachedImage — another object each time more of it is uploaded, its bytes
 *   the same
 */

/**
 * A side question.
 * @typedef {object} Aside
 * @property {string} question
 * @property {string | undefined} answer — none while the agent answers
 * @property {string} [refused] - why it has none
 */

/**
 * How a prompt may go but queued as it stands: now — past what the agent has queued, into its turn under way; throughFile — put in a
 * file by the viewer, the agent told to read it there.
 */
export const ways = /** @type {const} */ (['now', 'throughFile']);
/** @typedef {Readonly<Partial<Record<(typeof ways)[number], true>>>} How */

/**
 * A prompt that left the box and is not known to be in the terminal.
 * @typedef {object} Waiting
 * @property {string} id — the viewer types a prompt once under it, however often it is told of it
 * @property {string} text
 * @property {string} at — when the reader sent it, an ISO date
 * @property {How} how
 * @property {string | undefined} [after] - the id of the one it was sent behind and goes after, as long as that one waits
 * @property {string | undefined} [refused] - why it waits for the reader
 * @property {{ lastInFeed: string | undefined, postponed?: string } | undefined} [told] - the viewer was told of it, so the terminal
 *   may have it; lastInFeed: the id of the last prompt that the agent had written down by then, as far as the page knew; postponed:
 *   why the agent did not take it yet. It goes by itself once that is over
 * @property {readonly string[]} [uploads] - its pictures, by the names that the viewer has them under
 * @property {true | undefined} [picturesToCome] - they are not all with the viewer: they go up from the page that sent it, or went
 *   with that page. It does not go before they are
 * @property {true} [isGoing] - the viewer is being told of it now, from this page: that is not kept
 */

/**
 * The prompt in the field on its way to the terminal.
 * @typedef {object} Sending
 * @property {string} id
 * @property {string} text
 * @property {readonly AttachedImage[]} images
 * @property {import('./image-upload.js').UploadProgress | undefined} upload — its pictures going up, before it goes
 */

/**
 * What is said under the box.
 * @typedef {object} Notice
 * @property {string} text
 * @property {'ok' | 'busy' | 'error'} tone — ok: gone again after a moment
 */

/**
 * The session's terminal as the viewer told of it last.
 * @typedef {object} Terminal
 * @property {boolean} isReachable — the viewer answers: a prompt goes now, else it waits in the browser
 * @property {import('./composer.js').LiveState | undefined} live — none: the viewer out of reach, or not heard yet
 * @property {import('./composer.js').ComposerView} view — what the box is to it
 */

/**
 * A prompt on its way is not in the box any more: it comes back when it is not taken.
 * @typedef {object} Held
 * @property {string} text
 * @property {readonly AttachedImage[]} images
 * @property {{ done: number, total: number } | undefined} reading — the pictures picked and not read yet
 * @property {number} pasting — how many times Paste was pressed and the clipboard has not come
 * @property {Sending | undefined} sending
 * @property {'arrow' | 'sending' | 'sent'} sign — on the send button; sent: for a moment, once the terminal took a prompt
 * @property {boolean} isDriving — something else is being done in the terminal: one thing at a time
 * @property {boolean} isStopping
 * @property {boolean} isReopening — the session is being opened again in herdr
 * @property {Notice | undefined} notice
 * @property {boolean} wasCut — the agent got the prompt in the box cut short: it may go again through a file
 * @property {Aside | undefined} sideQuestion
 * @property {readonly Aside[]} answered — the side questions answered, the earliest first
 * @property {readonly Waiting[]} waiting — the prompts that go once the viewer answers
 * @property {readonly import('./later.js').LaterPrompt[]} later — those set aside
 * @property {readonly string[]} queued — what the agent sends next, as its terminal shows it
 * @property {Terminal} terminal
 */

/**
 * What the reader can do now.
 * @typedef {object} Can
 * @property {boolean} type
 * @property {boolean} send
 * @property {boolean} sendAfter — words sent while a prompt is on its way: to go after it
 * @property {boolean} sendQueue — with nothing in the box: what waits in the agent's queue goes into its turn under way
 * @property {boolean} attach
 * @property {boolean} paste
 * @property {boolean} setAside
 * @property {boolean} sendLater — a prompt set aside goes by the box, which must be empty for it
 * @property {boolean} drive — do something in the terminal: with its queue, its draft
 */
/** @typedef {Held & { can: Can }} BoxState */

/**
 * @param {string} text — the words kept from before
 * @returns {Held}
 */
export function boxWith(text) {
  return {
    text,
    images: [],
    reading: undefined,
    pasting: 0,
    sending: undefined,
    sign: 'arrow',
    isDriving: false,
    isStopping: false,
    isReopening: false,
    notice: undefined,
    wasCut: false,
    sideQuestion: undefined,
    answered: [],
    waiting: [],
    later: [],
    queued: [],
    terminal: notHeard('claude'),
  };
}

/**
 * Before the viewer tells of the terminal the box takes typing; sending alone waits for that.
 * @param {import('./composer.js').Agent} agent
 * @returns {Terminal}
 */
export function notHeard(agent) {
  const view = { shown: true, enabled: false, canInterrupt: false, canReopen: false, placeholder: messagePlaceholder(agent), hint: '' };
  return { isReachable: false, live: undefined, view };
}

/**
 * The viewer out of reach, or answering as the page does not know: the box takes a prompt all the same, to go once the
 * viewer answers.
 * @type {Terminal}
 */
export const outOfReach = {
  isReachable: false,
  live: undefined,
  view: {
    shown: true,
    enabled: true,
    canInterrupt: false,
    canReopen: false,
    placeholder: 'The viewer is out of reach — what you send waits here and goes once it is back',
    hint: 'Prompts sent now wait in this browser and go to the session in the order sent, once the viewer answers.',
  },
};

/** Whether something of the box's is on its way to the terminal. @param {Held} held */
export const isBusy = (held) => held.sending !== undefined || held.isDriving;
/** Whether a side question is being answered: the terminal's side panel would take the keys of the next prompt. @param {Held} held */
export const isAskedAside = ({ sideQuestion: asked }) => asked !== undefined && asked.answer === undefined && asked.refused === undefined;

/** @param {Held} held @returns {Can} */
export function whatCan(held) {
  const { isReachable, view } = held.terminal;
  // closed once the viewer tells that the session takes no prompt now — asking something, ended — not before it tells
  const isClosed = isReachable && !view.enabled;
  // a prompt does not go without what was asked for into it
  const isPasted = held.pasting === 0;
  const isReady = view.enabled && !isAskedAside(held) && isPasted && held.reading === undefined;
  const isFree = isReady && !isBusy(held);
  const hasWords = held.text.trim() !== '';
  const isEmpty = !hasWords && held.images.length === 0;
  return {
    type: !isClosed,
    send: isFree && !isEmpty,
    sendAfter: isReady && held.sending !== undefined && hasWords && held.images.length === 0,
    sendQueue: isFree,
    // out of the viewer's reach the box only sends, to wait
    attach: view.enabled && isReachable && !isBusy(held),
    paste: !isClosed && !isBusy(held),
    setAside: view.enabled && isReachable && isPasted && hasWords,
    sendLater: isFree && isReachable && isEmpty,
    drive: view.enabled && isReachable && !isBusy(held) && !isAskedAside(held),
  };
}
