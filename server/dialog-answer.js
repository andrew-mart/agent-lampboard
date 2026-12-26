// @ts-check
// What an agent asks in its terminal told to the page, and an answer from there given to the terminal. The page is told what
// to show, and an id for it; it answers by that id and the place of what was pressed. The keys are taken from what the
// terminal asks as the answer comes, and only if that is the same still: the question may be answered in the terminal
// meanwhile, or taken back by the agent, and another asked in its place. A key goes there only right after a look that shows
// the question it answers.
import { createHash } from 'node:crypto';
import { briefLooks, settleOn, showsEndOf } from './agent-terminal.js';

/**
 * @typedef {import('./agent-terminal.js').AgentTerminal} AgentTerminal
 * @typedef {import('./dialog-steps.js').Steps} Steps
 * @typedef {import('./dialog-steps.js').TerminalDialog} TerminalDialog
 * @typedef {import('../public/model/dialog.js').DialogAnswer} DialogAnswer
 * @typedef {import('../public/model/dialog.js').DialogReply} DialogReply
 * @typedef {{ asked: TerminalDialog, screen: string, steps: Steps, words: string }} Typing — what an answer comes to: what the
 *   terminal asks, the screen it was read off, the steps of what was pressed, one's own words among them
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
    lines,
    options: options.map(({ steps, ...option }) => ({ ...option, takesWords: steps.includes('words') })),
    effort: effort && { ...effort, levels: effort.levels.map(({ steps, ...level }) => level) },
    ways: ways.map(({ steps, ...way }) => way),
    sessionOnly: sessionOnly === true,
  };
}

/**
 * The id of what is asked: of the words, the answers, the ticks, the cursor's place, and the keys counted from it. An agent
 * asks about one command after another with the same answers; an answer to the first is none to the second.
 * @param {TerminalDialog} asked
 */
function idOf(asked) {
  return createHash('sha256').update(JSON.stringify(asked)).digest('base64url');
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
 * @returns {Promise<DialogReply>}
 */
export async function answerWhileShown(terminal, { dialog, pressed, words }, give) {
  const screen = await terminal.read();
  const asked = screen === undefined ? undefined : terminal.box.dialogOf(screen);
  if (screen === undefined || asked === undefined || idOf(asked) !== dialog) return { ok: false, error: 'no-dialog' };
  const steps = stepsOf(asked, pressed) ?? [];
  // nothing to press there; or words where none are taken, or none where they are
  if (steps.length === 0 || steps.includes('words') !== (words !== '')) return { ok: false, error: 'no-dialog' };
  return give({ asked, screen, steps, words });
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
 * The keys and words of an answer, one after another, each while the terminal shows what the ones before it lead to.
 * @param {AgentTerminal} terminal
 * @param {Typing} typing
 * @param {(now: TerminalDialog | undefined, typed: Steps) => boolean} [follows] - whether what is asked now follows from the steps
 *   typed so far; unless told, it is the same question
 * @returns {Promise<DialogReply>}
 */
export async function typeAnswer(terminal, { asked, steps, words }, follows = (now) => asksStill(now, asked)) {
  for (const [at, step] of steps.entries()) {
    const typed = steps.slice(0, at);
    /** @param {string} screen */
    const goesOn = (screen) => follows(terminal.box.dialogOf(screen), typed) || (typed.at(-1) === 'words' && holdsWords(terminal, screen, words));
    if (at > 0 && (await settleOn(terminal, goesOn, briefLooks)) === undefined) return { ok: false, error: 'no-dialog' };
    const taken = step === 'words' ? await terminal.text(words) : await terminal.keys(step);
    if (!taken) return { ok: false, error: 'send-failed' };
    await terminal.wait(answerStepMs);
  }
  return { ok: true };
}

/**
 * Whether own words stand where they were typed: long ones push the question they answer out of a small screen. Not in the
 * prompt box, back in the question's place: Enter would send them as a prompt.
 * @param {AgentTerminal} terminal
 * @param {string} screen
 * @param {string} words
 */
function holdsWords(terminal, screen, words) {
  return terminal.box.textIn(screen) === undefined && showsEndOf(screen, words);
}

/**
 * Whether what the agent asks now is what was asked: all it said over the answers it says still. Of one of several questions the
 * last line alone: their tabs over it are ticked as they are answered, and a long one loses its first line in a low terminal. The
 * answers change with the keys: the cursor goes along them, one is ticked, own words take a choice's place.
 * @param {TerminalDialog | undefined} now
 * @param {TerminalDialog} asked
 */
function asksStill(now, { lines, isOneOfSeveral }) {
  const stays = isOneOfSeveral ? lines.slice(-1) : lines;
  return now !== undefined && stays.every((line) => now.lines.includes(line));
}
