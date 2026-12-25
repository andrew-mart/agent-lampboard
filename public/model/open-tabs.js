// @ts-check
// The open tabs summed up, to tell those done with from those still needed (view/open-tabs.js): what each is about, what
// its agent's last answer ends with, when it was active — the tabs quiet for days first, apart from those whose agent
// asked something; then those in use, then the terminals no agent runs in.
import { agentPaneOf, isLeftOut, tabTarget } from './herdr.js';
import { groupLamp } from './lamps.js';
import { isRecord } from './narrow.js';

/**
 * @typedef {{ words: string, asks: boolean }} Ending — how an answer ends, in plain words; asks: with a question
 * @typedef {'quiet' | 'asked' | 'inUse' | 'shell'} TabGroup — quiet: at rest for days, nothing asked; asked: so too, but
 *   its agent waits for an answer; inUse: at work, active lately, or kept lit to come back to; shell: no agent in it
 * @typedef {{ title: string | undefined, activeAt: number }} KnownSession — as the session list has it
 * @typedef {{ workspace: import('./herdr.js').HerdrWorkspace, tab: import('./herdr.js').HerdrTab, pane: import('./herdr.js').HerdrPane, target: string | undefined, lamp: import('./lamps.js').Lamp, activeAt: number | undefined, ending: Ending | undefined }} OpenTab
 *   — pane: the one the tab stands for, titled by its terminal, as the sidebar has it, else by its session — a shell's
 *   has no title: its terminal's is its program's path; target: the tab's page address
 */

/** The groups in the order they are told: what may be closed first. */
const groups = /** @type {const} */ (['quiet', 'asked', 'inUse', 'shell']);
/** A tab is quiet once nothing was written in its session for this long. */
const quietAfterMs = 2 * 24 * 60 * 60 * 1000;
/** An ending longer than this is cut. */
const endingLength = 300;

/**
 * What an answer ends with: its last paragraph in plain words — of one that asks something, the questions alone. Code
 * and tables are no words.
 * @param {string} answer — markdown
 * @returns {Ending}
 */
export function endingOf(answer) {
  const paragraphs = answer.replace(/^ *(```|~~~)[\s\S]*?(^ *\1.*$|(?![\s\S]))/gm, '').split(/\n\s*\n/);
  const last = paragraphs.map((paragraph) => paragraph.split('\n').map(plainLine).filter((line) => line !== '')).findLast((lines) => lines.length > 0) ?? [];
  const sentences = last.flatMap((line) => line.match(/.+?[.!?…]+["'»”’)]*(?=\s|$)|.+$/g) ?? []).map((sentence) => sentence.trim());
  const questions = sentences.filter((sentence) => /\?["'»”’)]*$/.test(sentence));
  const asks = questions.length > 0;
  return { words: cut((asks ? questions : sentences).join(' ')), asks };
}

/**
 * A line of markdown as plain words; none for a table's row, a rule, a heading.
 * @param {string} line
 */
function plainLine(line) {
  if (/^\s*(\||#{1,6}\s|([-*_]\s*){3,}$)/.test(line)) return '';
  return line
    .replace(/^\s*(>\s*)*([-*+]\s+|\d+[.)]\s+)?/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`)/g, '')
    .trim();
}

/** @param {string} words */
function cut(words) {
  if (words.length <= endingLength) return words;
  const start = words.slice(0, endingLength);
  return `${start.slice(0, start.lastIndexOf(' ')).trimEnd()}…`;
}

/**
 * The open tabs in their groups, a group with none left out; those the lists leave out — of a hidden group of workspaces,
 * outside the folder — are left out too.
 * @param {import('./herdr.js').HerdrLayout} layout
 * @param {{ sessions: ReadonlyMap<string, KnownSession>, endings: ReadonlyMap<string, Ending>, seen: import('./lamps.js').SeenPanes, now: number }} known
 *   — sessions, endings: by the session's id; seen: the answers seen, the lamps out
 * @returns {{ group: TabGroup, tabs: OpenTab[] }[]}
 */
export function openTabGroups(layout, known) {
  const tabs = layout.workspaces.flatMap((workspace) => workspace.tabs.filter((tab) => !isLeftOut(workspace, tab)).flatMap((tab) => openTab(workspace, tab, known)));
  return groups
    .map((group) => ({ group, tabs: tabs.filter((tab) => groupOf(tab, known.now) === group).toSorted(orderIn[group]) }))
    .filter((told) => told.tabs.length > 0);
}

/**
 * @param {import('./herdr.js').HerdrWorkspace} workspace
 * @param {import('./herdr.js').HerdrTab} tab
 * @param {Parameters<typeof openTabGroups>[1]} known
 * @returns {OpenTab[]} — none for a tab without panes: nothing is open in it
 */
function openTab(workspace, tab, { sessions, endings, seen }) {
  const pane = agentPaneOf(tab) ?? tab.panes[0];
  if (pane === undefined) return [];
  const session = pane.session === undefined ? undefined : sessions.get(pane.session);
  const title = pane.agent === undefined ? undefined : (pane.title ?? session?.title);
  const ending = pane.session === undefined ? undefined : endings.get(pane.session);
  return [{ workspace, tab, pane: { ...pane, title }, target: tabTarget(tab), lamp: groupLamp(tab.status, tab.panes, seen), activeAt: session?.activeAt, ending }];
}

/**
 * @param {OpenTab} tab
 * @param {number} now
 * @returns {TabGroup}
 */
function groupOf({ pane, lamp, activeAt, ending }, now) {
  if (pane.agent === undefined) return 'shell';
  // one never written to tells no time it has been quiet since
  if (lamp === 'working' || lamp === 'kept' || activeAt === undefined || now - activeAt < quietAfterMs) return 'inUse';
  return lamp === 'blocked' || ending?.asks === true ? 'asked' : 'quiet';
}

/** @param {OpenTab} one @param {OpenTab} other */
const quietestFirst = (one, other) => (one.activeAt ?? 0) - (other.activeAt ?? 0);
/** How the tabs of each group stand: the terminals as herdr has them. */
/** @type {Readonly<Record<TabGroup, (one: OpenTab, other: OpenTab) => number>>} */
const orderIn = { quiet: quietestFirst, asked: quietestFirst, inUse: (one, other) => quietestFirst(other, one), shell: () => 0 };

/**
 * How the sessions' last answers end (/api/tabs/endings).
 * @param {unknown} json — { [session]: { words, asks } }
 * @returns {ReadonlyMap<string, Ending>} — what cannot be read left out
 */
export function parseEndings(json) {
  if (!isRecord(json)) return new Map();
  return new Map(Object.entries(json).flatMap(([id, ending]) => (isRecord(ending) && typeof ending.words === 'string' && typeof ending.asks === 'boolean' ? [/** @type {const} */ ([id, { words: ending.words, asks: ending.asks }])] : [])));
}

/**
 * The memory the tabs' processes hold (/api/tabs/memory).
 * @param {unknown} json — { [tab]: bytes }
 * @returns {ReadonlyMap<string, number>} — what cannot be read left out
 */
export function parseMemory(json) {
  if (!isRecord(json)) return new Map();
  return new Map(Object.entries(json).flatMap(([tab, bytes]) => (typeof bytes === 'number' ? [/** @type {const} */ ([tab, bytes])] : [])));
}
