import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexColumns, codexDialog, codexFooterModel, codexInputBox, codexQueued, hasMoreUnderBox, isCodexBoxInNormalMode, showsQueuedQuestion, showsSideConversation, showsSubagent, showsWorking } from '../server/codex-screen.js';
import { factsOf } from '../test-support/dialogs.js';

const footer = ['', '  D:\\gits\\shop · main · No changes · GPT-6-Astra xhigh · 411K used · Context 42% used', '  ← for agents · ? for shortcuts'];

// Codex's prompt box is the last line marked › on its screen — earlier ones are prompts in the conversation — with the
// lines it wraps onto, up to the blank line above the footer; no box — a picker or a dialog in its place, its chosen
// option marked › as well — none
test('codexInputBox_Should_ReadTextOfCodexsPromptBox_WrappedLinesIncluded', () => {
  const typed = ['› Add a rate limit', '', '• Added it to POST /orders.', '', 'Working (2m 03s • esc to interrupt)', '', '', '› Now cover it with a test that sends', '  a hundred requests', ...footer].join('\n');
  const empty = ['› Add a rate limit', '', '• Added.', '', '', '› Ask Codex to do anything', ...footer].join('\n');
  const picker = ['  Select model', '  1. GPT-6-Astra', '  2. GPT-6-mini'].join('\n');
  // its pickers mark the chosen option with › too
  const update = ['  Update available · 0.162.0 → 0.162.1', '› 1. Update now (runs `npm install -g @openai/codex`)', '  2. Skip', '  3. Skip until next version', '  enter continue · esc skip'].join('\n');

  assert.deepEqual([codexInputBox(typed), codexInputBox(empty), codexInputBox(picker), codexInputBox(update)], ['Now cover it with a test that sends\na hundred requests', 'Ask Codex to do anything', undefined, undefined]);
});

// With a ! typed ahead the box holds a command for the shell: the ! stands in the mark's place then
test('codexInputBox_Should_ReadCommandForTheShell_WithItsMark', () => {
  const boxed = (/** @type {readonly string[]} */ ...box) => ['› Add a rate limit', '', '• Added.', '', '──────────', ...box, '──────────', '  ~/shop · GPT-6-Astra xhigh', '  Shell mode'].join('\n');

  assert.deepEqual([codexInputBox(boxed('! echo one', '  echo two')), codexInputBox(boxed('!'))], ['!echo one\necho two', '!']);
});

// What Codex's screen tells of itself is read where Codex draws it — a sub-agent's box and the banner over it, a side
// conversation's footer, its working line over the box — not anywhere in the conversation, which may quote the words
test('codexScreen_Should_ReadSubagentSideAndWorking_WhereCodexDrawsThem_NotInTheConversation', () => {
  const quoting = ['› What does the viewer do with a sub-agent?', '', '• It says "direct input is disabled" and "Side from main thread"; Working (2s • esc to interrupt) is what it waits on.', '', '› Ask Codex to do anything', ...footer].join('\n');
  const subagentBox = ['• Spawned a helper.', '', '› Viewing sub-agent — direct input is disabled', ...footer].join('\n');
  const subagentBanner = ['• Spawned a helper.', '', '■ This sub-agent is controlled by its parent. Direct input is', 'disabled.', '', '› fix the test', ...footer].join('\n');
  const side = ['› which word?', '• one', '', '› Ask a follow-up question', '', '  ~ · GPT-6-Astra low', '  Side from main thread · f12 to switch'].join('\n');
  // some fifty columns have no room for the footer's words
  const narrowSide = ['› which word?', '• one', '', '› Ask a follow-up question', '', '  ~ · GPT-6-Astra low'].join('\n');
  const working = ['› Add a rate limit', '', 'Working (2m 03s • esc to interrupt)', '', '', '› Ask Codex to do anything', ...footer].join('\n');
  const read = (/** @type {string} */ screen) => ({ subagent: showsSubagent(screen), side: showsSideConversation(screen), working: showsWorking(screen) });

  assert.deepEqual([quoting, subagentBox, subagentBanner, side, narrowSide, working].map(read), [
    { subagent: false, side: false, working: false },
    { subagent: true, side: false, working: false },
    { subagent: true, side: false, working: false },
    { subagent: false, side: true, working: false },
    { subagent: false, side: true, working: false },
    { subagent: false, side: false, working: true },
  ]);
});

