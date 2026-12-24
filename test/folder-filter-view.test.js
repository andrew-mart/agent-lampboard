import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createFolderFilter } = await import('../public/view/folder-filter.js');

/** The filter in a sidebar of tabs in three folders, what is chosen recorded. */
function sidebarFilter() {
  /** @type {string | undefined} */
  let folder;
  /** @type {(string | undefined)[]} */
  const chosen = [];
  const filter = createFolderFilter({
    paths: () => ['/srv/shop', '/srv/shop/web', '/srv/blog'],
    chosen: () => folder,
    choose: (next) => {
      folder = next;
      chosen.push(next);
      filter.show({ count: 1, waiting: 1 });
    },
  });
  window.document.body.replaceChildren(filter.button, filter.choices, filter.now);
  filter.show({ count: 0, waiting: 0 });
  /** @param {string} selector */
  const seen = (selector) => [...window.document.body.querySelectorAll(selector)].filter((one) => one.closest('[hidden]') === null);
  const choices = () => seen('.folder-filter-choice').map((one) => one.textContent);
  /** @param {string} name */
  const pick = (name) => {
    const choice = seen('.folder-filter-choice').find((one) => one.textContent?.startsWith(name));
    assert.ok(choice instanceof window.HTMLElement, `no choice ${name}`);
    choice.click();
  };
  return { filter, chosen, seen, choices, pick };
}

test('The button opens the folders to pick from; the one picked narrows the lists and is named with what is left out', () => {
  const { filter, chosen, seen, choices, pick } = sidebarFilter();
  assert.deepEqual([choices(), seen('.folder-filter-now').length], [[], 0], 'nothing shown before it is asked for');

  filter.button.click();
  assert.deepEqual(choices(), ['/srv/blog1', '/srv/shop2', 'web1']);
  pick('/srv/shop');

  assert.deepEqual(chosen, ['/srv/shop']);
  assert.deepEqual(choices(), [], 'the choices are put away');
  assert.match(seen('.folder-filter-now')[0]?.textContent ?? '', /shop.*1 hidden.*1 waiting/);
  assert.equal(filter.button.getAttribute('aria-pressed'), 'true');
});

test('Letting the folder go shows every tab again', () => {
  const { filter, chosen, seen, pick } = sidebarFilter();
  filter.button.click();
  pick('/srv/blog');

  const letGo = seen('.folder-filter-clear')[0];
  assert.ok(letGo instanceof window.HTMLElement);
  letGo.click();

  assert.deepEqual(chosen, ['/srv/blog', undefined]);
  assert.deepEqual([seen('.folder-filter-now').length, filter.button.getAttribute('aria-pressed')], [0, 'false']);
});

test('A press elsewhere or Escape puts the choices away, the page not hearing the key', () => {
  const { filter, chosen, choices } = sidebarFilter();
  let heard = 0;
  window.document.body.addEventListener('keydown', () => heard++);
  filter.button.click();
  filter.choices.querySelector('.folder-filter-choice')?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.deepEqual([choices(), heard], [[], 0]);

  filter.button.click();
  assert.equal(choices().length, 3);
  window.document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  assert.deepEqual([choices(), chosen], [[], []]);
});
