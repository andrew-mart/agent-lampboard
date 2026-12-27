// @ts-check
// An agent's prompt box, worked through its terminal: a text typed into it and seen there, the key that sends it, a draft
// or a queue taken out of it. How its box is drawn, and what the agent asks in the box's place, each agent knows of itself.
// An agent at work may ask something at any moment — whether to run a command — and a key meant for the box would answer
// it. So a key goes to the box only right after a look that shows the text the key is for.
import { briefLooks, endsDrawn, isSameDrawn, lettersDrawn, settleOn, settleWhileChanging, showsEndOf, startsDrawn, stepMs } from './agent-terminal.js';

/**
 * @typedef {import('./agent-terminal.js').Terminal} Terminal
 * @typedef {import('./agent-terminal.js').AgentTerminal} AgentTerminal
 * @typedef {import('./agent-terminal.js').PromptBox} PromptBox
 * @typedef {import('../public/model/refusals.js').Refused<'send'>} NotSent
 * @typedef {{ ok: true } | NotSent & { isTyped?: true }} Sent — isTyped: the text went to the terminal all the same, and may stand
 *   in its box
 * @typedef {{ ok: true, text: string, isCut?: boolean } | { ok: false, error: 'asking' | 'subagent' | 'side' }} Draft — what the box
 *   holds not sent yet, empty without any, and whether it shows a part of that alone; or why no key may go to the box now
 * @typedef {(screen: string | undefined) => Draft} DraftOf
 */

/**
 * The looks at the box for a text typed to show there: while the box keeps changing the text is still coming — agy takes
 * a long one a few characters at a time, tens of seconds on Windows — and the wait goes on, at most some minutes; the box
 * standing still this many looks — some seconds: an agent short of memory draws what it was typed that late — the text
 * went elsewhere.
 */
const typedLooks = { still: 60, most: 1200 };
/** How many times a key that sends is pressed at most. */
const sendTries = 3;
/** Keys sent to herdr at once, erasing. */
const eraseChunk = 100;
/** Keys more than the box shows letters: it draws breaks in a long line, and no blanks at the end of its text. */
const eraseMore = 10;
/** How many times a box is erased before it is let be. */
const eraseTries = 3;
/** The looks at a box being erased in all. */
const erasedMost = 40;
/** How many times a draft taller than its box is erased at most, a part of it in view each time. */
const clearPasses = 6;
/** The looks such a draft may stand still, before the lines that came into view are erased as well. */
const scrolledStill = 4;

/** The mark Claude Code — or Codex — puts into its box for a paste. */
const pasteMark = /\[Pasted (?:text|Content)/;
const pasteAlone = /^\[Pasted (?:text|Content)[^\]]*\]$/;

/**
 * Whether the box holds the text typed into it: it shows the text's end — of one taller than the box what there is room for,
 * a few letters where its lines are short — or the mark of a paste.
 * @param {PromptBox} box
 * @param {string} screen
 * @param {string} text
 */
export function boxHolds(box, screen, text) {
  const shown = box.textIn(screen);
  if (shown === undefined) return false;
  return pasteMark.test(shown) || showsEndOf(shown, text) || (box.isCutAbove(screen) && isEndOf(shown, text));
}

/**
 * Whether what shows of a text taller than the box is its end. Of a shell command the ! stands before the first line in view,
 * whichever that is; before any other text it is not the text's own.
 * @param {string} shown
 * @param {string} text
 */
export function isEndOf(shown, text) {
  const seen = text.startsWith('!') ? shown.replace(/^\s*!/, '') : shown;
  return lettersDrawn(seen) > 0 && endsDrawn(text, seen);
}

/**
 * Whether a text stands behind the ! of a shell command that is none of its own: it would run there, whoever typed the !.
 * @param {string} shown
 * @param {string} text
 */
function isForTheShell(shown, text) {
  return shown.trimStart().startsWith('!') && !text.trimStart().startsWith('!');
}

