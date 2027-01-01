import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choiceDialog, claudeBox, questionOverDraft } from '../server/claude-dialog.js';
import { factsOf } from '../test-support/dialogs.js';

const rule = '─'.repeat(60);
const footer = 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel';
const tabs = '←  ☐ Colour  ☐ Sizes  ✔ Submit  →';
/** @param {string} screen */
const read = (screen) => factsOf(choiceDialog(screen));
/** The conversation above the dialog: the prompt that asked, with a numbered list in it that is no choice. */
const above = [' ▐▛███▛█   Claude Code v2.1.296', '❯ Ask me two questions:', '  1. a colour', '  2. the sizes', ''];

// A model's name and, after a gap, what it is for: with a gap of its own that is one note still
test('choiceDialog_Should_ShowGptModelPicker', () => {
  const picker = [rule, '  Select model', '  Switch between models.', '', '  1. Default (recommended)', ' > 2. GPT-6 Sol √            Custom model (gpt-6-sol)', ' ↓ 3. GPT-6.1 Sol            Custom model   (gpt-6.1-sol)', '    … +1 model', '', '  Enter to set as default · s to use this session only · Esc to', '  cancel'].join('\n');

  assert.deepEqual(read(picker)?.options, [
    { number: '1', label: 'Default (recommended)', current: false },
    { number: '2', label: 'GPT-6 Sol √', detail: 'Custom model (gpt-6-sol)', current: true },
    { number: '3', label: 'GPT-6.1 Sol', detail: 'Custom model (gpt-6.1-sol)', current: false },
  ]);
});

// The effort line under Claude Code's models tells the level set, one of five, gone along with ← and →; a model with none
// has no levels to pick
test('The Claude model picker tells the effort set under the models', () => {
  const screen = (/** @type {string} */ effort) => ['▔'.repeat(60), '  Select model', '  Your pick is the default for new sessions. For other models, use --model.', '', '  ❯ 1. Default (recommended) ✔  Opus 5.6 · For complex work and everyday tasks', '    2. Sonnet                   Sonnet 5.6 · Most efficient for simpler tasks', '', effort, '', '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'].join('\n');
  const told = [
    ['  ○ Low effort ←/→ to adjust', '[low] medium high xhigh max'],
    ['  ◐ Medium effort (default) ←/→ to adjust', 'low [medium] high xhigh max'],
    ['  ◉ xHigh effort ←/→ to adjust', 'low medium high [xhigh] max'],
    ['  ◈ Max effort ←/→ to adjust', 'low medium high xhigh [max]'],
    ['  Effort is not adjustable for this model', undefined],
  ];
  assert.deepEqual(told.map(([line = '']) => read(screen(line))?.effort?.levels), told.map(([, levels]) => levels));
});

test('A Claude picker with a different session key offers only a way back', () => {
  const screen = [rule, '  Select model', '❯ 1. Sonnet', '  2. Opus', '  ↑/↓ to navigate · ctrl+s to use this session only · enter to save · esc to cancel'].join('\n');
  const dialog = choiceDialog(screen);
  assert.deepEqual([dialog?.options, dialog?.ways.map(({ label }) => label)], [[], ['Back (Esc)']]);
});

test('choiceDialog_Should_ShowModelSwitchConfirmation_WithNewTerminalRule', () => {
  const confirm = ['▔'.repeat(70), '  Switch model?', '  Your next response will be slower and use more tokens', '', '  This conversation is cached for the current model.', '  Switching to GPT-6 Astra means the history gets re-read.', '', '  ❯ 1. Yes, switch to GPT-6 Astra', '    2. No, go back', ''].join('\n');
  const dialog = choiceDialog(confirm);

  assert.deepEqual(dialog?.options.map((option) => [option.number, option.current]), [['1', true], ['2', false]]);
  assert.ok(dialog?.lines.includes('Switch model?'));
});

/** @param {readonly string[]} dialog — the lines between the dialog's top edge and its footer */
const screen = (dialog) => [...above, rule, ...dialog, '', footer, ''].join('\n');

