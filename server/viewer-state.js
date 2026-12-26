// @ts-check
// What the viewer keeps over its restarts, the same for every device. Each thing has a file of its own in the viewer's state
// folder, ~/.agent-lampboard.
import { join } from 'node:path';
import { createAgyCompactFile } from './agy-compact.js';
import { createBookmarkFile } from './bookmarks.js';
import { createCheckFile } from './checks.js';
import { createHiddenPanes } from './hidden-panes.js';
import { createHiddenWorkspaces } from './hidden-workspaces.js';
import { createKeptFile } from './kept.js';
import { createLaterFile } from './later.js';
import { createPhrasesFile } from './phrases.js';
import { createPinsFile } from './pins.js';
import { createRecentIconsFile } from './recent-icons.js';
import { createSeenFile } from './seen.js';
import { createSessionHistory } from './session-history.js';
import { createUnlitTabs } from './unlit-tabs.js';
import { createWorkspaceGroups } from './workspace-groups.js';
import { createWorkspaceIcons } from './workspace-icons.js';

/** @typedef {ReturnType<typeof openViewerState>} ViewerState */

/** @param {string} folder */
export function openViewerState(folder) {
  /** @param {string} name */
  const at = (name) => join(folder, name);
  return {
    bookmarks: createBookmarkFile(at('bookmarks.json')),
    checks: createCheckFile(at('checks.json')),
    later: createLaterFile(at('later.json')),
    pins: createPinsFile(at('pins.json')),
    seen: createSeenFile(at('seen.json'), { limit: 500 }),
    kept: createKeptFile(at('kept.json'), { limit: 200 }),
    phrases: createPhrasesFile(at('phrases.json')),
    agyCompact: createAgyCompactFile(at('agy-compact.json')),
    history: createSessionHistory(at('workspaces.json'), { startsOver: true }),
    hiddenPanes: createHiddenPanes(at('hidden-panes.json')),
    hiddenWorkspaces: createHiddenWorkspaces(at('hidden-workspaces.json')),
    unlitTabs: createUnlitTabs(at('unlit-tabs.json')),
    workspaceGroups: createWorkspaceGroups(at('workspace-groups.json')),
    workspaceIcons: createWorkspaceIcons(at('workspace-icons.json'), { random: Math.random, startsOver: false }),
    recentIcons: createRecentIconsFile(at('recent-icons.json')),
  };
}
