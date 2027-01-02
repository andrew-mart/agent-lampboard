// @ts-check
// The prompt box of a session, for as long as the page is open: the words and pictures in it, what the agent gave back, the
// prompts set aside, the side question; and by box-prompts.js the prompts on their way to the terminal. The view of a box
// (composer-view.js) is made anew each time its session is opened: it draws what the box holds and tells it what the reader
// did. All that the viewer answers comes here, whichever session the page shows by then.
import { uploadAddress } from '../model/attachments.js';
import { boxWith, notHeard, outOfReach, whatCan } from '../model/box-state.js';
import { btwMessage, composerState, noAnswer, oneAfterAnother, parseHeldCut, parseLiveState, promptCutMessage, promptForBox, sideQuestionOf } from '../model/composer.js';
import { newId } from '../model/new-id.js';
import { sessionAddress } from '../model/page-address.js';
import { aroundIn, nothingAround, within } from '../model/words-around.js';
import { askViewer, tellViewer, viewerBackEvent } from './ask-viewer.js';
import { createBoxPrompts } from './box-prompts.js';
import { createTerminalCommands } from './box-terminal.js';
import { createLaterStore } from './later-store.js';
import { waitingSessions } from './outbox.js';
import { pollWhileShown } from './polling.js';
import { pictureSent, readPicture } from './read-picture.js';
import { recall, remember } from './remembered.js';
import { createSideQuestion } from './side-question.js';

/** How often the session's terminal is looked at while its box is shown — and at once whenever told that something changed. */
const lookEveryMs = 15_000;
/** How long a look is waited for: one the link lost is given up then, the box going on as out of the viewer's reach. */
const lookMs = 10_000;
/** How long what went well is said under the box. */
const saidMs = 4000;

/**
 * @typedef {import('../model/box-state.js').AttachedImage} AttachedImage
 * @typedef {import('../model/box-state.js').Held} Held
 * @typedef {import('../model/later.js').LaterPrompt} LaterPrompt
 * @typedef {NonNullable<ReturnType<typeof parseHeldCut>>} HeldCut — a prompt cut short, held whole by the viewer
 */