// In a narrow terminal the keys told under a question break between two of their words: it is asked all the same, and its card
// shows what is asked, not the keys
for (const keys of [
  ['ctrl+g to edit in VS Code · …y-alpaca.md · esc to cancel'],
  ['ctrl+g to edit in VS Code · …y-alpaca.md · esc', 'to cancel'],
  ['enter to submit · ctrl+g to edit in VS Code · esc to', 'cancel'],
  ['↑/↓ to navigate · ctrl+g to edit in VS', 'Code · …y-alpaca.md ·', 'esc to cancel'],
]) {
  test(`A question is made out over the keys "${keys.join(' ⏎ ')}"`, () => {
    const plan = [
      '● Here is my plan.',
      '▔'.repeat(60),
      '   Ready to code?',
      '',
      '   1. Water the beds',
      '',
      `  ${'─'.repeat(56)}`,
      '   Would you like to proceed?',
      '',
      '     1. Yes, and use auto mode',
      '     2. Yes, manually approve edits',
      '   ❯ 3. Press enter to go on',
      '        shift+tab to approve with this feedback',
      ...keys.map((line) => `   ${line}`),
    ].join('\n');
    const dialog = claudeBox.dialogOf(plan);

    assert.deepEqual(
      { asks: claudeBox.asks(plan), lines: dialog?.lines, answers: dialog?.options.map((option) => [option.label, option.detail]) },
      { asks: true, lines: ['Would you like to proceed?'], answers: [['Yes, and use auto mode', undefined], ['Yes, manually approve edits', undefined], ['Press enter to go on', 'shift+tab to approve with this feedback']] },
    );
  });
}

// A file it asks to write may hold a line of dashes, broken at the terminal's edge as the dialog's own is drawn: that one begins at the
// edge, and the card has all that stands under it
test('choiceDialog_Should_TellFileToWriteWhole_ThoughThereAreLinesOfDashesInIt', () => {
  const asked = [
    '● Write(notes.md)',
    '',
    rule,
    ' Create file',
    ' notes.md',
    '',
    '╌'.repeat(60),
    '  1 # Beds',
    `  2 ${'─'.repeat(56)}`,
    `    ${'─'.repeat(20)}`,
    '  3 Water them',
    '╌'.repeat(60),
    '',
    ' Do you want to create notes.md?',
    ' ❯ 1. Yes',
    '   2. No',
    '',
    ' tab to amend · esc to cancel',
  ];

  assert.deepEqual(read(asked.join('\n'))?.lines.filter((line) => !/^[─╌]/.test(line)), ['Create file', 'notes.md', '1 # Beds', `2 ${'─'.repeat(56)}`, '3 Water them', 'Do you want to create notes.md?']);
});

// Claude Code asks with AskUserQuestion: the page gets what the dialog says above its choices, and the choices by their
// numbers — the one under the cursor, a ticked one, the description under one
test('choiceDialog_Should_ReadQuestionAndItsChoices_AsClaudeCodeDrawsThem', () => {
  const first = screen([tabs, '', 'Which colour do you prefer?', '', '❯ 1. Red', '     Warm', '  2. Green', '     Calm', '  3. Type something.', rule, '  4. Chat about this']);
  const several = screen(['←  ☒ Colour  ☒ Sizes  ✔ Submit  →', 'Which sizes do you need?', '  1. [✔] Small', '         Fits a pocket', '❯ 2. [ ] Medium', '  3. [✔] Large', '  4. [ ] Type something', '     Submit', rule, '  5. Chat about this']);
  // the review of the answers has no footer: its last choice ends the screen
  const review = [...above, rule, '←  ☒ Colour  ☒ Sizes  ✔ Submit  →', '', 'Review your answers', '', ' ● Which colour do you prefer?', '   → Green', '', 'Ready to submit your answers?', '', '❯ 1. Submit answers', '  2. Cancel', ''].join('\n');

  assert.deepEqual([first, several, review].map(read), [
    {
      lines: [tabs, 'Which colour do you prefer?'],
      options: [
        { number: '1', label: 'Red', detail: 'Warm', current: true },
        { number: '2', label: 'Green', detail: 'Calm', current: false },
        { number: '3', label: 'Type something.', current: false },
        { number: '4', label: 'Chat about this', current: false },
      ],
      ways: ['← Previous', 'Next →', 'Cancel (Esc)'],
    },
    {
      lines: ['←  ☒ Colour  ☒ Sizes  ✔ Submit  →', 'Which sizes do you need?'],
      options: [
        { number: '1', label: 'Small', detail: 'Fits a pocket', checked: true, current: false },
        { number: '2', label: 'Medium', checked: false, current: true },
        { number: '3', label: 'Large', checked: true, current: false },
        { number: '4', label: 'Type something', checked: false, current: false },
        { number: '5', label: 'Chat about this', current: false },
      ],
      ways: ['← Previous', 'Next →', 'Cancel (Esc)'],
    },
    {
      lines: ['←  ☒ Colour  ☒ Sizes  ✔ Submit  →', 'Review your answers', '● Which colour do you prefer?', '→ Green', 'Ready to submit your answers?'],
      options: [
        { number: '1', label: 'Submit answers', current: true },
        { number: '2', label: 'Cancel', current: false },
      ],
      ways: ['← Previous', 'Next →', 'Cancel (Esc)'],
    },
  ]);
});

