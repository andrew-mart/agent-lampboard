// @ts-check
// The icons put on tabs and workspaces last, the latest first (public/model/recent-icons.js). The viewer keeps them, so
// every device has the same ones at hand: one picked on the phone comes first on the computer too.
import { parseIcon } from '../public/model/icon-choice.js';
import { withIconUsed } from '../public/model/recent-icons.js';
import { createStateFile } from './state-file.js';

/**
 * @param {string} file
 * @param {{ startsOver: boolean }} kind — is told in state-file.js
 */
export function createRecentIconsFile(file, { startsOver }) {
  const icons = createStateFile(file, { what: 'icons used last', empty: [], parse: iconsIn, startsOver });
  return {
    /** Tells the icons, the latest first. */
    all: icons.tryRead,
    /**
     * Notes an icon that was put on a tab or a workspace just now. It is there already, so a failure here is not told.
     * @param {string} icon
     */
    async use(icon) {
      await icons.tryChange((recent) => withIconUsed(recent, icon));
    },
  };
}

/**
 * Finds the icons in the file's JSON. What is no icon is left out.
 * @param {unknown} json
 * @returns {readonly string[] | undefined}
 */
function iconsIn(json) {
  return Array.isArray(json) ? json.filter((icon) => typeof icon === 'string' && parseIcon(icon) !== undefined) : undefined;
}
