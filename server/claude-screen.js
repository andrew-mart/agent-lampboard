// @ts-check
// What Claude Code's screen shows of its prompt box — the text in it, or its hint about the messages waiting in its queue — and of a
// list that is longer than the terminal has room for.
import { isSameDrawn, squash, withoutStyles } from './agent-terminal.js';
import { isEndOf } from './prompt-box.js';

/**
 * The rule lines above and below Claude Code's prompt box. The top one may have words in it: the name of a session that was
 * given one, by /rename or as a branch, or "History 3/9" while its prompt history is browsed. Either tells how many lines
 * are out of view of a draft with more than the box has: "─── ↑ 5 more ───".
 */
const rule = /^\s*─{3,}(?: \S.* ─+)?\s*$/;
const linesOutOfView = /[↑↓] \d+ more/;
/** The keys a dialog tells under it: what is over them is no box. */
const dialogKeys = /\benter to \w+|\besc to (?:cancel|close|go back)\b/i;
/** The lines those take at most, in a narrow terminal. */
const footerLines = 3;
/** Lines run together: in a narrow terminal those keys break between two of their words. @param {readonly string[]} lines */
const joined = (lines) => lines.map((line) => line.trim()).join(' ');
/** Under the view of the whole conversation, Ctrl+O's, that takes the box's place: what Claude is at before it, "working · ". */
const transcriptFooter = /^\s*(?:\S[^·]* · )?Showing detailed transcript\b/;

/**
 * The text in Claude Code's prompt box, its lines joined by spaces; undefined when the box is not on the screen (a menu
 * or a dialog is open), or shows a part of a taller draft alone.
 * @param {string} screen
 * @returns {string | undefined}
 */
export function inputBox(screen) {
  const box = boxOn(screen);
  return box === undefined || box.isCutAbove || box.isCutBelow ? undefined : box.text;
}

/**
 * What Claude Code's prompt box shows: its text, or the part in view of a draft taller than the box.
 * @param {string} screen
 * @returns {string | undefined}
 */
export function shownInBox(screen) {
  return boxOn(screen)?.text;
}

/** Whether the draft in Claude Code's prompt box begins out of view, over the part that shows. @param {string} screen */
export function isBoxCutAbove(screen) {
  return boxOn(screen)?.isCutAbove === true;
}

/** Whether that draft is a command for the shell. @param {string} screen */
export function isBoxForShell(screen) {
  return boxOn(screen)?.isForShell === true;
}

/**
 * The text in Claude Code's prompt box as it was put there. The box may show its end alone, or a mark for a part of it, and the breaks
 * of its lines look like those of the box: the exact words are those of a text known otherwise, if the box shows that.
 * @param {string} screen
 * @param {object} known
 * @param {readonly string[]} known.typed — by the page, the latest last: nothing of them was pasted
 * @param {string | undefined} known.written — by Claude Code, in its transcript
 * @returns {string | undefined} — none: there is no box on the screen, or it shows a part alone of a text not known
 */
export function textInBox(screen, { typed, written }) {
  const box = boxOn(screen);
  if (box === undefined) return undefined;
  const ofTranscript = written === undefined ? [] : [written];
  const asItStands = [...ofTranscript, ...typed].findLast((text) => showsAsItIs(box, text));
  if (asItStands !== undefined) return asItStands;
  if (squash(box.text).search(anyMark) === -1) return box.isCutAbove || box.isCutBelow ? undefined : box.text;
  const known = holdsPaste(box.text) ? ofTranscript : [...typed, ...ofTranscript];
  return known.findLast((text) => showsByMarks(box, text));
}

/** @param {BoxInView} box @param {string} text */
function showsAsItIs({ text: shown, isCutAbove, isCutBelow }, text) {
  if (isCutBelow) return false;
  return isCutAbove ? isEndOf(shown, text) : isSameDrawn(shown, text);
}

