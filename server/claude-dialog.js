// @ts-check
// A choice Claude Code waits for, read off its terminal: its AskUserQuestion dialog — the tabs of several questions, the
// question, numbered answers with a line under each — or the review of the answers before they are sent. The dialog
// takes the prompt box's place, between a rule above it and its footer ("Enter to select · … · Esc to cancel") — or, in
// the review, the bottom of the screen; a rule inside it sets apart its last answers ("Chat about this"). Some are
// drawn their own way: the /model picker; lists with no digits — /mcp's servers, a server's tools, /cd's question
// whether to move to a folder the session has not worked in — and /mcp's page of a tool, with nothing to choose; and
// /rewind's messages and its confirmation of one (rewind.js). Each answer comes with the keys Claude Code takes for it.
import { endsInDialogKeys, isBoxCutAbove, isBoxForShell, lettersBelowBox, linesOverDraft, rowsInView, showsTranscript, shownInBox } from './claude-screen.js';
import { besideQuestions, byArrows, byDigits, cancelling, digitOf, effortLevels, goingBack, isOutOfView, labelAndDetail, onRow, rowsOver, toNext, toNextRow, toPrevious, toRowsOutOfView, wholeList } from './dialog-steps.js';
import { rewindDialog } from './rewind.js';

/**
 * @typedef {import('./dialog-steps.js').ScreenOption} ScreenOption
 * @typedef {import('./dialog-steps.js').Steps} Steps
 * @typedef {import('./dialog-steps.js').TerminalDialog} TerminalDialog
 * @typedef {import('./dialog-steps.js').TerminalWay} TerminalWay
 * @typedef {Pick<TerminalDialog, 'options' | 'ways'>} OptionsAndWays
 */

/** The edge of what is asked, or a rule in it. A line of dashes in a file to be written is set in further, under the number of its line. */
const rule = /^ {0,2}[─▔]{4,}\s*$/;
/** The edge of a screen of its own, which may have rules in it: a plan stands over the one above what to do with it. */
const ownEdge = /^▔{4,}\s*$/;
// later versions write it, and the other footers here, in lower case
const footerLine = /Enter to select|Esc to cancel/i;
/** A footer where Esc goes back to the screen before — /mcp's, under its first — not out of the dialog. */
const escBack = /Esc to (?:go )?back/i;
/** Where a preview's frame starts on an answer's line, after a gap. */
const previewFrame = /(?<=\s{3})[┌│└]/;
/** A numbered answer: under the cursor ❯, or at the edge beyond which there are more, ↑ or ↓; with its box, in a question of several. */
const optionLine = /^\s*(?:(❯)|[↑↓])?\s*(\d+)\.\s+(?:\[([ ✔])\]\s+)?(.*\S)\s*$/;
/** How many of a question's answers are out of view, over those in it and under them together. */
const optionsOutOfView = /^\s*\+(\d+) more options?\b/;
/** The line over a question of AskUserQuestion: what it is about, in Claude Code 2.1.358 after "Ask", before that after a box. */
const questionHead = /^(?:Ask|←|[☐☒✔])\s/;
/** The same with the tabs of several: between ← and →, or after "Ask" and a gap. */
const questionTabs = /^(?:←|Ask\s{2,}\S)/;
/** What stands on a question's line for one's own words with none on it yet; and on a plan's, for what to change in it. */
const emptyLine = /^Type something/;
const onPlanLine = 'Tell Claude what to change';
/** The key told under a plan's line: what is typed there turns the plan down, or goes along with it. */
const feedbackKey = /shift\+tab to approve with this feedback/i;
/** A list with no digits — /mcp's, /cd's yes or no — goes along with the arrows; its footer tells them, or Enter alone. */
const listFooter = /↑\/↓ to navigate|Enter to confirm/i;
/** The row under the cursor, up to where its text starts. */
const cursorRow = /^\s*❯\s+(?=\S)/;
/** A row up to its name: the cursor, and a mark — ✔ ✘ … ⚠, a server's state — where it has them. */
const beforeName = /^\s*(?:❯\s+)?(?:([^\p{L}\p{N}\s])\s+)?/u;
/** The mark of the one in use: in a list without marks, too, one row may have it. */
const inUse = '✔';
/** The keys told while the cursor is on a switch. */
const switchKeys = /space to toggle/i;
/** A key told under a dialog, with what it does there. */
const keyTold = /(?:\b(?:enter|esc|tab|space|(?:ctrl|shift)\+\w+)|[↑←]\/[↓→]) to\b/i;
/** The keys told under a permission while the cursor is on no words to change: Tab opens a note there, or no answer has any. */
const offWords = /\btab to\b|\benter to (?:confirm|select)\b/i;
/** A screen with nothing to choose — a tool opened in /mcp — has this alone under it. */
const backOnly = /^\s*Esc to go back\s*$/i;
/** How far from the terminal's edge a line may end and still have been broken there: a word that did not fit. */
const edgeSlack = 20;

