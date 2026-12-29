// @ts-check
// The prompts of a session's box on their way to its terminal, and what comes of each. Before anything else is done with one it is
// in the line, which the browser keeps (outbox.js), and there it is until it is known to be in the terminal, or is in the box
// again. One that the viewer did not answer for waits in the line, for whichever page is there then to tell of it once more.
import { whatCan } from '../model/box-state.js';
import { noAnswer, oneAfterAnother } from '../model/composer.js';
import { newId } from '../model/new-id.js';
import { createOutbox } from './outbox.js';
import { putUp, sendPrompt, takePromptBack } from './send-prompt.js';

/** How long the send button shows its tick. */
const tickMs = 1600;
/** A prompt that was to go past the agent's queue at once goes so for this long: later the agent may be at something else. */
const atOnceMs = 60_000;
/** How often the terminal is looked at while a prompt is on its way there: most of them have gone before the first time. */
const lookMs = 3000;

const waitsForOthers = 'The prompt waits here and goes after those sent before it.';
const waitsForViewer = 'The viewer did not answer: the prompt waits here and goes once it answers again.';
const waitsForReader = 'It may be in the terminal already: take it back once the viewer answers.';
const waitsForTyping = 'Somebody is typing in the terminal: the prompt waits.';

/**
 * @typedef {import('../model/box-state.js').AttachedImage} AttachedImage
 * @typedef {import('../model/box-state.js').Held} Held
 * @typedef {import('../model/box-state.js').Waiting} Waiting
 * @typedef {import('./outbox.js').NewPrompt} NewPrompt
 * @typedef {import('./send-prompt.js').Sent} Sent
 */

/**
 * The box, for its prompts.
 * @typedef {object} BoxAround
 * @property {() => Held} held
 * @property {(change: Partial<Held>) => void} set
 * @property {(text: string, tone: import('../model/box-state.js').Notice['tone']) => void} say
 * @property {() => Promise<void>} look — the terminal is looked at, and what waits goes
 * @property {() => 'here' | 'elsewhere' | 'nowhere'} draftWritten — where the words that the browser keeps of the box were written
 *   last: by this page, or by another one since; nowhere: it keeps none
 * @property {(prompt: Waiting) => void} takeIn — a prompt out of the line goes into the box, after what it holds
 * @property {() => string | undefined} lastInFeed — the prompt that the agent wrote down last, by its id, as far as the page knows
 * @property {(text: string, lastInFeed: string | undefined) => void} onTaken — a prompt is in the terminal; lastInFeed: as the viewer
 *   was first told of it
 */

/**
 * @param {string} session
 * @param {BoxAround} box
 */
