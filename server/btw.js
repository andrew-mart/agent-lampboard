// @ts-check
// A side question from the page, as /btw in the terminal: Claude answers from the conversation, without tools and
// without adding to it. Claude Code shows the answer only in a panel over its prompt box — nothing is written to the
// transcript — so it is read off the screen: scrolled through with ↓ to the end, then the panel is closed with Esc.
// Claude Code keeps the side questions asked: its panel lists the earlier ones over the latest, whose answer it shows. A
// panel left open in the terminal covers the prompt box: it is closed before the question is asked. A question asked
// and not answered to the page — the viewer restarted, the network dropped — is read off its panel still open.
// Where Claude Code does not draw on the alternate screen the panel has no edge: it stands under the conversation, in the
// box's place, or at work over the box. In a low terminal its question is scrolled off, and maybe a part of the answer.
import { isSameDrawn, lettersDrawn, settleOn, startsDrawn, withoutStyles } from './agent-terminal.js';
import { inputBox, linesOverBox, ruleLength, showsTranscript, shownInBox } from './claude-screen.js';
import { enterCommand } from './prompt-box.js';

/**
 * @typedef {import('../public/model/composer.js').BtwReply} BtwReply
 * @typedef {import('./stash.js').StashingTerminal & { recent: () => Promise<string | undefined> }} BtwTerminal — recent: what it
 *   showed lately, the lines scrolled off its screen included
 * @typedef {{ state: 'answering', isCutAbove?: boolean } | AnsweredPanel} SidePanel — isCutAbove: its question is scrolled off
 */
/**
 * @typedef {object} AnsweredPanel
 * @property {'answered'} state
 * @property {readonly string[]} lines — those of the answer in view
 * @property {number | undefined} width — the columns the panel wraps the answer at, where it has an edge to tell them
 * @property {boolean} [isCutAbove] - its question is scrolled off, and maybe the first of these lines
 * @property {boolean} [scrolls] - told of such a one: whether the answer has more lines than the panel has room for
 */

/** The columns the panel leaves free beside the answer: six before it — or four, and two after it, in Claude Code 2.1.358. */
const besideAnswer = 6;
/** Those that a panel without an edge leaves free, of as many as a rule of the prompt box spans. */
const besideAnswerInRule = 4;
/** The panel indents the answer by so many columns past the question over it. */
const pastQuestion = 2;
/** Box-drawing characters a line of a table starts with, as Claude Code draws tables. */
const tableLine = /^\s*[┌│├└]/;
/** A side answer takes as long as Claude thinks: up to a few minutes. */
const answerStepMs = 500;
const answerLooks = 360;
/** After ↓ the panel moves within a frame or two: when it has not moved in this time, the end of the answer is in view. */
const scrollStepMs = 100;
const scrollLooks = 8;
/** The lines it moves by. */
const scrollLines = 3;
/** No answer is this long: the scrolling stops here whatever the screen shows. */
const maxScrolls = 1000;

/**
 * @param {BtwTerminal} terminal
 * @param {string} asked — on one line
 * @returns {Promise<BtwReply>}
 */
export async function driveBtw(terminal, asked) {
  const screen = await withBoxUncovered(terminal);
  if (screen === undefined || shownInBox(screen) === undefined) return { ok: false, error: 'screen-unreadable' };
  // a draft typed in the terminal would run into the question
  if (inputBox(screen) !== '' && !(await terminal.stash.makeRoom({ seen: screen }))) return { ok: false, error: 'box-not-empty' };
  if (!(await enterCommand(terminal, `/btw ${asked}`))) return { ok: false, error: 'not-asked' };
  if ((await settleOn(terminal, (next) => sidePanel(next, asked) !== undefined)) === undefined) return { ok: false, error: 'not-asked' };
  return answerOf(terminal, asked);
}

/**
 * The answer of a side question already asked, read off the panel still open for it: nothing is typed. With none open
 * for it, nothing is pressed either — Esc in the prompt box would stop Claude's turn.
 * @param {BtwTerminal} terminal
 * @param {string} asked — on one line
 * @returns {Promise<BtwReply>}
 */
export async function readBtw(terminal, asked) {
  const inView = sidePanel((await terminal.read()) ?? '', asked);
  const panel = inView?.isCutAbove === true ? await panelInWhole(terminal, asked) : inView;
  return panel === undefined ? { ok: false, error: 'panel-closed' } : answerOf(terminal, asked);
}

