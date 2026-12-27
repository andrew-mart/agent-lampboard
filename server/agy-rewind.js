// @ts-check
// Rewinding an agy conversation from the page: agy's /rewind, driven with keys in its terminal. Its panel lists the
// user's messages under the box — each cut short, how long ago under it — over "(current)" (read off a live pane of agy
// 1.5.4). Enter on a message rewinds at once — the conversation, and the files changed since — and puts the message
// back into the box: there is no confirmation to check, so the row the arrows lead to is checked against the message
// before Enter, once the cursor is on it. On any surprise the panel is closed and nothing is rewound.
import { isSameDrawn, lettersDrawn, settleOn, startsDrawn, stepMs } from './agent-terminal.js';
import { agyInputBox, rewindRows } from './agy-screen.js';
import { emptyBox, enterCommand, erase } from './prompt-box.js';

/** How far from the counted row to look for the message: the panel may list a message or two the count did not. */
const searchSteps = [0, 1, -1, 2, -2, 3, -3];
/** Looks at the panel for its cursor to come where it was sent, besides one for each key. */
const comingLooks = 20;
/** The last row of the panel: where the conversation is. */
const currentRow = '(current)';

/**
 * @param {import('./agent-terminal.js').AgentTerminal} terminal
 * @param {{ stepsUp: number, prompt: string }} options — stepsUp: how many of the listed messages up from "(current)" the
 *   one to rewind to is, the newest one up; prompt: its text
 * @returns {Promise<import('./rewind.js').RewindOutcome>}
 */
export async function driveAgyRewind(terminal, { stepsUp, prompt }) {
  /** @param {import('./rewind.js').RewindRefusal} error @returns {Promise<import('./rewind.js').RewindOutcome>} */
  const refuse = async (error) => {
    await closePanel(terminal);
    return { ok: false, error };
  };

  const screen = await terminal.read();
  const box = screen === undefined ? undefined : agyInputBox(screen);
  if (box === undefined) return { ok: false, error: 'screen-unreadable' };
  // /rewind is typed into the box, so it has to be empty
  if (box !== '') {
    await erase(terminal, box.length);
    if ((await settleOn(terminal, (next) => agyInputBox(next) === '')) === undefined) return { ok: false, error: 'box-not-cleared' };
  }
  if (!(await enterCommand(terminal, '/rewind'))) return refuse('menu-not-shown');
  if ((await settleOn(terminal, (next) => rewindRows(next) !== undefined)) === undefined) return refuse('menu-not-shown');
  if (!(await moveToMessage(terminal, { stepsUp, prompt }))) return refuse('message-not-found');
  await terminal.keys('enter');
  if ((await settleOn(terminal, (next) => rewindRows(next) === undefined)) === undefined) return refuse('not-finished');

  // the message comes back into agy's box: the page takes it over, and the box is emptied
  const back = await settleOn(terminal, (next) => startsDrawn(agyInputBox(next) ?? '', prompt.slice(0, 40)));
  const shown = back === undefined ? '' : (agyInputBox(back) ?? '');
  // a long message may show a part of itself alone
  return { ok: true, restoredPrompt: shown !== '' && (await emptyBox(terminal, shown.length < prompt.length ? prompt : shown)) };
}

/**
 * Moves the cursor to the counted message, checked against the row it stands on; if that row is another message, tries
 * the rows around it.
 * @param {import('./agent-terminal.js').Terminal} terminal
 * @param {{ stepsUp: number, prompt: string }} options
 * @returns {Promise<boolean>} — whether the cursor is on the message
 */
async function moveToMessage(terminal, { stepsUp, prompt }) {
  const furthest = stepsUp + Math.max(...searchSteps);
  for (const step of searchSteps) {
    const target = stepsUp + step;
    // "(current)" is at zero: Enter there rewinds nothing
    if (target < 1) continue;
    // the list stops at its ends: down past the bottom lands on "(current)" whatever its length
    if (!(await terminal.keys(...repeat('down', furthest), ...repeat('up', target)))) return false;
    const chosen = await rowLedTo(terminal, target, comingLooks + furthest + target);
    // the panel is gone: what is there instead would take the arrows
    if (chosen === undefined) return false;
    if (names(chosen.text, prompt)) return true;
  }
  return false;
}

/**
 * The row the arrows lead to, so many up from "(current)", once the cursor is on it: agy may take them one by one for a while,
 * the cursor on other rows meanwhile, and Enter comes after them all. In a list longer than the panel the row's place is not
 * known: there the cursor has to be on the same row on two looks one after another.
 * @param {import('./agent-terminal.js').Terminal} terminal
 * @param {number} up
 * @param {number} looks
 * @returns {Promise<{ text: string, when: string | undefined, current: boolean } | undefined>}
 */
async function rowLedTo(terminal, up, looks) {
  /** @type {number | undefined} */
  let before;
  for (let look = 0; look < looks; look++) {
    await terminal.wait(stepMs);
    const screen = await terminal.read();
    const rows = (screen === undefined ? undefined : rewindRows(screen)) ?? [];
    const at = rows.findIndex((row) => row.current);
    const place = rows.at(-1)?.text === currentRow ? rows.length - 1 - up : -1;
    if (at !== -1 && at === (place >= 0 ? place : before)) return rows[at];
    before = at;
  }
  return undefined;
}

/**
 * Whether a row of the panel names the message: agy cuts a long one short with "..." — a letter cut in two shown as � — and
 * spaces it its own way. One it shows whole is the message only if that has no more words.
 * @param {string} row
 * @param {string} prompt
 */
function names(row, prompt) {
  const isCut = row.endsWith('...');
  const shown = row.replace(/\.\.\.$/, '').replaceAll('\uFFFD', '');
  return lettersDrawn(shown) > 0 && (isCut ? startsDrawn(prompt, shown) : isSameDrawn(prompt, shown));
}

/**
 * Leaves the panel back to the box.
 * @param {import('./agent-terminal.js').Terminal} terminal
 */
async function closePanel(terminal) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const screen = await terminal.read();
    if (screen === undefined || rewindRows(screen) === undefined) return;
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
