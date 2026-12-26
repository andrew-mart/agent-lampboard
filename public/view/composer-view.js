// @ts-check
// Prompt box under the feed: the prompt goes to the session terminal via herdr (server: /api/send, /api/interrupt).
// "/btw …" asks aside, as in the terminal (/api/btw): the answer shows above the box and never joins the feed. A choice
// Claude Code waits for — its AskUserQuestion dialog — shows above the box too, and is answered from there (/api/dialog).
// A command typed — a slash first — has the session's commands and skills offered over the box (command-menu.js).
import { pollWhileShown } from './polling.js';
import { askerNames, btwMessage, clearInputMessage, parseClearInput, composerState, messagePlaceholder, outcomeMessage, parseBtwReply, parseTakeBack, takeBackMessage, parseHeldCut, parseLiveState, parseOutcome, parseStopOutcome, promptCutMessage, promptForBox, sideQuestionOf, stopMessage, withCommand, withPasted, withPoint } from '../model/composer.js';
import { parseDialogReply } from '../model/dialog.js';
import { parseNewTab } from '../model/herdr.js';
import { defaultStallTimeoutMs, parseUploadReply, uploadImages, uploadProgressText } from '../model/image-upload.js';
import { isRecord, text as textOf } from '../model/narrow.js';
import { createPhraseCount } from '../model/phrases.js';
import { answerBlocks, sideAnswerMarkdown } from '../model/side-answer.js';
import { completeCommand, parseCommands } from '../model/command-suggest.js';
import { createAttachmentPicker } from './attachment-picker.js';
import { createAttachmentStore } from './attachment-store.js';
import { createSendingStore } from './sending-store.js';
import { createPhraseBar } from './phrase-bar.js';
import { createCommandMenu } from './command-menu.js';
import { createDialogCard } from './dialog-card.js';
import { h } from './dom.js';
import { createVoiceDock } from './voice.js';
import { icon } from './icons.js';
import { createLaterStore } from './later-store.js';
import { createLaterList } from './later-view.js';
import { renderMarkdown } from './markdown.js';
import { browserLocks, browserStorage, createOutbox } from './outbox.js';

/** How often to check whether the session is running and busy — and at once whenever told something changed (pokeLive). */
const liveRefreshMs = 15_000;
/** How long the session's state is waited for: a request the link lost — a phone's app put away and brought back — is
 * given up then, the box going on as out of the viewer's reach, not shut while it hangs. */
const liveAnswerMs = 10_000;
/** A side question's answer whose request was lost is asked for again this long after, at most this many times: a viewer
 * restarting takes a few seconds, a network a while longer. */
const askAgainMs = 3000;
const askAgainTimes = 40;
/** A box taller than this — about three lines — can be folded to it, px. */
const foldedHeightPx = 80;
/** After an answer to Claude Code's dialog the terminal redraws: the next question, or the box again. */
const redrawMs = 400;
/** How long the success notice stays visible. */
const noticeMs = 4000;

/** @type {import('../model/composer.js').ComposerView} */
/**
 * The viewer out of reach — or answering as the page does not know: the box takes a prompt all the same, and one sent
 * waits in the browser, to go once the viewer answers (outbox.js).
 */
const outOfReach = { shown: true, enabled: true, canInterrupt: false, canReopen: false, placeholder: 'The viewer is out of reach — what you send waits here and goes once it is back', hint: 'Prompts sent now wait in this browser and go to the session in the order sent, once the viewer answers.' };

/**
 * What the clipboard holds, as the browser hands it to the page: its words, and the pictures in it — or its words
 * alone, where the browser hands over no more.
 * @returns {Promise<{ words: string | undefined, pictures: File[] }>} — refused where the browser keeps it from the page
 */
async function readClipboard() {
  const clipboard = navigator.clipboard;
  if (typeof clipboard.read !== 'function') return { words: await clipboard.readText(), pictures: [] };
  /** @type {File[]} */
  const pictures = [];
  /** @type {string | undefined} */
  let words;
  for (const item of await clipboard.read()) {
    const picture = item.types.find((type) => type.startsWith('image/'));
    if (picture !== undefined) pictures.push(new File([await item.getType(picture)], `pasted.${picture.slice('image/'.length)}`, { type: picture }));
    else if (words === undefined && item.types.includes('text/plain')) words = await (await item.getType('text/plain')).text();
  }
  return { words, pictures };
}

/**
 * The page as the paste button is pressed: whether the browser counts the press a user's, the page's focus, whether it
 * shows, whether it runs from the Home Screen, and how long since it loaded and since it came on screen.
 * @param {number} onScreenSince — when it came on screen last (performance.now)
 */
function pageAsPressed(onScreenSince) {
  const now = performance.now();
  const activation = 'userActivation' in navigator ? { active: navigator.userActivation.isActive, ever: navigator.userActivation.hasBeenActive } : undefined;
  const homeScreen = matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true);
  return { at: now, activation, focus: document.hasFocus(), visible: document.visibilityState, homeScreen, ageMs: Math.round(now), shownMs: Math.round(now - onScreenSince) };
}

/**
 * A clipboard the browser kept from the page, written down by the viewer (/api/diagnostics): what the browser said,
 * how long after the press — at once: no Paste bubble asked; later: the bubble shown and let go of — and the page as it
 * was pressed; never what the clipboard holds. Safari refuses it on some page loads and not on others, and only the
 * device sees why.
 * @param {unknown} error — the refusal
 * @param {ReturnType<typeof pageAsPressed>} pressed
 */