/**
 * A line with the one under it: in a narrow terminal the keys told under a dialog break between two of their words.
 * @param {readonly string[]} lines
 * @param {number} at
 */
const withNext = (lines, at) => `${(lines[at] ?? '').trimEnd()} ${(lines[at + 1] ?? '').trim()}`;

/**
 * @param {string} screen
 * @returns {TerminalDialog | undefined}
 */
export function choiceDialog(screen) {
  if (shownInBox(screen) !== undefined) return undefined;
  // /rewind's screens, the /model picker, /mcp's lists and pages: each drawn its own way
  return rewindDialog(screen) ?? modelDialog(screen) ?? cursorList(screen) ?? pageToGoBackFrom(screen) ?? numberedDialog(screen);
}

/** The keys told under what is asked, once that takes them. */
const keysOnceOpen = 'enter to select · esc to cancel';

/**
 * What waits for the draft in the box to be gone, and stands over that meanwhile, with no cursor and no keys under it. It is made out as it
 * will stand in the place of the box: the cursor on its first answer.
 * @param {string} screen
 * @returns {TerminalDialog | undefined} — none: nothing waits so, or its beginning is out of view
 */
export function questionOverDraft(screen) {
  const lines = linesOverDraft(screen) ?? [];
  const top = topOf(lines, lines.length);
  const column = columnOfNumber(lines.findLast((line) => optionLine.test(line)) ?? '');
  const first = lines.findIndex((line, at) => at > top && optionLine.test(line) && columnOfNumber(line) === column);
  const underCursor = (/** @type {string} */ line) => `${line.slice(0, column - 2)}❯ ${line.slice(column)}`;
  return numberedDialog([...lines.map((line, at) => (at === first ? underCursor(line) : line)), keysOnceOpen].join('\n'));
}

/**
 * Numbered answers under what is asked: one of AskUserQuestion's questions, the review of its answers, whether to run a command.
 * @param {string} screen
 * @returns {TerminalDialog | undefined}
 */
function numberedDialog(screen) {
  const lines = screen.split('\n');
  const { end, keys } = endOf(lines);
  const top = end < 0 ? -1 : topOf(lines, end);
  if (top < 0) return undefined;
  const { over, said, list, under, isBesidePreviews } = rowsIn(lines.slice(top + 1, end));
  if (list.length === 0) return undefined;
  const isOneOfSeveral = said.some((line) => questionTabs.test(line));
  const hasLine = hasLineForWords(said, list);
  const line = hasLine ? list.length - 1 : Number.POSITIVE_INFINITY;
  const rows = [...list, ...under];
  const takesDigits = !isBesidePreviews && said[0] !== 'Switch model?' && (hasLine || offWords.test(keys));
  const { options, ways } = list.some((answer) => answer.checked !== undefined)
    ? tickedAnswers(rows, { line, isOneOfSeveral })
    : pickedAnswers(rows, { line, isOneOfSeveral, takesDigits });
  // of what to do with a plan a very low terminal shows the row under the cursor alone, with no word of the others
  const goesOn = !hasLine && options.length === 1;
  return {
    lines: said,
    question: isOneOfSeveral ? said.at(-1) : [...lines.slice(beginningOf(lines, top), top + 1), ...over].join('\n'),
    options,
    rows,
    ways: [...toRowsOutOfView(rows, list.length), ...(goesOn ? [toNextRow(rows)] : []), ...ways, wayOut(keys)],
  };
}