// A numbered list typed into Codex's box is the box's text, not a picker's options: Codex's footer under it — its
// status and shortcuts lines — tells its box; nothing is asked then
test('codexInputBox_Should_ReadNumberedDraftAsBoxText_ByCodexsFooterUnderIt', () => {
  const draft = ['• Done.', '', '› 1. add a test', '  2. update the docs', ...footer].join('\n');

  assert.deepEqual({ box: codexInputBox(draft), dialog: codexDialog(draft) }, { box: '1. add a test\n2. update the docs', dialog: undefined });
});

// Codex's status, its settings and its other lists have the keys while they are open. The row under the cursor, or the last prompt of the
// conversation over them, is no box then: what was typed for it would press something there
const rules = '─'.repeat(40);
/** @type {readonly [what: string, screen: readonly string[]][]} */
const panels = [
  ['its status', ['>_ Session status          v0.179.0', '', '  Overview   Configuration   Session', '', '  Model:    GPT-6-Astra xhigh', '  Limits:   not available', '', '  ←/→ tabs · ↑/↓/j/k select · c copy all · esc close']],
  ['its status in a narrow terminal', ['>_ Session status', '', '  Model:    GPT-6-Astra', '', '  ←→  ↑/↓/j/k  c all  esc']],
  ['its settings, the keys told on two lines', ['  Settings', '', '› Theme     Automatic ›', '  Effects   Configure ›', '', '  left/right group · / search · enter open · esc', '  clear search/close']],
  ['a list with rules in it', ['  Configure Status Line', '', '› Choose a status line provider', '  ───────────────────────', '  [x] current-dir   Current working directory', '↓', '  GPT-6-Astra xhigh · ~/shop', '  enter select · esc back']],
  ['its warnings', ['  Warnings · 1 of 1 · Startup', '', '  The sandbox needs access to create user namespaces.', '', '  k keep & next · esc dismiss & close · ^o copy']],
  ['what lies over a part of its box', ['─────────────────────  No presets saved.  ──', '› Ask Codex to do anything', '─────────────────────  n · new   e · edit  ──', '  GPT-6-Astra xhigh · ~/shop  d · delete   esc · close', '  ← for agents · ? for shortcuts']],
];
for (const [what, screen] of panels) {
  test(`codexInputBox: none while ${what} has the keys`, () => {
    assert.equal(codexInputBox(['› Add a rate limit', '', '• Added.', '', '', ...screen].join('\n')), undefined);
  });
}

// The box takes the keys with a list of answers to copy under it, and right after an Esc
test('codexInputBox_Should_ReadTheBox_ThoughItsFooterTellsOfEsc', () => {
  const overList = [rules, '› half a thought', rules, '  GPT-6-Astra xhigh · ~/shop', '  Copy whole response', '  ↑/↓/j/k select · g/G ends · enter copy · esc close'].join('\n');
  const primed = ['› Ask Codex to do anything', '', '  GPT-6-Astra xhigh · ~/shop', '  esc again to edit previous message'].join('\n');

  assert.deepEqual([codexInputBox(overList), codexInputBox(primed)], ['half a thought', 'Ask Codex to do anything']);
});

// What Codex asks in its terminal — whether to trust a folder, to run a command — read as a dialog: what it says above
// its numbered options, the options, the one under its cursor. Its prompt box on the screen: nothing asked
test('codexDialog_Should_ReadWhatCodexAsks_WithItsOptions_AndNothingWhileItsBoxShows', () => {
  const trust = [
    '  >_ OpenAI Codex (v0.162.0)',
    '',
    '  Trust this folder? Codex can read, edit, and run files here,',
    '  subject to your permission settings.',
    '',
    '› 1. Trust and continue',
    '  2. Quit',
    '',
    '  enter continue · esc quit',
  ].join('\n');
  const box = ['› Add a rate limit', '', '• Added.', '', '› Ask Codex to do anything', ...footer].join('\n');

  assert.deepEqual([codexDialog(trust), codexDialog(box)].map(factsOf), [
    {
      lines: ['Trust this folder? Codex can read, edit, and run files here,', 'subject to your permission settings.'],
      options: [
        { number: '1', label: 'Trust and continue', current: true },
        { number: '2', label: 'Quit', current: false },
      ],
      ways: ['Cancel (Esc)'],
    },
    undefined,
  ]);
});