function tellClipboardRefused(error, pressed) {
  const { at, ...page } = pressed;
  const refused = isRecord(error) ? textOf(error.name) : undefined;
  const message = isRecord(error) ? textOf(error.message) : undefined;
  const clipboard = { refused: refused ?? String(error), message, reading: typeof navigator.clipboard.read === 'function' ? 'read' : 'readText', afterMs: Math.round(performance.now() - at), ...page };
  void fetch('/api/diagnostics', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Viewer': '1' }, body: JSON.stringify({ clipboard }), keepalive: true }).catch(() => undefined);
}

/** No phrases at hand: the row stays off. */
const noPhrases = { count: createPhraseCount(async () => []), shown: () => false, watch: () => () => undefined };

/**
 * @typedef {{ workspace: string, tab: string | undefined, runningNow: { id: string, title: string, agent: import('../model/composer.js').Agent } | undefined }} Ran — where
 *   a session ran in herdr: its workspace, its tab's name — when it had one; runningNow: the conversation its tab went
 *   on with — /clear, /new or /resume typed there — while it runs, and whose it is
 * @typedef {{ kind: 'outcome', outcome: import('../model/composer.js').SendOutcome } | { kind: 'missing-uploads', missing: readonly string[] } | { kind: 'refused', message: string } | { kind: 'unreachable' }} SendReply
 *   — the viewer's reply to a prompt sent: how the terminal took it; uploaded images it no longer has (409); refused
 *   (4xx); none, or a 5xx
 */

/** How long the send button shows its tick once the terminal took a prompt. */
const sentMs = 1600;

/**
 * @param {string} sessionId
 * @param {{ agent: import('../model/composer.js').Agent, focusBox: 'when-ready' | 'no', voices?: ReturnType<typeof createVoiceDock>, placeOf: () => Ran | undefined, asides: import('./aside-store.js').AsideStore, attached?: import('./attachment-store.js').AttachmentStore, onTheWay?: import('./sending-store.js').SendingStore, onSent: (text: string) => void, phrases?: { count: import('../model/phrases.js').PhraseCount, shown: () => boolean, watch: (listener: () => void) => () => void }, onDialog: () => void, onAtPrompt?: (at: boolean) => void, onSideOpened?: (side: string) => void }} options —
 *   agent: whose session; focusBox when-ready: the user opened the session, so the box takes the focus once the session can be written to; no:
 *   following the active session switched to it. placeOf: where the session ran in herdr, if known. asides:
 *   the side questions and answers of the page's sessions — one outlives the box it was asked in. attached: the images
 *   attached in the page's sessions' boxes — they outlive the box, as its text does; none given: this box's own. onTheWay:
 *   the prompts the page's boxes sent, on their way — a box made again shows its session's going, and how it went; none
 *   given: this box's own. onSent: a prompt the
 *   session's terminal took — the feed shows it until Claude Code writes it down. phrases: the phrases sent most, in a
 *   row over the box (phrase-bar.js). onDialog: the terminal shows a dialog —
 *   a slash command sent may have opened it, /mcp, and it is written down only once the dialog does something, if ever;
 *   onAtPrompt: whether the agent is at its prompt now — idle and asking nothing, or closed — told as its state comes
 * @returns {{ element: HTMLElement, clearCli: HTMLButtonElement, voiceOptions: HTMLButtonElement | undefined, openClaudeModels: () => Promise<boolean>, say: (message: string, tone: 'ok' | 'error') => void, fill: (text: string) => void, answerPoint: (point: string) => void, putCommand: (command: string) => void, stop: () => boolean, sendQueue: () => void, takeBackQueue: () => void, pokeLive: () => void, dispose: () => void }} — stop: Claude stopped if it was working;
 *   takeBackQueue: what waits in the agent's queue back into the box; clearCli, voiceOptions: buttons for the page's
 *   menu — the options of voice and meetings, none for a session without voice
 */
export function createComposer(sessionId, { agent, focusBox, voices, placeOf, asides, attached = createAttachmentStore(), onTheWay = createSendingStore(), onSent, phrases = noPhrases, onDialog, onAtPrompt = () => undefined, onSideOpened = () => undefined }) {
  /** @type {import('../model/composer.js').Keyboard} */
  const keyboard = matchMedia('(pointer: coarse)').matches ? 'touch' : 'physical';
  const draftKey = `viewer.draft.${sessionId}`;
  // two lines at least: room for what is typed
  const input = h('textarea', { className: 'composer-input', attrs: { rows: '2', 'aria-label': 'Prompt for Claude' } });
  input.value = readDraft(draftKey);
  // before the viewer tells the session's state the box takes typing: sending alone waits for that word
  input.placeholder = messagePlaceholder(agent);
  const interrupt = h('button', { className: 'composer-stop', title: 'Stop — press Esc in the session terminal', attrs: { type: 'button', hidden: '', 'aria-label': 'Stop' } }, [icon('stop')]);
  // while agy works, Enter queues — this sends the box's prompt immediately into its active turn (alt+m in its terminal)
  const sendNowButton = h('button', { className: 'composer-send-now', title: keyboard === 'touch' ? 'Send immediately' : 'Send immediately (Ctrl+Enter)', attrs: { type: 'button', hidden: '', 'aria-label': 'Send immediately' } }, [icon('forward')]);
  const sendTitle = keyboard === 'touch' ? 'Send' : 'Send (Enter)';
  const send = h('button', { className: 'composer-send', title: sendTitle, attrs: { type: 'submit', 'aria-label': 'Send' } }, [icon('send')]);
  // what comes to mind while the agent works is set aside rather than sent: in its queue it would break into the turn
  const setAsideButton = h('button', { className: 'icon-button composer-later', title: keyboard === 'touch' ? 'Set aside for later' : 'Set aside for later (Alt+Enter)', attrs: { type: 'button', 'aria-label': 'Set aside for later' } }, [icon('later')]);
  const hint = h('div', { className: 'composer-hint' });
  // a session that is not running is opened again in herdr — where it ran — and the box comes to life when it starts
  const reopen = h('button', { className: 'composer-reopen', attrs: { type: 'button' } });
  // one whose tab went on with another conversation goes back to it there too: /resume typed into that one
  const resumeHere = h('button', { className: 'composer-resume-here', text: 'Resume here', title: "Back to this conversation in its tab: /resume typed into the one it runs now, which stays in the tab's history", attrs: { type: 'button', hidden: '' } });
  const resumeWhere = h('span', { className: 'composer-resume-where' });
  // in the box's place while the session is not running: where it ran, and the buttons that open it there again
  const resume = h('div', { className: 'composer-resume', attrs: { hidden: '' } }, [h('div', { className: 'composer-resume-text' }, [h('span', { className: 'composer-resume-state', text: 'Not running' }), resumeWhere]), h('div', { className: 'composer-resume-actions' }, [resumeHere, reopen])]);
  /** What the card shows, to draw it again only when that changes: it is looked at every few seconds. */
  let ranShown = '';
  const status = h('div', { className: 'composer-status', attrs: { role: 'status' } });
  // a prompt the terminal took cut short, back in the box, goes again through a file: the agent reads it whole from there
  const throughFile = h('button', { className: 'composer-through-file', text: 'Send through a file', title: 'The viewer puts the prompt in a file and types the agent only a line to read it there', attrs: { type: 'button', hidden: '' } });
  let enabled = false;
  /** The viewer answers: a prompt goes now — else it waits in the browser, and images cannot go at all. */
  let reachable = false;
  let sending = false;
  /** The box let go of — another session shown: a prompt it sent may still go, its reply told to no one here. */
  let disposed = false;
  /** The session's side question is being answered: the box waits. */
  let asking = false;
  /** Claude works: a prompt waits in Claude Code's queue, unless sent now. */
  let busy = false;
  // A phone's keyboard would cover the feed: there the box waits for a tap.
  let focusPending = focusBox === 'when-ready' && keyboard === 'physical';
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let noticeTimer;
  /** The tick on the send button, put away after a moment. @type {ReturnType<typeof setTimeout> | undefined} */
  let sentTimer;
  /** Active chunked image upload, cancelled by Cancel or on dispose. @type {AbortController | undefined} */
  let uploadController;
  // the images going, in the box's row of buttons in the phrases' place — the box keeps its height: a pill that fills as
  // they go, what it says over the fill
  const uploadLabel = h('span', { className: 'composer-upload-label' });
  const uploadCancel = h('button', { className: 'composer-upload-cancel', title: 'Cancel the upload', attrs: { type: 'button', 'aria-label': 'Cancel the upload' } }, [icon('cross')]);
  const uploadBar = h('progress', { className: 'composer-upload-bar', attrs: { max: '100', value: '0' } });
  const uploadBox = h('div', { className: 'composer-upload', title: 'Uploading the images', attrs: { hidden: '', role: 'status', 'aria-live': 'polite' } }, [uploadBar, icon('upload'), uploadLabel, uploadCancel]);
  uploadCancel.addEventListener('click', () => uploadController?.abort());
  /** @param {{ label: string, percent: number, cancellable: boolean } | undefined} state */
  const showUploadBox = (state) => {
    uploadBox.hidden = state === undefined;
    if (state === undefined) return;
    uploadLabel.textContent = state.label;
    uploadBar.value = state.percent;
    uploadCancel.hidden = !state.cancellable;
  };
  const attachments = createAttachmentPicker({
    kept: { images: attached.get(sessionId), keep: (images) => attached.set(sessionId, images) },
    onChange: () => refreshButtons(),
    onError: (message) => say(message, 'error'),
    onPrepare: (state) => {
      if (sending) return;
      if (state === undefined) showUploadBox(undefined);
      else showUploadBox({ label: `Preparing ${state.done} of ${state.total}`, percent: Math.round((state.done / state.total) * 100), cancellable: false });
    },
  });
  // a box taller than a few lines folds to them: a long text pasted in need not cover the conversation
  const fold = h('button', { className: 'icon-button composer-fold', attrs: { type: 'button', hidden: '' } });
  let folded = false;
  // the session's commands and skills, asked of the viewer each time the list opens
  const commandMenu = createCommandMenu({
    load: () =>
      fetch(`/api/commands?session=${encodeURIComponent(sessionId)}`)
        .then((response) => (response.ok ? response.json() : undefined))
        .then(parseCommands, () => []),
    onPick: (name) => {
      const done = completeCommand(input.value, input.selectionStart ?? input.value.length, name);
      input.value = done.text;
      input.setSelectionRange(done.caret, done.caret);
      writeDraft(draftKey, input.value);
      fit();
      refreshButtons();
      input.focus();
    },
  });
  /**
   * Words pressed elsewhere on the page — a command an answer names, a phrase sent often — into the box where its cursor
   * is, the box focused after them.
   * @param {string} words
   */
  const putAtCursor = (words) => setBox(withCommand(input.value, words, input.selectionStart ?? input.value.length));
  /**
   * The box as it is to be, its cursor where told, the box focused there.
   * @param {{ text: string, at: number }} put
   */
  const setBox = (put) => {
    input.value = put.text;
    writeDraft(draftKey, input.value);
    fit();
    refreshButtons();
    input.focus();
    input.setSelectionRange(put.at, put.at);
  };
  // what the clipboard holds, pressed in — as Ctrl+V does, where there is no Ctrl+V: its words in place of what is
  // selected in the box, a picture attached. A clipboard the browser keeps from the page is told of, and the way past:
  // Safari hands it over only once Paste is tapped in the bubble it shows by the button, a tap elsewhere refuses it;
  // the box itself takes a paste — held with a finger, or Ctrl+V — words and pictures alike
  const paste = h('button', { className: 'composer-paste', title: 'Paste from the clipboard', attrs: { type: 'button', 'aria-label': 'Paste from the clipboard' } }, [icon('paste')]);
  // pressing it leaves the box's selection where it is
  paste.addEventListener('mousedown', (event) => event.preventDefault());
  paste.addEventListener('click', () => {
    const pressed = pageAsPressed(onScreenSince);
    void readClipboard().then(
      async ({ words, pictures }) => {
        if (pictures.length > 0) await attachments.add(pictures);
        if (words !== undefined) setBox(withPasted(input.value, words, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length));
        if (pictures.length === 0 && words === undefined) say('The clipboard holds nothing to paste.', 'error');
      },
      (error) => {
        say('The browser kept the clipboard from the page — tap Paste if it asks, or paste in the box itself: hold a finger in it, or Ctrl+V.', 'error');
        tellClipboardRefused(error, pressed);
      },
    );
  });
  /** When the page last came on screen — back from another app, the clipboard copied there. */
  let onScreenSince = performance.now();
  const onShown = () => {
    if (document.visibilityState === 'visible') onScreenSince = performance.now();
  };
  document.addEventListener('visibilitychange', onShown);
  // the phrases sent most, over the box: one pressed goes into it
  const phraseBar = createPhraseBar({ ...phrases, put: putAtCursor });
  // the box emptied at a press, its draft with it — where a phone has no Ctrl+A; the images attached stay
  const clear = h('button', { className: 'composer-clear', title: 'Clear the box', attrs: { type: 'button', 'aria-label': 'Clear the box' } }, [icon('cross')]);
  clear.addEventListener('click', () => setBox({ text: '', at: 0 }));
  // The session menu acts on the terminal only. Keep the page's draft and attachments intact.
  const clearCli = h('button', { className: 'icon-button head-clear-cli', title: 'Clear CLI input', attrs: { type: 'button', 'aria-label': 'Clear CLI input', disabled: '' } }, [icon('eraser')]);
  clearCli.addEventListener('click', () => {
    if (disposed || clearCli.disabled) return;
    sending = true;
    refreshButtons();
    say('Clearing CLI input…', 'busy');
    void post('/api/input/clear', {}).then((json) => {
      sending = false;
      if (disposed) return;
      const result = parseClearInput(json);
      say(result === undefined ? 'Could not confirm the result. Check the terminal.' : clearInputMessage(result), result?.ok ? 'ok' : 'error');
      refreshButtons();
    });
  });
  // the text the whole width of the box, a row of its buttons under it: attach, paste and — on a phone — clear at its
  // start, setting aside, stop and send at its end, the phrases sent most between them
  const dock = agent === 'codex' ? voices ?? createVoiceDock() : undefined;
  const voice = dock?.attach(sessionId);
  voice?.onSnapshot(file => { void attachments.add([file]).catch(()=>say('Could not attach the screen.','error')); });
  const tools = h('div', { className: 'composer-tools' }, [attachments.button, paste, ...(voice ? [voice.button] : []), clear]);
  const bar = h('div', { className: 'composer-bar' }, [tools, phraseBar.element, uploadBox, h('div', { className: 'composer-actions' }, [setAsideButton, interrupt, sendNowButton, send])]);
  const form = h('form', { className: 'composer-box' }, [commandMenu.element, fold, attachments.list, input, bar]);
  const aside = h('section', { className: 'side-answer', attrs: { hidden: '', 'aria-label': 'Side question', 'aria-live': 'polite' } });
  const closeAside = h('button', { className: 'icon-button side-answer-close', title: 'Close', attrs: { type: 'button', 'aria-label': 'Close' } }, [icon('cross')]);
  closeAside.addEventListener('click', () => asides.set(sessionId, undefined));
  const earlierAnswer = h('button', { className: 'icon-button side-answer-earlier', title: 'Earlier side answer', attrs: { type: 'button', 'aria-label': 'Earlier side answer' } }, [icon('chevron')]);
  const laterAnswer = h('button', { className: 'icon-button side-answer-later', title: 'Later side answer', attrs: { type: 'button', 'aria-label': 'Later side answer' } }, [icon('chevron')]);
  /** The session's side question as it stands: answering, answered, or none — closed. */
  /** @type {import('./aside-store.js').Aside | undefined} */
  let current;
  /** Which of the side answers shows, leafed to: none, the latest — the one being answered, if any. */
  /** @type {number | undefined} */
  let leaf;
  /** Which one shows now, of those to leaf through. */
  let shownAt = 0;
  const dialogCard = createDialogCard({
    asker: askerNames[agent],
    answer: async (steps, shown) => {
      const reply = parseDialogReply(await post('/api/dialog', { steps, shown }));
      // the rewind's confirmation answered: the message it put back comes into this box, as a rewind from the page's does
      if (reply.ok && reply.prompt !== undefined) fill(reply.prompt);
      setTimeout(() => void refreshLive(), redrawMs);
      return reply;
    },
  });
  // what Codex or agy queued to send next — Claude Code's queue shows in the feed
  const queuedAgent = agent === 'agy' ? 'agy' : 'Codex';
  const queuedList = h('ul', { className: 'composer-queued-items' });
  /** @type {readonly string[]} */
  let shownQueue = [];
  const queued = h('section', { className: 'composer-queued', attrs: { hidden: '', 'aria-label': 'Queued' } }, [h('div', { className: 'composer-queued-note', text: `${queuedAgent} sends these next, once its turn is over.` }), queuedList]);
  /**
   * Queued messages sent now into the turn under way: the session's queue sent with nothing in the box — Codex takes
   * back the one it queued last (shift+←); agy flushes its queued messages immediately (alt+m).
   */
  const sendQueuedNow = () => {
    if (!enabled || sending || asking || !reachable) return;
    sending = true;
    refreshButtons();
    say('', 'ok');
    showSending('sending');
    void post('/api/send', { text: '', images: [], id: newPromptId(), now: true }).then((json) => {
      sending = false;
      tellSent(parseOutcome(json));
      refreshButtons();
      void refreshLive();
    });
  };
  /**
   * What waits in the agent's queue taken back out of its terminal into this box, before what it holds — to be changed
   * there, or dropped (server/composer.js: takeBackQueue); not taken — why, under the box.
   */
  const takeBackQueue = () => {
    const lastQueued = shownQueue.at(-1);
    if (!enabled || sending || asking || !reachable || disposed || (agent === 'codex' && lastQueued === undefined)) return;
    sending = true;
    refreshButtons();
    const request = agent === 'codex' && lastQueued !== undefined ? { shown: lastQueued } : {};
    void post('/api/queue/back', request).then((json) => {
      sending = false;
      const outcome = parseTakeBack(json);
      if (outcome?.ok === true) {
        if (agent === 'codex') showQueued([]);
        say('', 'ok');
        fill(outcome.text);
      } else say(outcome === undefined ? 'The viewer server did not answer.' : takeBackMessage(outcome, agent), 'error');
      refreshButtons();
      void refreshLive();
    });
  };
  /** @param {readonly string[]} items */
  const showQueued = (items) => {
    // Keep the focused button and any text selection through unrelated live updates.
    if (items.length === shownQueue.length && items.every((item, index) => item === shownQueue[index])) return;
    shownQueue = items;
    queued.hidden = items.length === 0;
    queuedList.replaceChildren(
      ...items.map((item, at) => {
        const words = h('span', { className: 'composer-queued-text', text: item });
        if (at !== items.length - 1) return h('li', {}, [words]);
        const title = agent === 'agy' ? 'Send immediately into agy’s current turn' : 'Into Codex’s turn under way, not waiting for it to end';
        const now = h('button', { className: 'composer-queued-now', text: 'Send now', attrs: { type: 'button', title } });
        now.addEventListener('click', sendQueuedNow);
        const editTitle = agent === 'codex' ? 'Edit the last queued message (Shift+← in an empty box)' : 'Back into this box, to change or drop: agy takes its queue back from its terminal (↑ there)';
        const back = h('button', { className: 'composer-queued-edit', text: 'Edit', attrs: { type: 'button', title: editTitle } });
        back.addEventListener('click', takeBackQueue);
        return h('li', {}, [words, back, now]);
      }),
    );
  };
  /** Words back into the box to be edited, after what the box holds. @param {string} words */
  const putIntoBox = (words) => {
    input.value = input.value.trim() === '' ? words : `${input.value.trimEnd()}\n\n${words}`;
    writeDraft(draftKey, input.value);
    fit();
    refreshButtons();
    if (keyboard === 'physical') input.focus();
  };
  const laterList = createLaterList({
    intoBox: (prompt) => {
      later.remove(prompt.id);
      putIntoBox(prompt.text);
    },
    // sent as the box sends it, from the box — an empty one: words written meanwhile are neither sent with it nor lost.
    // Should the terminal not take it, it stays in the box
    send: (prompt) => {
      if (input.value.trim() !== '' || attachments.images().length > 0) return;
      input.value = prompt.text;
      writeDraft(draftKey, input.value);
      later.remove(prompt.id);
      fit();
      refreshButtons();
      submitPrompt('queued', 'typed');
    },
    remove: (prompt) => later.remove(prompt.id),
  });
  const later = createLaterStore(sessionId, (prompts) => laterList.show(prompts));
  // the prompts sent out of the viewer's reach — or whose reply did not come — waiting to go, over the box: each to send
  // again once refused, or to take back into the box
  const waitingList = h('ul', { className: 'composer-waiting-items' });
  const waitingBox = h('section', { className: 'composer-waiting', attrs: { hidden: '', 'aria-label': 'Waiting to be sent' } }, [waitingList]);
  /** The waiting rows as drawn: they are read again at each look, and drawn again only when they changed. */
  let waitingShown = '';
  /** @param {readonly import('./outbox.js').Waiting[]} waiting */
  const showWaiting = (waiting) => {
    const look = JSON.stringify(waiting);
    if (look === waitingShown) return;
    waitingShown = look;
    waitingBox.hidden = waiting.length === 0;
    waitingList.replaceChildren(
      ...waiting.map((one) => {
        const again = h('button', { className: 'composer-waiting-again', text: 'Send again', attrs: { type: 'button' } });
        again.hidden = one.refused === undefined;
        again.addEventListener('click', () => void outbox.sendAgain(one.id));
        const back = h('button', { className: 'composer-waiting-back', text: 'Back to the box', title: 'Take it back into the box: it is not sent', attrs: { type: 'button' } });
        back.addEventListener('click', () => {
          const words = outbox.takeBack(one.id);
          if (words !== undefined) putIntoBox(words);
        });
        const state = one.refused === undefined ? 'Waits for the viewer' : one.refused;
        return h('li', { className: `composer-waiting-row${one.refused === undefined ? '' : ' refused'}` }, [h('span', { className: 'composer-waiting-text', text: one.text }), h('span', { className: 'composer-waiting-state', text: state }), again, back]);
      }),
    );
  };
  const outbox = createOutbox(sessionId, {
    storage: browserStorage,
    locks: browserLocks(),
    // under the id it waited with: one that reached the viewer before, its reply lost, is typed once
    send: async ({ id, text }) => {
      const outcome = parseOutcome(await post('/api/send', { text, images: [], id }));
      if (outcome?.ok === true) {
        onSent(text);
        void phraseBar.refresh();
        say('The prompt that waited went to the terminal.', 'ok');
      }
      return outcome;
    },
    onChange: showWaiting,
  });
  showWaiting(outbox.waiting());
  /**
   * The box's prompt kept to go once the viewer answers — kept before the box lets it go — the box free again.
   * @param {string} id @param {string} words @param {string} why
   */
  const waitToSend = (id, words, why) => {
    outbox.add(id, words);
    input.value = '';
    writeDraft(draftKey, '');
    fit();
    say(why, 'busy');
    refreshButtons();
  };
  const element = h('div', { className: 'composer' }, [dialogCard.element, aside, queued, laterList.element, waitingBox, resume, ...(dock && !voices ? [dock.element] : []), form, h('div', { className: 'composer-footer' }, [hint, h('div', { className: 'composer-said' }, [status, throughFile])]), attachments.input]);

  const fit = () => {
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`;
    showFold();
  };
  /** The fold button for a box taller than a few lines; a box that is not, unfolded. */
  const showFold = () => {
    const tall = input.scrollHeight > foldedHeightPx;
    if (!tall) folded = false;
    fold.hidden = !tall;
    form.classList.toggle('folded', folded);
    fold.title = folded ? 'Unfold the box' : 'Fold the box to a few lines, to read the conversation';
    fold.setAttribute('aria-label', fold.title);
    fold.replaceChildren(icon(folded ? 'unfold' : 'fold'));
  };
  const refreshButtons = () => {
    const busySending = sending || attachments.preparing();
    clearCli.disabled = !enabled || !reachable || sending || asking;
    for (const button of queuedList.querySelectorAll('button')) button.disabled = !enabled || sending || asking || !reachable;
    send.disabled = !enabled || busySending || asking || (input.value.trim() === '' && attachments.images().length === 0);
    sendNowButton.disabled = send.disabled || !reachable;
    throughFile.disabled = send.disabled;
    // setting aside and images need the viewer: out of its reach the box only sends, to wait
    setAsideButton.disabled = !enabled || !reachable || input.value.trim() === '';
    laterList.allowSend(enabled && reachable && !busySending && input.value.trim() === '' && attachments.images().length === 0);
    // shut once the viewer tells the session takes no prompt now — asking something, closed — not before it tells
    const shut = reachable && !enabled;
    input.disabled = shut;
    attachments.button.disabled = !enabled || !reachable || sending;
    paste.disabled = shut || sending;
    clear.disabled = shut;
    // nothing in the box, nothing to clear
    clear.hidden = input.value === '';
  };
  const say = (/** @type {string} */ message, /** @type {'ok' | 'busy' | 'error'} */ tone) => {
    clearTimeout(noticeTimer);
    status.textContent = message;
    status.dataset.tone = tone;
    if (tone === 'ok') noticeTimer = setTimeout(() => (status.textContent = ''), noticeMs);
  };
  /**
   * How a prompt goes, told by the send button in place of words taking a line under the box: a ring spinning in place
   * of its arrow while it goes; a tick for a moment once the terminal took it; its arrow again after. Said on hover.
   * @param {'arrow' | 'sending' | 'sent'} state
   */
  const showSending = (state) => {
    clearTimeout(sentTimer);
    if (state === 'arrow') send.removeAttribute('data-state');
    else send.dataset.state = state;
    send.replaceChildren(state === 'sending' ? h('span', { className: 'send-spinner', attrs: { 'aria-hidden': 'true' } }) : icon(state === 'sent' ? 'check' : 'send'));
    const said = state === 'sending' ? 'Sending to the terminal…' : state === 'sent' ? 'Sent to the terminal' : undefined;
    send.title = said ?? sendTitle;
    send.setAttribute('aria-label', said ?? 'Send');
    if (state === 'sent') sentTimer = setTimeout(() => showSending('arrow'), sentMs);
  };
  /**
   * How the terminal took what was sent: a tick on the send button — or, not taken, why under the box.
   * @param {ReturnType<typeof parseOutcome>} outcome — none when the viewer did not answer
   */
  const tellSent = (outcome) => {
    if (outcome?.ok === true) {
      say('', 'ok');
      showSending('sent');
      return;
    }
    showSending('arrow');
    say(outcome === undefined ? 'The viewer server did not answer.' : outcomeMessage(outcome), 'error');
  };
  /**
   * A prompt the terminal took: the feed told — it shows the prompt as sent until the agent writes it down — and a tick
   * on the send button.
   * @param {{ shown: string | undefined }} taken — what the feed shows: none for an empty box sent
   */
  const tellTaken = ({ shown }) => {
    if (shown !== undefined) onSent(shown);
    void phraseBar.refresh();
    say('', 'ok');
    showSending('sent');
  };
  /** The prompt the viewer held whole that this box took last: one held still, as the reply came, is not taken again. */
  let cutTaken = '';
  /**
   * The prompt Claude Code got cut short — the viewer stopped Claude on it and holds it whole: said so, put back into
   * the box, the viewer told so — no other page puts it back.
   * @param {{ text: string, cut: import('../model/composer.js').PromptCut } | undefined} held
   */
  const takeCut = (held) => {
    if (held === undefined || held.text === cutTaken) return;
    cutTaken = held.text;
    say(promptCutMessage(held.cut, agent), 'error');
    fill(held.text);
    throughFile.hidden = false;
    void post('/api/cut-taken', {});
  };
  let liveSeq = 0;
  const refreshLive = async () => {
    const request = ++liveSeq;
    const givingUp = new AbortController();
    const giveUp = setTimeout(() => givingUp.abort(), liveAnswerMs);
    const response = await fetch(`/api/live?session=${encodeURIComponent(sessionId)}`, { signal: givingUp.signal }).catch(() => undefined);
    const json = response?.ok ? await response.json().catch(() => undefined) : undefined;
    clearTimeout(giveUp);
    if (disposed || request !== liveSeq) return;
    const live = parseLiveState(json);
    takeCut(parseHeldCut(json));
    const view = live === undefined ? outOfReach : composerState(live, { id: sessionId, agent });
    if (voice) {
      voice.button.disabled = live?.state !== 'live';
      voice.options.disabled = voice.button.disabled;
      if (live && live.state !== 'live') voice.stop();
    }
    reachable = live !== undefined;
    element.hidden = !view.shown;
    enabled = view.enabled;
    input.placeholder = view.placeholder;
    hint.textContent = view.hint;
    interrupt.hidden = !view.canInterrupt;
    sendNowButton.hidden = !(agent === 'agy' && view.canInterrupt);
    busy = view.canInterrupt;
    resume.hidden = !view.canReopen;
    form.hidden = view.canReopen;
    if (view.canReopen) showRan(placeOf());
    const dialog = live?.state === 'live' ? live.dialog : undefined;
    dialogCard.show(dialog);
    if (dialog !== undefined) onDialog();
    showQueued(live?.state === 'live' ? live.queued : []);
    // at its prompt: idle and asking nothing, or closed — a turn it was in is over
    // idle with a command of its left running in the background is idle too: Claude Code's "shell"
    onAtPrompt(live?.state === 'offline' || (live?.state === 'live' && (live.status === 'idle' || live.status === 'shell') && live.dialog === undefined));
    refreshButtons();
    // what waits, as the browser keeps it now — another tab, or the page, may have sent some — goes, the viewer
    // answering and the session taking prompts
    showWaiting(outbox.waiting());
    if (live?.state === 'live' && outbox.waiting().length > 0) void outbox.flush();
    if (focusPending) {
      focusPending = false;
      if (enabled && !isOtherField(document.activeElement, input)) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  };
  /**
   * Where the session ran, in the card in the box's place: the conversation its tab runs now, to go to, and the ways
   * back to this one — in that tab for Claude Code's, and in a new one — or the workspace and tab a new tab opens in.
   * @param {Ran | undefined} place
   */
  const showRan = (place) => {
    const runningNow = place?.runningNow;
    const look = JSON.stringify([place, agent]);
    if (look === ranShown) return;
    ranShown = look;
    if (runningNow !== undefined) resumeWhere.replaceChildren('Its tab went on with ', h('a', { text: runningNow.title, attrs: { href: `#/${runningNow.id}` } }));
    else resumeWhere.textContent = place === undefined ? 'Opens in herdr in a new workspace named after its folder' : [place.workspace, place.tab].filter((part) => part !== undefined).join(' · ');
    // /resume is Claude Code's, typed into Claude Code
    resumeHere.hidden = runningNow === undefined || agent !== 'claude' || runningNow.agent !== 'claude';
    reopen.textContent = runningNow === undefined ? 'Open in herdr' : 'New tab';
    reopen.title = runningNow === undefined ? 'A tab of the workspace it ran in, named as before; Claude Code resumes the session there' : 'A copy of its tab in the workspace; Claude Code resumes the session there';
  };
  /**
   * @param {'/api/send' | '/api/interrupt' | '/api/input/clear' | '/api/btw' | '/api/dialog' | '/api/history/reopen' | '/api/cut-taken' | '/api/queue/back'} path
   * @param {{ text?: string, phrase?: false, images?: readonly never[], uploads?: readonly string[], now?: true, id?: string, question?: string, resume?: true, steps?: readonly import('../model/dialog.js').DialogStep[], shown?: string }} payload — now: past
   *   Claude Code's queue; id: a prompt's, typed once however often it is sent; shown: the options of the dialog answered; resume: a side question's answer asked
   *   for again, the question not asked anew
   * @param {string} [session] - whose: the box's session unless another
   * @returns {Promise<unknown>} — the reply's JSON; undefined if the server did not answer
   */
  const post = async (path, payload, session = sessionId) => {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Viewer': '1' },
      body: JSON.stringify({ session, ...payload }),
    }).catch(() => undefined);
    return response?.ok ? response.json().catch(() => undefined) : undefined;
  };
  /**
   * Posts a prompt to /api/send, distinguishing terminal outcomes, missing pre-uploaded files (409), server refusals
   * (4xx), and unreachable/5xx errors.
   * @param {{ text: string, uploads?: readonly string[], images?: readonly never[], id: string, now?: true, throughFile?: true }} payload
   * @returns {Promise<SendReply>}
   */
  const postSend = async (payload) => {
    const response = await fetch('/api/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Viewer': '1' },
      body: JSON.stringify({ session: sessionId, ...payload }),
    }).catch(() => undefined);
    if (response === undefined) return { kind: 'unreachable' };
    const raw = await response.text().catch(() => '');
    /** @type {unknown} */
    let json;
    try {
      json = raw === '' ? undefined : JSON.parse(raw);
    } catch {
      json = undefined;
    }
    if (response.ok) {
      const outcome = parseOutcome(json);
      return outcome === undefined ? { kind: 'unreachable' } : { kind: 'outcome', outcome };
    }
    if (response.status === 409 && isRecord(json) && json.error === 'missing-uploads' && Array.isArray(json.missing)) {
      const missing = json.missing.filter((one) => typeof one === 'string');
      if (missing.length > 0) return { kind: 'missing-uploads', missing };
    }
    if (response.status >= 400 && response.status < 500) {
      const message = (isRecord(json) ? (textOf(json.message) ?? textOf(json.error)) : undefined) ?? (raw.trim() === '' ? undefined : raw.trim());
      if (message !== undefined) return { kind: 'refused', message };
    }
    return { kind: 'unreachable' };
  };
  /**
   * The images of a prompt that came back, attached again: the viewer still has them.
   * @param {readonly string[]} urls
   */
  const reattach = async (urls) => {
    const files = await Promise.all(
      urls.map(async (url) => {
        const response = await fetch(url).catch(() => undefined);
        const blob = response?.ok ? await response.blob().catch(() => undefined) : undefined;
        return blob === undefined ? undefined : new File([blob], url.slice(url.lastIndexOf('/') + 1), { type: blob.type });
      }),
    );
    const loaded = files.filter((file) => file !== undefined);
    if (loaded.length < urls.length) say('Some images of the message could not be loaded again.', 'error');
    if (loaded.length > 0) await attachments.add(loaded);
  };
  /**
   * A prompt that came back — stopped before Claude started on it, or rewound — goes into the box for editing, as the
   * terminal does.
   * @param {string} prompt
   */
  const fill = (prompt) => {
    const restored = promptForBox(prompt, input.value);
    input.value = restored.text;
    writeDraft(draftKey, restored.text);
    fit();
    refreshButtons();
    if (keyboard === 'physical') input.focus();
    void reattach(restored.images);
  };

  /**
   * The side answers to leaf through: those answered, kept, and the one being answered after them.
   * @param {import('./aside-store.js').Aside} asked
   * @returns {readonly import('./aside-store.js').Aside[]}
   */
  const leavesWith = (asked) => {
    const kept = asides.answered(sessionId);
    const last = kept.at(-1);
    return last !== undefined && last.question === asked.question && last.answer === asked.answer ? kept : [...kept, asked];
  };
  /**
   * A side question and, once Claude has answered it, the answer, as the terminal's side panel shows it — the one
   * leafed to, with the arrows to the ones before and after it while there are several.
   * @param {import('./aside-store.js').Aside} asked — the session's side question as it stands
   */
  const showAside = (asked) => {
    const leaves = leavesWith(asked);
    shownAt = Math.min(leaf ?? leaves.length - 1, leaves.length - 1);
    const { question, answer } = leaves[shownAt] ?? asked;
    earlierAnswer.disabled = shownAt === 0;
    laterAnswer.disabled = shownAt === leaves.length - 1;
    const leafing = leaves.length > 1 ? [earlierAnswer, h('span', { className: 'side-answer-place', text: `${shownAt + 1}/${leaves.length}` }), laterAnswer] : [];
    aside.replaceChildren(
      h('header', { className: 'side-answer-head' }, [h('span', { className: 'side-answer-label', text: 'By the way' }), h('span', { className: 'side-answer-question', text: question }), ...leafing, closeAside]),
      h('div', { className: 'side-answer-text' }, answer === undefined ? [h('p', { className: 'side-answer-paragraph', text: 'Answering…' })] : answerBlocks(answer).map(answerBlock)),
    );
    aside.classList.toggle('answering', answer === undefined);
    aside.hidden = false;
  };
  /** @param {number} step — -1: the side answer before; 1: the one after */
  const leafBy = (step) => () => {
    if (current === undefined) return;
    leaf = shownAt + step;
    showAside(current);
  };
  earlierAnswer.addEventListener('click', leafBy(-1));
  laterAnswer.addEventListener('click', leafBy(1));
  /**
   * The box waits while Claude answers: the terminal's side panel would take the keys of the next prompt.
   * @param {string} question
   */
  const askAside = (question) => {
    if (question === '') return showAnswered();
    if (attachments.images().length > 0) return say('A side question takes no images.', 'error');
    // the session keeps the question and its answer, whichever box shows it when the answer comes
    asides.set(sessionId, { question, answer: undefined });
    say('', 'ok');
    // the question leaves the box — it shows over it while Claude answers — and comes back if it is not answered
    const asked = input.value;
    input.value = '';
    writeDraft(draftKey, '');
    fit();
    void post('/api/btw', { question }).then((json) => {
      const reply = parseBtwReply(json);
      // the request lost — the viewer restarted, the network dropped — while Claude answers in the terminal
      if (reply === undefined) setTimeout(() => askAgain(question, asked, askAgainTimes), askAgainMs);
      else answered(question, asked, reply);
    });
  };
  /** /btw with no question: the side answers shown again, the latest — none kept, it says so, and how to ask one. */
  const showAnswered = () => {
    const latest = asides.answered(sessionId).at(-1);
    if (latest === undefined) return say('No side answers to show yet: write the question after /btw.', 'error');
    say('', 'ok');
    input.value = '';
    writeDraft(draftKey, '');
    fit();
    asides.set(sessionId, latest);
  };
  /**
   * The answer of a side question asked before, asked for again — the question not asked anew — until the viewer
   * answers, a little later each time it does not.
   * @param {string} question
   * @param {string} asked — what the box held: it comes back there if the question is not answered
   * @param {number} left — how many times more
   */
  const askAgain = (question, asked, left) => {
    void post('/api/btw', { question, resume: true }).then((json) => {
      const reply = parseBtwReply(json);
      if (reply === undefined && left > 1) setTimeout(() => askAgain(question, asked, left - 1), askAgainMs);
      else answered(question, asked, reply);
    });
  };
  /**
   * The side question's answer shown over the box; refused — or the viewer not answering at all — the question back in
   * the box, to be asked again.
   * @param {string} question @param {string} asked
   * @param {import('../model/composer.js').BtwReply | undefined} reply
   */
  const answered = (question, asked, reply) => {
    // Codex opened a side conversation for it: a session of its own, where its answer comes and follow-ups go
    if (reply?.ok === true && 'side' in reply) {
      asides.set(sessionId, undefined);
      onSideOpened(reply.side);
      return;
    }
    if (reply?.ok === true) {
      asides.set(sessionId, { question, answer: reply.answer });
      return;
    }
    asides.set(sessionId, undefined);
    if (input.value === '') {
      input.value = asked;
      writeDraft(draftKey, asked);
      fit();
      refreshButtons();
    }
    say(reply === undefined ? 'The viewer server did not answer. The question is back in the box.' : btwMessage(reply.error), 'error');
  };

  reopen.addEventListener('click', () => {
    reopen.disabled = true;
    say('Opening in herdr…', 'ok');
    void post('/api/history/reopen', {}).then((json) => {
      const opened = parseNewTab(json);
      reopen.disabled = false;
      say(opened.ok ? 'Opened in herdr — Claude Code is resuming the session.' : 'herdr did not open the session.', opened.ok ? 'ok' : 'error');
      // Claude Code takes a few seconds to start: the box follows it
      for (const delayMs of [2000, 5000, 9000]) setTimeout(() => void refreshLive(), delayMs);
    });
  });
  // Claude Code in the tab goes back to this conversation once it takes /resume — after its turn, if it works: the box
  // comes to life then
  resumeHere.addEventListener('click', () => {
    const runningNow = placeOf()?.runningNow;
    if (runningNow === undefined) return;
    resumeHere.disabled = true;
    say('Sending /resume to its tab…', 'busy');
    void post('/api/send', { text: `/resume ${sessionId}` }, runningNow.id).then((json) => {
      const outcome = parseOutcome(json);
      resumeHere.disabled = false;
      say(outcome?.ok === true ? 'Sent — Claude Code goes back to this conversation in its tab, once its turn is over if it is working.' : 'Its tab did not take /resume — open the conversation in a new tab instead.', outcome?.ok === true ? 'ok' : 'error');
      for (const delayMs of [2000, 5000, 9000]) setTimeout(() => void refreshLive(), delayMs);
    });
  });
  /**
   * The box's prompt to the session: queued while Claude works, as Enter does in the terminal — or now, past the queue,
   * as its Ctrl+Enter does, an empty box sending what waits there. Attached images upload first in sequential byte
   * chunks with a progress bar, resuming from already-uploaded chunks and files if interrupted.
   * @param {'queued' | 'now'} when
   * @param {'typed' | 'through a file'} how — typed into the terminal, or put in a file the agent is told to read
   */
  const submitPrompt = (when, how) => {
    const now = when === 'now' && busy;
    if (now ? !enabled || sending || asking || attachments.preparing() : send.disabled) return;
    const question = sideQuestionOf(input.value, agent);
    if (question !== undefined) return askAside(question);
    const images = [...attachments.images()];
    if (!reachable) {
      if (images.length > 0) return say('Images go only while the viewer answers — the text and the images stay in the box.', 'error');
      return waitToSend(newPromptId(), input.value, 'The viewer is out of reach: the prompt waits here and goes once the viewer is back.');
    }
    sending = true;
    attachments.setLocked(true);
    refreshButtons();
    const text = input.value;
    // the prompt left out of what a box made again starts with — another session looked at while it goes, this one
    // opened again: the terminal has it then; not taken, it is kept again (keepAgain)
    writeDraft(draftKey, '');
    attached.set(sessionId, []);
    /** The prompt not taken: kept again for a box made again, as this box holds it — its images as they went, the box let go of. */
    const keepAgain = () => {
      writeDraft(draftKey, input.value);
      attached.set(sessionId, disposed ? images : attachments.images());
    };
    // the id it goes by: should its reply not come, it waits under it and, sent again, is typed once
    const id = newPromptId();
    const flags = { ...(now ? { now: /** @type {const} */ (true) } : {}), ...(how === 'through a file' ? { throughFile: /** @type {const} */ (true) } : {}) };
    /** @type {(end: import('./sending-store.js').SendEnd) => void} */
    let finish = () => undefined;
    onTheWay.start(
      sessionId,
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    /**
     * How the prompt went: kept as a box made again is to find it, then told — to this box, or, this one let go of, to
     * the box made again for the session meanwhile.
     * @param {import('./sending-store.js').SendEnd} end
     */
    const endWith = (end) => {
      sending = false;
      attachments.setLocked(false);
      showSending('arrow');
      if (disposed) {
        if (end.kind === 'kept') keepAgain();
        if (end.kind === 'waiting') outbox.add(id, text);
      } else if (end.kind === 'taken') {
        input.value = '';
        writeDraft(draftKey, '');
        attachments.clear();
        fit();
        throughFile.hidden = true;
        tellTaken(end);
      } else if (end.kind === 'kept') {
        keepAgain();
        say(end.why, 'error');
      } else waitToSend(id, text, end.why);
      finish(end);
      if (disposed) return;
      refreshButtons();
      void refreshLive();
    };

    /** @param {boolean} allowReupload @returns {Promise<void>} */
    const run = async (allowReupload) => {
      /** @type {readonly string[] | undefined} */
      let uploads;
      if (images.length > 0) {
        say('', 'ok');
        const controller = new AbortController();
        uploadController = controller;
        const batch = await uploadImages(images, {
          upload: (request, onBytes, signal) => sendUploadChunk(request, onBytes, signal),
          signal: controller.signal,
          onProgress: (progress) => showUploadBox({ label: uploadProgressText(progress), percent: progress.percent, cancellable: true }),
          onUploaded: (index, name) => {
            const item = images[index];
            if (item !== undefined) attachments.markUploaded(item, name);
          },
          onPartial: (index, partial) => {
            const item = images[index];
            if (item !== undefined) attachments.setPartial(item, partial);
          },
        });
        uploadController = undefined;
        showUploadBox(undefined);
        if (!batch.ok) return endWith({ kind: 'kept', text, images, why: uploadFailureMessage(batch) });
        uploads = batch.names;
      }
      // at once: under a heavy load the terminal may take a while to take it
      say('', 'ok');
      showSending('sending');
      const reply = await postSend(uploads === undefined ? { text, images: [], id, ...flags } : { text, uploads, id, ...flags });
      if (reply.kind === 'missing-uploads' && allowReupload) {
        attachments.forgetUploaded(new Set(reply.missing));
        return run(false);
      }
      endWith(sendEndOf(reply, text, images));
    };
    void run(true);
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitPrompt('queued', 'typed');
  });
  sendNowButton.addEventListener('click', () => submitPrompt('now', 'typed'));
  throughFile.addEventListener('click', () => submitPrompt('queued', 'through a file'));
  /** The box's words set aside for later, the box free again; its images stay in it. */
  const setAside = () => {
    const text = input.value.trim();
    if (!enabled || text === '') return;
    later.add(text);
    input.value = '';
    writeDraft(draftKey, '');
    fit();
    refreshButtons();
  };
  setAsideButton.addEventListener('click', setAside);
  input.addEventListener('keydown', (event) => {
    // Esc in the box is the box's alone: the page around it — a note open beside it — closes nothing on it
    if (event.key === 'Escape') event.stopPropagation();
    // the commands offered take ↑, ↓, Enter, Tab and Esc while they show
    if (commandMenu.key(event)) return;
    // In a nonempty box Shift+Left still selects text.
    if (agent === 'codex' && shownQueue.length > 0 && input.value === '' && event.key === 'ArrowLeft' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) takeBackQueue();
      return;
    }
    // Esc stops Claude — cancels what it asks — as it does in the terminal; held down, it was pressed for what it closed
    if (event.key === 'Escape' && !event.repeat && stop()) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && event.altKey && !event.isComposing) {
      event.preventDefault();
      setAside();
      return;
    }
    // Enter sends, Shift+Enter inserts a new line; while composing with an IME, Enter confirms the word.
    // A phone keyboard has no Shift+Enter: there Enter always starts a new line and the button sends.
    if (keyboard === 'physical' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      // Ctrl+Enter sends now, past the queue, as in the terminal; with no queue it sends as Enter does
      submitPrompt(event.ctrlKey || event.metaKey ? 'now' : 'queued', 'typed');
    }
  });
  // A screenshot pasted from the clipboard or images dropped on the box are attached like picked ones.
  // Ctrl+V with an image works anywhere on the page, not only in the box; another field (the session search)
  // keeps its ordinary paste.
  /** @param {ClipboardEvent} event */
  const onPaste = (event) => {
    const target = event.target;
    if ((target instanceof Element && isOtherField(target, input)) || !enabled || element.hidden) return;
    const files = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith('image/'));
    if (files.length === 0) return;
    event.preventDefault();
    void attachments.add(files);
    if (keyboard === 'physical') input.focus();
  };
  document.addEventListener('paste', onPaste);
  form.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  form.addEventListener('drop', (event) => {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length === 0) return;
    event.preventDefault();
    if (enabled) void attachments.add(files);
  });
  fold.addEventListener('click', () => {
    folded = !folded;
    showFold();
  });
  input.addEventListener('input', () => {
    writeDraft(draftKey, input.value);
    fit();
    refreshButtons();
    commandMenu.update(input.value, input.selectionStart ?? input.value.length);
  });
  // the caret moved out of the command's name, or the box left: the commands go
  const followCaret = () => commandMenu.update(input.value, input.selectionStart ?? input.value.length);
  input.addEventListener('click', followCaret);
  input.addEventListener('keyup', (event) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) followCaret();
  });
  input.addEventListener('blur', () => commandMenu.hide());
  // A prompt Claude had not started on comes back into the box, as Esc in the terminal does. Watching for it takes a
  // moment: the button waits, so a second press does not reach the terminal as a second Esc.
  /**
   * Stops Claude, as Esc in its terminal does — if it is working.
   * @returns {boolean} — whether there was anything to stop
   */
  const stop = () => {
    if (interrupt.hidden || interrupt.disabled) return false;
    interrupt.click();
    return true;
  };
  interrupt.addEventListener('click', () => {
    interrupt.disabled = true;
    say('Stopping…', 'ok');
    void post('/api/interrupt', {}).then((json) => {
      const outcome = parseStopOutcome(json);
      interrupt.disabled = false;
      if (outcome?.ok === true && outcome.prompt !== undefined) fill(outcome.prompt);
      say(outcome === undefined ? 'The viewer server did not answer.' : stopMessage(outcome, agent), outcome?.ok === true ? 'ok' : 'error');
      void refreshLive();
    });
  });

  /**
   * The session's side question as it stands: answering — the box waits, the terminal's side panel would take the keys of
   * the next prompt — answered, its question out of the box, or closed.
   * @param {import('./aside-store.js').Aside | undefined} asked
   */
  const showAsked = (asked) => {
    asking = asked !== undefined && asked.answer === undefined;
    current = asked;
    leaf = undefined;
    if (asked === undefined) aside.hidden = true;
    else showAside(asked);
    if (asked?.answer !== undefined && sideQuestionOf(input.value, agent) === asked.question) {
      input.value = '';
      fit();
    }
    refreshButtons();
  };
  showAsked(asides.get(sessionId));
  const unwatchAsides = asides.watch(sessionId, showAsked);
  // a question being answered when the page reloaded: its answer asked for again
  const leftAsking = asides.leftAsking(sessionId);
  if (leftAsking !== undefined) {
    asides.set(sessionId, { question: leftAsking, answer: undefined });
    askAgain(leftAsking, `/btw ${leftAsking}`, askAgainTimes);
  }

  // a while after each answer, and not while the page is out of sight (polling.js)
  const live = pollWhileShown(window, { ask: refreshLive, everyMs: liveRefreshMs, first: 'now' });
  // the browser online again: the viewer asked at once, so that what waits goes without waiting for the next look
  const onOnline = () => void refreshLive();
  window.addEventListener('online', onOnline);
  // a prompt the session's box sent before it was let go of — another session looked at — still on its way: shown going
  // here, and how it went — not taken, back in this box
  const goingNow = onTheWay.going(sessionId);
  if (goingNow !== undefined) {
    showSending('sending');
    void goingNow.then((end) => {
      if (disposed) return;
      showSending('arrow');
      if (end.kind === 'taken') tellTaken(end);
      else if (end.kind === 'kept') {
        putIntoBox(end.text);
        attachments.putBack(end.images);
        say(end.why, 'error');
      } else {
        showWaiting(outbox.waiting());
        say(end.why, 'busy');
      }
    });
  }
  // An empty box already has the height of one line; measuring it would make the browser lay out the whole page.
  if (input.value !== '') requestAnimationFrame(fit);
  return {
    element,
    say,
    clearCli,
    voiceOptions: voice?.options,
    async openClaudeModels() {
      if (agent !== 'claude' || disposed || sending || asking || !reachable) return false;
      sending = true;
      refreshButtons();
      const result = parseOutcome(await post('/api/send', { text: '/model', phrase: false, id: newPromptId() }));
      sending = false;
      if (disposed) return false;
      refreshButtons();
      if (!result?.ok) {
        say(result === undefined ? 'The viewer server did not answer.' : outcomeMessage(result), 'error');
        return false;
      }
      say('', 'ok');
      await refreshLive();
      return true;
    },
    fill,
    stop,
    /**
     * A point of an answer the reader pressed (point-replies.js), after what the box holds, for the answer to be
     * written under it: the box focused there.
     * @param {string} point
     */
    answerPoint(point) {
      input.value = withPoint(input.value, point);
      writeDraft(draftKey, input.value);
      fit();
      refreshButtons();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.scrollTop = input.scrollHeight;
    },
    /**
     * A command an answer names, pressed (command-mentions.js): into the box where its cursor is, the box focused after it.
     * @param {string} command
     */
    putCommand: putAtCursor,
    /** The session wrote something, or herdr's tabs changed: what the terminal shows asked for at once — a dialog may be open. */
    pokeLive: () => live.poke(),
    /** What waits in Claude Code's queue, back into the box to be changed or dropped — ✎ on a waiting message, ↑ in the terminal. */
    takeBackQueue,
    /** What waits in Claude Code's queue, sent now — ⏩ on a waiting message, as Ctrl+Enter in the terminal. */
    sendQueue: () => {
      say('', 'ok');
      showSending('sending');
      void post('/api/send', { text: '', images: [], now: true }).then((json) => {
        tellSent(parseOutcome(json));
        void refreshLive();
      });
    },
    dispose() {
      disposed = true;
      document.removeEventListener('visibilitychange', onShown);
      clearTimeout(sentTimer);
      uploadController?.abort();
      if (voices) voice?.detach();
      else voice?.stop();
      attachments.dispose();
      live.stop();
      window.removeEventListener('online', onOnline);
      clearTimeout(noticeTimer);
      unwatchAsides();
      later.dispose();
      document.removeEventListener('paste', onPaste);
      phraseBar.dispose();
    },
  };
}

