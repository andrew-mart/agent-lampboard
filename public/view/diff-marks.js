// @ts-check
// What differs, marked in the editor of a version: its lines, in them the words, and a bar by the numbers of the lines. In a line that is
// new, or gone, from end to end no words are marked: all of them would be.
import { RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, gutter, GutterMarker } from '@codemirror/view';

/**
 * @typedef {import('@codemirror/state').Text} Text
 * @typedef {import('./diff-changes.js').Difference} Difference
 * @typedef {'before' | 'after'} Side
 * @typedef {{ from: number, to: number }} Span — by the places of the characters
 */

const changedLine = Decoration.line({ class: 'cm-changedLine' });
const wholeLine = Decoration.line({ class: 'cm-changedLine cm-wholeLine' });
const changedWord = Decoration.mark({ class: 'cm-changedText' });
const bar = new (class extends GutterMarker {
  elementClass = 'cm-changedLineGutter';
})();

/**
 * @param {Text} doc
 * @param {readonly Difference[]} differences
 * @param {Side} side
 * @returns {import('@codemirror/state').Extension}
 */
export function marksOf(doc, differences, side) {
  /** @type {RangeSetBuilder<Decoration>} */
  const marks = new RangeSetBuilder();
  /** @type {RangeSetBuilder<GutterMarker>} */
  const bars = new RangeSetBuilder();
  for (const { line, isWhole, words } of linesThatDiffer(doc, differences, side)) {
    marks.add(line.from, line.from, isWhole ? wholeLine : changedLine);
    bars.add(line.from, line.from, bar);
    if (!isWhole) for (const { from, to } of words) marks.add(from, to, changedWord);
  }
  const shown = bars.finish();
  return [EditorView.decorations.of(marks.finish()), gutter({ class: 'cm-changeGutter', markers: () => shown })];
}

/**
 * The lines that are new from end to end told from the rest, for an editor that marks what differs by itself.
 * @param {Text} doc
 * @param {readonly Difference[]} differences
 * @returns {import('@codemirror/state').Extension}
 */
export function wholeLinesOf(doc, differences) {
  /** @type {RangeSetBuilder<Decoration>} */
  const marks = new RangeSetBuilder();
  for (const { line, isWhole } of linesThatDiffer(doc, differences, 'after')) if (isWhole) marks.add(line.from, line.from, wholeLine);
  return EditorView.decorations.of(marks.finish());
}

/**
 * @param {Text} doc
 * @param {readonly Difference[]} differences
 * @param {Side} side
 */
function* linesThatDiffer(doc, differences, side) {
  for (const difference of differences) {
    const parts = difference.parts.map(({ fromA, toA, fromB, toB }) => (side === 'before' ? { from: fromA, to: toA } : { from: fromB, to: toB }));
    // the parts come in order, as the lines do: those of the lines passed are passed as well
    let next = 0;
    for (let number = difference[side].from + 1; number <= difference[side].to; number++) {
      const line = doc.line(number);
      while ((parts[next]?.to ?? Infinity) < line.from) next++;
      /** @type {Span[]} */
      const words = [];
      let isWhole = false;
      const [start, end] = [line.from + line.text.length - line.text.trimStart().length, line.from + line.text.trimEnd().length];
      for (let at = next, part = parts[at]; part !== undefined && part.from <= line.to; part = parts[++at]) {
        if (part.from <= start && part.to >= end) isWhole = true;
        const [from, to] = [Math.max(part.from, line.from), Math.min(part.to, line.to)];
        if (from < to) words.push({ from, to });
      }
      yield { line, isWhole, words };
    }
  }
}

/** What was taken out in red, what came in green, the words that differ stronger. */
export const diffColours = EditorView.theme({
  '&.cm-before .cm-changedLine, & .cm-deletedChunk': { backgroundColor: 'var(--diff-del)' },
  '&.cm-after .cm-changedLine': { backgroundColor: 'var(--diff-add)' },
  '&.cm-before .cm-changedText, & .cm-deletedChunk .cm-deletedText': { background: 'var(--diff-del-word)', borderRadius: '2px' },
  '&.cm-after .cm-changedText': { background: 'var(--diff-add-word)', borderRadius: '2px' },
  '&.cm-after .cm-wholeLine .cm-changedText': { background: 'none' },
  '.cm-changeGutter': { width: '3px', paddingLeft: '0' },
  '&.cm-before .cm-changedLineGutter, & .cm-deletedLineGutter': { background: 'var(--danger)' },
  '&.cm-after .cm-changedLineGutter': { background: 'var(--ok)' },
});
