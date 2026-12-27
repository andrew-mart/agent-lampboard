import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { lockForReading, lockForReplacing } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { createCutWatch, createHeldCuts } from '../server/prompt-cuts.js';

const notes = ' Keep the notes short and clear.'.repeat(12);
const first = `1. Check the totals of last month.${notes}`;
const second = `2. Round the taxes to cents.${notes}`;
const third = `3. Send the report to the team.${notes}`;
/** A prompt longer than Claude Code's read of its terminal, 1,024 bytes: it comes in several reads. */
const sent = [first, second, third].join('\n');
const cut = [first, third].join('\n');
/** Another long one. */
const other = `${third} And archive it.`.repeat(3);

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

test('A long prompt is watched for though the one before it is there by then', async () => {
  const { watch, done } = watched({ s1: [[sent], [cut]] });

  await watch('s1', sent, 0);
  await watch('s1', sent, 1);

  assert.deepEqual(done, [['s1', { text: sent, cut: whatIsGone }], 's1 stopped']);
});

/** The prompts held as cut short, in this order. @param {readonly unknown[]} done */
const heldIn = (done) => done.flatMap((one) => (Array.isArray(one) ? [one[1].text] : []));

// what is sent next may be made of its words: the reader took a sentence out of it
test('A prompt that the agent gave back is looked for no more, and the next one is not taken for it cut short', async () => {
  for (const words of [sent, `Fix the build first\n\n${sent.replaceAll('\n', '\n  ')}`]) {
    const { watch, givenBack, done } = watched({ s1: [[], [cut], [other.slice(500)]] });
    const watching = [watch('s1', sent, 0), watch('s1', other, 0)];

    givenBack('s1', words);
    await Promise.all(watching);

    assert.deepEqual(heldIn(done), [other]);
  }
});

// Claude Code puts a \ into a tag that somebody's words speak of. As they are read of its transcript there is none, and one that its writer
// had put there is gone as well
test('A prompt that quotes the tags about a pasted text is known by what was written down of it: whole, given back, or cut short', async () => {
  const quoting = `Why does it write <\\pasted_content id="0cf2"> there?\n${sent}`;
  const [whole, short] = [quoting, `Why does it write <\\pasted_content id="0cf2"> there?\n${cut}`].map((words) => words.replace('<\\', '<'));
  const { watch, givenBack, done } = watched({ whole: [[whole ?? '']], back: [[], [short ?? '']], cut: [[short ?? '']] });

  const watching = ['whole', 'back', 'cut'].map((session) => watch(session, quoting, 0));
  givenBack('back', `Fix the build first\n\n${whole}`);
  await Promise.all(watching);

  assert.deepEqual(done, [['cut', { text: quoting, cut: whatIsGone }], 'cut stopped']);
});

// The viewer types no control characters (server/herdr.js). Claude Code writes down none of the others that nobody sees, but for those in an
// emoji, and of a letter and its accent the one letter that they make
/** @type {readonly [what: string, sent: string, written: string][]} */
const unseen = [
  ['the colours of a log', '\u001b[31mfailed\u001b[0m', '[31mfailed[0m'],
  ['a form feed', 'dry\fbeds', 'drybeds'],
  ['a byte order mark', 'dry\ufeffbeds', 'drybeds'],
  ['a zero-width space', 'dry\u200bbeds', 'drybeds'],
  ['a soft hyphen', 'wa\u00adter', 'water'],
  ['marks of direction', '\u2066bed 5\u2069 \u200fand 6', 'bed 5 and 6'],
  ['a filler', 'dry\u3164beds', 'drybeds'],
  ['marks of an annotation', 'dry \ufff9beds\ufffaof 5\ufffb', 'dry bedsof 5'],
  ['line ends of other kinds', 'dry\u0085beds\u2028and\u2029pots\rby the wall', 'dry\nbeds\nand\npots\nby the wall'],
  ['an emoji of several', 'ask the \u{1f469}\u200d\u{1f33e} \u2764\ufe0f', 'ask the \u{1f469}\u200d\u{1f33e} \u2764\ufe0f'],
  ['a letter and its accent', 'cafe\u0301', 'caf\u00e9'],
];
for (const [what, said, written] of unseen) {
  test(`A prompt with ${what} in it is known by what was written down of it: whole, given back, or cut short`, async () => {
    const [whole, short] = [`${written}\n${sent}`, `${written}\n${cut}`];
    const prompt = `${said}\n${sent}`;
    const { watch, givenBack, done } = watched({ whole: [[whole]], back: [[], [short]], cut: [[short]] });

    const watching = ['whole', 'back', 'cut'].map((session) => watch(session, prompt, 0));
    givenBack('back', whole);
    await Promise.all(watching);

    assert.deepEqual(done, [['cut', { text: prompt, cut: whatIsGone }], 'cut stopped']);
  });
}