/**
 * What stands between a dialog's edge and its end: the lines over its answers, and what they say; the list of its answers, those out of view
 * among them; the rows under them — the one that goes on from a question of several, which has no number, and what a rule sets apart; and
 * whether they are drawn beside previews.
 * @param {readonly string[]} body
 */
function rowsIn(body) {
  /** @type {string[]} */
  const said = [];
  /** @type {ScreenOption[]} */
  const rows = [];
  /** Where the rows under the answers begin. @type {number | undefined} */
  let end;
  /** Once there is a rule under the answers, what comes unnumbered after it ("Chat about this" beside previews) is no answer. */
  let isRuled = false;
  const outOfView = body.map((line) => Number(optionsOutOfView.exec(line)?.[1] ?? 0)).find((count) => count > 0) ?? 0;
  const { inView, below } = rowsInView(body.filter((line) => !optionsOutOfView.test(line)));
  const isAnswer = answersAmong(inView);
  const boxColumn = inView.find((line) => isAnswer(line) && hasBox(line))?.indexOf('[') ?? -1;
  // answers drawn beside previews: the column the previews' frame starts in, which no description reaches
  const frames = inView.flatMap((line) => (isAnswer(line) && previewFrame.test(line) ? [line.search(previewFrame)] : []));
  const previewColumn = Math.min(Number.POSITIVE_INFINITY, ...frames);
  for (const line of inView) {
    const text = line.trim();
    const option = isAnswer(line) ? optionLine.exec(line) : null;
    const onward = rowGoingOn(line, boxColumn);
    const last = rows.at(-1);
    if (rule.test(line)) isRuled = last !== undefined;
    if (isRuled || onward !== undefined) end ??= rows.length;
    if (text === '' || rule.test(line)) continue;
    if (option !== null) rows.push(optionOf(option));
    else if (onward !== undefined) rows.push({ label: onward, current: text.startsWith('❯') });
    // the question beside previews is set off by a bar
    else if (last === undefined) said.push(text.replace(/^│\s?/, ''));
    // a line far in is the previews' column — their frame, the note on notes — not a description
    else if (!isRuled && indentOf(line) < previewColumn) rows[rows.length - 1] = { ...last, detail: last.detail === undefined ? text : `${last.detail} ${text}` };
  }
  const answers = rows.slice(0, end);
  const above = rowsOver(answers);
  return {
    over: inView.slice(0, inView.findIndex(isAnswer)),
    said,
    // one line tells of all that are out of view, or one of those over the others and one of those under them
    list: answers.length === 0 ? [] : wholeList(answers, { above, below: below + Math.max(0, outOfView - above) }),
    under: rows.slice(answers.length),
    isBesidePreviews: frames.length > 0,
  };
}

/**
 * Which numbered lines are answers: those with their number in the column of the one under the cursor or, the cursor being on a row without
 * a number, of one with a box. What is asked may begin with a number, too, but is set in less, and what is told of an answer further.
 * With no cursor in view none is one: nobody knows what a key would come to.
 * @param {readonly string[]} body
 * @returns {(line: string) => boolean}
 */
function answersAmong(body) {
  const numbered = body.filter((line) => optionLine.test(line));
  const known = numbered.findLast((line) => optionLine.exec(line)?.[1] !== undefined) ?? numbered.findLast(hasBox);
  return (line) => known !== undefined && optionLine.test(line) && columnOfNumber(line) === columnOfNumber(known);
}

/** Where the number of an answer stands on its line. @param {string} line */
const columnOfNumber = (line) => line.search(/\d/);

/**
 * Whether the last answer is the line for one's own words, as it is in a question, and in what to do with a plan. With the cursor
 * there, or under it, digits are typed into the words or do nothing, and so are ← and →: the arrows ↑ and ↓ go off it first.
 * @param {readonly string[]} said
 * @param {readonly ScreenOption[]} list
 */
function hasLineForWords(said, list) {
  const { label = '', detail = '' } = list.at(-1) ?? {};
  return questionHead.test(said[0] ?? '') || emptyLine.test(label) || isEmptyPlanLine({ label, detail }) || feedbackKey.test(detail);
}

/**
 * Whether an answer is a plan's line for what to change, with nothing typed there. In a narrow terminal it goes on in the line under it or,
 * under the cursor, is cut.
 * @param {Pick<ScreenOption, 'label' | 'detail'>} answer
 */
