import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDialogReply } from '../public/model/dialog.js';
import { choiceDialog, claudeBox } from '../server/dialog.js';

const rule = '─'.repeat(60);
const footer = 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel';
const tabs = '←  ☐ Colour  ☐ Sizes  ✔ Submit  →';
/** The conversation above the dialog: the prompt that asked, with a numbered list in it that is no choice. */
const above = [' ▐▛███▛█   Claude Code v2.1.296', '❯ Ask me two questions:', '  1. a colour', '  2. the sizes', ''];

test('choiceDialog_Should_ShowGptModelPicker_AndUseArrowNavigation', () => {
  const picker = [rule, '  Select model', '  Switch between models.', '', '  1. Default (recommended)', ' > 2. GPT-6 Sol √            Custom model (gpt-6-sol)', ' ↓ 3. GPT-6.1 Sol            Custom model (gpt-6.1-sol)', '    … +1 model', '', '  Enter to set as default · s to use this session only · Esc to', '  cancel'].join('\n');
  const dialog = choiceDialog(picker);

  assert.deepEqual(dialog?.options.map((option) => [option.key, option.current]), [['1', false], ['2', true], ['3', false]]);
  assert.match(dialog?.options[1]?.label ?? '', /GPT-6 Sol/);
  assert.equal(dialog?.previews, true);
});

// The effort line under Claude Code's models tells the level set, one of five, gone along with ← and →; a model with none
// has no levels to pick
test('The Claude model picker tells the effort set under the models', () => {
  const screen = (/** @type {string} */ effort) => ['▔'.repeat(60), '  Select model', '  Your pick is the default for new sessions. For other models, use --model.', '', '  ❯ 1. Default (recommended) ✔  Opus 5.6 · For complex work and everyday tasks', '    2. Sonnet                   Sonnet 5.6 · Most efficient for simpler tasks', '', effort, '', '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'].join('\n');
  const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
  for (const [line, chosen] of [['  ○ Low effort ←/→ to adjust', 0], ['  ◐ Medium effort (default) ←/→ to adjust', 1], ['  ◉ xHigh effort ←/→ to adjust', 3], ['  ◈ Max effort ←/→ to adjust', 4]]) {
    assert.deepEqual(choiceDialog(screen(String(line)))?.picker, { levels, chosen, about: undefined }, String(line));
  }
  assert.equal(choiceDialog(screen('  Effort is not adjustable for this model'))?.picker, undefined);
});

test('A Claude picker with a different session key offers only a way back', () => {
  const screen = [rule, '  Select model', '❯ 1. Sonnet', '  2. Opus', '  ↑/↓ to navigate · ctrl+s to use this session only · enter to save · esc to cancel'].join('\n');
  const dialog = choiceDialog(screen);
  assert.deepEqual(dialog?.options, []);
  assert.equal(dialog?.goesBack, true);
});

test('choiceDialog_Should_ShowModelSwitchConfirmation_WithNewTerminalRule', () => {
  const confirm = ['▔'.repeat(70), '  Switch model?', '  Your next response will be slower and use more tokens', '', '  This conversation is cached for the current model.', '  Switching to GPT-6 Astra means the history gets re-read.', '', '  ❯ 1. Yes, switch to GPT-6 Astra', '    2. No, go back', ''].join('\n');
  const dialog = choiceDialog(confirm);

  assert.deepEqual(dialog?.options.map((option) => [option.key, option.current]), [['1', true], ['2', false]]);
  assert.equal(dialog?.previews, true);
  assert.ok(dialog?.lines.includes('Switch model?'));
});

/** @param {readonly string[]} dialog — the lines between the dialog's top edge and its footer */
const screen = (dialog) => [...above, rule, ...dialog, '', footer, ''].join('\n');