/** A prompt's id, the time and a random tail: crypto.randomUUID is only there on https and on the viewer's own computer. */
function newPromptId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** @param {string} key */
function readDraft(key) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return ''; // storage is unavailable — no draft
  }
}

/** @param {string} key @param {string} value */
function writeDraft(key, value) {
  try {
    if (value === '') localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage is unavailable — the draft will not survive a reload
  }
}

/**
 * A field the user may be typing in, other than the box: the session search, for one.
 * @param {Element | null} element
 * @param {HTMLTextAreaElement} box
 */
function isOtherField(element, box) {
  return element instanceof HTMLElement && element !== box && (element.isContentEditable || element.matches('input, textarea, select'));
}

/**
 * A block of a side answer: text with its line breaks, a table drawn in the terminal as a table again, box lines that
 * make no table as drawn.
 * @param {import('../model/side-answer.js').AnswerBlock} block
 * @returns {HTMLElement}
 */
function answerBlock(block) {
  switch (block.kind) {
    case 'text': {
      const rendered = renderMarkdown(sideAnswerMarkdown(block.text));
      while (rendered.lastChild instanceof window.Text && rendered.lastChild.data.trim() === '') rendered.lastChild.remove();
      return h('div', { className: 'md answer side-answer-md' }, [rendered]);
    }
    case 'preformatted':
      return h('pre', { className: 'side-answer-box', text: block.text });
    case 'table': {
      const [head = [], ...body] = block.rows;
      const table = h('table', {}, [h('thead', {}, [h('tr', {}, head.map((cell) => h('th', { text: cell })))]), h('tbody', {}, body.map((row) => h('tr', {}, row.map((cell) => h('td', { text: cell })))))]);
      // the feed's tables look the same
      return h('div', { className: 'md side-answer-table' }, [h('div', { className: 'table-scroll' }, [table])]);
    }
    default:
      return unexpected(block);
  }
}

