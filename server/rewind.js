// @ts-check
// Rewinding a live session from the page: Claude Code's /rewind menu, driven with keys in its terminal. Every step is
// checked against the screen, the message by its full text on the confirmation; on any surprise the menu is closed and
// nothing is restored.
import { withoutPasteTags } from '../public/model/pasted.js';
import { isSameDrawn, lettersDrawn, settleOn, startsDrawn, stepMs } from './agent-terminal.js';
import { countedEntries, latestPrompt, writtenPrompt } from './branch.js';
import { holdsPaste, inputBox, rowsInView, shownInBox, tellsOfStash } from './claude-screen.js';
import { byArrows, byDigits, cancelling, goingBack, toRowsOutOfView, wholeList } from './dialog-steps.js';
import { boxHolds, enterCommand } from './prompt-box.js';

/**
 * @typedef {'both' | 'conversation' | 'code' | 'summarize-from' | 'summarize-up-to'} RewindAction
 * @typedef {import('./agent-terminal.js').Terminal} Terminal
 * @typedef {import('./dialog-steps.js').TerminalDialog} TerminalDialog
 * @typedef {import('../public/model/refusals.js').Refusal<'rewind'>} RewindRefusal
 * @typedef {{ ok: true, restoredPrompt: boolean } | import('../public/model/refusals.js').Refused<'rewind'>} RewindOutcome
 *
 * A message that the rewind menu lists.
 * @typedef {object} MenuMessage
 * @property {string} prompt Its text as its user has it, whole.
 * @property {number | undefined} sentAt When it was sent, in ms. The confirmation tells its age.
 * @property {import('./branch.js').Rewind} rewind What is to be noted once the session is rewound to before it.
 */

const listMarker = 'Restore the code and/or';
/** How the confirmation opens: "Restore to the point before you sent this message:" since Claude Code 2.1.32x. */
const confirmOpening = /Restore to the point|Confirm you want to/g;
/** Actions after which Claude Code puts the message back into the prompt box. */
/** @type {ReadonlySet<RewindAction>} */
const restoresPrompt = new Set(['both', 'conversation', 'summarize-from']);
/** The looks for a summary from the message: the model may write it for minutes before the message is back in the box. */
const summaryLooks = 180_000 / stepMs;
/** How far from the counted position to look for the message: the menu may list a message or two the count did not. */
const searchSteps = [0, 1, -1, 2, -2, 3, -3];

/** @type {Readonly<Record<RewindAction, RegExp>>} */
const optionPatterns = {
  both: /(\d)\. Restore code and conversation/,
  conversation: /(\d)\. Restore conversation/,
  code: /(\d)\. Restore code(?! and)/,
  'summarize-from': /(\d)\. Summarize from here/,
  'summarize-up-to': /(\d)\. Summarize up to here/,
};

