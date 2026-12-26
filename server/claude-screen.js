// @ts-check
// What Claude Code's screen shows of its prompt box: the text in it, or its hint about the messages waiting in its queue.
import { withoutStyles } from './agent-terminal.js';

/** The rule lines above and below Claude Code's prompt box — the top one titled while its prompt history is browsed. */
const rule = /^\s*─{3,}(?: History \d+\/\d+ ─+)?\s*$/;

/**
 * The text in Claude Code's prompt box, its lines joined by spaces; undefined when the box is not on the screen (a menu
 * or a dialog is open).
 * @param {string} screen
 * @returns {string | undefined}
 */
export function inputBox(screen) {
  const lines = screen.split('\n');
  const [top, bottom] = lastRules(lines);
  if (top === undefined || bottom === undefined) return undefined;
  const [first, ...rest] = lines.slice(top + 1, bottom).map((line) => line.trim());
  if (first === undefined || !first.startsWith('❯')) return undefined;
  return [first.slice(1), ...rest].join(' ').trim();
}

/** Dim text — SGR 2 — up to the next escape: where its style is reset, or the line ends. */
const dimText = /\u001b\[2m[^\u001b]*/g;

/**
 * The screen as text, from what the terminal shows with its styles: what Claude Code draws dim in its prompt box — a
 * reply it suggests, which Tab takes — is not in the box, and is left out, the box as empty as it is.
 * @param {string} styled — the screen with its escape sequences, as herdr reads it in ansi
 * @returns {string} — as herdr reads the screen in text
 */
export function plainScreen(styled) {
  const plain = withoutStyles(styled);
  const at = promptLine(plain.split('\n'));
  if (at === undefined) return plain;
  const lines = styled.split('\n');
  return withoutStyles(lines.with(at, (lines[at] ?? '').replace(dimText, '')).join('\n'));
}

/** What Claude Code's empty prompt box tells — dim — while messages wait in its queue. */
const queuedHint = /^\s*❯\s+Press up to edit queued messages\s*$/;

/**
 * Whether messages wait in Claude Code's queue, as its empty prompt box tells: its line alone — the conversation over it
 * may well hold these words.
 * @param {string} styled — the screen with its escape sequences, as herdr reads it in ansi
 * @returns {boolean}
 */
export function holdsQueued(styled) {
  const lines = withoutStyles(styled).split('\n');
  const at = promptLine(lines);
  return at !== undefined && queuedHint.test(lines[at] ?? '');
}

/**
 * Where the prompt box's first line is, opened by ❯ under the rule over it; none while the box is not on the screen.
 * @param {readonly string[]} lines — the screen's, as text
 * @returns {number | undefined}
 */
function promptLine(lines) {
  const [top] = lastRules(lines);
  return top !== undefined && (lines[top + 1] ?? '').trimStart().startsWith('❯') ? top + 1 : undefined;
}

/**
 * Where the last two rules of the screen are: the box is between them.
 * @param {readonly string[]} lines
 * @returns {number[]}
 */
function lastRules(lines) {
  return lines.flatMap((line, index) => (rule.test(line) ? [index] : [])).slice(-2);
}
