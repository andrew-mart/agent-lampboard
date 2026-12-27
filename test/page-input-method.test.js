import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isEnterMeant } from '../public/view/dom.js';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

// In Japanese or Chinese a word is chosen among several as it is written, and Enter chooses it: the page hears of that Enter, too. What Enter does
// in a field is for the next one

// As the browsers tell of each. In Safari the word is over by the time the key comes; a phone's keyboard has every word composed, and the last one open
// still as its Enter is pressed. Held down, the key is pressed again by the browser, an input method taking the first alone
test('Enter is meant but for the one that an input method takes, and the rest of one held down', () => {
  const once = { repeat: false };
  const pressed = {
    Enter: { ...once, keyCode: 13, isComposing: false },
    "a phone's Enter": { ...once, keyCode: 13, isComposing: true },
    'one that ends a word': { ...once, keyCode: 229, isComposing: true },
    'one that ends a word in Safari': { ...once, keyCode: 229, isComposing: false },
    'the rest of one held down': { repeat: true, keyCode: 13, isComposing: false },
  };

  const meant = Object.entries(pressed).filter(([, event]) => isEnterMeant({ key: 'Enter', ...event })).map(([name]) => name);

  assert.deepEqual(meant, ['Enter', "a phone's Enter"]);
});

/** @typedef {Awaited<ReturnType<typeof openPage>>} Page */

const herdr = { shop: { tests: { session: checkout } }, site: { icons: { session: icons } } };
const release = { name: 'Release', folder: '/home/ann/shop', notes: ['Freeze on Friday'], pins: ['/home/ann/shop/CHANGELOG.md'] };
const knows = { sessions: [checkout, icons], herdr, desks: [release], files: { '/home/ann/shop/README.md': 'A shop.' } };
const colour = { id: 'colour', lines: ['Which colour?'], options: [{ label: 'Type something', current: true, takesWords: true }], ways: [] };

/** The page with something of the viewer's told otherwise. @param {Page} page @param {string} request @param {object} answer */
const told = async (page, request, answer) => {
  page.viewer.answers(request, answer);
  await page.reload();
};
/** @type {Record<string, { to: (page: Page) => Promise<void>, asks: string, writes?: string }>} — to: into the field; asks: the viewer, once Enter is meant */
const fields = {
  'the prompt box': { to: (page) => page.press('Prompt for Claude'), asks: 'POST /api/send' },
  "an answer of one's own": {
    async to(page) {
      await told(page, 'GET /api/live', { state: 'live', status: 'busy', pane: 'w1:p1', queued: [], dialog: colour });
      await page.press('An answer of your own');
    },
    asks: 'POST /api/dialog',
  },
  'the name of a tab': { to: (page) => page.key('F2'), asks: 'POST /api/herdr/renameTab' },
  'the name of a new tab': { to: (page) => page.key('Alt+T'), asks: 'POST /api/herdr/createTab' },
  'the folder of a new tab': {
    async to(page) {
      await page.key('Alt+T');
      await page.press("Opens in the open tab's folder, /home/ann/shop: another from here");
    },
    asks: 'POST /api/herdr/createTab',
  },
  'the folder of a new workspace': { to: (page) => page.press('New workspace'), asks: 'POST /api/herdr/createWorkspace' },
  'the name of a new group': {
    async to(page) {
      await page.press('shop', { in: '.herdr-workspaces' });
      await page.press('Put this workspace in a group');
    },
    asks: 'POST /api/herdr/groupWorkspace',
  },
  'the name of a new desk': {
    async to(page) {
      await page.press('Release');
      await page.press('Name of a new desk');
    },
    asks: 'POST /api/desk',
  },
  'the folder a desk moves to': {
    async to(page) {
      page.viewer.answers('POST /api/desk', { ok: false, error: 'exists' });
      await page.press('Release');
      await page.press('Folder to move this desk to');
    },
    asks: 'POST /api/desk',
  },
  'the path of a file to pin': { to: (page) => page.press('Pin a file or folder by its path'), writes: 'README.md', asks: 'POST /api/pins' },
  'the name of a file pinned': { to: (page) => page.press('Name CHANGELOG.md in the list'), asks: 'POST /api/pins' },
  'the name of a note': {
    async to(page) {
      await page.press('Freeze on Friday');
      await page.press('Name — its first line names the note if none');
    },
    asks: 'POST /api/notes',
  },
  'the file a note is saved to': {
    async to(page) {
      await page.press('Freeze on Friday');
      await page.press('Save the note to a file');
    },
    asks: 'POST /api/file/create',
  },
  'the path of a file to open': {
    async to(page) {
      await told(page, 'GET /api/machine', { instance: '6f1c2a3b-0000-4000-8000-000000000000', port: 80, editor: false, browse: ['/home/ann'], computers: [] });
      await page.press('Open a file or folder by its path');
    },
    asks: 'GET /api/browse',
  },
  'the search of a project': {
    async to(page) {
      await page.press("The project's files");
      await page.press('Search the project');
    },
    asks: 'GET /api/search',
  },
};

for (const [field, { to, asks, writes = '家' }] of Object.entries(fields)) {
  test(`Enter that ends a composed word does nothing yet in ${field}`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    await to(page);
    await page.type(writes);
    const [name, before] = [page.cursor(), page.viewer.asked(asks).length];

    await page.endWord();
    const ended = [page.viewer.asked(asks).length - before, page.cursor()];
    await page.key('Enter');

    assert.deepEqual(ended, [0, name]);
    assert.ok(page.viewer.asked(asks).length > before, `nothing asked for by ${asks}`);
  });
}
