// @ts-check
// Two versions of a file compared, in CodeMirror, each of them whole: side by side, every line against the one it was (diff-columns.js),
// or in one column, what was taken out over what came in its place; and one of them by itself, where there is no other. What differs is
// found in diff-changes.js. Neither version can be written in; a name in either is gone from as in an editor.
import { unifiedMergeView } from '@codemirror/merge';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { EditorSelection, EditorState, StateEffect, StateField, Text } from '@codemirror/state';
import { Decoration, EditorView, highlightSpecialChars, keymap, lineNumbers, panels } from '@codemirror/view';
import { languageOfPath } from '../model/code-language.js';
import { nameAt, nameBetween } from '../model/code-name.js';
import { codeLook } from './code-look.js';
import { blameColumn, blameIs } from './diff-blame.js';
import { differencesBetween } from './diff-changes.js';
import { createColumns } from './diff-columns.js';
import { foldedLines, foldsOf, unfold } from './diff-folds.js';
import { diffColours, marksOf, wholeLinesOf } from './diff-marks.js';
import { h } from './dom.js';
import { languageSupport } from './language-support.js';

/**
 * @typedef {import('../model/blame.js').BlamedRun} BlamedRun
 * @typedef {import('../model/code-name.js').CodeName} CodeName
 * @typedef {import('../model/name-lookup.js').NameIntent} NameIntent
 * @typedef {import('./diff-changes.js').Difference} Difference
 * @typedef {import('./diff-marks.js').Side} Side
 */

/**
 * How the two are shown.
 * @typedef {object} DiffLook
 * @property {'columns' | 'column' | 'wrapped'} layout — side by side, or in one column; long lines scroll sideways in both, and are
 *   wrapped in one column
 * @property {boolean} isFolded — what is alike is folded, but for a few lines around each difference
 * @property {boolean} ignoresBlanks — lines that differ in blanks alone are alike
 */

/**
 * @typedef {object} DiffShown
 * @property {number} differences
 * @property {() => number} at — the difference the reader has come to, from 1; 0 before the first
 * @property {(way: 1 | -1) => void} step — to the next one, or to the one before
 * @property {(line: number, side: Side) => void} goTo — a line come to: the cursor there, the line marked, in the middle of the view
 * @property {(line: number) => void} showFrom — scrolled so that this line, of the version after, is at the top
 * @property {() => number} lineAtTop
 * @property {() => 'folded' | 'shown' | 'none'} alike — what is alike: all of it folded, or some shown; none where it is nowhere more than a few lines
 * @property {() => void} focus
 * @property {() => void} find — a word looked for in the version after
 * @property {(blame: DiffBlame | 'waiting' | undefined) => void} showBlame — whose the lines are, beside them; waiting: git is at work on it;
 *   none: that is gone
 * @property {() => void} dispose
 */

/**
 * Whose the lines of the two are.
 * @typedef {object} DiffBlame
 * @property {readonly BlamedRun[]} before
 * @property {readonly BlamedRun[]} after
 * @property {(run: BlamedRun) => HTMLElement} draw — what stands beside the lines of a run
 */

/**
 * The two as they are drawn.
 * @typedef {object} Drawn
 * @property {HTMLElement} scroller
 * @property {EditorView} main — of the version after, or of the one that is by itself
 * @property {EditorView | undefined} before — beside it; none in one column: what was taken out stands there between the lines
 * @property {() => void} place — the view has another size
 * @property {() => void} destroy
 */

/** How far down the view a difference gone to comes, of its height. */
const comesAt = 0.22;
/** What is in sight around the place gone to, to the sides, in px. */
const aside = 100;

/**
 * @param {HTMLElement} host — the view fills it, and scrolls in it
 * @param {object} compared
 * @param {string} compared.before
 * @param {string} compared.after
 * @param {string} compared.path — for the language
 * @param {Side | undefined} compared.only — the version to be shown by itself: the other one is empty, or there is none
 * @param {DiffLook} compared.look
 * @param {(intent: NameIntent, side: Side, name: CodeName, text: string) => void} compared.onName — text: the version's
 * @param {(at: { x: number, y: number }, side: Side, name: CodeName, text: string) => void} compared.onMenu — the right button on a name
 * @param {() => void} compared.onMoved — the reader came to another difference
 * @param {() => void} compared.onUnfolded — a fold of what is alike was opened
 * @returns {Promise<DiffShown>}
 */