function isEmptyPlanLine({ label, detail = '' }) {
  return `${label} ${detail}`.startsWith(onPlanLine) || (label.endsWith('…') && onPlanLine.startsWith(label.slice(0, -1)));
}

/**
 * The answers of a question that takes one of them, and the ways to the questions beside it. A digit picks its answer, but not
 * beside previews, nor as it is asked whether to switch the model, nor where the cursor may be on words to change, which it would be
 * typed into; that of a line for one's own words opens it, and Enter sends them. A plan's line takes them once it is open: Enter with
 * none there turns the plan down.
 * @param {readonly ScreenOption[]} rows
 * @param {{ line: number, isOneOfSeveral: boolean, takesDigits: boolean }} question — line: the place of that for one's own words
 * @returns {OptionsAndWays}
 */
function pickedAnswers(rows, { line, isOneOfSeveral, takesDigits }) {
  const isOnLine = rows.findIndex((row) => row.current) >= line;
  /** @param {ScreenOption} row @param {number} at */
  const takesWords = (row, at) => at === line && (emptyLine.test(row.label) || (row.current && isEmptyPlanLine(row)));
  const given = takesDigits && !isOnLine ? byDigits(rows, takesWords) : byArrows(rows, { pick: (row, at) => (takesWords(row, at) ? ['words', 'enter'] : ['enter']) });
  const options = given.filter((row) => row.number !== undefined);
  if (!isOneOfSeveral) return { options, ways: [] };
  return { options, ways: isOnLine ? [toPrevious(onRow(rows, 0, ['left'])), toNext(onRow(rows, 0, ['right']))] : besideQuestions };
}

/**
 * The answers of a question that takes several, and the ways on from it. A digit ticks an answer, and ← and → go to the questions
 * beside it, only while the cursor is on an answer. The arrows go to an answer from anywhere else, and Space ticks it — but not one's
 * own words, which would take the Space: their digit does, from the answer over them. Words tick their line as they are typed; ↑ goes
 * off it then, for the next digit not to be one of them.
 * @param {readonly ScreenOption[]} rows — the answers, and the row that goes on in its place among them, without a number
 * @param {{ line: number, isOneOfSeveral: boolean }} question — line: the place of that for one's own words
 * @returns {OptionsAndWays}
 */
function tickedAnswers(rows, { line, isOneOfSeveral }) {
  const isOnAnswer = rows.findIndex((row) => row.current) < line;
  /** @param {ScreenOption} row @param {number} at @returns {Steps} */
  const stepsOf = (row, at) => {
    if (at === line && emptyLine.test(row.label)) return onRow(rows, at, ['words', 'up']);
    const digit = digitOf(row);
    if (isOnAnswer && digit !== undefined) return [digit];
    if (at === line) return digit === undefined ? [] : onRow(rows, line - 1, [digit]);
    return onRow(rows, at, [row.checked === undefined ? 'enter' : 'space']);
  };
  const given = rows.map((row, at) => ({ ...row, steps: stepsOf(row, at) }));
  const options = given.filter((row) => row.number !== undefined);
  const last = given[rows.findIndex((row) => row.number === undefined && !isOutOfView(row))];
  /** @type {TerminalWay | undefined} */
  const onward = last && { label: last.label, leaves: false, steps: last.steps };
  // with none ticked, the review it goes to would have nothing in it; one that is may be out of view
  const mayBeTicked = rows.some((row) => row.checked === true || isOutOfView(row));
  if (!isOneOfSeveral) return { options, ways: onward !== undefined && mayBeTicked ? [onward] : [] };
  if (isOnAnswer || onward === undefined) return { options, ways: besideQuestions };
  return { options, ways: [toPrevious(onRow(rows, 0, ['left'])), toNext(onward.steps)] };
}

/**
 * Whether the line is an answer with a box to tick: its question takes several.
 * @param {string} line
 */
function hasBox(line) {
  return optionLine.exec(line)?.[3] !== undefined;
}

/**
 * The row under the answers of a question of several that goes on from it — to the next question, or sending the answers —
 * standing where their boxes do, the cursor ❯ on it or not; a description stands further in.
 * @param {string} line
 * @param {number} boxColumn — where the answers' boxes stand; -1 for a question of one answer
 * @returns {'Next' | 'Submit' | undefined}
 */