/**
 * The answer in the panel open for the question, once Claude has written it, scrolled through to its end; the panel
 * closed after it, the terminal free for the next prompt.
 * @param {BtwTerminal} terminal
 * @param {string} asked — the question as typed after /btw
 * @returns {Promise<BtwReply>}
 */
async function answerOf(terminal, asked) {
  const first = await answerShown(terminal, asked);
  const lines = first === undefined ? undefined : await readToEnd(terminal, asked, first);
  const closed = await closePanel(terminal, asked);
  if (first === undefined) return { ok: false, error: 'no-answer' };
  if (lines === undefined) return { ok: false, error: 'answer-unreadable' };
  return { ok: true, answer: unwrapped(withoutBlankEnds(lines), first.width ?? widthByRules(closed)).join('\n') };
}

/** The columns that a panel without an edge wraps the answer at, by the rule in view once it is closed. @param {string} [closed] */
const widthByRules = (closed = '') => (ruleLength(closed) ?? Infinity) - besideAnswerInRule;

/**
 * The side panel for this question: "Answering…" while Claude thinks, then the lines of the answer in view, without
 * the panel's indent. Undefined when the screen shows no panel for it. One whose question is scrolled off may be for another.
 * @param {string} screen
 * @param {string} question
 * @returns {SidePanel | undefined}
 */
export function sidePanel(screen, question) {
  const lines = screen.split('\n');
  const panel = panelOf(lines);
  if (panel === undefined) return undefined;
  const { edge, echoAt, end, keysAt } = panel;
  const isCutAbove = echoAt === undefined;
  if (!isCutAbove && !isEchoOf(lines[echoAt] ?? '', question)) return undefined;
  const body = lines.slice(isCutAbove ? 0 : echoAt + 1, end);
  const cut = isCutAbove ? { isCutAbove, scrolls: toScroll.test(joined(lines.slice(keysAt))) } : {};
  if (body.some(isAnswering)) return { state: 'answering', ...cut };
  // The panel pads its lines with a blank line above and below. A blank line of the answer itself at the edge of the
  // view is inside the next view: the views overlap by all but three lines.
  const columns = edge === undefined ? undefined : [...(lines[edge] ?? '')].length;
  // the keys are as far in as the question
  const indent = indentOf(lines[echoAt ?? keysAt] ?? '') + pastQuestion;
  const shown = body.map((line) => withoutIndent(withoutScrollMark(line, columns), indent));
  return { state: 'answered', lines: withoutBlankEnds(shown), width: columns === undefined ? undefined : columns - besideAnswer, ...cut };
}

/**
 * Whether it is the question as the panel repeats it: one line, cut with an ellipsis when the question is longer.
 * @param {string} echo
 * @param {string} question
 */
function isEchoOf(echo, question) {
  const asked = `/btw ${question}`;
  const isCut = echo.trimEnd().endsWith('…');
  return isCut ? lettersDrawn(echo) > '/btw'.length && startsDrawn(asked, echo) : isSameDrawn(asked, echo);
}

/** What the panel has in the answer's place while Claude thinks. @param {string} line */
const isAnswering = (line) => /^\s*\S\s+Answering…\s*$/.test(line);

/**
 * The panel for this question with the lines of it that are scrolled off. Claude Code draws nothing anew there: where the terminal had
 * no room for its "Answering…", that stands in the answer's place for good.
 * @param {BtwTerminal} terminal
 * @param {string} question
 * @returns {Promise<SidePanel | undefined>}
 */
async function panelInWhole(terminal, question) {
  const panel = sidePanel((await terminal.recent()) ?? '', question);
  return panel?.isCutAbove === true ? undefined : panel;
}

/** @param {string} line */
function indentOf(line) {
  return line.length - line.trimStart().length;
}

/**
 * The line without the panel's indent: what the answer itself indents past it stays.
 * @param {string} line
 * @param {number} indent
 */
function withoutIndent(line, indent) {
  return line.slice(Math.min(indent, indentOf(line)));
}

/** How Claude Code 2.1.332 marks the view of a panel scrolled through: ↑ with more above, ↓ with more below. */
const scrollMark = /\s+[↑↓]$/;

