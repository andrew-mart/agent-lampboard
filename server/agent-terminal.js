// @ts-check
// An agent's terminal in a herdr pane, as the viewer drives it: its screen read, keys pressed, text typed. An agent draws
// what it was told in its own time, so a step is followed by looks at the screen until it shows what the step was for.
import { setTimeout as delay } from 'node:timers/promises';
import { asCompared } from '../public/model/pasted.js';
import { succeeded } from './herdr.js';

/**
 * @typedef {object} Terminal
 * @property {() => Promise<string | undefined>} read — what its screen shows, as text; none when herdr does not tell
 * @property {(...keys: string[]) => Promise<boolean>} keys — pressed one after another; false: they did not go in
 * @property {(text: string) => Promise<boolean>} text — put in as the agent takes it, typed or pasted
 * @property {(ms: number) => Promise<void>} wait
 */

/**
 * @typedef {object} PromptBox — an agent's prompt box, as its screen shows it
 * @property {(screen: string) => string | undefined} textIn — the text in it, or the part in view of one taller than it; none
 *   while something else takes its place
 * @property {(screen: string) => boolean} isCutAbove — whether the text begins out of view, over the part that shows
 * @property {(screen: string) => number} [lettersBelow] - how many letters of it may be out of view under that part, where a low
 *   terminal cuts the box off
 * @property {(screen: string) => boolean} isForShell — whether it is a command that the agent has its shell run: a ! was typed first
 * @property {(screen: string) => import('./dialog-steps.js').TerminalDialog | undefined} dialogOf — what the agent asks
 *   there instead
 * @property {(screen: string) => boolean} asks — whether it asks anything there, a question too tall for the screen to be read
 *   included
 * @property {(screen: string) => string | undefined} [ownWordsIn] - what is typed on the line for one's own words, as much of it as is
 *   in view, where long ones push the question over them off a small screen
 *
 * @typedef {Terminal & { pane: string, box: PromptBox, status: () => Promise<string | undefined>, typedAs?: (text: string) => string }} AgentTerminal —
 *   with the agent's prompt box, to type into; status: what the agent does there now, as it tells itself (busy, idle); none: it has
 *   the pane's keys no more; typedAs: the words that a text goes there as, where those are others
 */

/**
 * @typedef {Terminal & { styled: () => Promise<string | undefined> }} StyledTerminal — styled: its screen with the escape
 *   sequences that style it: what is drawn dim, in reverse video, in colour
 */

/**
 * The keys that herdr has no name for, as a terminal sends them. It refuses such a name, and with it all that is pressed in the same
 * call; a text it passes on as it is, and to the program in the pane this one is the key.
 */
const unnamedKeys = new Map([['delete', '\u001b[3~']]);

/** How much of what a terminal showed lately is read, for an answer taller than its screen. */
const recentLines = 400;

/** A pause between looks at the screen. */
export const stepMs = 150;
/** The looks for what an agent takes some seconds to draw at most. */
export const settleLooks = 20;
/** The looks for what it draws at once, or not at all. */
export const briefLooks = 8;

/**
 * A pane's terminal through herdr: what an agent's is made of. Which of its screens is read, and whether a text is typed or
 * pasted, is up to the agent. styled — what is in view, with its styles; lastLines — its last lines in text, though the
 * pane is scrolled up in herdr; lastStyled — so many of them, with their styles; recent — what it showed lately, lines
 * scrolled off the screen included; paste — a text that comes in whole.
 * @param {import('./composer.js').RunHerdr} herdr
 * @param {import('./pane-turns.js').HeldPane<import('./session-panes.js').PanePlace>} held — nothing is typed there once it is not; told
 *   to give up, nothing is read, either
 * @param {AgentTerminal['status']} [status] - none is told of an agent that has no session yet
 * @typedef {ReturnType<typeof paneTerminal>} PaneTerminal
 */
export function paneTerminal(herdr, { place: { pane }, isHeld, signal }, status = async () => undefined) {
  /** @param {readonly string[]} source */
  const shown = async (...source) => {
    const reply = signal.aborted ? undefined : await herdr(['pane', 'read', pane, '--source', ...source]);
    return reply?.ok ? reply.text : undefined;
  };
  /**
   * @param {'send-keys' | 'send-text' | 'paste-text'} command
   * @param {readonly string[]} what
   * @returns {Promise<boolean>} — false: it did not go in. One whose answer is lost may have: what came of it shows on the screen,
   *   and told that it did not the page would send a prompt twice
   */
  const sent = async (command, ...what) => {
    if (!(await isHeld())) return false;
    const reply = await herdr(['pane', command, pane, ...what]);
    return succeeded(reply) || (!reply.ok && reply.isLost === true);
  };
  return {
    pane,
    status,
    styled: () => shown('visible', '--format', 'ansi'),
    lastLines: () => shown('detection', '--format', 'text'),
    /** @param {number} rows */
    lastStyled: (rows) => shown('recent', '--lines', String(rows), '--format', 'ansi'),
    recent: () => shown('recent', '--lines', String(recentLines), '--format', 'text'),
    /** @param {string[]} keys — those that herdr has no name for in a call of their own */
    keys(...keys) {
      const bytes = keys.map((key) => unnamedKeys.get(key));
      return bytes.includes(undefined) ? sent('send-keys', ...keys) : sent('send-text', bytes.join(''));
    },
    /** @param {string} text */
    type: (text) => sent('send-text', text),
    /** @param {string} text */
    paste: (text) => sent('paste-text', text),
    /** @param {number} ms */
    wait: (ms) => delay(ms, undefined, { signal }).catch(() => undefined), // not for long, once told to give up
  };
}