/**
 * A text typed into the box, and a wait until the box shows it. A long text comes into Claude Code — and Codex — as a
 * paste, and a key that comes while it is still being pasted joins it — Enter as a line break, and nothing is sent; agy
 * takes it a few characters at a time. The wait goes on while the box keeps changing. A text that never shows was taken by
 * something over the box: no key may follow it. A question that came up meanwhile is waited out briefly: Claude Code gives the
 * text back to its box, with some. Where no box is made out — it may be drawn in a way the viewer does not know — the text may
 * stand anywhere on the screen: a shell that came to the front shows it on its line, too, but gets no key after it (pane-turns.js).
 * @param {AgentTerminal} terminal
 * @param {string} text
 * @returns {Promise<{ ok: true, screen: string } | NotSent & { isTyped: true }>} — screen: the one that shows it; asking: the
 *   agent asks something in the box's place; box-not-empty: somebody typed a ! ahead of it meanwhile
 */
export async function typeIntoBox(terminal, text) {
  if (!(await terminal.text(text))) return { ok: false, error: 'send-failed', isTyped: true };
  const { box } = terminal;
  /** The looks running that show a question. */
  let asked = 0;
  const seen = await settleWhileChanging(terminal, (screen) => {
    asked = box.asks(screen) ? asked + 1 : 0;
    return asked === briefLooks || (asked === 0 && showsTyped(box, screen, text));
  }, box.textIn, typedLooks);
  if (seen === undefined) {
    // what the box showed instead: something over it the viewer does not know, or an agent slower still
    await warnOfScreen(terminal, `text typed into pane ${terminal.pane} never showed in its box`);
    return { ok: false, error: 'not-typed', isTyped: true };
  }
  if (asked > 0) {
    await takeOutOfQuestion(terminal, seen, text);
    return { ok: false, error: 'asking', isTyped: true };
  }
  if (isForTheShell(box.textIn(seen) ?? '', text)) return { ok: false, error: 'box-not-empty', isTyped: true };
  return { ok: true, screen: seen };
}

/**
 * Takes a text out of the question it went into. One of Claude Code's has a line for words of one's own: what is typed goes there,
 * the cursor with it, and a digit would pick no answer then.
 * @param {AgentTerminal} terminal
 * @param {string} screen — the question, just read
 * @param {string} text
 */
async function takeOutOfQuestion(terminal, screen, text) {
  const { dialogOf, asks } = terminal.box;
  /** What stands under the cursor; all that shows of a question too tall to be read. @param {string} now */
  const chosen = (now) => {
    if (dialogOf(now) === undefined) return now;
    const answer = dialogOf(now)?.options.find((option) => option.current);
    return `${answer?.label ?? ''} ${answer?.detail ?? ''}`;
  };
  if (!showsEndOf(chosen(screen), text) || !(await erase(terminal, [...text].length))) return;
  // a long text goes letter by letter, for seconds
  const isOut = (/** @type {string} */ now) => !asks(now) || (dialogOf(now) !== undefined && !startsDrawn(text, chosen(now)));
  const without = await settleWhileChanging(terminal, isOut, chosen, typedLooks);
  if (without !== undefined && dialogOf(without) !== undefined) await terminal.keys('up');
}

/**
 * @param {PromptBox} box
 * @param {string} screen
 * @param {string} text
 */
function showsTyped(box, screen, text) {
  return box.textIn(screen) === undefined ? showsEndOf(screen, text) : boxHolds(box, screen, text);
}

/**
 * Whether a prompt stands in the box already: the page's own, left there when the agent asked something over it — behind a draft or
 * before one, as much of it as shows, its words broken where the box is narrow — or else the same words, whoever typed them. Not
 * behind the ! of a shell command.
 * @param {PromptBox} box
 * @param {string} screen
 * @param {string} prompt
 * @param {{ wasLeft: boolean }} how
 */
export function isInBox(box, screen, prompt, { wasLeft }) {
  const shown = box.textIn(screen) ?? '';
  if (isForTheShell(shown, prompt)) return false;
  if (!wasLeft) return isSameWords(shown, prompt);
  if (startsDrawn(shown, prompt) || endsDrawn(shown, prompt) || pasteAlone.test(shown)) return true;
  return box.isCutAbove(screen) && isEndOf(shown, prompt);
}

/** @param {string} one @param {string} other */
export function isSameWords(one, other) {
  /** @param {string} text */
  const spaced = (text) => text.normalize('NFC').replace(/\s+/g, ' ').trim();
  return spaced(one) === spaced(other);
}

/**
 * Empties the box where it holds this text, typed there before, and nothing else. As drawn: a long word of it may be broken at the
 * edge of the box.
 * @param {AgentTerminal} terminal
 * @param {string} text
 */
