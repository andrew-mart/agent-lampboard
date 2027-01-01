// @ts-check
// Claude Code in a herdr pane, as the page drives it.
import { briefLooks, hasDrawn, isSameDrawn, settleOn, settleWhileChanging, startsDrawn, withoutStyles } from './agent-terminal.js';
import { driveBtw, hasBtwPanel, hasPanelUnderEdge, isBoxCovered, readBtw, withBoxUncovered, withoutBoxUnderPanel } from './btw.js';
import { choiceDialog, claudeBox, questionOverDraft } from './claude-dialog.js';
import { openModelPicker, showsModelPicker } from './claude-model-picker.js';
import { claudeKeeper } from './claude-stash.js';
import { holdsQueued, inputBox, isBoxAtTheEdge, isBoxForShell, isBoxInPart, mayAskBehindDraft, plainScreen, shownInBox, tellsOfStash, textInBox } from './claude-screen.js';
import { asTyped, backspacesFor, wordsOf } from './claude-typing.js';
import { answerDialog, answerWhileShown, sameAnswer, toldOf, typeAnswer } from './dialog-answer.js';
import { byLetters, clearDraft, emptyBox, erase, erasedLooks, holdsAlone, isAtItsEnd, isEmpty, lastOnesOf, sendTyped, typeIntoBox } from './prompt-box.js';
import { clearBox, confirmedMessage, driveRewind, isPutBack, messagePutBackBy, openMenu } from './rewind.js';
import { createStashes, questionBehindDraft, showQuestion } from './stash.js';
import { driveStop } from './stop.js';

/**
 * @typedef {ReturnType<typeof claudeTerminal> & { stash: import('./stash.js').Stash }} ClaudeTerminal
 * @typedef {import('./prompt-box.js').Sent} Sent
 * @typedef {import('./composer.js').HowToSend} HowToSend
 */

/**
 * Claude Code's screen is read with its styles: a reply it suggests in its empty box is drawn as typed text is, only faint.
 * With its pane scrolled up in herdr what is in view leaves out its box, and what it asks there: its last lines tell then.
 * A box under a side question's panel is left out, for it takes no key.
 * A text is typed: of one pasted, longer than three lines, the model is told it was pasted, and a picture's path pasted
 * turns into the picture.
 * @param {import('./agent-terminal.js').PaneTerminal} pane
 * @param {number | undefined} waitingSince — when it began to wait for an answer, if it waits for one and tells since when
 */
function claudeTerminal(pane, waitingSince) {
  /** @param {() => Promise<string | undefined>} read */
  const withoutCoveredBox = (read) => async () => {
    const screen = await read();
    return screen === undefined ? undefined : withoutBoxUnderPanel(screen);
  };
  const styled = withoutCoveredBox(pane.styled);
  /** @param {import('./dialog-steps.js').TerminalDialog} asked */
  const since = (asked) => ({ ...asked, since: waitingSince });
  return {
    ...pane,
    styled,
    recent: withoutCoveredBox(pane.recent),
    async read() {
      const screen = await styled();
      if (screen === undefined) return undefined;
      const inView = plainScreen(screen);
      if (takesKeysOn(inView)) return inView;
      const last = await withoutCoveredBox(() => pane.lastStyled(screen.split('\n').length))();
      // a low terminal may cut the box off, and be at its end all the same
      return last === undefined || isEndOfScreen(withoutStyles(screen), withoutStyles(last)) ? inView : plainScreen(last);
    },
    /** @param {string} text */
    text: (text) => pane.type(asTyped(text)),
    typedAs: wordsOf,
    box: {
      ...claudeBox,
      /** @param {string} screen */
      dialogOf(screen) {
        const asked = choiceDialog(screen);
        return asked === undefined ? undefined : since(asked);
      },
    },
    /** A question that waits for a draft to be gone, as it stands over that. @param {string} screen */
    overDraft(screen) {
      const asked = questionOverDraft(screen);
      return asked && since(asked);
    },
    /** What the page is told of one that is out of view behind the draft. */
    behindDraft: since(questionBehindDraft('Claude Code')),
  };
}