/**
 * @param {never} value
 * @returns {never}
 */
function unexpected(value) {
  throw new Error(`Unexpected side answer block ${JSON.stringify(value)}`);
}

/**
 * How a prompt sent went, as the viewer's reply tells it: taken; waiting in the browser — the viewer did not answer,
 * and it can go again under its id, but its images cannot; or not taken — back for the box, and why.
 * @param {SendReply} reply
 * @param {string} text — the prompt sent
 * @param {readonly import('./attachment-picker.js').AttachedImage[]} images — its images
 * @returns {import('./sending-store.js').SendEnd}
 */
function sendEndOf(reply, text, images) {
  switch (reply.kind) {
    case 'outcome':
      if (reply.outcome.ok) return { kind: 'taken', shown: text !== '' || images.length > 0 ? text : undefined };
      return { kind: 'kept', text, images, why: outcomeMessage(reply.outcome) };
    case 'refused':
      return { kind: 'kept', text, images, why: `${reply.message} The text stays in the box.` };
    case 'missing-uploads':
      return { kind: 'kept', text, images, why: 'Some uploaded images were missing on the server — press Send to upload them again.' };
    case 'unreachable':
      if (images.length === 0) return { kind: 'waiting', why: 'The viewer did not answer: the prompt waits here and goes once it answers again.' };
      return { kind: 'kept', text, images, why: 'The viewer server did not answer. The text stays in the box.' };
    default:
      return unexpectedSendReply(reply);
  }
}