export async function takeOut(terminal, text) {
  const shown = terminal.box.textIn((await terminal.read()) ?? '') ?? '';
  if (shown !== '' && isSameDrawn(text, shown)) await emptyBox(terminal, shown);
}

/**
 * For the server's log: what the terminal shows where something else was looked for.
 * @param {Pick<Terminal, 'read'>} terminal
 * @param {string} what
 */
export async function warnOfScreen(terminal, what) {
  const screen = (await terminal.read()) ?? '';
  console.warn(`${what}; its screen ends with:\n${screen.split('\n').slice(-12).join('\n')}`);
}

/**
 * A command of the agent's own — /btw, /rewind — typed into its empty box, and entered once the box shows it. One so long that
 * the agent took it for a paste stands there as the mark of one, and would go as a prompt: it is taken out again.
 * @param {AgentTerminal} terminal
 * @param {string} command
 * @returns {Promise<boolean>} — false: it was not entered
 */
export async function enterCommand(terminal, command) {
  const typed = await typeIntoBox(terminal, command);
  if (!typed.ok) return false;
  const shown = terminal.box.textIn(typed.screen);
  if (shown === undefined || showsEndOf(shown, command)) return terminal.keys('enter');
  await emptyBox(terminal, shown);
  return false;
}

/**
 * The text the box holds sent with the key — once the box lets it go: sent, or queued by the agent at work.
 * @param {AgentTerminal} terminal
 * @param {string} text
 * @param {string} key
 * @returns {Promise<Sent>}
 */
export async function sendTyped(terminal, text, key) {
  const sent = await pressUntilTaken(terminal, key, (screen) => !boxHolds(terminal.box, screen, text));
  return sent.ok ? sent : { ...sent, isTyped: true };
}

/**
 * The key that sends, and again while the screen does not show it taken: an Enter right after a long paste Claude Code may
 * take for none. Not taken after a few, nothing is sent: the terminal has it still.
 * @param {Terminal} terminal
 * @param {string} key
 * @param {(screen: string) => boolean} taken
 * @returns {Promise<Sent>}
 */
export async function pressUntilTaken(terminal, key, taken) {
  for (let tries = 0; tries < sendTries; tries++) {
    if (!(await terminal.keys(key))) return { ok: false, error: 'send-failed' };
    if ((await settleOn(terminal, taken, briefLooks)) !== undefined) return { ok: true };
    // once more only if it is not taken now either
    const now = await terminal.read();
    if (now === undefined) break;
    if (taken(now)) return { ok: true };
  }
  return { ok: false, error: 'not-sent' };
}

/**
 * Characters erased, in bounded batches.
 * @param {Terminal} terminal
 * @param {number} count
 * @param {'backspace' | 'delete'} [key]
 * @returns {Promise<boolean>} — false: herdr did not take the keys
 */
export async function erase(terminal, count, key = 'backspace') {
  for (let left = count; left > 0; left -= eraseChunk) {
    if (!(await terminal.keys(...Array.from({ length: Math.min(left, eraseChunk) }, () => key)))) return false;
  }
  return true;
}

/**
 * Clears the box of a draft, nothing sent and no turn stopped. The cursor may be in its middle: it is erased on both sides of that.
 * One taller than the box shows a part alone, and is erased again as more of it comes into view.
 * @param {Pick<Terminal, 'read' | 'wait'>} terminal
 * @param {object} box
 * @param {DraftOf} box.draftOf
 * @param {(shown: string) => Promise<boolean>} box.eraseAround — as much as shows, before the cursor and behind it; false: herdr did
 *   not take the keys
 * @param {Terminal['read']} [box.lookToPress] - the look right before the keys, where they are to be brought to the box first
 * @returns {Promise<import('../public/model/composer.js').ClearInputOutcome>}
 */
export async function clearDraft(terminal, { draftOf, eraseAround, lookToPress = terminal.read }) {
  for (let pass = 0; pass < clearPasses; pass++) {
    const draft = await steadyDraft({ read: lookToPress, wait: terminal.wait }, draftOf);
    if (!draft.ok) return draft;
    if (isEmpty(draft)) return { ok: true, cleared: pass > 0 };
    if (!(await eraseAround(draft.text))) return { ok: false, error: 'send-failed' };
    if (await emptied(terminal, draftOf, draft.isCut === true ? scrolledStill : briefLooks)) return { ok: true, cleared: true };
    if (draft.isCut !== true) break;
  }
  return { ok: false, error: 'box-not-cleared' };
}