/** Whether what is in view is what a terminal shows last: its pane is not scrolled up. @param {string} inView @param {string} last — its last lines */
function isEndOfScreen(inView, last) {
  const trimmed = (/** @type {string} */ text) => text.replace(/[^\S\n]+$/gm, '').trimEnd();
  return trimmed(last).endsWith(trimmed(inView));
}

/**
 * Whether the screen shows what takes Claude Code's keys: its box, something it asks, a side question's panel. A box that its end
 * cuts off may be in the view of a pane that is scrolled up, and so may a panel without an edge: one that the conversation shows.
 * @param {string} screen
 */
function takesKeysOn(screen) {
  return (shownInBox(screen) !== undefined && !isBoxAtTheEdge(screen)) || choiceDialog(screen) !== undefined || hasPanelUnderEdge(screen);
}

/**
 * @param {object} claude
 * @param {() => Promise<string | undefined>} claude.stashKey — the key by which it keeps a draft, as its user has it now
 * @returns {import('./composer.js').ComposedAgent}
 */
export function claudeSessions({ stashKey }) {
  const stashes = createStashes();

  return (pane, { session, status, statusSince }) => {
    const bare = claudeTerminal(pane, status === 'waiting' ? statusSince : undefined);
    const stash = stashes.of(session, bare, claudeKeeper(bare, stashKey));
    const terminal = { ...bare, stash };
    return {
      pane: terminal.pane,
      async look() {
        const screen = await terminal.read();
        if (screen !== undefined) stash.look(screen);
        const isBehind = status === 'waiting' && mayAskBehindDraft(screen ?? '');
        const dialog = terminal.box.dialogOf(screen ?? '') ?? (isBehind ? terminal.overDraft(screen ?? '') ?? terminal.behindDraft : undefined);
        // its queue is in its transcript, and shows in the page's feed
        return { status, dialog, queued: [], draftKey: stash.keyBack(), waitsForTyping: stash.isWaiting() };
      },
      send: (prompt, how) => stash.around(() => {
        if (prompt === '/model') return openPicker(terminal);
        // at work it waits in the queue as any other
        const isRewind = rewindCommands.has(prompt) && status !== 'busy';
        return isRewind ? openRewind(terminal, prompt, how) : sendPrompt(terminal, prompt, how);
      }),
      sendNow: (prompt, how) => stash.around(() => sendNow(terminal, prompt, how)),
      takeOut: (prompt) => takeOut(terminal, prompt),
      takeBackQueue: (asked) => stash.around(() => takeBackQueue(terminal, asked)),
      clearInput: () => clearDraft({ ...terminal, read: terminal.styled }, { draftOf, eraseAround: byLetters(terminal) }),
      btw: (question) => stash.around(() => driveBtw(terminal, question)),
      resumeBtw: (question) => stash.around(() => readBtw(terminal, question)),
      answer: (answer, menu) => stash.around(() => answerClaude(terminal, answer, menu)),
      interrupt: (sent, unanswered) => stash.around(() => driveStop(terminal, { sent, unanswered })),
      async rewind(request) {
        // the keys would interrupt a turn under way
        if (status === 'busy') return { ok: false, error: 'busy' };
        return stash.around(() => driveRewind(terminal, { ...request, now: Date.now() }));
      },
    };
  };
}

/**
 * A prompt into the box, then Enter: Claude Code queues it itself while it works.
 * @param {ClaudeTerminal} terminal
 * @param {string} prompt
 * @param {HowToSend} how
 * @returns {Promise<Sent>}
 */
async function sendPrompt(terminal, prompt, how) {
  const typed = await typePrompt(terminal, prompt, how);
  return typed.ok ? sendTyped(terminal, prompt, 'enter', terminal.stash) : typed;
}

