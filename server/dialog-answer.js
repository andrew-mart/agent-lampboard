// @ts-check
// What an agent asks in its terminal told to the page, and an answer from there given to the terminal. The page is told what
// to show, and an id for it; it answers by that id and the place of what was pressed. The keys are taken from what the
// terminal asks as the answer comes, and only if that is the same still: the question may be answered in the terminal
// meanwhile, or taken back by the agent, and another asked in its place. A key goes there only right after a look that shows
// the question it answers, and the cursor on what the key is for.
import { createHash } from 'node:crypto';
import { briefLooks, hasDrawn, lettersDrawn, settleOn } from './agent-terminal.js';
import { isWhereMeant } from './dialog-steps.js';

/**
 * @typedef {import('./agent-terminal.js').AgentTerminal} AgentTerminal
 * @typedef {import('./dialog-steps.js').Steps} Steps
 * @typedef {import('./dialog-steps.js').TerminalDialog} TerminalDialog
 * @typedef {import('./dialog-steps.js').TerminalOption} TerminalOption
 * @typedef {import('../public/model/dialog.js').DialogAnswer} DialogAnswer
 * @typedef {import('../public/model/dialog.js').DialogReply} DialogReply
 * @typedef {object} Typing — what an answer comes to
 * @property {TerminalDialog} asked — what the terminal asks
 * @property {string} screen — it was read off
 * @property {TerminalOption | undefined} option - pressed: none, if it was a level of effort or a way on
 * @property {Steps} steps — of what was pressed
 * @property {string} words — one's own, for their place among the steps
 */

/** A pause between the keys of an answer: a digit opens "Type something" for the words that follow, the dialog redrawn first. */
const answerStepMs = 150;

/**
 * What the page is told: all but the keys, and that an answer takes one's own words where they are among its keys.
 * @param {TerminalDialog} asked
 * @returns {import('../public/model/dialog.js').Dialog}
 */
export function toldOf(asked) {
  const { lines, options, effort, ways, sessionOnly } = asked;
  return {
    id: idOf(asked),
    question: digestOf([questionOf(asked), asked.since]),
    lines,
    options: options.map(({ steps, ...option }) => ({ ...option, takesWords: steps.includes('words') })),
    effort: effort && { ...effort, levels: effort.levels.map(({ steps, ...level }) => level) },
    ways: ways.map(({ steps, ...way }) => way),
    sessionOnly: sessionOnly === true,
  };
}

/**
 * The id of what is asked: of all its words, the answers, the ticks, the cursor's place, and the keys counted from it. An agent
 * asks about one command after another with the same answers; an answer to the first is none to the second.
 * @param {TerminalDialog} asked
 */
function idOf(asked) {
  return digestOf(asked);
}

/** @param {unknown} what — plain JSON */
function digestOf(what) {
  return createHash('sha256').update(JSON.stringify(what)).digest('base64url');
}

/**
 * An answer to what the agent asks, all of it by keys and words.
 * @param {AgentTerminal} terminal
 * @param {DialogAnswer} answer
 * @returns {Promise<DialogReply>}
 */
export function answerDialog(terminal, answer) {
  return answerWhileShown(terminal, answer, (typing) => typeAnswer(terminal, typing));
}

/**
 * An answer given only while the terminal asks what the page was told: in the prompt box its keys would be typed as text, and
 * a card clicked again once its keys opened the next screen answers nothing there.
 * @param {AgentTerminal} terminal
 * @param {DialogAnswer} answer
 * @param {(typing: Typing) => Promise<DialogReply>} give
 * @param {{ seen?: string | undefined }} [look] - seen: the screen as it was looked at just now; it is looked at, unless told
 * @returns {Promise<DialogReply>}
 */
export async function answerWhileShown(terminal, { dialog, pressed, words }, give, { seen } = {}) {
  const screen = seen ?? (await terminal.read());
  const asked = screen === undefined ? undefined : terminal.box.dialogOf(screen);
  if (screen === undefined || asked === undefined || idOf(asked) !== dialog) return { ok: false, error: 'no-dialog' };
  const steps = stepsOf(asked, pressed) ?? [];
  // nothing to press there; or words where none are taken, or none where they are
  if (steps.length === 0 || steps.includes('words') !== (words !== '')) return { ok: false, error: 'no-dialog' };
  return give({ asked, screen, option: 'option' in pressed ? asked.options[pressed.option] : undefined, steps, words });
}

/**
 * An answer to a question that the terminal has drawn anew since the page was told of it, maybe with more of it in view: the same one there.
 * @param {DialogAnswer} answer
 * @param {{ told: TerminalDialog, now: TerminalDialog }} question — told: the one answered
 * @returns {DialogAnswer | undefined} — none: another question stands there, or it has no such answer
 */
export function sameAnswer({ pressed, words }, { told, now }) {
  if (!asksStill(now, told)) return undefined;
  const again = pressedIn(now, { told, pressed });
  return again && { dialog: idOf(now), pressed: again, words };
}

