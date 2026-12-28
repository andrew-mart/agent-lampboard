// @ts-check
// What an agent asks in its terminal — Claude Code's AskUserQuestion dialog, whether to run a command, a list of its own to
// pick from — as the viewer tells it to the page, and the answer the page gives: which question, and what was pressed there.
// The keys the terminal takes for that are the viewer's to know (server/dialog-steps.js).
import { isRecord, text } from './narrow.js';

/**
 * @typedef {object} DialogOption — an answer of the terminal's list
 * @property {string} label
 * @property {string | undefined} [number] - its number there, in a list that has numbers
 * @property {string | undefined} [detail] - what the terminal says of it, under it or beside it
 * @property {boolean | undefined} [checked] - in a question of several answers, whether it is ticked
 * @property {boolean} current — the terminal's cursor is on it
 * @property {boolean} takesWords — one's own words are the answer
 *
 * @typedef {object} DialogEffort — the effort of the model under the cursor
 * @property {readonly { name: string, current: boolean }[]} levels — current: the one set
 * @property {string | undefined} [about] - what it does
 *
 * @typedef {object} DialogWay — a way on from what is asked, beside its answers: to the question before or after it, to send
 *   the answers ticked, further along a list with more than it shows, out of it
 * @property {string} label
 * @property {boolean} leaves — out of it, or back to the screen before, nothing answered
 *
 * @typedef {object} Dialog
 * @property {string} id — tells what is asked, and how it stands, from anything else: an answer names it
 * @property {readonly string[]} lines — what it says over its answers: the tabs of several questions, the question, a review of
 *   the answers
 * @property {readonly DialogOption[]} options — none on a screen only to be read
 * @property {DialogEffort | undefined} [effort]
 * @property {readonly DialogWay[]} ways
 * @property {boolean} sessionOnly — a model is picked, for this session alone
 * @property {boolean | undefined} [isPart] - the terminal shows a part of what is asked alone: the next question may look the same
 *
 * @typedef {{ option: number } | { level: number } | { way: number }} Pressed — by its place in the dialog's list of these
 * @typedef {{ dialog: string, pressed: Pressed, words: string }} DialogAnswer — dialog: the id of the one answered; words: one's
 *   own, on one line; empty for what takes none
 * @typedef {{ ok: true, prompt?: string } | { ok: false, error: 'no-dialog' | 'send-failed' | 'herdr-missing' | 'offline' | 'no-herdr' | 'outside-herdr' | 'parked' }} DialogReply
 *   prompt: the message Claude Code's rewind put back, taken out of its box for the page's; no-dialog: the terminal shows
 *   that dialog no more — answered there, or gone, or changed
 */

/**
 * What the viewer read off the terminal, as /api/live tells it; undefined for any other shape, as one not updated yet has it.
 * @param {unknown} json
 * @returns {Dialog | undefined}
 */
export function parseDialog(json) {
  if (!isRecord(json)) return undefined;
  const id = text(json.id);
  const lines = listOf(json.lines, text);
  const options = listOf(json.options, optionOf);
  const ways = listOf(json.ways, wayOf);
  if (id === undefined || lines === undefined || options === undefined || ways === undefined) return undefined;
  return { id, lines, options, effort: effortOf(json.effort), ways, sessionOnly: json.sessionOnly === true };
}

/**
 * An answer from the page; undefined for any other shape: a page still open from before an update sends keys.
 * @param {unknown} json
 * @returns {DialogAnswer | undefined}
 */
export function parseDialogAnswer(json) {
  if (!isRecord(json)) return undefined;
  const dialog = text(json.dialog);
  const pressed = pressedOf(json.pressed);
  const words = text(json.words)?.trim();
  // a line break in the words would answer early
  if (dialog === undefined || pressed === undefined || words === undefined || /[\u0000-\u001f]/.test(words)) return undefined;
  return { dialog, pressed, words };
}

/** @type {ReadonlySet<string>} */
const replyErrors = new Set(['no-dialog', 'send-failed', 'herdr-missing', 'offline', 'no-herdr', 'outside-herdr', 'parked']);

/**
 * Reply of /api/dialog; any other — or none, the viewer out of reach — is an answer that did not reach the terminal.
 * @param {unknown} json
 * @returns {DialogReply}
 */
export function parseDialogReply(json) {
  if (isRecord(json) && json.ok === true) return typeof json.prompt === 'string' ? { ok: true, prompt: json.prompt } : { ok: true };
  return { ok: false, error: isRecord(json) && isReplyError(json.error) ? json.error : 'send-failed' };
}

/**
 * @param {unknown} value
 * @returns {value is Exclude<DialogReply, { ok: true }>['error']}
 */
function isReplyError(value) {
  return typeof value === 'string' && replyErrors.has(value);
}

/**
 * A list with every item of it read; undefined when one cannot be: an answer is told by its place there.
 * @template Item
 * @param {unknown} json
 * @param {(item: unknown) => Item | undefined} itemOf
 * @returns {Item[] | undefined}
 */
function listOf(json, itemOf) {
  if (!Array.isArray(json)) return undefined;
  const items = json.map(itemOf).filter((item) => item !== undefined);
  return items.length === json.length ? items : undefined;
}

/**
 * @param {unknown} json
 * @returns {DialogOption | undefined}
 */
function optionOf(json) {
  if (!isRecord(json) || typeof json.current !== 'boolean') return undefined;
  const label = text(json.label);
  if (label === undefined) return undefined;
  const checked = typeof json.checked === 'boolean' ? json.checked : undefined;
  return { label, number: text(json.number), detail: text(json.detail), checked, current: json.current, takesWords: json.takesWords === true };
}

/**
 * @param {unknown} json
 * @returns {DialogWay | undefined}
 */
function wayOf(json) {
  if (!isRecord(json)) return undefined;
  const label = text(json.label);
  return label === undefined ? undefined : { label, leaves: json.leaves === true };
}

/**
 * @param {unknown} json
 * @returns {DialogEffort | undefined}
 */
function effortOf(json) {
  if (!isRecord(json)) return undefined;
  const levels = listOf(json.levels, levelOf);
  return levels === undefined ? undefined : { levels, about: text(json.about) };
}

/**
 * @param {unknown} json
 * @returns {DialogEffort['levels'][number] | undefined}
 */
function levelOf(json) {
  if (!isRecord(json)) return undefined;
  const name = text(json.name);
  return name === undefined ? undefined : { name, current: json.current === true };
}

/**
 * @param {unknown} json
 * @returns {Pressed | undefined}
 */
function pressedOf(json) {
  if (!isRecord(json)) return undefined;
  const { option, level, way } = json;
  if (typeof option === 'number') return { option };
  if (typeof level === 'number') return { level };
  return typeof way === 'number' ? { way } : undefined;
}