// In a narrow terminal the keys told under a question break between two of their words: it is asked all the same, and its card
// shows what is asked, not the keys
for (const keys of [['ctrl+g to edit in VS Code · …y-alpaca.md · esc to cancel'], ['ctrl+g to edit in VS Code · …y-alpaca.md · esc', 'to cancel'], ['enter to submit · ctrl+g to edit in VS Code · esc to', 'cancel']]) {
  test(`A question is made out over the keys "${keys.join(' ⏎ ')}"`, () => {
    const plan = ['● Here is my plan.', '', ` ${rule}`, '  Would you like to proceed?', '', '  ❯ 1. Yes, and use auto mode', '    2. Yes, manually approve edits', '    3. Tell Claude what to change', '', ...keys.map((line) => `  ${line}`)].join('\n');
    const dialog = claudeBox.dialogOf(plan);

    assert.deepEqual(
      { asks: claudeBox.asks(plan), lines: dialog?.lines, answers: dialog?.options.map((option) => [option.label, option.detail]) },
      { asks: true, lines: ['Would you like to proceed?'], answers: [['Yes, and use auto mode', undefined], ['Yes, manually approve edits', undefined], ['Tell Claude what to change', undefined]] },
    );
  });
}

// Claude Code asks with AskUserQuestion: the page gets what the dialog says above its choices, and the choices with
// the digit that picks each — the one under the cursor, a ticked one, the description under one
test('choiceDialog_Should_ReadQuestionAndItsChoices_AsClaudeCodeDrawsThem', () => {
  const first = screen([tabs, '', 'Which colour do you prefer?', '', '❯ 1. Red', '     Warm', '  2. Green', '     Calm', '  3. Type something.', rule, '  4. Chat about this']);
  const several = screen(['←  ☒ Colour  ☒ Sizes  ✔ Submit  →', 'Which sizes do you need?', '  1. [✔] Small', '         Fits a pocket', '❯ 2. [ ] Medium', '  3. [✔] Large', '  4. [ ] Type something', '     Submit', rule, '  5. Chat about this']);
  // the review of the answers has no footer: its last choice ends the screen
  const review = [...above, rule, '←  ☒ Colour  ☒ Sizes  ✔ Submit  →', '', 'Review your answers', '', ' ● Which colour do you prefer?', '   → Green', '', 'Ready to submit your answers?', '', '❯ 1. Submit answers', '  2. Cancel', ''].join('\n');

  assert.deepEqual([first, several, review].map(choiceDialog), [
    {
      lines: [tabs, 'Which colour do you prefer?'],
      options: [
        { key: '1', label: 'Red', detail: 'Warm', checked: undefined, current: true },
        { key: '2', label: 'Green', detail: 'Calm', checked: undefined, current: false },
        { key: '3', label: 'Type something.', detail: undefined, checked: undefined, current: false },
        { key: '4', label: 'Chat about this', detail: undefined, checked: undefined, current: false },
      ],
      tabs: true,
      previews: false,
    },
    {
      lines: ['←  ☒ Colour  ☒ Sizes  ✔ Submit  →', 'Which sizes do you need?'],
      options: [
        { key: '1', label: 'Small', detail: 'Fits a pocket', checked: true, current: false },
        { key: '2', label: 'Medium', detail: undefined, checked: false, current: true },
        { key: '3', label: 'Large', detail: undefined, checked: true, current: false },
        { key: '4', label: 'Type something', detail: undefined, checked: false, current: false },
        { key: '5', label: 'Chat about this', detail: undefined, checked: undefined, current: false },
      ],
      tabs: true,
      previews: false,
      goesOn: 'Submit',
    },
    {
      lines: ['←  ☒ Colour  ☒ Sizes  ✔ Submit  →', 'Review your answers', '● Which colour do you prefer?', '→ Green', 'Ready to submit your answers?'],
      options: [
        { key: '1', label: 'Submit answers', detail: undefined, checked: undefined, current: true },
        { key: '2', label: 'Cancel', detail: undefined, checked: undefined, current: false },
      ],
      tabs: true,
      previews: false,
    },
  ]);
});

