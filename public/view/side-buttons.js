// @ts-check
// What goes between a Codex thread and its side conversations (/btw), each a session of its own: over the thread, a
// chip named by the side conversation open beside it — a press goes there; over a side conversation, one named by the
// thread it forks — back to it. While the side conversation is open either has a cross, which closes it: Codex archives
// it, dropping it from its side chats, and the page is at the thread then. The chips say where they go: a phone shows no
// title on hover. What has nowhere to go is hidden.
import { sideLinks } from '../model/herdr.js';
import { sessionAddress } from '../model/page-address.js';
import { h } from './dom.js';
import { iconButton } from './icon-button.js';
import { icon } from './icons.js';

/**
 * A chip among the session's facts that goes somewhere: its icon and where it goes, and the cross after that.
 * @param {string} className
 * @param {string} iconName
 * @param {HTMLButtonElement} closing
 * @returns {{ chip: HTMLElement, going: HTMLButtonElement, name: (words: string, title: string) => void }}
 */
function goingChip(className, iconName, closing) {
  const words = h('span');
  const going = h('button', { className: 'fact-go', attrs: { type: 'button' } }, [icon(iconName), words]);
  const chip = h('span', { className: `fact fact-going ${className}`, attrs: { hidden: '' } }, [going, closing]);
  return {
    chip,
    going,
    name: (said, title) => {
      words.textContent = said;
      going.title = title;
    },
  };
}

/**
 * A cross that closes a side conversation; until that is done, or refused, it takes no more presses.
 * @param {string} title
 * @param {() => Promise<void>} close
 */
function closingCross(title, close) {
  const cross = iconButton('fact-close', 'cross', title);
  cross.addEventListener('click', () => {
    cross.disabled = true;
    void close().finally(() => {
      cross.disabled = false;
    });
  });
  return cross;
}

/**
 * @param {string} sessionId
 * @param {{
 *   address: Pick<import('./page-address.js').PageAddress, 'go' | 'willLead'>,
 *   archive: (side: string) => Promise<{ ok: boolean }>,
 *   titleOf: (sessionId: string) => string | undefined,
 * }} actions — archive: a side conversation archived in its terminal (/api/side/archive); titleOf: a session's title, as the
 *   session list tells it
 * @returns {{ chips: HTMLElement[], show: (layout: import('../model/herdr.js').HerdrLayout, listedThread: string | undefined) => void }}
 *   — chips: for the session's facts; show: as herdr shows the session now, listedThread — the thread the session list tells it
 *   forks
 */
export function sideButtons(sessionId, { address, archive, titleOf }) {
  /** @type {{ beside: string | undefined, thread: string | undefined, open: boolean }} */
  let links = { beside: undefined, thread: undefined, open: false };
  const closingBeside = closingCross('Close its side conversation: Codex archives it', async () => {
    if (links.beside !== undefined) await archive(links.beside);
  });
  const closingThis = closingCross('Close this side conversation: Codex archives it', async () => {
    const { thread } = links;
    const lead = address.willLead();
    const { ok } = await archive(sessionId);
    if (ok && thread !== undefined) lead(sessionAddress(thread));
  });
  const toSide = goingChip('head-side-open', 'messages', closingBeside);
  const toThread = goingChip('head-side-thread', 'corner-up-left', closingThis);
  toSide.going.addEventListener('click', () => {
    if (links.beside !== undefined) address.go(sessionAddress(links.beside));
  });
  toThread.going.addEventListener('click', () => {
    if (links.thread !== undefined) address.go(sessionAddress(links.thread));
  });
  return {
    chips: [toSide.chip, toThread.chip],
    show(layout, listedThread) {
      links = sideLinks(layout, sessionId, listedThread);
      if (links.beside !== undefined) toSide.name(`Side · ${titleOf(links.beside) ?? 'side conversation'}`, 'Its side conversation, open beside it in the terminal');
      if (links.thread !== undefined) toThread.name(`Thread · ${titleOf(links.thread) ?? 'thread'}`, 'Back to the thread this side conversation forks');
      toSide.chip.hidden = links.beside === undefined;
      toThread.chip.hidden = links.thread === undefined;
      closingThis.hidden = !links.open;
    },
  };
}
