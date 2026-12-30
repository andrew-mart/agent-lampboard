// @ts-check
// What Codex's terminal shows, read from its screen: its prompt box — the last line marked › (the earlier ones are the
// prompts of the conversation) and the lines it wraps onto, indented under it, blank lines between its paragraphs, up to
// the blank line over the footer. A
// picker — an update offer, a choice of model — marks its chosen option with › as well, numbered: no box then, unless
// Codex's footer is under it — a numbered list typed into the box.
import { besideQuestions, byArrows, cancelling, labelAndDetail, rowsOver, toNext, toNextRow, toPrevious, toRowsOutOfView, wholeList } from './dialog-steps.js';

/**
 * @typedef {import('./dialog-steps.js').ScreenOption} ScreenOption
 * @typedef {{ previous: boolean, next: boolean }} QuestionsBeside — which of the questions beside one Codex asked while it
 *   works there are to go to
 */

/** The empty main prompt, distinct from a draft left in the terminal. */
export const codexPlaceholder = 'Ask Codex to do anything';
/** The empty box of a side conversation (/btw), drawn beside the thread. */
const sidePlaceholder = 'Ask a follow-up question';

/**
 * Whether a box shows the hint Codex draws in it while it is empty — the thread's, or a side conversation's.
 * @param {string | undefined} box
 */
export function isCodexPlaceholder(box) {
  return box === codexPlaceholder || box === sidePlaceholder;
}

/**
 * During startup Codex already draws its empty box, with just the shortcut hint below it.
 * Pasting then can drop punctuation and line breaks before the status line appears.
 * @param {string} screen
 */
export function showsCodexStartup(screen) {
  const { lines, top } = aroundBox(screen);
  if (top < 0 || lines[top]?.trimEnd() !== promptMark + codexPlaceholder) return false;
  return /^─{3,}\s+\? for shortcuts$/.test(lines.slice(top + 1).join('\n').trim());
}

/**
 * The key Codex names in its footer to move between the thread and its side conversation, as herdr names keys: Codex
 * writes "ctrl+/" or "^/", or one given in its keymap (tui.keymap.global.toggle_side_conversation). None named: undefined.
 * @param {string} screen — the footer is under the conversation, which may name keys as well
 * @returns {string | undefined}
 */
export function codexSwitchKey(screen) {
  const [, named] = [...screen.matchAll(/· (\S+) (?:to switch|for side)\b/g)].at(-1) ?? [];
  return named?.replace(/^\^(?=.)/, 'ctrl+');
}

/** The mark of a prompt, in the box and in the conversation. */
const promptMark = '› ';
/** What the box has in its place once a command for the shell is typed there: the ! typed ahead of it. */
const shellMark = '! ';

/**
 * Whether a line is where a box starts: its prompt's mark, or a shell command's — alone, the box empty and not taking the keys,
 * Codex drawing a side conversation beside the thread, or nothing but the ! typed.
 * @param {string} line
 */
export function isBoxLine(line) {
  return [promptMark, shellMark].some((mark) => line.startsWith(mark) || line.trimEnd() === mark.trimEnd());
}

/** How far over its box Codex draws what it says of itself: its working line, a banner, its queued inputs. */
const overBox = 8;

/**
 * The lines of Codex's screen, and where its box starts: its last line marked ›; none without one. What Codex says of
 * itself is read about the box — the conversation over it may quote the same words.
 * @param {string} screen
 */
function aroundBox(screen) {
  const lines = screen.split('\n');
  return { lines, top: lines.findLastIndex(isBoxLine) };
}

/**
 * Whether Codex shows a sub-agent's thread, whose input its parent controls: its box says so, and a banner over the box
 * does once something is typed there.
 * @param {string} screen
 */
export function showsSubagent(screen) {
  const { lines, top } = aroundBox(screen);
  if (top === -1) return false;
  const end = lines.findIndex((line, index) => index > top && line.trim() === '');
  const box = lines.slice(top, end === -1 ? undefined : end).join(' ');
  const over = lines.slice(Math.max(0, top - overBox), top).join(' ');
  return /Viewing sub-agent/i.test(box) || /controlled by its parent\.\s+Direct input is\s+disabled/i.test(over);
}

