import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage, sessionStorage: window.sessionStorage, HTMLElement: window.HTMLElement, File: window.File, Blob: window.Blob });
const { createComposer } = await import('../public/view/composer-view.js');
const { createAsideStore } = await import('../public/view/aside-store.js');
const { createAttachmentStore } = await import('../public/view/attachment-store.js');
const { createSendingStore } = await import('../public/view/sending-store.js');

const sessionId = '3f2c9a50-1111-4222-8333-944455556666';
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/**
 * What a box shows: its words, how many images it holds, its send button, and what it says under it.
 * @param {{ element: HTMLElement }} composer
 */
function shownIn(composer) {
  const box = composer.element.querySelector('.composer-input');
  const status = composer.element.querySelector('.composer-status');
  assert.ok(box instanceof window.HTMLTextAreaElement && status instanceof window.HTMLElement);
  return {
    box: box.value,
    images: composer.element.querySelectorAll('.composer-attachments .attachment').length,
    button: composer.element.querySelector('.composer-send')?.getAttribute('data-state') ?? 'arrow',
    says: status.textContent === '' ? 'nothing' : status.dataset.tone,
  };
}

/**
 * A prompt and its image sent from the box, another session looked at while the viewer's answer is held back — the box
 * let go of — and this one opened again before it comes, and once more after: what the box made again shows meanwhile
 * and once told, what its feed was told was sent, and what the box made after shows.
 * @param {unknown} answer — the viewer's reply to the send
 */
async function madeAgainWhileSending(answer) {
  /** @type {(() => void) | undefined} */
  let release;
  const held = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  Object.assign(globalThis, {
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (/** @type {() => void} */ callback) => setTimeout(callback, 0),
    fetch: async (/** @type {string} */ path) => {
      if (path === '/api/send') await held;
      const body = path === '/api/send' ? answer : { state: 'live', status: 'idle', pane: 'w1:p1' };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  localStorage.clear();
  const attached = createAttachmentStore();
  attached.set(sessionId, [{ mediaType: 'image/png', blob: new window.Blob(['png bytes'], { type: 'image/png' }), uploaded: 'shot-1.png', partial: undefined }]);
  const onTheWay = createSendingStore();
  /** @type {string[]} */
  const sent = [];
  const make = () => {
    const composer = createComposer(sessionId, { agent: 'claude', focusBox: 'no', placeOf: () => undefined, asides: createAsideStore(), attached, onTheWay, onSent: (text) => sent.push(text), onDialog: () => undefined });
    window.document.body.append(composer.element);
    return composer;
  };
  const first = make();
  await settle();
  const box = first.element.querySelector('.composer-input');
  assert.ok(box instanceof window.HTMLTextAreaElement);
  box.value = 'Check the limits';
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await settle();
  first.dispose();
  first.element.remove();
  const again = make();
  await settle();
  const meanwhile = shownIn(again);
  release?.();
  await settle();
  const told = shownIn(again);
  again.dispose();
  again.element.remove();
  const last = make();
  await settle();
  const after = shownIn(last);
  last.dispose();
  last.element.remove();
  return { meanwhile, told, sent, after: { box: after.box, images: after.images } };
}

// Another session looked at while the box's prompt goes, and this one opened again before the terminal took it: the box
// made again starts without the prompt and its images — the terminal has them; not taken, they come back to the box
test('composer_Should_LeaveOutThePromptGoing_WhenMadeAgainWhileItGoes', async () => {
  const taken = await madeAgainWhileSending({ ok: true, pane: 'w1:p1' });
  const refused = await madeAgainWhileSending({ ok: false, error: 'send-failed' });

  assert.deepEqual(
    { takenMeanwhile: { box: taken.meanwhile.box, images: taken.meanwhile.images }, takenAfter: taken.after, refusedAfter: refused.after },
    { takenMeanwhile: { box: '', images: 0 }, takenAfter: { box: '', images: 0 }, refusedAfter: { box: 'Check the limits', images: 1 } },
  );
});

// The box made again while its prompt goes shows it going, as the box that sent it would: taken, a tick and the feed
// told; not taken, the prompt and its image back in it, and why under it
test('composer_Should_TellTheBoxMadeAgainHowThePromptWent', async () => {
  const taken = await madeAgainWhileSending({ ok: true, pane: 'w1:p1' });
  const refused = await madeAgainWhileSending({ ok: false, error: 'send-failed' });

  assert.deepEqual(
    { takenMeanwhile: taken.meanwhile.button, takenTold: taken.told, takenSent: taken.sent, refusedTold: refused.told, refusedSent: refused.sent },
    {
      takenMeanwhile: 'sending',
      takenTold: { box: '', images: 0, button: 'sent', says: 'nothing' },
      takenSent: ['Check the limits'],
      refusedTold: { box: 'Check the limits', images: 1, button: 'arrow', says: 'error' },
      refusedSent: [],
    },
  );
});