// Claude Code 2.1.358 draws several questions as tabs with no arrows beside them — "Ask  Sizes   Finish   Submit" — and
// one alone under "Ask · Sizes". Under the answers of a question of several stands a row of its own, Next or Submit: it
// is no answer's description, and with the cursor on it the answers are still the question's
test('choiceDialog_Should_ReadQuestionsInTabs_And_TheRowUnderAnswersThatGoesOn', () => {
  /** @param {string} header @param {readonly string[]} answers @param {string} row */
  const several = (header, answers, row) => read([...above, rule, `  ${header}`, '', '  Which sizes?', ...answers, row, '', '  ↑/↓ to navigate · esc to cancel', ''].join('\n'));
  const small = { number: '1', label: 'Small', detail: 'Fits a pocket', checked: true, current: true };
  const own = { number: '2', label: 'Type something else', checked: false, current: false };

  const dialogs = [
    several('Ask  Sizes ✔   Finish   Submit', ['  ❯ 1. [✔] Small', '           Fits a pocket', '    2. [ ] Type something else'], '       Next'),
    several('Ask · Sizes', ['    1. [✔] Small', '           Fits a pocket', '    2. [ ] Type something else'], '  ❯    Submit'),
    // in a low terminal
    several('Ask · Sizes', ['    1. [✔] Small', '           2. in the list', '    ↓ 1 more'], '  ❯    Submit'),
  ];

  assert.deepEqual(dialogs, [
    { lines: ['Ask  Sizes ✔   Finish   Submit', 'Which sizes?'], options: [small, own], ways: ['← Previous', 'Next →', 'Cancel (Esc)'] },
    { lines: ['Ask · Sizes', 'Which sizes?'], options: [{ ...small, current: false }, own], ways: ['Submit', 'Cancel (Esc)'] },
    { lines: ['Ask · Sizes', 'Which sizes?'], options: [{ ...small, detail: '2. in the list', current: false }], ways: ['↓ 1 more', 'Submit', 'Cancel (Esc)'] },
  ]);
});

// Where no cursor shows nobody knows what a digit would come to: it may be typed into one's own words
test('Numbered answers with the cursor on none are not told of', () => {
  assert.equal(choiceDialog([rule, '  Ask · Beds', '', '  Which bed?', '    1. Sunny', '    2. Type something else', '', '  ↑/↓ to navigate · esc to cancel'].join('\n')), undefined);
});

