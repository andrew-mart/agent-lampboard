import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { waitingBubble } = await import('../public/view/waiting-bubble.js');

// A prompt waiting in Claude Code's queue says so, and has icons on its left — no words: one takes the queue back into
// the page's box, to be changed or dropped there (↑ in the terminal), one sends the queue now (Claude Code's Ctrl+Enter);
// where nothing can be done (a subagent's feed) it has none
test('waitingBubble_Should_OfferToTakeQueueBack_AndToSendItNow_WhereItCanBe', () => {
  /** @type {string[]} */
  const done = [];
  const actionable = waitingBubble('Also check the logs', { sendNow: () => done.push('send now'), takeBack: () => done.push('take back') });
  const readOnly = waitingBubble('', undefined);
  const buttons = [...actionable.querySelectorAll(':scope > button')];
  assert.ok(buttons.every((button) => button instanceof window.HTMLButtonElement));

  for (const button of buttons) if (button instanceof window.HTMLButtonElement) button.click();

  assert.deepEqual(
    {
      text: actionable.querySelector('.bubble-text')?.textContent,
      images: readOnly.querySelector('.bubble-text')?.textContent,
      done,
      buttons: buttons.map((button) => ({ words: button.textContent, label: button.getAttribute('aria-label') })),
      beside: buttons.at(-1)?.nextElementSibling?.className,
      readOnlyButtons: readOnly.querySelectorAll('button').length,
    },
    {
      text: 'Also check the logs',
      images: 'Images',
      done: ['take back', 'send now'],
      buttons: [
        { words: '', label: 'Back into the box' },
        { words: '', label: 'Send now' },
      ],
      beside: 'bubble',
      readOnlyButtons: 0,
    },
  );
});
