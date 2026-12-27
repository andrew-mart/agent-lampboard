import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdsQueued, inputBox, isBoxCutAbove, isBoxForShell, plainScreen, shownInBox, showsTranscript, textInBox } from '../server/claude-screen.js';

// Claude Code's prompt box is between two rules; browsing its prompt history it titles the top one — still its box,
// not a menu over it
test('inputBox_Should_ReadBoxBetweenItsRules_TheTopOneTitledWhileHistoryIsBrowsed', () => {
  const plain = ['● Done.', '', '────────────────', '❯ fix the test', '────────────────', '  ⏵⏵ bypass permissions on'].join('\n');
  const browsing = ['● Done.', '', '─── History 89/89 ────────────', '❯ /btw where is it written?', '────────────────', '  ⏵⏵ bypass permissions on'].join('\n');

  assert.deepEqual([inputBox(plain), inputBox(browsing)], ['fix the test', '/btw where is it written?']);
});

// A shell command — ! typed first — has its ! in the mark's place, whatever the footer tells: for some seconds after a paste it is
// how to expand it. Words opened by ! over the keys of a dialog are the dialog's
test('inputBox_Should_ReadShellCommand_WithItsMark', () => {
  const over = (/** @type {string} */ footer) => inputBox(['● Done.', '────────────────', '! npm test', '────────────────', footer].join('\n'));

  assert.deepEqual(
    ['  ! for shell mode', '                         paste again to expand', '  ⏵⏵ auto mode on · esc to interrupt', '  Enter to confirm · Esc to cancel'].map(over),
    ['! npm test', '! npm test', '! npm test', undefined],
  );
});

// A draft with more lines than the box has scrolls in it, the rule over it or under it telling how many are out of view: what
// shows there is known, the draft is not
test('shownInBox_Should_TellThePartInView_OfADraftTallerThanTheBox', () => {
  const end = ['● Done.', '─── ↑ 5 more ─────────', '  water the beans', '  and the tomatoes', '────────────────', '  ⏵⏵ bypass permissions on'].join('\n');
  const start = ['● Done.', '────────────────', '❯ first open the tap,', '  then', '─── ↓ 5 more ─────────', '  ⏵⏵ bypass permissions on'].join('\n');

  const dialog = end.replace('⏵⏵ bypass permissions on', 'Enter to select · Esc to cancel');

  assert.deepEqual([end, start, dialog].map((screen) => [shownInBox(screen), inputBox(screen)]), [['water the beans and the tomatoes', undefined], ['first open the tap, then', undefined], [undefined, undefined]]);
});

const rule = '────────────────';
const footer = '  ⏸ manual mode on                    ctrl+g to edit in VS Code';
const draft = ['  water the beans', '', '    and the peas'];

// Not on the alternate screen, Claude Code draws a draft whole: of one taller than the terminal the rule over it is scrolled away, and
// the draft fills the screen from its first line on
test('A draft taller than the terminal is known by the rule under it alone', () => {
  const taller = [...draft, rule, footer];
  const asTall = ['❯ first open the tap,', ...draft, rule, footer];
  const forTheShell = [...draft, rule, '  ! for shell mode'];
  const fromMark = ['  ! mind the frost', ...draft, rule, footer];

  assert.deepEqual(
    [taller, asTall, forTheShell, fromMark].map((lines) => lines.join('\n')).map((screen) => [shownInBox(screen), inputBox(screen)]),
    [
      ['water the beans  and the peas', undefined],
      ['first open the tap, water the beans  and the peas', 'first open the tap, water the beans  and the peas'],
      // its ! is out of view as well, and the line under the box tells
      ['! water the beans  and the peas', undefined],
      ['! mind the frost water the beans  and the peas', undefined],
    ],
  );
});

