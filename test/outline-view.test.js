import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
// jsdom lays nothing out: the current prompt is scrolled into view in the list
window.HTMLElement.prototype.scrollIntoView = () => undefined;
const { createOutline } = await import('../public/view/outline-view.js');

const at = '2026-11-27T09:00:00.000Z';
/** @param {string} id @param {string} label @returns {import('../public/model/bookmarks.js').Bookmark} */
const prompt = (id, label) => ({ id, kind: 'prompt', label, at });

// The prompts of the entries a long session's feed opened without are listed too, over those loaded — numbered from
// the first prompt of the session; the one being read is still the loaded one the feed is at, and a click on an
// earlier one goes to it
test('outline_Should_ListEarlierPromptsOverThoseLoaded_NumberedFromFirst', () => {
  const element = window.document.createElement('div');
  /** @type {string[]} */
  const jumped = [];
  const outline = createOutline({ element, onJump: (id) => jumped.push(id), onRemove: () => undefined });
  outline.addPrompt(prompt('p3', 'Third question'));
  outline.addPrompt(prompt('p4', 'Fourth question'));

  outline.setEarlierPrompts([prompt('p1', 'First question'), prompt('p2', 'Second question')]);
  outline.setCurrent(0);
  const items = [...element.querySelectorAll('.outline-item.prompt')];
  items[0]?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    {
      listed: items.map((item) => [item.querySelector('.outline-number')?.textContent, item.querySelector('.outline-label')?.textContent]),
      count: element.querySelectorAll('.outline-count')[1]?.textContent,
      current: element.querySelector('.outline-item.prompt.current .outline-label')?.textContent,
      jumped,
    },
    {
      listed: [
        ['1', 'First question'],
        ['2', 'Second question'],
        ['3', 'Third question'],
        ['4', 'Fourth question'],
      ],
      count: '4',
      current: 'Third question',
      jumped: ['p1'],
    },
  );
});
