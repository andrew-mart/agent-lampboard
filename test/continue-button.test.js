import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
const { continueOffer, createContinueButton } = await import('../public/view/continue-button.js');

/** @param {Partial<import('../public/model/herdr.js').HerdrPane> & { id: string }} pane */
const paneOf = (pane) => ({ agent: /** @type {const} */ ('claude'), status: /** @type {const} */ ('idle'), title: undefined, session: undefined, size: undefined, activity: undefined, ...pane });
/** A workspace herdr brought back after a restart: a tab with Claude Code in it, two with nothing running. */
const restarted = {
  id: 'w2',
  number: 2,
  label: 'web',
  status: /** @type {const} */ ('idle'),
  activeTab: 'w2:t1',
  tabs: [
    { id: 'w2:t1', number: 1, label: '1', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w2:p1', session: 's1' })] },
    { id: 'w2:t4', number: 4, label: 'deploy', status: /** @type {const} */ ('unknown'), folder: 'D:/web', panes: [paneOf({ id: 'w2:p4', agent: undefined })] },
    { id: 'w2:t5', number: 5, label: 'scratch', status: /** @type {const} */ ('unknown'), panes: [paneOf({ id: 'w2:p5', agent: undefined })] },
  ],
};
const layout = { herdr: true, workspaces: [restarted] };
/** @type {import('../public/view/continue-button.js').Continuing} */
const continuing = ({ workspace, tab, folder }) => (workspace === 'web' && tab === 'deploy' && folder === 'D:/web' ? { title: 'Resume “Ship the release”, the conversation that ran here last' } : undefined);

// An open tab with nothing running in it — as herdr brings tabs back after a restart of the computer — is offered to go
// on with the conversation that ran in it, or in its folder; a tab with an agent in it, or with nothing to go on with,
// is offered nothing
test('continueOffer_Should_OfferTabWithNothingInIt_WhatItWouldGoOnWith', () => {
  assert.deepEqual(
    [{ kind: /** @type {const} */ ('pane'), id: 'w2:p4' }, { kind: /** @type {const} */ ('pane'), id: 'w2:p5' }, { kind: /** @type {const} */ ('pane'), id: 'w2:p1' }].map((opened) => continueOffer(layout, opened, continuing)),
    [{ tab: 'w2:t4', title: 'Resume “Ship the release”, the conversation that ran here last' }, undefined, undefined],
  );
});

// Continue shows what it goes on with on its hover — named anew once the page knows it — and a press asks for it; one
// not started is told beside it; nothing offered, it is gone
test('continueButton_Should_AskForTheTabToGoOn_TellingWhyNot', async () => {
  /** @type {string[]} */
  const asked = [];
  const outcomes = [{ ok: false, error: 'failed' }, { ok: true }];
  const going = createContinueButton(async (tab) => {
    asked.push(tab);
    return /** @type {import('../public/model/herdr-commands.js').Done} */ (outcomes.shift() ?? { ok: true });
  });
  const button = going.element.querySelector('.continue-tab');
  const told = going.element.querySelector('.continue-tab-failed');
  assert.ok(button instanceof window.HTMLButtonElement && told instanceof window.HTMLElement);
  const settled = () => new Promise((done) => setTimeout(done, 0));

  going.show({ tab: 'w2:t4', title: 'Claude Code resumes “a conversation”, the conversation that ran here last' });
  going.show({ tab: 'w2:t4', title: 'Claude Code resumes “Ship the release”, the conversation that ran here last' });
  const hover = button.title;
  button.click();
  await settled();
  const refused = { told: told.hidden ? undefined : told.textContent, pressable: !button.disabled };
  button.click();
  await settled();
  going.show(undefined);

  assert.deepEqual(
    { hover, refused, asked, gone: going.element.hidden },
    {
      hover: 'Claude Code resumes “Ship the release”, the conversation that ran here last',
      refused: { told: 'Not continued: something runs in this tab, or its conversation runs already.', pressable: true },
      asked: ['w2:t4', 'w2:t4'],
      gone: true,
    },
  );
});
