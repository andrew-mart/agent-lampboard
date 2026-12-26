// @ts-check
// The lamp beside an agent in herdr's list: working, waiting for its user, ready — it finished, and its answer is not
// seen yet — or out. An answer is seen once its session, or its terminal, is opened in the page while the agent is
// done — on any device: the viewer keeps what each page saw. The next answer lights the lamp again. An agent its user keeps lit to come back to stays ready though seen, until the mark is
// taken off or the agent changes state (keptLit). A tab's lamps are all out while its user has them off (withTabLampsOff).
import { count, recordOf } from './narrow.js';

/**
 * @typedef {'working' | 'blocked' | 'ready' | 'kept' | 'idle' | 'unknown'} Lamp — kept: kept lit to come back to, its
 *   answer seen (keptLit)
 * @typedef {ReadonlyMap<string, number>} SeenPanes — last seen answer per pane, by Codex completion time or Herdr state counter.
 */

/**
 * A mark on an agent, by its pane: its answer seen, or the agent kept lit to come back to. count: tells the answer, or the
 * state, the mark was made at; none: the mark taken off.
 * @typedef {{ pane: string, count: number | undefined }} Mark
 */

/** A pane herdr tells no count of: seen while it stays done. */
const uncounted = -1;

// Codex can complete consecutive turns without changing Herdr's state counter.
// Keep the counter for sorting and use the recorded finish time for unread replies.
/** @param {import('./herdr.js').HerdrPane} pane */
function answerId(pane) {
  return pane.completedAt ?? pane.activity ?? uncounted;
}

/**
 * @param {import('./herdr.js').HerdrPane} pane
 * @param {SeenPanes} seen
 * @returns {Lamp}
 */
export function paneLamp(pane, seen) {
  if (pane.lamps === 'off') return 'idle';
  if (pane.status === 'done' && seen.get(pane.id) !== answerId(pane)) return 'ready';
  if (pane.status !== 'done' && pane.status !== 'idle') return pane.status;
  return pane.kept === true ? 'kept' : 'idle';
}

/**
 * A tab's or a workspace's lamp: ready while one of its finished agents' answers is not seen, kept while one of its
 * agents is kept lit to come back to, unless one there works or waits.
 * @param {import('./herdr.js').AgentStatus} status — herdr's, for the tab or the workspace
 * @param {readonly import('./herdr.js').HerdrPane[]} panes — its
 * @param {SeenPanes} seen
 * @returns {Lamp}
 */
export function groupLamp(status, panes, seen) {
  if (status !== 'done' && status !== 'idle') return status;
  const lamps = panes.map((pane) => paneLamp(pane, seen));
  if (status === 'done' && lamps.includes('ready')) return 'ready';
  return lamps.includes('kept') ? 'kept' : 'idle';
}

/**
 * How many of the tabs wait for their user: one asks, or has an answer not seen.
 * @param {readonly import('./herdr.js').HerdrTab[]} tabs
 * @param {SeenPanes} seen
 * @returns {number}
 */
export function waitingTabs(tabs, seen) {
  return tabs.filter((tab) => ['blocked', 'ready'].includes(groupLamp(tab.status, tab.panes, seen))).length;
}

/**
 * The agents that finished a turn between two looks at herdr, for the page to chime: at work or asking before, done or
 * at rest now — at rest, when its pane was in view in herdr; or done before and done again, herdr having counted its
 * changes of state since. A pane not there before — the page just opened — finished nothing the page saw; one of a tab
 * whose lamps are off finishes silently.
 * @param {import('./herdr.js').HerdrLayout} before
 * @param {import('./herdr.js').HerdrLayout} after
 * @returns {string[]} — their panes' ids
 */
