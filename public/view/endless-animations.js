// @ts-check
// The animations that never end — a lamp blinking, the mark of an agent at work turning — change twenty times a second, all at the
// same moments, and not in every frame of the screen. With each frame drawn anew Chrome has none to spare: once one came late, it
// showed every next one a frame behind, for as long as any lamp was lit. Whatever the reader did, text selected or a letter typed,
// was seen that much later, and each frame drawn for it had the page work out the style of every lamp again.

/** Three frames of a screen that has sixty a second: one drawn, two to spare. A lamp still seems to fade, not to go in steps. */
const stepMs = 50;

/** @param {Pick<Window, 'document' | 'navigator'>} page */
export function stepEndlessAnimations({ document, navigator }) {
  // only Chrome and its kin have this. Safari draws a smooth animation apart from the page, and one in steps in the page's own thread
  if (!('userAgentData' in navigator)) return;
  document.addEventListener('animationstart', ({ animation }) => {
    if (animation) step(animation);
  });
}

/** @param {Animation} animation */
function step(animation) {
  const { effect, startTime } = animation;
  if (effect === null || typeof startTime !== 'number') return;
  const { iterations, duration, delay = 0 } = effect.getTiming();
  if (iterations !== Infinity || typeof duration !== 'number') return;
  effect.updateTiming({ easing: `steps(${Math.round(duration / stepMs)})` });
  // whenever it started, its steps fall in with those of the others
  animation.startTime = startTime - ((startTime + delay) % stepMs);
}
