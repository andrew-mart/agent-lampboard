import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { analysisSettings } from '../public/view/meeting-analysis.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

test('A project that could not be read is not said to have no commit', async () => {
  const { window } = new JSDOM('');
  Object.assign(globalThis, { window, document: window.document });
  const viewer = createViewerByHand();
  const { element } = analysisSettings('desk');
  const choose = () => {
    const button = element.querySelector('[aria-label="Choose project"]');
    assert.ok(button instanceof window.HTMLButtonElement);
    button.click();
    return viewer.next('GET /api/meeting-project');
  };
  const said = () => [...element.querySelectorAll('[role="status"]')].map((note) => note.textContent).join('');

  const { query, fail } = choose();
  await fail();
  const outOfReach = said();
  await choose().answer(null);

  assert.deepEqual(query, { session: 'desk' });
  assert.deepEqual([outOfReach, said()], ['Could not read the project.', 'No Git commit available for this session. Use the context field instead.']);
});