/**
 * What was pressed, by its place in the question drawn anew.
 * @param {TerminalDialog} now
 * @param {{ told: TerminalDialog, pressed: import('../public/model/dialog.js').Pressed }} before
 * @returns {import('../public/model/dialog.js').Pressed | undefined}
 */
function pressedIn(now, { told, pressed }) {
  if ('level' in pressed) return undefined;
  if ('way' in pressed) {
    const way = now.ways.findIndex(({ label }) => label === told.ways[pressed.way]?.label);
    return way === -1 ? undefined : { way };
  }
  const meant = told.options[pressed.option];
  const option = now.options.findIndex(({ number, label }) => number === meant?.number && label === meant?.label);
  return option === -1 ? undefined : { option };
}

/**
 * The steps of what was pressed, by its place.
 * @param {TerminalDialog} asked
 * @param {import('../public/model/dialog.js').Pressed} pressed
 * @returns {Steps | undefined} — none: nothing of what is asked stands there
 */
function stepsOf({ options, effort, ways }, pressed) {
  if ('option' in pressed) return options[pressed.option]?.steps;
  if ('level' in pressed) return effort?.levels[pressed.level]?.steps;
  return ways[pressed.way]?.steps;
}

/**
 * The keys and words of an answer, one after another, each only once the terminal shows what the one before it was to lead to.
 * @param {AgentTerminal} terminal
 * @param {Typing} typing
 * @returns {Promise<DialogReply>}
 */
export async function typeAnswer(terminal, typing) {
  let shown = typing.asked;
  for (const [at, step] of typing.steps.entries()) {
    const key = typing.steps[at - 1];
    const now = key === undefined ? shown : await shownAfter(terminal, typing, { before: shown, key, next: step });
    if (now === undefined) return { ok: false, error: 'no-dialog' };
    const taken = step === 'words' ? await terminal.text(typing.words) : await terminal.keys(step);
    if (!taken) return { ok: false, error: 'send-failed' };
    await terminal.wait(answerStepMs);
    shown = now;
  }
  return { ok: true };
}

/**
 * What the terminal asks after a key, once that is the same still and its cursor is where the next one is meant to be pressed.
 * @param {AgentTerminal} terminal
 * @param {Typing} typing
 * @param {{ before: TerminalDialog, key: Steps[number], next: Steps[number] }} step — before: what it showed as the key was pressed
 * @returns {Promise<TerminalDialog | undefined>} — none: the next key would answer something else
 */
async function shownAfter(terminal, { asked, words }, { before, key, next }) {
  /** @param {string} screen */
  const isReady = (screen) => {
    const now = terminal.box.dialogOf(screen);
    if (now === undefined) return key === 'words' && holdsWords(terminal, screen, words);
    return (key === 'words' ? asksOverWords : asksStill)(now, asked) && isWhereMeant(now, { asked, before, key, next });
  };
  const screen = await settleOn(terminal, isReady, briefLooks);
  // with one's own words alone in view the question is what it was
  return screen === undefined ? undefined : terminal.box.dialogOf(screen) ?? before;
}

/** So many letters tell one's own words from an answer of the next question that begins as they do. */
const tellingLetters = 24;

/**
 * Whether own words stand where they were typed, the question they answer out of view: long ones push it off a small screen. All that is in
 * view on their line has to be of them. Not in the prompt box, back in the question's place: Enter would send them as a prompt.
 * @param {AgentTerminal} terminal
 * @param {string} screen
 * @param {string} words
 */
function holdsWords(terminal, screen, words) {
  if (terminal.box.textIn(screen) !== undefined) return false;
  const typed = terminal.box.ownWordsIn?.(screen) ?? '';
  return lettersDrawn(typed) >= tellingLetters && hasDrawn(words, typed);
}

/**
 * Whether what the agent asks now is what was asked. The answers change with the keys: the cursor goes along them, one is ticked, own
 * words take a choice's place.
 * @param {TerminalDialog} now
 * @param {TerminalDialog} asked
 */
function asksStill(now, asked) {
  return questionOf(now) === questionOf(asked) && now.since === asked.since;
}

/**
 * Whether it asks the same once one's own words stand there: the rows they take leave less room for what is asked, and of a plan the
 * blank lines go first, then its end. All that is in view is to be of it, a line behind another as there.
 * @param {TerminalDialog} now
 * @param {TerminalDialog} asked
 */
function asksOverWords(now, asked) {
  const lines = linesOf(asked);
  let next = 0;
  const isOfIt = linesOf(now).every((line) => {
    const at = lines.indexOf(line, next);
    next = at + 1;
    return at !== -1;
  });
  return isOfIt && now.since === asked.since;
}

/** @param {TerminalDialog} dialog */
const questionOf = ({ question, lines }) => question ?? lines.join('\n');

/** The lines of what is asked but the blank ones, without the ↓ at the edge of a view that has more under it. @param {TerminalDialog} dialog */
const linesOf = (dialog) => questionOf(dialog).split('\n').map((line) => line.replace(/(?:^|\s{2,})↓$/, '').trim()).filter((line) => line !== '');