/**
 * A line of the panel without the mark of its view's edge — in the terminal's last column, past the answer — and
 * without the spaces at its end.
 * @param {string} line
 * @param {number | undefined} columns — the terminal's width, as the panel's top edge spans it; none where it has no edge, nor marks
 */
function withoutScrollMark(line, columns) {
  const trimmed = line.trimEnd();
  return [...trimmed].length === columns && scrollMark.test(trimmed) ? trimmed.replace(scrollMark, '') : trimmed;
}

/**
 * @typedef {object} PanelInView — where the side panel is on the screen, which ends with it
 * @property {number | undefined} edge — its top edge; none where Claude Code does not draw on the alternate screen
 * @property {number | undefined} echoAt — the question whose answer it shows: the latest asked, under a blank line, the earlier
 *   ones listed over it a line each, the earliest of many folded into one line over them, "(+5 earlier /btw)"; none: it is scrolled off
 * @property {number} end — the line after the answer
 * @property {number} keysAt — its footer
 */

/**
 * @param {readonly string[]} lines
 * @returns {PanelInView | undefined}
 */
function panelOf(lines) {
  const last = lines.findLastIndex((line) => !isBlank(line));
  // an answer that ends with such keys is further in
  const isBeside = (/** @type {string} */ line) => !isBlank(line) && indentOf(line) === indentOf(lines[last] ?? '');
  const from = lines.findLastIndex((line, index) => index < last && !isBeside(line)) + 1;
  const keysAt = lines.findIndex((_, index) => index >= from && keysTold.test(joined(lines.slice(index))));
  return keysAt < 0 ? undefined : (panelOverKeys(lines, keysAt) ?? panelUnderEdge(lines, keysAt));
}

/**
 * The panel made out from its keys up: they are as far in as the question, and the answer is further in.
 * @param {readonly string[]} lines
 * @param {number} keysAt
 * @returns {PanelInView | undefined}
 */
function panelOverKeys(lines, keysAt) {
  const over = lines.slice(0, keysAt);
  const indent = indentOf(lines[keysAt] ?? '');
  const isOfAnswer = (/** @type {string} */ line) => isBlank(line) || indentOf(line) > indent;
  const echoAt = over.findLastIndex((line) => isAsked(line) && indentOf(line) === indent);
  const end = Math.max(echoAt, over.findLastIndex((line) => !isBlank(line) && isOfAnswer(line))) + 1;
  const answer = over.slice(echoAt + 1, end);
  const told = joined(over.slice(end));
  if (!answer.every(isOfAnswer) || (told !== '' && !requestWaits.test(told))) return undefined;
  if (echoAt < 0) {
    const isSidePanel = ofSidePanel.test(joined(lines.slice(keysAt))) || answer.some(isAnswering);
    return isSidePanel ? { edge: undefined, echoAt: undefined, end, keysAt } : undefined;
  }
  const above = over.findLastIndex((line, index) => index < echoAt && !isBlank(line) && !isAsked(line) && !folded.test(line));
  return { edge: edgeLine.test(over[above] ?? '') ? above : undefined, echoAt, end, keysAt };
}

/**
 * The panel under an edge of its own, whichever way it is drawn there: all of it down to its footer.
 * @param {readonly string[]} lines
 * @param {number} keysAt
 * @returns {PanelInView | undefined}
 */
function panelUnderEdge(lines, keysAt) {
  const edge = lines.findLastIndex((line) => edgeLine.test(line));
  const first = lines.findIndex((line, index) => index > edge && !isBlank(line) && !folded.test(line));
  if (edge < 0 || first >= keysAt || !isAsked(lines[first])) return undefined;
  const latest = lines.findIndex((line, index) => index >= first && !isAsked(lines[index + 1]));
  return { edge, echoAt: latest, end: keysAt, keysAt };
}

const edgeLine = /▔{8,}/;

/**
 * What may stand between the answer and the keys, as far in as they are: "A request is waiting for your answer. It shows once this panel
 * closes." In a low terminal its beginning may be scrolled off.
 */
const requestWaits = /(?:^|\s)closes\.$/;

/** The panel's footer, to the end of the screen: the keys it takes, Esc the last — over several lines in a narrow terminal. */
const keysTold = /^(?:\S+ to [a-z ]+ · )*esc to close$/i;
/** The key for an answer longer than the panel. */
const toScroll = /\bto scroll\b/i;
/** Those that no other panel of Claude Code's has: one for an answer, and one for the questions asked before. */
const ofSidePanel = /\bto (?:fork|clear history)\b/i;

