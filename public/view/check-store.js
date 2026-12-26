// @ts-check
// The green checks on a session's messages, kept by the viewer (~/.agent-lampboard/checks.json).
import { changeChecks, parseChecks } from '../model/checks.js';
import { createViewerStore } from './viewer-store.js';

/**
 * @typedef {object} CheckStore
 * @property {(id: string) => boolean} has — whether a message is checked, by its id
 * @property {(id: string) => void} toggle
 * @property {(listener: () => void) => () => void} onChange — called each time they change, until the function given back is
 *   called
 * @property {() => void} dispose
 */

/**
 * @param {string} sessionId
 * @returns {CheckStore}
 */
export function createCheckStore(sessionId) {
  const checks = createViewerStore({ address: '/api/checks', session: sessionId, parse: parseChecks, apply: changeChecks });
  /** @param {string} id */
  const has = (id) => checks.now().includes(id);
  return {
    has,
    toggle: (id) => void checks.change({ action: has(id) ? 'uncheck' : 'check', id }),
    onChange: checks.onChange,
    dispose: checks.dispose,
  };
}