// As Claude Code 2.1.358 draws them: over a draft there is no cursor, and other words in the place of the keys. The conversation may have a list
// in the column of the answers
const box = [rule, '❯ half a thought', rule, '  ⏵⏵ auto mode on (shift+tab to cycle)'];
const asked = [
  {
    what: 'a question',
    lines: [rule, '  Ask · Colour', '', '  Which colour do you prefer for the garden gate?', '  ❯ 1. Red', '       Warm and loud', '    2. Green', '       Goes with the hedge', '    3. Type something else', ''],
    keys: '  ↑/↓ to navigate · enter to select · esc to cancel',
    over: ['', '  Send or clear your message to answer · ctrl+s to stash', '                                        ◐ medium · /effort'],
  },
  {
    what: 'one of several, of several answers',
    lines: [rule, '  Ask  Sizes   Colour   Submit', '', '  Which sizes of pots?', '  ❯ 1. [✔] Small', '           For herbs', '    2. [ ] Large', '           For trees', '    3. [ ] Type something else', '       Next', ''],
    keys: '  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel',
    over: ['', '  Send or clear your message to answer · ctrl+s to stash', ''],
  },
  {
    what: 'whether to run a command',
    lines: [rule, ' Bash command', ' Download the list of seeds', '╌'.repeat(60), ' curl -s https://example.com -o seeds.html', '╌'.repeat(60), ' Do you want to proceed?', ' ❯ 1. Yes', '   2. Yes, and don’t ask again for: curl *', '   3. No', ''],
    keys: ' tab to amend · esc to cancel',
    // a narrow terminal breaks the line
    over: ['  Send or clear your message', '  to answer · ctrl+s to stash', ''],
  },
];
const conversation = ['● The plan for today:', '    1. Mend the gate', '    2. Sow the herbs', ''];
for (const { what, lines, keys, over } of asked) {
  const overDraft = [...conversation, ...lines.map((line) => line.replace('❯', ' ')), ...over, ...box];

  test(`What stands over a draft is told as it will be once that is gone: ${what}`, () => {
    assert.deepEqual(questionOverDraft(overDraft.join('\n')), choiceDialog([...conversation, ...lines, keys].join('\n')));
  });

  test(`Nothing is told of what stands over a draft with its beginning out of view: ${what}`, () => {
    assert.equal(questionOverDraft(overDraft.slice(conversation.length + 1).join('\n')), undefined);
  });
}

test('A question that the conversation quotes stands over no draft', () => {
  const quoted = ['● It looks so:', rule, '  Which colour do you prefer?', '    1. Red', '    2. Green', '', '  Send or clear your message to answer', '', '  And so it goes on', '  for some more lines', '  of the answer.', ''];

  assert.equal(questionOverDraft([...quoted, ...box].join('\n')), undefined);
});

// What is asked may begin with a number as its answers do, and so may what is told of one: neither stands in the column of theirs
test('A question that begins with a number is asked, not offered as an answer', () => {
  const asked = [
    rule,
    '  Ask · Beds',
    '',
    '  2. And which bed after that?',
    '  ❯ 1. Sunny',
    '       about Sunny',
    '    2. Shady',
    '       3. in the list of beds',
    '  +1 more option',
    '  ↑/↓ to navigate · enter to select · esc to cancel',
  ];

  assert.deepEqual(read(asked.join('\n')), {
    lines: ['Ask · Beds', '2. And which bed after that?'],
    options: [
      { number: '1', label: 'Sunny', detail: 'about Sunny', current: true },
      { number: '2', label: 'Shady', detail: '3. in the list of beds', current: false },
    ],
    ways: ['↓ 1 more', 'Cancel (Esc)'],
  });
});

// A low terminal has room for a few of the answers: an arrow stands at the edge beyond which there are more, and under them how many
test('choiceDialog_Should_ReadTheAnswersInView_InLowTerminal', () => {
  const asked = [
    rule,
    '  Ask · Colour',
    '',
    '  Which colour do you prefer?',
    '  ↑ 3. Blue',
    '       about Blue',
    '  ❯ 4. Grey',
    '       about Grey',
    '    5. Type something else',
    '  +2 more options',
    '  ↑/↓ to navigate · enter to select · esc to cancel',
  ];

  assert.deepEqual(read(asked.join('\n')), {
    lines: ['Ask · Colour', 'Which colour do you prefer?'],
    options: [
      { number: '3', label: 'Blue', detail: 'about Blue', current: false },
      { number: '4', label: 'Grey', detail: 'about Grey', current: true },
      { number: '5', label: 'Type something else', current: false },
    ],
    ways: ['↑ 2 more', 'Cancel (Esc)'],
  });
});

// Where answers take several lines each, a line over those in view tells how many more there are, and one under them
test('The lines that tell of answers out of view are no part of the question, nor of an answer', () => {
  const asked = [
    rule,
    '  Ask · Week',
    '',
    '  │ Which of these should I do',
    '  │ this week?',
    '    ↑ 1 more',
    '    2. [ ] Lay the new pipe along the',
    '           fence',
    '  ❯ 3. [ ] Water by hand',
    '    ↓ 2 more',
    '       Submit',
    '',
    '  space to toggle · esc to cancel',
  ];

  assert.deepEqual(read(asked.join('\n')), {
    lines: ['Ask · Week', 'Which of these should I do', 'this week?'],
    options: [
      { number: '2', label: 'Lay the new pipe along the', detail: 'fence', checked: false, current: false },
      { number: '3', label: 'Water by hand', checked: false, current: true },
    ],
    ways: ['↑ 1 more', '↓ 2 more', 'Submit', 'Cancel (Esc)'],
  });
});