function rowGoingOn(line, boxColumn) {
  const row = line.replace('❯', ' ');
  const name = row.trim();
  return indentOf(row) === boxColumn && (name === 'Next' || name === 'Submit') ? name : undefined;
}

/** Claude Code's effort levels, the least first: every model has them all. */
const claudeEfforts = ['low', 'medium', 'high', 'xhigh', 'max'];
/** The key that picks a model, and its effort, for the session alone: Enter would save them as the default of every session. */
const thisSession = 's';
/** To the model above and the one below, in a list with more than it shows. @type {readonly TerminalWay[]} */
const alongModels = [{ label: '↑ Previous', leaves: false, steps: ['up'] }, { label: '↓ Next', leaves: false, steps: ['down'] }];

/**
 * The effort in the /model picker, told by a line of its own under the models: "◐ Medium effort (default) ←/→ to adjust". It is that of
 * the model under the cursor, by the settings, until one is chosen.
 * @param {readonly string[]} lines
 * @returns {TerminalDialog['effort']} — none for a model whose effort is not set
 */
function effortIn(lines) {
  const set = lines.map((line) => /^\s*\S\s+(\w+) effort\b.*←\/→ to adjust/.exec(line)?.[1]?.toLowerCase()).find((level) => level !== undefined);
  const chosen = set === undefined ? -1 : claudeEfforts.indexOf(set);
  return chosen === -1 ? undefined : { levels: effortLevels(claudeEfforts, { chosen, pick: thisSession }) };
}

/**
 * The keys that choose the effort set, for it to go along with the cursor to another model: a step along the levels, and back.
 * @param {TerminalDialog['effort']} effort
 * @returns {Steps}
 */
function choosingAgain(effort) {
  if (effort === undefined) return [];
  return effort.levels.at(-1)?.current ? ['left', 'right'] : ['right', 'left'];
}

/**
 * The /model picker has scrolling arrows beside numbered rows and is answered with arrows, not option digits.
 * @param {string} screen
 * @returns {TerminalDialog | undefined}
 */
function modelDialog(screen) {
  const lines = screen.split('\n');
  const top = lines.findLastIndex((line) => line.trim() === 'Select model');
  if (top < 0) return undefined;
  const footer = lines.findIndex((line, at) => at > top && /(?:enter to set as default|↑\/↓ to navigate|to use this session only|enter to save)/i.test(line));
  if (footer < 0) return undefined;
  const keys = lines.slice(footer).join(' ').replace(/\s+/g, ' ').trim();
  if (!/esc to cancel/i.test(keys)) return undefined;
  if (!/(?:^|· )s to use this session only\b/i.test(keys)) {
    return { lines: ['Select model', 'Use the terminal to switch models with this key binding.'], options: [], ways: [goingBack] };
  }
  const { inView: body, above, below } = rowsInView(lines.slice(top + 1, footer));
  const models = body.flatMap(modelOf);
  if (!models.some((model) => model.current)) return undefined;
  const isCut = above + below > 0 || models[0]?.number !== '1' || body.some((line) => /^\s*(?:[↑↓]\s*\d+\.|…\s*\+\d+)/.test(line));
  const effort = effortIn(body);
  return {
    lines: ['Select model', 'Applies to this session only.'],
    options: byArrows(models, { pick: () => [thisSession] }).map((model) => (model.current ? model : { ...model, steps: [...choosingAgain(effort), ...model.steps] })),
    rows: wholeList(models, { above: rowsOver(models), below: 0 }),
    effort,
    // the page has a tick beside the models, which holds however the list is left
    ways: [...(isCut ? alongModels : []), { ...cancelling, label: 'Close' }],
    sessionOnly: true,
  };
}

/**
 * A model's row of the picker: its number and name and, after a gap, what it is for; none for any other line.
 * @param {string} line
 * @returns {ScreenOption[]}
 */
function modelOf(line) {
  const [, cursor, number, row] = /^\s*(?:([❯>])|[↑↓])?\s*(\d+)\.\s+(\S.*)$/.exec(line) ?? [];
  return row === undefined ? [] : [{ number, ...labelAndDetail(row.trim()), current: cursor !== undefined }];
}

