// @ts-check
// How Codex keeps a draft: Ctrl+C clears its box of one, with all that belongs to it, and ↑ in the empty box goes back through what was
// there. With nothing in the box the same key ends Codex, or its turn, and to what it asks it is a no. So a line break goes in behind the
// draft first: the box shows it, and with it that the keys are for the box. The key goes behind another line break, in the same go, and
// finds something to clear though the draft was sent in the terminal right before it. The two tell the draft from the prompts that ↑ goes
// back through: Codex leaves the line breaks at the end of those out.
import { lettersDrawn, settleOn } from './agent-terminal.js';
import { draftIn } from './codex-box.js';
import { hasMoreUnderBox, isCodexBoxInNormalMode } from './codex-screen.js';
import { backspaces } from './prompt-box.js';

/** What brings the draft back, as whoever is at the terminal reads it. */
const key = '↑';
/** The line breaks behind a draft that Codex keeps. */
const breaksBehind = 2;
/** The lines gone down at once in a draft taller than its box, and how many times at most. */
const linesAtOnce = 200;
const mostGoes = 10;

/**
 * What the box shows of what it holds.
 * @typedef {object} BoxInView
 * @property {string} text
 * @property {boolean} hasMoreBelow — under the lines in view
 */

/**
 * @param {import('./codex-terminal.js').BareTerminal} terminal
 * @returns {import('./stash.js').DraftKeeper}
 */
