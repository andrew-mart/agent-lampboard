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
// the side conversation, a chip named by the thread goes back to it, and a button archives it — once pressed again,
// Codex dropping it from its side chats — the page going back to the thread then. Chips and buttons with nowhere to go
// are hidden: a phone shows no title on hover, so the chips say where they go
test('sideButtons_Should_GoBetweenThreadAndSideConversation_ByNamedChips_AndArchiveOnSecondPress', async () => {
  /** @type {string[]} */
  const done = [];
  const go = (/** @type {string} */ hash) => void done.push(`go ${hash}`);
  const actions = {
    address: { go, willLead: () => (/** @type {string} */ hash) => (go(hash), true) },
    archive: async () => { done.push('archive'); return /** @type {const} */ ({ ok: true }); },
    titleOf,
  };
  const overThread = sideButtons('garden', actions);
  const overSide = sideButtons('tomato', actions);
  /** @param {ReturnType<typeof sideButtons>} buttons */
  const shown = (buttons) => [...buttons.chips, buttons.archive].filter((one) => !one.hidden).map((one) => one.textContent || one.className.split(' ').at(-1));

  overThread.show(garden({ side: 'tomato' }), undefined);
  overSide.show(garden({ side: 'tomato' }), undefined);
  const visible = { thread: shown(overThread), side: shown(overSide) };
  for (const chip of overThread.chips) if (!chip.hidden) chip.click();
  for (const chip of overSide.chips) if (!chip.hidden) chip.click();
  overSide.archive.click();
  const afterOnePress = [...done];
  overSide.archive.click();
  await settled();
  overSide.show(garden({}), 'garden');
  const closed = shown(overSide);

  assert.deepEqual(
    { visible, afterOnePress, done, closed },
    {
      visible: { thread: ['Side · What colour is a ripe tomato?'], side: ['Thread · Name the vegetable', 'head-side-archive'] },
      afterOnePress: ['go #/tomato', 'go #/garden'],
      done: ['go #/tomato', 'go #/garden', 'archive', 'go #/garden'],
      closed: ['Thread · Name the vegetable'],
    },
  );
});