export function finishedAgents(before, after) {
  const panesOf = (/** @type {import('./herdr.js').HerdrLayout} */ layout) => layout.workspaces.flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes));
  const was = new Map(panesOf(before).map((pane) => [pane.id, pane]));
  const silent = new Set(after.workspaces.flatMap((workspace) => workspace.tabs.filter((tab) => tab.lamps === 'off').flatMap((tab) => tab.panes.map((pane) => pane.id))));
  return panesOf(after).flatMap((pane) => {
    const earlier = was.get(pane.id);
    if (earlier === undefined || pane.agent === undefined || silent.has(pane.id)) return [];
    const resting = pane.status === 'done' || pane.status === 'idle';
    const atWork = earlier.status === 'working' || earlier.status === 'blocked';
    const doneAgain = earlier.status === 'done' && pane.status === 'done' && answerId(earlier) !== answerId(pane);
    return resting && (atWork || doneAgain) ? [pane.id] : [];
  });
}

/**
 * The answers seen as the page shows what it opened, and not marked so yet: that of the opened session's or terminal's
 * finished agent — its count tells it from the agent's next answer.
 * @param {import('./herdr.js').HerdrLayout} layout
 * @param {import('./herdr.js').Opened | undefined} opened — none: the page shows no session or terminal
 * @param {SeenPanes} seen
 * @returns {Mark[]}
 */
export function answersSeen(layout, opened, seen) {
  if (opened === undefined) return [];
  return layout.workspaces
    .flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes))
    .filter((pane) => pane.status === 'done' && (opened.kind === 'session' ? pane.session === opened.id : pane.id === opened.id))
    .map((pane) => ({ pane: pane.id, count: answerId(pane) }))
    .filter(({ pane, count }) => seen.get(pane) !== count);
}

/**
 * The marks as the viewer keeps them (/api/seen, /api/kept): made on any device, they count on every one. What cannot be
 * read is left out; a reply of another shape is no mark.
 * @param {unknown} json — { [pane]: the count the mark was made at }
 * @returns {ReadonlyMap<string, number>}
 */
export function parseMarks(json) {
  return new Map(Object.entries(recordOf(json, count) ?? {}));
}

/**
 * The marks with one more, or one taken off.
 * @param {ReadonlyMap<string, number>} marks
 * @param {Mark} mark
 * @returns {ReadonlyMap<string, number>}
 */
export function withMark(marks, { pane, count }) {
  const next = new Map(marks);
  if (count === undefined) next.delete(pane);
  else next.set(pane, count);
  return next;
}

/** Whether they are the same marks. @param {ReadonlyMap<string, number>} one @param {ReadonlyMap<string, number>} other */
export function sameMarks(one, other) {
  return one.size === other.size && [...one].every(([pane, count]) => other.get(pane) === count);
}

/**
 * @typedef {ReadonlyMap<string, number>} KeptPanes — the agents their user keeps lit to come back to: herdr's count of
 *   the agent's changes of state when it was marked, by its pane's id; the agent changing state again ends the mark
 */

/**
 * Whether an agent is kept lit now: marked, and not changed state since.
 * @param {import('./herdr.js').HerdrPane} pane
 * @param {KeptPanes} kept
 */
export function keptNow(pane, kept) {
  const marked = kept.get(pane.id);
  return marked !== undefined && marked === (pane.activity ?? uncounted);
}

/**
 * herdr's layout as the lamps show it: an agent kept lit to come back to is marked so — its lamp lit steadily, its tab's
 * and its workspace's too, once its answer is seen, in the page or in herdr (idle there). Nothing kept lit: as it is.
 * @param {import('./herdr.js').HerdrLayout} layout
 * @param {KeptPanes} kept
 * @returns {import('./herdr.js').HerdrLayout}
 */
export function keptLit(layout, kept) {
  const lit = new Set(layout.workspaces.flatMap((workspace) => workspace.tabs.flatMap((tab) => tab.panes.filter((pane) => keptNow(pane, kept)).map((pane) => pane.id))));
  if (lit.size === 0) return layout;
  /** @param {import('./herdr.js').HerdrTab} tab */
  const litTab = (tab) => (tab.panes.some((pane) => lit.has(pane.id)) ? { ...tab, panes: tab.panes.map((pane) => (lit.has(pane.id) ? { ...pane, kept: /** @type {const} */ (true) } : pane)) } : tab);
  return { ...layout, workspaces: layout.workspaces.map((workspace) => ({ ...workspace, tabs: workspace.tabs.map(litTab) })) };
}

