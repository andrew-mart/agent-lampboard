import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { choiceDialog } from '../server/dialog.js';
import { codexDialog } from '../server/codex-screen.js';
import { agyDialog } from '../server/agy-screen.js';
import { dialogPrint, parseDialog, parseSteps } from '../public/model/dialog.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createDialogCard } = await import('../public/view/dialog-card.js');

/**
 * @param {Partial<import('../public/model/dialog.js').DialogOption> & { key: string, label: string }} option
 * @returns {import('../public/model/dialog.js').DialogOption}
 */
const optionOf = (option) => ({ detail: undefined, checked: undefined, current: false, ...option });

/** The first of two questions Claude Code asks, with an answer of one's own. */
const colour = {
  lines: ['←  ☐ Colour  ☐ Sizes  ✔ Submit  →', 'Which colour do you prefer?'],
  options: [optionOf({ key: '1', label: 'Red', detail: 'Warm', current: true }), optionOf({ key: '2', label: 'Green' }), optionOf({ key: '3', label: 'Type something.' }), optionOf({ key: '4', label: 'Chat about this' })],
  tabs: true,
  previews: false,
};

/** A card above the box, answers recorded; every answer is taken, and the terminal asks the same after it. */
function cardAboveBox(asker = 'Claude Code') {
  /** @type {import('../public/model/dialog.js').DialogStep[][]} */
  const answers = [];
  /** @type {string[]} */
  const prints = [];
  /** @type {import('../public/model/dialog.js').Dialog | undefined} */
  let asked;
  const { element, show } = createDialogCard({
    asker,
    answer: async (steps, shown) => {
      answers.push([...steps]);
      prints.push(shown);
      return { ok: true };
    },
  });
  const card = {
    element,
    /** @param {import('../public/model/dialog.js').Dialog | undefined} dialog */
    show(dialog) {
      asked = dialog;
      show(dialog);
    },
  };
  card.show(colour);
  /** @param {string} name — a button's text */
  const buttonNamed = (name) => {
    const button = [...element.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(name));
    assert.ok(button, `no button ${name}`);
    return button;
  };
  /** Presses a button, the page having looked at the terminal since the answer before. @param {string} name */
  const press = (name) => {
    show(asked);
    buttonNamed(name).click();
  };
  return { card, answers, prints, press, buttonNamed };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// The card names what it shows with its answer: the viewer sends the keys only while the terminal shows the same
test('dialogCard_Should_NameWhatItShows_WithItsAnswer', async () => {
  const { prints, press } = cardAboveBox();

  press('Green');
  await settled();

  assert.deepEqual(prints, [dialogPrint(colour)]);
});

// What is asked next may read word for word the same: a second tap before the page has looked is no answer to it
test('dialogCard_Should_TakeNoSecondAnswer_UntilTheTerminalWasLookedAtAgain', async () => {
  const { card, answers, buttonNamed } = cardAboveBox();
  const green = buttonNamed('Green');

  green.click();
  await settled();
  green.click();
  await settled();
  const beforeLook = answers.length;
  card.show(colour);
  green.click();

  assert.deepEqual({ beforeLook, afterLook: answers.length }, { beforeLook: 1, afterLook: 2 });
});

test('The current Claude model picker changes only this session even when the save key follows the session key', async () => {
  const { card, answers, press } = cardAboveBox();
  const screen = [
    '▔▔▔▔▔▔▔▔', '  Select model', '  Your pick is the default for new sessions.',
    '  ❯ 1. Sonnet ✔     Sonnet 5.6 · Everyday tasks',
    '    2. Local gateway     Custom model (demo)',
    '  ◐ Medium effort (default) ←/→ to adjust',
    '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel',
  ].join('\n');
  card.show(parseDialog(choiceDialog(screen)));
  press('Local gateway');
  await settled();
  assert.deepEqual(answers, [[{ key: 'down' }, { key: 's' }]]);
});

// The effort stands over the models, the one set lit: a level pressed goes to it and applies to the session at once; a
// model pressed takes the effort shown along
test('The effort of a Claude session is chosen with its model, for this session only', async () => {
  const { card, answers, press } = cardAboveBox();
  const screen = ['  Select model', '  ❯ 1. Sonnet ✔     Sonnet 5.6 · Everyday tasks', '    2. Opus         Opus 5.6 · Complex work', '  ● High effort ←/→ to adjust', '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'].join('\n');
  card.show(parseDialog(choiceDialog(screen)));
  const levels = [...card.element.querySelectorAll('.dialog-level')];
  assert.deepEqual(levels.map((one) => `${one.textContent}${one.classList.contains('current') ? ' (now)' : ''}`), ['low', 'medium', 'high (now)', 'xhigh', 'max']);
  const [row, options] = [card.element.querySelector('.dialog-levels'), card.element.querySelector('.dialog-options')];
  assert.ok(row && options && (row.compareDocumentPosition(options) & window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0, 'the effort is over the models');

  for (const name of ['max', 'low', 'Opus']) {
    press(name);
    await settled();
  }

  assert.deepEqual(answers, [[{ key: 'right' }, { key: 'right' }, { key: 's' }], [{ key: 'left' }, { key: 'left' }, { key: 's' }], [{ key: 'down' }, { key: 's' }]]);
});

test('A scrollable Claude model list can move the cursor without selecting a model or saving a default', async () => {
  const { card, answers, press } = cardAboveBox();
  const picker = ['Select model', '  ↑ 2. Opus', '  ❯ 3. Sonnet ✔', '  ↓ 4. Haiku', '  … +3 models', '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'].join('\n');
  card.show(parseDialog(choiceDialog(picker)));
  assert.ok(card.element.querySelector('header .dialog-cancel'), 'Cancel stays above the scrollable choices');
  press('Next');
  await settled();
  press('Previous');
  await settled();
  press('Cancel');
  await settled();
  assert.deepEqual(answers, [[{ key: 'down' }], [{ key: 'up' }], [{ key: 'esc' }]]);
});

test('modelPicker_Should_ChangeOnlyThisSession_WithoutSavingGlobalClaudeDefaults', async () => {
  const { card, answers, press } = cardAboveBox();
  const screen = ['Select model', ' > 1. GPT-6 Sol', '   2. GPT-6 Astra', 'Enter to set as default · s to use this session only · Esc to cancel'].join('\n');
  card.show(parseDialog(choiceDialog(screen)));
  press('GPT-6 Astra');
  await settled();

  assert.deepEqual(answers, [[{ key: 'down' }, { key: 's' }]]);
  assert.deepEqual(parseSteps(answers[0]), [{ key: 'down' }, { key: 's' }]);
});

// What Claude Code asks shows above the box, its choices as buttons: a click picks one with its digit; an answer of
// one's own goes as the terminal takes it — "Type something", the words, Enter
test('dialogCard_Should_ShowQuestion_And_AnswerWithChoiceOrOwnWords', async () => {
  const { card, answers, press } = cardAboveBox();
  const question = card.element.textContent?.includes('Which colour do you prefer?');

  press('Green');
  await settled();
  const own = card.element.querySelector('input');
  assert.ok(own instanceof window.HTMLInputElement);
  own.value = 'Purple';
  press('Answer');
  await settled();

  assert.deepEqual({ question, answers }, { question: true, answers: [[{ key: '2' }], [{ key: '3' }, { text: 'Purple' }, { key: 'enter' }]] });
});

// Words typed into one's own answer are what Enter answers with: the Answer button is lit, as the one Enter presses — the
// choice the terminal's cursor is on no longer; the words gone, or the field left, that choice is lit again
test('dialogCard_Should_LightAnswerButton_WhileOwnWordsAreTyped_AsWhatEnterPresses', () => {
  const { card } = cardAboveBox();
  document.body.replaceChildren(card.element);
  const own = card.element.querySelector('input');
  assert.ok(own instanceof window.HTMLInputElement);
  const lit = () => [...card.element.querySelectorAll('button.current')].map((button) => button.textContent);
  /** @param {string} words */
  const type = (words) => {
    own.value = words;
    own.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  const before = lit();
  own.focus();
  type('Purple');
  const typed = lit();
  type('');
  const emptied = lit();
  type('Teal');
  own.blur();
  const left = lit();

  assert.deepEqual({ before, typed, emptied, left }, { before: ['1RedWarm'], typed: ['Answer'], emptied: ['1RedWarm'], left: ['1RedWarm'] });
});

// One's own words are asked for where the terminal has "Type something" — among the answers, above "Chat about this",
// not under them all, out of sight in a card scrolled by long answers
test('dialogCard_Should_AskForOwnWords_WhereTheTerminalHasTypeSomething', () => {
  const { card } = cardAboveBox();
  const own = card.element.querySelector('input');
  const chat = [...card.element.querySelectorAll('button')].find((button) => button.textContent?.includes('Chat about this'));
  assert.ok(own && chat);

  assert.equal(own.compareDocumentPosition(chat) & window.Node.DOCUMENT_POSITION_FOLLOWING, window.Node.DOCUMENT_POSITION_FOLLOWING);
});

// In a question with several answers one's own words are ticked as the terminal takes them: the arrows to "Type
// something", the words — typed on it, they tick it — and ↑ off it, where a digit would be typed into the words
test('dialogCard_Should_TickOwnWords_InQuestionWithSeveralAnswers', async () => {
  const { card, answers } = cardAboveBox();
  const rule = '─'.repeat(40);
  const sizes = ['←  ☐ Colour  ☐ Sizes  ✔ Submit  →', 'Which sizes?', '❯ 1. [ ] Small', '         Small size', '  2. [ ] Large', '         Large size', '  3. [ ] Type something', '     Submit', rule, '  4. Chat about this', 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel'];
  card.show(choiceDialog(['❯ Ask me', rule, ...sizes].join('\n')));
  const own = card.element.querySelector('input');
  assert.ok(own instanceof window.HTMLInputElement);
  own.value = 'Medium';
  own.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await settled();

  assert.deepEqual(answers, [[{ key: 'down' }, { key: 'down' }, { text: 'Medium' }, { key: 'up' }]]);
});

// The card folds to its head — who asks, and the question's own line — leaving the conversation the room; it stays
// folded as long as something is asked, the question changing or not — a choice ticked, another question gone to — and
// the next thing asked, once this is answered, shows unfolded
test('dialogCard_Should_FoldToItsHead_StayFoldedWhileAsked_AndUnfoldForWhatIsAskedNext', () => {
  const { card } = cardAboveBox();
  const fold = () => card.element.querySelector('.dialog-card-head')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const seen = () => ({
    folded: card.element.classList.contains('folded'),
    expanded: card.element.querySelector('.dialog-card-fold')?.getAttribute('aria-expanded'),
    question: card.element.querySelector('.dialog-card-question')?.textContent,
  });

  fold();
  const folded = seen();
  card.show({ ...colour, lines: [colour.lines[0] ?? '', 'Which sizes?'] });
  const otherQuestion = seen();
  fold();
  const unfolded = seen();
  fold();
  card.show(undefined);
  card.show(colour);
  const next = seen();

  assert.deepEqual(
    { folded, otherQuestion, unfolded, next },
    {
      folded: { folded: true, expanded: 'false', question: 'Which colour do you prefer?' },
      otherQuestion: { folded: true, expanded: 'false', question: 'Which sizes?' },
      unfolded: { folded: false, expanded: 'true', question: 'Which sizes?' },
      next: { folded: false, expanded: 'true', question: 'Which colour do you prefer?' },
    },
  );
});

// Several questions are gone through with ← and →; Esc cancels them; with nothing asked the card is gone
test('dialogCard_Should_GoBetweenQuestions_CancelThem_And_HideWhenNothingIsAsked', async () => {
  const { card, answers, press } = cardAboveBox();

  // each answer goes before the next: meanwhile the buttons wait, so a second press is not a second key
  for (const name of ['Next', 'Previous', 'Cancel']) {
    press(name);
    await settled();
  }
  card.show(undefined);

  assert.deepEqual({ answers, hidden: card.element.hidden }, { answers: [[{ key: 'right' }], [{ key: 'left' }], [{ key: 'esc' }]], hidden: true });
});

/**
 * A question of several answers as Claude Code 2.1.358 draws it, read off the terminal and told to the page.
 * @param {string} header @param {readonly string[]} answers — the last of them the row that goes on
 */
const sizesUnder = (header, answers) => parseDialog(choiceDialog(['❯ Ask me', '─'.repeat(40), `  ${header}`, '', '  Which sizes?', ...answers, '', '  ↑/↓ to navigate · esc to cancel'].join('\n')));

// With the terminal's cursor in one's own words or on the row under the answers, ← and → go to no other question and a
// digit ticks nothing: the page goes on by that row, and to an answer with the arrows before it goes back or ticks one
test('dialogCard_Should_ReachQuestionsAndAnswers_WhereverTheCursorIs', async () => {
  const { card, answers, press } = cardAboveBox();
  const header = 'Ask  Colour ✔   Sizes   Submit';
  const places = {
    answer: ['  ❯ 1. [ ] Small', '    2. [ ] Large', '    3. [ ] Type something else', '       Next'],
    ownWords: ['    1. [ ] Small', '    2. [ ] Large', '  ❯ 3. [✔] Medium', '       Next'],
    row: ['    1. [ ] Small', '    2. [ ] Large', '    3. [ ] Type something else', '  ❯    Next'],
  };

  for (const place of Object.values(places)) {
    card.show(sizesUnder(header, place));
    for (const name of ['Next', 'Previous', 'Large']) {
      press(name);
      await settled();
    }
  }

  assert.deepEqual(answers.map((steps) => steps.map((step) => ('key' in step ? step.key : step.text)).join(' ')), [
    'right',
    'left',
    '2',
    'down enter',
    'up up left',
    'up space',
    'enter',
    'up up up left',
    'up up space',
  ]);
});

// One question alone has no tabs to go to: its answers are sent by its Submit, once one is ticked — with none, Claude
// Code would go to a review with nothing in it
test('dialogCard_Should_SubmitOneQuestionOfSeveralAnswers_OnceOneIsTicked', async () => {
  const { card, answers, press } = cardAboveBox();
  const navigation = () => [...card.element.querySelectorAll('.dialog-nav button')].map((button) => button.textContent);

  card.show(sizesUnder('Ask · Sizes', ['  ❯ 1. [ ] Small', '    2. [ ] Type something else', '       Submit']));
  const noneTicked = navigation();
  card.show(sizesUnder('Ask · Sizes', ['  ❯ 1. [✔] Small', '    2. [ ] Type something else', '       Submit']));
  const ticked = navigation();
  press('Submit');
  await settled();

  assert.deepEqual({ noneTicked, ticked, answers }, { noneTicked: ['Cancel (Esc)'], ticked: ['Submit', 'Cancel (Esc)'], answers: [[{ key: 'down' }, { key: 'down' }, { key: 'enter' }]] });
});

// Beside previews a digit picks nothing: the answer is gone to with the arrows from the one under the cursor, then Enter
test('dialogCard_Should_AnswerWithArrowsAndEnter_BesidePreviews', async () => {
  const { card, answers, press } = cardAboveBox();
  card.show({
    lines: ['☐ Cache', 'Which cache?'],
    options: [optionOf({ key: '1', label: 'Redis' }), optionOf({ key: '2', label: 'Files', current: true }), optionOf({ key: '3', label: 'None' })],
    tabs: false,
    previews: true,
  });

  press('None');
  await settled();
  press('Redis');
  await settled();

  assert.deepEqual(answers, [
    [{ key: 'down' }, { key: 'enter' }],
    [{ key: 'up' }, { key: 'enter' }],
  ]);
});

// What Codex asks shows under its name, and an answer goes as Codex picks: the arrows from the option under its cursor
// to the one picked, then Enter — or, for its "Other" choice, the arrows to it (which open its text field), the words,
// then Enter
test('dialogCard_Should_ShowWhatCodexAsks_AndPickWithArrows_OrAnswerInOwnWords', async () => {
  const { card, answers, press } = cardAboveBox('Codex');
  card.show({
    lines: ['👉 Оставить исходные файлы на ПК?'],
    options: [
      { key: '1', label: 'Оставить исходники на ПК', detail: undefined, checked: undefined, current: true },
      { key: '2', label: 'Удалить после проверки переноса', detail: undefined, checked: undefined, current: false },
      { key: '3', label: 'Other', detail: undefined, checked: undefined, current: false },
    ],
    tabs: false,
    previews: true,
  });
  press('Удалить');
  await settled();
  const own = card.element.querySelector('input');
  assert.ok(own instanceof window.HTMLInputElement);
  own.value = 'Оставить и сверить';
  press('Answer');
  await settled();

  assert.deepEqual(
    { head: card.element.querySelector('.dialog-card-asker')?.textContent, answers },
    {
      head: 'Codex asks',
      answers: [
        [{ key: 'down' }, { key: 'enter' }],
        [{ key: 'down' }, { key: 'down' }, { text: 'Оставить и сверить' }, { key: 'enter' }],
      ],
    },
  );
});

/** /mcp's screens as the terminal draws them, under its edge in the prompt box's place. @param {readonly string[]} lines */
const mcpScreen = (lines) => ['▔'.repeat(120), ...lines, ''].join('\n');

// /mcp's servers show in the card as they stand in the terminal: a click on one goes to it with the arrows — as far down
// the list as it is — and opens it with Enter
test('mcpServers_Should_OpenFromCard_ByArrowsAndEnter_HoweverFarDownTheList', async () => {
  const { card, answers, press } = cardAboveBox();
  const names = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliett', 'kilo', 'lima'];
  const rows = names.map((name, at) => `   ${at === 0 ? '❯' : ' '} ✔ ${name.padEnd(30)}2 tools`);
  card.show(parseDialog(choiceDialog(mcpScreen(['   Manage MCP servers', '   12 servers', '', '     User MCPs (/home/ann/.claude.json)', ...rows, '', '   ↑/↓ to navigate · Enter to confirm · Esc to cancel']))));
  press('lima');
  await settled();

  const walk = [...Array.from({ length: 11 }, () => ({ key: 'down' })), { key: 'enter' }];
  assert.deepEqual({ answers, taken: parseSteps(answers[0]) }, { answers: [walk], taken: walk });
});

// A tool /mcp opened shows in the card what it says, with nothing to choose; Esc there goes back to the screen before,
// and the card's button says so
test('mcpTool_Should_ShowWhatItSays_AndGoBack_ByBackButton', async () => {
  const { card, answers, press } = cardAboveBox();
  card.show(parseDialog(choiceDialog(mcpScreen(['   get_forecast [read-only]', '   weather', '', '   Description:', '   The forecast for a city.', '', '   Esc to go back']))));
  const said = [...card.element.querySelectorAll('.dialog-line')].map((line) => line.textContent);
  press('Back (Esc)');
  await settled();

  assert.deepEqual({ said, answers }, { said: ['get_forecast [read-only]', 'weather', 'Description:', 'The forecast for a city.'], answers: [[{ key: 'esc' }]] });
});

// agy's /mcp: a server's actions in a row, the chosen one in brackets — a click on another goes to it with ← and →,
// as the terminal goes along that row, and does it with Enter; Esc goes back to the servers, and the card's button
// says so
test('agyMcpActions_Should_PickAnActionWithSidewaysArrowsAndEnter_AndGoBackToTheServers', async () => {
  const { card, answers, press } = cardAboveBox();
  const panel = ['─'.repeat(60), '>', '─'.repeat(60), 'MCP Servers', '>  ✓ shop-db  Tools: list_orders, +12 more', '    [Restart]   Disable', 'Keyboard: ↑/↓ Navigate  ←/→ Action  enter Select  esc Cancel'].join('\n');
  card.show(parseDialog(agyDialog(panel)));
  press('Disable');
  await settled();
  press('Back (Esc)');
  await settled();

  assert.deepEqual(answers, [[{ key: 'right' }, { key: 'enter' }], [{ key: 'esc' }]]);
});

// agy's question of several answers: a click on one ticks it or takes its tick off — the arrows go to it, Space ticks
// it — and the card's button does what Enter does there, sending the answers ticked; "Write-in..." opens a line of
// one's own words — the arrows to it, Enter to open "Your answer:", the words, Enter to send — or, once "Your answer:"
// is already open in the terminal, sends the words and Enter straight in
test('agyQuestionOfSeveralAnswers_Should_TickAnswersWithSpace_SendThemWithEnter_AndAnswerWriteIn', async () => {
  const { card, answers, press } = cardAboveBox();
  const screen = ['Question', '─'.repeat(60), '', 'Question 2/2: How are the pictures made?', '', '> 1. [ ] By a script', '  2. [x] By hand', '  3. Write-in...', '', '  ↑/↓ Navigate · ← Back · space Toggle · enter Submit All · esc Skip', 'esc to cancel'].join('\n');
  card.show(parseDialog(agyDialog(screen)));
  const marks = [...card.element.querySelectorAll('.dialog-option-label')].map((label) => label.textContent);
  for (const name of ['By hand', 'Submit All (Enter)']) {
    press(name);
    await settled();
  }
  const own = card.element.querySelector('input');
  assert.ok(own instanceof window.HTMLInputElement);
  own.value = 'Both ways';
  press('Answer');
  await settled();
  const openedWriteIn = ['Question', '─'.repeat(60), '', 'Question 2/2: How are the pictures made?', '', '  1. [ ] By a script', '  2. [x] By hand', '> 3. Write-in...', '', '  Your answer:', '  ', '', '  enter Submit All · esc Back', 'esc to cancel'].join('\n');
  card.show(parseDialog(agyDialog(openedWriteIn)));
  const openedInput = card.element.querySelector('input');
  assert.ok(openedInput instanceof window.HTMLInputElement);
  openedInput.value = 'From fixtures';
  press('Answer');
  await settled();
  press('Back (Esc)');
  await settled();

  assert.deepEqual({ marks, answers, taken: parseSteps(answers[2]) }, {
    marks: ['☐ By a script', '☑ By hand'],
    answers: [
      [{ key: 'down' }, { key: 'space' }],
      [{ key: 'enter' }],
      [{ key: 'down' }, { key: 'down' }, { key: 'enter' }, { text: 'Both ways' }, { key: 'enter' }],
      [{ text: 'From fixtures' }, { key: 'enter' }],
      [{ key: 'esc' }],
    ],
    taken: [{ key: 'down' }, { key: 'down' }, { key: 'enter' }, { text: 'Both ways' }, { key: 'enter' }],
  });
});

// agy's /model: a click on a model goes to it with the arrows — agy shows its effort then, at its default, not the one
// in use — and picks nothing yet; the effort of the model under the cursor stands right under it, a click on a level
// going to it with ← and → and picking the model at it with Enter; a click on the model under the cursor picks it at
// the effort shown; Esc goes back
test('agyModel_Should_GoToAModelClicked_PickingTheOneUnderTheCursor_AtAnEffortUnderIt', async () => {
  const { card, answers, press } = cardAboveBox();
  const panel = [
    ...['─'.repeat(60), '>', '─'.repeat(60), 'Switch Model', '  Search:', `          ${'─'.repeat(20)}`],
    ...['  Gemini 4 Carbon', '> Gemini 4 Argon        (current)', '  GPT-OSS 120B (Medium)'],
    ...['  Effort  ◂      ●━━━━━━━━━━◉──────────○      ▸', '                low      medium      high', '            Balanced speed and reasoning quality for most tasks'],
    'Keyboard: ↑/↓ Navigate  ←/→ Effort  enter Select  esc Go Back',
  ].join('\n');
  card.show(parseDialog(agyDialog(panel)));
  const order = [...card.element.querySelectorAll('.dialog-option-label, .dialog-levels')].map((part) => (part.matches('.dialog-levels') ? 'levels' : part.textContent));
  for (const name of ['GPT-OSS 120B (Medium)', 'high', 'Gemini 4 Argon', 'Back (Esc)']) {
    press(name);
    await settled();
  }

  assert.deepEqual(
    { order, answers },
    {
      order: ['Gemini 4 Carbon', 'Gemini 4 Argon', 'levels', 'GPT-OSS 120B (Medium)'],
      answers: [[{ key: 'down' }], [{ key: 'right' }, { key: 'enter' }], [{ key: 'enter' }], [{ key: 'esc' }]],
    },
  );
});

test('A Codex question card follows the terminal shortcuts to navigate and skip without interrupting work', async () => {
  const { card, answers, press } = cardAboveBox();
  const question = (/** @type {string} */ footer) => parseDialog(codexDialog([
    '  Which file?', '', '  Type your answer', '', `  enter submit   ctrl+] skip   ${footer}`,
  ].join('\n')));
  card.show(question('shift+→ main prompt   shift+← next question'));
  assert.ok(card.element.querySelector('.dialog-own'));
  press('Next');
  await settled();
  card.show(question('shift+→ prev question'));
  press('Previous');
  await settled();
  press('Skip');
  assert.deepEqual(answers.map(parseSteps), [[{ key: 'shift+left' }], [{ key: 'shift+right' }], [{ key: 'ctrl+]' }]]);
});
