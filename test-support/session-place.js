// @ts-check
/**
 * A session found in its pane, as the composer is told it (server/session-panes.js) — for tests of what is typed there:
 * whichever session is asked for runs there.
 * @param {Omit<import('../server/session-panes.js').SessionPlace, 'kind' | 'session' | 'pids'>} place
 * @returns {import('../server/composer.js').Find}
 */
export const inPane = (place) => async (session) => ({ kind: 'pane', session, pids: [101], ...place });

/**
 * Where a session is found, but for the processes there.
 * @param {{ panes: Pick<import('../server/pane-turns.js').PaneTurns, 'find'> }} view
 * @param {string} session
 */
export async function placeOf({ panes }, session) {
  const place = await panes.find(session);
  if (place.kind !== 'pane') return place;
  const { pids, ...rest } = place;
  return rest;
}
