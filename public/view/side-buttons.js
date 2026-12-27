// @ts-check
// What goes between a Codex thread and its side conversations (/btw), each a session of its own: over the thread, a
// chip named by the side conversation open beside it — a press goes there; over a side conversation, one named by the
// thread it forks — back to it — and a button that archives it, as Codex does: once pressed again, Codex dropping it
// from its side chats, the page going back to the thread then. The chips say where they go: a phone shows no title on
// hover. What has nowhere to go is hidden.
import { sideLinks } from '../model/herdr.js';
import { sessionAddress } from '../model/page-address.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/** How long Archive waits for its second press before it goes back to asking for the first. */
const confirmMs = 4000;
const archiveTitle = 'Archive this side conversation, as Codex does: press again';

/**
 * A chip among the session's facts that goes somewhere: its icon and where it goes.
 * @param {string} className
 * @param {string} iconName
 * @returns {{ chip: HTMLButtonElement, name: (words: string, title: string) => void }}
 */
function goingChip(className, iconName) {
  const words = h('span');
  const chip = h('button', { className: `fact fact-going ${className}`, attrs: { type: 'button', hidden: '' } }, [icon(iconName), words]);
  return {
    chip,
    name: (said, title) => {
      words.textContent = said;
      chip.title = title;
    },
  };
}

/**
 * @param {string} sessionId
 * @param {{
 *   address: Pick<import('./page-address.js').PageAddress, 'go' | 'willLead'>,
 *   archive: () => Promise<import('../model/composer.js').ArchiveReply>,
 *   titleOf: (sessionId: string) => string | undefined,
 * }} actions — archive: the side conversation archived in its terminal (/api/side/archive); titleOf: a session's title, as the
 *   session list tells it
 * @returns {{ chips: HTMLButtonElement[], archive: HTMLButtonElement, show: (layout: import('../model/herdr.js').HerdrLayout, listedThread: string | undefined) => void }}
 *   — chips: for the session's facts; archive: for its buttons; show: as herdr shows the session now, listedThread — the
 *   thread the session list tells it forks
 */
export function sideButtons(sessionId, { address, archive, titleOf }) {
  const toSide = goingChip('head-side-open', 'messages');
  const toThread = goingChip('head-side-thread', 'corner-up-left');
  const archiving = h('button', { className: 'icon-button head-side-archive', title: archiveTitle, attrs: { type: 'button', 'aria-label': archiveTitle, hidden: '' } }, [icon('archive')]);
  /** @type {{ beside: string | undefined, thread: string | undefined, open: boolean }} */
  let links = { beside: undefined, thread: undefined, open: false };
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let asking;
  const stopAsking = () => {
    clearTimeout(asking);
    asking = undefined;
    archiving.setAttribute('aria-pressed', 'false');
    archiving.title = archiveTitle;
  };
  toSide.chip.addEventListener('click', () => {
    if (links.beside !== undefined) address.go(sessionAddress(links.beside));
  });
  toThread.chip.addEventListener('click', () => {
    if (links.thread !== undefined) address.go(sessionAddress(links.thread));
  });
  archiving.addEventListener('click', () => {
    if (asking === undefined) {
      archiving.setAttribute('aria-pressed', 'true');
      archiving.title = 'Press again to archive it';
      asking = setTimeout(stopAsking, confirmMs);
      return;
    }
    stopAsking();
    archiving.disabled = true;
    const thread = links.thread;
    const lead = address.willLead();
    void archive().then((reply) => {
      archiving.disabled = false;
      if (reply.ok && thread !== undefined) lead(sessionAddress(thread));
    });
  });
  return {
    chips: [toSide.chip, toThread.chip],
    archive: archiving,
    show(layout, listedThread) {
      links = sideLinks(layout, sessionId, listedThread);
      if (links.beside !== undefined) toSide.name(`Side · ${titleOf(links.beside) ?? 'side conversation'}`, 'Its side conversation, open beside it in the terminal');
      if (links.thread !== undefined) toThread.name(`Thread · ${titleOf(links.thread) ?? 'thread'}`, 'Back to the thread this side conversation forks');
      toSide.chip.hidden = links.beside === undefined;
      toThread.chip.hidden = links.thread === undefined;
      archiving.hidden = !links.open;
      if (!links.open) stopAsking();
    },
  };
}
