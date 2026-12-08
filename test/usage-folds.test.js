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

// A click on a meter — its line too — draws the lines of its window flat, without gradients, on every agent's row; a
// second folds them to their percent, a third brings them back as they were; Enter on a meter does as a click. The
// browser keeps the choice: the page opened again shows it; a choice kept before — the windows folded, a list — folds
// them still, and what is kept that is no choice changes nothing
test('foldUsageMeters_Should_TurnWindowsLinesFlatThenFoldedThenBack_AndKeepTheChoice', () => {
  /** @type {string | undefined} */
  let stored;
  const kept = { read: () => stored, write: (/** @type {string} */ value) => void (stored = value) };
  const rows = usageRows();
  foldUsageMeters(rows, kept);
  /** @param {HTMLElement} shown */
  const look = (shown) => `flat: ${shown.dataset.flat ?? ''}, folded: ${shown.dataset.folded ?? ''}`;

  const atStart = look(rows);
  meterOf(rows, '5h').querySelector('.usage-line')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const fiveHoursFlat = look(rows);
  meterOf(rows, '7d', 1).dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const bothFlat = look(rows);
  meterOf(rows, '5h', 1).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const fiveHoursFolded = look(rows);
  meterOf(rows, '5h').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const fiveHoursBack = look(rows);
  const reopened = usageRows();
  foldUsageMeters(reopened, kept);
  const before = usageRows();
  foldUsageMeters(before, { read: () => '["5h"]', write: () => undefined });
  const spoiled = usageRows();
  foldUsageMeters(spoiled, { read: () => '{"5h": true}', write: () => undefined });

  assert.deepEqual(
    { atStart, fiveHoursFlat, bothFlat, fiveHoursFolded, fiveHoursBack, reopened: look(reopened), before: look(before), spoiled: look(spoiled) },
    {
      atStart: 'flat: , folded: ',
      fiveHoursFlat: 'flat: 5h, folded: ',
      bothFlat: 'flat: 5h 7d, folded: ',
      fiveHoursFolded: 'flat: 7d, folded: 5h',
      fiveHoursBack: 'flat: 7d, folded: ',
      reopened: 'flat: 7d, folded: ',
      before: 'flat: , folded: 5h',
      spoiled: 'flat: , folded: ',
    },
  );
});
