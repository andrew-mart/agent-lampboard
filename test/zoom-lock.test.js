import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { lockPageZoom } from '../public/view/zoom-lock.js';

/**
 * Sends Safari's pinch gestures and touch moves of one and of two fingers to a page's text, and tells which of them the
 * page cancelled.
 * @param {import('jsdom').DOMWindow} window
 */
function cancelledOn(window) {
  const text = window.document.getElementById('text');
  assert.ok(text !== null);
  /** @param {Event} event */
  const cancelled = (event) => {
    text.dispatchEvent(event);
    return event.defaultPrevented;
  };
  /** @param {string} type */
  const gesture = (type) => cancelled(new window.Event(type, { bubbles: true, cancelable: true }));
  /** @param {number} fingers */
  const move = (fingers) => {
    const event = new window.Event('touchmove', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: Array.from({ length: fingers }, () => ({ clientX: 10, clientY: 10 })) });
    return cancelled(event);
  };
  return { gesturestart: gesture('gesturestart'), gesturechange: gesture('gesturechange'), gestureend: gesture('gestureend'), twoFingers: move(2), oneFinger: move(1) };
}

// A pinch does not zoom the page — Safari's gesture events and a move of two fingers are cancelled — while one finger
// still scrolls and swipes as before
test('lockPageZoom_Should_CancelPinchesAndTwoFingerMoves_LeavingOneFingerAlone', () => {
  const dom = new JSDOM('<!doctype html><body><p id="text">Weekly plan</p></body>');
  lockPageZoom(dom.window.document);

  assert.deepEqual(cancelledOn(dom.window), { gesturestart: true, gesturechange: true, gestureend: true, twoFingers: true, oneFinger: false });
});