/**
 * The screen once it is ready; undefined if it is not within so many looks.
 * @template Screen — as text, or as what is read of it
 * @param {{ read: () => Promise<Screen | undefined>, wait: Terminal['wait'] }} terminal
 * @param {(screen: Screen) => boolean} ready
 * @param {number} [looks] - a pause after each; some seconds in all, unless told
 * @returns {Promise<Screen | undefined>}
 */
export async function settleOn(terminal, ready, looks = settleLooks) {
  for (let look = 0; look < looks; look++) {
    const screen = await terminal.read();
    if (screen !== undefined && ready(screen)) return screen;
    await terminal.wait(stepMs);
  }
  return undefined;
}

/**
 * The screen once it is ready, waited for while it keeps changing: the part of it watched changing from one look to the
 * next — a box taking a long text a few characters at a time — the wait goes on; it ends once that part has stood still
 * for so many looks, or after so many looks in all. Undefined if the screen was not ready by then.
 * @param {Pick<Terminal, 'read' | 'wait'>} terminal
 * @param {(screen: string) => boolean} ready
 * @param {(screen: string) => string | undefined} watched — the part of the screen whose changes keep the wait going
 * @param {{ still: number, most: number }} looks — still: the looks it may stand still; most: the looks in all
 * @returns {Promise<string | undefined>}
 */
export async function settleWhileChanging(terminal, ready, watched, { still, most }) {
  /** @type {string | undefined} */
  let seen;
  let stillFor = 0;
  for (let look = 0; look < most && stillFor < still; look++) {
    const screen = await terminal.read();
    if (screen !== undefined && ready(screen)) return screen;
    const part = screen === undefined ? undefined : watched(screen);
    stillFor = look > 0 && part === seen ? stillFor + 1 : 0;
    seen = part;
    await terminal.wait(stepMs);
  }
  return undefined;
}

/**
 * Text without whitespace, frame bars and ellipses: the terminal wraps and frames lines at its own width. A letter and its
 * accent, two characters in the name of a file on a Mac, are the one letter they make, and what nobody sees is left out: an agent
 * may show them so.
 * @param {string} text
 */
export function squash(text) {
  return asCompared(text.replace(/[\s│…]/g, ''));
}

// What a screen shows is compared with a text known to have gone there, or to be in the conversation, as a terminal draws it:
// "re sign" may be "resign", broken at the edge of a narrow one. Whose draft stands in a box, before Enter sends it, is told by its
// words: "Deploy nowhere" is not "Deploy now here", whoever typed it (prompt-box.js: isSameWords).

/** Whether two texts are the same, as drawn. @param {string} one @param {string} other */
export function isSameDrawn(one, other) {
  return squash(one) === squash(other);
}

/** Whether a text starts so, or is no more than that, as drawn. @param {string} text @param {string} start */
export function startsDrawn(text, start) {
  return squash(text).startsWith(squash(start));
}

/** Whether it ends so. @param {string} text @param {string} end */
export function endsDrawn(text, end) {
  return squash(text).endsWith(squash(end));
}

/** Whether another one is a part of it. @param {string} text @param {string} part */
export function hasDrawn(text, part) {
  return squash(text).includes(squash(part));
}

/** How many letters of it follow such a part, where that stands last; Infinity where it has none. @param {string} text @param {string} part */
export function lettersBehind(text, part) {
  const [whole, shown] = [squash(text), squash(part)];
  const at = whole.lastIndexOf(shown);
  return at === -1 ? Infinity : whole.length - at - shown.length;
}

/** How many letters of it are drawn. @param {string} text */
export function lettersDrawn(text) {
  return squash(text).length;
}

/**
 * Whether a text shows, by its end: a long one scrolls where it is typed, its start out of view.
 * @param {string} shown
 * @param {string} text
 */
export function showsEndOf(shown, text) {
  const end = squash(text).slice(-24);
  // of an ellipsis alone nothing is left to look for
  return end === '' ? shown.includes(text.trim()) : squash(shown).includes(end);
}

/** A terminal's escape sequence: a style or a cursor move (CSI), a link or a title (OSC). */
const escape = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

/**
 * A screen read with its styles, as herdr reads it in text: the styles gone, each line ended, the blanks it ends with
 * dropped.
 * @param {string} styled
 * @returns {string}
 */
export function withoutStyles(styled) {
  if (styled === '') return '';
  return styled.replace(/\n$/, '').split('\n').map((line) => `${line.replace(escape, '').trimEnd()}\n`).join('');
}