/**
 * A list with no digits, gone along with the arrows under the cursor ❯ — /mcp's servers, a server's tools, the themes, /cd's
 * yes or no: what it is above the rows, each row its name and, after a gap, what it has. A numbered list is not one, nor a
 * question of several answers, the cursor on the row under them.
 * @param {string} screen
 * @returns {TerminalDialog | undefined}
 */
function cursorList(screen) {
  const lines = screen.split('\n');
  const footer = lines.findLastIndex((_, at) => listFooter.test(withNext(lines, at)));
  const top = lines.findLastIndex((line, at) => at < footer && rule.test(line));
  const { inView: body, above, below } = rowsInView(lines.slice(top + 1, footer));
  const chosen = chosenRow(body, withNext(lines, footer));
  if (footer < 0 || top < 0 || chosen === undefined || body.some(hasBox)) return undefined;
  const rows = body.filter((line) => isRowBeside(chosen, line));
  const options = rows.map((line) => ({ ...labelAndDetail(line.replace('❯', ' ').trim()), current: line === chosen }));
  const start = cursorRow.exec(chosen)?.[0].length ?? 0;
  const said = body.slice(0, body.indexOf(rows[0] ?? chosen)).filter((line) => line.trim() !== '' && indentOf(line) < start);
  const all = wholeList(options, { above, below });
  return { lines: said.map((line) => line.trim()), options: byArrows(options), rows: all, ways: [...toRowsOutOfView(all), wayOut(withNext(lines, footer))] };
}

/**
 * The row under the cursor. /memory marks the switch over its list as well: the keys told tell which of the two has it.
 * @param {readonly string[]} body — what the list's screen has over them
 * @param {string} keys
 */
function chosenRow(body, keys) {
  const marked = body.filter((line) => cursorRow.test(line) && !optionLine.test(line));
  return switchKeys.test(keys) ? marked[0] : marked.at(-1);
}

/**
 * Whether a line is a row of the list the chosen one is in. Their names start in one column, all of them with a mark before,
 * or none but the one in use; what else there is — a heading, the search ⌕, help — is no choice.
 * @param {string} chosen
 * @param {string} line
 */
function isRowBeside(chosen, line) {
  const [upToChosen = '', markOfChosen] = beforeName.exec(chosen) ?? [];
  const [upToName = '', mark] = beforeName.exec(line) ?? [];
  return upToName.length === upToChosen.length && (mark === undefined || mark === inUse || markOfChosen !== undefined);
}

/**
 * A screen with nothing to choose, to read and go back from with Esc — a tool opened in /mcp: what it says.
 * @param {string} screen
 * @returns {TerminalDialog | undefined}
 */
function pageToGoBackFrom(screen) {
  const lines = screen.split('\n');
  const footer = lines.findLastIndex((line) => backOnly.test(line));
  const top = lines.findLastIndex((line, at) => at < footer && rule.test(line));
  const edge = lines[top];
  if (footer < 0 || edge === undefined) return undefined;
  return { lines: unbroken(lines.slice(top + 1, footer), edge.trim().length), options: [], ways: [goingBack] };
}

/**
 * Lines as they were before the terminal broke them at its edge: one reaching near the edge goes on in the line under
 * it; blank lines go.
 * @param {readonly string[]} lines
 * @param {number} width — the terminal's
 * @returns {string[]}
 */
function unbroken(lines, width) {
  /** @type {string[]} */
  const joined = [];
  let broken = false;
  for (const line of lines) {
    const text = line.trim();
    const last = joined.at(-1);
    if (text !== '' && broken && last !== undefined) joined[joined.length - 1] = `${last} ${text}`;
    else if (text !== '') joined.push(text);
    broken = text !== '' && line.trimEnd().length >= width - edgeSlack;
  }
  return joined;
}

/** What Esc does there, as the footer tells: back to the screen before, or out of the dialog. @param {string} footer */
function wayOut(footer) {
  return escBack.test(footer) ? goingBack : cancelling;
}

/**
 * Where the dialog ends: at the keys told under it, or — the review of the answers has none, and there is no room for them in a very low
 * terminal — with its last choice, ending the screen. In a narrow terminal the keys take several lines, set in alike.
 * @param {readonly string[]} lines
 * @returns {{ end: number, keys: string }} — end: the line after the dialog; -1 when the screen ends in no dialog
 */
