import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// the icons are drawn as their module loads: the DOM is set up first
Object.assign(globalThis, { window, document: window.document });
const { createDocDock } = await import('../public/view/doc-dock.js');

// The documents put away — files, notes — wait under the feed as cards, the latest first, in any session: a card opens
// its document, its × closes it for good; the one the side panel shows has no card — the others stay, to switch to — and
// with no other kept there is no dock
test('docDock_Should_ShowDocumentsPutAway_ButTheOneShown_AsCardsToOpenOrClose', () => {
  /** @type {import('../public/view/file-panel.js').DocShown[]} */
  let kept = [
    { key: 'file:D:/dev/shop/src/limits.ts', kind: 'file', name: 'limits.ts', isReading: false },
    { key: 'note:n3', kind: 'note', name: 'Plan for the week', isReading: false },
  ];
  /** @type {string[][]} */
  const asked = [];
  const dock = createDocDock({
    docs: () => kept,
    open: (key) => void asked.push(['open', key]),
    close: (key) => void asked.push(['close', key]),
    iconOf: (name) => Object.assign(window.document.createElement('span'), { className: 'file-icon', title: name }),
  });
  const cards = () => [...dock.element.querySelectorAll('.doc-card')].map((card) => card.textContent);
  /** @param {string} selector @param {number} at */
  const press = (selector, at) => dock.element.querySelectorAll(selector)[at]?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  dock.show([]);
  const away = { shown: !dock.element.hidden, cards: cards() };
  press('.doc-card-open', 1);
  press('.doc-card-close', 0);
  dock.show(['note:n3']);
  const besideShown = { shown: !dock.element.hidden, cards: cards() };
  kept = [{ key: 'note:n3', kind: 'note', name: 'Plan for the week', isReading: false }];
  dock.show(['note:n3']);
  const onlyShown = dock.element.hidden;
  kept = [];
  dock.show([]);

  assert.deepEqual(
    { away, besideShown, onlyShown, none: dock.element.hidden, asked },
    {
      away: { shown: true, cards: ['limits.ts', 'Plan for the week'] },
      besideShown: { shown: true, cards: ['limits.ts'] },
      onlyShown: true,
      none: true,
      asked: [
        ['open', 'note:n3'],
        ['close', 'file:D:/dev/shop/src/limits.ts'],
      ],
    },
  );
});

test("The card of a branch's changes says that they are being read, and then has the branch's name with the sign of a branch, whatever file the name is like", () => {
  let changes = { name: 'Branch changes', isReading: true };
  const dock = createDocDock({
    docs: () => [{ key: 'changes:session:s1', kind: 'changes', ...changes }],
    open: () => undefined,
    close: () => undefined,
    iconOf: () => Object.assign(window.document.createElement('span'), { className: 'file-icon' }),
  });
  /** What the card says, and by which sign. */
  const card = () => {
    dock.show([]);
    const signs = ['.doc-card-reading', '.file-icon', '.doc-card-open .icon'].filter((sign) => dock.element.querySelector(sign) !== null);
    return [dock.element.querySelector('.doc-card')?.textContent, ...signs];
  };
  const meanwhile = card();
  changes = { name: 'fix/limits.ts', isReading: false };

  assert.deepEqual({ meanwhile, read: card() }, { meanwhile: ['Reading the branch…', '.doc-card-reading'], read: ['fix/limits.ts', '.doc-card-open .icon'] });
});

// Cards that do not fit scroll sideways under the mouse wheel — their scrollbar is hidden; cards that fit leave the wheel
// to the feed
test('docDock_Should_ScrollCardsSideways_WithMouseWheel_WhenTheyDoNotFit', () => {
  /** @param {number} scrollWidth */
  const wheelOver = (scrollWidth) => {
    const dock = createDocDock({
      docs: () => [{ key: 'file:D:/dev/shop/src/limits.ts', kind: 'file', name: 'limits.ts', isReading: false }],
      open: () => undefined,
      close: () => undefined,
      iconOf: () => window.document.createElement('span'),
    });
    dock.show([]);
    Object.defineProperty(dock.element, 'scrollWidth', { value: scrollWidth });
    Object.defineProperty(dock.element, 'clientWidth', { value: 300 });
    const wheel = new window.WheelEvent('wheel', { deltaY: 120, cancelable: true });
    dock.element.dispatchEvent(wheel);
    return { scrolled: dock.element.scrollLeft, feedKeepsWheel: !wheel.defaultPrevented };
  };

  assert.deepEqual([wheelOver(800), wheelOver(300)], [
    { scrolled: 120, feedKeepsWheel: false },
    { scrolled: 0, feedKeepsWheel: true },
  ]);
});
