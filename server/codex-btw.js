// @ts-check
// A side question from the page, as Codex's own /btw: Codex answers it in a side conversation — a fork of the thread. A
// Codex that draws it beside the thread keeps it, a session of its own, which the page goes to. One that switched its
// whole terminal over to it had the answer read off the screen, and the terminal switched back to the main thread: the
// page's next prompt goes there, not into the side conversation.
import { settleOn } from './agent-terminal.js';
import { takeOut } from './codex-box.js';
import { codexInputBox, codexPlaceholder, codexSwitchKey, showsSideConversation, showsWorking } from './codex-screen.js';
import { enterCommand } from './prompt-box.js';

/** A side answer takes as long as Codex thinks: up to a few minutes. */
const answerStepMs = 500;
const answerLooks = 360;
/** How long a side conversation drawn beside the thread takes to be written: Codex writes it with its question. */
const openLooks = 60;

/**
 * @param {import('./agent-terminal.js').AgentTerminal & { recent: () => Promise<string | undefined> }} terminal — recent:
 *   what it showed lately, lines scrolled off its screen included: an answer taller than it
 * @param {{ question: string, beside: () => Promise<string | undefined> }} options — beside: the side conversation Codex
 *   drew beside the thread for it — a session of its own — once Codex wrote it
 * @returns {Promise<import('./btw.js').BtwOutcome>}
 */
export async function driveCodexBtw(terminal, { question, beside }) {
  // the box takes one line: Enter in it would ask too early
  const asked = question.replace(/\s+/g, ' ').trim();
  const screen = await terminal.read();
  const box = screen === undefined ? undefined : codexInputBox(screen);
  if (screen === undefined || box === undefined || showsSideConversation(screen)) return { ok: false, error: 'screen-unreadable' };
  // a draft typed in the terminal would run into the question
  if (box !== codexPlaceholder) return { ok: false, error: 'box-not-empty' };
  if (!(await enterCommand(terminal, `/btw ${asked}`))) return notAsked(terminal, asked);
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
 * Takes the question back out of the box, where Codex left it — its command taken, or not even that.
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @param {string} asked
 * @returns {Promise<import('./btw.js').BtwOutcome>}
 */
async function notAsked(terminal, asked) {
  if (!(await takeOut(terminal, asked))) await takeOut(terminal, `/btw ${asked}`);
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