// On the alternate screen the box has three lines of a draft at most in a terminal of 13 rows and fewer. With 11 rows or 10 there is no
// room for the rule under three of them, with 9 or 8 none for the last one either
test('A draft goes down to the edge of a low terminal, and is known by the rule over it alone', () => {
  const over = ['  an answer of a few lines, each', '  two blanks in', '', '  ✻ Baked for 3s'];
  const [elevenRows, cut, nineRows, cutInNine] = [
    [rule, '❯ first open the tap,', '  then water the beans', '  and the peas'],
    ['─── ↑ 5 more ───', '  then water the beans', '', '  and the peas'],
    [rule, '❯ first open the tap,', '  then water the beans'],
    ['─── ↑ 5 more ───', '! then water the beans', '  and the peas'],
  ];

  assert.deepEqual(
    [elevenRows, cut, nineRows, cutInNine].map((box) => [...over, ...box].join('\n')).map((screen) => [shownInBox(screen), inputBox(screen), isBoxCutAbove(screen), isBoxForShell(screen)]),
    [
      // whether it has more lines there is no telling
      ['first open the tap, then water the beans and the peas', undefined, false, false],
      ['then water the beans  and the peas', undefined, true, false],
      ['first open the tap, then water the beans', undefined, false, false],
      ['! then water the beans and the peas', undefined, true, true],
    ],
  );
});

// With 9 rows or 8 one line of the draft at most is out of view, which has so many letters as the terminal is wide
test('A draft that goes over the edge of a low terminal is told by the text that begins so and has no more than fits there', () => {
  const inNineRows = [rule, '❯ first open the tap,', '  then water the beans'].join('\n');
  const inView = 'first open the tap,\nthen water the beans';
  const known = [inView, `${inView}\nand the peas`, `${inView}\nand the peas, the pots and the roses`, `Mind this: ${inView}\nand the peas`, undefined];

  assert.deepEqual(known.map((written) => textInBox(inNineRows, { typed: [], written })), [inView, `${inView}\nand the peas`, undefined, undefined, undefined]);
});

// A question may end there as well, the cursor on its last answer, which a rule parts from the first ones; and so does the view of a pane
// that is scrolled up in herdr
test('What ends at the edge of a terminal is no draft for the rule over it', () => {
  const answer = ['  2. Green', '  3. Type something.', rule, '❯ 4. Chat about this'];
  const scrolledUp = [...Array.from({ length: 10 }, (_, at) => `Line ${at + 1}`), rule, '❯ first open the tap,'];

  assert.deepEqual([answer, scrolledUp].map((lines) => shownInBox(lines.join('\n'))), [undefined, undefined]);
});