/**
 * Whether Codex's terminal shows a side conversation — its /btw — not the main thread: its footer, under the box, says
 * so.
 * @param {string} screen
 */
export function showsSideConversation(screen) {
  const { lines, top } = aroundBox(screen);
  // a narrow terminal has no room for those words, but the empty box has a hint of its own
  return top !== -1 && (lines[top]?.trimEnd() === promptMark + sidePlaceholder || lines.slice(top).some((line) => /Side from main thread/.test(line)));
}

/**
 * Whether Codex works: its working line over the box — "Working (2s • esc to interrupt)", "Starting MCP servers (0s •
 * esc to interrupt)".
 * @param {string} screen
 */
export function showsWorking(screen) {
  const { lines, top } = aroundBox(screen);
  return top !== -1 && lines.slice(Math.max(0, top - overBox), top).some((line) => /\([^()]*•\s*esc to [^()]*\)(?:\s+·\s+.*)?\s*$/.test(line));
}

/** How many turns the screen tells were stopped: "■ Conversation interrupted" stands where each was. @param {string} screen */
export function interruptedTurns(screen) {
  return screen.match(/^\s*■ Conversation interrupted\b/gm)?.length ?? 0;
}

/** A line of the footer under Codex's prompt box: its status — how much of the context is used — or its shortcuts. */
const boxFooter = /Context \d+% (?:used|left)|\? for shortcuts/;
/** One of the items of Codex's footer, between its dots. */
const footerItemSeparator = ' · ';

/**
 * The model Codex's footer names — its status line, under the box — and the effort after it: by the name Codex shows it
 * with, told as the id Codex writes it with in its session file. A folder, a branch are no model: an item names one
 * only as Codex lists it. None without the box, or with no model in the footer.
 * @param {string} screen
 * @param {readonly { slug: string, name: string }[]} models — Codex's models: the id, the name shown
 * @returns {{ model: string, effort?: string } | undefined}
 */
export function codexFooterModel(screen, models) {
  const { lines, top } = aroundBox(screen);
  if (top === -1) return undefined;
  for (const item of lines.slice(top + 1).flatMap((line) => line.trim().split(footerItemSeparator))) {
    for (const { slug, name } of models) {
      if (item === name) return { model: slug };
      const effort = item.startsWith(`${name} `) ? item.slice(name.length + 1) : undefined;
      if (effort !== undefined && /^[a-z]+$/.test(effort)) return { model: slug, effort };
    }
  }
  return undefined;
}

/** A line of the footer under a question Codex asks without choices: its own-words line is marked › as the box is. */
const noOptionsFooter = /\bNo options · enter (?:submit|accept|queue) · esc skip\b/;

/** The last lines of the screen, where the keys of a question are told. */
const footerLines = 5;
/** How the footer begins under one asked while Codex works. */
const askedAtWork = 'enter submit';

/**
 * Codex's async question occupies the bottom of the screen. Ignore similar text in the conversation above a prompt.
 * @param {string} screen
 * @returns {QuestionsBeside | undefined} — none: the screen shows no such question
 */
function questionFooter(screen) {
  const tail = screen.trimEnd().split('\n').slice(-footerLines);
  const start = tail.findLastIndex((line) => line.trimStart().startsWith(askedAtWork));
  if (start === -1) return undefined;
  const footer = tail.slice(start).map((line) => line.trim()).join(' ');
  if (!/^enter submit\s+(?:ctrl\+|\^)\] skip\s+.*shift\+→ (?:main prompt|prev question)(?:\s+shift\+← (?:next question|queued messages))?$/.test(footer)) return undefined;
  return { previous: footer.includes('prev question'), next: footer.includes('next question') };
}

/** The key that gives an answer, but for a question asked while Codex works, which is told of otherwise: Esc is no key to leave that. */
const answeringKey = /\benter to (?:submit|confirm)\b/i;

/**
 * Whether Codex asks something in its box's place: the keys told for it end the screen. Such keys may be told in the conversation, or in a
 * draft, but the box is under those, or its rule or footer.
 * @param {readonly string[]} lines
 */
