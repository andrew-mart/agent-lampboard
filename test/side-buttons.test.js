import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { sideButtons } = await import('../public/view/side-buttons.js');

/** @param {{ side?: string }} beside @returns {import('../public/model/herdr.js').HerdrLayout} */
const garden = (beside) => ({ herdr: true, workspaces: [{ id: 'w4', number: 1, label: 'garden', status: 'idle', activeTab: 'w4:t1', tabs: [{ id: 'w4:t1', number: 1, label: '1', status: 'idle', panes: [{ id: 'w4:p1', agent: 'codex', status: 'idle', title: undefined, session: 'garden', size: undefined, activity: 1, ...beside }] }] }] });
const titles = new Map([['garden', 'Name the vegetable'], ['tomato', 'What colour is a ripe tomato?']]);
const titleOf = (/** @type {string} */ id) => titles.get(id);
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// Over a Codex thread with a side conversation open beside it, a chip named by the side conversation goes to it; over
// the side conversation, a chip named by the thread goes back to it. The cross on either closes the side conversation at
// once — Codex archives it: over that one the page goes back to the thread then, over the thread it stays. What has nowhere
// to go, or nothing to close, is hidden: a phone shows no title on hover, so the chips say where they go
test('sideButtons_Should_GoBetweenThreadAndSideConversation_ByNamedChips_AndCloseItByTheCrossOnEither', async () => {
  /** @type {string[]} */
  const done = [];
  const go = (/** @type {string} */ hash) => void done.push(`go ${hash}`);
  const actions = {
    address: { go, willLead: () => (/** @type {string} */ hash) => (go(hash), true) },
    archive: async (/** @type {string} */ side) => { done.push(`archive ${side}`); return /** @type {const} */ ({ ok: true }); },
    titleOf,
  };
  const overThread = sideButtons('garden', actions);
  const overSide = sideButtons('tomato', actions);
  /** What is in view to press on the chips. @param {ReturnType<typeof sideButtons>} buttons */
  const pressable = ({ chips }) => chips.flatMap((chip) => [...chip.querySelectorAll('button')]).filter((button) => button.closest('[hidden]') === null);
  /** By the words on it, or its name on hover. @param {ReturnType<typeof sideButtons>} buttons */
  const names = (buttons) => pressable(buttons).map((button) => button.textContent || button.title);
  /** @param {ReturnType<typeof sideButtons>} buttons @param {string} name */
  const press = (buttons, name) => pressable(buttons)[names(buttons).indexOf(name)]?.click();
  const [cross, crossOverThread] = ['Close this side conversation: Codex archives it', 'Close its side conversation: Codex archives it'];

  overThread.show(garden({ side: 'tomato' }), undefined);
  overSide.show(garden({ side: 'tomato' }), undefined);
  const visible = { thread: names(overThread), side: names(overSide) };
  press(overThread, 'Side · What colour is a ripe tomato?');
  press(overSide, 'Thread · Name the vegetable');
  press(overSide, cross);
  // pressed again before it is done
  press(overSide, cross);
  await settled();
  press(overThread, crossOverThread);
  press(overThread, crossOverThread);
  await settled();
  overThread.show(garden({}), undefined);
  overSide.show(garden({}), 'garden');
  const closed = { thread: names(overThread), side: names(overSide) };

  assert.deepEqual(
    { visible, done, closed },
    {
      visible: { thread: ['Side · What colour is a ripe tomato?', crossOverThread], side: ['Thread · Name the vegetable', cross] },
      done: ['go #/tomato', 'go #/garden', 'archive tomato', 'go #/garden', 'archive tomato'],
      closed: { thread: [], side: ['Thread · Name the vegetable'] },
    },
  );
});
