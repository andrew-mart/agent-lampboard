// @ts-check
// The list of every session as the sidebar draws it: what each is titled, where it ran and how long ago it was worked on, a
// robot while it is written to, under the heads of their workspaces when grouped. While an agent works it is drawn anew every
// few seconds, a thousand rows long: a row that shows what it showed keeps its element, and the list is touched only where
// something in it is another.
import { formatAgo } from '../model/format.js';
import { placeOf } from '../model/herdr.js';
import { storyAt, storyOf } from '../model/stories.js';
import { splitTabIcon } from '../model/tab-icon.js';
import { h } from './dom.js';
import { waverInOwnTime } from './lamp-time.js';
import { workingRobots } from './robot.js';
import { createWorkClock } from './work-clock.js';
import { workspaceIconOf } from './workspace-icon.js';
import { tintByWorkspace } from './workspace-tint.js';

/** @typedef {Pick<import('./page-state.js').PageNow, 'listing' | 'rowsAtOnce' | 'shown' | 'workspaces' | 'history' | 'layout' | 'copies'>} ListNow */

/** A session written to within this many milliseconds is marked as active. */
const activeMs = 2 * 60_000;

/**
 * @param {HTMLElement} element — holds the rows
 * @param {{ more: () => void }} how — more: the reader has come to the end of the rows drawn, or pressed for more there
 * @returns {{ show: (now: ListNow, before: ListNow | undefined) => void }} — show: draws what is listed now, unless herdr's
 *   list stands in its place; before: what it was drawn from last
 */
export function createSessionList(element, { more }) {
  /** The rows as they were drawn last, by their sessions' ids: look tells all that shows in one. */
  /** @type {Map<string, { look: string, element: HTMLElement }>} */
  const rows = new Map();
  /** The heads, by their workspaces' names. @type {Map<string, { look: string, element: HTMLElement }>} */
  const heads = new Map();
  /** How long each session has been written to: its robots' story goes on as its row is made anew. */
  const workClock = createWorkClock(() => Date.now());
  /** What time it was as the rows were drawn: how long ago each was worked on is told as of then. */
  let drawnAt = 0;
  const moreButton = h('button', { className: 'session-more', attrs: { type: 'button' } });
  moreButton.addEventListener('click', more);
  new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) more();
  }).observe(moreButton);

  /** @param {import('../model/session-list.js').SessionInfo} session @param {ListNow} now */
  const rowOf = (session, { listing, shown, workspaces, history, layout, copies }) => {
    const title = session.title ?? 'Untitled';
    const folder = folderName(session.cwd ?? session.project);
    const ago = formatAgo(session.activeAt, drawnAt);
    // its robot is a lamp too: out while its tab's lamps are off
    const active = drawnAt - session.activeAt < activeMs && placeOf(layout, { kind: 'session', id: session.id })?.tab.lamps !== 'off';
    // out of reach of the viewer a session with no copy cannot be read
    const unavailable = copies !== undefined && !copies.has(session.id);
    const selected = shown?.kind === 'session' && shown.id === session.id;
    const workspace = workspaces.of.get(session.id);
    // a workspace named as the folder is not repeated, nor one the head over its group names
    const named = workspace !== undefined && listing?.isGrouped !== true && workspace.toLowerCase() !== folder.toLowerCase() ? workspace : '';
    // the tab it ran in, when it had a name — a number says little — and whether it is closed now
    const place = history[session.id];
    const tab = place?.tab !== undefined && !/^\d+$/.test(place.tab) ? place.tab : '';
    const closed = place?.tab !== undefined && !place.open;
    const note = place?.note ?? '';
    // the workspace it runs or ran in colours the row, named on it or not
    const tint = workspace ?? place?.workspace;
    // its workspace's icon, left of its title, while the workspace is open
    const icon = workspaces.icons.get(session.id);
    const look = [session.agent, title, folder, named, tab, closed, note, ago, active, selected, unavailable, tint, icon].join('\u0000');
    const known = rows.get(session.id);
    if (known !== undefined && known.look === look) return known.element;
    const where = h('span', { className: 'session-place' }, [h('span', { className: 'session-folder', text: folder })]);
    if (tab !== '') where.prepend(h('span', { className: 'session-tab', text: tab }));
    if (named !== '') where.prepend(h('span', { className: 'session-workspace', text: splitTabIcon(named).name }));
    // Codex's sessions and agy's conversations among Claude Code's
    if (session.agent !== 'claude') where.prepend(h('span', { className: 'session-agent', text: session.agent }));
    const link = h('a', { className: 'session-item', attrs: { href: `#/${session.id}` } }, [
      h('span', { className: 'session-title' }, [...workspaceIconOf(icon), title]),
      h('span', { className: 'session-sub' }, [where, h('span', { text: closed ? `closed · ${ago}` : ago })]),
    ]);
    // being written to: a robot putting itself together
    const elapsed = workClock.elapsed(session.id, active);
    if (active) {
      const robot = h('span', { className: 'session-robot', title: 'Being written to' }, [workingRobots(storyOfSession(layout, tint, folder), elapsed)]);
      // as a lamp, it wavers in its own time
      waverInOwnTime(robot, session.id);
      link.append(robot);
    }
    // what the session is for, in the user's words: on hover — the search finds it too
    if (note !== '') link.title = `${title}\n${note}`;
    link.classList.toggle('active', active);
    link.classList.toggle('selected', selected);
    link.classList.toggle('unavailable', unavailable);
    tintByWorkspace(link, tint);
    rows.set(session.id, { look, element: link });
    return link;
  };

  /**
   * @param {string | undefined} workspace — none: the sessions outside herdr's workspaces
   * @param {number} count
   */
  const headOf = (workspace, count) => {
    const look = `${workspace ?? ''}\u0000${count}`;
    const known = heads.get(workspace ?? '');
    if (known !== undefined && known.look === look) return known.element;
    const head = h('div', { className: workspace === undefined ? 'session-group outside' : 'session-group' }, [
      h('span', { className: 'session-group-name', text: workspace ?? 'No workspace' }),
      h('span', { className: 'session-group-count', text: String(count) }),
    ]);
    tintByWorkspace(head, workspace);
    heads.set(workspace ?? '', { look, element: head });
    return head;
  };

  return {
    show(now, before) {
      const { listing, rowsAtOnce } = now;
      if (listing === undefined) return;
      // While agents work herdr has news every few seconds. Were the time to go on with it, some row of a thousand would be a
      // minute older each time, and the whole list laid out anew for it
      const isForHerdr = before?.listing !== undefined && before.layout !== now.layout;
      if (!isForHerdr) drawnAt = Date.now();
      const { left } = listing;
      const elements = listing.rows.map((row) => (row.kind === 'head' ? headOf(row.workspace, row.count) : rowOf(row.session, now)));
      moreButton.textContent = left > rowsAtOnce ? `Show ${rowsAtOnce} more of ${left.toLocaleString('en-US')} sessions` : `Show ${left} more sessions`;
      if (left > 0) elements.push(moreButton);
      const isUnchanged = elements.length === element.children.length && elements.every((one, index) => element.children[index] === one);
      if (!isUnchanged) element.replaceChildren(...elements);
    },
  };
}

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
