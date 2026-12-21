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
 * Two messages waiting in the agent's queue and a draft in the page's box: the Edit button beside Send now
 * pressed, the viewer answering it so.
 * @param {unknown} answer — the viewer's reply to /api/queue/back
 * @param {'codex' | 'agy'} [agent]
 * @param {'click' | 'shortcut'} [action]
 */
async function takeBack(answer, agent = 'agy', action = 'click') {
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
  const composer = createComposer(sessionId, { agent, focusBox: 'no', placeOf: () => undefined, asides: createAsideStore(), onSent: () => undefined, onDialog: () => undefined });
  window.document.body.append(composer.element);
  try {
    await settle();
    const box = composer.element.querySelector('.composer-input');
    assert.ok(box instanceof window.HTMLTextAreaElement);
    box.value = 'Keep it short';
    box.dispatchEvent(new window.Event('input', { bubbles: true }));
    const edit = composer.element.querySelector('.composer-queued li:last-child button.composer-queued-edit');
    assert.ok(edit instanceof window.HTMLButtonElement, 'no Edit beside Send now');
    assert.equal(composer.element.querySelectorAll('.composer-queued-edit').length, 1);
    if (action === 'click') edit.click();
    else {
      const shiftLeft = () => box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, cancelable: true, bubbles: true }));
      assert.equal(shiftLeft(), true, 'selection in a draft belongs to the browser');
      box.value = '';
      box.dispatchEvent(new window.Event('input', { bubbles: true }));
      assert.equal(shiftLeft(), false, 'the empty box handles Shift+Left');
      edit.click();
    }
    await settle();
    return { asked, box: box.value, said: composer.element.querySelector('.composer-status')?.textContent ?? '' };
  } finally {
    // its looks at the session stop, a failed test's too: they would keep the tests running
    composer.dispose();
    composer.element.remove();
  }
}

test('Checking an unchanged queue keeps keyboard focus on Edit and a changed queue still updates', async (t) => {
  let queued = ['First', 'Second'];
  let replies = 0;
  Object.assign(globalThis, {
    matchMedia: () => ({ matches: false }),
    fetch: async () => {
      replies++;
      return new Response(JSON.stringify({ state: 'live', status: 'busy', pane: 'w2:p1', queued }));
    },
  });
  const composer = createComposer(sessionId, { agent: 'codex', focusBox: 'no', placeOf: () => undefined, asides: createAsideStore(), onSent: () => undefined, onDialog: () => undefined });
  window.document.body.append(composer.element);
  t.after(() => { composer.dispose(); composer.element.remove(); });
  await settle();
  const edit = composer.element.querySelector('.composer-queued-edit');
  assert.ok(edit instanceof window.HTMLButtonElement);
  edit.focus();
  const before = replies;
  composer.pokeLive();
  await settle();
  assert.ok(replies > before);
  assert.equal(document.activeElement === edit, true, 'the focused Edit button was replaced');

  queued = ['Updated', 'Second'];
  composer.pokeLive();
  await settle();
  assert.equal(composer.element.querySelector('.composer-queued-text')?.textContent, 'Updated');
  queued = [];
  composer.pokeLive();
  await settle();
  assert.equal(composer.element.querySelector('.composer-queued-edit'), null);
});

test('Edit beside the last queued Codex message puts it before the current browser draft', async () => {
  const result = await takeBack({ ok: true, text: 'Also save JSON' }, 'codex');
  assert.deepEqual(result, { asked: [{ session: sessionId, shown: 'Also save JSON' }], box: 'Also save JSON\n\nKeep it short', said: '' });
});

test('A failed recall keeps the draft and points to the Codex terminal without claiming the prompt was removed', async () => {
  const result = await takeBack({ ok: false, error: 'not-taken' }, 'codex');
  assert.equal(result.box, 'Keep it short');
  assert.match(result.said, /check.*terminal/i);
});

test('Shift+Left edits only from an empty Codex box and ignores a second edit while waiting', async () => {
  const result = await takeBack({ ok: true, text: 'Also save JSON' }, 'codex', 'shortcut');
  assert.deepEqual(result, { asked: [{ session: sessionId, shown: 'Also save JSON' }], box: 'Also save JSON', said: '' });
});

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