// Claude Code of later versions draws the question under its header — "Ask · …" — with a bar beside its lines, and
// writes its footer in lower case: the page reads it as it read the earlier one
test('choiceDialog_Should_ReadQuestion_DrawnUnderItsHeader_WithFooterInLowerCase', () => {
  const asked = [...above, rule, '  Ask · Font', '', '  │ The comment field is 16 px and the comments are 14 px. Smaller than', '  │ 16 px zooms the page on an iPhone. How to make them equal?', '  ❯ 1. Comments at 16 px too (Recommended)', '       The comments grow to 16 px, as the field.', '    2. Field at 14 px by scale', '       Looks like 14 px, the iPhone sees 16 px.', '    3. Type something else', '', '  ↑/↓ to navigate · enter to select · esc to cancel', ''].join('\n');

  assert.deepEqual(read(asked), {
    lines: ['Ask · Font', 'The comment field is 16 px and the comments are 14 px. Smaller than', '16 px zooms the page on an iPhone. How to make them equal?'],
    options: [
      { number: '1', label: 'Comments at 16 px too (Recommended)', detail: 'The comments grow to 16 px, as the field.', current: true },
      { number: '2', label: 'Field at 14 px by scale', detail: 'Looks like 14 px, the iPhone sees 16 px.', current: false },
      { number: '3', label: 'Type something else', current: false },
    ],
    ways: ['Cancel (Esc)'],
  });
});

// Answers with a preview are drawn beside it: the question set off by a bar, each answer's line running on into the
// preview's frame, the frame and a note on notes under them, and "Chat about this" alone under a rule, unnumbered. The
// page gets the question and the answers — not the frame
test('choiceDialog_Should_ReadQuestionAndChoices_DrawnBesidePreviews', () => {
  const pad = ' '.repeat(34);
  const withPreviews = [
    ...above,
    rule,
    ' ☐ Storage',
    '',
    '│ Where should the cache live? Redis needs a server; files need',
    '│ a folder the app can write to.',
    '',
    '❯ 1. Redis (Recommended)          ┌──────────────────────┐',
    '  2. Files on disk                │ cache:               │',
    '  3. No cache                     │   driver: redis      │',
    `${pad}│   ttl: 300           │`,
    `${pad}└──────────────────────┘`,
    '',
    `${pad}Notes: press n to add notes`,
    '',
    rule,
    '  Chat about this',
    '',
    'Enter to select · ↑/↓ to navigate · n to add notes · Esc to cancel',
    '',
  ].join('\n');

  assert.deepEqual(read(withPreviews), {
    lines: ['☐ Storage', 'Where should the cache live? Redis needs a server; files need', 'a folder the app can write to.'],
    options: [
      { number: '1', label: 'Redis (Recommended)', current: true },
      { number: '2', label: 'Files on disk', current: false },
      { number: '3', label: 'No cache', current: false },
    ],
    ways: ['Cancel (Esc)'],
  });
});

/** The edge /mcp's screens are drawn under, in the prompt box's place, as wide as the terminal. */
const mcpEdge = '▔'.repeat(120);

// /mcp lists the MCP servers with no digits — the cursor ❯ on one, each marked by its state, under headings of where it
// is set up — and help under them: the page gets the servers alone
test('choiceDialog_Should_ReadMcpServers_LeavingOutTheirHeadingsAndHelp', () => {
  const servers = [
    ...above,
    mcpEdge,
    '   Manage MCP servers',
    '   4 servers',
    '',
    '     User MCPs (/home/ann/.claude.json)',
    '   ❯ ✔ weather                                    3 tools',
    '     ✘ tickets',
    '',
    '     Built-in MCPs (always available)',
    '     ✔ browser                                    12 tools',
    '     ⚠ docs                                       needs authentication',
    '',
    '   ※ Run claude --debug to see error logs',
    '   https://code.claude.com/docs/en/mcp for help',
    '   ↑/↓ to navigate · Enter to confirm · Esc to cancel',
    '',
  ].join('\n');

  assert.deepEqual(read(servers), {
    lines: ['Manage MCP servers', '4 servers'],
    options: [
      { label: '✔ weather', detail: '3 tools', current: true },
      { label: '✘ tickets', current: false },
      { label: '✔ browser', detail: '12 tools', current: false },
      { label: '⚠ docs', detail: 'needs authentication', current: false },
    ],
    ways: ['Cancel (Esc)'],
  });
});

