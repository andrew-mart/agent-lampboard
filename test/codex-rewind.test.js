import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexBox } from '../server/codex-box.js';
import { codexBrowsedPrompt } from '../server/codex-screen.js';
import { driveCodexRewind } from '../server/codex-rewind.js';
import { noStash } from '../test-support/agents.js';

const placeholder = 'Ask Codex to do anything';
const footers = {
  idle: '  ? for shortcuts',
  primed: '  esc again to edit previous message',
  browsing: '  Browsing · ↑↓/jk ←→/hl · ctrl+t details · ↵ rewind · esc back',
};

/** How many lines of a prompt there is room for over its box. */
const room = 5;
const rule = '─'.repeat(40);

/**
 * A fake Codex with these prompts sent, answered each: Esc twice browses its prompts — the newest first, ← an
 * older one, → a newer one, the one browsed drawn in reverse video, of one with more lines than there is room for the first —
 * Enter reverts the conversation to before it and puts it back into the box, Esc leaves.
 * @param {readonly string[]} prompts
 */
function fakeCodex(prompts) {
  let sent = [...prompts];
  /** @type {'idle' | 'primed' | 'browsing'} */
  let mode = 'idle';
  let browsed = 0;
  let box = '';
  let reverted = false;
  /** @type {string[]} */
  const keys = [];
  /** @param {string} prompt @param {boolean} isReverse */
  const drawn = (prompt, isReverse) => prompt.split('\n').map((line, at) => `${at === 0 ? '›' : ' '} ${isReverse ? `\u001b[7m${line}\u001b[0m` : line}`);
  /** @param {boolean} styled */
  const conversation = (styled) => {
    const isBrowsed = (/** @type {number} */ at) => mode === 'browsing' && at === browsed;
    const tall = sent.find((prompt, at) => isBrowsed(at) && prompt.split('\n').length > room);
    if (tall !== undefined) return drawn(tall, styled).slice(0, room);
    return ['  >_ OpenAI Codex (v0.179.0)', ...sent.flatMap((prompt, at) => [...drawn(prompt, styled && isBrowsed(at)), '', `• answer ${at + 1}`, ''])];
  };
  /** @param {boolean} styled */
  const screen = (styled) =>
    [
      ...conversation(styled),
      ...(reverted ? ['• Conversation reverted to this point. File changes are unchanged.'] : []),
      '',
      rule,
      ...drawn(box === '' ? placeholder : box, false),
      rule,
      '  ~ · GPT-6-Astra low',
      footers[mode],
    ].join('\n');
  const terminal = {
    pane: 'w4:p1',
    box: codexBox,
    stash: noStash,
    status: async () => 'idle',
    read: async () => screen(false),
    styled: async () => screen(true),
    wait: async () => undefined,
    /** @param {...string} pressed */
    keys: async (...pressed) => {
      for (const key of pressed) {
        keys.push(key);
        if (key === 'esc') {
          if (mode === 'idle' && box === '' && sent.length > 0) mode = 'primed';
          else if (mode === 'primed') {
            mode = 'browsing';
            browsed = sent.length - 1;
          } else mode = 'idle';
        } else if (mode === 'primed') mode = 'idle';
        if (mode === 'browsing' && key === 'left') browsed = Math.max(0, browsed - 1);
        if (mode === 'browsing' && key === 'right') browsed = Math.min(sent.length - 1, browsed + 1);
        if (mode === 'browsing' && key === 'enter') {
          box = sent[browsed] ?? '';
          sent = sent.slice(0, browsed);
          reverted = true;
          mode = 'idle';
        }
        if (key === 'backspace') box = box.slice(0, -1);
      }
      return true;
    },
    /** @param {string} text */
    text: async (text) => {
      box += text;
      return true;
    },
  };
  return { terminal, keys, sent: () => sent, box: () => box };
}

const prompts = ['Reply with the single word one.', 'Reply with the single word two.', 'Reply with the single word three.'];

// The prompt Codex shows browsed is the one drawn in reverse video. Of one taller than the room over the box a part shows alone:
// its end, with no mark before it, at the top of the screen; or its beginning, down to the box
test('codexBrowsedPrompt_Should_ReadPromptDrawnInReverseVideo_AndTellWhetherItIsWhole', () => {
  const mark = '\u001b[0m\u001b[1m\u001b[2m› \u001b[0m';
  const browsed = (/** @type {string} */ text, start = '\u001b[0m  ') => `${start}\u001b[0m\u001b[7m${text}\u001b[0m   \r`;
  const box = [' \r', `\u001b[2m${rule}\u001b[0m\r`, `${mark}\u001b[2m${placeholder}\u001b[0m\r`, `\u001b[2m${rule}\u001b[0m\r`];
  const answer = [' \r', '• Two.\r', ...box];
  const one = `${mark}Reply with the single word one.\r`;
  /** @type {readonly (readonly string[])[]} */
  const screens = [
    [one, browsed('Reply with two words:', mark), browsed('one and two.'), ...answer],
    [browsed('Reply with two words:'), browsed('one and two.'), ...answer],
    [' \r', browsed('Reply with two words:', mark), browsed('one and two.'), ...box],
    [one, ...answer],
  ];

  assert.deepEqual(screens.map((lines) => codexBrowsedPrompt(lines.join('\n'))), [
    { text: 'Reply with two words: one and two.', isWhole: true },
    { text: 'Reply with two words: one and two.', isWhole: false },
    { text: 'Reply with two words: one and two.', isWhole: false },
    undefined,
  ]);
});

// Rewound from the page, Codex goes back to before the prompt: browsed to it — the one browsed checked by its text
// before Enter — reverted, and the prompt it puts back into its box taken out for the page's
test('driveCodexRewind_Should_RevertToBeforePrompt_CheckedByItsText', async () => {
  const codex = fakeCodex(prompts);

  const outcome = await driveCodexRewind(codex.terminal, { stepsUp: 2, prompt: 'Reply with the single word two.' });

  assert.deepEqual({ outcome, sent: codex.sent(), box: codex.box() }, { outcome: { ok: true, restoredPrompt: true }, sent: ['Reply with the single word one.'], box: '' });
});

// Codex may list a prompt the count did not — a message sent while it worked: the neighbours are tried by their text;
// a prompt it does not list at all is not rewound to — it leaves browsing, nothing reverted
test('driveCodexRewind_Should_FindPromptCountedOffByOne_AndRevertNothingWhenItIsNotThere', async () => {
  const counted = fakeCodex([...prompts, 'and also this']);
  const missing = fakeCodex(prompts);

  const found = await driveCodexRewind(counted.terminal, { stepsUp: 2, prompt: 'Reply with the single word two.' });
  const notThere = await driveCodexRewind(missing.terminal, { stepsUp: 1, prompt: 'Reply with the single word four.' });

  assert.deepEqual(
    { found, counted: counted.sent(), notThere, missing: missing.sent(), left: (await missing.terminal.read()).includes('Browsing') },
    { found: { ok: true, restoredPrompt: true }, counted: ['Reply with the single word one.'], notThere: { ok: false, error: 'message-not-found' }, missing: prompts, left: false },
  );
});

// The prompt browsed is checked by its whole text: a neighbour that begins with it — "ok" and the "ok, and add tests too" sent
// while Codex worked — is not the one rewound to, nor is one it begins with
test('driveCodexRewind_Should_NotRevertToNeighbour_When_OneOfTheTwoOnlyBeginsWithTheOther', async () => {
  const [first, short, long] = ['Reply with the single word one.', 'ok', 'ok, and add tests too'];
  const [shortBefore, longBefore] = [fakeCodex([first, short, long]), fakeCodex([first, long, short])];

  const outcomes = [await driveCodexRewind(shortBefore.terminal, { stepsUp: 1, prompt: short }), await driveCodexRewind(longBefore.terminal, { stepsUp: 1, prompt: long })];

  assert.deepEqual({ outcomes, sent: [shortBefore.sent(), longBefore.sent()] }, { outcomes: outcomes.map(() => ({ ok: true, restoredPrompt: true })), sent: [[first], [first]] });
});

test('driveCodexRewind_Should_RevertToAPromptTallerThanTheRoomForIt', async () => {
  const tall = Array.from({ length: 12 }, (_, at) => `Water bed ${at + 1}`).join('\n');
  const codex = fakeCodex([...prompts, tall]);

  const outcome = await driveCodexRewind(codex.terminal, { stepsUp: 1, prompt: tall });

  assert.deepEqual({ ok: outcome.ok, sent: codex.sent() }, { ok: true, sent: prompts });
});