function endOf(lines) {
  const footer = lines.findLastIndex((_, at) => footerLine.test(withNext(lines, at)));
  if (footer < 0) {
    const last = lines.findLastIndex((line) => line.trim() !== '');
    const isChoice = optionLine.test(lines[last] ?? '') || feedbackKey.test(lines[last] ?? '');
    return { end: isChoice ? last + 1 : -1, keys: '' };
  }
  const isBroken = (line = '') => line.trim() !== '' && !optionLine.test(line) && indentOf(line) === indentOf(lines[footer] ?? '');
  let end = footer;
  for (let at = footer - 1; isBroken(lines[at]); at--) if (keyTold.test(lines[at] ?? '')) end = at;
  return { end, keys: lines.slice(end, footer + 2).map((line) => line.trim()).join(' ').trim() };
}

/**
 * The rule above the dialog: going up from its footer, the first rule with more than answers under it — the one that
 * sets apart its last answers has nothing else below it.
 * @param {readonly string[]} lines
 * @param {number} footer
 */
function topOf(lines, footer) {
  for (let at = footer - 1; at >= 0; at--) {
    if (!rule.test(lines[at] ?? '')) continue;
    const below = lines.slice(at + 1, footer).filter((line) => line.trim() !== '' && !rule.test(line));
    if (below.some((line) => optionLine.test(line)) && below.some((line) => !optionLine.test(line))) return at;
  }
  return -1;
}

/**
 * Where all that is asked begins: under the rule above the question or, that one being a rule within a screen of its own, under the edge
 * of that — out of view in a low terminal, all that is in view is of it.
 * @param {readonly string[]} lines
 * @param {number} top — the rule above the question
 */
function beginningOf(lines, top) {
  if (indentOf(lines[top] ?? '') === 0) return top + 1;
  return lines.findLastIndex((line, at) => at < top && ownEdge.test(line)) + 1;
}

/** The row under the cursor, up to the words on it. */
const beforeWords = /^\s*❯\s+(?:\d+\.\s+)?(?:\[[ ✔]\]\s+)?/;
/** What stands under one's own words on their line: how much is out of view, the row that goes on, a rule, or a plan's key for them. */
const underWords = /^\s*(?:↑ \d+ more lines?\b|(?:Next|Submit)\s*$|[─▔]{4,}\s*$|shift\+tab to approve\b)/i;

/**
 * One's own words where they are typed, as many of them as are in view though their question may not be: from the row under the cursor
 * or, that one out of view as well, from the screen's first line, down to what stands under them, or to its last.
 * @param {string} screen
 */
function ownWordsIn(screen) {
  const lines = screen.split('\n');
  const [first = '', ...rest] = lines.slice(Math.max(0, lines.findLastIndex((line) => cursorRow.test(line))));
  const under = rest.findIndex((line) => underWords.test(line));
  return [first.replace(beforeWords, ''), ...rest.slice(0, under === -1 ? undefined : under)].join('\n');
}

/** Claude Code's prompt box, or what it asks in the box's place. @type {import('./agent-terminal.js').PromptBox} */
export const claudeBox = {
  textIn: shownInBox,
  isCutAbove: isBoxCutAbove,
  lettersBelow: lettersBelowBox,
  isForShell: isBoxForShell,
  dialogOf: choiceDialog,
  // the transcript asks nothing, but takes the keys all the same
  asks: (screen) => choiceDialog(screen) !== undefined || (shownInBox(screen) === undefined && (endsInDialogKeys(screen) || showsTranscript(screen))),
  ownWordsIn,
};

/** @param {string} line */
function indentOf(line) {
  return line.length - line.trimStart().length;
}

/**
 * @param {RegExpExecArray} match — of optionLine
 * @returns {ScreenOption}
 */
function optionOf(match) {
  const [, cursor, number, tick, line = ''] = match;
  // beside previews the answer's line runs on into the preview's frame
  const label = line.replace(/\s{3,}[┌│└].*$/, '');
  return { number, label, checked: tick === undefined ? undefined : tick === '✔', current: cursor !== undefined };
}
