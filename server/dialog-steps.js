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
 * @typedef {Omit<import('../public/model/dialog.js').DialogOption, 'takesWords'>} ScreenOption — an answer as it stands on the
 *   screen; whether it takes one's own words, its steps tell
 * @typedef {ScreenOption & { steps: Steps }} TerminalOption
 * @typedef {import('../public/model/dialog.js').DialogEffort['levels'][number] & { steps: Steps }} TerminalLevel
 * @typedef {import('../public/model/dialog.js').DialogWay & { steps: Steps }} TerminalWay
 *
 * @typedef {object} TerminalDialog
 * @property {readonly string[]} lines
 * @property {string | undefined} [question] - what tells it from the next one: all that is asked, as the terminal draws it, with what the page
 *   is not told. It stays the same while it is answered: of one of several questions, whose tabs over it are ticked, it is the last
 *   line. Unless told, it is the lines
 * @property {readonly TerminalOption[]} options
 * @property {readonly ScreenOption[]} [rows] - all that the arrows go along, where the options are only some of it
 * @property {{ levels: readonly TerminalLevel[], about?: string | undefined } | undefined} [effort]
 * @property {readonly TerminalWay[]} ways
 * @property {boolean} [sessionOnly]
 * @property {boolean} [isPart] - the terminal shows a part of what is asked alone, and says so
 * @property {number | undefined} [since] - what tells it from the next one, drawn the same: when the agent began to wait for an answer, in ms,
 *   or how much it had written by then, in bytes; left out where it tells neither
 */

/** The arrows a list is gone along with. @typedef {readonly [back: Key, ahead: Key]} Direction */

/** @type {Direction} */
const upAndDown = ['up', 'down'];
/** @type {Direction} */
export const sideways = ['left', 'right'];

/** @type {readonly Key[]} */
const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/**
 * What stands in a row of a list: its name and, after a gap, what the terminal says of it.
 * @param {string} row
 */
export function labelAndDetail(row) {
  const [label = '', ...notes] = row.split(/\s{2,}/);
  return { label, detail: notes.length === 0 ? undefined : notes.join(' ') };
}

/** A row that the terminal has no room for: the arrows go over it all the same. @type {ScreenOption} */
const outOfView = { label: '', current: false };
/** @param {ScreenOption} row */
export const isOutOfView = (row) => row === outOfView;

/**
 * A list from its first row to its last, those out of view among them.
 * @param {readonly ScreenOption[]} inView
 * @param {{ above: number, below: number }} outside — how many are out of view over those, and under them
 * @returns {ScreenOption[]}
 */
export function wholeList(inView, { above, below }) {
  const unseen = (/** @type {number} */ count) => Array.from({ length: count }, () => outOfView);
  return [...unseen(above), ...inView, ...unseen(below)];
}

/** How many rows of a numbered list are out of view over those in it: their first number tells. @param {readonly ScreenOption[]} inView */
export const rowsOver = (inView) => Number(inView[0]?.number ?? 1) - 1;

/** The digit of a numbered answer; the tenth and those after it have none. @param {ScreenOption} option */
export const digitOf = (option) => digits.find((digit) => digit === option.number);

/**
 * The arrows from one place in a list to another.
 * @param {number} from
 * @param {number} to
 * @param {Direction} [direction]
 * @returns {Key[]}
 */
function arrows(from, to, [back, ahead] = upAndDown) {
  return Array.from({ length: Math.abs(to - from) }, () => (to < from ? back : ahead));
}

/**
 * Steps taken on a row of a list, the cursor brought there first. None in a list that shows no cursor: they might go anywhere.
 * @param {readonly ScreenOption[]} rows
 * @param {number} at
 * @param {Steps} steps
 * @param {Direction} [along]
 * @returns {Steps}
 */
export function onRow(rows, at, steps, along) {
  const cursor = rows.findIndex((row) => row.current);
  return cursor === -1 ? [] : [...arrows(cursor, at, along), ...steps];
}

/**
 * Answers gone to with the arrows, and picked there.
 * @param {readonly ScreenOption[]} options
 * @param {{ pick?: (option: ScreenOption, at: number) => Steps, along?: Direction }} [list] - pick: what picks the answer once the
 *   cursor is on it — Enter, unless told
 * @returns {TerminalOption[]}
 */
export function byArrows(options, { pick = () => ['enter'], along } = {}) {
  return options.map((option, at) => ({ ...option, steps: onRow(options, at, pick(option, at), along) }));
}

