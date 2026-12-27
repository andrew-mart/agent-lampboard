import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { parseHistory } from '../public/model/history.js';
import { parseSessions } from '../public/model/session-list.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
const { createContinueButton } = await import('../public/view/continue-button.js');

/** @param {Partial<import('../public/model/herdr.js').HerdrPane> & { id: string }} pane */
const paneOf = (pane) => ({ agent: /** @type {const} */ ('claude'), status: /** @type {const} */ ('idle'), title: undefined, session: undefined, size: undefined, activity: undefined, ...pane });
/** A workspace herdr brought back after a restart: a tab with Claude Code in it, the others with nothing running. */
const restarted = {
  id: 'w2',
  number: 2,
  label: 'web',
  status: /** @type {const} */ ('idle'),
  activeTab: 'w2:t1',
  tabs: [
    { id: 'w2:t1', number: 1, label: 'tests', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'running', session: 's1' })] },
    ...['deploy', 'docs', 'notes', 'moved', 'scratch'].map((label, index) => ({
      id: `w2:t${index + 2}`, number: index + 2, label, status: /** @type {const} */ ('unknown'), folder: label === 'notes' ? 'D:/notes' : 'D:/web', panes: [paneOf({ id: label, agent: undefined })],
    })),
  ],
};
const layout = { herdr: true, workspaces: [restarted] };
const history = parseHistory({
  s1: { workspace: 'web', tab: 'tests', open: true },
  s2: { workspace: 'web', tab: 'deploy', open: false },
  s3: { workspace: 'web', tab: 'docs', open: false },
  s4: { workspace: 'web', tab: 'moved', open: true },
});
const sessions = parseSessions([
  { id: 's2', project: 'web', modifiedAt: 1, size: 1, activeAt: 1, title: 'Ship the release', agent: 'codex' },
  { id: 's5', project: 'notes', modifiedAt: 1, size: 1, activeAt: 1, title: 'Tidy the notes', cwd: 'D:/notes' },
]);
/** @type {(tab: string) => Promise<import('../public/model/herdr-commands.js').Done>} */
const goesOn = async () => ({ ok: true });

// An open tab with nothing running in it goes on with the conversation that ran in it, or in its folder; a tab with an agent
// in it, one whose conversation runs in another tab by now, or one with nothing to go on with, offers nothing
test('Continue is offered in a tab with nothing running in it, and names what it goes on with', () => {
  /** @param {string} pane */
  const offeredIn = (pane) => {
    const going = createContinueButton({ kind: 'pane', id: pane }, goesOn);
    going.show({ layout, history, sessions });
    return going.element.hidden ? undefined : going.element.querySelector('button')?.title;
  };

  assert.deepEqual(['deploy', 'docs', 'notes', 'moved', 'scratch', 'running', 'closed'].map(offeredIn), [
    'Codex resumes “Ship the release”, the conversation that ran here last',
    'Claude Code resumes “a conversation”, the conversation that ran here last',
    "Claude Code resumes “Tidy the notes”, the latest conversation of this tab's folder, as claude --continue does",
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

test('Continue has the tab go on, says so if it does not, and can be pressed again; with another tab to go on in it says nothing', async () => {
  /** @type {string[]} */
  const asked = [];
  const going = createContinueButton({ kind: 'pane', id: 'deploy' }, async (tab) => (asked.push(tab), { ok: false, error: 'failed' }));
  const button = going.element.querySelector('button');
  const said = () => [...going.element.querySelectorAll('.continue-tab-failed')].filter((told) => told instanceof window.HTMLElement && !told.hidden).map((told) => told.textContent);
  const settled = () => new Promise((done) => setTimeout(done, 0));
  going.show({ layout, history, sessions });

  for (let time = 0; time < 2; time += 1) {
    button?.click();
    // herdr is looked at while it is at that, and a press meanwhile asks for nothing more
    going.show({ layout, history, sessions });
    button?.click();
    await settled();
  }
  going.show({ layout, history, sessions });
  const refused = said();
  const moved = { ...restarted, tabs: restarted.tabs.map((tab) => (tab.label === 'deploy' ? { ...tab, id: 'w3:t1' } : tab)) };
  going.show({ layout: { herdr: true, workspaces: [moved] }, history, sessions });

  assert.deepEqual([asked, refused, said()], [['w2:t2', 'w2:t2'], ['Not continued: something runs in this tab, or its conversation runs already.'], []]);
});