/**
 * What waits in Claude Code's queue, sent at once with the box's text: its send-now key — Ctrl+Enter, which a terminal
 * may pass on as plain Enter; Ctrl+X Ctrl+S reaches it from any. Claude's work that can go to the background goes there and
 * Claude reads the messages in the same turn; otherwise the turn is stopped and they go next.
 * @param {ClaudeTerminal} terminal
 * @param {string} prompt — none: the queue goes alone
 * @param {HowToSend} how
 * @returns {Promise<Sent>}
 */
async function sendNow(terminal, prompt, how) {
  // into the box without Enter: Enter would only queue it as well
  const ready = prompt === '' ? await emptyBoxFor(terminal) : await typePrompt(terminal, prompt, how);
  if (!ready.ok) return ready;
  return (await terminal.keys('ctrl+x')) && (await terminal.keys('ctrl+s')) ? { ok: true } : { ok: false, error: 'send-failed', isTyped: true };
}

/**
 * A prompt typed into the box, not while Claude Code asks something: its keys would answer it. A screen with no box made
 * out on it is typed into all the same — Claude Code starting, or drawn in a way the viewer does not know — and the key that
 * sends follows only once the prompt stands there. Behind a draft that Claude Code cannot keep it goes along with that.
 * @param {ClaudeTerminal} terminal
 * @param {string} prompt
 * @param {HowToSend} how
 * @returns {Promise<Sent>}
 */
async function typePrompt(terminal, prompt, { wasLeft, isOldThere }) {
  const free = await freeBox(terminal);
  if (!free.ok) return free;
  if (holdsAlone(terminal.box, free.screen, prompt, { wasLeft })) return { ok: true };
  // from behind somebody's words one that was left there goes out, and is typed anew
  const mayBeThere = wasLeft && inputBox(free.screen) !== '';
  const isPagesThere = isOldThere || (mayBeThere && !(await takeOut(terminal, prompt)));
  if (!(await terminal.stash.makeRoom(mayBeThere ? {} : { seen: free.screen }))) {
    const now = await freeBox(terminal);
    if (!now.ok) return now;
    // one of the page's would go twice, or an old one with the new one; and behind the ! of a shell command, alone in the box even, the
    // prompt would run
    if (isPagesThere || terminal.box.isForShell(now.screen)) return { ok: false, error: 'box-not-empty' };
  }
  return typeIntoBox(terminal, prompt);
}

/**
 * Takes a prompt of the page's out of the box, where it was left. Somebody's words may stand before it, out of view even: they stay.
 * @param {ClaudeTerminal} terminal
 * @param {string} prompt
 * @returns {Promise<boolean>} — whether it is out; false: it stands there still, or a part of it, or may stand there out of view, or other
 *   words are behind it
 */
async function takeOut(terminal, prompt) {
  const screen = (await terminal.read()) ?? '';
  const shown = shownInBox(screen) ?? '';
  if (!isAtItsEnd(terminal.box, screen, prompt)) return !isBoxInPart(screen) && !hasDrawn(shown, prompt);
  // the words before it may stand in the prompt, too
  const isOut = (/** @type {string} */ now) => inputBox(now) === '' || isSameDrawn(`${shownInBox(now) ?? ''}${prompt}`, shown);
  const count = backspacesFor(prompt);
  await erase(terminal, count);
  if ((await settleWhileChanging(terminal, isOut, shownInBox, erasedLooks(count, briefLooks))) !== undefined) return true;
  // what stood before the prompt in a box that shows a part alone is in view now: it may be found in the prompt, but is not its beginning,
  // which would be left of it
  if (!isBoxInPart(screen)) return false;
  const now = (await terminal.read()) ?? '';
  const left = shownInBox(now) ?? '';
  return isBoxInPart(now) ? !hasDrawn(prompt, left) : !startsDrawn(prompt, left);
}

/**
 * Closes what lies over the box, for the box to take the keys; asking: something else takes them.
 * @param {ClaudeTerminal} terminal
 * @returns {Promise<{ ok: true, screen: string } | { ok: false, error: 'asking' | 'send-failed' }>}
 */
async function freeBox(terminal) {
  const screen = await withBoxUncovered(terminal);
  if (screen === undefined) return { ok: false, error: 'send-failed' };
  return terminal.box.asks(screen) || isBoxCovered(screen) ? { ok: false, error: 'asking' } : { ok: true, screen };
}