/**
 * @param {never} value
 * @returns {never}
 */
function unexpectedSendReply(value) {
  throw new Error(`Unexpected send reply ${JSON.stringify(value)}`);
}

/**
 * @param {{ reason: 'aborted' | 'network' | 'refused', message: string, done: number, total: number, percent: number }} failure
 * @returns {string}
 */
function uploadFailureMessage(failure) {
  switch (failure.reason) {
    case 'aborted':
      if (failure.done > 0) return `Upload cancelled (${failure.done} of ${failure.total} already uploaded).`;
      if (failure.percent > 0) return `Upload cancelled (${failure.percent}% uploaded).`;
      return 'Upload cancelled.';
    case 'refused':
      return `${failure.message} The text stays in the box.`;
    case 'network':
      if (failure.done > 0) return `Upload interrupted (${failure.done} of ${failure.total} uploaded). Press Send to continue.`;
      if (failure.percent > 0) return `Upload interrupted at ${failure.percent}%. Press Send to continue.`;
      return 'Could not upload the images — the viewer server did not answer. The text stays in the box.';
    default: {
      /** @type {never} */
      const unknown = failure.reason;
      throw new Error(`Unexpected upload failure ${String(unknown)}`);
    }
  }
}

/**
 * @param {import('../model/image-upload.js').UploadChunkSpec | undefined} chunk
 * @returns {string}
 */
