// @ts-check
// Names in the code the panel shows, gone from as in an editor: to where one is defined, to what implements it, to where
// it is used. Ctrl — ⌘ on a Mac — makes a link of the name under the mouse, a click on it goes to the definition; F12 and
// its likes go from the word clicked into or selected; the right button has them all in a menu. A finger has neither
// keys nor that button: a word it selects brings the same as buttons under the code.
import { nameAt, nameBetween } from '../model/code-name.js';
import { openContextMenu } from './context-menu.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/code-name.js').CodeName} CodeName
 * @typedef {import('../model/name-lookup.js').NameIntent} NameIntent
 * @typedef {{ code: HTMLElement, text: string, name: CodeName }} NameShown — a name in the code shown, whose text is this
 * @typedef {(intent: NameIntent, name: CodeName, text: string) => void} OnName — a name gone from; text: its file's
 */

/** @type {readonly { intent: NameIntent, name: string, short: string, glyph: string, key: string }[]} */
const ways = [
  { intent: 'definition', name: 'Go to definition', short: 'Definition', glyph: 'definition', key: 'F12' },
  { intent: 'implementations', name: 'Go to implementations', short: 'Implementations', glyph: 'implementations', key: 'Ctrl+F12' },
  { intent: 'uses', name: 'Find uses', short: 'Uses', glyph: 'uses', key: 'Shift+F12' },
];
/**
 * The ways to go from a name, in a menu under the pointer, and the name to be copied.
 * @param {{ at: { x: number, y: number }, name: CodeName, onWay: (intent: NameIntent) => void, onClose: () => void }} of
 * @param {import('./overlays.js').Overlays} overlays
 */
export function openNameMenu({ at, name, onWay, onClose }, overlays) {
  return openContextMenu({
    at,
    label: name.name,
    groups: [
      ways.map(({ intent, name: way, glyph, key }) => ({ name: way, glyph, key, run: () => onWay(intent) })),
      [{ name: 'Copy', glyph: 'copy', key: undefined, run: () => void navigator.clipboard.writeText(name.name) }],
    ],
    onClose,
  }, overlays);
}

/** The name of the highlight a name lit in the code has in style.css. */
const highlight = 'code-name';
/** A selection let go stays that long in the buttons under the code: a tap on one lets it go first. */
const letGoMs = 400;

/**
 * What a key asks of the name the caret is on.
 * @param {KeyboardEvent} event
 * @returns {NameIntent | undefined}
 */
function intentOfKey(event) {
  if (event.key !== 'F12' || event.altKey) return undefined;
  if (event.ctrlKey || event.metaKey) return event.shiftKey ? undefined : 'implementations';
  return event.shiftKey ? 'uses' : 'definition';
}

/**
 * @param {{ body: HTMLElement, onName: OnName }} parts — body: the panel's, the file's code drawn in it
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ bar: HTMLElement, leave: () => void }} — bar: the buttons for a word selected by a finger, to stand under
 *   the code; leave: the file is let go of
 */
