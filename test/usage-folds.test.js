import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
const { foldUsageMeters } = await import('../public/view/usage-folds.js');

/** The usage rows as the page draws them: an agent's row each, a meter for the 5 hours and one for the week. */
function usageRows() {
  const rows = window.document.createElement('span');
  for (let agent = 0; agent < 2; agent++) {
    const row = window.document.createElement('span');
    for (const name of ['5h', '7d']) {
      const meter = window.document.createElement('span');
      meter.className = 'usage-meter';
      meter.dataset.window = name;
      const line = window.document.createElement('span');
      line.className = 'usage-line';
      meter.append(line);
      row.append(meter);
    }
    rows.append(row);
  }
  window.document.body.append(rows);
  return rows;
}

/** @param {HTMLElement} rows @param {string} name @param {number} [agent] */
const meterOf = (rows, name, agent = 0) => {
  const meter = rows.children[agent]?.querySelector(`.usage-meter[data-window="${name}"]`);
  assert.ok(meter instanceof window.HTMLElement);
  return meter;
};

// A click on a meter — its line too — folds the lines of its window to their percent, on every agent's row; another
// unfolds them; Enter on a meter does as a click. The browser keeps the choice: the page opened again shows it, and
// what is kept that is no choice folds nothing
test('foldUsageMeters_Should_FoldWindowsLinesOnClick_AndKeepTheChoice', () => {
  /** @type {string | undefined} */
  let stored;
  const kept = { read: () => stored, write: (/** @type {string} */ value) => void (stored = value) };
  const rows = usageRows();
  foldUsageMeters(rows, kept);
  const folded = () => rows.dataset.folded;

  const atStart = folded();
  meterOf(rows, '5h').querySelector('.usage-line')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const fiveHours = folded();
  meterOf(rows, '7d', 1).dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const both = folded();
  meterOf(rows, '5h', 1).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const weekAlone = folded();
  const keptThen = stored;
  const reopened = usageRows();
  foldUsageMeters(reopened, kept);
  const spoiled = usageRows();
  foldUsageMeters(spoiled, { read: () => '{"5h": true}', write: () => undefined });

  assert.deepEqual(
    { atStart, fiveHours, both, weekAlone, keptThen, reopened: reopened.dataset.folded, spoiled: spoiled.dataset.folded },
    { atStart: '', fiveHours: '5h', both: '5h 7d', weekAlone: '7d', keptThen: '["7d"]', reopened: '7d', spoiled: '' },
  );
});
