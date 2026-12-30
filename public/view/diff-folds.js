// @ts-check
// What is alike in two versions, folded but for a few lines around each difference. A fold is opened by a press on it, or as the cursor
// comes into it, by a search or a name gone to.
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('@codemirror/state').Text} Text
 * @typedef {import('./diff-changes.js').Difference} Difference
 * @typedef {import('./diff-marks.js').Side} Side
 */

/** The lines left around a difference, and how many beyond them are worth a fold. */
const [margin, fewest] = [3, 6];
/** Of a fold, in px: in style.css, too. */
const foldHeight = 26;

/** The fold of this place among all of them is to be opened. */
/** @type {import('@codemirror/state').StateEffectType<number>} */
export const unfold = StateEffect.define();

/**
 * @param {Text} doc
 * @param {readonly Difference[]} differences
 * @param {Side} side
 * @param {(fold: number) => void} onOpen — a fold is to be opened, wherever it is shown: they come in the same order on both sides
 * @returns {import('@codemirror/state').Extension}
 */
export function foldsOf(doc, differences, side, onOpen) {
  const folds = StateField.define({
    create: () => Decoration.set(foldedLines(doc.lines, differences, side).map(({ first, last }, at) => Decoration.replace({ widget: new Fold(at, last - first + 1, onOpen), block: true, at }).range(doc.line(first).from, doc.line(last).to))),
    update: (shown, { effects }) => {
      const opened = effects.flatMap((effect) => (effect.is(unfold) ? [effect.value] : []));
      return opened.length === 0 ? shown : shown.update({ filter: (_from, _to, fold) => !opened.includes(fold.spec.at) });
    },
    provide: (field) => EditorView.decorations.from(field),
  });
  const openAtCursor = EditorView.updateListener.of(({ selectionSet, state }) => {
    if (!selectionSet) return;
    const { from, to } = state.selection.main;
    state.field(folds).between(from, to, (_from, _to, fold) => onOpen(fold.spec.at));
  });
  return [folds, openAtCursor];
}

/**
 * The lines to be folded, by their numbers from 1: as many in each fold on one side as on the other.
 * @param {number} lines
 * @param {readonly Difference[]} differences
 * @param {Side} side
 */
export function foldedLines(lines, differences, side) {
  const ends = [...differences.map((difference) => difference[side]), { from: lines + margin, to: lines }];
  return ends.flatMap(({ from }, at) => {
    const [first, last] = [at === 0 ? 1 : (ends[at - 1]?.to ?? 0) + margin + 1, from - margin];
    return last - first + 1 >= fewest ? [{ first, last }] : [];
  });
}

class Fold extends WidgetType {
  /** @param {number} at @param {number} lines @param {(fold: number) => void} onOpen */
  constructor(at, lines, onOpen) {
    super();
    this.at = at;
    this.lines = lines;
    this.onOpen = onOpen;
  }
  /** @param {Fold} other */
  eq(other) {
    return this.at === other.at;
  }
  toDOM() {
    const fold = h('div', { className: 'cm-fold', title: 'Show them' }, [h('span', { className: 'cm-fold-said' }, [icon('unfold'), `${this.lines} unchanged lines`])]);
    fold.addEventListener('click', () => this.onOpen(this.at));
    return fold;
  }
  ignoreEvent() {
    return true;
  }
  /** Any line in it is found at its beginning: it ends where the longest line does, and the view would go as far to the side. @param {HTMLElement} fold */
  coordsAt(fold) {
    const { left, top, bottom } = fold.getBoundingClientRect();
    return { left, right: left, top, bottom };
  }
  get estimatedHeight() {
    return foldHeight;
  }
}
