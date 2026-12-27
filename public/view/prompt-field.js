// @ts-check
// The field a prompt is written in: as tall as its words, folded to a few lines when asked. A prompt sent from it stands
// there until the terminal has it, though the box does not hold it any more: what is typed meanwhile is told from it.
import { agentNames, oneAfterAnother } from '../model/composer.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/** A field taller than this — about three lines — can be folded to it, px. */
const foldedHeightPx = 80;

/**
 * @param {{ agent: import('../model/composer.js').Agent, isTouch: boolean, onType: (text: string) => void }} parts — agent: whom it is
 *   written to; isTouch: a phone, whose keyboard would cover the feed; onType: told the words the box is to hold as the reader writes
 */
export function createPromptField({ agent, isTouch, onType }) {
  // two lines at least: room for what is typed
  const input = h('textarea', { className: 'composer-input', attrs: { rows: '2', 'aria-label': `Prompt for ${agentNames[agent]}` } });
  // a long text pasted in need not cover the conversation
  const fold = h('button', { className: 'icon-button composer-fold', attrs: { type: 'button', hidden: '' } });
  let isFolded = false;
  const showFold = () => {
    const isTall = input.scrollHeight > foldedHeightPx;
    if (!isTall) isFolded = false;
    fold.hidden = !isTall;
    input.form?.classList.toggle('folded', isFolded);
    fold.title = isFolded ? 'Unfold the box' : 'Fold the box to a few lines, to read the conversation';
    fold.setAttribute('aria-label', fold.title);
    fold.replaceChildren(icon(isFolded ? 'unfold' : 'fold'));
  };
  fold.addEventListener('click', () => {
    isFolded = !isFolded;
    showFold();
  });
  const fit = () => {
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`;
    showFold();
  };

  /** The words of the box as the field shows them; none before it was shown. @type {string | undefined} */
  let known;
  let wasSending = false;
  /** Whether the cursor was in the field as it was shut. */
  let isCursorDue = false;
  /** The prompt sent from here that stands here still. @type {Standing | undefined} */
  let standing;
  /** What was selected in it as it was sent, until something is typed. @type {readonly [from: number, to: number] | undefined} */
  let selected;
  /** The keyboard composes a word, as a phone's does each: a field that changes under it would have the word twice. */
  let isComposing = false;
  /** What came into the box under such a word, not shown yet. */
  let unshown = nothingAround;
  /** The words of the reader in the field: all but that prompt. */
  const ownWords = () => (standing === undefined ? input.value : wordsAround(standing, input.value));

  const typed = () => {
    selected = undefined;
    standing &&= afterTyping(standing, { words: input.value, caret: input.selectionStart });
    known = ownWords();
    fit();
    onType(within(unshown, known));
  };
  input.addEventListener('input', typed);
  input.addEventListener('compositionstart', () => {
    isComposing = true;
  });
  input.addEventListener('compositionend', () => {
    isComposing = false;
    // what changed in the box meanwhile is shown now, with the word as it is
    typed();
  });

  /** A prompt goes from here: what is typed next is another one's, and comes after it, not among its words. */
  const stand = () => {
    standing = standingIn(input.value);
    selected = undefined;
    if (document.activeElement !== input || isComposing) return;
    selected = [input.selectionStart, input.selectionEnd];
    input.setSelectionRange(input.value.length, input.value.length);
  };
  /** The prompt is in the box again as it was sent: the cursor, not moved since, is where it was. */
  const selectAgain = () => {
    const isAtEnd = input.selectionStart === input.value.length;
    if (selected !== undefined && isAtEnd && document.activeElement === input) input.setSelectionRange(...selected);
  };

  /** What the box holds now is shown once the word being composed is written. @param {string} text */
  const putOff = (text) => {
    unshown = text === '' ? nothingAround : aroundIn(text, unshown, ownWords());
    // the words left the box: they stand here a while, as a prompt sent does, and what is typed after them is all it holds
    if (text === '') stand();
  };

  /** @param {string} text @param {string} before — the words the box held till now */
  const write = (text, before) => {
    // the cursor stays in the words it is in: others come before them — or after them, asked for, to go on with
    const isCursorHere = document.activeElement === input;
    const isAfter = text.startsWith(before.trimEnd());
    const fromEnd = isAfter ? 0 : input.value.length - input.selectionEnd;
    input.value = text;
    const at = Math.max(0, text.length - fromEnd);
    if (isCursorHere) input.setSelectionRange(at, at);
    fit();
  };

  return {
    input,
    fold,
    /** Whether a prompt sent from here stands here still: its pictures do too. */
    isStanding: () => standing !== undefined,
    /** @param {{ text: string, sending: object | undefined }} box — sending: a prompt sent from here is on its way */
    show({ text, sending }) {
      const before = known;
      const isBegun = sending !== undefined && !wasSending;
      wasSending = sending !== undefined;
      if (isComposing && ownWords().trim() !== '') return putOff(text);
      unshown = nothingAround;
      known = text;
      if (before === undefined) {
        input.value = text;
        // an empty field has the height of its lines already: measuring it would make the browser lay out the whole page
        if (text !== '') requestAnimationFrame(fit);
        return;
      }
      if (isBegun) stand();
      const wasStanding = standing !== undefined;
      if (sending !== undefined && ownWords() === text) return;
      const isBack = wasStanding && text === input.value;
      standing = undefined;
      if (isBack) return selectAgain();
      if (text === input.value || (!wasStanding && text === before)) return;
      write(text, before);
      // the reader goes on with words that came — unless they are writing somewhere else
      if (text !== '' && !isTouch && !isOtherField(document.activeElement, input)) input.focus();
    },
    /**
     * Whether it can be written in. Shut under the reader's hands — the agent asks something — it has the cursor again once it
     * opens, unless they are writing somewhere else by then.
     * @param {boolean} isAllowed
     */
    allow(isAllowed) {
      if (input.disabled === !isAllowed) return;
      if (!isAllowed) isCursorDue = !isTouch && document.activeElement === input;
      input.disabled = !isAllowed;
      if (isAllowed && isCursorDue && !isOtherField(document.activeElement, input)) input.focus({ preventScroll: true });
    },
    /**
     * The words changed by a button the reader pressed, the cursor put in them.
     * @param {{ text: string, at: number }} put
     */
    put({ text, at }) {
      input.value = text;
      // no word is composed any further in a field that was changed, though Chrome does not say so
      isComposing = false;
      input.focus();
      input.setSelectionRange(at, at);
      typed();
    },
  };
}

/**
 * A prompt that stands in the field until the terminal has it, though the box does not hold it any more.
 * @typedef {object} Standing
 * @property {string} text
 * @property {number | undefined} at — where among the words of the field it begins; none: the reader has changed it, and all of
 *   the field is theirs
 * @property {number} fieldLength — how long the words of the field were then
 */

/** @param {string} words — of the field, as the prompt is sent @returns {Standing} */
function standingIn(words) {
  return { text: words.trim(), at: words.length - words.trimStart().length, fieldLength: words.length };
}

/**
 * Something was typed or deleted in the field: before the prompt, it moves it along; among its words, it is another text.
 * @param {Standing} standing
 * @param {{ words: string, caret: number }} field — as it is now: the cursor stands after what was typed
 * @returns {Standing}
 */
function afterTyping({ text, at, fieldLength }, { words, caret }) {
  const grownBy = words.length - fieldLength;
  if (at === undefined) return { text, at, fieldLength: words.length };
  const start = caret - Math.max(0, grownBy);
  const now = start <= at ? at + grownBy : at;
  const isAmongItsWords = start > at && start < at + text.length;
  const isWhole = !isAmongItsWords && now >= 0 && words.startsWith(text, now);
  return { text, at: isWhole ? now : undefined, fieldLength: words.length };
}

/** The words before the prompt and after it, one after another. @param {Standing} standing @param {string} words — of the field */
function wordsAround({ text, at }, words) {
  return at === undefined ? words : oneAfterAnother(words.slice(0, at), words.slice(at + text.length).trimStart());
}

/** @typedef {{ before: string, after: string }} Around — the words in the box around those that the reader wrote in the field */

const nothingAround = { before: '', after: '' };

/** What the box holds. @param {Around} around @param {string} own — the reader's words */
const within = ({ before, after }, own) => `${before}${after === '' ? own : own.trimEnd()}${after}`;

/**
 * What is around the reader's words once others came into the box: before all that it held, or after it.
 * @param {string} text — what it holds now
 * @param {Around} around — until now
 * @param {string} own
 * @returns {Around}
 */
function aroundIn(text, around, own) {
  const held = within(around, own);
  if (text === held) return around;
  // as oneAfterAnother puts them together
  if (text.endsWith(`\n\n${held}`)) return { ...around, before: text.slice(0, -held.length) + around.before };
  const start = held.trimEnd();
  if (text.startsWith(`${start}\n\n`)) return { ...around, after: around.after.trimEnd() + text.slice(start.length) };
  // it holds others altogether: the reader's go on after them
  return { before: `${text.trimEnd()}\n\n`, after: '' };
}

/**
 * A field the reader may be writing in, other than the box: the session search, for one.
 * @param {Element | null} element
 * @param {HTMLTextAreaElement} box
 */
export function isOtherField(element, box) {
  return element instanceof HTMLElement && element !== box && (element.isContentEditable || element.matches('input, textarea, select'));
}