// A command may take paragraphs, and one of them may read as if Codex asked there: the card has all of it, set in as it is, from where
// Codex begins to ask — over that stands what it is at, as it does in the conversation
test('codexDialog_Should_ReadCommandWhole_FromWhereCodexBeginsToAsk', () => {
  const asked = [
    '› Make the file',
    '',
    '• I will write it with python.',
    '',
    "    ▸ Running python3 - <<'EOF' …",
    '',
    '  Would you like to run the following command?',
    '',
    '  Reason: Make a file?',
    '',
    "  $ python3 - <<'EOF'",
    '  if True:',
    '      remove()',
    '',
    '  Would you like to run the following command?',
    '  $ touch nothing',
    '  EOF',
    '',
    '› 1. Yes, proceed (y)',
    '  2. No, and tell Codex what to do differently (esc)',
    '',
    '  Press enter to confirm or esc to cancel',
  ];

  assert.deepEqual(codexDialog(asked.join('\n'))?.lines, [
    'Would you like to run the following command?',
    'Reason: Make a file?',
    "$ python3 - <<'EOF'",
    'if True:',
    '    remove()',
    'Would you like to run the following command?',
    '$ touch nothing',
    'EOF',
  ]);
});

// Of a long command Codex shows the beginning, and how many lines there are in all: the key told for the rest is none of the page's
for (const key of ['^a', 'ctrl+a']) {
  test(`A command that Codex shows a part of is told so, with ${key} for the rest`, () => {
    const asked = [
      '  Would you like to run the following command?',
      '',
      "  $ python3 - <<'EOF'",
      "  open('beds.txt', 'w').write('x')",
      '',
      `  [… 61 lines] ${key} view all`,
      '› 1. Yes, proceed (y)',
      '  2. No, and tell Codex what to do differently (esc)',
      '',
      '  Press enter to confirm or esc to cancel',
    ];

    const dialog = codexDialog(asked.join('\n'));
    assert.deepEqual([dialog?.isPart, dialog?.lines], [
      true,
      [
        'Would you like to run the following command?',
        "$ python3 - <<'EOF'",
        "open('beds.txt', 'w').write('x')",
        'Only a part of it is shown here: it has 61 lines. Ctrl+A shows them all in the terminal.',
      ],
    ]);
  });
}

// Codex lists the follow-up inputs it queued — Tab while it works — above its box, each a line or more: none without
test('codexQueued_Should_ReadFollowUpInputsCodexQueued', () => {
  const queued = [
    '› Run the shell command `ping -n 12 127.0.0.1`, then reply.',
    'Working (7s • esc to interrupt)',
    '• Queued follow-up inputs',
    '  ↳ Then reply with the single word queued.',
    '  ↳ And cover it with a test that sends a hundred',
    '    requests',
    '    shift+← edit last queued message',
    '› Ask Codex to do anything',
    ...footer,
  ].join('\n');

  assert.deepEqual([codexQueued(queued), codexQueued(queued.replace('• Queued follow-up inputs', '• Ran ls'))], [['Then reply with the single word queued.', 'And cover it with a test that sends a hundred requests'], []]);
});

test('A blank paragraph inside a Codex queue preview does not hide the last editable follow-up', () => {
  const screen = ['• Queued follow-up inputs', '  ↳ Check this?', '', '    More detail', '    …', '  ↳ Last request', '    shift+← edit last queued message', '', '› Ask Codex to do anything', ...footer].join('\n');
  assert.deepEqual(codexQueued(screen), ['Check this? More detail …', 'Last request']);
});

