// The two desks that the tests of the page tell of, one for each session of sessions.js; what a page shows of the one beside
// its session; and how a viewer goes wrong at what is on them.
import { checkout, icons } from './sessions.js';

/** @typedef {Awaited<ReturnType<typeof import('./page.js').openPage>>} Page */
/** @typedef {Page['viewer']} Viewer */

export const release = {
  name: 'Release',
  folder: '/home/ann/shop',
  notes: ['Ask Ben about the clock', 'Freeze on Friday'],
  pins: ['/home/ann/shop/CHANGELOG.md'],
};
export const ideas = { name: 'Ideas', folder: '/home/ann', notes: ['A dark theme'], pins: ['/home/ann/ideas.txt'] };
/** Their files. */
export const [atRelease, atIdeas] = ['/home/ann/shop/.desks/Release.json', '/home/ann/.desks/Ideas.json'];
/** A viewer that has the two. */
export const knows = { sessions: [checkout, icons], desks: [release, ideas] };

/** What the page shows of the desk beside the session. @param {Page} page */
export const desk = (page) => ({ name: page.texts('.desk-label').join(), notes: page.texts('.note-row-name'), pins: page.texts('.pin-name') });

/**
 * The next change of the notes lost under way, as a phone loses what its page asks with the browser put away: it never
 * reaches the viewer, and neither ends nor fails.
 * @param {Viewer} viewer
 */
export const losesNextNote = (viewer) => {
  viewer.answers('POST /api/notes', undefined, { times: 1 });
  viewer.hold('POST /api/notes', { times: 1 });
};
/** The viewer fails at a request, as at a desk whose file a merge has left its marks in. @param {Viewer} viewer @param {string} request */
export const failsAt = (viewer, request) => viewer.answers(request, undefined, { status: 500 });
/** It answers again by itself. @param {Viewer} viewer @param {string} request */
export const isMendedAt = (viewer, request) => viewer.answers(request, undefined, { times: 0 });
