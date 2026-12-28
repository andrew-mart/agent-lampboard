import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
const { alongBar, atPointer, underButton } = await import('../public/view/placing.js');

/**
 * An element laid out as a browser would — jsdom lays nothing out.
 * @param {{ left?: number, top?: number, width: number, height: number }} box
 */
function boxAt({ left = 0, top = 0, width, height }) {
  const element = window.document.createElement('div');
  Object.defineProperty(element, 'getBoundingClientRect', { value: () => ({ left, top, width, height, right: left + width, bottom: top + height }) });
  return element;
}

/** The window's size. @param {number} width @param {number} height */
const screenOf = (width, height) => void Object.assign(window, { innerWidth: width, innerHeight: height });

/** Where an element was put, and the height the stylesheet may give it. @param {HTMLElement} element */
const placeOf = ({ style }) => ({ left: style.left, top: style.top, bottom: style.bottom, room: style.getPropertyValue('--room') });

// Under the button, left edges in line; moved left where the screen ends, 8px short of its edge; the room under it is
// told to the stylesheet, whose element scrolls inside
test('What opens under a button stands at its left edge, kept on the screen', () => {
  screenOf(1000, 700);
  const menu = boxAt({ width: 300, height: 200 });

  underButton(boxAt({ left: 100, top: 40, width: 30, height: 20 })).place(menu);
  const inside = placeOf(menu);
  underButton(boxAt({ left: 900, top: 40, width: 30, height: 20 })).place(menu);

  assert.deepEqual({ inside, atEdge: menu.style.left }, { inside: { left: '100px', top: '64px', bottom: '', room: '628px' }, atEdge: '692px' });
});

// Over the button only when it is too tall for the room under it and there is more over it: it counts how tall it grows
// once it holds all it loads, and stands by its lower edge then, growing away from the button
test('What opens at a button low on the screen stands over it', () => {
  screenOf(1000, 700);
  const low = boxAt({ left: 100, top: 500, width: 30, height: 20 });
  const palette = boxAt({ width: 300, height: 60 });

  underButton(low).place(palette);
  const asItIs = placeOf(palette);
  underButton(low, { tall: 480 }).place(palette);

  assert.deepEqual(
    { asItIs, grown: placeOf(palette) },
    { asItIs: { left: '100px', top: '524px', bottom: '', room: '168px' }, grown: { left: '100px', top: '', bottom: '204px', room: '488px' } },
  );
});

// The button scrolled up under what stands over it: the same element turns to under the button, and over it again
test('What a button opened turns to where there is room as the button moves', () => {
  screenOf(1000, 700);
  const menu = boxAt({ width: 200, height: 300 });
  /** @param {number} top */
  const at = (top) => {
    underButton(boxAt({ left: 100, top, width: 30, height: 20 })).place(menu);
    return [menu.style.top, menu.style.bottom];
  };

  assert.deepEqual([at(500), at(40), at(500)], [['', '204px'], ['64px', ''], ['', '204px']]);
});

// On a low screen what opens is too tall for either side: it keeps to the larger one, and gets a height to scroll in there,
// however little there is
test('What fits neither under a button nor over it keeps to the larger side', () => {
  const list = boxAt({ width: 200, height: 900 });
  /** @param {number} height @param {number} top */
  const on = (height, top) => {
    screenOf(1000, height);
    underButton(boxAt({ left: 100, top, width: 30, height: 20 })).place(list);
    return placeOf(list);
  };

  assert.deepEqual(
    { nearTop: on(400, 60), lowScreen: on(200, 90) },
    { nearTop: { left: '100px', top: '84px', bottom: '', room: '308px' }, lowScreen: { left: '100px', top: '114px', bottom: '', room: '160px' } },
  );
});

// Hung leftward its right edge is the button's; at the left of the screen — a phone's second row of buttons — there is no
// room for that, and it opens rightward
test('What hangs leftward from a button opens rightward where the screen ends', () => {
  screenOf(390, 800);
  const choice = boxAt({ width: 170, height: 70 });

  underButton(boxAt({ left: 300, top: 84, width: 32, height: 32 }), { byRightEdge: true }).place(choice);
  const leftward = choice.style.left;
  underButton(boxAt({ left: 12, top: 84, width: 32, height: 32 }), { byRightEdge: true }).place(choice);

  assert.deepEqual({ leftward, rightward: choice.style.left }, { leftward: '162px', rightward: '12px' });
});

// A page zoomed by two fingers shows a part of itself, and Safari tells that part's size for the window's: what is fixed on
// the screen is placed in the whole page all the same
test('What opens at a button stands there on a page zoomed by two fingers', (t) => {
  const { documentElement } = window.document;
  Object.defineProperties(documentElement, { clientWidth: { value: 390, configurable: true }, clientHeight: { value: 800, configurable: true } });
  t.after(() => ['clientWidth', 'clientHeight'].forEach((size) => Reflect.deleteProperty(documentElement, size)));
  const choice = boxAt({ width: 170, height: 70 });

  screenOf(130, 267);
  underButton(boxAt({ left: 200, top: 700, width: 32, height: 32 })).place(choice);

  assert.deepEqual(placeOf(choice), { left: '200px', top: '', bottom: '104px', room: '688px' });
});

// The button scrolled off the screen under what it opened: that stays in sight at the screen's edge
test('What a button opened stays on the screen when the button has left it', () => {
  screenOf(1000, 700);
  const palette = boxAt({ width: 300, height: 200 });

  underButton(boxAt({ left: 100, top: -90, width: 30, height: 20 })).place(palette);
  const above = placeOf(palette);
  underButton(boxAt({ left: 100, top: 760, width: 30, height: 20 })).place(palette);
  const below = placeOf(palette);

  assert.deepEqual({ above: above.top, below: below.bottom }, { above: '8px', below: '8px' });
});

// A tab's menu hangs from the tab bar: at the tab's left edge — the bar's own when the tabs are scrolled past it — and no
// further right than the bar goes. A header's list keeps 8px from the header's sides
test('What hangs from a bar stands at its button within the bar', () => {
  const bar = boxAt({ left: 200, width: 600, height: 36 });
  const menu = boxAt({ width: 230, height: 280 });
  bar.append(menu);
  /** @param {number} left @param {number} [side] */
  const leftOf = (left, side) => {
    alongBar(boxAt({ left, width: 80, height: 30 }), side).place(menu);
    return menu.style.left;
  };

  const inBar = { middle: leftOf(300, 0), scrolledPast: leftOf(150, 0), atEnd: leftOf(780, 0), headersList: [leftOf(203), leftOf(780)] };
  // wider than the bar, it begins in it
  const phonesBar = boxAt({ left: 0, width: 200, height: 36 });
  phonesBar.append(menu);

  assert.deepEqual({ ...inBar, wider: leftOf(120, 0) }, { middle: '100px', scrolledPast: '0px', atEnd: '370px', headersList: ['8px', '362px'], wider: '0px' });
});

// A menu opens 10px under the pointer, what it is of in sight above it; left of the pointer, or over it, where the window
// ends — and in the window's corner where it fits nowhere
test('A menu at the pointer turns to where the window has room', () => {
  screenOf(1000, 700);
  const menu = boxAt({ width: 280, height: 160 });
  /** @param {number} x @param {number} y */
  const at = (x, y) => {
    atPointer({ x, y }).place(menu);
    return [menu.style.left, menu.style.top];
  };

  assert.deepEqual({ open: at(300, 200), corner: at(900, 650) }, { open: ['300px', '210px'], corner: ['620px', '480px'] });
  screenOf(280, 160);
  assert.deepEqual(at(200, 100), ['8px', '8px']);
});
