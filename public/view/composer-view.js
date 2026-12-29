// @ts-check
// The prompt box under the feed: it draws what the box of a session holds (prompt-box.js) and tells it what the reader did.
// It is made anew each time its session is opened, and holds nothing itself but where the cursor is, what is folded, and a prompt
// that stands in the field until the terminal has it (prompt-field.js).
// "/btw …" asks aside, as in the terminal: the answer shows over the box and never joins the feed. A choice the agent waits
// for shows over the box too, and is answered from there. A command typed — a slash first — has the session's commands and
// skills offered over the box (command-menu.js).
import { boxOffers } from '../model/box-offers.js';
import { completeCommand, parseCommands } from '../model/command-suggest.js';
import { askerNames, isAtPrompt, keptDraftMessage, withCommand, withPasted, withPoint } from '../model/composer.js';
import { askViewer } from './ask-viewer.js';
import { createAttachmentPicker } from './attachment-picker.js';
import { createCommandMenu } from './command-menu.js';
import { createDialogCard } from './dialog-card.js';
import { h, isByTouch, isEnterMeant } from './dom.js';
import { icon } from './icons.js';
import { createLaterList } from './later-view.js';
import { createPasteButton } from './paste-button.js';
import { createPhraseBar } from './phrase-bar.js';
import { createPromptField, isOtherField } from './prompt-field.js';
import { createQueuedList } from './queued-list.js';
import { createResumeCard } from './resume-card.js';
import { createSendButton } from './send-button.js';
import { createSideAnswerCard } from './side-answer-card.js';
import { createUploadPill } from './upload-pill.js';
import { createVoiceDock } from './voice.js';
import { createWaitingList } from './waiting-list.js';

/**
 * What the page has for the box it shows.
 * @typedef {object} ComposerParts
 * @property {import('../model/composer.js').Agent} agent — whose session it is
 * @property {() => boolean} mayTakeCursor — asked once the box can be written to, whether it is to have the cursor: a session its
 *   reader opened is written to at once. Not on a phone, whose keyboard would cover the feed
 * @property {() => import('../model/history.js').Ran | undefined} placeOf — where the session ran in herdr, if known
 * @property {Pick<Parameters<typeof createPhraseBar>[0], 'count' | 'shown' | 'watch'>} phrases — those sent most
 * @property {ReturnType<typeof createVoiceDock>} voices — the page's calls, in a dock of its own
 * @property {() => void} onDialog — the terminal shows a dialog: a slash command sent may have opened it, /mcp, and it is
 *   written down only once the dialog does something, if ever
 * @property {(isAt: boolean) => void} onAtPrompt — whether the agent is at its prompt, told as its state comes
 */

/**
 * @param {import('./prompt-box.js').PromptBox} box
 * @param {ComposerParts} parts
 */
