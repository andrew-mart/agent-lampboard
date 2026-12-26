import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createOpenTabs } = await import('../public/view/open-tabs.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);

const now = Date.parse('2026-05-20T12:00:00Z');
const day = 24 * 60 * 60 * 1000;
const gb = 1024 ** 3;
const settled = () => new Promise((resolve) => setImmediate(resolve));

/** @param {string} id @param {Partial<import('../public/model/herdr.js').HerdrPane>} [pane] @returns {import('../public/model/herdr.js').HerdrTab} */
const tabOf = (id, pane = {}) => ({ id, number: 1, label: id, status: 'idle', folder: `/srv/${id}`, panes: [{ id: `${id}:p`, agent: 'claude', status: 'idle', title: `About ${id}`, session: `s-${id}`, size: undefined, activity: 1, ...pane }] });

/**
 * The summary of three tabs — one quiet for ten days, one quiet after a question, a shell — opened from its button.
 * @param {{ endings?: () => Promise<ReadonlyMap<string, import('../public/model/open-tabs.js').Ending> | undefined>, memory?: () => Promise<ReadonlyMap<string, number> | undefined> }} [told]
 */
function summary({ endings = async () => new Map([['s-blog', { words: 'All posts are up.', asks: false }], ['s-shop', { words: 'Deploy it?', asks: true }]]), memory = async () => new Map([['blog', 1.5 * gb], ['shop', gb / 2]]) } = {}) {
  /** @type {import('../public/model/herdr.js').HerdrLayout} */
  const layout = { herdr: true, workspaces: [{ id: 'w1', number: 1, label: 'web', status: 'idle', activeTab: undefined, tabs: [tabOf('blog'), tabOf('shop'), tabOf('shell', { agent: undefined, session: undefined, title: undefined })] }] };
  /** @type {string[]} */
  const opened = [];
  const sessions = ['blog', 'shop'].map((id) => ({ id: `s-${id}`, title: undefined, activeAt: now - 10 * day }));
  const tabs = createOpenTabs({ readEndings: endings, readMemory: memory, now: () => now, rowOf: ({ tab }) => Object.assign(window.document.createElement('span'), { textContent: tab.label }), open: (target) => opened.push(target) }, page.overlays);
  window.document.body.replaceChildren(tabs.button, tabs.element);
  /** @param {import('../public/model/herdr.js').HerdrLayout} lit */
  const herdrShows = (lit) => tabs.show({ lit, sessions, seen: new Map() });
  herdrShows(layout);
  const shown = () => tabs.element.closest('[hidden]') === null;
  const groups = () => [...tabs.element.querySelectorAll('.open-tabs-group')].map((group) => ({ head: group.querySelector('.open-tabs-group-name')?.textContent, rows: [...group.querySelectorAll('.open-tabs-row')].map((row) => [...row.children].map((cell) => cell.textContent)) }));
  return { tabs, layout, herdrShows, shown, groups, opened };
}

test('The summary tells each open tab by its group: what it is, how it ends, its folder, activity and memory', async () => {
  const { tabs, shown, groups } = summary();
  assert.equal(shown(), false);

  tabs.button.click();
  await settled();

  assert.equal(shown(), true);
  assert.deepEqual(groups(), [
    { head: 'Can be closed', rows: [['blogAll posts are up.', '/srv/blog', 'May 10', '1.5 GB']] },
    { head: 'Waiting for your answer', rows: [['shopDeploy it?', '/srv/shop', 'May 10', '512 MB']] },
    { head: 'No agent', rows: [['shell', '/srv/shell', '', '']] },
  ]);
  assert.match(tabs.element.querySelector('.open-tabs-total')?.textContent ?? '', /3 tabs · 2 GB/);
});

test('Without the endings or the memory the tabs are told all the same', async () => {
  const { tabs, groups } = summary({ endings: async () => undefined, memory: async () => undefined });
  tabs.button.click();
  await settled();
  assert.deepEqual(groups().map(({ head, rows }) => [head, rows.map((row) => row[0])]), [['Can be closed', ['blog', 'shop']], ['No agent', ['shell']]]);
});

test('A tab pressed opens, the summary put away', async () => {
  const { tabs, shown, opened } = summary();
  tabs.button.click();
  await settled();
  const cell = tabs.element.querySelector('.open-tabs-row .open-tabs-folder');
  assert.ok(cell instanceof window.HTMLElement);

  cell.click();

  assert.deepEqual([shown(), opened], [false, ['#/s-blog']]);
});

// Escape puts the summary away and the agent goes on, wherever the focus went from it; so do ✕ and a press beside it — not
// its words selected by a mouse let go beside it. The focus is in it meanwhile, for the keys to scroll it, and goes back to
// its button, which has none in Safari as it is pressed
test('Escape, ✕ or a press beside it puts the summary away', async () => {
  const { tabs, shown } = summary();
  /** @param {() => void} act */
  const openAfter = async (act) => {
    page.press(tabs.button, { takesFocus: false });
    await settled();
    const isIn = tabs.element.contains(window.document.activeElement);
    act();
    return { open: shown(), focus: isIn && window.document.activeElement === tabs.button };
  };

  const seen = {
    inIt: await openAfter(() => void page.escape()),
    behindIt: await openAfter(() => void page.escape(window.document.body)),
    cross: await openAfter(() => page.press(tabs.element.querySelector('.open-tabs-close'))),
    beside: await openAfter(() => page.press(tabs.element)),
    selecting: await openAfter(() => page.press(tabs.element.querySelector('.open-tabs-head'), { letGoOn: tabs.element })),
    onIt: await openAfter(() => page.press(tabs.element.querySelector('.open-tabs-head'))),
  };

  const [away, stays] = [{ open: false, focus: true }, { open: true, focus: false }];
  assert.deepEqual({ ...seen, agentStopped: page.agentStopped() }, { inIt: away, behindIt: away, cross: away, beside: away, selecting: stays, onIt: stays, agentStopped: 0 });
});

test('A tab closed meanwhile leaves the summary, the rest staying', async () => {
  const { tabs, layout, herdrShows, groups } = summary();
  tabs.button.click();
  await settled();
  const [workspace] = layout.workspaces;
  assert.ok(workspace);

  herdrShows({ ...layout, workspaces: [{ ...workspace, tabs: workspace.tabs.slice(1) }] });

  assert.deepEqual(groups().map(({ head }) => head), ['Waiting for your answer', 'No agent']);
});