/** @param {string} line */
const isBlank = (line) => line.trim() === '';

/** Lines run together. @param {readonly string[]} lines */
const joined = (lines) => lines.map((line) => line.trim()).join(' ').trim();

/** The line the panel folds the earliest side questions into, over the ones it lists. */
const folded = /^\s*\(\+\d+ earlier \/btw\)\s*$/;

/**
 * Whether the line is a side question as the panel lists it.
 * @param {string | undefined} line
 */
function isAsked(line) {
  return line !== undefined && line.trimStart().startsWith('/btw');
}

/** @param {string} screen */
export function hasBtwPanel(screen) {
  return panelOf(screen.split('\n')) !== undefined;
}

/** Whether there is one with an edge. @param {string} screen */
export function hasPanelUnderEdge(screen) {
  return panelOf(screen.split('\n'))?.edge !== undefined;
}

/**
 * The screen without the prompt box under a side panel. Where Claude Code does not draw on the alternate screen it has the box there
 * while Claude works, though all keys go to the panel. The conversation right over the box may end in a panel that Claude quotes:
 * nothing tells the two apart on a screen without styles.
 * @param {string} screen — as text, or with its escape sequences
 * @returns {string}
 */
export function withoutBoxUnderPanel(screen) {
  const over = linesOverBox(withoutStyles(screen).split('\n'));
  const panel = over === undefined ? undefined : panelOf(over);
  if (over === undefined || panel === undefined) return screen;
  const drawn = screen.split('\n').slice(0, over.length);
  return screen.includes('\u001b[') && isQuoted(drawn, panel) ? screen : `${drawn.join('\n')}\n`;
}

/**
 * Whether the panel is one that Claude quotes. That is plain, or has the colours of code, as a whole, word by word or in some words alone.
 * In Claude Code's own the command stands out from the question, which is drawn as the keys are, and where these two are scrolled off,
 * the keys stand out from the answer.
 * @param {readonly string[]} drawn — the lines down to its keys, with their escape sequences
 * @param {PanelInView} panel
 */
function isQuoted(drawn, { echoAt, end, keysAt }) {
  if (echoAt === undefined) return end > 0 && styleOf(drawn[keysAt] ?? '') === styleOf(drawn[end - 1] ?? '');
  const [command = '', question = ''] = (drawn[echoAt] ?? '').split(/(?<=\/btw)/);
  const asked = styleOf(question, styleOf(command));
  return asked === styleOf(command) || asked !== styleOf(drawn[keysAt] ?? '');
}

/**
 * The style of a text's first letter: the sequences before it, from the last that ends another style.
 * @param {string} text
 * @param {string} [before] - the style it goes on with, if it has none of its own
 */