// An answer of Claude's is two blanks in as well, and may fill the screen over something else that has one rule
/** @type {readonly [what: string, under: readonly string[]][]} */
const underOneRule = [
  ['a question', [' Bash command', '', '   npm test', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel · Tab to amend']],
  ['the view of the conversation', ['  working · Showing detailed transcript · ctrl+o to toggle · ? for shortcuts']],
  ['nothing', ['']],
];
for (const [what, under] of underOneRule) {
  test(`An answer that fills the screen over ${what} is no draft`, () => {
    assert.equal(shownInBox([...draft, rule, ...under].join('\n')), undefined);
  });
}

// A pane may be scrolled up in herdr, with no box in view
test('A conversation is no draft for one rule in it', () => {
  const overIt = ['❯ water the beans', '', '● Done.', rule, footer];
  const itsOwn = [...draft, `  ${rule}`, '  then rake the paths'];

  assert.deepEqual([overIt, itsOwn].map((lines) => shownInBox(lines.join('\n'))), [undefined, undefined]);
});

// What was pasted stands in the box as a mark, which tells the number of its line breaks. A prompt of the page's never does
const list = 'one\ntwo\nthree\nfour\nfive';
/** @type {readonly [what: string, shown: string, written: string | undefined, whole: string | undefined][]} */
const marked = [
  ['a paste alone', '[Pasted text #1 +4 lines]', list, list],
  ['a paste among words', 'Water [Pasted text #3 +4 lines] and tell me', `Water\n${list}\nand tell me`, `Water\n${list}\nand tell me`],
  ['a paste of two long lines', '[Pasted text #1 +1 line]', `${'w'.repeat(500)}\n${'w'.repeat(500)}`, `${'w'.repeat(500)}\n${'w'.repeat(500)}`],
  ['two of them', '[Pasted text #1 +4 lines][Pasted text #2 +4 lines]', `${list}\n${list}`, `${list}\n${list}`],
  ['more than the text has', '[Pasted text #1 +4 lines][Pasted text #2 +4 lines]', list, undefined],
  ['a paste behind other words', 'Mind [Pasted text #1 +4 lines]', `Water\n${list}`, undefined],
  ['a paste before other words', '[Pasted text #1 +4 lines] now', `${list}\nlater`, undefined],
  ['a paste that is not written down yet', '[Pasted text #1 +4 lines]', undefined, undefined],
  // of a very long text put back into it the box shows the beginning and the end
  ['a mark for the middle', 'Water one [...Truncated text #1 +3 lines...] five and tell me', `Water\n${list}\nand tell me`, `Water\n${list}\nand tell me`],
  // the terminal breaks a long word at its edge, and the mark with it
  ['a mark broken at the edge', 'wwwwwwwwww[...Trunca ted text #1 +0 lines...]wwww wwwwww', 'w'.repeat(12_000), 'w'.repeat(12_000)],
  ['words about a mark', 'What is [Pasted text #1 +4 lines]?', 'What is [Pasted text #1 +4 lines]?', 'What is [Pasted text #1 +4 lines]?'],
  ['a mark for the middle, of another', 'Water one [...Truncated text #1 +3 lines...] five and tell me', `Rake\n${list}\nand tell me`, undefined],
];
for (const [what, shown, written, whole] of marked) {
  test(`The text of a box that shows ${what} is told by the transcript`, () => {
    const screen = [rule, `❯ ${shown}`, rule, footer].join('\n');

    assert.equal(textInBox(screen, { typed: ['1\n2\n3\n4\n5\n6\n7\n8\n9\n10'], written }), whole);
  });
}

// Claude Code puts a \ into such a tag, and the terminal breaks the tag at its edge
test('The text of a box that quotes a tag about a pasted text is told by the prompt of the page', () => {
  const screen = [rule, '❯ Why is there', '  a <\\/pasted_con', '  tent id="ab12">?', rule, footer].join('\n');
  const prompt = 'Why is there\na </pasted_content id="ab12">?';

  assert.equal(textInBox(screen, { typed: [prompt], written: undefined }), prompt);
});

// Of messages that the page and the terminal had queued the page knows its own alone, and the first and the last of them may be those
test('Of two texts that a box with a mark may show the one in the transcript counts', () => {
  const screen = [rule, '❯ one [...Truncated text #1 +2 lines...] four', rule, footer].join('\n');

  assert.equal(textInBox(screen, { typed: ['one\ntwo\n\nfour'], written: 'one\ntwo\nthree\nfour' }), 'one\ntwo\nthree\nfour');
});

// The view of the whole conversation is told by its last line, which opens with what Claude is at while it works; the same words
// may stand in the conversation over the box
test('showsTranscript_Should_KnowItsLastLine_AtRestAndAtWork', () => {
  const footers = ['  Showing detailed transcript · ctrl+o to toggle · ? for shortcuts        verbose', '  working · Showing detailed transcript · ctrl+o to toggle · ? for shortcuts'];
  const box = ['────────────────', '❯', '────────────────', '  ⏵⏵ auto mode on'];

  assert.deepEqual([...footers.map((footer) => ['❯ hello', '', '────────────────', footer]), ['It says:', ...footers, ...box]].map((lines) => showsTranscript(lines.join('\n'))), [true, true, false]);
});

// An empty box shows a reply Claude Code suggests — dim or, in a light theme, grey; Tab takes it — which is not in the box until taken:
// read with its styles, the screen shows the box empty. With the cursor in the box its first letter is drawn as any under the cursor.
// Words typed there stay, and the screen reads as herdr's text of it does, its last line ended
test('plainScreen_Should_LeaveSuggestedPromptOutOfBox_ButKeepWordsTyped', () => {
  const rule = '\u001b[2m────────────────\u001b[0m\r';
  /** @param {string} line */
  const screenWith = (line) => ['\u001b[1m●\u001b[0m Тесты запускать?\r', rule, line, rule, '  \u001b[2m⏵⏵ bypass permissions on\u001b[0m\r'].join('\n');
  /** @param {string} line */
  const boxIn = (line) => inputBox(plainScreen(screenWith(line)));
  const cursor = '\u001b[0m\u001b[7m \u001b[0m';
  const faint = ['\u001b[2m', '\u001b[38;2;95;95;95m', '\u001b[38;5;8m', '\u001b[38;5;240m'];
  const suggested = faint.flatMap((style) => [`❯\u00a0\u001b[0m${style}да, запускай тесты\u001b[0m\r`, `❯\u00a0\u001b[0m\u001b[7mд\u001b[0m${style}а, запускай тесты\u001b[0m\r`]);
  const typed = {
    '❯\u00a0\u001b[0m\u001b[7mд\u001b[0mа, запускай тесты\r': 'да, запускай тесты',
    // the mark is grey while Claude works
    '\u001b[0m\u001b[38;2;168;168;168m❯\u00a0\u001b[0mда, запускай тесты\r': 'да, запускай тесты',
    // in the colour that a dark theme has for text
    '❯\u00a0\u001b[0m\u001b[38;2;255;255;255mда, запускай тесты\u001b[0m\r': 'да, запускай тесты',
    [`❯\u00a0\u001b[0m\u001b[38;2;76;76;238m/help${cursor}\r`]: '/help',
    // the rest of an earlier command that begins so, at rest and while Claude works
    [`\u001b[0m\u001b[38;2;253;93;177m! \u001b[0mnpm run${cursor}\u001b[2mtest\u001b[0m\r`]: '! npm run',
    [`\u001b[0m\u001b[38;2;168;168;168m! \u001b[0mnpm i${cursor}\u001b[2mhoses\u001b[0m\r`]: '! npm i',
    // what the command takes is told behind it
    [`❯\u00a0\u001b[0m\u001b[38;2;177;185;249m/effort\u001b[0m ${cursor}\u001b[38;2;168;168;168m[low|high]\u001b[0m\r`]: '/effort',
  };

  assert.deepEqual(suggested.map(boxIn), suggested.map(() => ''));
  assert.deepEqual(Object.keys(typed).map(boxIn), Object.values(typed));
  assert.equal(plainScreen(screenWith('❯\u00a0\u001b[0mда, запускай тесты\r')), ['● Тесты запускать?', '────────────────', '❯\u00a0да, запускай тесты', '────────────────', '  ⏵⏵ bypass permissions on', ''].join('\n'));
});

// The hint is dim or, in a light theme, grey, but for the letter under the cursor. The box's mark before it is grey while Claude works.
// Without colours the hint's words alone tell it
test('A draft that opens with the words of the hint about the queue is a draft, and the hint is none', () => {
  const words = 'Press up to edit queued messages';
  const [plainRule, rule] = ['────────────────', '\u001b[38;2;136;136;136m────────────────\u001b[0m'];
  const cursor = '\u001b[0m\u001b[7mP\u001b[0m';
  const box = (/** @type {readonly string[]} */ ...lines) => ['● Water it.', ...lines, '  ⏸ manual mode on'].join('\n');
  const hints = [
    box(rule, `❯ ${cursor}\u001b[2m${words.slice(1)}\u001b[0m`, rule),
    box(rule, `❯ ${cursor}\u001b[38;2;95;95;95m${words.slice(1)}\u001b[0m`, rule),
    box(rule, `❯ \u001b[2m${words}\u001b[0m`, rule),
    box(rule, `\u001b[0m\u001b[38;2;95;95;95m❯ ${words}\u001b[0m`, rule),
    box(rule, `\u001b[0m\u001b[38;5;240m❯ ${words}\u001b[0m`, rule),
    box(plainRule, `❯ ${cursor}${words.slice(1)}`, plainRule),
    box(plainRule, `❯ ${words}`, plainRule),
  ];
  const drafts = [
    box(rule, `❯ ${words}\u001b[0m\u001b[7m \u001b[0m`, rule),
    box(rule, `❯ ${cursor}${words.slice(1)}`, rule),
    box(rule, `\u001b[0m\u001b[38;2;95;95;95m❯ \u001b[0m${words}`, rule),
    box(rule, `❯ ${words}`, '  what does that mean?', rule),
  ];

  const seen = [...hints, ...drafts].map((styled) => [holdsQueued(styled), inputBox(plainScreen(styled))]);

  assert.deepEqual(seen, [...hints.map(() => [true, '']), [false, words], [false, words], [false, words], [false, `${words} what does that mean?`]]);
});

// A blank screen — a shell cleared — is read as herdr's text of it is: nothing
test('plainScreen_Should_ReadBlankScreenAsNothing', () => {
  assert.equal(plainScreen(''), '');
});
