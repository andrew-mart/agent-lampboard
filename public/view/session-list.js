// @ts-check
// The list of every session as the sidebar draws it: what each is titled, where it ran and how long ago it was worked on, a
// robot while it is written to, under the heads of their workspaces when grouped. While an agent works it is drawn anew every
// few seconds, a thousand rows long: a row that shows what it showed is left as it is (kept-rows.js).
import { formatAgo } from '../model/format.js';
import { placeOf } from '../model/herdr.js';
import { sessionAddress } from '../model/page-address.js';
import { storyAt, storyOf } from '../model/stories.js';
import { splitTabIcon } from '../model/tab-icon.js';
import { h } from './dom.js';
import { keepRows, putRows } from './kept-rows.js';
import { waverInOwnTime } from './lamp-time.js';
import { workingRobots } from './robot.js';
import { createWorkClock } from './work-clock.js';
import { workspaceIconOf } from './workspace-icon.js';
import { tintByWorkspace } from './workspace-tint.js';

/** @typedef {Pick<import('./page-state.js').PageNow, 'listing' | 'rowsAtOnce' | 'shown' | 'workspaces' | 'history' | 'names' | 'layout' | 'copies'>} ListNow */

/** A session written to within this many milliseconds is marked as active. */
const activeMs = 2 * 60_000;

/**
 * @param {HTMLElement} element — holds the rows
 * @param {{ more: () => void }} how — more: the reader has come to the end of the rows drawn, or pressed for more there
 * @returns {{ show: (now: ListNow, before: ListNow | undefined) => void }} — show: draws what is listed now, unless herdr's
 *   list stands in its place; before: what it was drawn from last
 */
export function createSessionList(element, { more }) {
  /** How long each session has been written to: its robots' story goes on as its row is made anew. */
  const workClock = createWorkClock(() => Date.now());
  /** What time it was as the rows were drawn: how long ago each was worked on is told as of then. */
  let drawnAt = 0;
  const moreButton = h('button', { className: 'session-more', attrs: { type: 'button' } });
  moreButton.addEventListener('click', more);
  new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) more();
  }).observe(moreButton);

  const rowOf = keepRows((/** @type {RowFacts} */ { agent, title, folder, workspace, tab, isClosed, note, ago, isUnavailable, isSelected, tint, icon, story }, id) => {
    const where = h('span', { className: 'session-place' }, [h('span', { className: 'session-folder', text: folder })]);
    if (tab !== undefined) where.prepend(h('span', { className: 'session-tab', text: tab }));
    if (workspace !== undefined) where.prepend(h('span', { className: 'session-workspace', text: splitTabIcon(workspace).name }));
    // Codex's sessions and agy's conversations among Claude Code's
    if (agent !== 'claude') where.prepend(h('span', { className: 'session-agent', text: agent }));
    const link = h('a', { className: 'session-item', attrs: { href: sessionAddress(id) } }, [
      h('span', { className: 'session-title' }, [...workspaceIconOf(icon), title]),
      h('span', { className: 'session-sub' }, [where, h('span', { text: isClosed ? `closed · ${ago}` : ago })]),
    ]);
    // being written to: a robot putting itself together
    const elapsed = workClock.elapsed(id, story !== undefined);
    if (story !== undefined) {
      const robot = h('span', { className: 'session-robot', title: 'Being written to' }, [workingRobots(story, elapsed)]);
      // as a lamp, it wavers in its own time
      waverInOwnTime(robot, id);
      link.append(robot);
    }
    // what the session is for, in the user's words: on hover — the search finds it too
    if (note !== '') link.title = `${title}\n${note}`;
    link.classList.toggle('active', story !== undefined);
    link.classList.toggle('selected', isSelected);
    link.classList.toggle('unavailable', isUnavailable);
    tintByWorkspace(link, tint);
    return link;
  });

  /** By the workspace's name, "" for the sessions outside herdr's workspaces. */
  const headOf = keepRows((/** @type {{ workspace: string | undefined, count: number }} */ { workspace, count }) => {
    const head = h('div', { className: workspace === undefined ? 'session-group outside' : 'session-group' }, [
      h('span', { className: 'session-group-name', text: workspace ?? 'No workspace' }),
      h('span', { className: 'session-group-count', text: String(count) }),
    ]);
    tintByWorkspace(head, workspace);
    return head;
  });

  return {
    show(now, before) {
      const { listing, rowsAtOnce } = now;
      if (listing === undefined) return;
      // While agents work herdr has news every few seconds. Were the time to go on with it, some row of a thousand would be a
      // minute older each time, and the whole list laid out anew for it
      const isForHerdr = before?.listing !== undefined && before.layout !== now.layout;
      if (!isForHerdr) drawnAt = Date.now();
      const { left } = listing;
      const elements = listing.rows.map((row) => (row.kind === 'head' ? headOf(row.workspace ?? '', { workspace: row.workspace, count: row.count }) : rowOf(row.session.id, factsOf(row.session, now, drawnAt))));
      moreButton.textContent = left > rowsAtOnce ? `Show ${rowsAtOnce} more of ${left.toLocaleString('en-US')} sessions` : `Show ${left} more sessions`;
      putRows(element, left > 0 ? [...elements, moreButton] : elements);
    },
  };
}