function endsInAnsweringKeys(lines) {
  const keys = lines.findLastIndex((line) => answeringKey.test(line));
  return keys !== -1 && !lines.slice(keys).some((line) => isBoxLine(line) || ruleLine.test(line) || boxFooter.test(line));
}

/**
 * Whether it is set in as the conversation is, the row under the cursor too: in its plan mode, or about a tool of an MCP server.
 * @param {readonly string[]} lines
 */
function asksSetIn(lines) {
  return endsInAnsweringKeys(lines) && lines.findLast((line) => /^ {0,2}› /.test(line))?.startsWith('  ') === true;
}

/** The keys told under what Codex asks over the conversation. */
const keysOver = 'enter select · esc back';
/** Those told under its box, some of them in a narrow terminal, while the box has the keys. */
const keysOfBox = /\? for shortcuts|← for agents|esc to interrupt/;

/**
 * What Codex asks over the conversation — whether to give it full access — as it would stand at the screen's edge, without what is left of
 * the conversation beside it. Its empty box is still drawn under it, but tells of no keys then.
 * @param {readonly string[]} lines
 * @returns {string[] | undefined}
 */
function askedOver(lines) {
  const keys = lines.findLastIndex((line) => line.trimEnd().endsWith(keysOver));
  const edge = (lines[keys] ?? '').indexOf(keysOver) - 2;
  const under = lines.slice(keys + 1);
  const isOverEmptyBox = under.includes(promptMark + codexPlaceholder) && !under.some((line) => keysOfBox.test(line));
  return edge > 0 && isOverEmptyBox ? lines.slice(0, keys + 1).map((line) => line.slice(edge)) : undefined;
}

/** An option of a picker: the chosen one marked ›, the others indented as far. */
const optionLine = /^(›| ) (\d+)\. (.+)$/;
/** One after the ninth of a list of commands, where digits are keys: it has no number. */
const optionWithoutNumber = /^(›| ) {5}(\S.*)$/;
/** A line under an option, set in past its number, or as far as what stands beside it: its description, or what a long option goes on with. */
const detailLine = /^ {5,}(\S.*)$/;
/** What stands over the options in view where the first ones are out of it, and under them where the last ones are. */
const [moreOver, moreUnder] = ['↑', '↓'];
/** The rules about Codex's box, and about a note to an answer. */
const ruleLine = /^─{3,}\s*$/;
/** The line for one's own words: the last choice of a question, or all there is under one without choices. */
const ownWords = /^(?:Type your answer|Other(?:\s*\(write an answer\))?)$/;

