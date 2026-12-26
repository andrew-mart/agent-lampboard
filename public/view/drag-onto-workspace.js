// @ts-check
// A tab dragged onto another workspace: from the tab bar, or by its session's row in the sidebar.
import { addressAfterMove } from '../model/herdr.js';

/**
 * Where a tab dragged off its list may be let go: on another workspace's row in the sidebar — not on its own. It goes there,
 * and on one of its terminals the page goes on to that: herdr gives the panes it moves new ids.
 * @param {object} parts
 * @param {import('../model/herdr-commands.js').CarryOut} parts.carryOut
 * @param {(target: string) => void} parts.open - goes to a page address
 * @param {() => { layout: import('../model/herdr.js').HerdrLayout, opened: import('../model/herdr.js').Opened | undefined } | undefined} parts.given -
 *   what the list was given last
 * @param {() => void} parts.done - the list drawn again once it is over
 * @returns {import('./drag-order.js').Onto}
 */
export function ontoOtherWorkspace({ carryOut, open, given, done }) {
  /** @param {string} tab @param {string} workspace */
  const move = async (tab, workspace) => {
    const outcome = await carryOut('moveTabToWorkspace', { tab, workspace });
    const next = outcome.ok ? addressAfterMove(given()?.opened, outcome.panes) : undefined;
    if (next !== undefined) open(next);
    done();
  };
  return {
    at: (x, y) => {
      const row = document.elementFromPoint(x, y)?.closest('.herdr-workspace[data-workspace]');
      return row instanceof window.HTMLElement ? row : undefined;
    },
    takes: (tabId, row) => {
      const own = given()?.layout.workspaces.find((workspace) => workspace.tabs.some((tab) => tab.id === tabId));
      return row.dataset.workspace === own?.id ? undefined : row.dataset.workspace;
    },
    onDrop: (tab, workspace) => void move(tab, workspace),
  };
}
