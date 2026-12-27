import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { lockForReading, lockForReplacing } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { createCutWatch, createHeldCuts } from '../server/prompt-cuts.js';

const notes = ' Keep the notes short and clear.'.repeat(12);
const [first, second, third] = ['1. Check the totals of last month.', '2. Round the taxes to cents.', '3. Send the report to the team.'].map((line) => `${line}${notes}`);
/** A prompt longer than Claude Code's read of its terminal, 1,024 bytes: it comes in several reads. */
const sent = [first, second, third].join('\n');
const cut = [first, third].join('\n');

/**
 * Sessions under watch, in which the agents write down what a test has them write, a look at a time.
 * @param {Readonly<Record<string, readonly (readonly string[])[]>>} written — by the session, what each look finds
 */
function watched(written) {
  /** What was held as cut short, and which session stopped, in this order. @type {unknown[]} */
  const done = [];
  let clock = 0;
  const watch = createCutWatch({
    written: async (session, mark) => ({ prompts: written[session]?.[mark] ?? [], mark: mark + 1 }),
    hold: async (session, one) => void done.push([session, one]),
    stop: async (session) => void done.push(`${session} stopped`),
    wait: async (ms) => void (clock += ms),
    now: () => clock,
    pollMs: 100,
    giveUpMs: 1000,
  });
  return { ...watch, done };
}
const whatIsGone = { lost: 413, after: 'notes short and clear.' };

// After a prompt goes into Claude Code's terminal, what Claude Code writes down is read till the prompt comes: written
// whole, it is left be; written with a piece gone — Claude Code lost a read of a long one — the prompt is held whole for a page to
// take, and Claude is stopped once; a prompt typed in the terminal before it is passed over; none coming within the watch,
// nothing is held. A prompt that comes in one read is not watched: it comes whole or not at all
test('cutWatch_Should_StopClaudeAndHoldThePromptWhole_OnlyWhenItIsWrittenDownCutShort', async () => {
  const { watch, done } = watched({ whole: [[], [sent]], cut: [[], ['Fix the build first'], [cut]], silent: [], short: [['1. Check the totals.']] });

  await Promise.all([...['whole', 'cut', 'silent'].map((session) => watch(session, sent, 0)), watch('short', '1. Check the totals.\n2. Round the taxes.', 0)]);

  assert.deepEqual(done, [['cut', { text: sent, cut: whatIsGone }], 'cut stopped']);
});

// what is sent next may be made of its words: the reader took a sentence out of it
test('A prompt that the agent gave back is looked for no more, and the next one is not taken for it cut short', async () => {
  const other = `${third} And archive it.`.repeat(3);
  for (const words of [sent, `Fix the build first\n\n${sent.replaceAll('\n', '\n  ')}`]) {
    const { watch, givenBack, done } = watched({ s1: [[], [cut]] });
    const watching = [watch('s1', sent, 0), watch('s1', other, 0)];

    givenBack('s1', words);
    await Promise.all(watching);

    assert.deepEqual(done, []);
  }
});

test('A prompt given back and sent again, which then comes cut short, is held once', async () => {
  const { watch, givenBack, done } = watched({ s1: [[], [], [cut]] });
  const watching = watch('s1', sent, 0);
  givenBack('s1', sent);

  await Promise.all([watching, watch('s1', sent, 0)]);

  assert.deepEqual(done, [['s1', { text: sent, cut: whatIsGone }], 's1 stopped']);
});

// both wait in the queue of the agent; the one it comes to first has the words of the other but the last sentence
test('A prompt that came whole is not taken for a longer one, sent after it, cut short', async () => {
  const longer = `${sent}\n4. Archive it.`;
  const { watch, done } = watched({ s1: [[], [sent], [], [longer]] });

  await Promise.all([watch('s1', sent, 0), watch('s1', longer, 0)]);

  assert.deepEqual(done, []);
});

/** The prompts held in a file of the test's. Each call of open is a viewer started on it. */
function heldCuts() {
  const file = join(tempDir('prompt-cuts-'), 'cut-prompts.json');
  return { file, open: () => createHeldCuts(file, { startsOver: true }) };
}
const [checks, sends] = ['1. Check the totals.', '3. Send the report.'].map((text) => ({ text, cut: whatIsGone }));

test('Of prompts cut short one after another each is held until a page has taken that one, the same words twice too, by a viewer started anew as well', async () => {
  const { open } = heldCuts();
  const before = open();
  for (const one of [checks, checks, sends]) await before.hold('s1', /** @type {typeof checks & {}} */ (one));
  const viewer = open();

  const taken = [];
  for (let one = await viewer.first('s1'); one !== undefined; one = await viewer.first('s1')) {
    taken.push(one);
    // told twice, its first answer having been lost
    for (let times = 0; times < 2; times += 1) await viewer.take('s1', one.id);
  }

  assert.deepEqual(taken.map(({ id, ...one }) => one), [checks, checks, sends]);
  assert.equal(new Set(taken.map(({ id }) => id)).size, 3);
  assert.deepEqual([await open().first('s1'), await open().first('s2')], [undefined, undefined]);
});

// Another program may hold the file, as on Windows, or the disk is full
test('A prompt cut short is held though it cannot be written down, for as long as the viewer runs, and is written down once it can', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  for (const lock of [lockForReading, lockForReplacing]) {
    const { file, open } = heldCuts();
    const viewer = open();
    const letGo = lock(t, file);

    await viewer.hold('s1', { text: sent, cut: whatIsGone });
    const locked = await viewer.first('s1');
    letGo();
    await viewer.hold('s1', { text: 'Then commit', cut: whatIsGone });

    const { id, ...first } = (await open().first('s1')) ?? {};
    assert.deepEqual([locked?.id, first], [id, { text: sent, cut: whatIsGone }]);
  }
});
