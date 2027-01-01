// @ts-check
// What Claude Code's screen shows of its prompt box — the text in it, or its hint about the messages waiting in its queue — and of a
// list that is longer than the terminal has room for.
import { isSameDrawn, squash, startsDrawn, withoutStyles } from './agent-terminal.js';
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
 * or a dialog is open), or may show a part of a taller draft alone.
 * @param {string} screen
 * @returns {string | undefined}
 */
export function inputBox(screen) {
  const box = boxOn(screen);
  return box !== undefined && isWhole(box) ? box.text : undefined;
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

/** Whether a part of that draft may be out of view, over what shows or under it. @param {string} screen */
export function isBoxInPart(screen) {
  const box = boxOn(screen);
  return box !== undefined && !isWhole(box);
}

/** Whether that draft is a command for the shell. @param {string} screen */
export function isBoxForShell(screen) {
  return boxOn(screen)?.isForShell === true;
}

/** How many letters of the draft may be out of view behind the edge of a low terminal. @param {string} screen */
export function lettersBelowBox(screen) {
  return boxOn(screen)?.lettersBelow ?? 0;
}

/**
 * Whether the box goes down to the last line on the screen. The view of a pane that is scrolled up in herdr may end within it, too.
 * @param {string} screen
 */
export function isBoxAtTheEdge(screen) {
  return boxOn(screen)?.under === 'edge';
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
  // of several that end alike it is the latest: the one written down, unless the page typed that, and maybe another since
  const isPages = typed.some((text) => isSameDrawn(text, written ?? ''));
  const known = isPages ? [...ofTranscript, ...typed] : [...typed, ...ofTranscript];
  const asItStands = known.findLast((text) => showsAsItIs(box, text));
  if (asItStands !== undefined) return asItStands;
  if (squash(box.text).search(anyMark) === -1) return isWhole(box) ? box.text : undefined;
  return (holdsPaste(box.text) ? ofTranscript : known).findLast((text) => showsByMarks(box, text));
}

/** @param {BoxInView} box @param {string} text */
function showsAsItIs({ text: shown, isCutAbove, under, lettersBelow }, text) {
  if (under === 'more') return false;
  if (under === 'rule' && !isCutAbove) return isSameDrawn(shown, text);
  return isEndOf(shown, text, lettersBelow) && (isCutAbove || startsDrawn(text, shown));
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
function showsByMarks({ text, isCutAbove, under }, known) {
  const shown = squash(text);
  const letters = squash(known);
  const [before = '', ...others] = shown.split(anyMark);
  const breaks = [...shown.matchAll(breaksTold)].reduce((sum, [, count]) => sum + Number(count), 0);
  return under !== 'more' && (isCutAbove || letters.startsWith(before)) && letters.endsWith(others.at(-1) ?? '') && known.split('\n').length > breaks;
}

/**
 * @typedef {object} BoxInView
 * @property {string} text — the lines in view joined by spaces, the ! of a shell command before them
 * @property {boolean} isForShell
 * @property {boolean} isCutAbove — whether the draft has more over them, out of view
 * @property {'rule' | 'more' | 'edge'} under — what is under them: the rule of the box, one that tells of more lines, or the edge of a low
 *   terminal, which has no room for either
 * @property {number} lettersBelow — so many of the draft at most are out of view behind that edge
 */

/** Whether all of the draft is in view: at the edge of a terminal there is no telling, unless the box is empty. @param {BoxInView} box */
const isWhole = ({ text, isCutAbove, under }) => !isCutAbove && (under === 'rule' || (under === 'edge' && text === ''));

/**
 * Claude Code's prompt box, between its two rules: opened by ❯, or by the ! of a shell command, which stands in the mark's place,
 * or — its first lines out of view — by neither.
 * @param {string} screen
 * @returns {BoxInView | undefined}
 */
function boxOn(screen) {
  const lines = screen.replace(/\n$/, '').split('\n');
  const [top, bottom] = lastRules(lines);
  if (top === undefined) return undefined;
  if (bottom === undefined) return boxTallerThanScreen(lines, top) ?? boxOverTheEdge(lines, top);
  const [first = '', ...rest] = lines.slice(top + 1, bottom);
  const isCutAbove = linesOutOfView.test(lines[top] ?? '');
  const isDialog = dialogKeys.test(joined(lines.slice(bottom + 1)));
  const isBox = first.trimStart().startsWith('❯') || (!isDialog && (isCutAbove || opening.test(first.trimStart())));
  if (!isBox) return undefined;
  // the mark stands under the beginning of the rule. The first line in view of a draft may open with a !, too, two blanks in
  const isForShell = first.startsWith('!', lines[top]?.search(/\S/));
  return { text: textOf([first, ...rest]), isForShell, isCutAbove, under: linesOutOfView.test(lines[bottom] ?? '') ? 'more' : 'rule', lettersBelow: 0 };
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
  // the lines of an answer are as far in, and so is a rule of its own; and the one over a box tells how many lines are out of view
  const isRuleOfBox = lines[bottom]?.startsWith('─') === true && !linesOutOfView.test(lines[bottom]);
  const isDraft = isRuleOfBox && bottom > 0 && (isCutAbove ? [first, ...rest] : rest).every(isTwoBlanksIn);
  // over a question, or in the conversation's own view, an answer may fill the screen, too
  const isOfAnother = dialogKeys.test(joined(footer)) || footer.some((line) => transcriptFooter.test(line));
  const isFooter = joined(footer) !== '' && footer.every(isTwoBlanksIn) && !isOfAnother;
  if (!isDraft || !isFooter) return undefined;
  // the line under the box tells of a shell command whose ! is out of view with its first line
  const isForShell = isCutAbove ? footer.some((line) => shellFooter.test(line)) : first.startsWith('!');
  return { text: (isCutAbove && isForShell ? '! ' : '') + textOf([first, ...rest]), isForShell, isCutAbove, under: 'rule', lettersBelow: 0 };
}

/** The rows of a terminal that the rule under the box may have no room in, on the alternate screen. */
const lowRows = 11;
/** The lines of a draft that the box has in view at most in such a one, or would have, were it not for the edge. */
const linesInLow = 3;
/** One of the last answers of a question asked in the box's place, which a rule parts from the first ones. A draft may be a list: that opens with 1. */
const answerRow = /^❯\s+(?!1\.)\d+\.\s/;

/**
 * That box in a low terminal, on the alternate screen: there is room for the rule over it, and for some lines of the draft down to the
 * edge.
 * @param {readonly string[]} lines — the screen's
 * @param {number} top — the only rule among them
 * @returns {BoxInView | undefined}
 */
function boxOverTheEdge(lines, top) {
  const rows = lines.slice(top + 1);
  const [first = '', ...rest] = rows;
  const width = lines[top]?.startsWith('─') === true ? lines[top].length : 0;
  const isCutAbove = linesOutOfView.test(lines[top] ?? '');
  const isDraft = (opening.test(first) ? !answerRow.test(first) : isCutAbove && isTwoBlanksIn(first)) && rest.every(isTwoBlanksIn);
  if (lines.length > lowRows || width === 0 || rows.length > linesInLow || !isDraft) return undefined;
  return { text: textOf(rows), isForShell: first.startsWith('!'), isCutAbove, under: 'edge', lettersBelow: (linesInLow - rows.length) * width };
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

/**
 * Text drawn faint — dim or, in a light theme, grey — up to the next escape, where its style is reset or the line ends, and the letter
 * under the cursor before it.
 */
const faintText = /(?:\u001b\[7m[^\u001b]+\u001b\[0m)?\u001b\[(?:2|38;5;(?:8|23[2-9]|24\d|25[0-5])|38;2;(?!0;|255;)(\d+);\1;\1)m[^\u001b]*/g;
/** The mark that opens the box, with its styles. */
const styledMark = /^(?:\s|\u001b\[[\d;]*m)*[❯!]/;

/** The box's first line without what is faint in it. Its mark is so, too, while Claude works. @param {string} line — with its escape sequences */
function withoutFaint(line) {
  const [mark = ''] = styledMark.exec(line) ?? [];
  return mark + line.slice(mark.length).replace(faintText, '');
}

/** What Claude Code's empty prompt box tells while messages wait in its queue. */
const queuedHint = /^\s*❯\s+Press up to edit queued messages\s*$/;
/**
 * That in a style of its own, dim or grey, but for the letter under the cursor. A draft of those words has none. The mark before it is
 * grey, too, while Claude works.
 */
const styledHint = /\u001b\[(?!0?m)[\d;]*m(?:❯\s+)?P?ress up to edit queued messages/;
/** A style, other than that of the cursor. */
const anyStyle = /\u001b\[(?!(?:0|7|27)?m)[\d;]*m/;

/**
 * Whether the box's first line is that hint. A terminal without colours shows no difference to a draft of those words.
 * @param {string} styled — the screen with its escape sequences
 * @param {number} at — that line's place
 */
function isHintAt(styled, at) {
  const line = styled.split('\n')[at] ?? '';
  return queuedHint.test(withoutStyles(line)) && (styledHint.test(line) || !anyStyle.test(styled));
}

/**
 * The screen as text, from what the terminal shows with its styles: what Claude Code draws faint in its prompt box — a reply it
 * suggests, or the rest of a shell command that it ran before, which Tab takes, or its hint about the queue — is not in the box, and is
 * left out, the box as empty as it is.
 * @param {string} styled — the screen with its escape sequences, as herdr reads it in ansi
 * @returns {string} — as herdr reads the screen in text
 */
export function plainScreen(styled) {
  const plain = withoutStyles(styled);
  const plainLines = plain.split('\n');
  const at = promptLine(plainLines);
  if (at === undefined) return plain;
  if (isHintAt(styled, at)) return plainLines.with(at, '❯').join('\n');
  const lines = styled.split('\n');
  return withoutStyles(lines.with(at, withoutFaint(lines[at] ?? '')).join('\n'));
}

/**
 * Whether messages wait in Claude Code's queue, as its empty prompt box tells: its line alone — the conversation over it
 * may well hold these words.
 * @param {string} styled — the screen with its escape sequences, as herdr reads it in ansi
 * @returns {boolean}
 */
export function holdsQueued(styled) {
  const at = promptLine(withoutStyles(styled).split('\n'));
  return at !== undefined && isHintAt(styled, at);
}

/**
 * Where the prompt box's first line is, opened by ❯ or ! under the rule over it; none while the box is not on the screen.
 * @param {readonly string[]} lines — the screen's, as text
 * @returns {number | undefined}
 */
function promptLine(lines) {
  const [top] = lastRules(lines);
  return top !== undefined && opening.test((lines[top + 1] ?? '').trimStart()) ? top + 1 : undefined;
}

/**
 * The lines over the prompt box and its rule; none while the box is not on the screen.
 * @param {readonly string[]} lines — the screen's, as text
 */
export function linesOverBox(lines) {
  const at = promptLine(lines);
  return at === undefined ? undefined : lines.slice(0, at - 1);
}

/** How many columns a rule across the screen spans: the last one, of the box or of what is asked in its place. @param {string} screen */
export function ruleLength(screen) {
  const across = screen.split('\n').findLast((line) => /^─{8,}/.test(line));
  return across === undefined ? undefined : [...across].length;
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

/** What Claude Code tells, last of all that stands at the right edge over its box or under it, while a draft is in its stash. */
const stashNotice = /(?:^|\s)draft stashed$/;
/** The columns it leaves free there, beside the rules of the box. */
const rightMargin = 2;
/** Words in the box that may have a list open in the place of that: a command alone, the name of a file anywhere. */
const mayHaveList = /^\/\S*$|(?:^|\s)@/;

/**
 * Whether Claude Code has a draft in its stash. In the conversation the same words do not end at the edge.
 * @param {string} screen
 * @returns {boolean | undefined} — none: the screen does not tell, for its box is not there, or has a list open, maybe
 */
export function tellsOfStash(screen) {
  const lines = screen.split('\n').map((line) => line.trimEnd());
  const widest = Math.max(...lines.map((line) => (line.startsWith('─') ? [...line].length : 0)));
  if (widest > 0 && lines.some((line) => stashNotice.test(line) && [...line].length >= widest - rightMargin)) return true;
  const shown = shownInBox(screen);
  return shown === undefined || mayHaveList.test(shown) ? undefined : false;
}

/** What Claude Code says over its box, by a line or two, while a draft in that has the keys and what it asks waits till the draft is gone. */
const waitsForDraft = /(?:^| )Send or clear your message to answer\b/;
const linesBetween = 4;

/**
 * Whether what Claude Code asks may wait for the draft in its box to be gone. A tall draft on the terminal's own screen leaves nothing of what
 * is over the box in view; and the conversation may show the same words. So it does only if Claude Code waits for an answer by its own account.
 * @param {string} screen
 */
export function mayAskBehindDraft(screen) {
  return topOfDraft(screen) === 0 || linesOverDraft(screen) !== undefined;
}

/**
 * What stands over a draft in the box that something asked waits for, down to the words that say so. The question comes last there.
 * @param {string} screen
 * @returns {readonly string[] | undefined} — none: nothing waits, or what is over the box is out of view
 */
export function linesOverDraft(screen) {
  const lines = screen.split('\n');
  const top = topOfDraft(screen) ?? 0;
  const at = lines.findLastIndex((_, at) => at < top && at >= top - linesBetween && waitsForDraft.test(joined(lines.slice(at, top))));
  return at === -1 ? undefined : lines.slice(0, at);
}

/** Where the rule over a draft in the box is, 0 if that is out of view; none: there is no draft. @param {string} screen */
function topOfDraft(screen) {
  const shown = shownInBox(screen);
  if (shown === undefined || (shown === '' && !isBoxCutAbove(screen))) return undefined;
  const rules = lastRules(screen.split('\n'));
  return rules.length === 2 || isBoxAtTheEdge(screen) ? (rules[0] ?? 0) : 0;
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
