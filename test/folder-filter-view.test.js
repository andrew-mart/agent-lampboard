import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createFolderFilter } = await import('../public/view/folder-filter.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);

/** The filter in a sidebar of tabs in three folders, what is chosen recorded. @param {readonly string[]} [paths] */
function sidebarFilter(paths = ['/srv/shop', '/srv/shop/web', '/srv/blog']) {
  /** @type {string | undefined} */
  let folder;
  /** @type {(string | undefined)[]} */
  const chosen = [];
  const filter = createFolderFilter({
    paths: () => paths,
    chosen: () => folder,
    choose: (next) => {
      folder = next;
      chosen.push(next);
      filter.show({ count: 1, waiting: 1 });
    },
  }, page.overlays);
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
  assert.deepEqual([choices(), seen('.lists-narrowed').length], [[], 0], 'nothing shown before it is asked for');

  filter.button.click();
  assert.deepEqual(choices(), ['/srv/blog1', '/srv/shop2', 'web1']);
  pick('/srv/shop');

  assert.deepEqual(chosen, ['/srv/shop']);
  assert.deepEqual(choices(), [], 'the choices are put away');
  assert.match(seen('.lists-narrowed')[0]?.textContent ?? '', /shop.*1 hidden.*1 waiting/);
  assert.equal(filter.button.getAttribute('aria-pressed'), 'true');
});

test('Letting the folder go shows every tab again', () => {
  const { filter, chosen, seen, pick } = sidebarFilter();
  filter.button.click();
  pick('/srv/blog');

  const letGo = seen('.lists-show-all')[0];
  assert.ok(letGo instanceof window.HTMLElement);
  letGo.click();

  assert.deepEqual(chosen, ['/srv/blog', undefined]);
  assert.deepEqual([seen('.lists-narrowed').length, filter.button.getAttribute('aria-pressed')], [0, 'false']);
});

test('A press outside, on the button again, or Escape puts the choices away, the agent at work going on', () => {
  const { filter, chosen, choices } = sidebarFilter();
  page.press(filter.button);
  page.escape();
  assert.deepEqual([choices(), window.document.activeElement === filter.button], [[], true], 'the focus is back on the button');

  page.press(filter.button);
  assert.equal(choices().length, 3);
  page.press(filter.button);
  assert.equal(choices().length, 0);
  page.press(filter.button);
  page.press(window.document.body);
  assert.deepEqual([choices(), chosen, page.agentStopped()], [[], [], 0]);
});

// With no folder to pick there is nothing in the list to have the focus
test('Escape closes the choices when everything is in one folder', () => {
  const { filter, seen } = sidebarFilter([]);
  page.press(filter.button);
  const told = seen('.folder-filter-none').length;
  const before = page.agentStopped();

  page.escape();

  assert.deepEqual({ told, open: seen('.folder-filter-choices').length, agentStopped: page.agentStopped() - before }, { told: 1, open: 0, agentStopped: 0 });
});
