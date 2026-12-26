// @ts-check
// A choice Claude Code waits for, read off its terminal: its AskUserQuestion dialog — the tabs of several questions, the
// question, numbered answers with a line under each — or the review of the answers before they are sent. The dialog
// takes the prompt box's place, between a rule above it and its footer ("Enter to select · … · Esc to cancel") — or, in
// the review, the bottom of the screen; a rule inside it sets apart its last answers ("Chat about this"). Some are
// drawn their own way: the /model picker; lists with no digits — /mcp's servers, a server's tools, /cd's question
// whether to move to a folder the session has not worked in — and /mcp's page of a tool, with nothing to choose; and
// /rewind's messages and its confirmation of one (rewind.js). Each answer comes with the keys Claude Code takes for it.
import { endsInDialogKeys, isBoxCutAbove, showsTranscript, shownInBox } from './claude-screen.js';
import { arrows, besideQuestions, byArrows, byDigits, cancelling, cursorIn, digitOf, effortLevels, goingBack, toNext, toPrevious } from './dialog-steps.js';
import { rewindDialog } from './rewind.js';

/**
 * @typedef {import('./dialog-steps.js').Answer} Answer
 * @typedef {import('./dialog-steps.js').Steps} Steps
 * @typedef {import('./dialog-steps.js').TerminalDialog} TerminalDialog
 * @typedef {import('./dialog-steps.js').TerminalWay} TerminalWay
 * @typedef {Pick<TerminalDialog, 'options' | 'ways'>} Answers — of a question, and the ways on from it
 * @typedef {{ label: string, at: number }} RowGoingOn — under the answers of a question of several, the row that goes on from
 *   it: what it says, and how many answers are over it
 */

const rule = /^\s*[─▔]{4,}\s*$/;
// later versions write it, and the other footers here, in lower case
const footerLine = /Enter to select|Esc to cancel/i;
/** A footer where Esc goes back to the screen before — /mcp's, under its first — not out of the dialog. */
const escBack = /Esc to (?:go )?back/i;
/** Where a preview's frame starts on an answer's line, after a gap. */
const previewFrame = /(?<=\s{3})[┌│└]/;
const optionLine = /^\s*(❯)?\s*(\d+)\.\s+(?:\[([ ✔])\]\s+)?(.*\S)\s*$/;
/** The tabs over one of several questions: between ← and →, or — in Claude Code 2.1.358 — after "Ask" and a gap. */
const questionTabs = /^(?:←|Ask\s{2,}\S)/;
/** A list with no digits — /mcp's, /cd's yes or no — goes along with the arrows; its footer tells them, or Enter alone. */
const listFooter = /↑\/↓ to navigate|Enter to confirm/i;
/** The row under the cursor, up to where its text starts. */
const cursorRow = /^\s*❯\s+(?=\S)/;
/** A row up to its name: the cursor, and a mark — ✔ ✘ … ⚠, a server's state — where it has them. */
const beforeName = /^\s*(?:❯\s+)?(?:([^\p{L}\p{N}\s])\s+)?/u;
/** The mark of the one in use: in a list without marks, too, one row may have it. */
const inUse = '✔';
const editorKey = /ctrl\+g to edit/i;
/** The keys told while the cursor is on a switch. */
const switchKeys = /space to toggle/i;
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

/**
 * Numbered answers under what is asked: one of AskUserQuestion's questions, the review of its answers, whether to run a command.
 * @param {string} screen
 * @returns {TerminalDialog | undefined}
 */
function numberedDialog(screen) {
  const lines = screen.split('\n');
  const footer = endOf(lines);
  const top = footer < 0 ? -1 : topOf(lines, footer);
  if (top < 0) return undefined;
  const { said, options, goesOn, isBesidePreviews } = answersIn(lines.slice(top + 1, footer));
  if (options.length === 0) return undefined;
  const isTabbed = said.some((line) => questionTabs.test(line));
  const keys = withNext(lines, footer);
  const answers = options.some((option) => option.checked !== undefined)
    ? tickedAnswers(options, goesOn, isTabbed)
    : pickedAnswers(options, { keys, isTabbed, takesDigits: !isBesidePreviews && said[0] !== 'Switch model?' });
  return { lines: said, question: isTabbed ? said.at(-1) : undefined, options: answers.options, ways: [...answers.ways, wayOut(keys)] };
}

/**
 * What stands between a dialog's edge and its end: what it says, its answers, the row under them that goes on, and whether they
 * are drawn beside previews.
 * @param {readonly string[]} body
 */
