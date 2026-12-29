import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeBox } from '../server/claude-dialog.js';
import { driveStop } from '../server/stop.js';
import { noStash } from '../test-support/agents.js';

/**
 * A stand-in for Claude Code working on a prompt. Esc stops the turn: a prompt Claude had not started on comes back
 * into the box a moment later, wrapped at the terminal's width; otherwise the turn is marked as interrupted. When
 * Claude waits for input, Esc twice clears the box, or opens the rewind menu when the box is empty.
 * @param {object} turn
 * @param {string} turn.prompt
 * @param {boolean} turn.started
 * @param {string} [turn.mark] - of a turn stopped
 * @param {boolean} [turn.asks] - it asks something in the box's place: Esc declines that, and the turn is over
 * @param {string} [turn.typed] - text in the box before Esc
 * @param {boolean} [turn.stuck] - Esc twice does not clear the box
 */
function fakeClaude({ prompt, started, mark = '  ⎿  Interrupted · What should Claude do instead?', asks = false, typed = '', stuck = false }) {
  /** @type {{ mode: 'working' | 'asking' | 'input' | 'menu', box: string, marks: number, refillIn: number, keys: number, escAt: number }} */
  const state = { mode: asks ? 'asking' : 'working', box: typed, marks: 0, refillIn: -1, keys: 0, escAt: -1 };
  const screen = () => {
    // time passes between looks: an Esc before a look and an Esc after it are not a double Esc
    state.escAt = -1;
    if (state.refillIn >= 0 && state.refillIn-- === 0) state.box = prompt;
    if (state.mode === 'menu') return '▔▔▔▔\n Rewind\n Restore the code and/or conversation to the point before…';
    if (state.mode === 'asking') return ['Which colour do you prefer?', '❯ 1. Red', '  2. Green', '  ↑/↓ to navigate · enter to select · esc to cancel'].join('\n');
    const marks = Array.from({ length: state.marks }, () => mark);
    return ['● Earlier answer', ...marks, state.mode === 'working' ? '✶ Doodling…' : '', '────────', ...boxLines(state.box), '────────', '  ⏵⏵ auto mode on'].join('\n');
  };
  return {
    state,
    terminal: {
      pane: 'w1:p1',
      box: claudeBox,
      stash: noStash,
      status: async () => ({ working: 'busy', asking: 'waiting', input: 'idle', menu: 'waiting' })[state.mode],
      read: async () => screen(),
      text: async () => true,
      wait: async () => undefined,
      keys: async (/** @type {string[]} */ ...keys) => {
        for (const key of keys) {
          state.keys++;
          if (key !== 'esc') continue;
          if (state.mode === 'working') {
            state.mode = 'input';
            if (started) state.marks++;
            else state.refillIn = 2;
          } else if (state.mode === 'asking') {
            state.mode = 'input';
          } else if (state.mode === 'input' && state.escAt === state.keys - 1 && !stuck) {
            if (state.box === '') state.mode = 'menu';
            state.box = '';
          }
          state.escAt = state.keys;
        }
        return true;
      },
    },
  };
}

/**
 * The box as Claude Code draws it: "❯ " before the first line, lines wrapped at 40 columns and indented by two spaces.
 * @param {string} text
 */
function boxLines(text) {
  const lines = text.split('\n').flatMap((line) => line.match(/.{1,38}(?:\s|$)/g) ?? ['']);
  return lines.map((line, index) => `${index === 0 ? '❯' : ' '} ${line.trimEnd()}`);
}

const prompt = 'Write a detailed essay about the history of rivers in South America.\nKeep it short.';

/** The prompts of the page, of a session whose transcript has none yet. @param {string[]} sent */
const stopping = (...sent) => ({ sent, unanswered: async () => undefined });

test('driveStop_Should_GiveBackPromptClaudeHadNotStartedOnExactlyAsSentAndEmptyTerminalBox', async () => {
  const claude = fakeClaude({ prompt, started: false });

  const outcome = await driveStop(claude.terminal, stopping('An earlier question', prompt));

  assert.deepEqual(outcome, { ok: true, prompt });
  assert.deepEqual({ mode: claude.state.mode, box: claude.state.box }, { mode: 'input', box: '' });
});

test('driveStop_Should_GiveBackPromptTypedInTerminalAsItsBoxShowsIt', async () => {
  const claude = fakeClaude({ prompt: 'Rename the helper\nand update its callers', started: false });

  const outcome = await driveStop(claude.terminal, stopping('An earlier question'));

  assert.deepEqual(outcome, { ok: true, prompt: 'Rename the helper and update its callers' });
});

/** Turns that give no prompt back. @type {readonly [string, Parameters<typeof fakeClaude>[0]][]} */
const givingNothingBack = [
  ['a turn Claude had started on', { prompt, started: true }],
  ['a turn stopped before its first answer, a message in the queue', { prompt, started: true, mark: '∷ Interrupted · What should Claude do instead?' }],
  ['a turn that waited for an answer', { prompt, started: true, asks: true }],
];
for (const [what, turn] of givingNothingBack) {
  test(`${what} is stopped, and the page is told at once`, async () => {
    const claude = fakeClaude(turn);
    let waited = 0;

    const outcome = await driveStop({ ...claude.terminal, wait: async (/** @type {number} */ ms) => void (waited += ms) }, stopping(prompt));

    assert.deepEqual({ outcome, mode: claude.state.mode }, { outcome: { ok: true, prompt: undefined }, mode: 'input' });
    assert.ok(waited < 1000, `waited ${waited} ms for a prompt that does not come back`);
  });
}

// what stands in the terminal may take every Esc for itself: a program Claude Code has started there, a view the viewer does not know
test('A turn that goes on whatever is pressed is not told stopped', async () => {
  const claude = fakeClaude({ prompt, started: true });
  let pressed = 0;

  const outcome = await driveStop({ ...claude.terminal, keys: async (/** @type {string[]} */ ...keys) => Boolean((pressed += keys.length)) }, stopping(prompt));

  assert.deepEqual(outcome, { ok: false, error: 'asking' });
  assert.ok(pressed < 6, `pressed ${pressed} times`);
});

test('driveStop_Should_LeavePromptInTerminalWhenItsBoxDoesNotEmpty', async () => {
  const claude = fakeClaude({ prompt, started: false, stuck: true });

  const outcome = await driveStop(claude.terminal, stopping(prompt));

  assert.deepEqual(outcome, { ok: false, error: 'box-not-cleared' });
});