export function createComposer(box, { agent, mayTakeCursor, placeOf, phrases, voices, onDialog, onAtPrompt }) {
  const isTouch = isByTouch();
  const offers = boxOffers[agent];

  const field = createPromptField({ agent, isTouch, onType: box.type });
  const { input } = field;
  const caret = () => input.selectionStart;
  /** Words pressed elsewhere on the page — a command an answer names, a phrase sent often — put where the cursor is. @param {string} words */
  const putAtCursor = (words) => field.put(withCommand(input.value, words, caret()));

  const commandMenu = createCommandMenu({
    load: async () => parseCommands(await askViewer('/api/commands', { session: box.session })),
    onPick: (name) => {
      const done = completeCommand(input.value, caret(), name);
      field.put({ text: done.text, at: done.caret });
    },
  });
  const phraseBar = createPhraseBar({ ...phrases, put: putAtCursor });
  const pictures = createAttachmentPicker({ add: box.attach, remove: box.detach });
  const paste = createPasteButton({
    holdPlace: box.holdPlace,
    onWords: (words) => field.put(withPasted(input.value, words, caret(), input.selectionEnd)),
    onPictures: box.attach,
    onRefused: (why) => box.say(why, 'error'),
  });
  /** @param {string} className @param {string} title @param {string} glyph @param {() => void} act @param {string} [label] */
  const button = (className, title, glyph, act, label = title) => {
    const made = h('button', { className, title, attrs: { type: 'button', 'aria-label': label } }, [icon(glyph)]);
    made.addEventListener('click', act);
    return made;
  };
  // the box emptied at a press — where a phone has no Ctrl+A; the pictures attached stay
  const clear = button('composer-clear', 'Clear the box', 'cross', () => field.put({ text: '', at: 0 }));
  // what comes to mind while the agent works is set aside rather than sent: in its queue it would break into the turn
  const setAside = button('icon-button composer-later', isTouch ? 'Set aside for later' : 'Set aside for later (Alt+Enter)', 'later', box.setAside, 'Set aside for later');
  const interrupt = button('composer-stop', 'Stop — press Esc in the session terminal', 'stop', () => void box.stop(), 'Stop');
  const sendNow = button('composer-send-now', isTouch ? 'Send immediately' : 'Send immediately (Ctrl+Enter)', 'forward', () => box.send({ now: true }), 'Send immediately');
  const send = createSendButton({ title: isTouch ? 'Send' : 'Send (Enter)' });
  // the terminal's own box, not this one: in the menu over the session
  const clearCli = button('icon-button head-clear-cli', 'Clear CLI input', 'eraser', box.clearTerminal);
  const voice = offers.hasVoice ? voices.attach(box.session) : undefined;
  voice?.onSnapshot((picture) => void box.attach([picture]));

  const upload = createUploadPill({ cancel: box.cancelUpload });
  // the text the whole width of the box, a row of its buttons under it: what goes into it at the row's start, what is done
  // with it at its end, the phrases sent most between them
  const tools = h('div', { className: 'composer-tools' }, [pictures.button, paste.element, ...(voice ? [voice.button] : []), clear]);
  const actions = h('div', { className: 'composer-actions' }, [setAside, interrupt, sendNow, send.element]);
  const bar = h('div', { className: 'composer-bar' }, [tools, phraseBar.element, upload.element, actions]);
  const form = h('form', { className: 'composer-box' }, [commandMenu.element, field.fold, pictures.list, input, bar]);

  const dialogCard = createDialogCard({ session: box.session, asker: askerNames[agent], answer: box.answerDialog });
  const sideAnswer = createSideAnswerCard({ askAgain: box.askAgain, close: box.closeSideQuestion });
  const queued = offers.queue && createQueuedList(offers.queue, { sendNow: box.sendQueue, takeBack: box.takeBackQueue });
  const later = createLaterList({ intoBox: box.takeLater, send: box.sendLater, remove: box.dropLater });
  const waiting = createWaitingList({ sendAgain: box.sendWaitingAgain, takeBack: box.takeWaiting });
  const resume = createResumeCard({ agent, reopen: box.reopen, resumeIn: box.resumeIn });
  const hint = h('div', { className: 'composer-hint' });
  const keptDraft = h('div', { className: 'composer-kept-draft', attrs: { role: 'status' } });
  const status = h('div', { className: 'composer-status', attrs: { role: 'status' } });
  // a prompt the terminal took cut short goes again through a file: the agent reads it whole from there
  const throughFile = h('button', {
    className: 'composer-through-file',
    text: 'Send through a file',
    title: 'The viewer puts the prompt in a file and types the agent only a line to read it there',
    attrs: { type: 'button', hidden: '' },
  });
  throughFile.addEventListener('click', () => box.send({ throughFile: true }));
  const footer = h('div', { className: 'composer-footer' }, [hint, h('div', { className: 'composer-said' }, [status, throughFile]), keptDraft]);
  const over = [dialogCard.element, sideAnswer.element, ...(queued ? [queued.element] : []), later.element, waiting.element, resume.element];
  const element = h('div', { className: 'composer' }, [...over, form, footer, pictures.input]);

  /** @param {import('../model/composer.js').ComposerView} view — what the box is to the terminal now */
  const showFor = (view) => {
    element.hidden = !view.shown;
    form.hidden = view.canReopen;
    resume.element.hidden = !view.canReopen;
    input.placeholder = view.placeholder;
    hint.textContent = view.hint;
    interrupt.hidden = !view.canInterrupt;
    sendNow.hidden = !(offers.hasSendNow && view.canInterrupt);
  };
  /** The viewer told of the terminal. @param {import('../model/composer.js').LiveState | undefined} live — none: it did not answer */
  const heard = (live) => {
    if (voice) {
      voice.button.disabled = live?.state !== 'live';
      voice.options.disabled = voice.button.disabled;
      if (live && live.state !== 'live') voice.stop();
    }
    const dialog = live?.state === 'live' ? live.dialog : undefined;
    // nobody tells what is asked now: the viewer does not answer, or herdr does not answer it
    if (live === undefined || live.state === 'no-herdr') dialogCard.shut();
    else dialogCard.show(dialog);
    keptDraft.textContent = keptDraftMessage(live, agent);
    if (dialog !== undefined) onDialog();
    onAtPrompt(isAtPrompt(live));
  };
  let isFocusDue = !isTouch;
  /** The first word of the viewer: the cursor goes to the box, if it can be written to. */
  const takeFocus = () => {
    const isWanted = isFocusDue && mayTakeCursor() && drawn?.terminal.view.enabled && !isOtherField(document.activeElement, input);
    isFocusDue = false;
    if (!isWanted) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  };

  /** What was drawn last. @type {import('../model/box-state.js').BoxState | undefined} */
  let drawn;
  /** @param {import('../model/box-state.js').BoxState} state */
  const draw = (state) => {
    const before = drawn;
    drawn = state;
    /** @param {...(keyof import('../model/box-state.js').Held)} names */
    const isNew = (...names) => names.some((name) => state[name] !== before?.[name]);
    const { can, terminal } = state;

    field.show(state);
    if (isNew('images', 'sending')) {
      const sent = field.isStanding() ? (state.sending?.images ?? []) : [];
      pictures.show([...sent, ...state.images], { isLocked: state.sending !== undefined });
    }
    if (isNew('reading', 'sending')) upload.show(state);
    if (isNew('sign')) send.show(state.sign);
    if (isNew('notice')) {
      status.textContent = state.notice?.text ?? '';
      status.dataset.tone = state.notice?.tone ?? 'ok';
    }
    if (isNew('sideQuestion', 'answered')) sideAnswer.show(state.sideQuestion, state.answered);
    if (isNew('waiting')) waiting.show(state.waiting);
    if (isNew('later')) later.show(state.later);
    if (isNew('terminal')) showFor(terminal.view);
    // the box as it is shown first is before any word of the viewer
    const isHeard = isNew('terminal') && before !== undefined;
    if (isHeard) heard(terminal.live);
    if (terminal.view.canReopen) resume.show(placeOf(), { isOpening: state.isReopening });
    queued?.show(state.queued, { canUse: can.drive });

    field.allow(can.type);
    clear.disabled = !can.type;
    clear.hidden = input.value === '';
    paste.element.disabled = !can.paste;
    pictures.button.disabled = !can.attach;
    setAside.disabled = !can.setAside;
    later.allowSend(can.sendLater);
    sideAnswer.allowAgain(can.drive);
    send.element.disabled = !can.send;
    sendNow.disabled = !can.send;
    interrupt.disabled = state.isStopping;
    clearCli.disabled = !can.drive;
    throughFile.hidden = !state.wasCut;
    throughFile.disabled = !can.send;
    if (isHeard) takeFocus();
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    box.send();
  });
  input.addEventListener('keydown', (event) => {
    // Esc in the box is the box's alone: the page around it — a note open beside it — closes nothing on it
    if (event.key === 'Escape') event.stopPropagation();
    // the commands offered take ↑, ↓, Enter, Tab and Esc while they show
    if (commandMenu.key(event)) return;
    if (isEditOfQueue(event)) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) box.takeBackQueue();
      return;
    }
    // Esc stops Claude — cancels what it asks — as it does in the terminal; held down, it was pressed for what it closed
    if (event.key === 'Escape' && !event.repeat && box.stop()) {
      event.preventDefault();
      return;
    }
    // Enter sends, Alt+Enter sets aside, Shift+Enter makes a new line. A phone's keyboard has no Shift+Enter: there Enter always
    // makes one and the button sends.
    const isNewLine = !event.altKey && (isTouch || event.shiftKey);
    if (event.key !== 'Enter' || isNewLine) return;
    const isMeant = isEnterMeant(event);
    // the rest of one held down is no new line either; one that ends a composed word is the input method's
    if (isMeant || event.repeat) event.preventDefault();
    if (!isMeant) return;
    // Ctrl+Enter sends now, past the queue, as in the terminal; with no queue it sends as Enter does
    if (event.altKey) box.setAside();
    else box.send({ now: event.ctrlKey || event.metaKey });
  });
  /** Shift+← in an empty box, as in Codex's terminal; with words in it the key selects them. @param {KeyboardEvent} event */
  const isEditOfQueue = (event) =>
    offers.queue?.givesBackLast === true && drawn !== undefined && drawn.queued.length > 0 && input.value === '' &&
    event.key === 'ArrowLeft' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing;

  /** Pictures pasted or dropped are attached like picked ones, unless the session takes no prompt. @param {readonly File[]} files */
  const attach = (files) => {
    if (drawn?.terminal.view.enabled) void box.attach(files);
  };
  // Ctrl+V with a picture works anywhere on the page, not only in the box; another field (the session search) keeps its
  // ordinary paste
  /** @param {ClipboardEvent} event */
  const onPaste = (event) => {
    const target = event.target;
    if ((target instanceof Element && isOtherField(target, input)) || !drawn?.terminal.view.enabled) return;
    const files = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith('image/'));
    if (files.length === 0) return;
    event.preventDefault();
    attach(files);
    if (!isTouch) input.focus();
  };
  document.addEventListener('paste', onPaste);
  form.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  form.addEventListener('drop', (event) => {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length === 0) return;
    event.preventDefault();
    attach(files);
  });

  // the commands are offered as a slash is typed, and go as the caret leaves the command's name, or the cursor the box
  const offerCommands = () => commandMenu.update(input.value, caret());
  input.addEventListener('input', offerCommands);
  input.addEventListener('click', offerCommands);
  input.addEventListener('keyup', (event) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) offerCommands();
  });
  input.addEventListener('blur', () => commandMenu.hide());

  const putAway = box.show(agent, draw);
  return {
    element,
    /** For the page's menu: the terminal's own box cleared; the options of voice and meetings, none for a session without. */
    clearCli,
    voiceOptions: voice?.options,
    /**
     * A point of an answer the reader pressed (point-replies.js), after what the box holds, for the answer to be written
     * under it.
     * @param {string} point
     */
    answerPoint(point) {
      const text = withPoint(input.value, point);
      field.put({ text, at: text.length });
      input.scrollTop = input.scrollHeight;
    },
    /** A command an answer names, pressed (command-mentions.js). @param {string} command */
    putCommand: putAtCursor,
    /** Whether a prompt is half written in the box, or has its pictures already. */
    isBegun: () => drawn !== undefined && (drawn.text.trim() !== '' || drawn.images.length > 0 || drawn.reading !== undefined),
    /** What the box holds stays with it, whatever is on its way goes on: the session is shown again by another view. */
    dispose() {
      putAway();
      document.removeEventListener('paste', onPaste);
      voice?.detach();
      pictures.dispose();
      paste.dispose();
      phraseBar.dispose();
    },
  };
}