test('A prompt given back and sent again, which then comes cut short, is held once', async () => {
  const { watch, givenBack, done } = watched({ s1: [[], [], [cut]] });
  const watching = watch('s1', sent, 0);
  givenBack('s1', sent);

  await Promise.all([watching, watch('s1', sent, 0)]);

  assert.deepEqual(done, [['s1', { text: sent, cut: whatIsGone }], 's1 stopped']);
});

test('After a prompt that comes in one read was refused a long one is looked for as ever', async () => {
  const { watch, notSent, done } = watched({ s1: [[cut]] });
  await watch('s1', 'Go on', 0);
  notSent('s1', 'Go on');

  await watch('s1', sent, 0);

  assert.deepEqual(heldIn(done), [sent]);
});

// they wait in the queue of the agent together, and each may be made of the words of another one
test('Each prompt is looked for until it is there, whole or cut short, and is not taken for another one that lost a piece', async () => {
  const longer = `${sent}\n4. Archive it.`;
  /** What was sent, what each look finds, and which of them came cut short. @type {(readonly [string[], string[][], string[]])[]} */
  const cases = [
    [[sent, longer], [[], [sent], [], [longer]], []],
    [[sent, other], [[], [sent], [cut], [other.slice(500)]], [other]],
    [[sent, other], [[cut], [cut]], [sent]],
    // it came in one read: with a piece gone it is another prompt, typed in the terminal
    [[sent, first], [[first], [sent]], []],
    [[sent, 'Then commit, and push it'], [['Then commit'], [sent]], []],
  ];

  for (const [prompts, looks, cutShort] of cases) {
    const { watch, done } = watched({ s1: looks });
    await Promise.all(prompts.map((prompt) => watch('s1', prompt, 0)));
    assert.deepEqual(heldIn(done), cutShort);
  }
});

/** The prompts held in a file of the test's. Each call of open is a viewer started on it. */
function heldCuts() {
  const file = join(tempDir('prompt-cuts-'), 'cut-prompts.json');
  return { file, open: () => createHeldCuts(file, { startsOver: true }) };
}
const checks = { text: '1. Check the totals.', cut: whatIsGone };
const sends = { text: '3. Send the report.', cut: whatIsGone };

test('Of prompts cut short one after another each is held until a page has taken that one, the same words twice too, by a viewer started anew as well', async () => {
  const { open } = heldCuts();
  const before = open();
  for (const session of ['s2', 's1']) for (const one of [checks, checks, sends]) await before.hold(session, one);
  const viewer = open();

  const taken = [];
  for (let one = await viewer.first('s1'); one !== undefined; one = await viewer.first('s1')) {
    taken.push(one);
    // told twice, its first answer having been lost
    for (let times = 0; times < 2; times += 1) await viewer.take('s1', one.id);
  }

  assert.deepEqual(taken.map(({ id, ...one }) => one), [checks, checks, sends]);
  assert.equal(new Set(taken.map(({ id }) => id)).size, 3);
  assert.deepEqual([await open().first('s1'), (await open().first('s2'))?.text], [undefined, checks.text]);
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
    await viewer.take('s1', id);
    assert.deepEqual([locked?.id, first], [id, { text: sent, cut: whatIsGone }]);
    assert.equal((await viewer.first('s1'))?.text, 'Then commit');
  }
});