function answersIn(body) {
  /** @type {string[]} */
  const said = [];
  /** @type {Answer[]} */
  const options = [];
  /** @type {RowGoingOn | undefined} */
  let goesOn;
  /** A rule under the answers: what comes after it unnumbered ("Chat about this" beside previews) is no answer. */
  let ruled = false;
  const boxColumn = body.find(hasBox)?.indexOf('[') ?? -1;
  // answers drawn beside previews: the column the previews' frame starts in, which no description reaches
  const frames = body.flatMap((line) => (optionLine.test(line) && previewFrame.test(line) ? [line.search(previewFrame)] : []));
  const previewColumn = Math.min(Number.POSITIVE_INFINITY, ...frames);
  for (const line of body) {
    const text = line.trim();
    const option = optionLine.exec(line);
    const last = options.at(-1);
    const onward = rowGoingOn(line, boxColumn);
    if (onward !== undefined) goesOn = { label: onward, at: options.length };
    if (rule.test(line)) ruled = last !== undefined;
    if (text === '' || rule.test(line)) continue;
    if (option !== null) options.push(optionOf(option));
    // the question beside previews is set off by a bar
    else if (last === undefined) said.push(text.replace(/^│\s?/, ''));
    // a line far in is the previews' column — their frame, the note on notes — not a description
    else if (onward === undefined && !ruled && indentOf(line) < previewColumn) options[options.length - 1] = { ...last, detail: last.detail === undefined ? text : `${last.detail} ${text}` };
  }
  return { said, options, goesOn, isBesidePreviews: frames.length > 0 };
}

/** Whether an answer is the line for one's own words, with none on it yet. @param {Answer} option */
const takesOwnWords = (option) => option.label.startsWith('Type something');

/**
 * The answers of a question that takes one of them, and the ways to the questions beside it. A digit picks its answer, but not
 * beside previews, nor as it is asked whether to switch the model. Nor does it with the cursor on the line for one's own words,
 * or under it: digits are typed into them there or do nothing, and ← and → go to no other question, until the arrows have gone
 * off that line. The key that takes the words to an editor tells of it, told only there — but of a plan, all the time.
 * @param {readonly Answer[]} options
 * @param {{ keys: string, isTabbed: boolean, takesDigits: boolean }} question — keys: told under it; isTabbed: one of several
 * @returns {Answers}
 */
function pickedAnswers(options, { keys, isTabbed, takesDigits }) {
  const isOnWords = editorKey.test(keys) && options[0]?.current === false;
  /** @param {Answer} option @returns {Steps} */
  const pick = (option) => (takesOwnWords(option) ? ['words', 'enter'] : ['enter']);
  const picked = takesDigits && !isOnWords ? byDigits(options, takesOwnWords) : byArrows(options, { pick });
  if (!isTabbed) return { options: picked, ways: [] };
  const offWords = isOnWords ? arrows(cursorIn(options), 0) : [];
  return { options: picked, ways: [toPrevious([...offWords, 'left']), toNext([...offWords, 'right'])] };
}

/**
 * The answers of a question that takes several, and the ways on from it. A digit ticks an answer, and ← and → go to the questions
 * beside it, only while the cursor is on an answer: one's own words, on the last line with a box, take them for letters, and
 * what is under them takes neither. The arrows go to an answer from there, and Space ticks it. One's own words tick their
 * line as they are typed; ↑ goes off it then, for the next digit not to be one of them.
 * @param {readonly Answer[]} options
 * @param {RowGoingOn | undefined} goesOn
 * @param {boolean} isTabbed — it is one of several questions
 * @returns {Answers}
 */
