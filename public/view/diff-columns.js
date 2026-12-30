// @ts-check
// Two versions side by side: what is alike stands at one height on both sides. A line takes one row, however long it is, so where a
// line stands is counted, not measured: beside lines that the other side has not, that side has a blank of as many rows.
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { blameColumn } from './diff-blame.js';
import { h } from './dom.js';
import { createSideways } from './sideways.js';

/**
 * @typedef {import('@codemirror/state').Extension} Extension
 * @typedef {import('@codemirror/state').Text} Text
 * @typedef {import('./diff-changes.js').Difference} Difference
 * @typedef {import('./diff-marks.js').Side} Side
 */

/**
 * @param {HTMLElement} parent — the two fill it, and scroll in it as one
 * @param {{ before: Text, after: Text, differences: readonly Difference[], extensions: (side: Side) => Extension }} versions
 */
export function createColumns(parent, { before, after, differences, extensions }) {
  const sides = h('div', { className: 'diff-columns-sides' });
  const scroller = h('div', { className: 'diff-columns' }, [sides]);
  parent.append(scroller);
  /** @param {Side} side @param {Text} doc */
  const editor = (side, doc) => {
    const place = h('div', { className: 'diff-column' });
    sides.append(place);
    const blame = blameColumn((column, { dom }) => dom.before(column));
    const view = new EditorView({ parent: place, state: EditorState.create({ doc, extensions: [extensions(side), blanksOf(doc, differences, side), inOneScroller, blame] }) });
    // it is measured as it is asked: the rows are as tall as they are from the beginning
    view.lineBlockAtHeight(0);
    return { view, place };
  };
  const [old, now] = [editor('before', before), editor('after', after)];
  const sideways = createSideways([old, now].map(({ view, place }) => ({ side: place, lines: view.scrollDOM })));
  parent.append(sideways.element);

  return {
    scroller,
    before: old.view,
    main: now.view,
    /** The view has another size. */
    place: sideways.place,
    destroy() {
      old.view.destroy();
      now.view.destroy();
    },
  };
}

/** Each editor is as tall as its text, and what is around the two scrolls. No sign makes its line taller than the others. */
const inOneScroller = EditorView.theme({
  '&': { height: 'auto !important' },
  '.cm-scroller': { height: 'auto !important', overflowY: 'visible !important' },
  '.cm-line': { height: '1lh' },
});

/** How tall CodeMirror takes a line to be until it has measured one, in px. */
const unmeasuredRow = 14;
/** The rows are found to be so tall. */
/** @type {import('@codemirror/state').StateEffectType<number>} */
const rowIs = StateEffect.define();

/**
 * The blanks of a side: after a difference that has more lines on the other one.
 * @param {Text} doc
 * @param {readonly Difference[]} differences
 * @param {Side} side
 * @returns {Extension}
 */
function blanksOf(doc, differences, side) {
  const places = differences.flatMap((difference) => {
    const [own, other] = side === 'before' ? [difference.before, difference.after] : [difference.after, difference.before];
    const rows = other.to - other.from - (own.to - own.from);
    // before the line that comes next; after the last one there is none
    return rows <= 0 ? [] : [{ rows, at: own.to < doc.lines ? doc.line(own.to + 1).from : doc.length, side: own.to < doc.lines ? -1 : 1 }];
  });
  /** @param {number} row */
  const drawn = (row) => ({ row, shown: Decoration.set(places.map(({ rows, at, side: where }) => Decoration.widget({ widget: new Blank(rows * row), side: where, block: true }).range(at))) });
  const blanks = StateField.define({
    create: () => drawn(unmeasuredRow),
    update: (now, { effects }) => effects.reduce((then, effect) => (effect.is(rowIs) ? drawn(effect.value) : then), now),
    provide: (field) => EditorView.decorations.from(field, ({ shown }) => shown),
  });
  const measured = EditorView.updateListener.of(({ view, geometryChanged }) => {
    const isOther = Math.abs(view.defaultLineHeight - view.state.field(blanks).row) > 0.005;
    if (geometryChanged && isOther) view.dispatch({ effects: rowIs.of(view.defaultLineHeight) });
  });
  return [blanks, measured];
}

class Blank extends WidgetType {
  /** @param {number} height — in px */
  constructor(height) {
    super();
    this.height = height;
  }
  /** @param {Blank} other */
  eq(other) {
    return this.height === other.height;
  }
  toDOM() {
    const blank = document.createElement('div');
    blank.className = 'cm-blank';
    blank.style.height = `${this.height}px`;
    return blank;
  }
  /** @param {HTMLElement} blank */
  updateDOM(blank) {
    blank.style.height = `${this.height}px`;
    return true;
  }
  get estimatedHeight() {
    return this.height;
  }
}
