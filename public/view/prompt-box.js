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
import { createLeaving } from './leaving.js';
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
    if (held.text === '' && held.sending === undefined) held.wasCut = false;
    if (held.text !== draft) {
      draft = held.text;
      isDraftKept = remember(draftKey, draft);
    }
    try {
      draw?.({ ...held, can: whatCan(held) });
    } catch (error) {
      // a view that cannot draw it must not stop what is done with the words
      console.error(`The prompt box of session ${session} could not be drawn`, error);
    }
  };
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

  const locks = browserLocks();
  /** What left the box and is not known to be at the viewer yet, but for what the outbox sends by itself. */
  const leaving = createLeaving(session, locks);
  const outbox = createOutbox(session, {
    storage: browserStorage,
    locks,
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
  const sendPictured = (prompt) => {
    upload = new AbortController();
    return sendWithPictures(session, prompt, {
      signal: upload.signal,
      onUpload: (images, progress) => {
        const isUp = progress.done === progress.total;
        set({ sending: { text: prompt.text, images, upload: isUp ? undefined : progress }, sign: isUp ? 'sending' : 'arrow' });
      },
    });
  };
  /** @typedef {{ sent: Sent, images: readonly AttachedImage[] }} Outcome — images: the prompt's, with what the viewer has of each */
  /**
   * A prompt goes, whatever the page shows meanwhile. Until what came of it is settled the browser keeps it for a page opened
   * after this one: to be sent again by the outbox, or, with pictures, which the browser cannot keep, as words in the box.
   * @param {Prompt} prompt
   * @param {(outcome: Outcome) => void} settle
   */
  const deliver = async (prompt, settle) => {
    const { images, ...words } = prompt;
    const send = () => sendWords(session, words);
    if (images.length > 0) await leaving.during(prompt, sendPictured(prompt).then(settle));
    // with no words it is the agent's queue that is sent: nothing to keep
    else if (words.text === '') settle({ sent: await send(), images });
    else await outbox.carry(words.id, words.text, send, (sent) => settle({ sent, images }));
  };
  /**
   * The prompt that came back unanswered, with its pictures. It may have been typed: sent again as it is, it goes under the
   * id it had, for the viewer to type it once.
   * @type {Prompt | undefined}
   */
  let unanswered;
  /** Those sent while the prompt on its way is, by their ids: in the line behind it. @type {string[]} */
  let behind = [];
  /**
   * What came of a prompt: taken, it goes on into the feed; not answered, one of words alone waits in the line; else it is in
   * the box again, before what was typed since.
   * @param {Prompt} prompt
   * @param {number} sentAt — ms
   * @param {Outcome} outcome
   */
  const settle = (prompt, sentAt, { sent, images }) => {
    const { text } = prompt;
    const hasPictures = images.length > 0;
    unanswered = sent.kind === 'unanswered' && hasPictures ? prompt : undefined;
    signal(sent.kind === 'taken' ? 'sent' : 'arrow');
    if (sent.kind === 'taken') {
      set({ sending: undefined });
      if (text !== '' || hasPictures) page.onTaken(session, text, sentAt);
    } else if (sent.kind === 'unanswered' && text !== '' && !hasPictures) {
      set({ sending: undefined });
      say('The viewer did not answer: the prompt waits here and goes once it answers again.', 'busy');
    } else {
      set({ sending: undefined, text: oneAfterAnother(text, held.text), images: [...images, ...held.images] });
      say(notSentMessage(prompt, sent.kind === 'refused' ? sent.why : noAnswer), 'error');
      const [next] = behind;
      // it was written to follow this one
      if (next !== undefined && (text !== '' || hasPictures)) outbox.holdBack(next, 'The prompt before it did not go.');
    }
  };
  /** @param {Prompt} prompt @param {Partial<Held>} left — what is left in the box */
  const go = async (prompt, left) => {
    const { text, images } = prompt;
    const sentAt = Date.now();
    behind = [];
    signal('sending');
    set({ ...left, sending: { text, images, upload: undefined }, notice: undefined });
    await deliver(prompt, (outcome) => settle(prompt, sentAt, outcome));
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
    const question = sideQuestionOf(text);
    if (can.sendAfter && question === undefined && !isNow && !throughFile) return void behind.push(lineUp(text, 'The prompt waits here and goes after the one on its way.'));
    if (!can.send && !(isNow && can.sendQueue)) return;
    if (question !== undefined) return askAside(question);
    if (images.length > 0 && !terminal.isReachable) return say('Images go only while the viewer answers — the text and the images stay in the box.', 'error');
    if (!terminal.isReachable) return void lineUp(text, 'The viewer is out of reach: the prompt waits here and goes once the viewer is back.');
    // the outbox keeps words alone, not the way they were to go
    if (images.length === 0 && !isNow && !throughFile && outbox.isToGo()) return void lineUp(text, 'The prompt waits here and goes after those sent before it.');
    const id = unanswered !== undefined && isSamePrompt(unanswered, { text, images }) ? unanswered.id : newId();
    void go({ id, text, images, ...(isNow ? { now: true } : {}), ...(throughFile ? { throughFile: true } : {}) }, { text: '', images: [] });
  };
  /** @param {string} words @param {string} why @returns {string} — the id they wait under */
  const lineUp = (words, why) => {
    const id = newId();
    outbox.add(id, words);
    set({ text: '' });
    say(why, 'busy');
    if (held.terminal.isReachable) void look();
    return id;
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
  const setAside = () => {
    if (laterStore === undefined || !whatCan(held).setAside) return;
    const prompt = { id: newId(), text: held.text.trim(), at: new Date().toISOString() };
    const isOver = laterStore.change({ action: 'add', prompt }).then((outcome) => {
      // the reader may have taken it out of the list again
      if (outcome.ok || !leaving.has(prompt.id)) return;
      putBefore(prompt.text);
      say(`Not set aside: ${outcome.error}. The text is back in the box.`, 'error');
    });
    void leaving.during(prompt, isOver);
    set({ text: '' });
  };
  /** @param {LaterPrompt} prompt */
  const takeOut = ({ id }) => {
    leaving.letGo(id);
    void laterStore?.change({ action: 'remove', id });
  };

  const side = createSideQuestion(session, { onChange: () => set({ sideQuestion: side.now(), answered: side.answered() }) });
  /** @param {string} question */
  const ask = async (question) => {
    const reply = side.ask(question);
    set({ notice: undefined });
    takeReply(question, await reply);
  };
  /** The side question in the box asked. @param {string} question — none: the answers so far are shown again */
  const askAside = (question) => {
    if (question === '') {
      if (side.showLatest()) set({ text: '', notice: undefined });
      else say('No side answers to show yet: write the question after /btw.', 'error');
      return;
    }
    if (held.images.length > 0) return say('A side question takes no images.', 'error');
    void ask(question);
    set({ text: '' });
  };
  /**
   * What came of a side question: not answered, it is in the box again, to be asked once more — but not among words written
   * there since: Enter would ask them aside with it. It stays over the box then.
   * @param {string} question
   * @param {import('../model/composer.js').BtwReply | undefined} reply
   */
  const takeReply = (question, reply) => {
    if (reply?.ok === true) {
      if ('side' in reply) page.onSideOpened(reply.side);
      return;
    }
    const why = reply === undefined ? noAnswer : btwMessage(reply.error, agent);
    if (held.text.trim() !== '' || held.images.length > 0) return side.leaveRefused(question, why);
    set({ text: `/btw ${question}` });
    say(`${why} The question is back in the box.`, 'error');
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
    // not while the agent asks something, or its terminal shows a thread that takes no prompt: it would go to that. Nor while
    // the session does not run, or herdr is away: it may be for a moment, and what was refused then would wait for the reader
    if (live?.state === 'live' && terminal.view.enabled && held.sending === undefined) void outbox.flush();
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
      void leaving.takeLeft(putBefore);
      // asked by a page before this one, reloaded since: its request went with it
      const left = side.leftAsking();
      if (left !== undefined) void side.askForAnswer(left).then((reply) => takeReply(left, reply));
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

    setAside,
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
    /** The side question over the box that was refused asked once more: what is in the box stays there. */
    askAgain() {
      const asked = held.sideQuestion;
      if (asked?.refused !== undefined && whatCan(held).drive) void ask(asked.question);
    },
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
