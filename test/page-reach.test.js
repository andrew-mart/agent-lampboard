import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout } from '../test-support/sessions.js';

// What the page does as its viewer comes back into reach

test('Opened out of reach of the viewer, a session has all the viewer keeps of it once the viewer is back', async (t) => {
  const release = { name: 'Release', folder: '/home/ann/shop', notes: ['Freeze on Friday'], pins: ['/home/ann/shop/CHANGELOG.md'] };
  const knows = { sessions: [checkout], herdr: { shop: { tests: { session: checkout } } }, desks: [release] };
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.type('Then commit');
  await page.press('Set aside for later');
  await page.press('Bookmark this message', { in: '.msg.user' });
  const kept = () => ['.desk-label', '.note-row-name', '.pin-name', '.outline-item.bookmark', '.later-text'].map((shown) => page.texts(shown).join());
  await page.viewer.leaves();
  await page.reload();
  const away = kept();

  await page.viewer.comesBack();

  assert.deepEqual(away, ['', '', '', '', '']);
  assert.deepEqual(kept(), ['Release', 'Freeze on Friday', 'CHANGELOG.md', 'Why is it flaky?', 'Then commit']);
});