/** The confirmation shows three rows of a message at most, and "…" at the end of them if there is more of it. */
const mostRows = 3;
/** On the confirmation it shows a message without a tag and all that is in it. */
const tagWithText = /<([a-z][\w-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g;

/**
 * Finds the message that the confirmation is about, among those that the menu lists.
 *
 * The confirmation shows how the message begins and how old it is. Of messages with the same words the latest that fits is
 * given: whichever of them was picked, all from the latest on is gone once the conversation is restored.
 * @param {string} screen
 * @param {readonly MenuMessage[]} messages In the menu's order.
 * @param {number} now ms
 * @returns {MenuMessage | undefined} Nothing if no message fits, or if messages of different words do.
 */
export function confirmedMessage(screen, messages, now) {
  // the age stands as it was when the confirmation opened, which may be long ago: only too young a message is ruled out by it
  const least = ageShown(screen)?.least ?? -Infinity;
  const isOldEnough = (/** @type {MenuMessage} */ { sentAt }) => sentAt === undefined || now - sentAt >= least;
  const fitting = messages.filter((message) => isOldEnough(message) && confirmShows(screen, message.prompt));
  const latest = fitting.at(-1);
  return fitting.every(({ prompt }) => prompt === latest?.prompt) ? latest : undefined;
}

/**
 * Tells whether the confirmation shows this message: its rows are the message, or how it begins. The conversation above
 * the menu may show the same words, so only the rows in the confirmation's frame count.
 * @param {string} screen
 * @param {string} prompt
 * @returns {boolean}
 */
function confirmShows(screen, prompt) {
  const lines = framedLines(screen);
  const rows = shownAge.test(lines.at(-1) ?? '') ? lines.slice(0, -1) : lines;
  const shown = rows.join('');
  if (lettersDrawn(shown) === 0) return false;
  const isCut = rows.length >= mostRows && rows.at(-1)?.endsWith('…') === true;
  // a message that is nothing but a tag is shown with it
  return [prompt, prompt.replace(tagWithText, '')].some((text) => (isCut ? startsDrawn(text, shown) : isSameDrawn(text, shown)));
}

/**
 * Gives the lines in the confirmation's frame, without its bar: the rows of the message, and its age under them.
 * @param {string} screen
 */
function framedLines(screen) {
  const from = confirmFrom(screen);
  const lines = from === undefined ? [] : screen.slice(from).split('\n').map((line) => line.trim());
  return lines.filter((line) => line.startsWith('│')).map((line) => line.slice(1).trim());
}

/**
 * Where the confirmation's words start, right after its opening — the last one, under the conversation; none while the
 * confirmation is not shown.
 * @param {string} screen
 * @returns {number | undefined}
 */
function confirmFrom(screen) {
  const last = [...screen.matchAll(confirmOpening)].at(-1);
  return last?.index === undefined ? undefined : last.index + last[0].length;
}

/** @param {string} screen */
const showsConfirm = (screen) => confirmFrom(screen) !== undefined;

/** @param {string} screen */
const showsList = (screen) => screen.includes(listMarker) && !showsConfirm(screen);

/** A message's age as the confirmation tells it: (20s ago), (9m ago), (8h ago), (2d ago). */
const shownAge = /^\((\d+)([smhd]) ago\)$/;

/** How much older a message may look on its confirmation than when the rewind began: the menu gone through key by key. */
const keysMs = 60_000;

/**
 * Whether the age the confirmation shows fits the message's: one sent again word for word, hours apart, is told apart
 * so. A unit either way: Claude Code rounds as it does; and older by the time of the keys. With no age shown, or none
 * known, the words alone tell.
 * @param {string} screen
 * @param {number | undefined} sentAt — when the message was sent, ms; none when the transcript has no time for it
 * @param {number} now — when the rewind began, ms
 * @returns {boolean}
 */
function ageFits(screen, sentAt, now) {
  const age = ageShown(screen);
  if (age === undefined || sentAt === undefined) return true;
  const elapsed = now - sentAt;
  return elapsed >= age.least - keysMs && elapsed < age.most;
}

/** @type {Readonly<Record<string, number>>} */
const unitMs = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/**
 * Reads how old the message was when the confirmation opened.
 * @param {string} screen
 * @returns {{ least: number, most: number } | undefined} Its age in ms, within a unit either way, as Claude Code rounds it.
 *   Nothing if no age is shown.
 */
function ageShown(screen) {
  const [, count, unit] = shownAge.exec(framedLines(screen).at(-1) ?? '') ?? [];
  const ms = unitMs[unit ?? ''];
  return ms === undefined ? undefined : { least: (Number(count) - 1) * ms, most: (Number(count) + 2) * ms };
}

/**
 * The number key of the action, as the confirmation numbers it: without code changes the code options are gone.
 * @param {string} screen
 * @param {RewindAction} action
 * @returns {string | undefined}
 */
export function optionKey(screen, action) {
  const from = confirmFrom(screen);
  if (from === undefined) return undefined;
  const options = screen.slice(from).replace(/[│❯↓]/g, ' ').replace(/\s+/g, ' ');
  return optionPatterns[action].exec(options)?.[1];
}

/** The menu's title, on a line of its own under the rule over it. */
const menuTitle = /^\s*Rewind\s*$/;
// the keys told under the menu's screens: Claude Code 2.1.358 writes them in lower case
/** The keys the list of messages takes, under it. */
const listKeys = /Enter to continue · Esc to cancel/i;
/** The keys the confirmation takes, under it — none told before Claude Code 2.1.358. */
const confirmKeys = /^enter to confirm · esc to go back$/;
/** An action of the confirmation: its digit — the cursor ❯ on the one chosen, ↓ on the last shown of more. */
const actionLine = /^\s*([❯↓])?\s*(\d)\.\s+(.*\S)\s*$/;
/** What rewinding to a message does to the code, as it stands under it: "note.txt +1", "No code changes". */
const codeChanges = /\s[+-]\d+(?:\s|$)|^(?:No code (?:changes|restore)|Checking for code changes|Code changes unknown)\b|can't restore/;
/** What stands behind a summary under the cursor, where one's own words can be typed. */
const contextHint = /: add context \(optional\)$/;

/**
 * Claude Code's /rewind — typed in the page's box, it opens in the terminal — as the page shows it and answers it: the
 * messages sent, each with what rewinding it does to the code, "(current)" last, gone along with the arrows, Enter
 * opening one; or the confirmation of one, its actions picked by digit, Esc back to the messages. None for any other
 * screen, nor for the narrow list of earlier Claude Code, its messages not set apart from what is said over them.
 * @param {string} screen
 * @returns {TerminalDialog | undefined}
 */
export function rewindDialog(screen) {
  const lines = screen.split('\n');
  const top = lines.findLastIndex((line) => menuTitle.test(line));
  if (top === -1) return undefined;
  const panel = lines.slice(top + 1);
  return confirmationDialog(panel) ?? messagesDialog(panel) ?? nothingDialog(panel);
}

/**
 * /rewind with nothing to rewind to — a conversation summarized up to its last message — says so, to be left with Esc.
 * @param {readonly string[]} panel — the menu's lines under its title
 * @returns {TerminalDialog | undefined}
 */
function nothingDialog(panel) {
  const said = panel.find((line) => /^\s*Nothing to rewind to/.test(line));
  const isLeftWithEsc = panel.some((line) => /^\s*esc to cancel\s*$/i.test(line));
  return said === undefined || !isLeftWithEsc ? undefined : { lines: ['Rewind', said.trim()], options: [], ways: [goingBack] };
}

/**
 * The list of messages: the lines over them, then each message a block of its own — its words, the cursor on the one
 * chosen, and under them what rewinding it does to the code. In a very low terminal all of them are one block, of their words alone.
 * @param {readonly string[]} panel — the menu's lines under its title
 * @returns {TerminalDialog | undefined}
 */
function messagesDialog(panel) {
  const head = panel.findIndex((line) => line.includes(listMarker));
  const keys = panel.findLastIndex((line, at) => listKeys.test(`${line.trim()} ${(panel[at + 1] ?? '').trim()}`));
  if (head === -1 || keys < head) return undefined;
  const { above, below } = rowsInView(panel.slice(head, keys));
  const [said = [], ...listed] = blocksOf(panel.slice(head, keys));
  const blocks = listed.map((block) => rowsInView(block).inView).filter((block) => block.length > 0);
  const messages = blocks.length === 1 ? blocks.flatMap(messagesIn) : blocks;
  const options = messages.map(([first = '', ...under]) => {
    const words = first.trim();
    const detail = under.length === 0 ? undefined : under.map((line) => line.trim()).join(' ');
    return { label: words.replace(/^❯\s+/, ''), detail, current: words.startsWith('❯') };
  });
  if (options.length === 0) return undefined;
  const rows = wholeList(options, { above, below });
  return { lines: ['Rewind', said.map((line) => line.trim()).join(' ')], options: byArrows(options), rows, ways: [...toRowsOutOfView(rows), cancelling] };
}

/**
 * The messages in a block of lines, each with what stands under it.
 * @param {readonly string[]} block
 * @returns {string[][]}
 */
function messagesIn(block) {
  /** @type {string[][]} */
  const messages = [];
  for (const line of block) {
    const last = messages.at(-1);
    if (last !== undefined && codeChanges.test(line.trim())) last.push(line);
    else messages.push([line]);
  }
  return messages;
}

/**
 * The confirmation of a message: what it says — the message and how long ago it was sent, each in its frame │, what
 * rewinding does — the actions, numbered, and what it warns of under them. A digit picks its action, but with the cursor on a
 * summary, which takes words of one's own: it would be one of them.
 * @param {readonly string[]} panel — the menu's lines under its title
 * @returns {TerminalDialog | undefined}
 */
function confirmationDialog(panel) {
  const opening = panel.findIndex((line) => line.search(confirmOpening) !== -1);
  const first = panel.findIndex((line, at) => at > opening && actionLine.test(line));
  if (opening === -1 || first === -1) return undefined;
  let last = first;
  while (actionLine.test(panel[last + 1] ?? '')) last++;
  const options = panel.slice(first, last + 1).flatMap((line) => {
    const action = actionLine.exec(line);
    return action === null ? [] : [{ number: action[2], label: (action[3] ?? '').replace(contextHint, ''), current: action[1] === '❯' }];
  });
  const isOnSummary = options.some(({ label, current }) => current && label.startsWith('Summarize'));
  const warned = panel.slice(last + 1).map((line) => line.trim()).filter((line) => line !== '' && !confirmKeys.test(line));
  const over = panel.slice(opening, first);
  return {
    lines: ['Rewind', ...framedJoined(over), ...warned],
    // what the action under the cursor does is told under the message
    question: over.slice(0, over.findLastIndex((line) => line.trim().startsWith('│')) + 1).join('\n'),
    options: isOnSummary ? byArrows(options) : byDigits(options),
    ways: [goingBack],
  };
}

/**
 * Lines as the page tells them: blank ones gone, the frame │ taken off, a message the terminal broke over several framed
 * lines joined again — its age, framed too, a line of its own.
 * @param {readonly string[]} lines
 * @returns {string[]}
 */
function framedJoined(lines) {
  /** @type {string[]} */
  const said = [];
  let framing = false;
  for (const line of lines) {
    const text = line.trim();
    const framed = text.startsWith('│');
    const words = framed ? text.slice(1).trim() : text;
    const previous = said.at(-1);
    if (text === '') {
      framing = false;
      continue;
    }
    if (framed && framing && previous !== undefined && !shownAge.test(words) && !shownAge.test(previous)) said[said.length - 1] = `${previous} ${words}`;
    else said.push(words);
    framing = framed;
  }
  return said;
}

/**
 * Lines in blocks, blank lines between them.
 * @param {readonly string[]} lines
 * @returns {string[][]}
 */
function blocksOf(lines) {
  /** @type {string[][]} */
  const blocks = [[]];
  for (const line of lines) {
    const block = blocks.at(-1);
    if (line.trim() === '') blocks.push([]);
    else block?.push(line);
  }
  return blocks.filter((block) => block.length > 0);
}

/**
 * @param {import('./stash.js').StashingTerminal} terminal
 * @param {{ stepsUp: number, prompt: string, sentAt: number | undefined, now: number, action: RewindAction }} options
 *   stepsUp — how far above "(current)" the message should be: the messages sent after it, plus one; sentAt — when it
 *   was sent, ms, none when not known; now — ms
 * @returns {Promise<RewindOutcome>}
 */
export async function driveRewind(terminal, { stepsUp, prompt, sentAt, now, action }) {
  /** @param {RewindRefusal} error @returns {Promise<RewindOutcome>} */
  const refuse = async (error) => {
    await closeMenu(terminal);
    return { ok: false, error };
  };

  // a /rewind menu left open — typed in the page's box, where the page cannot go on with it — is closed first
  await closeMenu(terminal);
  const screen = await terminal.read();
  if (screen === undefined || shownInBox(screen) === undefined) return { ok: false, error: 'screen-unreadable' };
  if (inputBox(screen) !== '' && !(await terminal.stash.makeRoom({ seen: screen }))) {
    // what is asked by then would take the keys
    if (shownInBox((await terminal.read()) ?? '') === undefined) return { ok: false, error: 'screen-unreadable' };
    // The box has to be empty: a draft that Claude Code cannot keep stays in the terminal's history (Up).
    if (!(await clearBox(terminal))) return { ok: false, error: 'box-not-cleared' };
  }
  if (!(await openMenu(terminal))) return refuse('menu-not-shown');

  const confirmation = await findMessage(terminal, { stepsUp, prompt, fits: (screen) => ageFits(screen, sentAt, now) });
  if (confirmation === undefined) return refuse('message-not-found');
  // without code changes the menu has no code options: the code and the conversation restored is the conversation
  const chosen = action === 'both' && optionKey(confirmation, 'both') === undefined ? 'conversation' : action;
  const key = optionKey(confirmation, chosen);
  if (key === undefined) return refuse(chosen === 'code' ? 'no-code-changes' : 'option-not-found');
  await terminal.keys(key);
  const after = await settleOn(terminal, (next) => !next.includes(listMarker) && !showsConfirm(next));
  if (after === undefined) return refuse('not-finished');

  // The message comes back into the terminal's box a moment after the menu closes: the page takes it over and the box
  // is emptied (the text stays in the terminal's history).
  if (!restoresPrompt.has(action)) return { ok: true, restoredPrompt: false };
  return { ok: true, restoredPrompt: (await isPutBack(terminal, prompt, action)) && (await clearBox(terminal)) };
}

/**
 * The menu opened from the empty box: by its command or, with a draft in Claude Code's stash, whoever put it there, by Esc twice. It
 * brings a draft back once a command is over, and the message that the rewind puts into the box after that would take its place.
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @returns {Promise<boolean>} — whether it shows
 */
export async function openMenu(terminal) {
  const isStashed = tellsOfStash((await terminal.read()) ?? '') === true;
  const isPressed = isStashed ? await terminal.keys('esc', 'esc') : await enterCommand(terminal, '/rewind');
  return isPressed && (await settleOn(terminal, showsList)) !== undefined;
}

/**
 * The action with this number in the rewind's confirmation on this screen — picked on the page's card — if it puts the message
 * back into Claude Code's box: its conversation restored, or summarized from it; none for any other.
 * @param {string} screen
 * @param {string | undefined} number
 * @returns {RewindAction | undefined}
 */
export function messagePutBackBy(screen, number) {
  return number === undefined ? undefined : [...restoresPrompt].find((action) => optionKey(screen, action) === number);
}

/**
 * Waits for the message that Claude Code puts back into its box: at once, or when a summary from it is written.
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @param {string} prompt The message, whole.
 * @param {RewindAction} action The one that puts it back.
 * @returns {Promise<boolean>} Whether the box holds it.
 */
export async function isPutBack(terminal, prompt, action) {
  const looks = action === 'summarize-from' ? summaryLooks : undefined;
  const holdsIt = (/** @type {string} */ screen) => boxHolds(terminal.box, screen, prompt) || holdsPaste(terminal.box.textIn(screen) ?? '');
  return (await settleOn(terminal, holdsIt, looks)) !== undefined;
}

/** What Claude Code says over its box, for a second at most, once another Esc empties it. */
const clearedByNext = /\besc again to clear\b/i;

/**
 * Empties Claude Code's box by Esc, twice. The text stays in the terminal's history (Up). A text that ends in a file, or in what
 * a command begins with, may have a list of them open, which takes the first one: another goes then, as Claude Code asks for it.
 * @param {Terminal} terminal
 * @returns {Promise<boolean>} Whether it is empty.
 */
export async function clearBox(terminal) {
  /** @param {string} screen */
  const isEmpty = (screen) => inputBox(screen) === '';
  await terminal.keys('esc', 'esc');
  const after = await settleOn(terminal, (screen) => isEmpty(screen) || clearedByNext.test(screen));
  if (after === undefined || isEmpty(after)) return after !== undefined;
  return (await terminal.keys('esc')) && (await settleOn(terminal, isEmpty)) !== undefined;
}

/**
 * Moves to the counted message and opens its confirmation; if it names another message — other words, or the same
 * words sent at another time — tries the neighbours.
 * @param {Terminal} terminal
 * @param {{ stepsUp: number, prompt: string, fits: (screen: string) => boolean }} options — fits: whether the
 *   confirmation's age is the message's
 * @returns {Promise<string | undefined>} — the confirmation screen of the message
 */
async function findMessage(terminal, { stepsUp, prompt, fits }) {
  const furthest = stepsUp + Math.max(...searchSteps);
  for (const step of searchSteps) {
    const target = stepsUp + step;
    // "(current)" is at zero: Enter there does not open a confirmation
    if (target < 1) continue;
    // The list stops at its ends, so going down past the bottom lands on "(current)" whatever the list's length.
    const opened = (await pressInList(terminal, ...repeat('down', furthest), ...repeat('up', target))) && (await pressInList(terminal, 'enter'));
    if (!opened) return undefined;
    const confirmation = await settleOn(terminal, showsConfirm);
    if (confirmation !== undefined && confirmShows(confirmation, prompt) && fits(confirmation)) return confirmation;
    if (confirmation !== undefined) await terminal.keys('esc');
  }
  return undefined;
}

/**
 * Keys for the list of messages, once it shows: what Claude Code asks in its place would take them.
 * @param {Terminal} terminal
 * @param {string[]} keys
 * @returns {Promise<boolean>} — whether they were pressed
 */
async function pressInList(terminal, ...keys) {
  return (await settleOn(terminal, showsList)) !== undefined && terminal.keys(...keys);
}

/**
 * Leaves the menu, from the confirmation or the list, back to the prompt box.
 * @param {Terminal} terminal
 */
async function closeMenu(terminal) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const screen = await terminal.read();
    // the box shown, the menu is not: the same words may stand in the conversation, and Esc twice there rewinds
    if (screen === undefined || shownInBox(screen) !== undefined || (!screen.includes(listMarker) && !showsConfirm(screen))) return;
    await terminal.keys('esc');
    await terminal.wait(stepMs);
  }
}

