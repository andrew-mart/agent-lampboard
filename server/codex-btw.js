// @ts-check
// A side question from the page, as Codex's own /btw: Codex answers it in a side conversation — a fork of the thread. A
// Codex that draws it beside the thread keeps it, a session of its own, which the page goes to. One that switched its
// whole terminal over to it had the answer read off the screen, and the terminal switched back to the main thread: the
// page's next prompt goes there, not into the side conversation.
import { settleOn } from './agent-terminal.js';
import { takeOut } from './codex-box.js';
import { codexInputBox, codexPlaceholder, codexSwitchKey, showsSideConversation, showsWorking } from './codex-screen.js';
import { enterCommand, typeIntoBox } from './prompt-box.js';

/** A side answer takes as long as Codex thinks: up to a few minutes. */
const answerStepMs = 500;
const answerLooks = 360;
/** How long a side conversation drawn beside the thread takes to be written: Codex writes it with its question. */
const openLooks = 60;
/** A text of more characters, pasted, stands in Codex's box as a mark. */
const shownAtMost = 1000;
/** The command, and the blank before its question. */
const command = '/btw ';

/**
 * @param {import('./stash.js').StashingTerminal & { recent: () => Promise<string | undefined> }} terminal — recent:
 *   what it showed lately, lines scrolled off its screen included: an answer taller than it
 * @param {{ question: string, beside: () => Promise<string | undefined> }} options — question: on one line; beside: the side
 *   conversation Codex drew beside the thread for it — a session of its own — once Codex wrote it
 * @returns {Promise<import('../public/model/composer.js').BtwReply>}
 */
export async function driveCodexBtw(terminal, { question: asked, beside }) {
  const screen = await terminal.read();
  const box = screen === undefined ? undefined : codexInputBox(screen);
  if (screen === undefined || box === undefined || showsSideConversation(screen)) return { ok: false, error: 'screen-unreadable' };
  // a draft typed in the terminal would run into the question
  if (box !== codexPlaceholder && !(await terminal.stash.makeRoom({ seen: screen }))) return { ok: false, error: 'box-not-empty' };
  if (!(await ask(terminal, asked))) return notAsked(terminal, asked);
  // Codex draws the side conversation beside the thread and keeps it: it is a session to go to, once Codex wrote it
  for (let look = 0; look < openLooks; look++) {
    const side = await beside();
    if (side !== undefined) return { ok: true, side };
    const now = await terminal.read();
    if (now !== undefined && showsSideConversation(now)) break;
    await terminal.wait(answerStepMs);
  }
  // a thread with nothing said yet opens none
  if ((await settleOn(terminal, showsSideConversation)) === undefined) return notAsked(terminal, asked);
  /** @type {string | undefined} */
  let answer;
  for (let look = 0; look < answerLooks && answer === undefined; look++) {
    const now = await terminal.read();
    if (now !== undefined && answered(now)) answer = answerIn(now) ?? answerIn((await terminal.recent()) ?? '') ?? '';
    else await terminal.wait(answerStepMs);
  }
  // back to the main thread, answered or not, with the key Codex names for it — its Ctrl+/ does not come through a
  // terminal on Windows: there the terminal stays, and the page says so (codex-terminal.js)
  const screenNow = (await terminal.read()) ?? '';
  const key = showsSideConversation(screenNow) ? codexSwitchKey(screenNow) : undefined;
  if (key !== undefined) {
    await terminal.keys(key);
    // the main thread drawn anew, its box back
    await settleOn(terminal, (next) => !showsSideConversation(next) && codexInputBox(next) !== undefined);
  }
  if (answer === undefined) return { ok: false, error: 'no-answer' };
  return answer === '' ? { ok: false, error: 'answer-unreadable' } : { ok: true, answer };
}

/**
 * The question entered as Codex's command. No command is read out of a mark: the name of it goes into the box before a long one.
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @param {string} question
 * @returns {Promise<boolean>} — false: it was not entered
 */
async function ask(terminal, question) {
  const whole = command + question;
  if (whole.length <= shownAtMost) return enterCommand(terminal, whole);
  return (await typeIntoBox(terminal, command)).ok && enterCommand(terminal, question);
}

/**
 * Takes the question back out of the box, where Codex left it: its command taken, or not even that, or nothing but the command's name.
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @param {string} asked
 * @returns {Promise<import('../public/model/composer.js').BtwReply>}
 */
async function notAsked(terminal, asked) {
  for (const left of [asked, command + asked, command]) if (await takeOut(terminal, left)) break;
  return { ok: false, error: 'not-asked' };
}

/**
 * Whether Codex is done with the side conversation's answer: it shows the side conversation, not at work, the answer
 * closed by "Worked for".
 * @param {string} screen
 */
function answered(screen) {
  return showsSideConversation(screen) && !showsWorking(screen) && screen.split('\n').some((line) => /^\s*Worked for\b/.test(line));
}

/**
 * The side conversation's answer: the lines under the question, up to "Worked for", their bullets and indents taken
 * off. None when the question is not shown — scrolled off, the answer taller than the screen.
 * @param {string} shown — the screen, or what the terminal showed lately
 * @returns {string | undefined}
 */
function answerIn(shown) {
  const lines = shown.split('\n');
  const done = lines.findLastIndex((line) => /^\s*Worked for\b/.test(line));
  const question = lines.findLastIndex((line, at) => at < done && line.startsWith('› '));
  if (done === -1 || question === -1) return undefined;
  return lines
    .slice(question + 1, done)
    .map((line) => line.replace(/^• /, '').replace(/^ {2}/, '').trimEnd())
    .join('\n')
    .trim();
}