// As they are drawn (squash): the terminal breaks a mark at its edge as any other words
/** The mark that stands in the box for a pasted text of many lines, or letters. */
const pasteMark = /\[Pastedtext#\d+(?:\+\d+lines?)?\]/;
/** That, or the one for the middle of a text of more than ten thousand letters that was put back into the box. */
const anyMark = new RegExp(`${pasteMark.source}|\\[\\.{3}Truncatedtext#\\d+\\+\\d+lines\\.{3}\\]`);
/** The line breaks that a mark stands for. */
const breaksTold = /\[(?:Pasted|\.{3}Truncated)text#\d+\+(\d+)lines?/g;

/** Whether what the box shows has the mark of a paste in it. @param {string} shown */
export function holdsPaste(shown) {
  return pasteMark.test(squash(shown));
}

/**
 * Whether the box may show a text with marks for parts of it: what stands before them and behind them is of it, and it has as many
 * lines as they tell of.
 * @param {BoxInView} box
 * @param {string} known
 */
function showsByMarks({ text, isCutAbove, isCutBelow }, known) {
  const shown = squash(text);
  const letters = squash(known);
  const [before = '', ...others] = shown.split(anyMark);
  const breaks = [...shown.matchAll(breaksTold)].reduce((sum, [, count]) => sum + Number(count), 0);
  return !isCutBelow && (isCutAbove || letters.startsWith(before)) && letters.endsWith(others.at(-1) ?? '') && known.split('\n').length > breaks;
}

/**
 * @typedef {object} BoxInView
 * @property {string} text — the lines in view joined by spaces, the ! of a shell command before them
 * @property {boolean} isForShell
 * @property {boolean} isCutAbove — whether the draft has more over them, out of view
 * @property {boolean} isCutBelow — or under them
 */

/**
 * Claude Code's prompt box, between its two rules: opened by ❯, or by the ! of a shell command, which stands in the mark's place,
 * or — its first lines out of view — by neither.
 * @param {string} screen
 * @returns {BoxInView | undefined}
 */
function boxOn(screen) {
  const lines = screen.split('\n');
  const [top, bottom] = lastRules(lines);
  if (top === undefined) return undefined;
  if (bottom === undefined) return boxTallerThanScreen(lines, top);
  const [first = '', ...rest] = lines.slice(top + 1, bottom);
  const isCutAbove = linesOutOfView.test(lines[top] ?? '');
  const isDialog = dialogKeys.test(joined(lines.slice(bottom + 1)));
  const isBox = first.trimStart().startsWith('❯') || (!isDialog && (isCutAbove || opening.test(first.trimStart())));
  if (!isBox) return undefined;
  // the mark stands under the beginning of the rule. The first line in view of a draft may open with a !, too, two blanks in
  const isForShell = first.startsWith('!', lines[top]?.search(/\S/));
  return { text: textOf([first, ...rest]), isForShell, isCutAbove, isCutBelow: linesOutOfView.test(lines[bottom] ?? '') };
}

/**
 * That box where Claude Code does not draw on the alternate screen: it draws a draft whole there, and of one taller than the terminal
 * the rule over it is scrolled away. All down to the other rule is the draft then, each line but its first two blanks in.
 * @param {readonly string[]} lines — the screen's
 * @param {number} bottom — the only rule among them
 * @returns {BoxInView | undefined}
 */
function boxTallerThanScreen(lines, bottom) {
  const [first = '', ...rest] = lines.slice(0, bottom);
  const footer = lines.slice(bottom + 1);
  const isCutAbove = !opening.test(first);
  // the lines of an answer are as far in, and so is a rule of its own
  const isRuleOfBox = lines[bottom]?.startsWith('─') === true;
  const isDraft = isRuleOfBox && bottom > 0 && (isCutAbove ? [first, ...rest] : rest).every(isTwoBlanksIn);
  // over a question, or in the conversation's own view, an answer may fill the screen, too
  const isOfAnother = dialogKeys.test(joined(footer)) || footer.some((line) => transcriptFooter.test(line));
  const isFooter = joined(footer) !== '' && footer.every(isTwoBlanksIn) && !isOfAnother;
  if (!isDraft || !isFooter) return undefined;
  // the line under the box tells of a shell command whose ! is out of view with its first line
  const isForShell = isCutAbove ? footer.some((line) => shellFooter.test(line)) : first.startsWith('!');
  return { text: (isCutAbove && isForShell ? '! ' : '') + textOf([first, ...rest]), isForShell, isCutAbove, isCutBelow: false };
}

/** How the draft's first line opens: with the box's mark, or the ! of a shell command in its place. */
const opening = /^(?:❯|!(?:\s|$))/;
/** What stands under the box of such a command. */
const shellFooter = /^\s*! for shell mode\b/;

/** Whether a line is as far in as those of a draft, or blank. @param {string} line */
const isTwoBlanksIn = (line) => /^(?: {2}|\s*$)/.test(line);

/** The lines of the box run together, without its mark. @param {readonly string[]} lines */
const textOf = (lines) => lines.map((line) => line.trim()).join(' ').replace(/^❯/, '').trim();

/**
 * Whether the screen ends with the keys of a dialog. Of one taller than the screen it shows nothing else that tells it.
 * @param {string} screen
 */
export function endsInDialogKeys(screen) {
  return dialogKeys.test(joined(screen.trimEnd().split('\n').slice(-footerLines)));
}

/** Whether the screen shows the transcript in the box's place. @param {string} screen */
export function showsTranscript(screen) {
  return screen.trimEnd().split('\n').slice(-footerLines).some((line) => transcriptFooter.test(line));
}

/** Dim text — SGR 2 — up to the next escape: where its style is reset, or the line ends. */
const dimText = /\u001b\[2m[^\u001b]*/g;

/**
 * The screen as text, from what the terminal shows with its styles: what Claude Code draws dim in its prompt box — a
 * reply it suggests, which Tab takes — is not in the box, and is left out, the box as empty as it is.
 * @param {string} styled — the screen with its escape sequences, as herdr reads it in ansi
 * @returns {string} — as herdr reads the screen in text
 */
export function plainScreen(styled) {
  const plain = withoutStyles(styled);
  const at = promptLine(plain.split('\n'));
  if (at === undefined) return plain;
  const lines = styled.split('\n');
  return withoutStyles(lines.with(at, (lines[at] ?? '').replace(dimText, '')).join('\n'));
}

/** What Claude Code's empty prompt box tells — dim — while messages wait in its queue. */
const queuedHint = /^\s*❯\s+Press up to edit queued messages\s*$/;

/**
 * Whether messages wait in Claude Code's queue, as its empty prompt box tells: its line alone — the conversation over it
 * may well hold these words.
 * @param {string} styled — the screen with its escape sequences, as herdr reads it in ansi
 * @returns {boolean}
 */
export function holdsQueued(styled) {
  const lines = withoutStyles(styled).split('\n');
  const at = promptLine(lines);
  return at !== undefined && queuedHint.test(lines[at] ?? '');
}

/**
 * Where the prompt box's first line is, opened by ❯ under the rule over it; none while the box is not on the screen.
 * @param {readonly string[]} lines — the screen's, as text
 * @returns {number | undefined}
 */
function promptLine(lines) {
  const [top] = lastRules(lines);
  return top !== undefined && (lines[top + 1] ?? '').trimStart().startsWith('❯') ? top + 1 : undefined;
}

/**
 * Where the last two rules of the screen are: the box is between them. One in the draft itself stands further in.
 * @param {readonly string[]} lines
 * @returns {number[]}
 */
function lastRules(lines) {
  const rules = lines.flatMap((line, index) => (rule.test(line) ? [index] : []));
  const indent = lines[rules.at(-1) ?? -1]?.search(/\S/);
  return rules.filter((index) => lines[index]?.search(/\S/) === indent).slice(-2);
}

/** A line that stands in a list for the rows the terminal has no room for, over those in view or under them. */
const outOfViewRows = /^\s*([↑↓]) (\d+) more\s*$/;

/**
 * The lines of a list without those that tell how many of its rows are out of view, and that number: "↑ 4 more", "↓ 7 more".
 * @param {readonly string[]} lines
 */
export function rowsInView(lines) {
  const told = lines.flatMap((line) => {
    const [, side, count] = outOfViewRows.exec(line) ?? [];
    return side === undefined ? [] : [{ side, count: Number(count) }];
  });
  return {
    inView: lines.filter((line) => !outOfViewRows.test(line)),
    above: told.find(({ side }) => side === '↑')?.count ?? 0,
    below: told.find(({ side }) => side === '↓')?.count ?? 0,
  };
}
