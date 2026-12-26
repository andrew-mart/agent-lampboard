// @ts-check
// An agent's prompt box, worked through its terminal: a text typed into it and seen there, the key that sends it, a draft
// or a queue taken out of it. How its box is drawn, and what the agent asks in the box's place, each agent knows of itself.
import { briefLooks, settleOn, settleWhileChanging, showsEndOf, squash, stepMs } from './agent-terminal.js';

/**
 * @typedef {import('./agent-terminal.js').Terminal} Terminal
 * @typedef {import('./agent-terminal.js').AgentTerminal} AgentTerminal
 * @typedef {import('../public/model/composer.js').SendRefusal} SendRefusal
 * @typedef {{ ok: true } | { ok: false, error: SendRefusal }} Sent
 * @typedef {{ ok: true, text: string } | { ok: false, error: SendRefusal }} Draft — what the box holds not sent yet, empty
 *   without any; or why no key may go to the box now
 * @typedef {(screen: string | undefined) => Draft} DraftOf
 */

/**
 * The looks at the box for a text typed to show there: while the box keeps changing the text is still coming — agy takes
 * a long one a few characters at a time, tens of seconds on Windows — and the wait goes on, at most some minutes; the box
 * standing still this many looks — some seconds: an agent short of memory draws what it was typed that late — the text
 * went elsewhere.
 */
const typedLooks = { still: 60, most: 1200 };
/** How many times a key that sends is pressed at most. */
const sendTries = 3;
/** Keys sent to herdr at once, erasing. */
const eraseChunk = 100;
/** Backspaces more than the box shows, for the breaks it draws in a long line. */
const eraseMore = 10;
/** How many times a box is erased before it is let be. */
const eraseTries = 3;
/** The looks at a box being erased in all. */
const erasedMost = 40;

/**
 * Whether a box holds the text typed into it: it shows the text's end, or the mark Claude Code — or Codex — puts for a
 * paste.
 * @param {string | undefined} shown — what the box shows; none, something in its place: it is not there to hold anything
 * @param {string} text
 */
