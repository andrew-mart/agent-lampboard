// @ts-check
// Whose the lines of a version are, in a column beside its editor: a piece for lines one after another that one commit changed last, as tall
// as they are, as the side panel has them beside a file (file-blame.js). An editor draws the lines about the view alone, and so does this.
// In one column what was taken out stands between the lines, and whose that was between their pieces.
import { getChunks, getOriginalDoc } from '@codemirror/merge';
import { StateEffect } from '@codemirror/state';
import { BlockType, EditorView, ViewPlugin } from '@codemirror/view';
import { cutRuns, runAt } from '../model/blame.js';
import { h } from './dom.js';

/**
 * @typedef {import('@codemirror/state').EditorState} EditorState
 * @typedef {import('../model/blame.js').BlamedRun} BlamedRun
 * @typedef {NonNullable<ReturnType<typeof piecesOf>>} Pieces
 * @typedef {{ top: number, bottom: number }} Place — in px, from the top of the text
 */

/**
 * What an editor is told of whose its lines are.
 * @typedef {object} EditorBlame
 * @property {readonly BlamedRun[]} own — the lines of its text
 * @property {readonly BlamedRun[]} takenOut — those of the version that it has lines of between its own
 * @property {(run: BlamedRun) => HTMLElement} draw — what stands beside the lines of a run
 */

/** Whose the lines are; waiting: git is at work on it; none: the column is gone, and so it is where nothing is known of any line. */
/** @type {import('@codemirror/state').StateEffectType<EditorBlame | 'waiting' | undefined>} */
export const blameIs = StateEffect.define();

/**
 * @param {(column: HTMLElement, view: EditorView) => void} put — where the column stands
 * @returns {import('@codemirror/state').Extension}
 */
export function blameColumn(put) {
  const beside = ViewPlugin.define((view) => {
    const column = h('div', { className: 'blame', attrs: { role: 'group', 'aria-label': 'Who last changed each line' } });
    /** @type {Pieces | undefined} */
    let pieces;
    /** @param {EditorBlame | 'waiting' | undefined} blame */
    const show = (blame) => {
      pieces = typeof blame === 'object' ? piecesOf(view.state, blame) : undefined;
      column.replaceChildren(...(blame === 'waiting' ? [h('div', { className: 'blame-wait', text: 'Reading…' })] : []));
      if (blame !== 'waiting' && pieces === undefined) column.remove();
      else if (column.parentNode === null) put(column, view);
    };
    // in the same frame that the lines are drawn in
    const drawing = {
      key: column,
      read: () => pieces && placesIn(view, pieces),
      /** @param {ReadonlyMap<BlamedRun, Place> | undefined} places */
      write(places) {
        if (places === undefined || pieces === undefined) return;
        column.style.minHeight = `${view.contentHeight}px`;
        place(column, pieces, places, view.documentPadding.top);
      },
    };
    return {
      update({ transactions, geometryChanged, viewportChanged }) {
        const told = transactions.flatMap(({ effects }) => effects).filter((effect) => effect.is(blameIs));
        for (const { value } of told) show(value);
        if (told.length > 0 || (pieces !== undefined && (geometryChanged || viewportChanged))) view.requestMeasure(drawing);
      },
      destroy: () => column.remove(),
    };
  });
  // a word come to is not to be under the column, which stays as the lines go sideways
  return [beside, EditorView.scrollMargins.of(({ contentDOM }) => ({ left: contentDOM.offsetLeft }))];
}

/**
 * What an editor has beside its lines: no piece goes on past what was taken out, or past the end of that.
 * @param {EditorState} state
 * @param {EditorBlame} blame
 */
function piecesOf(state, { own, takenOut, draw }) {
  const chunks = takenOutIn(state);
  if (own.length === 0 && (chunks.length === 0 || takenOut.length === 0)) return undefined;
  /** Those drawn so far: one that is pressed stays marked, however far its lines are scrolled away. @type {Map<BlamedRun, HTMLElement>} */
  const drawn = new Map();
  return {
    own: cutRuns(own, chunks.map(({ at }) => state.doc.lineAt(at).number)),
    takenOut: cutRuns(takenOut, chunks.flatMap(({ first, past }) => [first, past])),
    /** The first line of each chunk that was taken out, by where it stands. */
    firstLines: new Map(chunks.map(({ at, first }) => [at, first])),
    /** @param {BlamedRun} run */
    elementOf(run) {
      const element = drawn.get(run) ?? draw(run);
      drawn.set(run, element);
      return element;
    },
  };
}

/**
 * What was taken out, chunk by chunk: where in the text it stands, the first of its lines in the version before, and the line after the last.
 * @param {EditorState} state — there is some where both versions are in one column
 */
function takenOutIn(state) {
  return (getChunks(state)?.chunks ?? []).flatMap(({ fromA, toA, endA, fromB }) => {
    if (fromA >= toA) return []; // there lines only came
    const old = getOriginalDoc(state);
    return [{ at: fromB, first: old.lineAt(fromA).number, past: old.lineAt(endA).number + 1 }];
  });
}

/**
 * Where the pieces are to be, of those whose lines the editor has drawn.
 * @param {EditorView} view
 * @param {Pieces} pieces
 * @returns {ReadonlyMap<BlamedRun, Place>}
 */
function placesIn(view, { own, takenOut, firstLines }) {
  /** @type {Map<BlamedRun, Place>} */
  const places = new Map();
  /** @param {BlamedRun | undefined} run @param {Place} line — one of its lines, below those told before */
  const add = (run, { top, bottom }) => {
    if (run !== undefined) places.set(run, { top: places.get(run)?.top ?? top, bottom });
  };
  for (const block of view.viewportLineBlocks) {
    // with a blank before it, or a fold, a line is one of the parts
    for (const part of typeof block.type === 'number' ? [block] : block.type) {
      if (part.type === BlockType.Text) add(runAt(own, view.state.doc.lineAt(part.from).number), part);
    }
  }
  for (const chunk of view.contentDOM.querySelectorAll('.cm-deletedChunk')) {
    const first = firstLines.get(view.posAtDOM(chunk));
    if (first === undefined) continue;
    [...chunk.querySelectorAll('.cm-deletedLine')].forEach((line, at) => {
      const { top, bottom } = line.getBoundingClientRect();
      add(runAt(takenOut, first + at), { top: top - view.documentTop, bottom: bottom - view.documentTop });
    });
  }
  return places;
}

/**
 * @param {HTMLElement} column
 * @param {Pieces} pieces
 * @param {ReadonlyMap<BlamedRun, Place>} places — of those that are to be there, and no other
 * @param {number} over — how far down the column the text begins, in px
 */
function place(column, { elementOf }, places, over) {
  /** @type {HTMLElement | null} */
  let next = null;
  for (const [run, { top, bottom }] of [...places].toSorted(([, one], [, other]) => other.top - one.top)) {
    const element = elementOf(run);
    Object.assign(element.style, { top: `${over + top}px`, height: `${bottom - top}px` });
    // one that is there stays: taken out and put back, it would lose the cursor
    if (element.parentNode !== column || element.nextSibling !== next) column.insertBefore(element, next);
    next = element;
  }
  // the rest have come to be before the first
  while (column.firstChild !== next) column.firstChild?.remove();
}
