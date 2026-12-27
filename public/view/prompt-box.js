// @ts-check
// The prompt box of a session, for as long as the page is open: the words and pictures in it, the prompt on its way to the
// terminal and how it ended, what the agent gave back, the prompts that wait and those set aside, the side question. The view
// of a box (composer-view.js) is made anew each time its session is opened: it draws what the box holds and tells it what the
// reader did. All that the viewer answers comes here, whichever session the page shows by then.
import { boxWith, notHeard, outOfReach, whatCan } from '../model/box-state.js';
import { btwMessage, composerState, noAnswer, oneAfterAnother, parseHeldCut, parseLiveState, promptCutMessage, promptForBox, sideQuestionOf } from '../model/composer.js';
import { changeLaterPrompts, parseLaterPrompts } from '../model/later.js';
import { newId } from '../model/new-id.js';
import { askViewer, tellViewer, viewerBackEvent } from './ask-viewer.js';
import { createTerminalCommands } from './box-terminal.js';
import { browserLocks, browserStorage, createOutbox, waitingSessions } from './outbox.js';
import { pollWhileShown } from './polling.js';
import { pictureSent, readPicture } from './read-picture.js';
import { recall, remember } from './remembered.js';
import { sendWithPictures, sendWords } from './send-prompt.js';
import { createSideQuestion } from './side-question.js';
import { createViewerStore } from './viewer-store.js';

/** How often the session's terminal is looked at while its box is shown — and at once whenever told that something changed. */
const lookEveryMs = 15_000;
/** How long a look is waited for: one the link lost is given up then, the box going on as out of the viewer's reach. */
const lookMs = 10_000;
/** How long the send button shows its tick, and what went well is said under the box. */
const tickMs = 1600;
const saidMs = 4000;

/**
 * @typedef {import('../model/box-state.js').AttachedImage} AttachedImage
 * @typedef {import('./send-prompt.js').Prompt} Prompt
 * @typedef {import('./send-prompt.js').Sent} Sent
 * @typedef {import('../model/box-state.js').Held} Held
 * @typedef {import('../model/later.js').LaterPrompt} LaterPrompt
 * @typedef {import('../model/later.js').LaterChange} LaterChange
 * @typedef {NonNullable<ReturnType<typeof parseHeldCut>>} HeldCut — a prompt cut short, held whole by the viewer
 */

/**
 * What the page is told of its boxes, shown or not.
 * @typedef {object} BoxPage
 * @property {(session: string, text: string, sentAt: number) => void} onTaken — the terminal of a session took a prompt; sentAt:
 *   when the reader sent it, ms
 * @property {(side: string) => void} onSideOpened — Codex answers a question in a side conversation, a session of its own
 */

/**
 * The prompt boxes of the page's sessions.
 * @param {BoxPage} page
 */
export function createPromptBoxes(page) {
  /** @type {Map<string, PromptBox>} */
  const boxes = new Map();
  /** @param {string} session */
  const of = (session) => {
    const box = boxes.get(session) ?? createPromptBox(session, page);
    boxes.set(session, box);
    return box;
  };
  /** Has the prompts that wait go, those of sessions not shown too, and those a page before this one left in the browser. */
  const sendWaiting = () => {
    const sessions = new Set([...boxes.keys(), ...waitingSessions(browserStorage)]);
    for (const session of sessions) of(session).sendWaiting();
  };
  // a short time out of its reach the page may not have noticed at all: a box that sent something then has
  window.addEventListener(viewerBackEvent, sendWaiting);
  return {
    /** The box of a session: the same one each time. */
    of,
    sendWaiting,
  };
}

/** @typedef {ReturnType<typeof createPromptBoxes>} PromptBoxes */
/** @typedef {ReturnType<typeof createPromptBox>} PromptBox */

/**
 * @param {string} session
 * @param {BoxPage} page
 */