/**
 * What the page is told of its boxes, shown or not.
 * @typedef {object} BoxPage
 * @property {(session: string, text: string, lastInFeed: string | undefined) => void} onTaken — a prompt is in the terminal of its
 *   session, told of first when the agent had written down the one with this id last
 * @property {(session: string, words: string) => void} onGivenBack — these words of a prompt, or of several, are in the box again
 * @property {(session: string) => string | undefined} lastInFeed — the id of the prompt that the agent of a session wrote down
 *   last, as far as its feed on the page knows
 * @property {import('./page-address.js').PageAddress['willLead']} willLead — asked for as a question goes aside: Codex answers in a
 *   side conversation, a session of its own, and the page goes there if its reader waits for that still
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
    const sessions = new Set([...boxes.keys(), ...waitingSessions()]);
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
  const draftKey = `viewer.box.${session}`;
  /**
   * Where a page of an older version, open in another tab still for all that is known, has the words of its box: it writes there at each
   * letter, over whatever another tab has written. A box opened empty shows them until it has words of its own.
   */
  const olderKey = `viewer.draft.${session}`;
  let showsOlder = false;
  /** The words that the browser has for the box. */
  const kept = () => recall(draftKey) || (showsOlder ? recall(olderKey) : '');
  /** The words the browser keeps of the box, whether it does, and whether this page wrote them, not another tab. */
  let draft = kept();
  let isDraftKept = true;
  let isDraftOurs = true;
  let held = boxWith(draft);

  /** @param {Partial<Held>} change */
  const set = (change) => {
    held = { ...held, ...change };
    if (held.text === '' && held.sending === undefined) held.wasCut = false;
    // the browser goes on keeping the words that left for a line it has no room for
    if (held.text !== draft && (held.text !== '' || !prompts.isHereAlone(draft))) {
      const wereOlder = showsOlder && recall(draftKey) === '';
      draft = held.text;
      isDraftKept = remember(draftKey, draft);
      isDraftOurs = true;
      // its words are here now, or gone from here to the agent
      if (wereOlder && isDraftKept) remember(olderKey, '');
      showsOlder = false;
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

  // ---------- What comes into the box

  /** Another tab wrote in the box since this page did. */
  const isWrittenElsewhere = () => kept() !== draft;
  /** What another tab wrote in the box since is in it here, too; what it sent from there is not. */
  const catchUp = () => {
    if (!isWrittenElsewhere()) return;
    draft = kept();
    isDraftOurs = false;
    set({ text: draft });
  };
  /** Words written before those in the box. @param {string} words */
  const putBefore = (words) => {
    catchUp();
    set({ text: oneAfterAnother(words, held.text) });
  };
  /** Words the reader asked for, to go on with. @param {string} words */
  const putAfter = (words) => {
    catchUp();
    set({ text: oneAfterAnother(held.text, words) });
  };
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
    const { text, images } = promptForBox(prompt);
    putBefore(text);
    loadAgain(images);
    page.onGivenBack(session, text);
  };
  /** Pictures of a prompt that the viewer has still, in the box again. @param {readonly string[]} addresses */
  const loadAgain = (addresses) => void readInto(addresses.map(pictureSent), () => say('Some images of the message could not be loaded again.', 'error'));

  const prompts = createBoxPrompts(session, {
    held: () => held,
    set,
    say,
    look: () => look(),
    draftWritten() {
      if (!isDraftKept) return 'nowhere';
      return isDraftOurs && !isWrittenElsewhere() ? 'here' : 'elsewhere';
    },
    takeIn({ text, uploads = [] }) {
      putAfter(text);
      loadAgain(uploads.map(uploadAddress));
    },
    lastInFeed: () => page.lastInFeed(session),
    onTaken: (text, lastInFeed) => page.onTaken(session, text, lastInFeed),
  });
  /**
   * What is in the box sent, or asked aside.
   * @param {Parameters<typeof prompts.send>[0]} [how]
   */
  const send = (how) => {
    // another tab wrote there, or sent it, in the same moment: the reader is to see that first
    if (isWrittenElsewhere()) return catchUp();
    const question = sideQuestionOf(held.text);
    if (question === undefined) prompts.send(how);
    else if (whatCan(held).send) askAside(question);
  };

  // ---------- The prompts set aside, and the side question

  const later = createLaterStore(session, {
    onChange: (prompts) => set({ later: prompts }),
    onRefused(words, why) {
      putBefore(words);
      say(`Not set aside: ${why}. The text is back in the box.`, 'error');
    },
  });
  const setAside = () => {
    if (isWrittenElsewhere()) return catchUp();
    if (!whatCan(held).setAside) return;
    later.add({ id: newId(), text: held.text.trim(), at: new Date().toISOString() });
    set({ text: '' });
  };

  const side = createSideQuestion(session, { onChange: () => set({ sideQuestion: side.now(), answered: side.answered() }) });
  /** @param {string} question */
  const ask = async (question) => {
    const lead = page.willLead();
    const reply = side.ask(question);
    set({ notice: undefined });
    takeReply(question, await reply, lead);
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
   * @param {import('./page-address.js').Lead} lead
   */
  const takeReply = (question, reply, lead) => {
    if (reply?.ok === true) {
      if ('side' in reply) lead(sessionAddress(reply.side));
      return;
    }
    const why = reply === undefined ? noAnswer : btwMessage(reply.error, agent);
    catchUp();
    if (held.text.trim() !== '' || held.images.length > 0) return side.leaveRefused(question, why);
    set({ text: `/btw ${question}` });
    say(`${why} The question is back in the box.`, 'error');
  };

  // ---------- The looks at the terminal

  /** The one this box took last, by its id: it is told again until the viewer knows that. @type {string | undefined} */
  let cutTaken;
  /** Where the browser notes the one that any of its tabs put back last: each that is in sight is told of it, and they have one draft. */
  const cutKey = `viewer.cut-taken.${session}`;
  /**
   * The prompt that the agent got cut short, held whole by the viewer: put back, and the viewer told so, for no other page
   * to put it back too.
   * @param {HeldCut} told
   */
  const takeCut = ({ id, text, cut }) => {
    void tellViewer('/api/cut-taken', { session, id });
    if (id === cutTaken) return;
    cutTaken = id;
    if (recall(cutKey) === id) catchUp();
    else giveBack(text);
    remember(cutKey, id);
    set({ wasCut: true });
    say(promptCutMessage(cut, agent), 'error');
  };
  /** Asks what the session's terminal shows now, and has what waits for it go. */
  const lookOnce = async () => {
    const json = await askViewer('/api/live', { session }, { withinMs: lookMs });
    const live = parseLiveState(json);
    const terminal = live === undefined ? outOfReach : { isReachable: true, live, view: composerState(live, { id: session, agent }) };
    set({ terminal, queued: live?.state === 'live' ? live.queued : [] });
    prompts.showLine();
    const cut = parseHeldCut(json);
    // it is for a page that shows the box: this one may have been left while it looked
    if (cut !== undefined && draw !== undefined) takeCut(cut);
    // not while the agent asks something, or its terminal shows a thread that takes no prompt: it would go to that. Nor while
    // the session does not run, or herdr is away: it may be for a moment, and what was refused then would wait for the reader
    if (live?.state === 'live' && terminal.view.enabled) void prompts.flush();
  };
  /** The look under way, and the one that follows it. @type {Promise<void> | undefined} */
  let looking;
  /** @type {Promise<void> | undefined} */
  let lookingNext;
  /**
   * One look after another: the one under way may have begun before what it is asked for now. However often it is asked for, each
   * is waited for, and one alone follows it.
   * @returns {Promise<void>} — done once the terminal was looked at from now on
   */
  const look = () => {
    if (looking !== undefined) return (lookingNext ??= looking.then(look));
    lookingNext = undefined;
    looking = lookOnce().finally(() => {
      looking = undefined;
    });
    return looking;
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
      showsOlder ||= recall(draftKey) === '';
      catchUp();
      draw = drawIt;
      set({ terminal: notHeard(agent), queued: [], later: later.open(), sideQuestion: side.now(), answered: side.answered() });
      prompts.showLine();
      // asked by a page before this one, reloaded since: its request went with it
      const left = side.leftAsking();
      if (left !== undefined) {
        const lead = page.willLead();
        void side.askForAnswer(left).then((reply) => takeReply(left, reply, lead));
      }
      const polling = pollWhileShown(window, { ask: look, everyMs: lookEveryMs, first: 'now' });
      poke = () => polling.poke();
      // online again, what waits is not to wait for the next look
      const onOnline = () => void look();
      window.addEventListener('online', onOnline);
      // another tab changed what the browser keeps: the words in the box it may be, or the prompts that wait
      const onStorage = () => {
        catchUp();
        prompts.showLine();
      };
      window.addEventListener('storage', onStorage);
      return () => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('storage', onStorage);
        polling.stop();
        poke = () => {};
        later.close();
        draw = undefined;
        // what was said has been read; what is said from now on waits for the box to be shown
        set({ notice: undefined });
      };
    },
    poke: () => poke(),
    /** Has the prompts that wait go, once its terminal was looked at: its agent may ask something first. */
    sendWaiting() {
      if (prompts.isToGo()) void look();
    },
    say,
    giveBack,

    /** The reader wrote in the box: its words as they are now. @param {string} text */
    type(text) {
      // what another tab put there in the same moment stays where it is, around the words that this page knew
      set({ text: within(aroundIn(kept(), nothingAround, draft), text) });
    },
    /** Paste was pressed: what it is to give has its place in the box. @returns {() => void} — it is there, or does not come */
    holdPlace() {
      set({ pasting: held.pasting + 1 });
      return () => set({ pasting: held.pasting - 1 });
    },
    attach,
    /** A picture taken out of the box again: known by its bytes, of which some may be uploaded since. @param {AttachedImage} image */
    detach: ({ blob }) => set({ images: held.images.filter((one) => one.blob !== blob) }),
    send,
    cancelUpload: prompts.cancelUpload,
    /** What the agent queued, sent now into its turn under way. */
    sendQueue: () => void prompts.sendQueue(),

    setAside,
    /** A prompt set aside taken into the box, after what it holds. @param {LaterPrompt} prompt */
    takeLater(prompt) {
      later.remove(prompt.id);
      putAfter(prompt.text);
    },
    /** A prompt set aside sent, by the box: not taken, it stays there. @param {LaterPrompt} prompt */
    sendLater(prompt) {
      catchUp();
      if (!whatCan(held).sendLater) return;
      later.remove(prompt.id);
      set({ text: prompt.text });
      send();
    },
    /** A prompt set aside let go of. @param {LaterPrompt} prompt */
    dropLater: (prompt) => later.remove(prompt.id),
    /** One that waits for the reader sent again. @param {string} id */
    sendWaitingAgain: prompts.sendAgain,
    /** One that waits taken back into the box, after what it holds. @param {string} id */
    takeWaiting: (id) => void prompts.takeBack(id),
    /** The side question over the box that was refused asked once more: what is in the box stays there. */
    askAgain() {
      const asked = held.sideQuestion;
      if (asked?.refused !== undefined && whatCan(held).drive) void ask(asked.question);
    },
    closeSideQuestion: side.close,
    /** A question of the page's own asked aside: what is in the box stays there. @param {string} question */
    ask: (question) => void ask(question),
    ...commands,
  };
}

/** The pictures being read once one more of them is: none, as the last one is. @param {NonNullable<Held['reading']>} reading */
function oneMoreRead({ done, total }) {
  return done + 1 < total ? { done: done + 1, total } : undefined;
}