export async function createDiffEditor(host, { before, after, path, only, look, onName, onMenu, onMoved, onUnfolded }) {
  const language = languageOfPath(path);
  // colours that do not come, the viewer updated meanwhile, leave the text plain
  const support = language === undefined ? [] : await languageSupport(language).then((one) => [one], () => []);
  const [old, now] = [Text.of(before.split('\n')), Text.of(after.split('\n'))];
  const marked = differencesBetween(before, after, look);
  // by itself a version differs from end to end: there is nothing to go to
  const differences = only === undefined ? marked : [];

  const finds = h('div', { className: 'diff-finds' });
  const body = h('div', { className: 'diff-body' });
  host.append(finds, body);
  body.style.setProperty('--diff-digits', String(String(Math.max(old.lines, now.lines)).length));
  // as wide as the widest line of either, those out of sight too: it does not grow as such a line comes into sight
  if (look.layout !== 'wrapped') body.style.setProperty('--diff-columns', String(Math.max(widestLine(before), widestLine(after))));

  /** @type {Drawn | undefined} */
  let drawn;
  const isFoldable = only === undefined && foldedLines(now.lines, differences, 'after').length > 0;
  let hasOpened = false;
  /** @param {number} fold */
  const openFold = (fold) => {
    for (const view of [drawn?.before, drawn?.main]) view?.dispatch({ effects: unfold.of(fold) });
    hasOpened = true;
    onUnfolded();
  };
  /** @param {Side} side */
  const extensions = (side) => [
    EditorView.editorAttributes.of({ class: side === 'before' ? 'cm-before' : 'cm-after' }),
    lineNumbers(),
    highlightSpecialChars(),
    highlightSelectionMatches(),
    search({ top: true }),
    // over the view and not in it: there it would move one side down by its height
    panels({ topContainer: finds }),
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    // read alone, it takes the keys all the same
    EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': side === 'before' ? 'The file before' : 'The file after' }),
    names(side, { onName, onMenu }),
    keymap.of([{ key: 'F7', run: () => (step(1), true), shift: () => (step(-1), true) }, ...searchKeymap]),
    lineComeTo,
    look.isFolded ? foldsOf(side === 'before' ? old : now, differences, side, openFold) : [],
    codeLook,
    diffColours,
    sizes,
    support,
  ];
  /** @param {Side} side */
  const withMarks = (side) => [extensions(side), marksOf(side === 'before' ? old : now, marked, side)];
  const wraps = look.layout === 'wrapped' ? EditorView.lineWrapping : [];
  const view = only !== undefined
    ? inOneEditor(body, only === 'before' ? old : now, [withMarks(only), wraps])
    : look.layout === 'columns'
      ? createColumns(body, { before: old, after: now, differences, extensions: withMarks })
      : inOneEditor(body, now, [extensions('after'), wraps, takenOut(old, now, differences)]);
  drawn = view;

  /** The difference come to by a step: as long as the reader does not scroll by themselves, it is the one they are at. */
  /** @type {number | undefined} */
  let steppedTo;
  /** The line at a height of the view. @param {number} share */
  const lineAt = (share) => {
    const box = view.scroller.getBoundingClientRect();
    const { doc } = view.main.state;
    return doc.lineAt(Math.min(doc.length, view.main.lineBlockAtHeight(box.top + box.height * share - view.main.documentTop).from)).number;
  };
  const at = () => {
    if (steppedTo !== undefined) return steppedTo;
    if (view.scroller.scrollTop === 0 || view.scroller.clientHeight === 0) return 0;
    const line = lineAt(comesAt + 0.05);
    return differences.findLastIndex((difference) => difference.after.from < line) + 1;
  };
  let told = 0;
  const tellMoved = () => {
    const place = at();
    if (place === told) return;
    told = place;
    onMoved();
  };
  /** Where the view is to be scrolled once it has a size: with none CodeMirror would look for the place without end. */
  /** @type {(() => void) | undefined} */
  let scrollOnceSeen;
  /** @param {EditorView} editor @param {number} to @param {number | 'middle'} share — how far down the view it comes, of its height */
  const scrollTo = (editor, to, share) => {
    const scroll = () => {
      const how = share === 'middle' ? /** @type {const} */ ({ y: 'center' }) : { y: /** @type {const} */ ('start'), yMargin: Math.round(view.scroller.clientHeight * share) };
      // no further to the side than the place asks for
      editor.scrollDOM.scrollLeft = 0;
      editor.dispatch({ effects: EditorView.scrollIntoView(to, { ...how, xMargin: aside }) });
    };
    scrollOnceSeen = view.scroller.clientHeight === 0 ? scroll : undefined;
    if (scrollOnceSeen === undefined) scroll();
  };
  /** @param {1 | -1} way */
  const step = (way) => {
    const next = Math.min(differences.length, Math.max(1, at() + way));
    const difference = differences[next - 1];
    if (difference === undefined) return;
    steppedTo = next;
    // of lines only taken out the version after has none: they are in the one before, or between its lines
    const isInBefore = view.before !== undefined && difference.after.from === difference.after.to;
    const editor = isInBefore ? (view.before ?? view.main) : view.main;
    scrollTo(editor, startOf(difference, isInBefore ? 'before' : 'after', editor.state.doc), comesAt);
    tellMoved();
  };

  const scrolling = new window.AbortController();
  const during = { passive: true, signal: scrolling.signal };
  for (const byHand of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
    host.addEventListener(byHand, (event) => {
      if (!(event instanceof window.KeyboardEvent) || event.key !== 'F7') steppedTo = undefined;
    }, { ...during, capture: true });
  }
  view.scroller.addEventListener('scroll', tellMoved, during);
  const map = differenceMap(view, differences, (index) => {
    steppedTo = index;
    step(1);
  });
  if (differences.length > 0) body.append(map.element);
  // in one column the heights of lines out of sight are guessed until they are seen: the marks are placed again as they are measured
  const resizes = new ResizeObserver(() => {
    map.place();
    view.place();
    const scroll = view.scroller.clientHeight === 0 ? undefined : scrollOnceSeen;
    if (scroll === undefined) return;
    scrollOnceSeen = undefined;
    scroll();
  });
  resizes.observe(view.scroller);
  resizes.observe(view.main.dom);

  return {
    differences: differences.length,
    at,
    step,
    goTo(line, side) {
      const editor = side === 'before' ? (view.before ?? view.main) : view.main;
      const { from } = editor.state.doc.line(Math.min(Math.max(1, line), editor.state.doc.lines));
      steppedTo = undefined;
      editor.dispatch({ selection: EditorSelection.cursor(from), effects: comeTo.of(from) });
      scrollTo(editor, from, 'middle');
    },
    showFrom(line) {
      const { doc } = view.main.state;
      // over the first line there is a little room, and it is a part of the beginning
      if (line > 1) scrollTo(view.main, doc.line(Math.min(line, doc.lines)).from, 0);
    },
    lineAtTop: () => lineAt(0),
    alike: () => (!isFoldable ? 'none' : look.isFolded && !hasOpened ? 'folded' : 'shown'),
    focus: () => view.main.focus(),
    find: () => void openSearchPanel(view.main),
    showBlame(blame) {
      /** @param {Side} side */
      const of = (side) => blameIs.of(typeof blame === 'object' ? { own: blame[side], takenOut: blame.before, draw: blame.draw } : blame);
      view.before?.dispatch({ effects: of('before') });
      view.main.dispatch({ effects: of(only ?? 'after') });
    },
    dispose() {
      scrolling.abort();
      resizes.disconnect();
      view.destroy();
      host.replaceChildren();
    },
  };
}