// Claude Code 2.1.358 draws several questions as tabs with no arrows beside them — "Ask  Sizes   Finish   Submit" — and
// one alone under "Ask · Sizes". Under the answers of a question of several stands a row of its own, Next or Submit: it
// is no answer's description, and with the cursor on it the answers are still the question's
test('choiceDialog_Should_ReadQuestionsInTabs_And_TheRowUnderAnswersThatGoesOn', () => {
  /** @param {string} header @param {readonly string[]} answers @param {string} row */
  const several = (header, answers, row) => choiceDialog([...above, rule, `  ${header}`, '', '  Which sizes?', ...answers, row, '', '  ↑/↓ to navigate · esc to cancel', ''].join('\n'));
  const small = { key: '1', label: 'Small', detail: 'Fits a pocket', checked: true, current: true };
  const own = { key: '2', label: 'Type something else', detail: undefined, checked: false, current: false };

  const dialogs = [
    several('Ask  Sizes ✔   Finish   Submit', ['  ❯ 1. [✔] Small', '           Fits a pocket', '    2. [ ] Type something else'], '       Next'),
    several('Ask · Sizes', ['    1. [✔] Small', '           Fits a pocket', '    2. [ ] Type something else'], '  ❯    Submit'),
  ];

  assert.deepEqual(dialogs, [
    { lines: ['Ask  Sizes ✔   Finish   Submit', 'Which sizes?'], options: [small, own], tabs: true, previews: false, goesOn: 'Next' },
    { lines: ['Ask · Sizes', 'Which sizes?'], options: [{ ...small, current: false }, own], tabs: false, previews: false, goesOn: 'Submit' },
  ]);
});

// Answers with a preview are drawn beside it: the question set off by a bar, each answer's line running on into the
// preview's frame, the frame and a note on notes under them, and "Chat about this" alone under a rule, unnumbered. The
// page gets the question and the answers — not the frame
// Claude Code of later versions draws the question under its header — "Ask · …" — with a bar beside its lines, and
// writes its footer in lower case: the page reads it as it read the earlier one
test('choiceDialog_Should_ReadQuestion_DrawnUnderItsHeader_WithFooterInLowerCase', () => {
  const asked = [...above, rule, '  Ask · Font', '', '  │ The comment field is 16 px and the comments are 14 px. Smaller than', '  │ 16 px zooms the page on an iPhone. How to make them equal?', '  ❯ 1. Comments at 16 px too (Recommended)', '       The comments grow to 16 px, as the field.', '    2. Field at 14 px by scale', '       Looks like 14 px, the iPhone sees 16 px.', '    3. Type something else', '', '  ↑/↓ to navigate · enter to select · esc to cancel', ''].join('\n');

  assert.deepEqual(choiceDialog(asked), {
    lines: ['Ask · Font', 'The comment field is 16 px and the comments are 14 px. Smaller than', '16 px zooms the page on an iPhone. How to make them equal?'],
    options: [
      { key: '1', label: 'Comments at 16 px too (Recommended)', detail: 'The comments grow to 16 px, as the field.', checked: undefined, current: true },
      { key: '2', label: 'Field at 14 px by scale', detail: 'Looks like 14 px, the iPhone sees 16 px.', checked: undefined, current: false },
      { key: '3', label: 'Type something else', detail: undefined, checked: undefined, current: false },
    ],
    tabs: false,
    previews: false,
  });
});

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

  assert.deepEqual(choiceDialog(withPreviews), {
    lines: ['☐ Storage', 'Where should the cache live? Redis needs a server; files need', 'a folder the app can write to.'],
    options: [
      { key: '1', label: 'Redis (Recommended)', detail: undefined, checked: undefined, current: true },
      { key: '2', label: 'Files on disk', detail: undefined, checked: undefined, current: false },
      { key: '3', label: 'No cache', detail: undefined, checked: undefined, current: false },
    ],
    tabs: false,
    previews: true,
  });
});

/** The edge /mcp's screens are drawn under, in the prompt box's place, as wide as the terminal. */
const mcpEdge = '▔'.repeat(120);