export function createCodeNames({ body, onName }, overlays) {
  /** @type {string} */
  let pointer = 'mouse';
  /** Where the mouse is over the code: the name there is lit once Ctrl is pressed. */
  /** @type {{ x: number, y: number } | undefined} */
  let mouse;
  /** The place in the text the mouse was over, Ctrl held, as the name there was looked at last. */
  /** @type {{ node: Node, offset: number } | undefined} */
  let lookedAt;
  /** @type {{ close: () => void } | undefined} */
  let menu;
  /** @type {NameShown | undefined} */
  let picked;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let lettingGo;

  /** @param {Node | null} node @returns {HTMLElement | undefined} — the code shown, if the node is in it */
  const codeAt = (node) => {
    const code = (node instanceof window.Element ? node : node?.parentElement)?.closest('.fv-text > .fv-code > code');
    return code instanceof window.HTMLElement && body.contains(code) ? code : undefined;
  };
  /** @param {{ x: number, y: number }} point @returns {NameShown | undefined} */
  const nameUnder = ({ x, y }) => {
    const caret = caretAt(x, y);
    const code = codeAt(caret?.node ?? null);
    if (caret === undefined || code === undefined) return undefined;
    const text = code.textContent ?? '';
    const name = nameAt(text, offsetIn(code, caret.node, caret.offset));
    if (name === undefined) return undefined;
    // the caret nearest to a point past the line's end is at its last word: the point is to be on the word itself
    const range = rangeIn(code, name);
    const isOver = [...range.getClientRects()].some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom);
    return isOver && !isLanguagesOwn(range) ? { code, text, name } : undefined;
  };
  /** What is selected in the code — on one line — or the word clicked into. @returns {NameShown | undefined} */
  const nameSelected = () => {
    const selection = document.getSelection();
    if (selection === null || selection.rangeCount === 0) return undefined;
    const range = selection.getRangeAt(0);
    const code = codeAt(range.startContainer);
    if (code === undefined || codeAt(range.endContainer) !== code) return undefined;
    const text = code.textContent ?? '';
    const start = offsetIn(code, range.startContainer, range.startOffset);
    const selected = text.slice(start, offsetIn(code, range.endContainer, range.endOffset));
    const word = selected.trim();
    if (word.includes('\n')) return undefined;
    const from = start + selected.indexOf(word);
    const name = word === '' ? nameAt(text, start) : nameBetween(text, from, from + word.length);
    return name === undefined ? undefined : { code, text, name };
  };

  // a browser without them shows the hand alone over a name to go from
  const highlights = 'CSS' in window && 'highlights' in window.CSS ? window.CSS.highlights : undefined;
  const unlight = () => {
    lookedAt = undefined;
    highlights?.delete(highlight);
    body.classList.remove('name-lit');
  };
  /** @param {NameShown} shown */
  const light = ({ code, name }) => {
    highlights?.set(highlight, new window.Highlight(rangeIn(code, name)));
    body.classList.add('name-lit');
  };
  /** The name under the mouse lit while Ctrl is held. @param {boolean} held */
  const relight = (held) => {
    if (menu !== undefined || (!held && lookedAt === undefined)) return;
    const caret = held && mouse !== undefined ? caretAt(mouse.x, mouse.y) : undefined;
    // over the same letter still: the name is found anew in the whole text
    if (caret !== undefined && caret.node === lookedAt?.node && caret.offset === lookedAt.offset) return;
    const under = caret !== undefined && mouse !== undefined ? nameUnder(mouse) : undefined;
    if (under === undefined) unlight();
    else light(under);
    lookedAt = caret;
  };

  body.addEventListener('pointerdown', (event) => {
    pointer = event.pointerType;
  });
  body.addEventListener('pointermove', (event) => {
    mouse = event.pointerType === 'mouse' ? { x: event.clientX, y: event.clientY } : undefined;
    relight(event.ctrlKey || event.metaKey);
  });
  body.addEventListener('pointerleave', () => {
    mouse = undefined;
    relight(false);
  });
  window.addEventListener('blur', () => relight(false));
  document.addEventListener('keyup', (event) => {
    if (event.key === 'Control' || event.key === 'Meta') relight(false);
  });
  body.addEventListener('click', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || isLink(event.target) || document.getSelection()?.isCollapsed === false) return;
    const under = nameUnder({ x: event.clientX, y: event.clientY });
    if (under === undefined) return;
    event.preventDefault();
    unlight();
    onName('definition', under.name, under.text);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Control' || event.key === 'Meta') relight(true);
    const intent = intentOfKey(event);
    // a field keeps its keys, though the code's selection may stay while it is typed in
    if (intent === undefined || (event.target instanceof window.Element && event.target.closest('input, textarea, select, [contenteditable]') !== null)) return;
    const selected = nameSelected();
    if (selected === undefined) return;
    event.preventDefault();
    menu?.close();
    onName(intent, selected.name, selected.text);
  });

  body.addEventListener('contextmenu', (event) => {
    // a finger's long press selects a word, and with Shift the browser's own menu is asked for
    if (pointer === 'touch' || event.shiftKey || isLink(event.target)) return;
    const point = { x: event.clientX, y: event.clientY };
    const under = nameUnder(point);
    if (under === undefined) return;
    const selected = document.getSelection()?.isCollapsed === false ? nameSelected() : undefined;
    const inSelection = selected !== undefined && selected.name.start <= under.name.start && selected.name.end >= under.name.end;
    // lines selected are for the browser's menu: to copy them, to look them up
    if (!inSelection && isInSelection(under)) return;
    event.preventDefault();
    const chosen = inSelection ? selected : under;
    menu?.close();
    light(chosen);
    menu = openNameMenu({
      at: point,
      name: chosen.name,
      onWay: (intent) => onName(intent, chosen.name, chosen.text),
      onClose: () => {
        menu = undefined;
        unlight();
      },
    }, overlays);
  });

  const said = h('span', { className: 'names-bar-name' });
  const bar = h('div', { className: 'names-bar', attrs: { role: 'toolbar', 'aria-label': 'The name selected', hidden: '' } }, [
    said,
    ...ways.map(({ intent, name, short, glyph }) => {
      const button = h('button', { className: 'names-bar-way', title: name, attrs: { type: 'button' } }, [icon(glyph), short]);
      button.addEventListener('click', () => {
        const from = picked;
        letGo();
        document.getSelection()?.removeAllRanges();
        if (from !== undefined) onName(intent, from.name, from.text);
      });
      return button;
    }),
  ]);
  const letGo = () => {
    clearTimeout(lettingGo);
    picked = undefined;
    bar.hidden = true;
  };
  document.addEventListener('selectionchange', () => {
    if (pointer !== 'touch') return;
    clearTimeout(lettingGo);
    const selected = document.getSelection()?.isCollapsed === false ? nameSelected() : undefined;
    if (selected === undefined || !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(selected.name.name)) {
      lettingGo = setTimeout(letGo, letGoMs);
      return;
    }
    picked = selected;
    said.textContent = selected.name.name;
    bar.hidden = false;
  });

  return {
    bar,
    leave: () => {
      menu?.close();
      unlight();
      letGo();
    },
  };
}