/**
 * @param {HTMLElement} parent
 * @param {Text} doc
 * @param {import('@codemirror/state').Extension} extensions
 * @returns {Drawn}
 */
function inOneEditor(parent, doc, extensions) {
  // it scrolls its text itself, and the column is to go with that
  const blame = blameColumn((column, { scrollDOM }) => scrollDOM.prepend(column));
  const view = new EditorView({ parent, state: EditorState.create({ doc, extensions: [extensions, blame] }) });
  return { scroller: view.scrollDOM, main: view, before: undefined, place: () => undefined, destroy: () => view.destroy() };
}

/** What was taken out, between the lines of the version after, and what came. @param {Text} before @param {Text} after @param {readonly Difference[]} differences */
function takenOut(before, after, differences) {
  const changes = differences.flatMap(({ parts }) => parts);
  return [wholeLinesOf(after, differences), unifiedMergeView({ original: before, mergeControls: false, diffConfig: { override: () => changes } })];
}

/** Where a difference starts: at the word in its first line that differs first, or else at that line. @param {Difference} difference @param {Side} side @param {Text} doc */
function startOf(difference, side, doc) {
  const line = doc.line(Math.min(difference[side].from + 1, doc.lines));
  const word = difference.parts.map(({ fromA, fromB }) => (side === 'before' ? fromA : fromB)).find((from) => from >= line.from);
  return word !== undefined && word <= line.to ? word : line.from;
}

/** How many characters wide a text is: a tab takes up to four. @param {string} text */
function widestLine(text) {
  return text.replaceAll('\t', '    ').split('\n').reduce((widest, line) => Math.max(widest, line.length), 0);
}

