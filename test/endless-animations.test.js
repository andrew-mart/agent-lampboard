import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { stepEndlessAnimations } from '../public/view/endless-animations.js';

/**
 * An animation of the styles as the browser has it under way.
 * @param {{ startTime: number, duration: number, delay?: number, iterations?: number }} how — in ms, by the page's clock
 */
function animation({ startTime, duration, delay = 0, iterations = Infinity }) {
  let timing = { duration, delay, iterations, easing: 'linear' };
  return {
    startTime,
    effect: {
      getTiming: () => timing,
      updateTiming: (/** @type {Partial<typeof timing>} */ change) => {
        timing = { ...timing, ...change };
      },
    },
  };
}

/**
 * The moments within two hundred ms at which an animation changes, by its steps; none told of one that goes on smoothly.
 * @param {ReturnType<typeof animation>} one
 */
function changesOf({ startTime, effect }) {
  const { duration, delay, easing } = effect.getTiming();
  const steps = Number(/^steps\((\d+)\)$/.exec(easing)?.[1]);
  if (Number.isNaN(steps)) return 'smoothly';
  const length = duration / steps;
  const begins = startTime + delay;
  const first = Math.ceil((10_000 - begins) / length);
  return [0, 1, 2, 3].map((step) => begins + (first + step) * length);
}

/**
 * Animations begin on a page, which its browser tells of one by one.
 * @param {readonly ReturnType<typeof animation>[]} animations
 * @param {'Chrome' | 'Safari'} [browser]
 */
function begin(animations, browser = 'Chrome') {
  const { window } = new JSDOM('<!doctype html><body></body>');
  if (browser === 'Chrome') Object.defineProperty(window.navigator, 'userAgentData', { value: {} });
  stepEndlessAnimations(window);
  for (const one of animations) window.document.body.dispatchEvent(Object.assign(new window.Event('animationstart', { bubbles: true }), { animation: one }));
}

// Lamps lit at different moments, each blinking at its own pace, change together twenty times a second: the frames of the screen
// between are left free, and what the reader selects or types is not drawn a frame late
test('Lamps change together, twenty times a second, whenever each was lit', () => {
  const lamp = animation({ startTime: 1013, duration: 1200 });
  const waver = animation({ startTime: 1021.4, duration: 2600, delay: -1230 });
  begin([lamp, waver]);

  assert.deepEqual([changesOf(lamp), changesOf(waver)], [
    [10_000, 10_050, 10_100, 10_150],
    [10_000, 10_050, 10_100, 10_150],
  ]);
});

// A message flashing once it is gone to, a panel sliding up: over in a moment, it moves in every frame of the screen
test('What comes to an end moves smoothly', () => {
  const flash = animation({ startTime: 1013, duration: 1600, iterations: 1 });
  begin([flash]);

  assert.deepEqual({ changes: changesOf(flash), startTime: flash.startTime }, { changes: 'smoothly', startTime: 1013 });
});

// Safari draws a lamp apart from the page as long as it changes smoothly, and in the page's own thread once it changes in steps
test('In Safari lamps go on as they did', () => {
  const lamp = animation({ startTime: 1013, duration: 1200 });
  begin([lamp], 'Safari');

  assert.equal(changesOf(lamp), 'smoothly');
});