export function codexKeeper(terminal) {
  /** What its box holds; none: something is in the box's place, a side conversation in that of its thread, too. @param {string | undefined} screen */
  const textOn = (screen) => {
    const held = draftIn(screen, terminal.column);
    return held.ok ? held.text : undefined;
  };
  /** @param {string | undefined} screen @returns {BoxInView | undefined} */
  const boxOn = (screen) => {
    const text = textOn(screen);
    return screen === undefined || text === undefined ? undefined : { text, hasMoreBelow: hasMoreUnderBox(screen) };
  };

  /**
   * The screen once the box is out of vim's normal mode.
   * @returns {Promise<string | undefined>} — none: it stays in that
   */
  async function onceInserting() {
    // a key that waits there for the next one takes the first letter
    for (let tries = 0; tries < 2 && (await terminal.append()); tries++) {
      const now = await settleOn(terminal, (screen) => !isCodexBoxInNormalMode(screen));
      if (now !== undefined) return now;
    }
    return undefined;
  }

  /**
   * What the box shows once the keys that move in it, or in what was there before, are drawn: another than before, and the same on two looks.
   * @param {() => Promise<boolean>} press
   * @param {string} from — what it showed before
   * @returns {Promise<BoxInView | undefined>} — none: nothing came of them, or something else is in its place
   */
  async function onceMoved(press, from) {
    if (!(await press())) return undefined;
    /** @type {string | undefined} */
    let last;
    const isDrawn = (/** @type {string} */ screen) => {
      const [before, now] = [last, textOn(screen)];
      last = now;
      return now !== undefined && now !== from && now === before;
    };
    return boxOn(await settleOn(terminal, isDrawn));
  }

  /**
   * The cursor at the end of a draft, or in the last lines of one that has more lines than its box. How many those are nobody tells.
   * @param {BoxInView} held
   * @returns {Promise<BoxInView | undefined>} — none: its end was not reached
   */
  async function toItsEnd(held) {
    let now = held;
    for (let goes = 0; now.hasMoreBelow; goes++) {
      const further = goes === mostGoes ? undefined : await onceMoved(() => terminal.goDown(linesAtOnce), now.text);
      if (further === undefined) return undefined;
      now = further;
    }
    return now;
  }

  /**
   * Waits for the line break behind the draft to show: below the lines in view, maybe, for the cursor stands before it.
   * @param {string} text — of the draft, as it was in view before
   */
  async function showsBreak(text) {
    const isDrawn = (/** @type {string} */ screen) => {
      const now = boxOn(screen);
      return now !== undefined && now.text !== text && lettersDrawn(now.text) > 0 && hasBreakBehind(now);
    };
    return (await settleOn(terminal, isDrawn)) !== undefined;
  }

  /**
   * The draft as it was, where Codex did not clear it. The cursor is behind the last line break, or still before the first one, which
   * may be somewhere else in the draft, or not there at all.
   * @param {string} text — before the line breaks
   */
  async function unmark(text) {
    const left = boxOn(await terminal.read());
    if (left === undefined) return;
    const more = breaksAtEnd(left.text) - breaksAtEnd(text);
    const isThere = more > 0 || left.hasMoreBelow || linesOf(left.text) > linesOf(text);
    if (!isThere) await terminal.goDown(linesOf(left.text));
    else await terminal.keys(...(more > 1 ? backspaces(more) : ['delete']));
  }

  /**
   * The draft from where ↑ leads, and the line breaks behind it out again. It is no further back than the prompts that went since: before it
   * may be another that was put by, or the same one as it was then.
   * @param {number} prompts — so many at most
   * @returns {Promise<boolean>} — false: something else is in the place of the box, or takes the keys; or it is not there
   */
  async function goBackToIt(prompts) {
    const first = (await onceMoved(() => terminal.goBack(prompts + 1), ''))?.text;
    let shown = first;
    while (shown && !isKept(shown)) shown = (await onceMoved(() => terminal.keys('down'), shown))?.text;
    if (shown) return terminal.takeOutBreaks(breaksBehind);
    // others were sent in the terminal since, and whoever did that has gone on without it; or it was itself, right before the key that was to
    // clear it: a line break alone is in its place
    return shown === '' && (prompts > 1 || lettersDrawn(first ?? '') === 0);
  }

  return {
    isBack: (screen) => isKept(textOn(screen) ?? ''),
    async put(screen) {
      const held = boxOn(isCodexBoxInNormalMode(screen) ? await onceInserting() : screen);
      const atEnd = held === undefined ? undefined : await toItsEnd(held);
      if (atEnd === undefined) return undefined;
      const lines = linesOf(atEnd.text);
      if (!(await terminal.breakBehind(lines))) return undefined;
      const mayClear = await showsBreak(atEnd.text);
      // without the keys, which somebody gave to the other box, it shows the draft and no line break behind it
      const isCleared = (/** @type {string} */ screen) => ![undefined, atEnd.text].includes(textOn(screen)) && !hasBreakBehind(boxOn(screen));
      // a question that came up right before the key took it, and is gone: once more then
      for (let tries = 0; mayClear && tries < 2 && (await terminal.clearBehindBreak(lines + 1)); tries++) {
        // something may be in the place of the box by now: Codex has the draft all the same
        if ((await settleOn(terminal, isCleared)) !== undefined || textOn(await terminal.read()) === undefined) return key;
      }
      await unmark(atEnd.text);
      return undefined;
    },
    async bringBack({ prompts }) {
      const isEmpty = (/** @type {string} */ screen) => textOn(screen) === '';
      if ((await settleOn(terminal, isEmpty)) === undefined) return false;
      // a side conversation just opened has the keys, as Codex gave them to it, and gets them again
      const keysAt = (await terminal.columns())?.focus;
      const screen = await terminal.focus();
      const isBack = screen !== undefined && isEmpty(screen) && (await goBackToIt(prompts));
      if (keysAt !== undefined && keysAt !== terminal.column) await terminal.leave();
      return isBack;
    },
  };
}

/** @param {string} text */
const linesOf = (text) => text.split('\n').length;

/** Whether there is a line break at the end, in view or just out of it. @param {BoxInView | undefined} box */
const hasBreakBehind = (box) => box?.text.endsWith('\n') === true || box?.hasMoreBelow === true;

/** How many line breaks it ends with. @param {string} text */
const breaksAtEnd = (text) => text.length - text.replace(/\n+$/, '').length;

/** Whether the box holds a draft that was put by, the line breaks behind it: none of the others that ↑ goes back through has those. @param {string} shown */
const isKept = (shown) => breaksAtEnd(shown) >= breaksBehind && lettersDrawn(shown) > 0;