// A server opened in /mcp: its menu numbered, its tools listed with no digits — what each does after a gap; Esc there
// goes back to the screen before, not out of /mcp
test('choiceDialog_Should_ReadMcpServerMenuAndTools_WhereEscGoesBack', () => {
  const menu = [...above, mcpEdge, '   Weather MCP Server', '', '   Status:           ✔ connected', '   Tools: 3 tools', '', '   ❯ 1. View tools', '     2. Reconnect', '     3. Disable', '', '   ↑/↓ to navigate · Enter to select · Esc to back', ''].join('\n');
  const tools = [...above, mcpEdge, '   Tools for weather', '   3 tools', '', '   ❯ get_forecast     read-only', '     get_alerts       read-only · open-world', '     set_units        destructive', '', '   ↑/↓ to navigate · Enter to select · Esc to back', ''].join('\n');

  assert.deepEqual([read(menu), read(tools)], [
    {
      lines: ['Weather MCP Server', 'Status:           ✔ connected', 'Tools: 3 tools'],
      options: [
        { number: '1', label: 'View tools', current: true },
        { number: '2', label: 'Reconnect', current: false },
        { number: '3', label: 'Disable', current: false },
      ],
      ways: ['Back (Esc)'],
    },
    {
      lines: ['Tools for weather', '3 tools'],
      options: [
        { label: 'get_forecast', detail: 'read-only', current: true },
        { label: 'get_alerts', detail: 'read-only · open-world', current: false },
        { label: 'set_units', detail: 'destructive', current: false },
      ],
      ways: ['Back (Esc)'],
    },
  ]);
});

// A tool opened in /mcp says what it does, with nothing to choose: the page shows it, to go back from with Esc — a line
// the terminal broke at its edge joined again with the rest of it
test('choiceDialog_Should_ReadMcpToolDescription_ToGoBackFrom', () => {
  const tool = [
    ...above,
    mcpEdge,
    '   get_forecast [read-only]',
    '   weather',
    '',
    '   Tool name: get_forecast',
    '   Full name: mcp__weather__get_forecast',
    '',
    '   Description:',
    '   The forecast for a city, day by day: the lowest and the highest temperature, the wind and the chance of rain,',
    '   for as many days as asked.',
    '',
    '   Parameters:',
    '     ● city: string - The city, by its name',
    '',
    '   Esc to go back',
    '',
  ].join('\n');

  assert.deepEqual(read(tool), {
    lines: [
      'get_forecast [read-only]',
      'weather',
      'Tool name: get_forecast',
      'Full name: mcp__weather__get_forecast',
      'Description:',
      'The forecast for a city, day by day: the lowest and the highest temperature, the wind and the chance of rain, for as many days as asked.',
      'Parameters:',
      '● city: string - The city, by its name',
    ],
    options: [],
    ways: ['Back (Esc)'],
  });
});

// While the prompt box is there nothing waits for a choice, numbered lists in the conversation included
// /cd asks before the session moves to a folder it has not worked in: what it asks under an edge as wide as the terminal,
// its two answers with no digits — the cursor ❯ on one — and Enter to confirm, Esc to cancel under them. The page gets
// what it asks and both answers
test('choiceDialog_Should_ReadMoveToNewDirectory', () => {
  const moving = [
    ...above,
    '─'.repeat(120),
    ' Moving to a new directory:',
    '',
    ' D:\\work\\ledger-reports',
    '',
    " This session hasn't worked here before. Is this a directory you created or one you trust?",
    '',
    " Claude Code'll be able to read, edit, and execute files here.",
    '',
    ' Security guide',
    '',
    ' ❯ No, stay put',
    '   Yes, move here',
    '',
    ' Enter to confirm · Esc to cancel',
    '',
  ].join('\n');

  assert.deepEqual(read(moving), {
    lines: ['Moving to a new directory:', 'D:\\work\\ledger-reports', "This session hasn't worked here before. Is this a directory you created or one you trust?", "Claude Code'll be able to read, edit, and execute files here.", 'Security guide'],
    options: [
      { label: 'No, stay put', current: true },
      { label: 'Yes, move here', current: false },
    ],
    ways: ['Cancel (Esc)'],
  });
});