/** @param {EventTarget | null} target */
function isLink(target) {
  return target instanceof window.Element && target.closest('a') !== null;
}

/** A word of the language, a number: no name to look up. @param {Range} range */
function isLanguagesOwn(range) {
  return range.startContainer.parentElement?.closest('.hljs-keyword, .hljs-number, .hljs-literal') != null;
}

/** @param {NameShown} shown @returns {boolean} — whether what is selected holds the name */
function isInSelection({ code, name }) {
  const selection = document.getSelection();
  if (selection === null || selection.isCollapsed) return false;
  const { startContainer, startOffset } = rangeIn(code, name);
  return selection.getRangeAt(0).comparePoint(startContainer, startOffset) === 0;
}

/**
 * The place in the text nearest to a point of the window: by the standard's way, or by the one Safari has.
 * @param {number} x
 * @param {number} y
 * @returns {{ node: Node, offset: number } | undefined}
 */
function caretAt(x, y) {
  /** @type {{ caretPositionFromPoint?: Document['caretPositionFromPoint'], caretRangeFromPoint?: Document['caretRangeFromPoint'] }} */
  const { caretPositionFromPoint, caretRangeFromPoint } = document;
  const caret = caretPositionFromPoint?.call(document, x, y);
  if (caret) return { node: caret.offsetNode, offset: caret.offset };
  const range = caretRangeFromPoint?.call(document, x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : undefined;
}

/** @param {HTMLElement} code @param {Node} node @param {number} offset @returns {number} — the place's, in the code's text */
function offsetIn(code, node, offset) {
  const before = document.createRange();
  before.selectNodeContents(code);
  before.setEnd(node, offset);
  return before.toString().length;
}

/** @param {HTMLElement} code @param {{ start: number, end: number }} part — of the code's text @returns {Range} */
function rangeIn(code, { start, end }) {
  const range = document.createRange();
  const walk = document.createTreeWalker(code, window.NodeFilter.SHOW_TEXT);
  let from = 0;
  for (let node = walk.nextNode(); node instanceof window.Text; node = walk.nextNode()) {
    const to = from + node.length;
    if (start >= from && start < to) range.setStart(node, start - from);
    if (end > from && end <= to) {
      range.setEnd(node, end - from);
      return range;
    }
    from = to;
  }
  return range;
}
