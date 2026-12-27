// @ts-check
// A herdr tab's name: as the page shows it, and as its user types it, by the same rules in the sidebar and over the session.
// herdr holds it in one piece, the tab's label: its icon ahead, an emoji; then the id of the session running in it, where its
// user put that there; then the words.
import { onOneLine } from './herdr.js';
import { splitTabIcon } from './tab-icon.js';

/**
 * @typedef {import('./herdr.js').HerdrWorkspace} HerdrWorkspace
 * @typedef {import('./herdr.js').HerdrTab} HerdrTab
 */

/**
 * A tab's name taken apart, to be typed.
 * @typedef {object} NameParts
 * @property {string | undefined} icon — none: the emoji ahead of the words, if one is typed there
 * @property {boolean} hasId — whether its session's id goes ahead of the words
 * @property {string} words
 */

/** How many characters of a session's id name its tab, as its id's first part does: b0b4221e. */
const idShown = 8;

/**
 * A tab as the page names it: by the name it was given; one nobody named by the session running in it, its id's first
 * characters, which tell it apart where a number does not; with none running there, by its number.
 * @param {HerdrWorkspace} workspace
 * @param {HerdrTab} tab
 * @returns {string}
 */
export function tabName(workspace, tab) {
  const given = givenName(workspace, tab);
  return given === '' ? (sessionIn(tab) ?? tab.label) : given;
}

/**
 * A tab being named: the parts of the name it has, to type over, and what they make once typed.
 * @param {HerdrWorkspace} workspace
 * @param {HerdrTab} tab
 */
export function tabNaming(workspace, tab) {
  const id = sessionIn(tab);
  const now = partsOf(givenName(workspace, tab), id);
  /** @param {NameParts} parts */
  const labelOf = ({ icon, hasId, words }) => {
    const named = icon === undefined ? splitTabIcon(words.trim()) : { icon, name: words };
    return onOneLine([named.icon, hasId ? id : undefined, named.name].filter((part) => part !== undefined).join(' '));
  };
  return {
    /** What may go ahead of the words: the first characters of its session's id; none while no session runs in it. */
    id,
    now,
    /**
     * The label herdr is to give it.
     * @param {NameParts} typed
     * @returns {string | undefined} — none: nothing is left of its name, or it is as it was, however it is spaced
     */
    labelFor(typed) {
      const label = labelOf(typed);
      return label === '' || label === labelOf(now) ? undefined : label;
    },
  };
}

/**
 * The name a tab was given, empty for a tab nobody named: herdr names that one by its place among its workspace's tabs, anew
 * as it is moved, while the number it was opened with stays.
 * @param {HerdrWorkspace} workspace
 * @param {HerdrTab} tab
 */
function givenName(workspace, tab) {
  return tab.label === String(workspace.tabs.findIndex((one) => one.id === tab.id) + 1) ? '' : tab.label;
}

/** @param {HerdrTab} tab @returns {string | undefined} — the first characters of the id of the session running in it */
function sessionIn(tab) {
  return tab.panes.find((pane) => pane.session !== undefined)?.session?.slice(0, idShown);
}

/**
 * @param {string} name
 * @param {string | undefined} id — its session's, told from the words as a word of its own ahead of them
 * @returns {NameParts}
 */
function partsOf(name, id) {
  const { icon, name: rest } = splitTabIcon(name);
  const hasId = id !== undefined && (rest === id || rest.startsWith(`${id} `));
  return { icon, hasId, words: hasId ? rest.slice(id.length).trim() : rest.trim() };
}
