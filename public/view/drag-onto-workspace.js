// @ts-check
// A tab dragged onto another workspace: from the tab bar, or by its session's row in the sidebar.

/**
 * Where a tab dragged off its list may be let go: on another workspace's row in the sidebar — not on its own.
 * @param {{ elementAt: (x: number, y: number) => Element | undefined, layout: () => import('../model/herdr.js').HerdrLayout | undefined, moveToWorkspace: (tabId: string, workspaceId: string) => Promise<import('../model/herdr-commands.js').Done>, done: () => void }} parts
 *   — elementAt: what the page shows at a point; layout: herdr's, as drawn last; moveToWorkspace: resolves once the page
 *   shows the change; done: the list drawn again once it is over
 * @returns {import('./drag-order.js').Onto}
 */
export function ontoOtherWorkspace({ elementAt, layout, moveToWorkspace, done }) {
  return {
    at: (x, y) => {
      const row = elementAt(x, y)?.closest('.herdr-workspace[data-workspace]');
      return row instanceof window.HTMLElement ? row : undefined;
    },
    takes: (tabId, row) => {
      const own = layout()?.workspaces.find((workspace) => workspace.tabs.some((tab) => tab.id === tabId));
      return row.dataset.workspace === own?.id ? undefined : row.dataset.workspace;
    },
    onDrop: (tabId, workspaceId) => void moveToWorkspace(tabId, workspaceId).then(done),
  };
}