function createPromptBox(session, page) {
  /** Whose session it is, as the page has it when it shows the box. @type {import('../model/composer.js').Agent} */
  let agent = 'claude';
  /** Draws the box, while the page shows it. @type {((state: import('../model/box-state.js').BoxState) => void) | undefined} */
  let draw;
  const draftKey = `viewer.draft.${session}`;
  /** The words the browser keeps of the box, and whether it does. */
  let draft = recall(draftKey);
  let isDraftKept = true;
  let held = boxWith(draft);

  /** @param {Partial<Held>} change */
  const set = (change) => {
    held = { ...held, ...change };
    const words = [...held.leaving.map(({ text }) => text), held.text].reduce(oneAfterAnother);
    if (words !== draft) {
      draft = words;
      isDraftKept = remember(draftKey, words);
    }
    try {
      draw?.({ ...held, can: whatCan(held) });
    } catch (error) {
      // a view that cannot draw it must not stop what is done with the words
      console.error(`The prompt box of session ${session} could not be drawn`, error);
    }
  };
  /** The viewer has what left the box under this id, or it is in the box again. @param {string} id */
  const letGoOf = (id) => set({ leaving: held.leaving.filter((one) => one.id !== id) });
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let saidTimer;
  /** @param {string} text @param {import('../model/box-state.js').Notice['tone']} tone */
  const say = (text, tone) => {
    clearTimeout(saidTimer);
    set({ notice: { text, tone } });
    if (tone === 'ok') saidTimer = setTimeout(() => set({ notice: undefined }), saidMs);
  };
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let tickTimer;
  /** @param {Held['sign']} sign */
  const signal = (sign) => {
    clearTimeout(tickTimer);
    set({ sign });
    if (sign === 'sent') tickTimer = setTimeout(() => set({ sign: 'arrow' }), tickMs);
  };

  // ---------- What comes into the box

  /** Words written before those in the box. @param {string} words */
  const putBefore = (words) => set({ text: oneAfterAnother(words, held.text) });
  /** Words the reader asked for, to go on with. @param {string} words */
  const putAfter = (words) => set({ text: oneAfterAnother(held.text, words) });
  /**
   * Pictures read into the box, one after another; the prompt does not go without them meanwhile.
   * @param {readonly (Blob | Promise<Blob | undefined>)[]} files — none: it did not come
   * @param {(at: number) => void} onUnread — told of each that is no picture, or did not come
   */
  const readInto = async (files, onUnread) => {
    if (files.length === 0) return;
    const { done, total } = held.reading ?? { done: 0, total: 0 };
    set({ reading: { done, total: total + files.length } });
    for (const [at, coming] of files.entries()) {
      const file = await coming;
      const picture = file && (await readPicture(file));
      const images = picture === undefined ? held.images : [...held.images, { ...picture, uploaded: undefined }];
      set({ images, reading: held.reading && oneMoreRead(held.reading) });
      if (picture === undefined) onUnread(at);
    }
  };
  /** @param {readonly File[]} files — what is no picture among them is left out */
  const attach = (files) => {
    const pictures = files.filter(({ type }) => type.startsWith('image/'));
    return readInto(pictures, (at) => say(`Could not read ${pictures[at]?.name} as an image.`, 'error'));
  };
  /**
   * A prompt the agent gave back for editing — stopped before it began on it, rewound to, got cut short: its words before
   * those in the box, and its pictures, which the viewer still has.
   * @param {string} prompt
   */
  const giveBack = (prompt) => {
    const { text, images } = promptForBox(prompt, held.text);
    set({ text });
    void readInto(images.map(pictureSent), () => say('Some images of the message could not be loaded again.', 'error'));
  };

  // ---------- The prompt that goes to the terminal

  const outbox = createOutbox(session, {
    storage: browserStorage,
    locks: browserLocks(),
    send: async ({ id, text, at }) => {
      const sent = await sendWords(session, { id, text });
      if (sent.kind === 'taken') {
        page.onTaken(session, text, Date.parse(at));
        say('The prompt that waited went to the terminal.', 'ok');
      }
      return sent;
    },
    onChange: () => set({ waiting: lineNow() }),
  });
  /** Those that wait, as the browser has them now: another tab may have sent some, or put more. The same, the same list. */
  const lineNow = () => {
    const now = outbox.waiting();
    return JSON.stringify(now) === JSON.stringify(held.waiting) ? held.waiting : now;
  };
  /** @param {string} id */
  const takeWaiting = async (id) => {
    if (!(await outbox.takeBack(id, putAfter))) say('The prompt is on its way to the terminal by now.', 'busy');
  };

  /** The upload of the pictures of the prompt on its way: the reader may give it up. @type {AbortController | undefined} */
  let upload;
  /** @param {Prompt} prompt */
  const deliverPictured = async (prompt) => {
    // the browser cannot keep pictures: until the viewer has them it keeps the words, with those of the box
    set({ leaving: [...held.leaving, prompt] });
    upload = new AbortController();
    const delivered = await sendWithPictures(session, prompt, {
      signal: upload.signal,
      onUpload: (images, progress) => {
        const isUp = progress.done === progress.total;
        set({ sending: { text: prompt.text, images, upload: isUp ? undefined : progress }, sign: isUp ? 'sending' : 'arrow' });
      },
    });
    letGoOf(prompt.id);
    return delivered;
  };
  /** @param {Prompt} prompt @returns {Promise<{ sent: Sent, images: readonly AttachedImage[] }>} */
  const deliver = async (prompt) => {
    const { images, ...words } = prompt;
    if (images.length > 0) return deliverPictured(prompt);
    const send = () => sendWords(session, words);
    // with no words it is the agent's queue that is sent: nothing to keep
    return { sent: words.text === '' ? await send() : await outbox.carry(words.id, words.text, send), images };
  };
  /**
   * The prompt that came back unanswered, with its pictures. It may have been typed: sent again as it is, it goes under the
   * id it had, for the viewer to type it once.
   * @type {Prompt | undefined}
   */
  let unanswered;
  /**
   * A prompt goes, whatever the page shows meanwhile. Until it is known how it went, the browser keeps it for a page opened
   * after this one: to be sent again by the outbox, or, with pictures, as words in the box.
   * @param {Prompt} prompt
   * @param {Partial<Held>} left — what is left in the box
   */
  const go = async (prompt, left) => {
    const { text, images } = prompt;
    const hasPictures = images.length > 0;
    const sentAt = Date.now();
    signal('sending');
    set({ ...left, sending: { text, images, upload: undefined }, notice: undefined });
    const { sent, images: imagesNow } = await deliver(prompt);
    unanswered = sent.kind === 'unanswered' && hasPictures ? prompt : undefined;
    signal(sent.kind === 'taken' ? 'sent' : 'arrow');
    if (sent.kind === 'taken') {
      set({ sending: undefined, wasCut: false });
      if (text !== '' || hasPictures) page.onTaken(session, text, sentAt);
    } else if (sent.kind === 'unanswered' && text !== '' && !hasPictures) {
      set({ sending: undefined });
      say('The viewer did not answer: the prompt waits here and goes once it answers again.', 'busy');
    } else {
      set({ sending: undefined, text: oneAfterAnother(text, held.text), images: [...imagesNow, ...held.images] });
      say(notSentMessage(prompt, sent.kind === 'refused' ? sent.why : noAnswer), 'error');
    }
    void look();
  };
  /**
   * The box's prompt sent: queued while the agent works, as Enter does in the terminal.
   * @param {{ now?: boolean, throughFile?: boolean }} [how] - now: past the agent's queue; throughFile: put in a file that
   *   the agent is told to read
   */
  const send = ({ now = false, throughFile = false } = {}) => {
    const { images, terminal } = held;
    const text = held.text.trim() === '' ? '' : held.text;
    const isNow = now && terminal.view.canInterrupt;
    const can = whatCan(held);
    if (!can.send && !(isNow && can.sendQueue)) return;
    const question = sideQuestionOf(text);
    if (question !== undefined) return void askAside(question);
    if (images.length > 0 && !terminal.isReachable) return say('Images go only while the viewer answers — the text and the images stay in the box.', 'error');
    if (!terminal.isReachable) return lineUp(text, 'The viewer is out of reach: the prompt waits here and goes once the viewer is back.');
    // the outbox keeps words alone, not the way they were to go
    if (images.length === 0 && !isNow && !throughFile && outbox.isToGo()) return lineUp(text, 'The prompt waits here and goes after those sent before it.');
    const id = unanswered !== undefined && isSamePrompt(unanswered, { text, images }) ? unanswered.id : newId();
    void go({ id, text, images, ...(isNow ? { now: true } : {}), ...(throughFile ? { throughFile: true } : {}) }, { text: '', images: [] });
  };
  /** @param {string} words @param {string} why */
  const lineUp = (words, why) => {
    outbox.add(newId(), words);
    set({ text: '' });
    say(why, 'busy');
    if (held.terminal.isReachable) void look();
  };

  // ---------- The prompts set aside, and the side question

  /** Those the viewer keeps for the session, read while the box is shown. */
  /** @type {import('./viewer-store.js').ViewerStore<readonly LaterPrompt[], LaterChange> | undefined} */
  let laterStore;
  const openLater = () => {
    const store = createViewerStore({
      address: '/api/later',
      session,
      parse: parseLaterPrompts,
      apply: changeLaterPrompts,
      // one that is not set aside is in the box again, which says why
      isSaidThere: ({ action }) => action === 'add',
    });
    store.onChange((later) => set({ later }));
    return store;
  };
  const setAside = async () => {
    if (laterStore === undefined || !whatCan(held).setAside) return;
    const prompt = { id: newId(), text: held.text.trim(), at: new Date().toISOString() };
    set({ text: '', leaving: [...held.leaving, prompt] });
    const outcome = await laterStore.change({ action: 'add', prompt });
    // the reader has taken it out of the list again
    if (!held.leaving.some(({ id }) => id === prompt.id)) return;
    letGoOf(prompt.id);
    if (outcome.ok) return;
    putBefore(prompt.text);
    say(`Not set aside: ${outcome.error}. The text is back in the box.`, 'error');
  };
  /** @param {LaterPrompt} prompt */
  const takeOut = ({ id }) => {
    letGoOf(id);
    void laterStore?.change({ action: 'remove', id });
  };

  const side = createSideQuestion(session, { onChange: () => set({ sideQuestion: side.now(), answered: side.answered() }) });
  /** @param {string} question — none: the answers so far are shown again */
  const askAside = async (question) => {
    if (question === '') {
      if (side.showLatest()) set({ text: '', notice: undefined });
      else say('No side answers to show yet: write the question after /btw.', 'error');
      return;
    }
    if (held.images.length > 0) return say('A side question takes no images.', 'error');
    const words = held.text;
    const reply = side.ask(question);
    set({ text: '', notice: undefined });
    takeReply(words, await reply);
  };
  /**
   * What came of a side question: not answered, it is back in the box, to be asked again.
   * @param {string} words — as it stood there
   * @param {import('../model/composer.js').BtwReply | undefined} reply
   */
  const takeReply = (words, reply) => {
    if (reply?.ok === true) {
      if ('side' in reply) page.onSideOpened(reply.side);
      return;
    }
    putBefore(words);
    say(reply === undefined ? `${noAnswer} The question is back in the box.` : btwMessage(reply.error), 'error');
  };

  // ---------- The looks at the terminal

  /** The one this box took last, until the viewer tells of none: till then it is told again. @type {HeldCut | undefined} */
  let cutTaken;
  /**
   * The prompt that the agent got cut short, held whole by the viewer: put back, and the viewer told so, for no other page
   * to put it back too.
   * @param {HeldCut} told
   */
  const takeCut = (told) => {
    void tellViewer('/api/cut-taken', { session });
    // the same words may come cut short again, seldom at the same place
    if (JSON.stringify(told) === JSON.stringify(cutTaken)) return;
    cutTaken = told;
    giveBack(told.text);
    set({ wasCut: true });
    say(promptCutMessage(told.cut, agent), 'error');
  };
  let looks = 0;
  /** Asks what the session's terminal shows now, and has what waits for it go. @returns {Promise<void>} */
  const look = async () => {
    looks += 1;
    const turn = looks;
    const json = await askViewer('/api/live', { session }, { withinMs: lookMs });
    // a later look is under way: its answer counts
    if (turn !== looks) return;
    const live = parseLiveState(json);
    const terminal = live === undefined ? outOfReach : { isReachable: true, live, view: composerState(live, { id: session, agent }) };
    set({ terminal, queued: live?.state === 'live' ? live.queued : [], waiting: lineNow() });
    const cut = parseHeldCut(json);
    if (cut !== undefined) takeCut(cut);
    else if (live !== undefined) cutTaken = undefined;
    // not while the agent asks something, or its terminal shows a thread that takes no prompt: it would go to that. What
    // waits for a session that does not run, and is not shown, is refused: it says why once the session is opened
    const isTime = live?.state === 'live' ? terminal.view.enabled : live !== undefined && draw === undefined;
    if (isTime) void outbox.flush();
  };

  const commands = createTerminalCommands(session, { agent: () => agent, held: () => held, set, say, giveBack, look });
  /** Has the terminal looked at, after the look under way, while the box is shown. */
  let poke = () => {};

  return {
    session,
    /**
     * Shows the box: it is drawn now and whenever it changes, and its terminal looked at every so often, until it is put
     * away. What another tab of the browser wrote in it since it was shown last is taken in.
     * @param {import('../model/composer.js').Agent} whose — the session is
     * @param {(state: import('../model/box-state.js').BoxState) => void} drawIt
     * @returns {() => void} — puts it away: what it holds stays
     */
    show(whose, drawIt) {
      agent = whose;
      draw = drawIt;
      const kept = recall(draftKey);
      laterStore = openLater();
      set({
        ...(isDraftKept && kept !== draft ? { text: kept } : {}),
        terminal: notHeard(agent),
        queued: [],
        later: laterStore.now(),
        waiting: lineNow(),
        sideQuestion: side.now(),
        answered: side.answered(),
      });
      // asked by a page before this one, reloaded since: its request went with it
      const left = side.leftAsking();
      if (left !== undefined) void side.askForAnswer(left).then((reply) => takeReply(`/btw ${left}`, reply));
      const looking = pollWhileShown(window, { ask: look, everyMs: lookEveryMs, first: 'now' });
      poke = () => looking.poke();
      // online again, what waits is not to wait for the next look
      const onOnline = () => void look();
      window.addEventListener('online', onOnline);
      return () => {
        window.removeEventListener('online', onOnline);
        looking.stop();
        poke = () => {};
        laterStore?.dispose();
        laterStore = undefined;
        draw = undefined;
        // what was said has been read; what is said from now on waits for the box to be shown
        set({ notice: undefined });
      };
    },
    poke: () => poke(),
    /** Has the prompts that wait go, once its terminal was looked at: its agent may ask something first. */
    sendWaiting() {
      if (outbox.isToGo()) void look();
    },
    say,
    giveBack,

    /** The reader wrote in the box: its words as they are now. @param {string} text */
    type: (text) => set({ text }),
    attach,
    /** A picture taken out of the box again: known by its bytes, of which some may be uploaded since. @param {AttachedImage} image */
    detach: ({ blob }) => set({ images: held.images.filter((one) => one.blob !== blob) }),
    send,
    cancelUpload: () => upload?.abort(),
    /** What the agent queued, sent now into its turn under way. */
    sendQueue() {
      if (whatCan(held).sendQueue) void go({ id: newId(), text: '', images: [], now: true }, {});
    },

    setAside: () => void setAside(),
    /** A prompt set aside taken into the box, after what it holds. @param {LaterPrompt} prompt */
    takeLater(prompt) {
      takeOut(prompt);
      putAfter(prompt.text);
    },
    /** A prompt set aside sent, by the box: not taken, it stays there. @param {LaterPrompt} prompt */
    sendLater(prompt) {
      if (!whatCan(held).sendLater) return;
      takeOut(prompt);
      set({ text: prompt.text });
      send();
    },
    /** A prompt set aside let go of. */
    dropLater: takeOut,
    /** One that waits, refused, sent again. @param {string} id */
    sendWaitingAgain: (id) => void outbox.sendAgain(id),
    /** One that waits taken back into the box, after what it holds. @param {string} id */
    takeWaiting: (id) => void takeWaiting(id),
    closeSideQuestion: side.close,
    ...commands,
  };
}

/**
 * @param {Prompt} one
 * @param {{ text: string, images: readonly AttachedImage[] }} other
 */
function isSamePrompt(one, other) {
  return one.text === other.text && one.images.length === other.images.length && one.images.every(({ blob }, at) => blob === other.images[at]?.blob);
}

/** What is said of a prompt that did not go: why, and what of it is in the box again. @param {Prompt} prompt @param {string} why */
function notSentMessage({ text, images }, why) {
  if (text !== '') return `${why} The text stays in the box.`;
  // of the agent's queue sent on nothing was in the box
  return images.length === 0 ? why : `${why} The images stay in the box.`;
}

/** The pictures being read once one more of them is: none, as the last one is. @param {NonNullable<Held['reading']>} reading */
function oneMoreRead({ done, total }) {
  return done + 1 < total ? { done: done + 1, total } : undefined;
}
