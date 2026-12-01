import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage, sessionStorage: window.sessionStorage, HTMLElement: window.HTMLElement, File: window.File, requestAnimationFrame: (/** @type {FrameRequestCallback} */ draw) => setTimeout(draw, 0) });
const { createComposer } = await import('../public/view/composer-view.js');
const { createAsideStore } = await import('../public/view/aside-store.js');

const sessionId = '3f2c9a50-1111-4222-8333-944455556666';
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/**
 * agy's box with two messages waiting in its queue and a draft in the page's box: the Edit button beside Send now
 * pressed, the viewer answering it so.
 * @param {unknown} answer — the viewer's reply to /api/queue/back
 */
async function takeBack(answer) {
  /** @type {unknown[]} */
  const asked = [];
  // the draft a box before this one kept is not this one's
  window.localStorage.clear();
  Object.assign(globalThis, {
    matchMedia: () => ({ matches: false }),
    fetch: async (/** @type {string} */ path, /** @type {RequestInit | undefined} */ init) => {
      if (path === '/api/queue/back') {
        asked.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ state: 'live', status: 'busy', pane: 'w2:p1', queued: ['Use no_proxy', 'Also save JSON'] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const composer = createComposer(sessionId, { agent: 'agy', focusBox: 'no', placeOf: () => undefined, asides: createAsideStore(), onSent: () => undefined, onDialog: () => undefined });
  window.document.body.append(composer.element);
  try {
    await settle();
    const box = composer.element.querySelector('.composer-input');
    assert.ok(box instanceof window.HTMLTextAreaElement);
    box.value = 'Keep it short';
    box.dispatchEvent(new window.Event('input', { bubbles: true }));
    const edit = composer.element.querySelector('.composer-queued li:last-child button.composer-queued-edit');
    assert.ok(edit instanceof window.HTMLButtonElement, 'no Edit beside Send now');
    edit.click();
    await settle();
    return { asked, box: box.value, said: composer.element.querySelector('.composer-status')?.textContent ?? '' };
  } finally {
    // its looks at the session stop, a failed test's too: they would keep the tests running
    composer.dispose();
    composer.element.remove();
  }
}

// What agy queued is taken back into the page's box by Edit beside Send now — to be changed there, or dropped: its words
// before what the box holds. Not taken — the box stays as it is, and says why under it
test('composer_Should_TakeAgysQueueBackIntoTheBox_ByEditBesideSendNow', async () => {
  const taken = await takeBack({ ok: true, text: 'Use no_proxy\n\nAlso save JSON' });
  const refused = await takeBack({ ok: false, error: 'box-not-empty' });

  assert.deepEqual(
    { taken, refused: { asked: refused.asked, box: refused.box, says: refused.said !== '' } },
    {
      taken: { asked: [{ session: sessionId }], box: 'Use no_proxy\n\nAlso save JSON\n\nKeep it short', said: '' },
      refused: { asked: [{ session: sessionId }], box: 'Keep it short', says: true },
    },
  );
});