/** The keys between several questions, in the footer under one. */
const betweenQuestions = /←\/→ to navigate questions/;
/** Which of its options is the chosen one, told under a question with more of them than there is room for, and how many there are. */
const optionCount = /\boption \d+\/(\d+)\b/;
/** How Codex begins to ask: whether it may run a command, edit files, let a tool go on; and a question of its own. */
const opening = /^\s*(?:(?:Would you like to|Do you want to|Approve|Allow)\b|Question \d+\/\d+ \()|needs your approval/;
/** What stands for the rest of a long command: how many lines there are in all, and the key that shows them, in the terminal alone. */
const restLeftOut = /^\[… (\d+) lines?\] (?:\^|ctrl\+)(\w) view all$/i;
/** What Codex would write stands in the conversation, right over this. */
const aboutEdits = /^\s*Would you like to make the following edits/;
/** What Codex asks is set in under the conversation, whose lines begin at the edge. */
const setIn = /^(?: {2}|\s*$)/;

/**
 * What Codex asks in its terminal: the question, and the options under it, the chosen one under the cursor. The arrows go to one,
 * and Enter picks it, or sends the words typed there. None while its prompt box shows.
 * @param {string} screen
 * @returns {import('./dialog-steps.js').TerminalDialog | undefined}
 */
export function codexDialog(screen) {
  if (codexInputBox(screen) !== undefined) return undefined;
  const beside = questionFooter(screen);
  const all = screen.split('\n');
  const drawn = askedOver(all) ?? all;
  // set in, all of it is so by two columns; the prompts over it are not
  const isSetIn = beside !== undefined || asksSetIn(drawn);
  const lines = isSetIn ? drawn.map((line) => (line.startsWith('  ') ? line.slice(2) : '')) : drawn;
  const list = beside === undefined ? openLineIn(lines) ?? optionsIn(lines) : optionsIn(lines) ?? typedOver(lines);
  if (list === undefined) return undefined;
  const { said, whole, isPart } = wordsOver(drawn, list.first, { isSetApart: beside !== undefined });
  const under = lines.slice(list.last + 1).join(' ');
  const isOneOfSeveral = betweenQuestions.test(under);
  const above = rowsOver(list.options);
  const count = Number(optionCount.exec(under)?.[1] ?? 0);
  const rows = wholeList(list.options, { above, below: Math.max(0, count - above - list.options.length) });
  const onward = beside === undefined ? [...(isOneOfSeveral ? besideQuestions : []), cancelling] : waysFromAsync(beside);
  return {
    lines: said,
    // how many are not answered yet stands over one of several
    question: isOneOfSeveral ? said.at(-1) : whole,
    options: byArrows(list.options, { pick: ({ label }) => (ownWords.test(label) ? ['words', 'enter'] : ['enter']) }),
    rows,
    isPart,
    ways: [...toRowsOutOfView(rows), ...(list.goesOn ? [toNextRow(rows)] : []), ...onward],
  };
}

/** Whether a sub-agent asks: Codex names its thread over what it wants to do. @param {import('./dialog-steps.js').TerminalDialog} asked */
export const asksForSubagent = ({ lines }) => lines.some((line) => line.startsWith('Thread: '));

/**
 * What a question can be answered with, and the lines it stands on.
 * @typedef {{ options: ScreenOption[], first: number, last: number, goesOn?: boolean }} OptionList — goesOn: there are more under them
 */

/**
 * The line for one's own words under a question without options: all there is to answer it with. It is marked as the prompt box is,
 * over a footer of its own.
 * @param {readonly string[]} lines
 * @returns {OptionList | undefined}
 */
function openLineIn(lines) {
  const at = lines.some((line) => noOptionsFooter.test(line)) ? lines.findLastIndex((line) => line.startsWith(promptMark)) : -1;
  return at === -1 ? undefined : { options: [{ label: (lines[at] ?? '').slice(promptMark.length).trim(), current: true }], first: at, last: at };
}

/**
 * The same under one asked while Codex works, where nothing marks it: the block of lines right over the keys, under the question.
 * @param {readonly string[]} lines
 * @returns {OptionList | undefined}
 */
function typedOver(lines) {
  const keys = lines.findLastIndex((line) => line.startsWith(askedAtWork));
  const last = lines.findLastIndex((line, at) => at < keys && line.trim() !== '');
  const first = lines.findLastIndex((line, at) => at < last && line.trim() === '') + 1;
  const block = lines.slice(first, last + 1);
  // options with the cursor on none
  if (block.some((line) => optionLine.test(line))) return undefined;
  return { options: [{ label: block.map((line) => line.trim()).join(' '), current: true }], first, last };
}

/**
 * The numbered options around the chosen one, with the lines set in under each, and with the arrows that tell of more.
 * @param {readonly string[]} lines
 * @returns {OptionList | undefined}
 */
function optionsIn(lines) {
  const isOption = (line = '') => optionLine.test(line) || optionWithoutNumber.test(line);
  // a note is marked as the chosen option is, between rules
  const chosen = lines.findLastIndex((line, at) => line.startsWith(promptMark) && isOption(line) && !ruleLine.test(lines[at - 1] ?? ''));
  const isPart = (line = '') => isOption(line) || detailLine.test(line);
  let first = chosen;
  while (isPart(lines[first - 1])) first -= 1;
  // a line set in over the first option is the question's
  while (first < chosen && !optionLine.test(lines[first] ?? '')) first += 1;
  let last = chosen;
  while (isPart(lines[last + 1])) last += 1;
  const options = chosen === -1 ? [] : optionsOf(lines.slice(first, last + 1));
  if (!options.some((option) => option.current)) return undefined;
  // the arrow over them is no part of what is asked
  return { options, first: lines[first - 1] === moreOver ? first - 1 : first, last, goesOn: lines[last + 1] === moreUnder };
}

/**
 * What stands over the options, from where Codex begins to ask: a command comes in paragraphs, and may hold a line as Codex begins with,
 * so it is the first of those. Of anything else it is the block of lines right over the options.
 * @param {readonly string[]} lines
 * @param {number} first — the line of the first option
 * @param {{ isSetApart: boolean }} question - isSetApart: asked while Codex works, it is all that is set in there
 * @returns {{ said: string[], whole: string, isPart: boolean }} — said: its lines, set in no more than they are among each other; whole:
 *   all of it, as it is drawn, with what is to be edited, which stands in the conversation over the question; isPart: Codex leaves some out
 */
function wordsOver(lines, first, { isSetApart }) {
  const end = lines.findLastIndex((line, at) => at < first && line.trim() !== '') + 1;
  const edge = Math.max(0, lines.findLastIndex((line, at) => at < end && !setIn.test(line)));
  const opens = lines.findIndex((line, at) => at >= edge && at < end && setIn.test(line) && (isSetApart ? line.trim() !== '' : opening.test(line)));
  const from = opens === -1 ? lines.findLastIndex((line, at) => at < end && line.trim() === '') + 1 : opens;
  const said = lines.slice(from, end).map((line) => line.replace(/^  /, '').trimEnd()).filter((line) => line !== '');
  return {
    // how many questions there are may stand at the end of the first line
    said: said.map((line, at) => (at === 0 ? line.replace(/\s{2,}\d+ of \d+$/, '') : line.replace(restLeftOut, toldOfRest))),
    whole: lines.slice(aboutEdits.test(lines[from] ?? '') ? edge : from, end).join('\n'),
    isPart: said.some((line) => restLeftOut.test(line)),
  };
}

/** What the page is told of a command it has a part of alone. @param {string} _ @param {string} count @param {string} letter */
const toldOfRest = (_, count, letter) => `Only a part of it is shown here: it has ${count} lines. Ctrl+${letter.toUpperCase()} shows them all in the terminal.`;

/**
 * The ways on from a question asked while Codex works, which has keys of its own for them: Esc would stop the turn.
 * @param {QuestionsBeside} beside
 * @returns {import('./dialog-steps.js').TerminalWay[]}
 */
function waysFromAsync({ previous, next }) {
  const questions = [...(previous ? [toPrevious(['shift+right'])] : []), ...(next ? [toNext(['shift+left'])] : [])];
  return [...questions, { label: 'Skip', leaves: true, steps: ['ctrl+]'] }];
}

/**
 * The options on these lines. Those without a number come after the ninth.
 * @param {readonly string[]} lines
 * @returns {ScreenOption[]}
 */
function optionsOf(lines) {
  /** @type {ScreenOption[]} */
  const options = [];
  /** Whether the next option may have no number: what a tenth with one goes on with is set in as far. */
  let isPastNumbers = false;
  for (const line of lines) {
    const previous = options.at(-1);
    const [, mark, number, label] = optionLine.exec(line) ?? [];
    const [, markAlone, name] = (isPastNumbers ? optionWithoutNumber.exec(line) : null) ?? [];
    const [, detail] = detailLine.exec(line) ?? [];
    if (number !== undefined && label !== undefined) {
      options.push({ number, ...labelAndDetail(label.trim()), current: mark === '›' });
      isPastNumbers = number === '9';
    } else if (name !== undefined) options.push({ ...labelAndDetail(name.trim()), current: markAlone === '›' });
    else if (detail !== undefined && previous !== undefined) options[options.length - 1] = { ...previous, detail: [previous.detail, detail.trim()].filter(Boolean).join(' ') };
  }
  return options;
}

/**
 * How the keys of a panel of Codex's own are told, in few words or in many: Esc closes it. The footer of its box tells otherwise of Esc,
 * but while the prompts are browsed.
 */
const closedByEsc = /^(?!.*\bBrowsing ·).*(?:^|·|\s{2})\s*esc\b(?!\s+(?:again|to)\b)/;

/** Whether such a panel — its status, its settings — has the keys: they end the screen, on two lines of a narrow one. @param {readonly string[]} under */
function endsInPanelKeys(under) {
  return closedByEsc.test(under.filter((line) => line.trim() !== '').slice(-3).join('  '));
}

/**
 * The text in Codex's prompt box, a shell command with its ! — or its placeholder, while it is empty; none while a picker, a dialog or
 * a panel of its own takes its place.
 * @param {string} screen
 * @returns {string | undefined}
 */
export function codexInputBox(screen) {
  const lines = screen.split('\n');
  if (questionFooter(screen) !== undefined || endsInAnsweringKeys(lines) || askedOver(lines) !== undefined) return undefined;
  const top = lines.findLastIndex(isBoxLine);
  if (top === -1) return undefined;
  // Recent Codex draws rules around the box. Blank lines between them belong to a pasted draft.
  const bottom = lines.findLastIndex((line, index) => index > top && ruleLine.test(line));
  const end = bottom === -1 ? overFooter(lines, top) : bottom;
  const under = end === -1 ? [] : lines.slice(end);
  // an open-ended question's line is marked as the box is, its own footer under it
  if (under.some((line) => noOptionsFooter.test(line))) return undefined;
  // so is a picker's chosen option — "› 1. Update now", or one with no number: the box, a list typed into it, has its rules around it, or —
  // the keys at the other column, or an earlier Codex — its footer under it
  const isRuled = bottom !== -1 && ruleLine.test(lines[top - 1] ?? '');
  if (!isRuled && endsInPanelKeys(end === -1 ? lines.slice(top + 1) : under)) return undefined;
  const isOption = optionLine.test(lines[top] ?? '') || optionWithoutNumber.test(lines[top] ?? '');
  if (isOption && !isRuled && !under.some((line) => boxFooter.test(line))) return undefined;
  const [first = '', ...further] = lines.slice(top, end === -1 ? undefined : end);
  const typed = (first.startsWith('!') ? '!' : '') + first.slice(promptMark.length);
  return [typed, ...further.map((line) => line.replace(/^ {2}/, ''))].map((line) => line.trimEnd()).join('\n');
}

/**
 * Whether a command for the shell is typed into Codex's prompt box: its ! stands in the place of the box's mark. A line in view of a
 * draft may open with one, too, behind that mark.
 * @param {string} screen
 */
export function isCodexBoxForShell(screen) {
  const { lines, top } = aroundBox(screen);
  return codexInputBox(screen) !== undefined && lines[top]?.startsWith('!') === true;
}

/**
 * Whether Codex's box works as vim does and is in its normal mode, where letters are keys: the footer under the rule of the box tells so.
 * @param {string} screen
 */
export function isCodexBoxInNormalMode(screen) {
  const lines = screen.split('\n');
  const bottom = lines.findLastIndex((line) => ruleLine.test(line));
  return bottom !== -1 && lines.slice(bottom).some((line) => /(?:^| {2}|· )NORMAL(?: ·|$)/.test(line.trimEnd()));
}

/**
 * The text typed into Codex's prompt box: empty while the box shows its hint; none while something takes its place.
 * @param {string} screen
 * @returns {string | undefined}
 */
export function codexDraft(screen) {
  const box = codexInputBox(screen);
  return isCodexPlaceholder(box) ? '' : box;
}

/** A character that takes two columns of a terminal. */
const wideLetter = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/gu;

/**
 * Whether the draft goes on under the lines in view: an arrow tells so in the last column of the box, where the rules over it and under it
 * end. The last line of a draft may well end in an arrow of its own.
 * @param {string} screen
 */
export function hasMoreUnderBox(screen) {
  const lines = screen.split('\n').map((line) => line.trimEnd());
  const bottom = lines.findLastIndex((line) => ruleLine.test(line));
  const last = (lines[bottom - 1] ?? '').replace(wideLetter, '  ');
  return last.endsWith('↓') && [...last].length === lines[bottom]?.length;
}

/**
 * Where the box ends in a Codex that draws no rules around it: at the blank line over its footer — the last lines of the
 * screen, under a blank line — the blank lines of a draft of paragraphs within it; none under the box — a picker in its
 * place — the screen's end.
 * @param {readonly string[]} lines
 * @param {number} top — the box's first line
 * @returns {number} — the index of the line under the box; -1, none
 */
function overFooter(lines, top) {
  const last = lines.findLastIndex((line) => line.trim() !== '');
  let footer = last;
  while (footer > top && (lines[footer - 1] ?? '').trim() !== '') footer--;
  if (footer <= top) return -1;
  let end = footer - 1;
  while (end > top && (lines[end - 1] ?? '').trim() === '') end--;
  return end;
}

/** Text in reverse video, up to where the style is reset. */
const reverseVideo = /\u001b\[7m(.*?)\u001b\[(?:0|27)m/gs;

/**
 * The prompt Codex shows browsed while it browses its prompts to rewind to one: the one drawn in reverse video — a
 * long one on its lines in turn. None without one.
 * @param {string} styled — the screen with its styles: herdr's read in ansi
 * @returns {{ text: string, isWhole: boolean } | undefined} — isWhole: false of one taller than the room over the box, its
 *   beginning out of view, or its end
 */
export function codexBrowsedPrompt(styled) {
  const parts = [...styled.matchAll(reverseVideo)];
  const [first] = parts;
  const last = parts.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const plain = (/** @type {string} */ text) => text.replace(/\u001b\[[0-9;]*m/g, '');
  const lines = codexColumns(plain(styled)).main.split('\n');
  const lineAt = (/** @type {number} */ place) => styled.slice(0, place).split('\n').length - 1;
  const hasBeginning = /^\s*›/.test(lines[lineAt(first.index)] ?? '');
  // one that ends in view has its answer under it, or what Codex says in its place
  const under = lines.slice(lineAt(last.index + last[0].length) + 1).find((line) => line.trim() !== '');
  return { text: parts.map((part) => plain(part[1] ?? '').trim()).join(' '), isWhole: hasBeginning && !isBoxRule(under ?? '') };
}

/**
 * The follow-up inputs Codex queued — Tab while it works — as it lists them over its box: each after ↳, wrapped onto
 * lines indented under it, up to its hint about editing them. None without the list.
 * @param {string} screen
 * @returns {string[]}
 */
export function codexQueued(screen) {
  const lines = screen.split('\n');
  const top = lines.findLastIndex((line) => line.startsWith('• Queued follow-up inputs'));
  if (top === -1) return [];
  /** @type {string[]} */
  const queued = [];
  for (const line of lines.slice(top + 1)) {
    if (line.trim() === '') continue;
    const input = /^\s*↳ (.*)$/.exec(line);
    if (input !== null) queued.push((input[1] ?? '').trim());
    else if (/^ {4,}\S/.test(line) && !/edit last queued message/.test(line) && queued.length > 0) queued[queued.length - 1] = `${queued.at(-1)} ${line.trim()}`;
    else break;
  }
  return queued;
}

/**
 * A pending question owns Shift+Left only when Codex explicitly offers it above the main prompt.
 * @param {string} screen
 */
export function showsQueuedQuestion(screen) {
  const { lines, top } = aroundBox(screen);
  if (top === -1 || codexInputBox(screen) === undefined) return false;
  const over = lines.slice(Math.max(0, top - overBox), top);
  const header = over.findLastIndex((line) => line.startsWith('• Queued follow-up inputs'));
  if (header === -1) return false;
  const [count, hint] = over.slice(header + 1);
  return /^\s*\? [1-9]\d* questions?\b/.test(count ?? '') && /\bshift\+← to answer\s*$/.test(hint ?? '');
}

/** How many of a screen's lines hold a bar in one column for it to be the divider Codex draws a side conversation by. */
const dividerShare = 0.8;
/** How far from the left a divider is at least: a bar nearer the edge is a quote's or a table's. */
const dividerLeast = 20;
/** How far a line's divider may stand from the screen's: a wide character before it takes two columns, one place. */
const dividerDrift = 2;

/**
 * Codex's screen as two, where it draws a side conversation — its /btw — beside the thread it forks: the thread's lines
 * left of the divider, the side conversation's right of it, and which of them takes the keys. A screen with no divider is the
 * thread's alone.
 * @param {string} screen
 * @returns {{ main: string, side: string | undefined, focus: 'main' | 'side' }}
 */
export function codexColumns(screen) {
  const lines = screen.split('\n');
  const column = dividerColumn(lines);
  if (column === undefined) return { main: screen, side: undefined, focus: 'main' };
  const parts = lines.map((line) => {
    const at = barNear(line, column);
    return at === -1 ? { main: line.trimEnd(), side: '' } : { main: line.slice(0, at).trimEnd(), side: line.slice(at + 1).trimEnd() };
  });
  const main = parts.map((part) => part.main).join('\n');
  const side = parts.map((part) => part.side).join('\n');
  return { main, side, focus: sideHasKeys(main, side) ? 'side' : 'main' };
}

/**
 * What a column shows while the keys go to its box, the surest first: rules about the box; or, where Codex draws none, for it knows the
 * colours of its terminal and tints the box instead, the hint of an empty box, or whose box it is, under it; or what Codex asks, a list to
 * pick from as well, in the place of the box, which keeps the keys till it is answered. An empty box without its hint has no keys.
 * @type {readonly ((column: string) => boolean)[]}
 */
const signsOfKeys = [
  boxBetweenRules,
  (column) => isCodexPlaceholder(codexInputBox(column)),
  tellsWhoseBox,
  (column) => codexInputBox(column) === undefined,
  (column) => codexInputBox(column) !== '',
];

/**
 * Whether the keys go to the side conversation: the first sign that one of the two columns shows and the other does not tells.
 * @param {string} main
 * @param {string} side
 */
function sideHasKeys(main, side) {
  const telling = signsOfKeys.find((isShown) => isShown(main) !== isShown(side));
  return telling !== undefined && telling(side);
}

/** The end of the status under a box: the thread's, or a side conversation's. */
const whoseBox = / · (?:Main \[default\]|Agent)$/;

/**
 * Whether the status under a column's box ends in whose box it is.
 * @param {string} column
 */
function tellsWhoseBox(column) {
  const { lines, top } = aroundBox(column);
  return top !== -1 && lines.slice(top + 1).some((line) => whoseBox.test(line.trimEnd()));
}

/**
 * The column most of the screen's lines hold a bar in, far enough from the left; none when no column is.
 * @param {readonly string[]} lines
 * @returns {number | undefined}
 */
function dividerColumn(lines) {
  const filled = lines.filter((line) => line.trim() !== '');
  /** @type {Map<number, number>} */
  const counts = new Map();
  for (const line of filled) {
    for (let at = line.indexOf('│'); at !== -1; at = line.indexOf('│', at + 1)) if (at >= dividerLeast) counts.set(at, (counts.get(at) ?? 0) + 1);
  }
  const [best] = [...counts].sort((one, other) => other[1] - one[1]);
  return best !== undefined && best[1] >= filled.length * dividerShare ? best[0] : undefined;
}

/**
 * Where a line's divider is: the bar at the screen's divider, or the nearest one a few places from it; -1, none.
 * @param {string} line
 * @param {number} column
 */
function barNear(line, column) {
  for (let drift = 0; drift <= dividerDrift; drift++) {
    if (line[column - drift] === '│') return column - drift;
    if (line[column + drift] === '│') return column + drift;
  }
  return -1;
}

/**
 * Whether a column's box is drawn between rules: Codex draws them about the box the keys go to.
 * @param {string} column
 */
function boxBetweenRules(column) {
  const lines = column.split('\n');
  const top = lines.findLastIndex(isBoxLine);
  return top > 0 && isBoxRule(lines[top - 1] ?? '');
}

/** @param {string} line */
function isBoxRule(line) {
  return /^─{3,}/.test(line);
}