/** A line that was come to, by a name or from the way back: marked until another is. */
/** @type {import('@codemirror/state').StateEffectType<number>} */
const comeTo = StateEffect.define();
const lineComeTo = StateField.define({
  create: () => Decoration.none,
  update(marked, transaction) {
    const effect = transaction.effects.find((one) => one.is(comeTo));
    return effect === undefined ? marked : Decoration.set([Decoration.line({ class: 'cm-lineComeTo' }).range(effect.value)]);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * The names of a version gone from: Ctrl and a click — ⌘ on a Mac — or F12 to the definition, F12 with Ctrl to what implements it, with
 * Shift to its uses, and all of them from the menu of the right button.
 * @param {Side} side
 * @param {{ onName: (intent: NameIntent, side: Side, name: CodeName, text: string) => void, onMenu: (at: { x: number, y: number }, side: Side, name: CodeName, text: string) => void }} to
 */
function names(side, { onName, onMenu }) {
  /** @param {NameIntent} intent @returns {import('@codemirror/view').Command} */
  const looking = (intent) => (view) => {
    const name = nameAtCursor(view.state);
    if (name !== undefined) onName(intent, side, name, view.state.doc.toString());
    return name !== undefined;
  };
  /** @param {MouseEvent} event @param {EditorView} view */
  const nameUnder = ({ clientX: x, clientY: y }, view) => {
    const at = view.posAtCoords({ x, y });
    return at === null ? undefined : nameAt(view.state.doc.toString(), at);
  };
  return [
    keymap.of([{ key: 'F12', run: looking('definition'), shift: looking('uses') }, { key: 'Mod-F12', run: looking('implementations') }]),
    EditorView.domEventHandlers({
      mousedown: (event, view) => {
        if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false;
        const name = nameUnder(event, view);
        if (name === undefined) return false;
        event.preventDefault();
        view.dispatch({ selection: EditorSelection.range(name.start, name.end) });
        onName('definition', side, name, view.state.doc.toString());
        return true;
      },
      contextmenu: (event, view) => {
        // what is selected is for the browser's menu, to be copied; and with Shift that menu is asked for
        const name = event.shiftKey || !view.state.selection.main.empty ? undefined : nameUnder(event, view);
        if (name === undefined) return false;
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY }, side, name, view.state.doc.toString());
        return true;
      },
    }),
  ];
}

/** What is selected, on one line, or the word that the cursor is in. @param {EditorState} state */
function nameAtCursor({ doc, selection }) {
  const { from, to, head } = selection.main;
  const text = doc.toString();
  const selected = text.slice(from, to);
  const word = selected.trim();
  if (word === '' || word.includes('\n')) return nameAt(text, head);
  const start = from + selected.indexOf(word);
  return nameBetween(text, start, start + word.length);
}

/**
 * Where the differences are in the whole file: a mark for each at the right edge of the view, which leads there.
 * @param {Drawn} view
 * @param {readonly Difference[]} differences
 * @param {(index: number) => void} onPress
 */
function differenceMap({ scroller, before, main }, differences, onPress) {
  const marks = differences.map((difference, index) => {
    const kind = difference.before.from === difference.before.to ? 'in' : difference.after.from === difference.after.to ? 'out' : 'both';
    const mark = h('span', { className: `diff-map-mark diff-map-${kind}` });
    mark.addEventListener('click', () => onPress(index));
    return mark;
  });
  const element = h('div', { className: 'diff-map', attrs: { 'aria-hidden': 'true' } }, marks);
  /** From the top of its first line to the bottom of its last, or where they would be. @param {EditorView} view @param {import('./diff-changes.js').LineRange} lines */
  const spanOf = (view, { from, to }) => {
    const { doc } = view.state;
    const { top } = view.lineBlockAt(doc.line(Math.min(from + 1, doc.lines)).from);
    return { top, bottom: to > from ? view.lineBlockAt(doc.line(to).from).bottom : top };
  };
  const place = () => {
    // a file shorter than the view leaves a part of its edge empty
    const whole = Math.max(main.contentHeight, scroller.clientHeight);
    if (whole === 0) return;
    differences.forEach((difference, index) => {
      const spans = [spanOf(main, difference.after), ...(before === undefined ? [] : [spanOf(before, difference.before)])];
      const [top, bottom] = [Math.min(...spans.map((span) => span.top)), Math.max(...spans.map((span) => span.bottom))];
      marks[index]?.style.setProperty('top', `${(top / whole) * 100}%`);
      marks[index]?.style.setProperty('height', `max(3px, ${((bottom - top) / whole) * 100}%)`);
    });
  };
  place();
  return { element, place };
}

/** What of the text's own measures is the same for both versions: how wide it is, and its numbers of lines. */
const sizes = EditorView.theme({
  '.cm-content': { minWidth: 'calc(var(--diff-columns, 0) * 1ch + 8px)' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: 'calc(var(--diff-digits) * 1ch + 8px)' },
  '.cm-lineComeTo': { boxShadow: 'inset 3px 0 0 var(--accent)' },
});