function uploadUrl(chunk) {
  if (chunk === undefined) return '/api/upload';
  return `/api/upload?id=${encodeURIComponent(chunk.id)}&offset=${chunk.offset}&total=${chunk.total}`;
}

/**
 * Uploads one image or byte chunk as raw bytes to POST /api/upload. Uses XMLHttpRequest in browsers for byte-level
 * progress events and stall detection; falls back to fetch where XMLHttpRequest is absent (Node/JSDOM unit tests).
 * @param {import('../model/image-upload.js').UploadRequest} request
 * @param {(loaded: number) => void} onBytes
 * @param {AbortSignal} signal
 * @param {number} [stallTimeoutMs]
 * @returns {Promise<import('../model/image-upload.js').UploadChunkOutcome>}
 */
export async function sendUploadChunk(request, onBytes, signal, stallTimeoutMs = defaultStallTimeoutMs) {
  if (signal.aborted) return { ok: false, reason: 'aborted', message: 'Upload cancelled.' };
  const url = uploadUrl(request.chunk);
  if (typeof XMLHttpRequest === 'function') return uploadViaXhr(url, request.mediaType, request.blob, onBytes, signal, stallTimeoutMs);
  return uploadViaFetch(url, request.mediaType, request.blob, onBytes, signal, stallTimeoutMs);
}