/** Whether there is none: of a draft taller than its box the part in view may be blank. @param {Draft} draft */
export function isEmpty(draft) {
  return draft.ok && draft.text === '' && draft.isCut !== true;
}

/**
 * Erases a text letter by letter, where Ctrl+U and Ctrl+K are not to be pressed: in agy the latter approves what a sub-agent asks, and
 * in Claude Code its user may have given either of them something else to do.
 * @param {Terminal} terminal
 * @returns {(shown: string) => Promise<boolean>}
 */
export function byLetters(terminal) {
  return async (shown) => {
    const count = [...shown].length + eraseMore;
    return (await erase(terminal, count)) && erase(terminal, count, 'delete');
  };
}

/**
 * The draft in the box, looked at twice before a key goes there: one being typed in the terminal is let be.
 * @param {Pick<Terminal, 'read' | 'wait'>} terminal
 * @param {DraftOf} draftOf
 * @returns {Promise<Draft | { ok: false, error: 'input-changed' }>}
 */
async function steadyDraft(terminal, draftOf) {
  const draft = draftOf(await terminal.read());
  if (!draft.ok || isEmpty(draft)) return draft;
  await terminal.wait(stepMs);
  const again = draftOf(await terminal.read());
  return again.ok && again.text !== draft.text ? { ok: false, error: 'input-changed' } : again;
}

/**
 * Whether the box empties once its text is being erased: while it changes, it is still emptying.
 * @param {Pick<Terminal, 'read' | 'wait'>} terminal
 * @param {DraftOf} draftOf
 * @param {number} still — the looks it may stand still with text in it
 * @returns {Promise<boolean>}
 */
async function emptied(terminal, draftOf, still) {
  const text = (/** @type {string} */ screen) => {
    const draft = draftOf(screen);
    return draft.ok ? draft.text : undefined;
  };
  return (await settleWhileChanging(terminal, (screen) => isEmpty(draftOf(screen)), text, { still, most: erasedMost })) !== undefined;
}

/**
 * The agent's queue, put into its empty box by ↑ — every message in it, a line each — taken out of the box for the page's:
 * the messages as the page sent them when the box holds the last it sent — the box wraps a long line — else as the box
 * shows them.
 * @param {AgentTerminal} terminal
 * @param {{ shown: string | undefined, sent: readonly string[] }} queue — shown: what the box shows once ↑ was pressed;
 *   sent: the prompts the page sent the session, the latest last
 * @returns {Promise<import('../public/model/composer.js').TakeBackOutcome>}
 */
export async function takeQueueOut(terminal, { shown, sent }) {
  if (shown === undefined || shown === '') return { ok: false, error: 'not-taken' };
  if (!(await emptyBox(terminal, shown))) return { ok: false, error: 'box-not-cleared' };
  return { ok: true, text: asSent(shown, sent) };
}

/**
 * Empties the box of what it shows: backspaces for each character of it and a few more — the box draws a long line
 * wrapped, a break more for each — until it shows nothing; a few tries.
 * @param {AgentTerminal} terminal
 * @param {string} shown
 * @returns {Promise<boolean>} — whether it is empty
 */
export async function emptyBox(terminal, shown) {
  const { box } = terminal;
  let left = shown;
  for (let tries = 0; tries < eraseTries && left !== ''; tries++) {
    await erase(terminal, [...left].length + eraseMore);
    const empty = await settleOn(terminal, (screen) => box.textIn(screen) === '');
    const now = empty === undefined ? box.textIn((await terminal.read()) ?? '') : '';
    if (now === undefined) return false;
    left = now;
  }
  return left === '';
}

/**
 * The messages a box holds, as the page sent them: the last of the prompts sent whose words, run together, are the box's,
 * joined as messages are; none of them — queued in the terminal itself — the box's words as it shows them.
 * @param {string} shown
 * @param {readonly string[]} sent
 * @returns {string}
 */
function asSent(shown, sent) {
  for (let from = sent.length - 1; from >= 0; from--) {
    const run = sent.slice(from);
    if (isSameDrawn(run.join(''), shown)) return run.join('\n\n');
  }
  return shown;
}