/**
 * The same, with nothing in the box that would go along.
 * @param {ClaudeTerminal} terminal
 * @returns {Promise<{ ok: true } | { ok: false, error: 'asking' | 'send-failed' | 'box-not-empty' }>}
 */
async function emptyBoxFor(terminal) {
  const free = await freeBox(terminal);
  if (!free.ok) return free;
  return (await terminal.stash.makeRoom({ seen: free.screen })) ? { ok: true } : { ok: false, error: 'box-not-empty' };
}

/**
 * The /model picker, for the page to answer (claude-model-picker.js): one open already is left as it is, and a queue in the box, or a
 * draft that Claude Code cannot keep, leaves it closed — its command would run into them.
 * @param {ClaudeTerminal} terminal
 * @returns {Promise<Sent & { picker?: true }>}
 */
async function openPicker(terminal) {
  const styled = await terminal.styled();
  if (styled === undefined) return { ok: false, error: 'no-herdr' };
  if (showsModelPicker(plainScreen(styled))) return { ok: true, picker: true };
  const draft = draftOf(styled);
  if (!draft.ok) return draft;
  if (!isEmpty(draft) && !(await terminal.stash.makeRoom())) return { ok: false, error: 'box-not-empty' };
  // the queue shows in the empty box alone
  if (holdsQueued((isEmpty(draft) ? styled : await terminal.styled()) ?? '')) return { ok: false, error: 'box-not-empty' };
  const opened = await openModelPicker(terminal);
  return opened.ok ? { ok: true, picker: true } : opened;
}

/** The names of the command that opens the menu of a rewind. */
const rewindCommands = new Set(['/rewind', '/checkpoint', '/undo']);

/**
 * That menu, for the page to answer: opened by its command unless there is a draft in the stash (openMenu).
 * @param {ClaudeTerminal} terminal
 * @param {string} command
 * @param {HowToSend} how
 * @returns {Promise<Sent>}
 */
async function openRewind(terminal, command, how) {
  const free = await emptyBoxFor(terminal);
  if (!free.ok) return free;
  if (tellsOfStash((await terminal.read()) ?? '') !== true) return sendPrompt(terminal, command, how);
  return (await openMenu(terminal)) ? { ok: true } : { ok: false, error: 'not-sent' };
}

/**
 * The draft in the box, off the screen with its styles: what an empty box suggests, or tells of its queue, is none.
 * @param {string | undefined} styled
 * @returns {import('./prompt-box.js').Draft}
 */
function draftOf(styled) {
  if (styled === undefined) return { ok: false, error: 'asking' };
  const screen = plainScreen(styled);
  if (hasBtwPanel(screen)) return { ok: false, error: 'asking' };
  const text = shownInBox(screen);
  return text === undefined ? { ok: false, error: 'asking' } : { ok: true, text, isCut: inputBox(screen) === undefined };
}

/**
 * What waits in the queue taken back out of the terminal: ↑ on the empty box puts every queued message into it — a command for
 * the shell only when there are no others — the turn under way going on. Nothing queued, or a draft in the box that Claude Code cannot
 * keep, and ↑ is not pressed: it would bring back an old prompt, or move in the draft.
 * @param {ClaudeTerminal} terminal
 * @param {import('./composer.js').QueueAsked} asked
 * @returns {Promise<import('../public/model/composer.js').TakeBackOutcome>}
 */
