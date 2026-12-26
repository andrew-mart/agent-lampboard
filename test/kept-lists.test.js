import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecord } from '../public/model/narrow.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

// the stores listen for the window's focus; nothing else of a page is needed
Object.assign(globalThis, { window: new EventTarget() });
const { createBookmarkStore } = await import('../public/view/bookmark-store.js');
const { createCheckStore } = await import('../public/view/check-store.js');
const { createLaterStore } = await import('../public/view/later-store.js');

/**
 * The lists the viewer keeps of a session, by their addresses: each opened, the names of what is in it told each time it
 * shows, and something put into it by a name.
 * @type {Record<string, (shows: (names: string[]) => void) => { put: (name: string) => void }>}
 */
const lists = {
  '/api/bookmarks'(shows) {
    const store = createBookmarkStore('s1');
    store.onChange(() => shows(store.list().map(({ id }) => id)));
    return { put: (name) => store.toggle({ id: name, kind: 'answer', label: name, at: '2026-10-27T10:00:00.000Z' }) };
  },
  '/api/checks'(shows) {
    const store = createCheckStore('s1');
    store.onChange(() => shows(['A', 'B'].filter(store.has)));
    return { put: store.toggle };
  },
  '/api/later'(shows) {
    // two of one moment stand in any order
    const store = createLaterStore('s1', (prompts) => shows(prompts.map(({ text }) => text).toSorted()));
    return { put: store.add };
  },
};

/** What a change puts into its list, as the viewer tells it from then on. @param {unknown} change */
const itemOf = (change) => (isRecord(change) ? (change.bookmark ?? change.prompt ?? change.id) : undefined);

for (const [address, open] of Object.entries(lists)) {
  test(`What is put into the list at ${address} before it has come stays in it as it comes`, async () => {
    const viewer = createViewerByHand();
    /** @type {string[][]} */
    const shown = [];
    const list = open((names) => void shown.push(names));

    list.put('A');
    await viewer.next(`GET ${address}`).answer([]);

    assert.deepEqual(shown, [['A']]);
  });

  test(`Of two things put into the list at ${address} in a row neither goes as the first is answered`, async () => {
    const viewer = createViewerByHand();
    /** @type {string[][]} */
    const shown = [];
    const list = open((names) => void shown.push(names));

    list.put('A');
    list.put('B');
    const [first, second] = [viewer.next(`POST ${address}`), viewer.next(`POST ${address}`)];
    const [a, b] = [itemOf(first.body.change), itemOf(second.body.change)];
    await first.answer([a]);
    await second.answer([a, b]);

    assert.deepEqual(shown, [['A'], ['A', 'B'], ['A', 'B']]);
  });
}