function tickedAnswers(options, goesOn, isTabbed) {
  /** The row an answer is on: the one that goes on may be over it. @param {number} at — its place among the answers */
  const rowOf = (at) => (goesOn !== undefined && at >= goesOn.at ? at + 1 : at);
  const current = options.findIndex((option) => option.current);
  const ownWords = options.findLastIndex((option) => option.checked !== undefined);
  // on none of the answers, the cursor is on the row that goes on
  const cursor = current === -1 ? goesOn?.at ?? 0 : rowOf(current);
  const isOnAnswer = current !== -1 && current < ownWords;
  /** @type {TerminalWay | undefined} */
  const onward = goesOn && { label: goesOn.label, leaves: false, steps: [...arrows(cursor, goesOn.at), 'enter'] };

  /** @param {Answer} option @param {number} at @returns {Steps} */
  const stepsOf = (option, at) => {
    const there = arrows(cursor, rowOf(at));
    if (takesOwnWords(option)) return [...there, 'words', 'up'];
    const digit = isOnAnswer ? digitOf(option) : undefined;
    if (digit !== undefined) return [digit];
    return [...there, option.checked === undefined ? 'enter' : 'space'];
  };
  const waysOn = () => {
    // with none ticked, the review it goes to would have nothing in it
    if (!isTabbed) return onward !== undefined && options.some((option) => option.checked) ? [onward] : [];
    if (isOnAnswer || onward === undefined) return besideQuestions;
    return [toPrevious([...arrows(cursor, 0), 'left']), toNext(onward.steps)];
  };
  return { options: options.map((option, at) => ({ ...option, steps: stepsOf(option, at) })), ways: waysOn() };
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
 * The effort in the /model picker, told by a line of its own under the models: "◐ Medium effort (default) ←/→ to adjust". It
 * stays set as the cursor goes from model to model.
 * @param {readonly string[]} lines
 * @returns {TerminalDialog['effort']} — none for a model whose effort is not set
 */
function effortIn(lines) {
  const set = lines.map((line) => /^\s*\S\s+(\w+) effort\b.*←\/→ to adjust/.exec(line)?.[1]?.toLowerCase()).find((level) => level !== undefined);
  const chosen = set === undefined ? -1 : claudeEfforts.indexOf(set);
  return chosen === -1 ? undefined : { levels: effortLevels(claudeEfforts, { chosen, pick: thisSession }), about: undefined };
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
  const body = lines.slice(top + 1, footer);
  const models = body.flatMap(modelOf);
  if (!models.some((model) => model.current)) return undefined;
  const isCut = models[0]?.number !== '1' || body.some((line) => /^\s*(?:[↑↓]\s*\d+\.|…\s*\+\d+)/.test(line));
  return {
    lines: ['Select model', 'Applies to this session only.'],
    options: byArrows(models, { pick: () => [thisSession] }),
    effort: effortIn(body),
    ways: [...(isCut ? alongModels : []), { ...cancelling, label: 'Cancel' }],
    sessionOnly: true,
  };
}

/**
 * A model's row of the picker: its number and name and, after a gap, what it is for; none for any other line.
 * @param {string} line
 * @returns {Answer[]}
 */
function modelOf(line) {
  const [, cursor, number = '', row = ''] = /^\s*(?:([❯>])|[↑↓])?\s*(\d+)\.\s+(\S.*)$/.exec(line) ?? [];
  const [label, ...detail] = row.trim().split(/\s{2,}/);
  return label ? [{ number, label, detail: detail.length ? detail.join(' ') : undefined, checked: undefined, current: cursor !== undefined }] : [];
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
  const body = lines.slice(top + 1, footer);
  const chosen = chosenRow(body, withNext(lines, footer));
  if (footer < 0 || top < 0 || chosen === undefined || body.some(hasBox)) return undefined;
  const rows = body.filter((line) => isRowBeside(chosen, line));
  const options = rows.map((line) => {
    const [label = '', ...rest] = line.replace('❯', ' ').trim().split(/\s{2,}/);
    return { number: '', label, detail: rest.length === 0 ? undefined : rest.join(' '), checked: undefined, current: line === chosen };
  });
  const start = cursorRow.exec(chosen)?.[0].length ?? 0;
  const said = body.slice(0, body.indexOf(rows[0] ?? chosen)).filter((line) => line.trim() !== '' && indentOf(line) < start);
  return { lines: said.map((line) => line.trim()), options: byArrows(options), ways: [wayOut(withNext(lines, footer))] };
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
 * Where the dialog ends: its footer, or — the review of the answers has none — its last choice, ending the screen.
 * @param {readonly string[]} lines
 * @returns {number} — the line after the dialog; -1 when the screen ends in no dialog
 */
function endOf(lines) {
  const footer = lines.findLastIndex((_, at) => footerLine.test(withNext(lines, at)));
  if (footer >= 0) return footer;
  const last = lines.findLastIndex((line) => line.trim() !== '');
  return last >= 0 && optionLine.test(lines[last] ?? '') ? last + 1 : -1;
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

/** Claude Code's prompt box, or what it asks in the box's place. @type {import('./agent-terminal.js').PromptBox} */
export const claudeBox = {
  textIn: shownInBox,
  isCutAbove: isBoxCutAbove,
  dialogOf: choiceDialog,
  // the transcript asks nothing, but takes the keys all the same
  asks: (screen) => choiceDialog(screen) !== undefined || (shownInBox(screen) === undefined && (endsInDialogKeys(screen) || showsTranscript(screen))),
};

/** @param {string} line */
function indentOf(line) {
  return line.length - line.trimStart().length;
}

/**
 * @param {RegExpExecArray} match — of optionLine
 * @returns {Answer}
 */
function optionOf(match) {
  const [, cursor, number = '', tick, line = ''] = match;
  // beside previews the answer's line runs on into the preview's frame
  const label = line.replace(/\s{3,}[┌│└].*$/, '');
  return { number, label, detail: undefined, checked: tick === undefined ? undefined : tick === '✔', current: cursor !== undefined };
}