// /mcp lists the MCP servers with no digits — the cursor ❯ on one, each marked by its state, under headings of where it
// is set up — and help under them: the page gets the servers alone, gone to with the arrows and opened with Enter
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

  assert.deepEqual(choiceDialog(servers), {
    lines: ['Manage MCP servers', '4 servers'],
    options: [
      { key: '', label: '✔ weather', detail: '3 tools', checked: undefined, current: true },
      { key: '', label: '✘ tickets', detail: undefined, checked: undefined, current: false },
      { key: '', label: '✔ browser', detail: '12 tools', checked: undefined, current: false },
      { key: '', label: '⚠ docs', detail: 'needs authentication', checked: undefined, current: false },
    ],
    tabs: false,
    previews: true,
  });
});

// A server opened in /mcp: its menu numbered, its tools listed with no digits — what each does after a gap; Esc there
// goes back to the screen before, not out of /mcp
test('choiceDialog_Should_ReadMcpServerMenuAndTools_WhereEscGoesBack', () => {
  const menu = [...above, mcpEdge, '   Weather MCP Server', '', '   Status:           ✔ connected', '   Tools: 3 tools', '', '   ❯ 1. View tools', '     2. Reconnect', '     3. Disable', '', '   ↑/↓ to navigate · Enter to select · Esc to back', ''].join('\n');
  const tools = [...above, mcpEdge, '   Tools for weather', '   3 tools', '', '   ❯ get_forecast     read-only', '     get_alerts       read-only · open-world', '     set_units        destructive', '', '   ↑/↓ to navigate · Enter to select · Esc to back', ''].join('\n');

  assert.deepEqual([choiceDialog(menu), choiceDialog(tools)], [
    {
      lines: ['Weather MCP Server', 'Status:           ✔ connected', 'Tools: 3 tools'],
      options: [
        { key: '1', label: 'View tools', detail: undefined, checked: undefined, current: true },
        { key: '2', label: 'Reconnect', detail: undefined, checked: undefined, current: false },
        { key: '3', label: 'Disable', detail: undefined, checked: undefined, current: false },
      ],
      tabs: false,
      previews: false,
      goesBack: true,
    },
    {
      lines: ['Tools for weather', '3 tools'],
      options: [
        { key: '', label: 'get_forecast', detail: 'read-only', checked: undefined, current: true },
        { key: '', label: 'get_alerts', detail: 'read-only · open-world', checked: undefined, current: false },
        { key: '', label: 'set_units', detail: 'destructive', checked: undefined, current: false },
      ],
      tabs: false,
      previews: true,
      goesBack: true,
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

  assert.deepEqual(choiceDialog(tool), {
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
    tabs: false,
    previews: false,
    goesBack: true,
  });
});

// While the prompt box is there nothing waits for a choice, numbered lists in the conversation included
// /cd asks before the session moves to a folder it has not worked in: what it asks under an edge as wide as the terminal,
// its two answers with no digits — the cursor ❯ on one — and Enter to confirm, Esc to cancel under them. The page gets
// what it asks and both answers, gone to with the arrows and picked with Enter
test('choiceDialog_Should_ReadMoveToNewDirectory_AnsweredWithArrows', () => {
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

  assert.deepEqual(choiceDialog(moving), {
    lines: ['Moving to a new directory:', 'D:\\work\\ledger-reports', "This session hasn't worked here before. Is this a directory you created or one you trust?", "Claude Code'll be able to read, edit, and execute files here.", 'Security guide'],
    options: [
      { key: '', label: 'No, stay put', detail: undefined, checked: undefined, current: true },
      { key: '', label: 'Yes, move here', detail: undefined, checked: undefined, current: false },
    ],
    tabs: false,
    previews: true,
  });
});

// Claude Code's /rewind, typed in the page's box, opens in the terminal: the messages sent — under each what rewinding
// it does to the code — "(current)" last; gone along with the arrows, Enter opening the one chosen (Claude Code 2.1.327)
test('choiceDialog_Should_ReadRewindMenusMessages_GoneAlongWithArrows', () => {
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

  assert.deepEqual(choiceDialog(menu), {
    lines: ['Rewind', 'Restore the code and/or conversation to the point before…'],
    options: [
      { key: '', label: 'Create a file note.txt containing the word one. Reply with one word.', detail: 'note.txt +1', checked: undefined, current: false },
      { key: '', label: 'Reply with the single word OK', detail: 'No code changes', checked: undefined, current: true },
      { key: '', label: '(current)', detail: undefined, checked: undefined, current: false },
    ],
    tabs: false,
    previews: true,
  });
});

// A message opened in /rewind: the confirmation — the message, how long ago it was sent, what rewinding does — with no
// keys told under it; its actions numbered, a digit picking one; Esc goes back to the messages
test('choiceDialog_Should_ReadRewindConfirmation_ItsActionsPickedByDigit', () => {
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

  assert.deepEqual(choiceDialog(confirmation), {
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
      { key: '1', label: 'Restore code and conversation', detail: undefined, checked: undefined, current: true },
      { key: '2', label: 'Restore conversation', detail: undefined, checked: undefined, current: false },
      { key: '3', label: 'Restore code', detail: undefined, checked: undefined, current: false },
      { key: '4', label: 'Summarize from here', detail: undefined, checked: undefined, current: false },
      { key: '5', label: 'Summarize up to here', detail: undefined, checked: undefined, current: false },
      { key: '6', label: 'Never mind', detail: undefined, checked: undefined, current: false },
    ],
    tabs: false,
    previews: false,
    goesBack: true,
  });
});

// Claude Code 2.1.358 tells /rewind's keys in lower case, and tells them under the confirmation too: what rewinding a
// message does to the code is no message of the list, and the keys are none of the confirmation's words
test('choiceDialog_Should_ReadRewindMenus_When_KeysAreInLowerCase', () => {
  const list = [...above, mcpEdge, '  Rewind', '', '  Restore the code and/or conversation to the point before…', '', '    Reply with the single word OK', '    No code changes', '', '  ❯ (current)', '', '  ↑/↓ to navigate · enter to continue · esc to cancel', ''].join('\n');
  const confirmation = [...above, mcpEdge, '  Rewind', '', '  Restore to the point before you sent this message:', '', '  │ Reply with the single word OK', '  │ (1m ago)', '', '  The code will be unchanged.', '', '  ❯ 1. Restore conversation', '    2. Never mind', '', '  enter to confirm · esc to go back', ''].join('\n');

  assert.deepEqual([choiceDialog(list)?.options, choiceDialog(confirmation)?.lines], [
    [
      { key: '', label: 'Reply with the single word OK', detail: 'No code changes', checked: undefined, current: false },
      { key: '', label: '(current)', detail: undefined, checked: undefined, current: true },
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

  assert.deepEqual(choiceDialog(nothing), { lines: ['Rewind', 'Nothing to rewind to yet.'], options: [], tabs: false, previews: false, goesBack: true });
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

// What the viewer says to an answer; any other reply — or none — is an answer that did not reach the terminal
test('parseDialogReply_Should_TakeKnownReplies_And_CountAnyOtherAsNotSent', () => {
  assert.deepEqual(
    [{ ok: true }, { ok: false, error: 'no-dialog' }, { ok: false, error: 'exploded' }, undefined].map(parseDialogReply),
    [{ ok: true }, { ok: false, error: 'no-dialog' }, { ok: false, error: 'send-failed' }, { ok: false, error: 'send-failed' }],
  );
});

// The rewind's confirmation answered: the message it put back, for the page's box; anything else there is no message
test('parseDialogReply_Should_TakeMessagePutBack_ForThePagesBox', () => {
  assert.deepEqual([{ ok: true, prompt: 'Add a price filter to the list' }, { ok: true, prompt: 42 }].map(parseDialogReply), [{ ok: true, prompt: 'Add a price filter to the list' }, { ok: true }]);
});
