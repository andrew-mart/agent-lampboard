// @ts-check
/**
 * A session found in its pane, as the composer is told it (server/session-panes.js) — for tests of what is typed there:
 * whichever session is asked for runs there.
 * @param {Omit<import('../server/session-panes.js').SessionPlace, 'kind' | 'session'>} place
 * @returns {import('../server/composer.js').Find}
 */
export const inPane = (place) => async (session) => ({ kind: 'pane', session, ...place });