/**
 * Numbered answers, picked by their digits: that of one's own words opens the line for them, and Enter sends them. One without
 * a digit is gone to with the arrows.
 * @param {readonly ScreenOption[]} options
 * @param {(option: ScreenOption, at: number) => boolean} [takesWords] - none does, unless told
 * @returns {TerminalOption[]}
 */
export function byDigits(options, takesWords = () => false) {
  return options.map((option, at) => {
    const digit = digitOf(option);
    if (digit === undefined) return { ...option, steps: onRow(options, at, takesWords(option, at) ? ['words', 'enter'] : ['enter']) };
    return { ...option, steps: takesWords(option, at) ? [digit, 'words', 'enter'] : [digit] };
  });
}

/**
 * The effort levels of the model under the cursor, gone along with ← and →; one gone to is picked together with the model.
 * @param {readonly string[]} names
 * @param {{ chosen: number | undefined, pick: Key }} levels — chosen: the one set, where that is told: else none can be gone to
 * @returns {TerminalLevel[]}
 */
export function effortLevels(names, { chosen, pick }) {
  return names.map((name, at) => ({ name, current: at === chosen, steps: chosen === undefined ? [] : [...arrows(chosen, at, sideways), pick] }));
}

/**
 * The ways to the rows of a list out of view, over those in it and under them: each tells how many there are, and brings the next ones into
 * view, as many as are in it now.
 * @param {readonly ScreenOption[]} rows
 * @param {number} [end] - where the list ends, with rows of another kind under it
 * @returns {TerminalWay[]}
 */
export function toRowsOutOfView(rows, end = rows.length) {
  const first = rows.findIndex((row) => row !== outOfView);
  const cutAt = rows.indexOf(outOfView, first);
  const last = (cutAt === -1 ? end : cutAt) - 1;
  const [above, inView, below] = [first, last - first + 1, end - 1 - last];
  return [
    ...(above > 0 ? [{ label: `↑ ${above} more`, leaves: false, steps: onRow(rows, Math.max(0, first - inView), []) }] : []),
    ...(below > 0 ? [{ label: `↓ ${below} more`, leaves: false, steps: onRow(rows, Math.min(end - 1, last + inView), []) }] : []),
  ];
}

/**
 * The way to the row after the last one in view, in a list that goes on but does not tell how far.
 * @param {readonly ScreenOption[]} rows
 * @returns {TerminalWay}
 */
export const toNextRow = (rows) => ({ label: '↓ more', leaves: false, steps: onRow(rows, rows.length, []) });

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

/** Where the cursor is: the row, and the effort set; -1 for none. @typedef {{ row: number, level: number }} Place */

/** @param {TerminalDialog} dialog */
const rowsOf = ({ rows, options }) => rows ?? options;

/** @param {TerminalDialog} dialog @returns {Place} */
const cursorOf = (dialog) => ({
  row: rowsOf(dialog).findIndex((row) => row.current),
  level: dialog.effort?.levels.findIndex((level) => level.current) ?? -1,
});

/** How far each arrow goes. @type {ReadonlyMap<string, number>} */
const moves = new Map([['up', -1], ['down', 1], ['left', -1], ['right', 1]]);

/**
 * Where a key takes the cursor, unless it picks what is there: ← and → go along the levels of effort where there are any.
 * @param {TerminalDialog} dialog
 * @param {Steps[number]} key
 * @returns {Place}
 */
function takenTo(dialog, key) {
  const { row, level } = cursorOf(dialog);
  const by = moves.get(key) ?? 0;
  const isAlongLevels = dialog.effort !== undefined && (key === 'left' || key === 'right');
  return isAlongLevels ? { row, level: level + by } : { row: row + by, level };
}

/**
 * Whether a key has taken the cursor where the next one is meant to be pressed: a terminal may lose an arrow, or count one that it
 * shows nothing of, and the next would pick what nobody chose. One's own words go only where the cursor is on a line for them.
 * @param {TerminalDialog} now
 * @param {{ asked: TerminalDialog, before: TerminalDialog, key: Steps[number], next: Steps[number] }} step — asked: what the answer is
 *   to; before: what the terminal showed right before the key
 */
export function isWhereMeant(now, { asked, before, key, next }) {
  if (next === 'words') return now.options.find((option) => option.current)?.steps[0] === 'words';
  const { row, level } = takenTo(before, key);
  const cursor = cursorOf(now);
  if (cursor.row !== row || cursor.level !== level) return false;
  // on the way to it, and in one's own words, a row may be called otherwise by now; and what is out of view was not seen
  if (moves.has(next) || key === 'words') return true;
  const meant = rowsOf(asked)[row];
  return meant === outOfView || meant?.label === rowsOf(now)[row]?.label;
}
