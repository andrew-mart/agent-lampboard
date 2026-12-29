// @ts-check
// Codex's prompt box: what it holds, whether keys may go to it, and what is taken back out of it — a draft of the
// terminal's own, a prompt Codex refused, a message out of its queue, one its rewind put back, a side question it did not
// open.
import { isSameDrawn, lettersDrawn, settleWhileChanging } from './agent-terminal.js';
import { codexDialog, codexDraft, isCodexBoxForShell, showsSideConversation, showsSubagent } from './codex-screen.js';
import { clearDraft, erase, isEndOf } from './prompt-box.js';

/**
 * @typedef {import('./agent-terminal.js').AgentTerminal} AgentTerminal
 * @typedef {import('./codex-terminal.js').CodexTerminal} CodexTerminal
 * @typedef {import('./prompt-box.js').Draft} Draft
 */

/** A text longer than this is erased by its lines: hundreds of backspaces take several seconds. */
const backspacedAtMost = 100;
/** The looks at a box a text is taken out of: a busy terminal takes the keys in batches, tens of seconds in all. */
const removedLooks = { still: 20, most: 1200 };
/** At the edge of a line of a draft taller than the box: there is more of it over that line, or under it. */
const moreMark = / {2,}[↑↓]$/gm;
/** The first of the two. */
const moreAbove = / {2,}↑$/m;

/** @type {import('./agent-terminal.js').PromptBox} */
export const codexBox = {
  textIn: (screen) => codexDraft(screen)?.replace(moreMark, ''),
  isCutAbove: (screen) => moreAbove.test(codexDraft(screen) ?? ''),
  isForShell: isCodexBoxForShell,
  dialogOf: codexDialog,
  asks: (screen) => codexDialog(screen) !== undefined,
};

/**
 * The draft in the box of a column of Codex's screen; or why no key may go there: something takes the box's place, a
 * sub-agent's thread shows, whose input its parent controls, or a side conversation in the thread's place, which would take
 * a prompt for a follow-up question.
 * @param {string | undefined} screen
 * @param {'main' | 'side'} column
 * @returns {Draft}
 */
export function draftIn(screen, column) {
  const text = screen === undefined ? undefined : codexDraft(screen);
  if (screen === undefined || text === undefined) return { ok: false, error: 'asking' };
  if (showsSubagent(screen)) return { ok: false, error: 'subagent' };
  if (column === 'main' && showsSideConversation(screen)) return { ok: false, error: 'side' };
  return { ok: true, text, isCut: text.search(moreMark) !== -1 };
}

/**
 * Whether what the box shows is this text and no other: all of it, its end alone — a long one scrolls the box — or the
 * mark of a paste as long. A short fragment cannot tell a longer text, unless the box marks that there is more over it.
 * @param {string} shown
 * @param {string} text
 */
export function shows(shown, text) {
  const pasted = /^\[Pasted (?:text|Content) (\d+) chars\]$/.exec(shown.trimEnd())?.[1];
  if (pasted !== undefined) return Number(pasted) === [...text].length;
  const seen = shown.replace(moreMark, '');
  if (isSameDrawn(text, seen)) return true;
  return (lettersDrawn(seen) >= 24 || moreAbove.test(shown)) && isEndOf(seen, text);
}

/**
 * Takes a text back out of the box, where the box shows it and nothing else.
 * @param {AgentTerminal} terminal
 * @param {string} text
 * @returns {Promise<boolean>} — whether the box is empty
 */
export async function takeOut(terminal, text) {
  const shown = codexDraft((await terminal.read()) ?? '');
  if (shown === undefined || shown === '' || !shows(shown, text)) return shown === '';
  await eraseShown(terminal, shown, text);
  return (await settleWhileChanging(terminal, (screen) => codexDraft(screen) === '', codexDraft, removedLooks)) !== undefined;
}

/**
 * The keys that erase a text at the box's end: a paste's mark goes whole at one backspace — or the rest of it key by key.
 * @param {AgentTerminal} terminal
 * @param {string} shown — what the box shows of it
 * @param {string} text
 */
async function eraseShown(terminal, shown, text) {
  // Enter can become a newline during paste. Remove that extra character first, including after a paste marker.
  if (shown.endsWith('\n') && !(await terminal.keys('backspace'))) return;
  const mark = /\[Pasted Content \d+ chars\]$/.exec(shown.replace(/\n$/, ''))?.[0];
  if (mark !== undefined) {
    await terminal.keys('backspace');
    const left = codexDraft((await terminal.read()) ?? '');
    if (left !== undefined && /\[Pasted Content \d+ chars$/.test(left)) await erase(terminal, [...mark].length - 1);
  } else if (shown.length > backspacedAtMost && isSameDrawn(text, shown)) await terminal.keys(...lineErasers(shown, 'ctrl+u'), ...shellMarkEraser(shown));
  // before a command that it does not know Codex leaves the cursor
  else if (!text.startsWith('/') || (await terminal.keys('ctrl+e'))) await erase(terminal, [...text].length);
}

/**
 * Clears the box of a draft (clearDraft), line by line, the keys brought over to the box first.
 * @param {CodexTerminal} terminal
 */
export function clearCodexDraft(terminal) {
  return clearDraft(terminal, {
    draftOf: (screen) => draftIn(screen, terminal.column),
    eraseAround: (text) => terminal.keys(...lineErasers(text, 'ctrl+u'), ...lineErasers(text, 'ctrl+k'), ...shellMarkEraser(text)),
    lookToPress: terminal.focus,
  });
}

/**
 * The key that takes the ! of a shell command out of the box once the command is erased: it stands in the mark's place, on no
 * line of the text.
 * @param {string} shown
 * @returns {string[]}
 */
function shellMarkEraser(shown) {
  return shown.startsWith('!') ? ['backspace'] : [];
}

/**
 * The keys that erase a box by its lines: one stroke per nonempty line and one per line break — Ctrl+U removes the text
 * before the cursor on its line, or the line break at its start, Ctrl+K what is after it.
 * @param {string} shown
 * @param {'ctrl+u' | 'ctrl+k'} key
 * @returns {string[]}
 */
function lineErasers(shown, key) {
  const lines = shown.split('\n');
  const strokes = lines.length - 1 + lines.filter((line) => line.length > 0).length;
  return Array.from({ length: strokes }, () => key);
}