/**
 * @typedef {ReadonlyMap<string, import('./herdr.js').VoiceState>} Calls — the sessions on a call, by their ids: whether the
 *   microphone is on
 */

/**
 * herdr's layout as the lamps show it: an agent on a call is marked so, by its session. No call: as it is.
 * @param {import('./herdr.js').HerdrLayout} layout
 * @param {Calls} calls
 * @returns {import('./herdr.js').HerdrLayout}
 */
export function onCalls(layout, calls) {
  if (calls.size === 0) return layout;
  /** @param {import('./herdr.js').HerdrPane} pane */
  const marked = (pane) => {
    const voice = pane.session === undefined ? undefined : calls.get(pane.session);
    return voice === undefined ? pane : { ...pane, voice };
  };
  return { ...layout, workspaces: layout.workspaces.map((workspace) => ({ ...workspace, tabs: workspace.tabs.map((tab) => ({ ...tab, panes: tab.panes.map(marked) })) })) };
}

/** herdr's statuses, the most urgent first: a workspace has that of its most urgent agent. */
/** @type {readonly import('./herdr.js').AgentStatus[]} */
const byUrgency = ['blocked', 'done', 'working', 'idle', 'unknown'];

/**
 * A workspace's status as herdr would tell it of these tabs alone.
 * @param {readonly import('./herdr.js').HerdrTab[]} tabs
 * @returns {import('./herdr.js').AgentStatus}
 */
export function statusOfTabs(tabs) {
  return byUrgency.find((status) => tabs.some((tab) => tab.status === status)) ?? 'unknown';
}

/**
 * herdr's layout as the lamps show it: a tab whose user turned its lamps off shows none, a call's neither, and its
 * workspace's lamp tells of the other tabs alone. The agents' own statuses stay as they are. Given last, after what is
 * kept lit and the calls are marked.
 * @param {import('./herdr.js').HerdrLayout} layout
 * @returns {import('./herdr.js').HerdrLayout}
 */
export function withTabLampsOff(layout) {
  /** @param {import('./herdr.js').HerdrTab} tab @returns {import('./herdr.js').HerdrTab} */
  const unlit = (tab) => ({ ...tab, status: 'idle', panes: tab.panes.map(({ voice, ...pane }) => ({ ...pane, lamps: 'off' })) });
  return {
    ...layout,
    workspaces: layout.workspaces.map((workspace) => {
      if (!workspace.tabs.some((tab) => tab.lamps === 'off')) return workspace;
      const tabs = workspace.tabs.map((tab) => (tab.lamps === 'off' ? unlit(tab) : tab));
      return { ...workspace, status: statusOfTabs(tabs), tabs };
    }),
  };
}

/**
 * What a press on "come back later" does to an agent: marks it at its count now, or takes off the mark it has; a mark
 * it outlived counts as none.
 * @param {import('./herdr.js').HerdrPane} pane
 * @param {KeptPanes} kept
 * @returns {Mark}
 */
export function keepToggled(pane, kept) {
  return { pane: pane.id, count: keptNow(pane, kept) ? undefined : (pane.activity ?? uncounted) };
}

/**
 * The answers seen as the viewer keeps them — the latest any device saw, a lower count too: herdr started anew counts
 * again from the start, and a page's higher count from before would keep the lamp lit for ever — beside the page's own
 * the viewer has not got.
 * @param {SeenPanes} page — the page's own
 * @param {SeenPanes} viewer — the viewer's (/api/seen)
 * @returns {SeenPanes}
 */
export function mergeSeen(page, viewer) {
  return new Map([...page, ...viewer]);
}