function styleOf(text, before = '') {
  const [sequences = ''] = /^(?:\s|\u001b\[[\d;]*m)*/.exec(text) ?? [];
  return sequences.includes('\u001b') ? (sequences.split('\u001b[0m').at(-1) ?? '').trim() : before;
}

/**
 * Whether something lies over the prompt box that Esc closes, and does no more than that: a side panel left open — an answer
 * read in the terminal, a side question the page gave up on — or the view of the whole conversation, Ctrl+O's.
 * @param {string} screen
 */
export function isBoxCovered(screen) {
  return hasBtwPanel(screen) || showsTranscript(screen);
}

/**
 * The screen once that is closed; with nothing of the kind there Esc is not pressed: in the prompt box it would stop Claude's
 * turn. A prompt typed into the panel would be its keys (f forks, x clears its history), not a prompt.
 * @param {import('./agent-terminal.js').Terminal} terminal
 * @returns {Promise<string | undefined>}
 */
export async function withBoxUncovered(terminal) {
  const screen = await terminal.read();
  if (screen === undefined || !isBoxCovered(screen)) return screen;
  await terminal.keys('esc');
  return (await settleOn(terminal, (next) => !isBoxCovered(next) && shownInBox(next) !== undefined)) ?? (await terminal.read());
}

/**
 * Esc for the side panel, only while it is open: in the prompt box Esc would stop Claude's turn.
 * @param {BtwTerminal} terminal
 * @param {string} question
 * @returns {Promise<string | undefined>} — the screen without it: the box there, or what Claude Code asks
 */
async function closePanel(terminal, question) {
  const screen = await terminal.read();
  if (screen === undefined || sidePanel(screen, question) === undefined) return screen;
  await terminal.keys('esc');
  return settleOn(terminal, (next) => !hasBtwPanel(next) && (shownInBox(next) !== undefined || terminal.box.asks(next)));
}

/**
 * The panel with the first lines of the answer, once Claude has written it.
 * @param {import('./agent-terminal.js').Terminal} terminal
 * @param {string} question
 * @returns {Promise<AnsweredPanel | undefined>}
 */
async function answerShown(terminal, question) {
  for (let look = 0; look < answerLooks; look++) {
    const screen = await terminal.read();
    const panel = screen === undefined ? undefined : sidePanel(screen, question);
    if (panel?.state === 'answered') return panel;
    await terminal.wait(answerStepMs);
  }
  return undefined;
}

/**
 * The whole answer: ↓ until the panel stops moving, each view joined to the lines before it where they overlap.
 * Undefined when a view does not continue the one before it, or the beginning is scrolled off and cannot be told.
 * @param {BtwTerminal} terminal
 * @param {string} question
 * @param {AnsweredPanel} first — the panel before scrolling
 * @returns {Promise<readonly string[] | undefined>}
 */
async function readToEnd(terminal, question, first) {
  // with no more lines in view than it moves by nothing tells that it moved, nor what of the answer is between the views
  if (first.scrolls === true && first.lines.length <= scrollLines) return undefined;
  const begun = first.isCutAbove === true ? await panelInWhole(terminal, question) : first;
  if (begun?.state !== 'answered') return undefined;
  /** @type {string[]} */
  const all = [...begun.lines];
  let view = first.lines;
  for (let scroll = 0; scroll < maxScrolls; scroll++) {
    await terminal.keys('down');
    const next = await nextView(terminal, question, view);
    if (next === undefined) return all; // the panel did not move: the end of the answer is in view
    const overlap = overlapOf(view, next);
    if (overlap === 0) return undefined;
    all.push(...next.slice(overlap));
    view = next;
  }
  return all;
}

/**
 * The lines in view once the panel has moved from these; undefined if it does not move.
 * @param {import('./agent-terminal.js').Terminal} terminal
 * @param {string} question
 * @param {readonly string[]} view
 * @returns {Promise<readonly string[] | undefined>}
 */
async function nextView(terminal, question, view) {
  for (let look = 0; look < scrollLooks; look++) {
    const screen = await terminal.read();
    const panel = screen === undefined ? undefined : sidePanel(screen, question);
    if (panel?.state === 'answered' && !sameLines(panel.lines, view)) return panel.lines;
    await terminal.wait(scrollStepMs);
  }
  return undefined;
}

/**
 * How many lines at the start of the next view repeat the end of the one before: the most that do.
 * @param {readonly string[]} before
 * @param {readonly string[]} next
 */
function overlapOf(before, next) {
  for (let size = Math.min(before.length, next.length - 1); size > 0; size--) {
    if (sameLines(before.slice(before.length - size), next.slice(0, size))) return size;
  }
  return 0;
}

/** @param {readonly string[]} a @param {readonly string[]} b */
function sameLines(a, b) {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

/** @param {readonly string[]} lines */
function withoutBlankEnds(lines) {
  const first = lines.findIndex((line) => line !== '');
  const last = lines.findLastIndex((line) => line !== '');
  return first < 0 ? [] : lines.slice(first, last + 1);
}

/**
 * The answer with the lines the panel wrapped joined again, so the page wraps them at its own width: a line was
 * wrapped when the next one's first word would not have fitted after it, or would just have filled it — Claude Code
 * wraps some of those too. A table's lines are never joined.
 * @param {readonly string[]} lines
 * @param {number} width
 * @returns {string[]}
 */
function unwrapped(lines, width) {
  /** @type {string[]} */
  const joined = [];
  lines.forEach((line, index) => {
    const before = lines[index - 1];
    const word = line.trimStart().split(/\s/, 1)[0] ?? '';
    const wrapped = before !== undefined && before !== '' && word !== '' && !tableLine.test(before) && !tableLine.test(line) && [...before].length + 1 + [...word].length >= width;
    if (wrapped) joined.push(`${joined.pop() ?? ''} ${line.trimStart()}`);
    else joined.push(line);
  });
  return joined;
}
