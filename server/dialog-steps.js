// @ts-check
// What an agent asks in its terminal, as the reader of its screen makes it out: what the page shows of it and, with each
// answer, the steps that give it — the keys its terminal takes for that, counted from where the cursor is. Each reader knows
// its agent's lists; how a list is gone along and picked from is told here. The page gets all but the steps, and an answer from
// there is looked up in what the terminal asks by then (dialog-answer.js).

/**
 * @typedef {'1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'left' | 'right' | 'up' | 'down' | 'enter' | 'esc' | 's' | 'space' | 'shift+left' | 'shift+right' | 'ctrl+]'} Key —
 *   by herdr's names
 * @typedef {readonly (Key | 'words')[]} Steps — the keys, one after another; words: one's own, typed in that place
 *
 * @typedef {Omit<import('../public/model/dialog.js').DialogOption, 'takesWords'>} Answer — as it stands on the screen; whether it
 *   takes one's own words, its steps tell
 * @typedef {Answer & { steps: Steps }} TerminalOption
 * @typedef {import('../public/model/dialog.js').DialogEffort['levels'][number] & { steps: Steps }} TerminalLevel
 * @typedef {import('../public/model/dialog.js').DialogWay & { steps: Steps }} TerminalWay
 *
 * @typedef {object} TerminalDialog
 * @property {readonly string[]} lines
 * @property {string | undefined} [question] - of one of several questions, the last line of it: that stays while it is answered.
 *   What stands over it may not: their tabs, ticked as they are answered, or the first line of a long one, in a low terminal
 * @property {readonly TerminalOption[]} options
 * @property {{ levels: readonly TerminalLevel[], about: string | undefined } | undefined} [effort]
 * @property {readonly TerminalWay[]} ways
 * @property {boolean} [sessionOnly]
 */

/** The arrows a list is gone along with. @typedef {readonly [back: Key, ahead: Key]} Direction */

/** @type {Direction} */
const upAndDown = ['up', 'down'];
/** @type {Direction} */
export const sideways = ['left', 'right'];

/** @type {readonly Key[]} */
const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** The digit of a numbered answer; the tenth and those after it have none. @param {Answer} option */
export const digitOf = (option) => digits.find((digit) => digit === option.number);

/**
 * The arrows from one row of a list to another.
 * @param {number} from
 * @param {number} to
 * @param {Direction} [direction]
 * @returns {Key[]}
 */
export function arrows(from, to, [back, ahead] = upAndDown) {
  return Array.from({ length: Math.abs(to - from) }, () => (to < from ? back : ahead));
}

/** The choice that opens a line for one's own words: Claude Code's, Codex's, agy's. */
const ownWords = /^(?:Type something|Type your answer$|Other(?:\s*\(write an answer\))?$|Write-in\.\.\.$)/;
/** @param {Answer} option */
export const takesOwnWords = ({ label }) => ownWords.test(label);
/** What picks an answer once the cursor is on it. @param {Answer} option @returns {Steps} */
export const enterOrWords = (option) => (takesOwnWords(option) ? ['words', 'enter'] : ['enter']);

/** Where the cursor is in a list; on its first answer when none is marked. @param {readonly Answer[]} options */
const cursorIn = (options) => Math.max(0, options.findIndex((option) => option.current));

/**
 * Answers gone to with the arrows, and picked there.
 * @param {readonly Answer[]} options
 * @param {{ pick?: (option: Answer) => Steps, along?: Direction }} [list] - pick: what picks the answer once the cursor is
 *   on it — Enter, one's own words before it, unless told
 * @returns {TerminalOption[]}
 */
export function byArrows(options, { pick = enterOrWords, along = upAndDown } = {}) {
  const cursor = cursorIn(options);
  return options.map((option, at) => ({ ...option, steps: [...arrows(cursor, at, along), ...pick(option)] }));
}

/**
 * Numbered answers, picked by their digits: that of one's own words opens the line for them, and Enter sends them. One without
 * a digit is gone to with the arrows.
 * @param {readonly Answer[]} options
 * @returns {TerminalOption[]}
 */
export function byDigits(options) {
  const cursor = cursorIn(options);
  return options.map((option, at) => {
    const digit = digitOf(option);
    /** @type {Steps} */
    const there = digit === undefined ? arrows(cursor, at) : [digit];
    if (takesOwnWords(option)) return { ...option, steps: [...there, 'words', 'enter'] };
    return { ...option, steps: digit === undefined ? [...there, 'enter'] : there };
  });
}

/**
 * The effort levels of the model under the cursor, gone along with ← and →; one gone to is picked together with the model.
 * @param {readonly string[]} names
 * @param {{ chosen: number | undefined, pick: Key }} levels — chosen: the one set, where that is told
 * @returns {TerminalLevel[]}
 */
export function effortLevels(names, { chosen, pick }) {
  return names.map((name, at) => ({ name, current: at === chosen, steps: [...arrows(chosen ?? 0, at, sideways), pick] }));
}

/** @type {TerminalWay} */
export const cancelling = { label: 'Cancel (Esc)', leaves: true, steps: ['esc'] };
/** Back to the screen before. @type {TerminalWay} */
export const goingBack = { label: 'Back (Esc)', leaves: true, steps: ['esc'] };
/** @param {Steps} steps @returns {TerminalWay} */
export const toPrevious = (steps) => ({ label: '← Previous', leaves: false, steps });
/** @param {Steps} steps @returns {TerminalWay} */
export const toNext = (steps) => ({ label: 'Next →', leaves: false, steps });
/** The questions beside one of several. @type {readonly TerminalWay[]} */
export const besideQuestions = [toPrevious(['left']), toNext(['right'])];
