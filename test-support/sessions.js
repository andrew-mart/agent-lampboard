// The two sessions most tests of the page are about — one worked on a few minutes ago, one longer ago and in another
// folder — and one with more in it than a screen shows.
import { answer, prompt, session } from './memory-viewer.js';

export const checkout = session({
  title: 'Fix the flaky checkout test',
  cwd: '/home/ann/shop',
  minutesAgo: 5,
  said: [prompt('Why is it flaky?'), answer('It waits for a real clock.')],
});

export const icons = session({
  title: 'Draw the icons anew',
  cwd: '/home/ann/site',
  minutesAgo: 90,
  said: [prompt('Draw the icons'), answer('Which size?')],
});

export const questions = session({
  title: 'Ask and ask',
  cwd: '/home/ann/shop',
  minutesAgo: 200,
  said: Array.from({ length: 9 }, (_, at) => prompt(`Question ${at}`)),
});
