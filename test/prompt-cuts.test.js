import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCutWatch } from '../server/prompt-cuts.js';

const notes = ' Keep the notes short and clear.'.repeat(12);
const [first, second, third] = ['1. Check the totals of last month.', '2. Round the taxes to cents.', '3. Send the report to the team.'].map((line) => `${line}${notes}`);
/** A prompt longer than Claude Code's read of its terminal, 1,024 bytes: it comes in several reads. */
const sent = [first, second, third].join('\n');
const cut = [first, third].join('\n');

// After a prompt goes into Claude Code's terminal, what Claude Code writes down is read till the prompt comes: written
// whole, it is left be; written with a piece gone — Claude Code lost a read of a long one — Claude is stopped once and
// the prompt is held whole for a page to take; a prompt typed in the terminal before it is passed over; none coming
// within the watch, nothing is held. A prompt that comes in one read is not watched: it comes whole or not at all
test('cutWatch_Should_StopClaudeAndHoldThePromptWhole_OnlyWhenItIsWrittenDownCutShort', async () => {
  /** What each session's transcript has written down since a mark, read after read. @type {Map<string, string[][]>} */
  const reads = new Map([
    ['s-whole', [[], [sent]]],
    ['s-cut', [[], ['Fix the build first'], [cut]]],
    ['s-silent', []],
    ['s-short', [['1. Check the totals.']]],
  ]);
  /** @type {string[]} */
  const stopped = [];
  let clock = 0;
  const watch = createCutWatch({
    written: async (session, mark) => ({ prompts: reads.get(session)?.[mark] ?? [], mark: mark + 1 }),
    stop: async (session) => void stopped.push(session),
    wait: async (ms) => void (clock += ms),
    now: () => clock,
    pollMs: 100,
    giveUpMs: 1000,
  });

  await Promise.all([...['s-whole', 's-cut', 's-silent'].map((session) => watch.watch(session, sent, 0)), watch.watch('s-short', '1. Check the totals.\n2. Round the taxes.', 0)]);
  const held = { whole: watch.held('s-whole'), cut: watch.held('s-cut'), silent: watch.held('s-silent'), short: watch.held('s-short') };
  const id = held.cut?.id;
  watch.take('s-cut', id);

  assert.deepEqual(
    { held, stopped, taken: watch.held('s-cut') },
    { held: { whole: undefined, cut: { id, text: sent, cut: { lost: 413, after: 'notes short and clear.' } }, silent: undefined, short: undefined }, stopped: ['s-cut'], taken: undefined },
  );
});

test('Of prompts cut short one after another each is held until a page has taken that one, the same words twice too', async () => {
  const watch = createCutWatch({ written: async () => ({ prompts: [cut], mark: 0 }), stop: async () => undefined, wait: async () => undefined, now: () => 0, pollMs: 100, giveUpMs: 1000 });
  for (let times = 0; times < 2; times += 1) await watch.watch('s1', sent, 0);

  const first = watch.held('s1');
  watch.take('s1', first?.id);
  // told once more, its answer having been lost
  watch.take('s1', first?.id);
  const second = watch.held('s1');
  watch.take('s1', second?.id);

  assert.deepEqual([first?.text, second?.text, watch.held('s1')], [sent, sent, undefined]);
  assert.notEqual(second?.id, first?.id);
});

/**
 * A session under watch, in which the agent writes down what a test has it write, a look at a time.
 * @param {readonly (readonly string[])[]} looks — what is written down by each of them
 */
function watched(looks) {
  /** @type {string[]} */
  const stops = [];
  let clock = 0;
  const watch = createCutWatch({
    written: async (_session, mark) => ({ prompts: looks[mark] ?? [], mark: mark + 1 }),
    stop: async (session) => void stops.push(session),
    wait: async (ms) => void (clock += ms),
    now: () => clock,
    pollMs: 100,
    giveUpMs: 1000,
  });
  return { watch, stops };
}

// what is sent next may be made of its words: the reader took two sentences out of it
test('A prompt that the agent gave back is looked for no more, and the next one is not taken for it cut short', async () => {
  const other = `${third} And archive it.`.repeat(3);
  for (const givenBack of [sent, `Fix the build first\n\n${sent.replaceAll('\n', '\n  ')}`]) {
    const { watch, stops } = watched([[], [cut]]);
    const watching = watch.watch('s1', sent, 0);
    const alongside = watch.watch('s1', other, 0);

    watch.givenBack('s1', givenBack);
    await Promise.all([watching, alongside]);

    assert.deepEqual([stops, watch.held('s1')], [[], undefined]);
  }
});

test('A prompt given back and sent again, which then comes cut short, is held once', async () => {
  const { watch, stops } = watched([[], [], [cut]]);
  const first = watch.watch('s1', sent, 0);
  watch.givenBack('s1', sent);

  await Promise.all([first, watch.watch('s1', sent, 0)]);
  const held = watch.held('s1');
  watch.take('s1', held?.id);

  assert.deepEqual([held?.text, stops, watch.held('s1')], [sent, ['s1'], undefined]);
});

// both wait in the queue of the agent; the one it comes to first has the words of the other but the last sentence
test('A prompt that came whole is not taken for a longer one, sent after it, cut short', async () => {
  const longer = `${sent}\n4. Archive it.`;
  const { watch, stops } = watched([[], [sent], [], [longer]]);

  await Promise.all([watch.watch('s1', sent, 0), watch.watch('s1', longer, 0)]);

  assert.deepEqual([watch.held('s1'), stops], [undefined, []]);
});