// A question Codex asks while it works — or in its plan mode, with descriptions beside its options, or with no options at all —
// is read as a dialog: the counter at the top right of the question's first line left off, each option's description kept
// with it, and ←/→ between several questions told from its footer; its free-text line is no prompt box
test('codexDialog_Should_ReadAsyncAndDetailedQuestions_AndOpenEndedQuestionAsDialog_NotPromptBox', () => {
  const asyncQuestion = [
    '• Waiting for background terminal (32m 38s • esc to interrupt)',
    '',
    '👉 После успешного импорта музыки оставить исходные файлы           1 of 1',
    'на ПК или удалить проверенные?',
    '',
    '› 1. Оставить исходники на ПК',
    '  2. Удалить после проверки переноса',
    '  3. Other',
    '',
    'option 1/3 · enter submit · esc skip · shift+→ main prompt',
  ].join('\n');
  // the plan mode's, under the prompt that asked for it: no line of its own marks it as the box is
  const detailed = [
    '› Move the music',
    '',
    '  Question 1/2 (2 unanswered)',
    '  Which path should we use?',
    '',
    '    1. Fast path          Skip validation and write directly.',
    '  › 2. Safe path          Validate every file before',
    '                          moving.',
    '    3. None of the above  Optionally, add details in notes (tab)',
    '',
    '  tab to add notes | enter to submit answer',
    '  ←/→ to navigate questions | esc to interrupt',
  ].join('\n');
  const openEnded = [
    'What should we name the playlist?                                   1 of 1',
    '',
    '› Type your answer',
    '',
    'No options · enter submit · esc skip · shift+→ main prompt',
  ].join('\n');

  assert.deepEqual(
    {
      boxes: [codexInputBox(asyncQuestion), codexInputBox(detailed), codexInputBox(openEnded)],
      dialogs: [codexDialog(asyncQuestion), codexDialog(detailed), codexDialog(openEnded)].map(factsOf),
    },
    {
      boxes: [undefined, undefined, undefined],
      dialogs: [
        {
          lines: ['👉 После успешного импорта музыки оставить исходные файлы', 'на ПК или удалить проверенные?'],
          options: [
            { number: '1', label: 'Оставить исходники на ПК', current: true },
            { number: '2', label: 'Удалить после проверки переноса', current: false },
            { number: '3', label: 'Other', current: false },
          ],
          ways: ['Cancel (Esc)'],
        },
        {
          lines: ['Question 1/2 (2 unanswered)', 'Which path should we use?'],
          options: [
            { number: '1', label: 'Fast path', detail: 'Skip validation and write directly.', current: false },
            { number: '2', label: 'Safe path', detail: 'Validate every file before moving.', current: true },
            { number: '3', label: 'None of the above', detail: 'Optionally, add details in notes (tab)', current: false },
          ],
          ways: ['← Previous', 'Next →', 'Cancel (Esc)'],
        },
        {
          lines: ['What should we name the playlist?'],
          options: [{ label: 'Type your answer', current: true }],
          ways: ['Cancel (Esc)'],
        },
      ],
    },
  );
});

// What Codex asks over the conversation is told as it is there, without what is left of the conversation beside it, nor its box under it
test('codexDialog_Should_ReadWhatIsAskedOverTheConversation', () => {
  const asked = [
    '›   Enable full access?',
    '    When Codex runs with full access, it can edit any',
    '•   file on your computer.',
    '',
    '',
    '  › 1. Yes, continue anyway  Apply full access for this',
    '                             session',
    '    2. Cancel                Go back',
    '',
    '    enter select · esc back',
    '──────',
    '› Ask Codex to do anything',
    '──────',
    '  GPT-6.3-Astra default · ~/garden · Water the beds',
  ].join('\n');

  assert.deepEqual({ box: codexInputBox(asked), dialog: factsOf(codexDialog(asked)) }, {
    box: undefined,
    dialog: {
      lines: ['Enable full access?', 'When Codex runs with full access, it can edit any', 'file on your computer.'],
      options: [
        { number: '1', label: 'Yes, continue anyway', detail: 'Apply full access for this session', current: true },
        { number: '2', label: 'Cancel', detail: 'Go back', current: false },
      ],
      ways: ['Cancel (Esc)'],
    },
  });
});

// Words typed in the terminal may have a blank line in them. Under an answer the last of them are no answer to a question without choices
test('Paragraphs of own words among the answers are not taken for all there is to answer', () => {
  const asked = codexDialog(['  Which bed?', '', '    1. The sunny one', '  › 2. by the wall', '', '       and by the fence', '', '  enter submit   ^] skip   shift+→ main prompt'].join('\n'));

  assert.deepEqual([asked?.lines, asked?.options.map(({ label, current }) => [label, current])], [['Which bed?'], [['The sunny one', false], ['by the wall', true]]]);
});

// Enter would give whichever has the cursor
test('Answers of a question asked while Codex works are not told of with the cursor on none', () => {
  assert.equal(codexDialog(['  Which bed?', '', '    1. The sunny one', '    2. Other', '', '  enter submit   ^] skip   shift+→ main prompt'].join('\n')), undefined);
});

// Its keys may be cut by the end of a low terminal: with those to leave it by out of view nothing is told, for Esc would stop the turn
test('What is asked while Codex works is told only with all of its keys in view', () => {
  const asked = (/** @type {readonly string[]} */ keys) => ['• Queued follow-up inputs', '', '  Which bed?', '', '  › 1. Tomatoes', '    2. Beans', '', ...keys].join('\n');

  assert.deepEqual(
    [asked(['  enter submit   ^] skip   option 1/11', '  shift+→ main prompt']), asked(['  enter submit   ^] skip   option 1/11'])].map((screen) => codexDialog(screen)?.ways.map(({ label }) => label)),
    [['↓ 9 more', 'Skip'], undefined],
  );
});

