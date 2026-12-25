import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createGroupFilter } = await import('../public/view/group-filter.js');

/**
 * The bar over the lists with a choice of groups made, what is chosen on it kept.
 * @param {import('../public/model/group-filter.js').GroupsShown} chosen
 */
function barOf(chosen) {
  let shown = chosen;
  const filter = createGroupFilter({
    choose: (next) => {
      shown = next;
      filter.show(shown, { count: 5, waiting: 2 });
    },
  });
  filter.show(shown, { count: 5, waiting: 2 });
  /** @param {string} selector */
  const press = (selector) => {
    const button = filter.now.querySelector(selector);
    assert.ok(button instanceof window.HTMLButtonElement, selector);
    button.click();
  };
  const hidden = () => [...filter.now.querySelectorAll('.group-filter-hidden')].map((one) => one.textContent);
  return { now: filter.now, press, hidden, shown: () => shown };
}

test('The group shown alone is named over the lists with how much is left out, until it is let go', () => {
  const { now, press, shown } = barOf({ kind: 'only', group: 'Work' });
  assert.match(now.textContent ?? '', /^Work.*5 hidden.*2 waiting$/);

  press('.lists-show-all');
  assert.deepEqual([shown(), now.hidden], [{ kind: 'all' }, true]);
});

test('Each hidden group is named over the lists and shown again by its name, or all of them at once', () => {
  const { now, press, hidden, shown } = barOf({ kind: 'without', groups: ['Home', undefined, 'Work'] });
  assert.deepEqual([now.hidden, hidden()], [false, ['Home', 'No group', 'Work']]);

  press('.group-filter-hidden');
  assert.deepEqual([hidden(), shown()], [['No group', 'Work'], { kind: 'without', groups: [undefined, 'Work'] }]);

  press('.lists-show-all');
  assert.deepEqual([shown(), now.hidden], [{ kind: 'all' }, true]);
});