async function takeBackQueue(terminal, { sent, queue }) {
  // a transcript that cannot be read has nothing to tell, and the box may show them all
  const { waiting, takenBack } = await queue().catch(() => ({ waiting: [], takenBack: async () => [] }));
  const screen = await terminal.read();
  if (screen === undefined || shownInBox(screen) === undefined) return { ok: false, error: 'asking' };
  if (inputBox(screen) !== '' && !(await terminal.stash.makeRoom({ seen: screen }))) return { ok: false, error: 'box-not-empty' };
  // the hint shows in the empty box alone
  if (!holdsQueued((await terminal.styled()) ?? '')) return { ok: false, error: 'empty' };
  if (!(await terminal.keys('up'))) return { ok: false, error: 'send-failed' };
  const styled = await settleOn({ ...terminal, read: terminal.styled }, (styled) => !holdsQueued(styled) && (shownInBox(plainScreen(styled)) ?? '') !== '');
  if (styled === undefined) return { ok: false, error: 'not-taken' };
  const back = plainScreen(styled);
  const shown = inputBox(back);
  // of a box that shows the end alone the transcript tells how many they are. Each is written down within a moment
  const typed = shown === undefined ? [] : lastOnesOf(sent);
  const went = (await settleOn({ read: takenBack, wait: terminal.wait }, (words) => words.length > 0, briefLooks)) ?? waiting;
  const written = went.length === 0 ? undefined : `${isBoxForShell(back) ? '!' : ''}${went.join('\n\n')}`;
  const messages = textInBox(back, { typed, written });
  return messages !== undefined && (await emptyBox(terminal, shown ?? messages)) ? { ok: true, text: messages } : { ok: false, error: 'box-not-cleared' };
}

/**
 * An answer to what Claude Code asks. What waits for a draft to be gone is shown in the place of the box before, the draft put by.
 * @param {ClaudeTerminal} terminal
 * @param {import('../public/model/dialog.js').DialogAnswer} answer
 * @param {import('./composer.js').RewindMenu} menu
 * @returns {Promise<import('./composer.js').AnswerOutcome>}
 */
async function answerClaude(terminal, answer, menu) {
  const show = () => showQuestion(terminal, { isWaiting: mayAskBehindDraft });
  if (answer.dialog === toldOf(terminal.behindDraft).id) return show();
  const seen = await terminal.read();
  const told = terminal.overDraft(seen ?? '');
  if (told === undefined) return answerShown(terminal, answer, { menu, seen });
  if (toldOf(told).id !== answer.dialog) return { ok: false, error: 'no-dialog' };
  const shown = await show();
  if (!shown.ok) return shown;
  const open = await settleOn(terminal, (screen) => terminal.box.dialogOf(screen) !== undefined);
  const now = open === undefined ? undefined : terminal.box.dialogOf(open);
  const again = now && sameAnswer(answer, { told, now });
  return again === undefined ? { ok: false, error: 'no-dialog' } : answerShown(terminal, again, { menu, seen: open });
}

/**
 * An answer to what Claude Code asks in the place of its box. The rewind's confirmation answered so — /rewind typed in
 * the page's box — the message Claude Code puts back into its box goes to the page's, taken out of the terminal's, as a rewind from the
 * page gives it.
 * @param {ClaudeTerminal} terminal
 * @param {import('../public/model/dialog.js').DialogAnswer} answer
 * @param {{ menu: import('./composer.js').RewindMenu, seen: string | undefined }} look — seen: the screen as it was looked at just now
 * @returns {Promise<import('./composer.js').AnswerOutcome>}
 */
async function answerShown(terminal, answer, { menu, seen }) {
  return answerWhileShown(terminal, answer, async (typing) => {
    const { screen, option } = typing;
    const putBackBy = messagePutBackBy(screen, option?.number);
    if (putBackBy === undefined) return typeAnswer(terminal, typing);
    // the message is looked up before the key goes: a fork that is rewound gets a transcript of its own without it
    const message = confirmedMessage(screen, await menu(), Date.now());
    // a long transcript takes a while to read, so the terminal is looked at once more
    const typed = await answerDialog(terminal, answer);
    if (!typed.ok || message === undefined || !(await isPutBack(terminal, message.prompt, putBackBy))) return typed;
    // Claude Code writes a summary into the transcript, so there is no rewind to note
    const outcome = putBackBy === 'summarize-from' ? typed : { ...typed, rewind: message.rewind };
    return (await clearBox(terminal)) ? { ...outcome, prompt: message.prompt } : outcome;
  }, { seen });
}