// Such a list may stand in the conversation, or in a draft, as well: the box has the keys then, and says what they do in it
test('A list quoted in the conversation, or typed into the box, is nothing that Codex asks', () => {
  const quoted = (/** @type {string} */ keys) => ['• It asks this:', '', '  › 1. Yes, continue anyway', '    2. Cancel', '', `    ${keys}`, ''];
  const under = (/** @type {readonly string[]} */ box, /** @type {readonly string[]} */ hints) => ['──────', ...box, '──────', '  GPT-6.3-Astra default · ~/garden · Water the beds', ...hints];
  const screens = [
    [...quoted('enter select · esc back'), ...under(['› Ask Codex to do anything'], ['  ← for agents · ? for shortcuts'])],
    // a narrow terminal has no room for all it tells there
    [...quoted('enter select · esc back'), ...under(['› Ask Codex to do anything'], ['  ← for agents          ⚠ 2 · f2'])],
    [...quoted('enter select · esc back'), ...under(['› Ask Codex to do anything'], ['  esc to interrupt'])],
    [...quoted('enter to submit answer | esc to interrupt'), ...under(['› Ask Codex to do anything'], ['  ← for agents · ? for shortcuts'])],
    [...quoted('enter select · esc back'), ...under(['› Why this one?'], ['  tab to queue message'])],
    // an earlier Codex, and the column that the keys do not go to, have no rules about the box
    [...quoted('enter to submit answer | esc to interrupt'), '› Why this one?', '', '  tab to queue message'],
    under(['› It asks this:', '  › 1. Yes, continue anyway', '    2. Cancel', '', '  enter to submit answer | esc to interrupt'], []),
    ['› It asks this:', '  › 1. Yes, continue anyway', '    2. Cancel', '', '  enter to submit answer | esc to interrupt', ...footer],
  ].map((lines) => lines.join('\n'));

  assert.deepEqual(
    screens.map((screen) => [codexInputBox(screen)?.split('\n')[0], codexDialog(screen)]),
    [...Array.from({ length: 4 }, () => ['Ask Codex to do anything', undefined]), ['Why this one?', undefined], ['Why this one?', undefined], ['It asks this:', undefined], ['It asks this:', undefined]],
  );
});

// A line set in as far as what an option goes on with, but right over the first one, is the question's: there is no option over it
test('What stands set in over the first option belongs to the question', () => {
  const asked = codexDialog(['  Which path should we use?', '     The fast one skips validation.', '› 1. Fast path', '  2. Safe path', '', '  enter to submit answer · esc to interrupt'].join('\n'));

  assert.deepEqual(factsOf(asked), {
    lines: ['Which path should we use?', '   The fast one skips validation.'],
    options: [{ number: '1', label: 'Fast path', current: true }, { number: '2', label: 'Safe path', current: false }],
    ways: ['Cancel (Esc)'],
  });
});

// In a low terminal an arrow over the options, or under them, tells that there are more. It is no part of what is asked
test('An arrow at a list that goes on is no part of the question over it', () => {
  const asked = (/** @type {readonly string[]} */ list) => codexDialog(['  Select Model and Effort', '', ...list, '  enter select · esc back'].join('\n'));
  const [from, to] = [asked(['', '› 1. Sol    Fast', '  2. Terra  Balanced', '↓']), asked(['↑', '  2. Terra  Balanced', '› 3. Luna   Easy tasks', ''])];

  assert.deepEqual([from, to].map((one) => [one?.lines, one?.question?.trim(), one?.ways.map(({ label }) => label)]), [
    [['Select Model and Effort'], 'Select Model and Effort', ['↓ more', 'Cancel (Esc)']],
    [['Select Model and Effort'], 'Select Model and Effort', ['↑ 1 more', 'Cancel (Esc)']],
  ]);
});

// The explicit question shortcut can open the queue even with a draft. A queued message can own that key instead.
test('showsQueuedQuestion_Should_FollowTheQuestionHintWithOrWithoutADraft', () => {
  const ready = ['• Working (12s • esc to interrupt)', '', '• Queued follow-up inputs', '  ? 1 question', '  shift+← to answer', '', '› Ask Codex to do anything', ...footer].join('\n');
  const countdown = ['• Queued follow-up inputs', '  ? 2 questions', '  18s · shift+← to answer', '', '› Ask Codex to do anything', ...footer].join('\n');
  const behindMessage = ['• Queued follow-up inputs', '  ↳ Then update the docs.', '    shift+← edit last queued message', '  ? 1 question', '', '› Ask Codex to do anything', ...footer].join('\n');
  const draftInBox = ['• Queued follow-up inputs', '  ? 2 questions', '    shift+← to answer', '', '──────', '› D', '──────', '  Context 9% used', '  tab to queue message'].join('\n');

  assert.deepEqual([ready, countdown, behindMessage, draftInBox].map(showsQueuedQuestion), [true, true, false, true]);
});