/**
 * All that shows in a session's row: it is made of this alone.
 * @param {import('../model/session-list.js').SessionInfo} session
 * @param {ListNow} now
 * @param {number} at — how long ago it was worked on is told as of then
 */
function factsOf(session, { listing, shown, workspaces, history, names, layout, copies }, at) {
  const folder = folderName(session.cwd ?? session.project);
  const workspace = workspaces.of.get(session.id);
  const place = history[session.id];
  // the workspace it runs or ran in colours the row, named on it or not
  const tint = workspace ?? place?.workspace;
  // its robot is a lamp too: out while its tab's lamps are off
  const isActive = at - session.activeAt < activeMs && placeOf(layout, { kind: 'session', id: session.id })?.tab.lamps !== 'off';
  return {
    agent: session.agent,
    title: session.title ?? 'Untitled',
    folder,
    // a workspace named as the folder is not repeated, nor one the head over its group names
    workspace: listing?.isGrouped === true || workspace?.toLowerCase() === folder.toLowerCase() ? undefined : workspace,
    // its short name, which its tab has too, or else that of the tab it ran in — a number says little — and whether that is closed now
    tab: names.of.get(session.id) ?? (place?.tab !== undefined && !/^\d+$/.test(place.tab) ? place.tab : undefined),
    isClosed: place?.tab !== undefined && !place.open,
    note: place?.note ?? '',
    ago: formatAgo(session.activeAt, at),
    // out of reach of the viewer a session with no copy cannot be read
    isUnavailable: copies !== undefined && !copies.has(session.id),
    isSelected: shown?.kind === 'session' && shown.id === session.id,
    tint,
    // its workspace's icon, left of its title, while the workspace is open
    icon: workspaces.icons.get(session.id),
    // that of its robots while it is written to
    story: isActive ? storyOfSession(layout, tint, folder) : undefined,
  };
}
/** @typedef {ReturnType<typeof factsOf>} RowFacts */

/**
 * The story of a session's robots: that of its herdr workspace, by the workspace's number — else by its name, or by the
 * session's folder.
 * @param {import('../model/herdr.js').HerdrLayout} layout
 * @param {string | undefined} workspace
 * @param {string} folder
 */
function storyOfSession(layout, workspace, folder) {
  const known = workspace === undefined ? undefined : layout.workspaces.find((one) => one.label === workspace);
  return known === undefined ? storyOf(workspace ?? folder) : storyAt(known.number);
}

/** The last part of a path. @param {string} path */
function folderName(path) {
  return path.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? path;
}