export function createBoxPrompts(session, { held, set, say, look, draftWritten, takeIn, lastInFeed, onTaken }) {
  /** The one that the viewer is being told of, by its id. @type {string | undefined} */
  let going;
  /** The line as the browser has it now, another tab changing it too, but for the prompt that stands in the field. */
  const showLine = () => {
    const others = line.all().filter(({ id }) => id !== held().sending?.id);
    /** @type {readonly Waiting[]} */
    const waiting = others.map((one) => (one.id === going ? { ...one, isGoing: true } : one));
    if (JSON.stringify(waiting) !== JSON.stringify(held().waiting)) set({ waiting });
  };
  const line = createOutbox(session, { onChange: showLine });
  /** @param {Held['sending']} sending — none: nothing stands in the field any more @param {Partial<Held>} [rest] - of the box */
  const stands = (sending, rest) => {
    set({ ...rest, sending });
    showLine();
  };

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let tickTimer;
  /** @param {Held['sign']} sign */
  const signal = (sign) => {
    clearTimeout(tickTimer);
    set({ sign });
    if (sign === 'sent') tickTimer = setTimeout(() => set({ sign: 'arrow' }), tickMs);
  };

  // ---------- What the reader sends

  /**
   * What is in the box sent: queued while the agent works, as Enter does in the terminal.
   * @param {{ now?: boolean, throughFile?: true }} [how] - now: past what is queued; throughFile: as in How
   */
  const send = ({ now = false, ...way } = {}) => {
    const { images, terminal, text } = held();
    // an agent that does nothing has no queue to go past
    const isNow = now && terminal.view.canInterrupt;
    const can = whatCan(held());
    /** @type {NewPrompt} */
    const prompt = { id: newId(), text: text.trim() === '' ? '' : text, at: new Date().toISOString(), how: isNow ? { ...way, now: true } : way };
    if (can.sendAfter) return lineUp(prompt, 'The prompt waits here and goes after the one on its way.');
    if (!can.send) return isNow ? void sendQueue() : undefined;
    if (images.length > 0 && !terminal.isReachable) return say('Images go only while the viewer answers — the text and the images stay in the box.', 'error');
    if (!terminal.isReachable) return lineUp(prompt, 'The viewer is out of reach: the prompt waits here and goes once the viewer is back.');
    if (images.length === 0 && line.next() !== undefined) return lineUp(prompt, waitsForOthers);
    void go(prompt);
  };

  /** Words alone, to go after others or once the viewer is there. @param {NewPrompt} prompt @param {string} why */
  const lineUp = (prompt, why) => {
    line.add(prompt, held().sending?.id);
    if (!line.isKept() && draftWritten() !== 'nowhere') {
      line.leave(prompt.id);
      return say('This browser has no room to keep the prompt until it goes: it stays in the box.', 'error');
    }
    set({ text: '' });
    say(why, 'busy');
    if (held().terminal.isReachable) void look();
  };

  /** What is in the box goes, standing in the field until it is known how: its pictures first. @param {NewPrompt} prompt */
  const go = async (prompt) => {
    const { images } = held();
    line.add(images.length === 0 ? prompt : { ...prompt, picturesToCome: true });
    signal('sending');
    stands({ id: prompt.id, text: prompt.text, images, upload: undefined }, { text: '', images: [], notice: undefined });
    if (images.length > 0) await putImagesUp(prompt, images);
    await flush();
    if (held().sending?.id === prompt.id) staysBehind(prompt.id);
    void look();
  };

  /** The upload of the pictures of the prompt in the field: the reader may give it up. @type {AbortController | undefined} */
  let upload;
  /** Once they are up it may go, else it is in the box again. @param {NewPrompt} prompt @param {readonly AttachedImage[]} images */
  const putImagesUp = async (prompt, images) => {
    const { id, text } = prompt;
    upload = new AbortController();
    const done = await putUp(images, {
      signal: upload.signal,
      onUpload: (now, progress) => set({ sending: { id, text, images: now, upload: progress }, sign: 'arrow' }),
    });
    stands({ id, text, images: done.images, upload: undefined });
    if (!done.ok) return comesBack(prompt, done.why);
    if (isGone(id)) return goesElsewhere(done.images);
    signal('sending');
    line.put(id, { uploads: done.names, picturesToCome: undefined });
  };

  /** What the agent queued sent on, into its turn under way. */
  const sendQueue = async () => {
    if (!whatCan(held()).sendQueue) return;
    const id = newId();
    signal('sending');
    stands({ id, text: '', images: [], upload: undefined }, { notice: undefined });
    const sent = await sendPrompt(session, { id, text: '', how: { now: true } });
    stands(undefined);
    signal(sent.kind === 'taken' ? 'sent' : 'arrow');
    if (sent.kind !== 'taken') say(sent.kind === 'refused' ? sent.why : noAnswer, 'error');
    void look();
  };

  // ---------- The line told to the viewer

  /** The telling under way. @type {Promise<void> | undefined} */
  let telling;
  /** Those of the line whose turn it is go, one after another, until one waits on. @returns {Promise<void>} — done once one does */
  const flush = () => {
    telling ??= tellLine().finally(() => {
      telling = undefined;
    });
    return telling;
  };
  const tellLine = async () => {
    let next = line.next();
    while (next !== undefined && (await goes(next))) next = line.next();
  };

  /**
   * Says why a prompt on its way takes so long, as long as the viewer waits for somebody who is typing in the terminal: it does not answer
   * before they rest, but it tells what the terminal shows.
   * @returns {() => void} — once the prompt is not on its way any more
   */
  const sayWhyItWaits = () => {
    let isOver = false;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const isSaid = () => held().notice?.text === waitsForTyping;
    const lookLater = () => {
      timer = setTimeout(async () => {
        await look();
        if (isOver) return;
        const { live } = held().terminal;
        if (live?.state === 'live' && live.waitsForTyping === true) say(waitsForTyping, 'busy');
        else if (isSaid()) set({ notice: undefined });
        lookLater();
      }, lookMs);
    };
    lookLater();
    return () => {
      isOver = true;
      clearTimeout(timer);
      if (isSaid()) set({ notice: undefined });
    };
  };

  /** @param {Waiting} prompt @returns {Promise<boolean>} — whether the next one may go */
  const goes = async (prompt) => {
    const { id, told: before } = prompt;
    // it could not be typed while the agent asked something: what was written down by then stands before it
    const told = before === undefined || before.postponed !== undefined ? { lastInFeed: lastInFeed() } : before;
    const isInField = held().sending?.id === id;
    const isTooLate = !isInField && prompt.how.now === true && Date.now() - Date.parse(prompt.at) > atOnceMs;
    going = id;
    line.put(id, { told });
    const sayNoMore = sayWhyItWaits();
    // it may have gone in time, and the answer was lost
    const sent = await (isTooLate ? takePromptBack(session, id) : sendPrompt(session, { ...prompt, waits: !isInField }));
    sayNoMore();
    going = undefined;
    showLine();
    /** Meanwhile its reader pressed "Back to the box", in another tab: that one is about to have it. */
    const isTakenBack = line.find(id)?.refused !== undefined;
    switch (sent.kind) {
      case 'taken':
        leaves({ ...prompt, told });
        return true;
      case 'refused':
        if (isInField) comesBack(prompt, sent.why, sent.missing);
        // what the agent asks is answered first, and the prompt goes then
        else if (sent.isAsking === true) line.put(id, { told: { ...told, postponed: sent.why } });
        else if (!isTakenBack) line.goesByAnotherId(id, sent.why);
        return sent.isAsking !== true;
      case 'back':
        if (isInField) comesBack(prompt, 'The terminal did not take it.');
        // else it was refused before, and the answer to that was lost: it goes once more
        else if (!isTakenBack) line.goesByAnotherId(id, isTooLate ? 'It was to go at once, and could not: send it again if it still is to.' : undefined);
        return true;
      case 'unanswered':
        if (isInField) waits(waitsForViewer);
        return false;
      default:
        throw new Error(`No such end of a prompt: ${JSON.stringify(sent)}`);
    }
  };

  /** It is in the terminal. @param {Waiting} prompt */
  const leaves = ({ id, text, told }) => {
    const isInField = held().sending?.id === id;
    line.leave(id);
    onTaken(text, told?.lastInFeed);
    if (!isInField) return say('The prompt that waited went to the terminal.', 'ok');
    stands(undefined);
    signal('sent');
  };

  // ---------- What did not go

  /** Another tab took it out of the line, or has it there under another id. @param {string} id */
  const isGone = (id) => line.find(id) === undefined;
  /** The one in the field waits on in the line. @param {string} why */
  const waits = (why) => {
    stands(undefined);
    signal('arrow');
    say(why, 'busy');
  };
  /** The line was told as far as it goes for now, and the one in the field was not. @param {string} id */
  const staysBehind = (id) => {
    const inLine = line.find(id);
    // another tab told of it, or took it back, while this page was at one before it
    if (inLine === undefined) return goesElsewhere([]);
    // its turn has not come, or the one before it did not go
    waits(inLine.refused ?? waitsForOthers);
  };
  /** The one in the field is with another tab. @param {readonly AttachedImage[]} left — those of its pictures that did not go along */
  const goesElsewhere = (left) => {
    stands(undefined, { images: [...left, ...held().images] });
    signal('arrow');
    say('Another tab has the prompt now: it is in the box there, waits here, or was sent from there.', 'busy');
  };
  /**
   * The one in the field is in the box again, before what was typed there since. Where another tab wrote in the box meanwhile it stays
   * beside those words, in the line.
   * @param {NewPrompt} prompt
   * @param {string} why
   * @param {readonly string[]} [missing] - those of its pictures that the viewer has no longer, by their names there
   */
  const comesBack = ({ id, text, uploads }, why, missing = []) => {
    const sent = held().sending?.images ?? [];
    const images = sent.map((image) => (image.uploaded !== undefined && missing.includes(image.uploaded) ? { ...image, uploaded: undefined } : image));
    // the viewer having all of them, they are in the line by their names there
    const left = uploads === undefined || missing.length > 0 ? images : [];
    if (isGone(id)) return goesElsewhere(left);
    signal('arrow');
    // pictures alone come among no words
    if (text !== '' && draftWritten() === 'elsewhere') {
      line.goesByAnotherId(id, why);
      return stands(undefined, { images: [...left, ...held().images] });
    }
    // in the box first: the page may be closed in between
    stands(undefined, { text: oneAfterAnother(text, held().text), images: [...images, ...held().images] });
    line.giveUp(id);
    const reason = missing.length === 0 ? why : 'The viewer has some of the images no longer: press Send to upload them again.';
    say(text === '' ? `${reason} The images stay in the box.` : `${reason} The text stays in the box.`, 'error');
  };

  /** One that waits taken back into the box. The viewer may have typed one that it was told of: it says. @param {string} id */
  const takeBack = async (id) => {
    const isTold = line.find(id)?.told !== undefined;
    // whatever the viewer says, or if it does not: it goes by itself no more
    if (isTold) line.put(id, { refused: waitsForReader });
    /** @type {Sent} */
    const sent = isTold ? await takePromptBack(session, id) : { kind: 'back' };
    // it may be gone by now, by another press or from another tab
    const prompt = line.find(id);
    if (prompt === undefined) return showLine();
    if (sent.kind === 'back') {
      takeIn(prompt);
      line.giveUp(id);
    } else if (sent.kind === 'taken') {
      leaves(prompt);
      void look();
    }
  };

  return {
    showLine,
    send,
    sendQueue,
    cancelUpload: () => upload?.abort(),
    flush,
    /** Whether one of the line may go now. */
    isToGo: () => line.next() !== undefined,
    /** Whether a prompt of these words is in this page alone, the browser having no room for the line. @param {string} words */
    isHereAlone: (words) => !line.isKept() && line.all().some(({ text }) => text === words),
    /** @param {string} id */
    sendAgain(id) {
      line.sendAgain(id);
      void flush();
    },
    takeBack,
  };
}