// Before its first message a Codex session has no file to name its model: its footer does — the model, by the name
// Codex shows it, with the effort after it — told by the id Codex writes it with once it answers. A branch or a folder
// in the footer is no model; a model Codex does not list, a footer naming none, the conversation quoting one — none
test('codexFooterModel_Should_ReadModelAndEffortFromCodexsFooter_ByTheIdCodexWritesItWith', () => {
  const models = [
    { slug: 'gpt-6-astra', name: 'GPT-6-Astra' },
    { slug: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' },
  ];
  const withEffort = ['', '› Ask Codex to do anything', ...footer].join('\n');
  const spaced = ['', '› Ask Codex to do anything', '', '  ~/shop · GPT-6.1 Terra low · Context 0% used', '  ← for agents · ? for shortcuts'].join('\n');
  const noEffort = ['', '› Ask Codex to do anything', '', '  ~/shop · GPT-6-Astra · Context 0% used'].join('\n');
  const unlisted = ['', '› Ask Codex to do anything', '', '  ~/shop · GPT-9-Nova high · Context 0% used'].join('\n');
  const quoted = ['› Which model is it?', '', '• GPT-6-Astra high · it says so.', '', '› Ask Codex to do anything', '', '  ~/shop · main · Context 0% used'].join('\n');

  assert.deepEqual(
    [withEffort, spaced, noEffort, unlisted, quoted].map((screen) => codexFooterModel(screen, models)),
    [{ model: 'gpt-6-astra', effort: 'xhigh' }, { model: 'gpt-6.1-terra', effort: 'low' }, { model: 'gpt-6-astra' }, undefined, undefined],
  );
});

test('A pending Codex text question replaces the prompt even when an earlier prompt is still visible', () => {
  const screen = [
    '› Try the shortcut', '', 'Working (3m 17s • esc to interrupt)', '', '• Queued follow-up inputs', '', '',
    '  👉 Which application do you use?', '  Include a sample path.', '', '  Type your answer', '',
    '  enter submit   ctrl+] skip   shift+→ main prompt', '',
  ].join('\n');
  const dialog = codexDialog(screen);
  assert.deepEqual({
    box: codexInputBox(screen), lines: dialog?.lines, answers: dialog?.options.map((option) => option.label),
  }, {
    box: undefined, lines: ['👉 Which application do you use?', 'Include a sample path.'], answers: ['Type your answer'],
  });
});

// On Linux Codex writes ^] for ctrl+]
for (const skip of ['ctrl+]', '^]']) {
  test(`Codex reads the choices of an indented async question above the navigation shortcuts, ${skip} among them`, () => {
    const screen = ['› Old prompt', '', '• Queued follow-up inputs', '', '  1 of 2', '',
      '  👉 Where did you copy the path?', '', '    1. Editor', '  › 2. Browser', '    3. Other', '',
      `  enter submit   ${skip} skip   shift+→ main prompt   shift+← next question`,
    ].join('\n');
    const dialog = codexDialog(screen);
    assert.deepEqual(dialog?.lines, ['1 of 2', '👉 Where did you copy the path?']);
    assert.deepEqual(dialog?.options.map(({ label, current }) => [label, current]), [['Editor', false], ['Browser', true], ['Other', false]]);
    assert.deepEqual(dialog?.ways.map(({ label }) => label), ['Next →', 'Skip']);
  });
}

test('A numbered earlier prompt cannot turn a pending text question into a list of choices', () => {
  const screen = ['› 1. Check the file', '', 'Working (8s • esc to interrupt)', '', '  Which file?', '', '  Type your answer', '',
    '  enter submit   ctrl+] skip', '  shift+→ prev question'].join('\n');
  const dialog = codexDialog(screen);
  assert.deepEqual(dialog?.options.map((option) => option.label), ['Type your answer']);
});

// Codex that draws no rules around its box shows a draft of paragraphs — an image attached under its words — with its
// blank lines: the box is all of it, down to the blank line over its footer
test('codexInputBox_Should_ReadDraftOfParagraphs_DownToItsFooter_When_NoRulesAreDrawn', () => {
  const screen = ['• Done.', '', '', '› The details open from a button, not from', '  the list item', '', '  Attached images:', '  /home/me/.agent-lampboard/uploads/20261219_165320-6094c509.jpg', '', '  main · 124K used · weekly 73% left', '                                       ⚠ 4 warnings · f2 to view', ''].join('\n');

  assert.equal(codexInputBox(screen), 'The details open from a button, not from\nthe list item\n\nAttached images:\n/home/me/.agent-lampboard/uploads/20261219_165320-6094c509.jpg');
});

/**
 * Codex's screen split in two, as it draws a side conversation beside the thread: each line the thread's, padded to
 * the divider, then the side conversation's.
 * @param {readonly string[]} main @param {readonly string[]} side
 */
const split = (main, side) => main.map((line, at) => `${line.padEnd(40)}│${side[at] ?? ''}`).join('\n');
const rule40 = '─'.repeat(40);
const sideRule = '─'.repeat(30);
const thread = ['  >_ OpenAI Codex (v0.178.0)', '', '› Name the vegetable in notes.md', '', '• Tomatoes │ they need sun', '  Worked for 4s'];
const sideTalk = [' Answer tomato colour ×        +  ›', '', '› What colour is a ripe tomato?', '', '• Red', '  Worked for 5s'];

// Codex draws a side conversation — its /btw — beside the thread it forks: each line of its screen holds both, a
// divider between them. Each is read on its own — a bar in either is no divider — and the one the keys go to is told by
// the rules Codex draws around its box alone, its hint shown in that box while it is empty
test('codexColumns_Should_ReadThreadAndSideConversationApart_AndWhichTakesTheKeys', () => {
  const sideFocused = split(
    [...thread, '', '›', '', '  D:\\dev\\garden · GPT-6-Luna low', '  Context 1% used'],
    [...sideTalk, sideRule, '› Ask a follow-up question', sideRule, '  D:\\dev\\garden · GPT-6-Luna low · Agent', '  Side from main thread · ctrl+/ to switch · ctrl+c to archive'],
  );
  const mainFocused = split(
    [...thread, rule40, '› Ask Codex to do anything', rule40, '  D:\\dev\\garden · Main [default]', '  ← for agents · ctrl+/ for side'],
    [...sideTalk, '', '›', '', '  D:\\dev\\garden · GPT-6-Luna low', ''],
  );
  const alone = [...thread, rule40, '› Ask Codex to do anything', rule40, '  ? for shortcuts'].join('\n');
  /** @param {string} screen */
  const read = (screen) => {
    const columns = codexColumns(screen);
    return { focus: columns.focus, main: codexInputBox(columns.main), side: columns.side === undefined ? undefined : codexInputBox(columns.side), bar: columns.main.split('\n')[4] };
  };

  assert.deepEqual([read(sideFocused), read(mainFocused), read(alone)], [
    { focus: 'side', main: '', side: 'Ask a follow-up question', bar: '• Tomatoes │ they need sun' },
    { focus: 'main', main: 'Ask Codex to do anything', side: '', bar: '• Tomatoes │ they need sun' },
    { focus: 'main', main: 'Ask Codex to do anything', side: undefined, bar: '• Tomatoes │ they need sun' },
  ]);
});

// What Codex asks stands in the place of the box that has the keys, no rules anywhere then: the other box shows without them, and
// shows nothing of a question of its own
test('codexColumns tells which of the two takes the keys while that one asks something', () => {
  const question = ['  Would you like to run the following command?', '  $ npm test', '› 1. Yes, proceed (y)', '  2. No, and tell Codex what to do differently (esc)', '', '  Press enter to confirm or esc to cancel'];
  const box = ['', '', '› Water the beans', '', '  ~/garden · GPT-6-Luna low', ''];
  const sideAsks = split([...thread, ...box], [...sideTalk, ...question]);
  const threadAsks = split([...thread, ...question.map((line) => line.slice(0, 40))], [...sideTalk, ...box]);

  assert.deepEqual([sideAsks, threadAsks].map((screen) => codexColumns(screen).focus), ['side', 'main']);
});

// Where Codex knows the colours of its terminal, it tints the box that has the keys, and draws no rules. That box alone shows its hint
// while it is empty, and the status under it alone ends in whose box it is, which a narrow column has no room for
test('codexColumns tells which of the two takes the keys where Codex draws no rules about its box', () => {
  /** @param {string} box @param {string} [whose] */
  const column = (box, whose) => ['', `› ${box}`.trimEnd(), '', `  4.4K used${whose === undefined ? '' : ` · ${whose}`}`];
  const [hint, sideHint] = ['Ask Codex to do anything', 'Ask a follow-up question'];
  /** @type {[what: string, thread: string[], side: string[], keys: 'main' | 'side'][]} */
  const screens = [
    ['nothing typed, the keys at the side conversation', column(''), column(sideHint, 'Agent'), 'side'],
    ['nothing typed, the keys at the thread', column(hint, 'Main [default]'), column(''), 'main'],
    ['a draft in the side conversation, the keys there', column(''), column('And a cucumber', 'Agent'), 'side'],
    ['a draft in the side conversation, the keys at the thread', column(hint, 'Main [default]'), column('And a cucumber'), 'main'],
    ['a draft in the thread, the keys at the side conversation', column('Water the beans'), column(sideHint, 'Agent'), 'side'],
    ['drafts in both, the keys at the side conversation', column('Water the beans'), column('And a cucumber', 'Agent'), 'side'],
    ['drafts in both, the keys at the thread', column('Water the beans', 'Main [default]'), column('And a cucumber'), 'main'],
    ['a narrow side conversation with a draft and the keys', column(''), column('And a cucumber'), 'side'],
    ['a narrow thread with a draft and the keys', column('Water the beans'), column(''), 'main'],
  ];

  const told = screens.map(([what, main, side]) => [what, codexColumns(split([...thread, ...main], [...sideTalk, ...side])).focus]);

  assert.deepEqual(told, screens.map(([what, , , keys]) => [what, keys]));
});

test('Codex reads only the draft between the rules, keeping a blank line inside it', () => {
  const box = (/** @type {string} */ text) => ['─────────', '› ' + text, '─────────', '  shop · GPT-6 high · Context 0% used', '  ⚠ 2 warnings · f2 to view'].join('\n');
  assert.equal(codexInputBox(box('$review-notes')), '$review-notes');
  assert.equal(codexInputBox(box('Check this\n\n  and this')), 'Check this\n\nand this');
});

test('The Codex voice indicator above the input does not put the footer into a draft', () => {
  const screen = ['──────', ' voice ●  active', '', '› $practice', '──────', '  shop · Context 2% used'].join('\n');
  assert.equal(codexInputBox(screen), '$practice');
});

// The last line in view tells by an arrow in the last column that the draft goes on; one that somebody typed stands anywhere else
const inBox = (/** @type {string} */ last) => ['● Done.', '─'.repeat(30), '› Water the beds', last, '─'.repeat(30), '', '  ~/garden · GPT-6-Luna low'].join('\n');
/** @type {readonly [what: string, screen: string, more: boolean][]} */
const edges = [
  ['more lines', inBox(`${'  Rake the paths'.padEnd(29)}↓`), true],
  ['more lines, wide letters in the last one', inBox(`  ${'水をやる'.padEnd(23)}↓`), true],
  ['no more lines', inBox('  Rake the paths'), false],
  ['an arrow of its own at its end', inBox('  down the path  ↓'), false],
  ['a box that has no keys, and no rules', ['● Done.', '', '› Water the beds', `${'  Rake the paths'.padEnd(29)}↓`, '', '  ~/garden · GPT-6-Luna low'].join('\n'), false],
];
for (const [what, screen, more] of edges) {
  test(`Whether a draft goes on under what Codex's box has in view: ${what}`, () => {
    assert.equal(hasMoreUnderBox(screen), more);
  });
}

// The conversation may have the word at the end of a line, too
const inMode = (/** @type {string} */ mode) => ['• Done.', '', rules, '› half a thought', rules, '  GPT-6-Astra xhigh · ~/shop', `  ? for shortcuts${mode.padStart(24)} · 1 warning`];
/** @type {readonly [what: string, screen: readonly string[], isNormal: boolean][]} */
const modes = [
  ['its footer says so', inMode('NORMAL'), true],
  ['its footer says otherwise', inMode('INSERT'), false],
  ['the conversation has the word, over a box without rules', ['• The mode:', '  NORMAL', '', '› half a thought', '', '  GPT-6-Astra xhigh · ~/shop'], false],
];
for (const [what, screen, isNormal] of modes) {
  test(`Whether Codex's box is in vim's normal mode: ${what}`, () => {
    assert.equal(isCodexBoxInNormalMode(screen.join('\n')), isNormal);
  });
}
