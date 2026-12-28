import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptTrust, trustDialogOf } from '../server/trust.js';

/** Claude Code 2's dialog, as a terminal shows it, the cursor on the answer given. */
const dialog = (/** @type {'no' | 'yes'} */ cursor) =>
  [
    ' Accessing workspace:',
    '',
    ' /home/ann',
    '',
    ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source',
    " Claude Code'll be able to read, edit, and execute files here.",
    '',
    ' Security guide',
    '',
    cursor === 'no' ? ' ❯ No, exit' : '   No, exit',
    cursor === 'yes' ? ' ❯ Yes, I trust this folder' : '   Yes, I trust this folder',
    '',
    ' Enter to confirm · Esc to cancel',
  ].join('\n');

/** Antigravity CLI's dialog, as its terminal shows it: the cursor opens on yes. */
const agyDialog = [
  '      ▄▀▀▄        Antigravity CLI 1.5.9',
  '   ▄▀▀    ▀▀▄     ~/shop',
  '',
  'Do you trust the contents of this project?',
  'agy may read and run files in ~/shop.',
  '',
  '> Yes, I trust this folder',
  '  No, exit',
  '',
  '  ↑/↓ Navigate · enter Confirm',
].join('\n');

/** Claude Code's box, under what was said. */
const box = ['─'.repeat(40), '❯ ', '─'.repeat(40), '  ⏵⏵ accept edits on (shift+tab to cycle)'];

// The question whether to trust the folder is told by its answers, and where the cursor stands — on no, as Claude Code
// opens it, or on yes, as Antigravity CLI and older Claude Code ("Yes, proceed") do; an agent at work asks nothing,
// though a prompt on its screen names the question, or an answer quotes all of it. One left in view by an agent before is over
// that of the next
test('trustDialogOf_Should_FindQuestionAndWhereCursorStands', () => {
  assert.deepEqual(
    [
      dialog('no'),
      dialog('yes'),
      ' Do you trust the files in this folder?\n\n ❯ 1. Yes, proceed\n   2. No, exit\n',
      agyDialog,
      ' ✻ Welcome to Claude Code!\n\n > \n   ? for shortcuts',
      ' > add autotrust this folder in agy\n\n ? for shortcuts',
      [dialog('yes'), '', ...box].join('\n'),
      [dialog('yes'), 'ann@box:~$ claude', dialog('no')].join('\n'),
    ].map(trustDialogOf),
    [{ cursor: 'no' }, { cursor: 'yes' }, { cursor: 'yes' }, { cursor: 'yes' }, undefined, undefined, undefined, { cursor: 'no' }],
  );
});

/** herdr with a pane that shows its shell, and then that. @param {string} screen */
function paneShowing(screen) {
  let looks = 0;
  /** @type {import('../server/composer.js').RunHerdr} */
  const run = async () => ({ ok: true, json: undefined, text: looks++ === 0 ? 'ann@box:~$ claude-fast' : screen });
  return { run, looks: () => looks };
}
/** What test/session-panes.test.js has: the answer to the question. */
const panes = { takeIn: async () => assert.fail('there is nothing to answer') };

// Claude Code that asks nothing is at its box. It is watched no longer
test('acceptTrust_Should_AnswerNothing_When_AgentStartsWithoutAsking', async (t) => {
  // the watch keeps no process running, and there is nothing else here that does
  const running = setInterval(() => undefined, 1000);
  t.after(() => clearInterval(running));
  const pane = paneShowing(' ✻ Welcome to Claude Code!\n\n > \n   ? for shortcuts');

  const outcome = await acceptTrust(pane.run, panes, 'w1:p3', { looks: 5, stepMs: 1 });

  assert.deepEqual({ outcome, looks: pane.looks() }, { outcome: 'not-asked', looks: 2 });
});

// An agent that neither asks nor tells that it is at work is watched for half a minute. A viewer closed meanwhile ends at once
test('Watching a pane for the question keeps no process running', async () => {
  const timers = () => process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length;
  const before = timers();

  void acceptTrust(paneShowing('').run, panes, 'w1:p2', { looks: 2, stepMs: 50 });
  await new Promise(setImmediate);

  assert.equal(timers(), before);
});