/**
 * @param {string} url
 * @param {string} mediaType
 * @param {Blob} blob
 * @param {(loaded: number) => void} onBytes
 * @param {AbortSignal} signal
 * @param {number} stallTimeoutMs
 * @returns {Promise<import('../model/image-upload.js').UploadChunkOutcome>}
 */
function uploadViaXhr(url, mediaType, blob, onBytes, signal, stallTimeoutMs) {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    let settled = false;
    let stalled = false;
    let lastLoaded = 0;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let stallTimer;
    /** @param {import('../model/image-upload.js').UploadChunkOutcome} outcome */
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      if (stallTimer !== undefined) clearTimeout(stallTimer);
      signal.removeEventListener('abort', onAbort);
      resolve(outcome);
    };
    const armStallTimer = () => {
      if (stallTimer !== undefined) clearTimeout(stallTimer);
      if (stallTimeoutMs <= 0) return;
      stallTimer = setTimeout(() => {
        if (settled) return;
        stalled = true;
        request.abort();
        finish({ ok: false, reason: 'network', message: 'Upload stalled — no progress from the viewer server.' });
      }, stallTimeoutMs);
    };
    const onAbort = () => {
      request.abort();
      finish({ ok: false, reason: 'aborted', message: 'Upload cancelled.' });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    request.open('POST', url);
    request.setRequestHeader('X-Viewer', '1');
    request.setRequestHeader('Content-Type', mediaType);
    request.responseType = 'json';
    request.upload.addEventListener('progress', (event) => {
      if (event.loaded > lastLoaded) {
        lastLoaded = event.loaded;
        armStallTimer();
      }
      onBytes(event.loaded);
    });
    request.upload.addEventListener('load', () => armStallTimer());
    request.addEventListener('abort', () => {
      if (stalled) return;
      finish({ ok: false, reason: 'aborted', message: 'Upload cancelled.' });
    });
    request.addEventListener('error', () => finish({ ok: false, reason: 'network', message: 'The viewer server did not answer.' }));
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300) onBytes(blob.size);
      finish(parseUploadReply(request.status, request.response));
    });
    armStallTimer();
    request.send(blob);
  });
}

