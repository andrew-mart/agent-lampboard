// @ts-check
// What goes between a Codex thread and its side conversations (/btw), each a session of its own: over the thread, a
// chip named by the side conversation open beside it — a press goes there; over a side conversation, one named by the
// thread it forks — back to it. While the side conversation is open that one has a cross, which closes it: Codex archives
// it, dropping it from its side chats, and the page goes back to the thread. The chips say where they go: a phone shows no
// title on hover. What has nowhere to go is hidden.
import { sideLinks } from '../model/herdr.js';
import { sessionAddress } from '../model/page-address.js';
import { h } from './dom.js';
import { iconButton } from './icon-button.js';
import { icon } from './icons.js';

/**
 * A chip among the session's facts that goes somewhere: its icon and where it goes.
 * @param {string} className
 * @param {string} iconName
 * @param {readonly HTMLButtonElement[]} [others] - what else can be pressed on it, after where it goes
 * @returns {{ chip: HTMLElement, going: HTMLButtonElement, name: (words: string, title: string) => void }}
 */
function goingChip(className, iconName, others = []) {
  const words = h('span');
  const going = h('button', { className: 'fact-go', attrs: { type: 'button' } }, [icon(iconName), words]);
  const chip = h('span', { className: `fact fact-going ${className}`, attrs: { hidden: '' } }, [going, ...others]);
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
 * @param {string} sessionId
 * @param {{
 *   address: Pick<import('./page-address.js').PageAddress, 'go' | 'willLead'>,
 *   archive: () => Promise<{ ok: boolean }>,
 *   titleOf: (sessionId: string) => string | undefined,
 * }} actions — archive: the side conversation archived in its terminal (/api/side/archive); titleOf: a session's title, as the
 *   session list tells it
 * @returns {{ chips: HTMLElement[], show: (layout: import('../model/herdr.js').HerdrLayout, listedThread: string | undefined) => void }}
 *   — chips: for the session's facts; show: as herdr shows the session now, listedThread — the thread the session list tells it
 *   forks
 */
export function sideButtons(sessionId, { address, archive, titleOf }) {
  const closing = iconButton('fact-close', 'cross', 'Close this side conversation: Codex archives it');
  const toSide = goingChip('head-side-open', 'messages');
  const toThread = goingChip('head-side-thread', 'corner-up-left', [closing]);
  /** @type {{ beside: string | undefined, thread: string | undefined, open: boolean }} */
  let links = { beside: undefined, thread: undefined, open: false };
  toSide.going.addEventListener('click', () => {
    if (links.beside !== undefined) address.go(sessionAddress(links.beside));
  });
  toThread.going.addEventListener('click', () => {
    if (links.thread !== undefined) address.go(sessionAddress(links.thread));
  });
  closing.addEventListener('click', () => {
    closing.disabled = true;
    const { thread } = links;
    const lead = address.willLead();
    void archive().then(({ ok }) => {
      closing.disabled = false;
      if (ok && thread !== undefined) lead(sessionAddress(thread));
    });
  });
  return {
    chips: [toSide.chip, toThread.chip],
    show(layout, listedThread) {
      links = sideLinks(layout, sessionId, listedThread);
      if (links.beside !== undefined) toSide.name(`Side · ${titleOf(links.beside) ?? 'side conversation'}`, 'Its side conversation, open beside it in the terminal');
      if (links.thread !== undefined) toThread.name(`Thread · ${titleOf(links.thread) ?? 'thread'}`, 'Back to the thread this side conversation forks');
      toSide.chip.hidden = links.beside === undefined;
      toThread.chip.hidden = links.thread === undefined;
      closing.hidden = !links.open;
    },
  };
}
