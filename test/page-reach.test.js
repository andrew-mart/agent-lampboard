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

/** What the page says of changes not saved. @param {Awaited<ReturnType<typeof openPage>>} page */
const unsaved = (page) => page.texts('.unsaved-notice');
const release = { name: 'Release', folder: '/home/ann/shop', notes: ['Freeze on Friday'], pins: ['/home/ann/shop/CHANGELOG.md'] };
const atDesk = { sessions: [checkout], desks: [release] };

test('What is changed out of reach of the viewer is said not to be saved yet, until all of it is', async (t) => {
  const page = await openPage(t, atDesk, { at: `#/${checkout.id}` });
  await page.press('Write a note');
  const inReach = unsaved(page);

  await page.viewer.leaves();
  await page.press('Unpin CHANGELOG.md');
  await page.press('Bookmark this message', { in: '.msg.user' });
  const away = unsaved(page);
  await page.viewer.comesBack();

  assert.deepEqual([inReach, away, unsaved(page)], [[], ['Not saved yet: the viewer does not answer'], []]);
});

test('A change the viewer refuses goes from the page, which says so, and why, until that is closed', async (t) => {
  const page = await openPage(t, atDesk, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/notes', undefined, { status: 413, times: 1 });

  await page.press('Write a note');
  const said = [unsaved(page), page.texts('.note-row-name')];
  await page.press('Unpin CHANGELOG.md');
  const saidStill = unsaved(page);
  await page.press('Close the notice');

  assert.deepEqual(said, [['Not saved: Refused'], ['Freeze on Friday']]);
  assert.deepEqual([saidStill, unsaved(page)], [['Not saved: Refused'], []]);
});

test('A path pinned out of reach of the viewer that has nothing there is said not to be, wherever its reader is by then', async (t) => {
  const page = await openPage(t, atDesk, { at: `#/${checkout.id}` });
  await page.viewer.leaves();
  await page.press('Pin a file or folder by its path');
  await page.type('todo.txt');
  await page.press('To this session');
  const pinned = page.texts('.pin-name');
  await page.press('Pin nothing');

  await page.viewer.comesBack();

  assert.deepEqual([pinned, page.texts('.pin-name')], [['todo.txt', 'CHANGELOG.md'], ['CHANGELOG.md']]);
  assert.deepEqual(unsaved(page), ['Not saved: Nothing there: no file or folder.']);
});