/**
 * @param {string} url
 * @param {string} mediaType
 * @param {Blob} blob
 * @param {(loaded: number) => void} onBytes
 * @param {AbortSignal} signal
 * @param {number} stallTimeoutMs
 * @returns {Promise<import('../model/image-upload.js').UploadChunkOutcome>}
 */
async function uploadViaFetch(url, mediaType, blob, onBytes, signal, stallTimeoutMs) {
  const local = new AbortController();
  let stalled = false;
  const onOuterAbort = () => local.abort();
  signal.addEventListener('abort', onOuterAbort, { once: true });
  const stallTimer =
    stallTimeoutMs > 0
      ? setTimeout(() => {
          stalled = true;
          local.abort();
        }, stallTimeoutMs)
      : undefined;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': mediaType, 'X-Viewer': '1' },
      body: blob,
      signal: local.signal,
    });
    const body = await response.json().catch(() => undefined);
    if (response.ok) onBytes(blob.size);
    return parseUploadReply(response.status, body);
  } catch {
    if (stalled) return { ok: false, reason: 'network', message: 'Upload stalled — no progress from the viewer server.' };
    if (signal.aborted) return { ok: false, reason: 'aborted', message: 'Upload cancelled.' };
    return { ok: false, reason: 'network', message: 'The viewer server did not answer.' };
  } finally {
    if (stallTimer !== undefined) clearTimeout(stallTimer);
    signal.removeEventListener('abort', onOuterAbort);
  }
}