export function boxHolds(shown, text) {
  return shown !== undefined && (/\[Pasted (text|Content)/.test(shown) || showsEndOf(shown, text));
}

/**
 * A text typed into the box, and a wait until the box shows it. A long text comes into Claude Code — and Codex — as a
 * paste, and a key that comes while it is still being pasted joins it — Enter as a line break, and nothing is sent; agy
 * takes it a few characters at a time. The wait goes on while the box keeps changing; once it has stood still a few
 * seconds the next key may go all the same — unless the text must show there: it went to something over the box.
 * @param {AgentTerminal} terminal
 * @param {string} text
 * @param {{ mustShow: boolean, landed?: (screen: string) => boolean }} options — landed: whether the screen shows the text in
 *   the box; unless told, one with no box has nothing to wait for
 * @returns {Promise<Sent>}
 */
export async function typeIntoBox(terminal, text, { mustShow, landed = (screen) => showsTyped(terminal.box, screen, text) }) {
  if (!(await terminal.text(text))) return { ok: false, error: 'send-failed' };
  const seen = await settleWhileChanging(terminal, landed, terminal.box.textIn, typedLooks);
  if (seen !== undefined || !mustShow) return { ok: true };
  // what the box showed instead: a dialog over it, or an agent slower still
  await warnOfScreen(terminal, `text typed into pane ${terminal.pane} never showed in its box`);
  return { ok: false, error: 'not-typed' };
}

/**
 * @param {import('./agent-terminal.js').PromptBox} box
 * @param {string} screen
 * @param {string} text
 */
function showsTyped(box, screen, text) {
  return box.textIn(screen) === undefined || boxHolds(box.textIn(screen), text);
}

/**
 * For the server's log: what the terminal shows where something else was looked for.
 * @param {Pick<Terminal, 'read'>} terminal
 * @param {string} what
 */
export async function warnOfScreen(terminal, what) {
  const screen = (await terminal.read()) ?? '';
  console.warn(`${what}; its screen ends with:\n${screen.split('\n').slice(-12).join('\n')}`);
}

/**
 * The text the box holds sent with the key — once the box lets it go: sent, or queued by the agent at work.
 * @param {AgentTerminal} terminal
 * @param {string} text
 * @param {string} key
 * @returns {Promise<Sent>}
 */
export function sendTyped(terminal, text, key) {
  return pressUntilTaken(terminal, key, (screen) => !boxHolds(terminal.box.textIn(screen), text));
}

/**
 * The key that sends, and again while the screen does not show it taken: an Enter right after a long paste Claude Code may
 * take for none. Not taken after a few, nothing is sent: the terminal has it still.
 * @param {Terminal} terminal
 * @param {string} key
 * @param {(screen: string) => boolean} taken
 * @returns {Promise<Sent>}
 */
export async function pressUntilTaken(terminal, key, taken) {
  for (let tries = 0; tries < sendTries; tries++) {
    if (!(await terminal.keys(key))) return { ok: false, error: 'send-failed' };
    if ((await settleOn(terminal, taken, briefLooks)) !== undefined) return { ok: true };
    // once more only if it is not taken now either
    const now = await terminal.read();
    if (now === undefined) break;
    if (taken(now)) return { ok: true };
  }
  return { ok: false, error: 'not-sent' };
}

/**
 * Characters erased, in bounded batches.
 * @param {Terminal} terminal
 * @param {number} count
 * @param {'backspace' | 'delete'} [key]
 * @returns {Promise<boolean>} — false: herdr did not take the keys
 */
export async function erase(terminal, count, key = 'backspace') {
  for (let left = count; left > 0; left -= eraseChunk) {
    if (!(await terminal.keys(...Array.from({ length: Math.min(left, eraseChunk) }, () => key)))) return false;
  }
  return true;
}

/**
 * The draft erased from the box, nothing sent and no turn stopped: by backspaces and deletes — the cursor may be in its
 * middle — and the box looked at until it is empty.
 * @param {Terminal} terminal
 * @param {DraftOf} draftOf
 * @returns {Promise<import('../public/model/composer.js').ClearInputOutcome>}
 */
export async function clearDraft(terminal, draftOf) {
  const draft = await steadyDraft(terminal, draftOf);
  if (!draft.ok) return draft;
  if (draft.text === '') return { ok: true, cleared: false };
  const length = [...draft.text].length;
  if (!(await erase(terminal, length)) || !(await erase(terminal, length, 'delete'))) return { ok: false, error: 'send-failed' };
  return (await emptied(terminal, draftOf, briefLooks)) ? { ok: true, cleared: true } : { ok: false, error: 'box-not-cleared' };
}

/**
 * The draft in the box, looked at twice before a key goes there: one being typed in the terminal is let be.
 * @param {Pick<Terminal, 'read' | 'wait'>} terminal
 * @param {DraftOf} draftOf
 * @returns {Promise<Draft | { ok: false, error: 'input-changed' }>}
 */
export async function steadyDraft(terminal, draftOf) {
  const draft = draftOf(await terminal.read());
  if (!draft.ok || draft.text === '') return draft;
  await terminal.wait(stepMs);
  const again = draftOf(await terminal.read());
  return again.ok && again.text !== draft.text ? { ok: false, error: 'input-changed' } : again;
}

/**
 * Whether the box empties once its text is being erased: while it changes, it is still emptying.
 * @param {Pick<Terminal, 'read' | 'wait'>} terminal
 * @param {DraftOf} draftOf
 * @param {number} still — the looks it may stand still with text in it
 * @returns {Promise<boolean>}
 */
export async function emptied(terminal, draftOf, still) {
  const text = (/** @type {string} */ screen) => {
    const draft = draftOf(screen);
    return draft.ok ? draft.text : undefined;
  };
  return (await settleWhileChanging(terminal, (screen) => text(screen) === '', text, { still, most: erasedMost })) !== undefined;
}

/**
 * The agent's queue, put into its empty box by ↑ — every message in it, a line each — taken out of the box for the page's:
 * the messages as the page sent them when the box holds the last it sent — the box wraps a long line — else as the box
 * shows them.
 * @param {AgentTerminal} terminal
 * @param {{ shown: string | undefined, sent: readonly string[] }} queue — shown: what the box shows once ↑ was pressed;
 *   sent: the prompts the page sent the session, the latest last
 * @returns {Promise<import('../public/model/composer.js').TakeBackOutcome>}
 */
export async function takeQueueOut(terminal, { shown, sent }) {
  if (shown === undefined || shown === '') return { ok: false, error: 'not-taken' };
  if (!(await emptyBox(terminal, shown))) return { ok: false, error: 'box-not-cleared' };
  return { ok: true, text: asSent(shown, sent) };
}

/**
 * Empties the box of what it shows: backspaces for each character of it and a few more — the box draws a long line
 * wrapped, a break more for each — until it shows nothing; a few tries.
 * @param {AgentTerminal} terminal
 * @param {string} shown
 * @returns {Promise<boolean>} — whether it is empty
 */
async function emptyBox(terminal, shown) {
  const { box } = terminal;
  let left = shown;
  for (let tries = 0; tries < eraseTries && left !== ''; tries++) {
    await erase(terminal, [...left].length + eraseMore);
    const empty = await settleOn(terminal, (screen) => box.textIn(screen) === '');
    const now = empty === undefined ? box.textIn((await terminal.read()) ?? '') : '';
    if (now === undefined) return false;
    left = now;
  }
  return left === '';
}

/**
 * The messages a box holds, as the page sent them: the last of the prompts sent whose words, run together, are the box's,
 * joined as messages are; none of them — queued in the terminal itself — the box's words as it shows them.
 * @param {string} shown
 * @param {readonly string[]} sent
 * @returns {string}
 */
function asSent(shown, sent) {
  const words = squash(shown);
  for (let from = sent.length - 1; from >= 0; from--) {
    const run = sent.slice(from);
    if (squash(run.join('')) === words) return run.join('\n\n');
  }
  return shown;
}