// Claude Code's /rewind, typed in the page's box, opens in the terminal: the messages sent — under each what rewinding
// it does to the code — "(current)" last (Claude Code 2.1.327)
test('choiceDialog_Should_ReadRewindMenusMessages', () => {
  const menu = [
    ...above,
    mcpEdge,
    '  Rewind',
    '',
    '  Restore the code and/or conversation to the point before…',
    '',
    '    Create a file note.txt containing the word one. Reply with one word.',
    '    note.txt +1',
    '',
    '  ❯ Reply with the single word OK',
    '    No code changes',
    '',
    '    (current)',
    '',
    '',
    '',
    '  Enter to continue · Esc to cancel',
    '',
  ].join('\n');

  assert.deepEqual(read(menu), {
    lines: ['Rewind', 'Restore the code and/or conversation to the point before…'],
    options: [
      { label: 'Create a file note.txt containing the word one. Reply with one word.', detail: 'note.txt +1', current: false },
      { label: 'Reply with the single word OK', detail: 'No code changes', current: true },
      { label: '(current)', current: false },
    ],
    ways: ['Cancel (Esc)'],
  });
});

// Set apart by blank lines a message has all under it for its own. In a low terminal nothing may set them apart: what stands under one is
// told from the next message by its words
test('What rewinding does to the code stands under its message, in a low terminal too', () => {
  const menu = (/** @type {readonly string[]} */ list) => read(['▔'.repeat(60), '  Rewind', '', '  Restore the code and/or conversation to the point before…', '', ...list, '', '  ↑/↓ to navigate · enter to continue · esc to cancel'].join('\n'));

  assert.deepEqual(
    [
      menu(['    ↑ 3 more', '  ❯ Water the beans', '    No code changes', '    ↓ 2 more']),
      menu(['  ❯ Water the beans', '    beds.md +1']),
      menu(['  ❯ Water the beans', '    Water the peas', '    ↓ 2 more']),
      menu(['  ❯ Water the beans', "    beds.md won't be changed: no backup from then", '', '    (current)']),
    ].map((menu) => [menu?.options.map(({ label, detail }) => [label, detail]), menu?.ways]),
    [
      [[['Water the beans', 'No code changes']], ['↑ 3 more', '↓ 2 more', 'Cancel (Esc)']],
      [[['Water the beans', 'beds.md +1']], ['Cancel (Esc)']],
      [[['Water the beans', undefined], ['Water the peas', undefined]], ['↓ 2 more', 'Cancel (Esc)']],
      [[['Water the beans', "beds.md won't be changed: no backup from then"], ['(current)', undefined]], ['Cancel (Esc)']],
    ],
  );
});

// A message opened in /rewind: the confirmation — the message, how long ago it was sent, what rewinding does — with no
// keys told under it; its actions numbered; Esc goes back to the messages
test('choiceDialog_Should_ReadRewindConfirmation_AndItsActions', () => {
  const confirmation = [
    ...above,
    mcpEdge,
    '  Rewind',
    '',
    '  Restore to the point before you sent this message:',
    '',
    '  │ Create a file note.txt containing the word one. Reply with one word.',
    '  │ (45s ago)',
    '',
    '  The conversation goes back to before this message.',
    '  The code will be restored -1 in note.txt.',
    '',
    '  ❯ 1. Restore code and conversation',
    '    2. Restore conversation',
    '    3. Restore code',
    '    4. Summarize from here',
    '    5. Summarize up to here',
    '    6. Never mind',
    '',
    '  ⚠ Restored files go back whole, losing later changes by anyone. Bash changes to other files are not undone.',
    '',
  ].join('\n');

  assert.deepEqual(read(confirmation), {
    lines: [
      'Rewind',
      'Restore to the point before you sent this message:',
      'Create a file note.txt containing the word one. Reply with one word.',
      '(45s ago)',
      'The conversation goes back to before this message.',
      'The code will be restored -1 in note.txt.',
      '⚠ Restored files go back whole, losing later changes by anyone. Bash changes to other files are not undone.',
    ],
    options: [
      { number: '1', label: 'Restore code and conversation', current: true },
      { number: '2', label: 'Restore conversation', current: false },
      { number: '3', label: 'Restore code', current: false },
      { number: '4', label: 'Summarize from here', current: false },
      { number: '5', label: 'Summarize up to here', current: false },
      { number: '6', label: 'Never mind', current: false },
    ],
    ways: ['Back (Esc)'],
  });
});