/**
 * @param {string} key
 * @param {number} times
 * @returns {string[]}
 */
function repeat(key, times) {
  return Array.from({ length: times }, () => key);
}

/**
 * Finds a message in the rewind menu. The count is checked against the confirmation anyway (driveRewind), so a message that
 * the menu lists differently costs a step, not a wrong rewind.
 * @param {import('./branch.js').Recorded} conversation
 * @param {string} uuid
 * @returns {MenuMessage & { stepsUp: number } | undefined} The message, and how far above "(current)" it stands. Nothing if
 *   the menu does not list it.
 */
export function rewindTarget(conversation, uuid) {
  const messages = menuMessages(conversation);
  const index = messages.findIndex(({ rewind }) => rewind.rewoundFrom === uuid);
  const message = messages[index];
  return message === undefined ? undefined : { ...message, stepsUp: messages.length - index };
}

/**
 * Lists the messages that the rewind menu lists, in its order: those the user sent on the active branch. Slash commands,
 * marks of an interrupt and tool results are not among them.
 * @param {import('./branch.js').Recorded} conversation
 * @returns {MenuMessage[]}
 */
export function menuMessages(conversation) {
  /** @type {MenuMessage[]} */
  const messages = [];
  const lastPrompt = latestPrompt(conversation.entries);
  if (lastPrompt === undefined) return messages;
  for (const { link, slim } of countedEntries(conversation)) {
    const written = link.turn && slim?.isCompactSummary !== true ? writtenPrompt(slim) : undefined;
    if (link.uuid === undefined || written === undefined || !isMenuPrompt(written)) continue;
    messages.push({ prompt: withoutPasteTags(written), sentAt: link.time, rewind: { rewoundFrom: link.uuid, lastPrompt } });
  }
  return messages;
}

/**
 * @param {string} text As it is written down: what was pasted may begin as a command is written.
 */
function isMenuPrompt(text) {
  return !/^\s*(?:<command-name>|<command-message>|<local-command-|<bash-|<task-notification>|\[Request interrupted)/.test(text);
}