// Claude Code 2.1.358 tells /rewind's keys in lower case, and tells them under the confirmation too: what rewinding a
// message does to the code is no message of the list, and the keys are none of the confirmation's words
test('choiceDialog_Should_ReadRewindMenus_When_KeysAreInLowerCase', () => {
  const list = [...above, mcpEdge, '  Rewind', '', '  Restore the code and/or conversation to the point before…', '', '    Reply with the single word OK', '    No code changes', '', '  ❯ (current)', '', '  ↑/↓ to navigate · enter to continue · esc to cancel', ''].join('\n');
  const confirmation = [...above, mcpEdge, '  Rewind', '', '  Restore to the point before you sent this message:', '', '  │ Reply with the single word OK', '  │ (1m ago)', '', '  The code will be unchanged.', '', '  ❯ 1. Restore conversation', '    2. Never mind', '', '  enter to confirm · esc to go back', ''].join('\n');

  assert.deepEqual([read(list)?.options, read(confirmation)?.lines], [
    [
      { label: 'Reply with the single word OK', detail: 'No code changes', current: false },
      { label: '(current)', current: true },
    ],
    ['Rewind', 'Restore to the point before you sent this message:', 'Reply with the single word OK', '(1m ago)', 'The code will be unchanged.'],
  ]);
});

// The rows in the confirmation's frame are one message, and its age stands under them. A message may tell such an age itself
test('choiceDialog_Should_JoinTheRowsOfARewoundMessage_ThatTellsAnAgeItself', () => {
  const confirmation = [...above, mcpEdge, '  Rewind', '', '  Restore to the point before you sent this message:', '', '  │ The shop went down (2h ago) and', '  │ is down still', '  │ (1m ago)', '', '  ❯ 1. Restore conversation', '    2. Never mind', ''].join('\n');

  assert.deepEqual(choiceDialog(confirmation)?.lines, ['Rewind', 'Restore to the point before you sent this message:', 'The shop went down (2h ago) and is down still', '(1m ago)']);
});

// /rewind with nothing to rewind to says so: a card to leave with Esc
test('choiceDialog_Should_SayRewindHasNothingToGoBackTo', () => {
  const nothing = [...above, mcpEdge, '  Rewind', '', '  Nothing to rewind to yet.', '', '  Esc to cancel', ''].join('\n');

  assert.deepEqual(read(nothing), { lines: ['Rewind', 'Nothing to rewind to yet.'], options: [], ways: ['Back (Esc)'] });
});

// Screens told apart by the keys under them alone — a yes or no with no digits, a page to go back from, /rewind with
// nothing to rewind to — are read with those keys in lower case too, as Claude Code 2.1.358 writes them
test('choiceDialog_Should_ReadScreensToldByTheirKeys_When_KeysAreInLowerCase', () => {
  const screens = [
    ['  Moving to a new directory:', '', '  ❯ No, stay put', '    Yes, move here', '', '  enter to confirm · esc to cancel'],
    ['  get_forecast', '  weather', '', '  esc to go back'],
    ['  Rewind', '', '  Nothing to rewind to yet.', '', '  esc to cancel'],
  ].map((lines) => choiceDialog([...above, mcpEdge, ...lines, ''].join('\n')));

  assert.deepEqual(screens.map((dialog) => [dialog?.lines, dialog?.options.map((option) => option.label)]), [
    [['Moving to a new directory:'], ['No, stay put', 'Yes, move here']],
    [['get_forecast', 'weather'], []],
    [['Rewind', 'Nothing to rewind to yet.'], []],
  ]);
});

test('choiceDialog_Should_FindNothing_When_PromptBoxIsShown', () => {
  const waiting = [...above, rule, '● Here is the plan:', '  1. Read the config', '  2. Fix the test', 'Press Esc to cancel it.', rule, '❯ ', rule, '  ⏵⏵ auto mode on'].join('\n');

  assert.equal(choiceDialog(waiting), undefined);
});
