// What each button of the page's card types into the terminal, for every kind of question the three agents ask: the screen
// read, the question told to the page and drawn there, a button pressed, the answer given to the terminal.
import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { composerOver as createComposer } from '../test-support/agents.js';
import { parseLiveState } from '../public/model/composer.js';
import { parseDialogAnswer, parseDialogReply } from '../public/model/dialog.js';
import { overTheWire } from '../test-support/dialogs.js';
import { inPane } from '../test-support/session-place.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createDialogCard } = await import('../public/view/dialog-card.js');

const session = '7d4e1b20-2222-4333-8444-955566667777';

/** What the terminal shows once these keys came to it. @typedef {(sent: readonly string[]) => readonly string[]} Drawn */

/**
 * @typedef {object} Question
 * @property {string} what
 * @property {'claude' | 'codex' | 'agy'} agent
 * @property {readonly string[] | Drawn} screen — what the terminal shows; the keys take its cursor along its rows, unless told how
 * @property {Readonly<Record<string, string>>} keys — by each button of the card, from its top on, all that comes to the terminal;
 *   "Purple" stands for one's own words
 */

/** What each agent marks the row under its cursor with. */
const marks = { claude: '❯', codex: '›', agy: '>' };

/** How far the arrows took a cursor. @param {readonly string[]} sent @param {string} ahead @param {string} back */
const moved = (sent, ahead, back) => sent.filter((key) => key === ahead).length - sent.filter((key) => key === back).length;

/**
 * The screen of a question that the arrows go along: its rows are the numbered ones, from the first that a button is named after, those
 * that go on from it, and those a button is named after. The digit of the line for one's own words takes the cursor there, and agy's
 * Enter opens a line for them.
 * @param {Question} question
 * @returns {Drawn}
 */
const goneAlong = ({ agent, screen, keys: buttons }) => (sent) => {
  if (typeof screen === 'function') return screen(sent);
  const mark = marks[agent];
  const names = Object.keys(buttons).map((name) => name.replace(/^[☐☑] /, ''));
  const texts = screen.map((line) => line.trimStart().replace(mark, ' ').trim());
  const isNamed = (/** @type {string} */ text) => names.some((name) => text.replace(/^\d+\. (?:\[.\] )?/, '').startsWith(name));
  const first = texts.findIndex(isNamed);
  const rows = texts.flatMap((text, at) => (at >= first && (/^\d+\. |^(?:Next|Submit)$/.test(text) || isNamed(text)) ? [at] : []));
  const start = rows.findIndex((at) => screen[at]?.trimStart().startsWith(mark));
  const number = sent.findLast((key) => /^\d$/.test(key));
  const cursor = number === undefined ? start + moved(sent, 'down', 'up') : rows.findIndex((at) => screen[at]?.trimStart().startsWith(`${number}.`));
  const column = screen[rows[start] ?? -1]?.indexOf(mark) ?? 0;
  const drawn = screen.map((line, at) => (rows.includes(at) ? `${line.slice(0, column)}${at === rows[cursor] ? mark : ' '}${line.slice(column + 1)}` : line));
  if (agent !== 'agy' || !sent.includes('enter')) return drawn;
  return [...drawn.slice(0, (rows.at(-1) ?? 0) + 1), '', '  Your answer:', '  ', '', '  enter Submit · esc Back', 'esc to cancel'];
};

/**
 * Presses each button of the card over a terminal that asks this, one after another, each time as if it were the first.
 * @param {Question['agent']} agent
 * @param {Drawn} drawn
 * @returns {Promise<string[]>} — a line for each: what stands on it, and the keys it sent, or why its answer was refused
 */
async function keysOfEachButton(agent, drawn) {
  /** @type {string[]} */
  const sent = [];
  const composer = createComposer({
    find: inPane({ agent, pane: 'w1:p1', status: 'busy' }),
    async herdr([, command, , ...rest]) {
      if (command === 'read') return { ok: true, json: undefined, text: drawn(sent).join('\n') };
      sent.push(command === 'send-keys' ? rest.join(' ') : `"${rest.join(' ')}"`);
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    },
  });
  /** What came of the last answer. @type {Promise<import('../public/model/dialog.js').DialogReply> | undefined} */
  let answered;
  const { element, show } = createDialogCard({
    session,
    asker: agent,
    answer(answer) {
      const taken = parseDialogAnswer(overTheWire(answer));
      // the viewer has no reply to one it cannot read
      answered = taken === undefined ? Promise.resolve(parseDialogReply(undefined)) : composer.answer(session, taken, async () => []);
      return answered;
    },
  });
  const look = async () => {
    const live = parseLiveState(overTheWire(await composer.liveState(session)));
    assert.ok(live?.state === 'live' && live.dialog, 'the screen is not made out as a question');
    show(live.dialog);
    assert.equal(element.querySelectorAll('.dialog-cancel').length, 1, 'one way out, apart from the others');
    return [...element.querySelectorAll('button:not(.dialog-card-fold)')];
  };

  /** @type {string[]} */
  const pressed = [];
  for (const at of (await look()).keys()) {
    const button = (await look())[at];
    assert.ok(button instanceof window.HTMLButtonElement);
    const words = button.parentElement?.querySelector('input');
    if (words) words.value = 'Purple';
    button.click();
    const reply = await answered;
    const typed = sent.splice(0).join(' ');
    const name = button.querySelector('.dialog-option-label')?.textContent ?? button.textContent;
    const came = reply?.ok ? typed : `${reply?.error} after ${typed || 'no key'}`;
    pressed.push(`${name}: ${came}`);
  }
  return pressed;
}

const rule = '─'.repeat(60);
/** The edge Claude Code draws its own screens under. */
const edge = '▔'.repeat(60);

/**
 * Claude Code's question of one answer, its cursor on the line for one's own words.
 * @param {string} header
 * @param {string} line — what stands there
 * @param {readonly string[]} under — the keys told
 */
const colourOnLine = (header, line, under) => [rule, `  ${header}`, '', '  Which colour do you prefer?', '    1. Red', '       Warm', '    2. Green', `  ❯ 3. ${line}`, ...under];

/**
 * Claude Code's question whether to run a command, as 2.1.358 draws it.
 * @param {{ rows: readonly string[], cursor: number, from?: string, keys?: string }} asked — from: the agent that is to run it; keys: told
 *   under it, as they are while the cursor is on a row that has words to change
 */
const permission = ({ rows, cursor, from = '', keys = 'esc to cancel' }) => [
  rule,
  ` Bash command${from}`,
  ' Run the tests',
  '',
  '╌'.repeat(60),
  ' npm test -- --watch=false',
  '╌'.repeat(60),
  '',
  ' Do you want to proceed?',
  ...rows.map((row, at) => ` ${at === cursor ? '❯' : ' '} ${row}`),
  '',
  ` ${keys}`,
];

/**
 * The same in a narrow terminal, where the words not to ask about again stand beside their row while the cursor is on it. Only on a plain
 * yes or no is Tab told, and cut.
 * @param {number} start — the row the cursor is on at first
 * @returns {Drawn}
 */
const narrowPermission = (start) => (sent) => {
  const cursor = start + moved(sent, 'down', 'up');
  const command = cursor === 1 ? ['2. Yes, and don’t   npm te…', '   ask again for:'] : ['2. Yes, and don’t ask', '   again for: npm test *'];
  const rows = [['1. Yes'], command, ['3. Yes, and switch to auto', '   mode'], ['4. No']];
  return [
    '─'.repeat(30),
    ' Bash command',
    ' npm test',
    '',
    ' Do you want to proceed?',
    ...rows.flatMap((row, at) => row.map((line, part) => ` ${at === cursor && part === 0 ? '❯' : ' '} ${line}`)),
    '',
    cursor === 0 || cursor === 3 ? ' tab to amen… · esc to cancel' : ' esc to cancel',
  ];
};

/**
 * Claude Code's plan, and what to do with it, as 2.1.358 draws them.
 * @param {{ cursor: string, last?: readonly string[], keys?: string }} at — cursor: the row it is on; last: the line for what to change,
 *   while the cursor is on another; keys: told under it
 */
const plan = ({ cursor, last = ['3. Tell Claude what to change', '   shift+tab to approve with this feedback'], keys = 'ctrl+g to edit in VS Code · ~/.claude/plans/water-the-beds.md · esc to cancel' }) => [
  edge,
  '   Ready to code?',
  "   Here is Claude's plan:",
  '',
  `  ${'╌'.repeat(56)}`,
  '   Water the beds',
  '',
  '   1. Water bed 1',
  '   2. Water bed 2',
  `  ${'╌'.repeat(56)}`,
  '',
  `  ${'─'.repeat(56)}`,
  '   Would you like to proceed?',
  '',
  ...['1. Yes, and use auto mode', '2. Yes, manually approve edits'].map((row) => `   ${row === cursor ? '❯' : ' '} ${row}`),
  ...(cursor.startsWith('3.') ? [`   ❯ ${cursor}`, '        shift+tab to approve with this feedback'] : last.map((line) => `     ${line}`)),
  '',
  `   ${keys}`,
];

/**
 * Claude Code's question of several answers, as 2.1.358 draws it.
 * @param {string} header
 * @param {readonly string[]} rows — the last of them goes on from it
 */
const sizes = (header, rows) => [
  rule,
  `  ${header}`,
  '',
  '  Which sizes?',
  ...rows,
  '',
  '  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel',
];

/**
 * What is in view of a list with more rows than there is room for: they move along only as the cursor leaves them.
 * @param {{ count: number, room: number, cursor: number }} list — cursor: where it is at first, the last row in view; the row after the
 *   list's last one is under it, always in view
 * @param {readonly string[]} sent
 */
const inView = ({ count, room, cursor }, sent) => {
  let first = Math.max(0, Math.min(cursor, count - 1) - room + 1);
  let at = cursor;
  for (const key of sent) {
    at += moved([key], 'down', 'up');
    if (at < count) first = Math.min(at, Math.max(first, at - room + 1));
  }
  return { first, at, below: count - first - room };
};

/**
 * Claude Code's question in a low terminal: at the edge beyond which it has more answers stands an arrow, and under them how many are
 * out of view.
 * @param {{ header: string, answers: readonly string[], onward?: string, room: number, cursor: number }} question — onward: the
 *   row that goes on from it; room: for so many answers
 * @returns {Drawn}
 */
const lowQuestion = ({ header, answers, onward, room, cursor }) => (sent) => {
  const { first, at, below } = inView({ count: answers.length, room, cursor }, sent);
  const rows = answers.slice(first, first + room).flatMap((answer, place) => {
    const edge = place === 0 && first > 0 ? '↑' : place === room - 1 && below > 0 ? '↓' : ' ';
    return [`  ${first + place === at ? '❯' : edge} ${first + place + 1}. ${answer}`, `           about ${answer.replace(/^\[.\] /, '')}`];
  });
  return [
    rule,
    `  ${header}`,
    '',
    '  Which beds need water?',
    ...rows,
    ...(onward === undefined ? [] : [`  ${at === answers.length ? '❯' : ' '}    ${onward}`]),
    `  +${answers.length - room} more option${answers.length - room === 1 ? '' : 's'}${answers.at(-1) === '[✔] Moist' && below > 0 ? ` · Option ${answers.length} selected` : ''}`,
    '  ↑/↓ to navigate · space to toggle · esc to cancel',
  ];
};

/**
 * The rows of a list of Claude Code's in a low terminal, between lines that tell how many are out of view.
 * @param {readonly string[]} rows
 * @param {{ room: number, cursor: number }} list
 * @param {readonly string[]} sent
 */
const lowList = (rows, { room, cursor }, sent) => {
  const { first, at, below } = inView({ count: rows.length, room, cursor }, sent);
  return [
    ...(first > 0 ? [`    ↑ ${first} more`] : []),
    ...rows.slice(first, first + room).map((row, place) => `  ${first + place === at ? '❯' : ' '} ${row}`),
    ...(below > 0 ? [`    ↓ ${below} more`] : []),
  ];
};

/**
 * The same where each answer takes several lines: how many are out of view over the others, and under them, stands in a line of its own for
 * either.
 * @param {{ header: string, answers: readonly string[], onward?: string, room: number, cursor: number }} question
 * @returns {Drawn}
 */
const lowQuestionOfLongAnswers = ({ header, answers, onward, room, cursor }) => (sent) => [
  rule,
  `  ${header}`,
  '',
  '  Which of these should I do this week?',
  ...lowList(answers.map((answer, at) => `${at + 1}. ${answer}`), { room, cursor }, sent).flatMap((row) => (/ more$/.test(row) ? [row] : [row, '           and take the old hose', '           off its hook by the door'])),
  ...(onward === undefined ? [] : [`  ${inView({ count: answers.length, room, cursor }, sent).at === answers.length ? '❯' : ' '}    ${onward}`]),
  '',
  '  ↑/↓ to navigate · space to toggle · esc to cancel',
];

/** A question of one answer as 2.1.296 draws it, one more choice apart from them. @param {{ cursor: string }} at — the row it is on */
const colourAndChat = ({ cursor }) => [
  rule,
  '←  ☐ Colour  ☐ Sizes  ✔ Submit  →',
  '',
  'Which colour do you prefer?',
  '',
  ...['1. Red', '   Warm', '2. Green', '   Calm', '3. Type something.', rule, '4. Chat about this'].map((row) => (row === rule ? row : `${row === cursor ? '❯' : ' '} ${row}`)),
  '',
  'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
];

/** A question of several answers as 2.1.296 draws it, one more choice apart from them, its cursor on this row. @param {{ cursor: string }} at */
const bedsAndChat = ({ cursor }) => {
  const rows = ['1. [ ] The sunny one', '2. [ ] The shady one', '3. [ ] Type something', '   Next', rule, '4. Chat about this'];
  return [
    rule,
    '←  ☐ Beds  ☐ When  ✔ Submit  →',
    '',
    'Which beds need water?',
    '',
    ...rows.map((row) => (row === rule ? row : `${row.endsWith(cursor) ? '❯' : ' '} ${row}`)),
    '',
    'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
  ];
};

/**
 * Claude Code's /memory: its switch is marked as well as a row of its list, and the keys told tell which of the two has the cursor.
 * @param {number} start — the row the cursor is on at first, the switch being 0
 * @returns {Drawn}
 */
const memory = (start) => (sent) => {
  const cursor = start + moved(sent, 'down', 'up');
  const files = ['User instructions      Saved in ~/.claude/CLAUDE.md', 'Project instructions   Saved in ./CLAUDE.md'];
  return [
    edge,
    '  Memory',
    '',
    '  ❯ Auto-memory  on',
    '',
    ...files.map((file, at) => `  ${at + 1 === Math.max(1, cursor) ? '❯' : ' '} ${file}`),
    '',
    '  Learn more: https://code.claude.com/docs/en/memory',
    '',
    `  ↑/↓ to navigate · ${cursor === 0 ? 'space to toggle' : 'enter to select'} · esc to close`,
  ];
};

const modelKeys = '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel';
const levels = ['Low', 'Medium', 'High', 'xHigh', 'Max'];
/**
 * The effort under Claude Code's models: each has one of its own by the settings, until ← or → choose one, which goes along with the cursor
 * from then on.
 * @param {readonly string[]} own — of each model
 * @param {{ start: number, cursor: number }} at — the model that the cursor was on at first, and the one that it is on
 * @param {readonly string[]} sent
 */
const effortOf = (own, { start, cursor }, sent) => {
  const isChosen = sent.includes('left') || sent.includes('right');
  return isChosen ? levels[levels.indexOf(own[start] ?? '') + moved(sent, 'right', 'left')] : own[cursor];
};
/**
 * Claude Code's /model: the arrows take its cursor along the models, and the effort set along its levels.
 * @param {readonly string[]} own — the effort of each model by the settings
 * @returns {Drawn}
 */
const claudeModels = (own) => (sent) => {
  const cursor = 1 + moved(sent, 'down', 'up');
  const rows = ['1. Sonnet ✔', '2. Opus', '3. Haiku'].map((row, at) => `  ${at === cursor ? '❯' : ' '} ${row}`);
  return [
    edge,
    '  Select model',
    '  Your pick is the default for new sessions.',
    '',
    ...rows,
    '',
    `  ◐ ${effortOf(own, { start: 1, cursor }, sent)} effort ←/→ to adjust`,
    '',
    modelKeys,
  ];
};
/** The same with more models than it has room for: the three about the cursor, and arrows where there are more. @param {readonly string[]} sent */
const manyClaudeModels = (sent) => {
  const cursor = 2 + moved(sent, 'down', 'up');
  const [above, chosen, below] = ['1. Fable', '2. Opus', '3. Sonnet ✔', '4. Haiku', '5. Local gateway'].slice(cursor - 1, cursor + 2);
  return [
    edge,
    '  Select model',
    '',
    `  ↑ ${above}`,
    `  ❯ ${chosen}`,
    `  ↓ ${below}`,
    '    … +2 models',
    '',
    modelKeys,
  ];
};

/**
 * Claude Code's /rewind with more messages than it has room for: the one under the cursor and the one over it, and how many there are
 * more over and under those.
 * @param {readonly string[]} sent
 */
const manyMessages = (sent) => {
  const messages = ['Water the tomatoes', 'Water the beans', 'Water the peas', 'Water the leeks', '(current)'];
  const cursor = 2 + moved(sent, 'down', 'up');
  return [
    edge,
    '  Rewind',
    '',
    '  Restore the code and/or conversation to the point before…',
    '',
    ...(cursor > 1 ? [`    ↑ ${cursor - 1} more`] : []),
    `    ${messages[cursor - 1]}`,
    '    No code changes',
    '',
    `  ❯ ${messages[cursor]}`,
    '    No code changes',
    '',
    `    ↓ ${messages.length - cursor - 1} more`,
    '',
    '  ↑/↓ to navigate · enter to continue · esc to cancel',
  ];
};

/**
 * The same in a very low terminal, where the messages stand one right under another, without what rewinding them does to the code, and
 * the keys take two lines of a narrow one.
 * @param {number} start — the message the cursor is on at first
 * @returns {Drawn}
 */
const messagesInLines = (start) => (sent) => [
  edge,
  '  Rewind',
  '',
  '  Restore the code and/or conversation to',
  '  the point before…',
  '',
  ...lowList(['Water the tomatoes', 'Water the beans', 'Water the peas', '(current)'], { room: 2, cursor: start }, sent),
  '',
  '  enter to continue · esc to',
  '  cancel',
];

/**
 * What to do with a plan in a very low terminal: the row under the cursor alone, with no word of the others.
 * @param {number} start — the row the cursor is on at first
 * @returns {Drawn}
 */
const lowPlan = (start) => (sent) => {
  const cursor = start + moved(sent, 'down', 'up');
  const row = ['1. Yes, and use auto mode', '2. Yes, manually approve edits', sent.length > 0 && start === 2 ? '3. Purple' : '3. Tell Claude what to change'][cursor];
  // under the last one there is no room for the keys
  const under = cursor === 2 ? ['        shift+tab to approve with this feedback'] : ['', '   ctrl+g to edit in VS Code · ~/.claude/plans/water-the-beds.md · esc to cancel'];
  return ['● Here is my plan.', edge, '   Ready to code?                       ↓', `  ${'─'.repeat(56)}`, '   Would you like to proceed?', '', `   ❯ ${row}`, ...under];
};

const beds = ['Tomatoes', 'Beans', 'Peas', 'Carrots', 'Onions', 'Beets', 'Leeks', 'Chard', 'Kale', 'Basil'];

/**
 * Codex's question in a low terminal, with room for four of its answers: that there are more, the number of the chosen one tells.
 * @param {number} start — the answer the cursor is on at first
 * @returns {Drawn}
 */
const lowBeds = (start) => (sent) => {
  const answers = [...beds, 'Other'];
  const { first, at } = inView({ count: answers.length, room: 4, cursor: start }, sent);
  return [
    '',
    '  Which bed?',
    '',
    ...answers.slice(first, first + 4).map((answer, place) => `  ${first + place === at ? '›' : ' '} ${first + place + 1}. ${answer}`),
    '',
    `  enter submit   ^] skip   option ${at + 1}/${answers.length}`,
    '  shift+→ main prompt',
  ];
};

/**
 * Rows of a list of Codex's in a low terminal, between arrows that tell that there are more, but not how many. Those after the ninth have
 * no number.
 * @param {readonly string[]} names
 * @param {{ room: number, cursor: number }} list
 * @param {readonly string[]} sent
 */
const lowCodexList = (names, { room, cursor }, sent) => {
  const { first, at, below } = inView({ count: names.length, room, cursor }, sent);
  const rows = names.slice(first, first + room).map((name, place) => `${first + place === at ? '›' : ' '} ${first + place < 9 ? `${first + place + 1}. ` : '    '}${name}`);
  return [first > 0 ? '↑' : '', ...rows, below > 0 ? '↓' : ''];
};

const agyRule = ['      Antigravity CLI 1.5.8', '', rule];
/** agy's prompt box, and a panel under it. @param {readonly string[]} panel */
const underBox = (panel) => [...agyRule, '>', rule, ...panel, `${' '.repeat(30)}Gemini 4 Argon · high`];
/** The actions of a server in agy's /mcp: ← and → go along them, the chosen one in brackets. @param {readonly string[]} sent */
const agyActions = (sent) => {
  const actions = ['Restart', 'Disable', 'Log'].map((action, at) => (at === 1 + moved(sent, 'right', 'left') ? `[${action}]` : action));
  return underBox([
    'MCP Servers',
    '>  ✓ shop-db  Tools: list_orders, +12 more',
    `    ${actions.join('   ')}`,
    'Keyboard: ↑/↓ Navigate  ←/→ Action  enter Select  esc Cancel',
  ]);
};
/** agy's /model, its gauge of the effort drawn so. @param {readonly string[]} gauge */
const agyModelsAt = (gauge) =>
  underBox([
    'Switch Model',
    '  Search:',
    `          ${rule}`,
    '  Gemini 4 Carbon',
    '> Gemini 4 Argon        (current)',
    '  GPT-OSS 120B (Medium)',
    `  Effort  ◂      ${gauge.join('━━━━━━━━━━')}      ▸`,
    '                low      medium      high',
    'Keyboard: ↑/↓ Navigate  ←/→ Effort  enter Select  esc Go Back',
  ]);
/** ← and → take the effort of the model chosen along its levels. @param {readonly string[]} sent */
const agyModels = (sent) => {
  const set = 1 + moved(sent, 'right', 'left');
  return agyModelsAt([0, 1, 2].map((level) => (level === set ? '◉' : level < set ? '●' : '○')));
};

/** @type {readonly Question[]} */
const questions = [
  {
    what: 'Claude Code: whether to run a command',
    agent: 'claude',
    screen: [
      rule,
      ' Bash command',
      '   npm test',
      '',
      ' Do you want to proceed?',
      ' ❯ 1. Yes',
      '   2. Yes, and don’t ask again',
      '   3. No',
      '',
      ' Esc to cancel · Tab to amend',
    ],
    keys: { Yes: '1', 'Yes, and don’t ask again': '2', No: '3', 'Cancel (Esc)': 'esc' },
  },
  // what is asked may begin with a number as its answers do, but not where theirs stand
  {
    what: 'Claude Code: whether to run a command told of by the number of its step',
    agent: 'claude',
    screen: [
      rule,
      ' Bash command',
      ' 1. Commit the move',
      '',
      '╌'.repeat(60),
      " git commit -m 'Move the shop' -m '1. Copy the data'",
      '╌'.repeat(60),
      '',
      ' Do you want to proceed?',
      ' ❯ 1. Yes',
      '   2. No',
      '',
      ' tab to amend · esc to cancel',
    ],
    keys: { Yes: '1', No: '2', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a question that begins with a number',
    agent: 'claude',
    screen: [
      rule,
      '  Ask · Beds',
      '',
      '  2. And which bed after that?',
      '  ❯ 1. Sunny',
      '       about Sunny',
      '    2. Shady',
      '       about Shady',
      '    3. Type something else',
      '',
      '  ↑/↓ to navigate · enter to select · esc to cancel',
    ],
    keys: { Sunny: '1', Shady: '2', Answer: '3 "Purple" enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a question of several answers that begins with a number, the cursor on the row that goes on',
    agent: 'claude',
    screen: [
      rule,
      '  Ask  Colour ✔   Beds   Submit',
      '',
      '  2. Which beds need water?',
      '    1. [✔] Sunny',
      '    2. [ ] Type something else',
      '  ❯    Next',
      '',
      '  ↑/↓ to navigate · enter to confirm · esc to cancel',
    ],
    keys: { '☑ Sunny': 'up up space', Add: 'up "Purple" up', '← Previous': 'up up left', 'Next →': 'enter', 'Cancel (Esc)': 'esc' },
  },
  // on a row with words of its own to change, digits are typed into them: what is not to be asked about again, a note to the answer
  {
    what: 'Claude Code: whether to run a command, the cursor on what not to ask about again',
    agent: 'claude',
    screen: permission({ rows: ['1. Yes', '2. Yes, and don’t ask again for: npm test *', '3. Yes, and switch to auto mode', '4. No'], cursor: 1 }),
    keys: {
      Yes: 'up enter',
      'Yes, and don’t ask again for: npm test *': 'enter',
      'Yes, and switch to auto mode': 'down enter',
      No: 'down down enter',
      'Cancel (Esc)': 'esc',
    },
  },
  // in a narrow terminal that row is drawn anew under the cursor: the arrows go over it all the same, and it is picked once it has the cursor
  {
    what: 'Claude Code: whether to run a command in a narrow terminal, the cursor under what not to ask about again',
    agent: 'claude',
    screen: narrowPermission(2),
    keys: { Yes: 'up up enter', 'Yes, and don’t ask': 'no-dialog after up', 'Yes, and switch to auto': 'enter', No: 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: whether to run a command in a narrow terminal, the cursor on a plain answer',
    agent: 'claude',
    screen: narrowPermission(0),
    keys: { Yes: '1', 'Yes, and don’t ask': '2', 'Yes, and switch to auto': '3', No: '4', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: whether to run a command, a note to the answer open',
    agent: 'claude',
    screen: permission({ rows: ['1. Yes, and tell Claude what to do next', '2. Yes, and don’t ask again for: npm test *', '3. No'], cursor: 0 }),
    keys: {
      'Yes, and tell Claude what to do next': 'enter',
      'Yes, and don’t ask again for: npm test *': 'down enter',
      No: 'down down enter',
      'Cancel (Esc)': 'esc',
    },
  },
  // while agents work in the background the key that stops them is told as well, wherever the cursor is
  {
    what: 'Claude Code: whether an agent may run a command, the cursor on what not to ask about again',
    agent: 'claude',
    screen: permission({
      rows: ['1. Yes', '2. Yes, and don’t ask again for: npm test *', '3. Yes, and switch to auto mode', '4. No'],
      cursor: 1,
      from: ' · from the general-purpose agent',
      keys: 'ctrl+x ctrl+k twice to stop background agents · esc to cancel',
    }),
    keys: {
      Yes: 'up enter',
      'Yes, and don’t ask again for: npm test *': 'enter',
      'Yes, and switch to auto mode': 'down enter',
      No: 'down down enter',
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'Claude Code: whether an agent may run a command, the cursor on a plain answer',
    agent: 'claude',
    screen: permission({
      rows: ['1. Yes', '2. Yes, and don’t ask again for: npm test *', '3. No'],
      cursor: 0,
      from: ' · from the general-purpose agent',
      keys: 'tab to amend · ctrl+x ctrl+k twice to stop background agents · esc to cancel',
    }),
    keys: { Yes: '1', 'Yes, and don’t ask again for: npm test *': '2', No: '3', 'Cancel (Esc)': 'esc' },
  },
  // where no answer has words to change, Enter alone is told
  {
    what: 'Claude Code: whether to fetch a page',
    agent: 'claude',
    screen: [
      rule,
      ' Fetch',
      ' Claude wants to fetch content from example.com',
      '',
      ' Do you want to allow Claude to fetch this content?',
      '   1. Yes',
      "   2. Yes, and don't ask again for example.com",
      ' ❯ 3. No, and tell Claude what to do differently',
      '',
      ' enter to confirm · esc to cancel',
    ],
    keys: { Yes: '1', "Yes, and don't ask again for example.com": '2', 'No, and tell Claude what to do differently': '3', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: one of several questions',
    agent: 'claude',
    screen: colourAndChat({ cursor: '2. Green' }),
    keys: {
      Red: '1',
      Green: '2',
      Answer: '3 "Purple" enter',
      'Chat about this': '4',
      '← Previous': 'left',
      'Next →': 'right',
      'Cancel (Esc)': 'esc',
    },
  },
  // under the line for one's own words neither digits do anything, nor ← and →
  {
    what: 'Claude Code: one of several questions, the cursor on what stands apart from its answers',
    agent: 'claude',
    screen: colourAndChat({ cursor: '4. Chat about this' }),
    keys: {
      Red: 'up up up enter',
      Green: 'up up enter',
      Answer: 'up "Purple" enter',
      'Chat about this': 'enter',
      '← Previous': 'up up up left',
      'Next →': 'up up up right',
      'Cancel (Esc)': 'esc',
    },
  },
  // on the line for one's own words digits are typed into them, and ← and → move there. A key told there alone takes them to an
  // editor — but none is where the computer has no editor, and in a narrow terminal it stands a line higher
  {
    what: 'Claude Code: a question of one answer, the cursor on the line for one’s own words',
    agent: 'claude',
    screen: colourOnLine('Ask · Colour', 'Type something else', ['', '  ↑/↓ to navigate · enter to submit · esc to cancel']),
    keys: { Red: 'up up enter', Green: 'up enter', Answer: '"Purple" enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: one of several questions, words of one’s own on their line',
    agent: 'claude',
    screen: colourOnLine('Ask  Colour   Sizes   Submit', 'Violet, or press space to pick', ['  enter to submit · ctrl+g to edit in VS Code ·', '  esc to cancel']),
    keys: { Red: 'up up enter', Green: 'up enter', 'Violet, or press space to pick': 'enter', '← Previous': 'up up left', 'Next →': 'up up right', 'Cancel (Esc)': 'esc' },
  },
  // that line is the last one: an answer may be called the same
  {
    what: 'Claude Code: answers called as its line for one’s own words is',
    agent: 'claude',
    screen: [
      rule,
      '  Ask · Next',
      '',
      '  What next?',
      '  ❯ 1. Type something',
      '       about Type something',
      '    2. Type something else',
      '    3. Nothing',
      '    4. Type something else',
      '',
      '  ↑/↓ to navigate · enter to select · esc to cancel',
    ],
    keys: { 'Type something': '1', 'Type something else': '2', Nothing: '3', Answer: '4 "Purple" enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: answers to tick called as its line for one’s own words is',
    agent: 'claude',
    screen: sizes('Ask · Next', ['  ❯ 1. [ ] Type something', '    2. [ ] Nothing', '    3. [ ] Type something else', '       Submit']),
    keys: { '☐ Type something': '1', '☐ Nothing': '2', Add: 'down down "Purple" up', 'Cancel (Esc)': 'esc' },
  },
  // of a plan the same key is told all the time, for the file it is in. On its line for what to change Enter turns the plan down, with
  // nothing typed there as well: the digit opens it, and the page has a field for it then
  {
    what: 'Claude Code: a plan to approve',
    agent: 'claude',
    screen: plan({ cursor: '1. Yes, and use auto mode' }),
    keys: { 'Yes, and use auto mode': '1', 'Yes, manually approve edits': '2', 'Tell Claude what to change': '3', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a plan to approve, the cursor on its second row, no editor to take it to',
    agent: 'claude',
    screen: plan({ cursor: '2. Yes, manually approve edits', keys: 'esc to cancel' }),
    keys: { 'Yes, and use auto mode': '1', 'Yes, manually approve edits': '2', 'Tell Claude what to change': '3', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a plan to approve, the cursor on the line for what to change',
    agent: 'claude',
    screen: plan({ cursor: '3. Tell Claude what to change' }),
    keys: { 'Yes, and use auto mode': 'up up enter', 'Yes, manually approve edits': 'up enter', Answer: '"Purple" enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a plan to approve in a very low terminal, the cursor on its first row',
    agent: 'claude',
    screen: lowPlan(0),
    keys: { 'Yes, and use auto mode': 'enter', '↓ more': 'down', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a plan to approve in a very low terminal, the cursor on the line for what to change',
    agent: 'claude',
    screen: lowPlan(2),
    keys: { Answer: '"Purple" enter', '↑ 2 more': 'up', 'Cancel (Esc)': 'esc' },
  },
  // in a narrow terminal what stands there is cut
  {
    what: 'Claude Code: a plan to approve in a narrow terminal, the cursor on the line for what to change',
    agent: 'claude',
    screen: plan({ cursor: '3. Tell Claude what to cha…' }),
    keys: { 'Yes, and use auto mode': 'up up enter', 'Yes, manually approve edits': 'up enter', Answer: '"Purple" enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a plan to approve in a narrow terminal, with no key for what is typed',
    agent: 'claude',
    screen: plan({ cursor: '1. Yes, and use auto mode', last: ['3. Tell Claude what to', '   change'] }),
    keys: { 'Yes, and use auto mode': '1', 'Yes, manually approve edits': '2', 'Tell Claude what to': '3', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a plan to approve, what to change typed',
    agent: 'claude',
    screen: plan({ cursor: '3. Water the beans first' }),
    keys: { 'Yes, and use auto mode': 'up up enter', 'Yes, manually approve edits': 'up enter', 'Water the beans first': 'enter', 'Cancel (Esc)': 'esc' },
  },
  // each agent has its own name for the line for one's own words: what is called as another's is an answer, or a message
  {
    what: 'Claude Code: answers called as other agents call the line for one’s own words',
    agent: 'claude',
    screen: [
      rule,
      '  Ask · Colour',
      '',
      '  Which colour do you prefer?',
      '  ❯ 1. Other',
      '       None of these',
      '    2. Write-in...',
      '    3. Type your answer',
      '    4. Type something else',
      '',
      '  ↑/↓ to navigate · enter to select · esc to cancel',
    ],
    keys: { Other: '1', 'Write-in...': '2', 'Type your answer': '3', Answer: '4 "Purple" enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a message of /rewind that reads as the line for one’s own words',
    agent: 'claude',
    screen: [
      edge,
      '  Rewind',
      '',
      '  Restore the code and/or conversation to the point before…',
      '',
      '    Type something into the search: it hangs',
      '    No code changes',
      '',
      '  ❯ (current)',
      '',
      '  Enter to continue · Esc to cancel',
    ],
    keys: { 'Type something into the search: it hangs': 'up enter', '(current)': 'enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: several answers, the cursor on one',
    agent: 'claude',
    screen: sizes('Ask  Colour ✔   Sizes   Submit', [
      '  ❯ 1. [ ] Small',
      '    2. [ ] Large',
      '    3. [ ] Type something else',
      '       Next',
    ]),
    keys: { '☐ Small': '1', '☐ Large': '2', Add: 'down down "Purple" up', '← Previous': 'left', 'Next →': 'right', 'Cancel (Esc)': 'esc' },
  },
  // there digits, Space and the arrows ← and → are typed into the words
  {
    what: 'Claude Code: several answers, the cursor in one’s own words',
    agent: 'claude',
    screen: sizes('Ask  Colour ✔   Sizes   Submit', [
      '    1. [ ] Small',
      '    2. [ ] Large',
      '  ❯ 3. [✔] Medium',
      '       Next',
    ]),
    keys: {
      '☐ Small': 'up up space',
      '☐ Large': 'up space',
      '☑ Medium': 'up 3',
      '← Previous': 'up up left',
      'Next →': 'down enter',
      'Cancel (Esc)': 'esc',
    },
  },
  // and there they do nothing
  {
    what: 'Claude Code: several answers, the cursor on the row that goes on',
    agent: 'claude',
    screen: sizes('Ask  Colour ✔   Sizes   Submit', [
      '    1. [ ] Small',
      '    2. [ ] Large',
      '    3. [✔] Medium',
      '  ❯    Next',
    ]),
    keys: {
      '☐ Small': 'up up up space',
      '☐ Large': 'up up space',
      '☑ Medium': 'up up 3',
      '← Previous': 'up up up left',
      'Next →': 'enter',
      'Cancel (Esc)': 'esc',
    },
  },
  // the row that goes on is one on the way to an answer under it, and digits do nothing there either
  {
    what: 'Claude Code: several answers and one apart from them, the cursor in one’s own words',
    agent: 'claude',
    screen: bedsAndChat({ cursor: 'Type something' }),
    keys: {
      '☐ The sunny one': 'up up space',
      '☐ The shady one': 'up space',
      Add: '"Purple" up',
      'Chat about this': 'down down enter',
      '← Previous': 'up up left',
      'Next →': 'down enter',
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'Claude Code: several answers and one apart from them, the cursor on that',
    agent: 'claude',
    screen: bedsAndChat({ cursor: 'Chat about this' }),
    keys: {
      '☐ The sunny one': 'up up up up space',
      '☐ The shady one': 'up up up space',
      Add: 'up up "Purple" up',
      'Chat about this': 'enter',
      '← Previous': 'up up up up left',
      'Next →': 'up enter',
      'Cancel (Esc)': 'esc',
    },
  },
  // with none ticked its Submit would go to a review with nothing in it
  {
    what: 'Claude Code: a question of several answers alone, none ticked',
    agent: 'claude',
    screen: sizes('Ask · Sizes', ['  ❯ 1. [ ] Small', '    2. [ ] Type something else', '       Submit']),
    keys: { '☐ Small': '1', Add: 'down "Purple" up', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a question of several answers alone, one ticked',
    agent: 'claude',
    screen: sizes('Ask · Sizes', ['  ❯ 1. [✔] Small', '    2. [ ] Type something else', '       Submit']),
    keys: { '☑ Small': '1', Add: 'down "Purple" up', Submit: 'down down enter', 'Cancel (Esc)': 'esc' },
  },
  // in a low terminal some of the answers are out of view: the arrows go over those as well
  {
    what: 'Claude Code: several answers in a low terminal, the cursor on the first',
    agent: 'claude',
    screen: lowQuestion({ header: 'Ask · Beds', answers: ['[✔] Sunny', '[ ] Shady', '[ ] Dry', '[ ] Low', '[ ] Type something else'], onward: 'Submit', room: 4, cursor: 0 }),
    keys: {
      '☑ Sunny': '1',
      '☐ Shady': '2',
      '☐ Dry': '3',
      '☐ Low': '4',
      '↓ 1 more': 'down down down down',
      Submit: 'down down down down down enter',
      'Cancel (Esc)': 'esc',
    },
  },
  // one that is ticked may be out of view, and is told of only if it is one's own words: the way to send them is offered all the same
  {
    what: 'Claude Code: several answers in a low terminal, one’s own words ticked and out of view',
    agent: 'claude',
    screen: lowQuestion({ header: 'Ask · Beds', answers: ['[ ] Sunny', '[ ] Shady', '[ ] Dry', '[ ] Low', '[✔] Moist'], onward: 'Submit', room: 2, cursor: 0 }),
    keys: {
      '☐ Sunny': '1',
      '☐ Shady': '2',
      '↓ 3 more': 'down down down',
      Submit: 'down down down down down enter',
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'Claude Code: several answers in a very low terminal, the cursor in one’s own words, ticked',
    agent: 'claude',
    screen: lowQuestion({ header: 'Ask · Beds', answers: ['[ ] Sunny', '[ ] Shady', '[ ] Dry', '[ ] Low', '[✔] Moist'], onward: 'Submit', room: 1, cursor: 4 }),
    keys: { '☑ Moist': 'up 5', '↑ 4 more': 'up', Submit: 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: several answers in a low terminal, the cursor on the row that goes on',
    agent: 'claude',
    screen: lowQuestion({ header: 'Ask  Beds   When   Submit', answers: ['[✔] Sunny', '[ ] Shady', '[ ] Dry', '[ ] Low', '[ ] Type something else'], onward: 'Next', room: 2, cursor: 5 }),
    keys: {
      '☐ Low': 'up up space',
      Add: 'up "Purple" up',
      '↑ 3 more': 'up up up up',
      '← Previous': 'up up up up up left',
      'Next →': 'enter',
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'Claude Code: one of several questions in a very low terminal, the cursor on the line for one’s own words',
    agent: 'claude',
    screen: lowQuestion({ header: 'Ask  Colour   When   Submit', answers: ['Red', 'Green', 'Blue', 'Type something else'], room: 1, cursor: 3 }),
    keys: { Answer: '"Purple" enter', '↑ 3 more': 'up', '← Previous': 'up up up left', 'Next →': 'up up up right', 'Cancel (Esc)': 'esc' },
  },
  // answers that take several lines each: the lines that tell how many are out of view are no part of the question, nor of an answer
  {
    what: 'Claude Code: several long answers in a low terminal, one in view, the cursor on it',
    agent: 'claude',
    screen: lowQuestionOfLongAnswers({ header: 'Ask · Week', answers: ['[ ] Mend the tap', '[ ] Lay the pipe', '[ ] Type something else'], onward: 'Submit', room: 1, cursor: 0 }),
    keys: { '☐ Mend the tap': '1', '↓ 2 more': 'down', Submit: 'down down down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: several long answers in a low terminal, more of them over those in view and under them',
    agent: 'claude',
    screen: lowQuestionOfLongAnswers({
      header: 'Ask  Week   When   Submit',
      answers: ['[ ] Mend the tap', '[✔] Lay the pipe', '[ ] Water by hand', '[ ] Ask the neighbour', '[ ] Type something else'],
      onward: 'Next',
      room: 2,
      cursor: 3,
    }),
    keys: { '☐ Water by hand': '3', '☐ Ask the neighbour': '4', '↑ 2 more': 'up up up', '↓ 1 more': 'down', '← Previous': 'left', 'Next →': 'right', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: one of several long answers in a low terminal, the cursor on the line for one’s own words',
    agent: 'claude',
    screen: lowQuestionOfLongAnswers({ header: 'Ask · Week', answers: ['Mend the tap', 'Lay the pipe', 'Water by hand', 'Type something else'], room: 2, cursor: 3 }),
    keys: { 'Water by hand': 'up enter', Answer: '"Purple" enter', '↑ 2 more': 'up up up', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: the review of the answers',
    agent: 'claude',
    screen: [
      rule,
      '←  ☒ Colour  ☒ Sizes  ✔ Submit  →',
      '',
      'Review your answers',
      '',
      ' ● Which colour do you prefer?',
      '   → Green',
      '',
      'Ready to submit your answers?',
      '',
      '❯ 1. Submit answers',
      '  2. Cancel',
      '',
    ],
    keys: { 'Submit answers': '1', Cancel: '2', '← Previous': 'left', 'Next →': 'right', 'Cancel (Esc)': 'esc' },
  },
  // a digit picks its answer at once: the tenth, and those after it, have none
  {
    what: 'Claude Code: more than nine answers',
    agent: 'claude',
    screen: [
      rule,
      'Which bed?',
      ...beds.map((bed, at) => `${at === 1 ? '❯' : ' '} ${at + 1}. ${bed}`),
      '  11. Type something.',
      '',
      'Enter to select · ↑/↓ to navigate · Esc to cancel',
    ],
    keys: {
      Tomatoes: '1',
      Beans: '2',
      Peas: '3',
      Carrots: '4',
      Onions: '5',
      Beets: '6',
      Leeks: '7',
      Chard: '8',
      Kale: '9',
      Basil: `${'down '.repeat(8)}enter`,
      Answer: `${'down '.repeat(9)}"Purple" enter`,
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'Claude Code: more than nine answers to tick',
    agent: 'claude',
    screen: sizes('Ask · Beds', [
      ...beds.map((bed, at) => `  ${at === 1 ? '❯' : ' '} ${at + 1}. [ ] ${bed}`),
      '    11. [ ] Type something else',
      '       Submit',
    ]),
    keys: {
      '☐ Tomatoes': '1',
      '☐ Beans': '2',
      '☐ Peas': '3',
      '☐ Carrots': '4',
      '☐ Onions': '5',
      '☐ Beets': '6',
      '☐ Leeks': '7',
      '☐ Chard': '8',
      '☐ Kale': '9',
      '☐ Basil': `${'down '.repeat(8)}space`,
      Add: `${'down '.repeat(9)}"Purple" up`,
      'Cancel (Esc)': 'esc',
    },
  },
  // beside previews a digit picks nothing
  {
    what: 'Claude Code: answers beside previews',
    agent: 'claude',
    screen: [
      rule,
      ' ☐ Storage',
      '',
      '│ Where should the cache live?',
      '',
      '  1. Redis                        ┌──────────────────────┐',
      '❯ 2. Files on disk                │ cache:               │',
      '  3. No cache                     │   driver: file       │',
      '                                  └──────────────────────┘',
      '',
      'Enter to select · ↑/↓ to navigate · n to add notes · Esc to cancel',
    ],
    keys: { Redis: 'up enter', 'Files on disk': 'enter', 'No cache': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: whether to switch the model',
    agent: 'claude',
    screen: [
      edge,
      '  Switch model?',
      '  Your next response will be slower and use more tokens',
      '',
      '  ❯ 1. Yes, switch to Opus',
      '    2. No, go back',
      '',
    ],
    keys: { 'Yes, switch to Opus': 'enter', 'No, go back': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  // the effort that the card shows goes along with a model, once it is chosen anew; and s applies both to this session: Enter would save
  // them as the default
  {
    what: 'Claude Code: /model',
    agent: 'claude',
    screen: claudeModels(['xHigh', 'Medium', 'Low']),
    keys: {
      Close: 'esc',
      low: 'left s',
      medium: 's',
      high: 'right s',
      xhigh: 'right right s',
      max: 'right right right s',
      'Sonnet ✔': 'right left up s',
      Opus: 's',
      Haiku: 'right left down s',
    },
  },
  // past the last level there is none to go to and come back from
  {
    what: 'Claude Code: /model at the last effort',
    agent: 'claude',
    screen: claudeModels(['xHigh', 'Max', 'Low']),
    keys: {
      Close: 'esc',
      low: 'left left left left s',
      medium: 'left left left s',
      high: 'left left s',
      xhigh: 'left s',
      max: 's',
      'Sonnet ✔': 'left right up s',
      Opus: 's',
      Haiku: 'left right down s',
    },
  },
  {
    what: 'Claude Code: /model with more models than it shows',
    agent: 'claude',
    screen: manyClaudeModels,
    keys: { Close: 'esc', Opus: 'up s', 'Sonnet ✔': 's', Haiku: 'down s', '↑ Previous': 'up', '↓ Next': 'down' },
  },
  {
    what: 'Claude Code: /model with more models than it shows, as 2.1.358 draws it',
    agent: 'claude',
    screen: (sent) => [
      edge,
      '  Select model',
      '  Your pick is the default for new sessions. For other models, use --model.',
      '',
      ...lowList(['1. Default ✔', '2. Opus', '3. Fable', '4. Sonnet'], { room: 2, cursor: 1 }, sent),
      '',
      `  ◐ ${levels[1 + moved(sent, 'right', 'left')]} effort (default) ←/→ to adjust`,
      '',
      modelKeys,
    ],
    keys: {
      Close: 'esc',
      low: 'left s',
      medium: 's',
      high: 'right s',
      xhigh: 'right right s',
      max: 'right right right s',
      'Default ✔': 'right left up s',
      Opus: 's',
      '↑ Previous': 'up',
      '↓ Next': 'down',
    },
  },
  {
    what: 'Claude Code: /model with another key for this session alone',
    agent: 'claude',
    screen: [
      edge,
      '  Select model',
      '❯ 1. Sonnet',
      '  2. Opus',
      '  ↑/↓ to navigate · ctrl+s to use this session only · enter to save · esc to cancel',
    ],
    keys: { 'Back (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: the servers of /mcp',
    agent: 'claude',
    screen: [
      edge,
      '   Manage MCP servers',
      '   3 servers',
      '',
      '     User MCPs (/home/ann/.claude.json)',
      '     ✔ weather                      3 tools',
      '   ❯ ✘ tickets',
      '     ✔ browser                      12 tools',
      '',
      '   ↑/↓ to navigate · Enter to confirm · Esc to cancel',
    ],
    keys: { '✔ weather': 'up enter', '✘ tickets': 'enter', '✔ browser': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  // the lines that tell of rows out of view are no answers, but ways to those rows
  {
    what: 'Claude Code: more servers of /mcp than it has room for',
    agent: 'claude',
    screen: (sent) => [
      edge,
      '  MCP servers',
      '  7 servers',
      '',
      ...lowList(['✘ weather', '✘ calendar', '✘ tickets', '✘ browser', '✘ music', '✘ maps', '✘ notes'], { room: 3, cursor: 3 }, sent),
      '  Learn more: https://code.claude.com/docs/en/mcp',
      '',
      '  ↑/↓ to navigate · enter to view · esc to close',
    ],
    keys: {
      '✘ calendar': 'up up enter',
      '✘ tickets': 'up enter',
      '✘ browser': 'enter',
      '↑ 1 more': 'up up up',
      '↓ 3 more': 'down down down',
      'Cancel (Esc)': 'esc',
    },
  },
  // the theme in use has a mark before its name, the others a gap
  {
    what: 'Claude Code: /theme, the cursor beside the theme in use',
    agent: 'claude',
    screen: [
      edge,
      '  Theme',
      '  Choose the text style that looks best with your terminal',
      '',
      '      Auto (match terminal)',
      '    ✔ Dark mode',
      '  ❯   Light mode',
      '      New custom theme…',
      '',
      '   Syntax theme: Monokai Extended (ctrl+t to disable)',
      '',
      '  ↑/↓ to navigate · enter to select · esc to cancel',
    ],
    keys: {
      'Auto (match terminal)': 'up up enter',
      '✔ Dark mode': 'up enter',
      'Light mode': 'enter',
      'New custom theme…': 'down enter',
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'Claude Code: /theme, the cursor on the theme in use',
    agent: 'claude',
    screen: [
      edge,
      '  Theme',
      '  Choose the text style that looks best with your terminal',
      '',
      '      Auto (match terminal)',
      '  ❯ ✔ Dark mode',
      '      Light mode',
      '',
      '   Syntax theme: Monokai Extended (ctrl+t to disable)',
      '',
      '  ↑/↓ to navigate · enter to select · esc to cancel',
    ],
    keys: { 'Auto (match terminal)': 'up enter', '✔ Dark mode': 'enter', 'Light mode': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  // the search over the list has its mark, too, and is none of its rows
  {
    what: 'Claude Code: /release-notes',
    agent: 'claude',
    screen: [
      edge,
      '  Changelog',
      '',
      '  ⌕ type to search',
      '',
      '    2.1.353   14 features · 90 fixes',
      '  ❯ 2.1.352   15 features · 73 fixes',
      '    2.1.351   bug fixes',
      '',
      '  Some versions may be missing.',
      '',
      '  ↑/↓ to navigate · enter to view · esc to close',
    ],
    keys: { '2.1.353': 'up enter', '2.1.352': 'enter', '2.1.351': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  // its switch is marked as the list under it is: the keys told tell which of them has the cursor
  {
    what: 'Claude Code: /memory, the cursor in its list',
    agent: 'claude',
    screen: memory(1),
    keys: { 'Auto-memory': 'up enter', 'User instructions': 'enter', 'Project instructions': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: /memory, the cursor on its switch',
    agent: 'claude',
    screen: memory(0),
    keys: { 'Auto-memory': 'enter', 'User instructions': 'down enter', 'Project instructions': 'down down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: whether to move to another folder',
    agent: 'claude',
    screen: [
      rule,
      ' Moving to a new directory:',
      '',
      ' /home/ann/ledger',
      '',
      ' ❯ No, stay put',
      '   Yes, move here',
      '',
      ' Enter to confirm · Esc to cancel',
    ],
    keys: { 'No, stay put': 'enter', 'Yes, move here': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a server of /mcp',
    agent: 'claude',
    screen: [
      edge,
      '   Weather MCP Server',
      '',
      '   Status:           ✔ connected',
      '',
      '   ❯ 1. View tools',
      '     2. Reconnect',
      '     3. Disable',
      '',
      '   ↑/↓ to navigate · Enter to select · Esc to back',
    ],
    keys: { 'View tools': '1', Reconnect: '2', Disable: '3', 'Back (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a tool of /mcp, only to be read',
    agent: 'claude',
    screen: [edge, '   get_forecast [read-only]', '   weather', '', '   Esc to go back'],
    keys: { 'Back (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: the messages of /rewind',
    agent: 'claude',
    screen: [
      edge,
      '  Rewind',
      '',
      '  Restore the code and/or conversation to the point before…',
      '',
      '    Add a price filter',
      '    catalog.js +12',
      '',
      '  ❯ Run the tests',
      '    No code changes',
      '',
      '    (current)',
      '',
      '  Enter to continue · Esc to cancel',
    ],
    keys: { 'Add a price filter': 'up enter', 'Run the tests': 'enter', '(current)': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  // where no cursor shows nobody knows what the arrows would come to
  {
    what: 'Claude Code: the messages of /rewind, the cursor on none',
    agent: 'claude',
    screen: [edge, '  Rewind', '', '  Restore the code and/or conversation to the point before…', '', '    Run the tests', '    No code changes', '', '    (current)', '', '  Enter to continue · Esc to cancel'],
    keys: { 'Run the tests': 'no-dialog after no key', '(current)': 'no-dialog after no key', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: more messages of /rewind than it has room for',
    agent: 'claude',
    screen: manyMessages,
    keys: { 'Water the beans': 'up enter', 'Water the peas': 'enter', '↑ 1 more': 'up up', '↓ 2 more': 'down down', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: the messages of /rewind in a very low terminal, the cursor on the last',
    agent: 'claude',
    screen: messagesInLines(3),
    keys: { 'Water the peas': 'up enter', '(current)': 'enter', '↑ 2 more': 'up up up', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: the messages of /rewind in a very low terminal, the cursor on the second',
    agent: 'claude',
    screen: messagesInLines(1),
    keys: { 'Water the tomatoes': 'up enter', 'Water the beans': 'enter', '↓ 2 more': 'down down', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: a message of /rewind',
    agent: 'claude',
    screen: [
      edge,
      '  Rewind',
      '',
      '  Restore to the point before you sent this message:',
      '',
      '  │ Run the tests',
      '  │ (3m ago)',
      '',
      '  ❯ 1. Restore conversation',
      '    2. Summarize from here',
      '    3. Never mind',
      '',
      '  enter to confirm · esc to go back',
    ],
    keys: { 'Restore conversation': '1', 'Summarize from here': '2', 'Never mind': '3', 'Back (Esc)': 'esc' },
  },
  // under the cursor a summary takes words of one's own, and digits are some
  {
    what: 'Claude Code: a message of /rewind, the cursor on a summary',
    agent: 'claude',
    screen: (sent) => {
      const cursor = 1 + moved(sent, 'down', 'up');
      const actions = ['Restore conversation', 'Summarize from here', 'Summarize up to here', 'Never mind'];
      const about = ['The conversation goes back to before this message.', 'Messages after this point will be summarized.', 'Earlier messages will be summarized.', ''];
      return [
        edge,
        '  Rewind',
        '',
        '  Restore to the point before you sent this message:',
        '',
        '  │ Run the tests',
        '  │ (3m ago)',
        '',
        `  ${about[cursor]}`,
        '',
        ...actions.map((action, at) => `  ${at === cursor ? '❯' : ' '} ${at + 1}. ${action}${at === cursor && action.startsWith('Summarize') ? ': add context (optional)' : ''}`),
        '',
        '  enter to confirm · esc to go back',
      ];
    },
    keys: { 'Restore conversation': 'up enter', 'Summarize from here': 'enter', 'Summarize up to here': 'down enter', 'Never mind': 'down down enter', 'Back (Esc)': 'esc' },
  },
  {
    what: 'Claude Code: /rewind with nothing to rewind to',
    agent: 'claude',
    screen: [edge, '  Rewind', '', '  Nothing to rewind to yet.', '', '  Esc to cancel'],
    keys: { 'Back (Esc)': 'esc' },
  },

  {
    what: 'Codex: whether to run a command',
    agent: 'codex',
    screen: [
      '',
      '  Would you like to run the following command?',
      '',
      '  $ npm test',
      '',
      '  1. Yes, proceed (y)',
      '› 2. Yes, and don’t ask again (p)',
      '  3. No, and tell Codex what to do differently (esc)',
      '',
      '  Press enter to confirm or esc to cancel',
    ],
    keys: {
      'Yes, proceed (y)': 'up enter',
      'Yes, and don’t ask again (p)': 'enter',
      'No, and tell Codex what to do differently (esc)': 'down enter',
      'Cancel (Esc)': 'esc',
    },
  },
  // in a low terminal an arrow stands where there are more answers, and is no part of what is asked, nor an answer
  {
    what: 'Codex: whether to run a command in a low terminal, the cursor on the first answer',
    agent: 'codex',
    screen: (sent) => [
      '  Would you like to run the following command?',
      '',
      '  $ npm test',
      ...lowCodexList(['Yes, proceed (y)', 'Yes, and don’t ask again (p)', 'No, and tell Codex what to do differently (esc)'], { room: 2, cursor: 0 }, sent),
      '  Press enter to confirm or esc to cancel',
    ],
    keys: { 'Yes, proceed (y)': 'enter', 'Yes, and don’t ask again (p)': 'down enter', '↓ more': 'down down', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Codex: /model in a low terminal, the cursor on a model without a number',
    agent: 'codex',
    screen: (sent) => [
      '  Select Model and Effort',
      '',
      ...lowCodexList(['GPT-6.3-Astra (current)', ...beds.slice(0, 7), 'GPT-5.6-Sol   Legacy model', 'GPT-5.6-Terra   Legacy balanced model', 'GPT-5.6-Luna   Legacy fast model', 'GPT-5.5'], { room: 4, cursor: 10 }, sent),
      '  enter select · esc back',
    ],
    keys: {
      Leeks: 'up up up enter',
      'GPT-5.6-Sol': 'up up enter',
      'GPT-5.6-Terra': 'up enter',
      'GPT-5.6-Luna': 'enter',
      '↑ 7 more': 'up up up up up up up',
      '↓ more': 'down',
      'Cancel (Esc)': 'esc',
    },
  },
  // its plan mode draws a question set in, what each answer means beside it; a note can be added to one, whichever it is
  {
    what: 'Codex: one of several questions of its plan mode',
    agent: 'codex',
    screen: [
      '› Water the beds',
      '',
      '  Question 1/2 (2 unanswered)',
      '  Which bed?',
      '',
      '  › 1. Tomatoes           The sunny one.',
      '    2. Beans              By the fence.',
      '    3. None of the above  Optionally, add details in notes (tab)',
      '',
      '  tab to add notes | enter to submit answer | ←/→ to navigate questions | esc to interrupt',
      '',
    ],
    keys: {
      Tomatoes: 'enter',
      Beans: 'down enter',
      'None of the above': 'down down enter',
      '← Previous': 'left',
      'Next →': 'right',
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'Codex: a question of its plan mode, a note to the answer open',
    agent: 'codex',
    screen: (sent) => {
      const answers = ['1. Tomatoes           The sunny one.', '2. Beans              By the fence.', '3. None of the above  Optionally, add details in notes (tab)'];
      return [
        '› Water the beds',
        '',
        '  Question 1/1 (1 unanswered)',
        '  Which bed?',
        '',
        ...answers.map((answer, at) => `  ${at === 1 + moved(sent, 'down', 'up') ? '›' : ' '} ${answer}`),
        '',
        `  ${rule}`,
        '  › 1. Near the wall',
        `  ${rule}`,
        '',
        '  tab or esc to clear notes | enter to submit answer',
      ];
    },
    keys: { Tomatoes: 'up enter', Beans: 'enter', 'None of the above': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  // in a narrow terminal each key told under it takes a line, and in a low one the last of them have none
  {
    what: 'Codex: a question of its plan mode in a narrow terminal',
    agent: 'codex',
    screen: [
      '› Water the beds',
      '',
      '  Question 1/2 (2 unanswered)',
      '  Which bed?',
      '',
      '  › 1. Tomatoes           The sunny one.',
      '    2. None of the above  Optionally,',
      '                          add details in',
      '                          notes (tab)',
      '',
      '  tab to add notes',
      '  enter to submit answer',
      '  ←/→ to navigate questions',
      '  esc to interrupt',
    ],
    keys: { Tomatoes: 'enter', 'None of the above': 'down enter', '← Previous': 'left', 'Next →': 'right', 'Cancel (Esc)': 'esc' },
  },
  // with one of them left out it asks once more
  {
    what: 'Codex: whether to send the answers of its plan mode with one left out',
    agent: 'codex',
    screen: [
      '› Water the beds',
      '',
      '  Submit with unanswered questions?',
      '  1 unanswered question',
      '',
      '  › 1. Proceed  Submit with 1 unanswered question',
      '    2. Go back  Return to the first unanswered question',
      '',
      '  Press enter to confirm or esc to go back',
    ],
    keys: { Proceed: 'enter', 'Go back': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Codex: whether a tool of an MCP server may run',
    agent: 'codex',
    screen: [
      '› Water the beds',
      '',
      '    ▸ Calling garden.water_bed',
      '',
      '  Field 1/1',
      '  Allow the garden MCP server to run tool "water_bed"?',
      '',
      '  bed: sunny',
      '',
      '  › 1. Allow                   Run the tool and continue',
      '    2. Allow for this session  Run the tool and remember this choice for this session',
      '    3. Cancel                  Cancel this tool call',
      '  enter to submit | esc to cancel',
    ],
    keys: { Allow: 'enter', 'Allow for this session': 'down enter', Cancel: 'down down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Codex: /permissions',
    agent: 'codex',
    screen: [
      '  Update Model Permissions',
      '',
      '',
      '› 1. Ask for approval (current)  Read and edit workspace files and run commands, with',
      '                                 approval required for internet access',
      '  2. Approve for me              Only ask for actions detected as potentially unsafe',
      '  3. Full Access                 Use with caution',
      '',
      '  enter select · esc back',
    ],
    keys: { 'Ask for approval (current)': 'enter', 'Approve for me': 'down enter', 'Full Access': 'down down enter', 'Cancel (Esc)': 'esc' },
  },
  // over the conversation, its box still drawn under it, and in a narrow terminal something of the conversation beside it
  {
    what: 'Codex: whether to give it full access',
    agent: 'codex',
    screen: [
      '› Water the beds',
      '',
      '• Done.',
      '',
      '                 Enable full access?',
      '                 When Codex runs with full access, it can edit any file on your',
      '                 computer and run commands with network, without your approval.',
      '',
      '',
      '               › 1. Yes, continue anyway  Apply full access for this session',
      '                 2. Cancel                Go back without enabling full access',
      '',
      '                 enter select · esc back',
      '',
      '',
      rule,
      '› Ask Codex to do anything',
      rule,
      '  GPT-6.3-Astra default · ~/garden · Water the beds',
    ],
    keys: { 'Yes, continue anyway': 'enter', Cancel: 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Codex: whether to give it full access, in a narrow terminal',
    agent: 'codex',
    screen: [
      '›   Enable full access?',
      '    When Codex runs with full access, it can edit any',
      '•   file on your computer.',
      '',
      '',
      '    1. Yes, continue anyway  Apply full access for this',
      '                             session',
      '  › 2. Cancel                Go back without enabling full',
      '                             access',
      '',
      '    enter select · esc back',
      rule,
      '› Ask Codex to do anything',
      rule,
      '  GPT-6.3-Astra default · ~/garden · Water the beds',
    ],
    keys: { 'Yes, continue anyway': 'up enter', Cancel: 'enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Codex: a question without choices',
    agent: 'codex',
    screen: [
      'What should we name the playlist?',
      '',
      '› Type your answer',
      '',
      'No options · enter submit · esc skip · shift+→ main prompt',
    ],
    keys: { Answer: '"Purple" enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'Codex: a question asked while it works, others beside it',
    agent: 'codex',
    screen: [
      '',
      '  2 of 3',
      '',
      '  Where did you copy the path?',
      '',
      '  › 1. Editor',
      '    2. Browser',
      '    3. Other',
      '',
      '  enter submit   ctrl+] skip   shift+→ prev question   shift+← next question',
    ],
    keys: {
      Editor: 'enter',
      Browser: 'down enter',
      Answer: 'down down "Purple" enter',
      '← Previous': 'shift+right',
      'Next →': 'shift+left',
      Skip: 'ctrl+]',
    },
  },
  {
    what: 'Codex: a question asked while it works, alone',
    agent: 'codex',
    screen: ['', '  Which file?', '', '  Type your answer', '', '  enter submit   ^] skip   shift+→ main prompt'],
    keys: { Answer: '"Purple" enter', Skip: 'ctrl+]' },
  },
  {
    what: 'Codex: a question asked while it works, words typed in answer to it',
    agent: 'codex',
    screen: ['', '  2 of 3', '', '  Which file?', '', '  config.js, and the one', '  beside it', '', '  enter submit   ^] skip   shift+→ prev question'],
    keys: { 'config.js, and the one beside it': 'enter', '← Previous': 'shift+right', Skip: 'ctrl+]' },
  },
  {
    what: 'Codex: answers called as other agents call the line for one’s own words',
    agent: 'codex',
    screen: [
      '',
      '  Which colour?',
      '',
      '  › 1. Type something',
      '    2. Write-in...',
      '    3. Other people’s',
      '    4. Other',
      '',
      '  enter submit   ^] skip   shift+→ main prompt',
    ],
    keys: {
      'Type something': 'enter',
      'Write-in...': 'down enter',
      'Other people’s': 'down down enter',
      Answer: 'down down down "Purple" enter',
      Skip: 'ctrl+]',
    },
  },
  // its numbers go on past the ninth, and what a long answer goes on with stands further in under a wider one
  {
    what: 'Codex: more than nine answers',
    agent: 'codex',
    screen: [
      '',
      '  Which bed?',
      '',
      ...beds.map((bed, at) => `  ${at === 9 ? '›' : ' '} ${at + 1}. ${bed}`),
      '        by the wall',
      '    11. Other',
      '',
      '  enter submit   ^] skip   shift+→ main prompt',
    ],
    keys: {
      Tomatoes: `${'up '.repeat(9)}enter`,
      Beans: `${'up '.repeat(8)}enter`,
      Peas: `${'up '.repeat(7)}enter`,
      Carrots: `${'up '.repeat(6)}enter`,
      Onions: `${'up '.repeat(5)}enter`,
      Beets: 'up up up up enter',
      Leeks: 'up up up enter',
      Chard: 'up up enter',
      Kale: 'up enter',
      Basil: 'enter',
      Answer: 'down "Purple" enter',
      Skip: 'ctrl+]',
    },
  },
  {
    what: 'Codex: a question in a low terminal, the cursor on the first answer',
    agent: 'codex',
    screen: lowBeds(0),
    keys: {
      Tomatoes: 'enter',
      Beans: 'down enter',
      Peas: 'down down enter',
      Carrots: 'down down down enter',
      '↓ 7 more': 'down down down down down down down',
      Skip: 'ctrl+]',
    },
  },
  {
    what: 'Codex: a question in a low terminal, the cursor on the last answer',
    agent: 'codex',
    screen: lowBeds(10),
    keys: {
      Chard: 'up up up enter',
      Kale: 'up up enter',
      Basil: 'up enter',
      Answer: '"Purple" enter',
      '↑ 7 more': 'up up up up up up up',
      Skip: 'ctrl+]',
    },
  },

  {
    what: 'agy: whether to run a command',
    agent: 'agy',
    screen: [
      ...agyRule,
      'Run command?',
      '  npm test',
      '',
      '  Allow once',
      '> Allow for this conversation',
      '  Deny',
      '',
      '  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command',
      'esc to cancel',
    ],
    keys: { 'Allow once': 'up enter', 'Allow for this conversation': 'enter', Deny: 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'agy: whether to trust a folder',
    agent: 'agy',
    screen: [
      '      Antigravity CLI 1.5.8',
      '',
      'Do you trust the contents of this project?',
      '',
      '> Yes, I trust this folder',
      '  No, exit',
      '',
      '  ↑/↓ Navigate · enter Confirm',
    ],
    keys: { 'Yes, I trust this folder': 'enter', 'No, exit': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'agy: one of several questions',
    agent: 'agy',
    screen: [
      'Question',
      rule,
      '',
      'Question 2/3: What is it for?',
      '',
      '> 1. Agree on a pilot',
      '  2. A demo only',
      '  3. Write-in...',
      '',
      '  ↑/↓ Navigate · ← Back · → Next · enter Select · esc Skip',
      'esc to cancel',
    ],
    keys: {
      'Agree on a pilot': 'enter',
      'A demo only': 'down enter',
      Answer: 'down down enter "Purple" enter',
      '← Previous': 'left',
      'Next →': 'right',
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'agy: a question of several answers',
    agent: 'agy',
    screen: [
      'Question',
      rule,
      '',
      'Question 2/2: How are the pictures made?',
      '',
      '> 1. [ ] By a script',
      '  2. [x] By hand',
      '  3. Write-in...',
      '',
      '  ↑/↓ Navigate · ← Back · space Toggle · enter Submit All · esc Skip',
      'esc to cancel',
    ],
    keys: {
      '☐ By a script': 'space',
      '☑ By hand': 'down space',
      Answer: 'down down enter "Purple" enter',
      '← Previous': 'left',
      'Next →': 'right',
      'Submit All (Enter)': 'enter',
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'agy: answers that begin as if there were a box to tick',
    agent: 'agy',
    screen: [
      'Question',
      rule,
      '',
      'Question 1/1: How is it written?',
      '',
      '> 1. [ ] with a gap',
      '  2. [x] with a cross',
      '',
      '  ↑/↓ Navigate · enter Select · esc Skip',
      'esc to cancel',
    ],
    keys: { '[ ] with a gap': 'enter', '[x] with a cross': 'down enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'agy: answers called as other agents call the line for one’s own words',
    agent: 'agy',
    screen: [
      'Question',
      rule,
      '',
      'Question 1/1: Which colour?',
      '',
      '> 1. Other',
      '  2. Type something',
      '  3. Type your answer',
      '  4. Write-in...',
      '',
      '  ↑/↓ Navigate · enter Select · esc Skip',
      'esc to cancel',
    ],
    keys: {
      Other: 'enter',
      'Type something': 'down enter',
      'Type your answer': 'down down enter',
      Answer: 'down down down enter "Purple" enter',
      'Cancel (Esc)': 'esc',
    },
  },
  {
    what: 'agy: its line for one’s own words, open',
    agent: 'agy',
    screen: [
      'Question',
      rule,
      '',
      'Question 1/1: Which page?',
      '',
      '  1. Catalogue',
      '> 2. Write-in...',
      '',
      '  Your answer:',
      '  ',
      '',
      '  enter Submit · esc Back',
      'esc to cancel',
    ],
    keys: { Answer: '"Purple" enter', 'Back (Esc)': 'esc' },
  },
  {
    what: 'agy: the servers of /mcp',
    agent: 'agy',
    screen: underBox([
      'MCP Servers',
      '   ✓ shop-db  Tools: list_orders, +12 more',
      '>  ✓ browser  Tools: browser_open, +30 more',
      'Keyboard: ↑/↓ Navigate  enter Actions  esc Exit',
    ]),
    keys: { '✓ shop-db': 'up enter', '✓ browser': 'enter', 'Cancel (Esc)': 'esc' },
  },
  {
    what: 'agy: what to do with a server of /mcp, in a row',
    agent: 'agy',
    screen: agyActions,
    keys: { Restart: 'left enter', Disable: 'enter', Log: 'right enter', 'Back (Esc)': 'esc' },
  },
  {
    what: 'agy: the messages of /rewind',
    agent: 'agy',
    screen: underBox([
      'Rewind Conversation',
      '',
      '  Add the price filter',
      '    (2h ago)',
      '',
      '> (current)',
      'Keyboard: ↑/↓ Navigate  enter Select  esc Cancel',
    ]),
    keys: { 'Add the price filter': 'up enter', '(current)': 'enter', 'Cancel (Esc)': 'esc' },
  },
  // a model gone to shows its effort, at its default: it is picked only then
  {
    what: 'agy: /model',
    agent: 'agy',
    screen: agyModels,
    keys: {
      'Gemini 4 Carbon': 'up',
      'Gemini 4 Argon': 'enter',
      low: 'left enter',
      medium: 'enter',
      high: 'right enter',
      'GPT-OSS 120B (Medium)': 'down',
      'Back (Esc)': 'esc',
    },
  },
  {
    what: 'agy: /model, no effort shown to be set',
    agent: 'agy',
    screen: agyModelsAt(['○', '○', '○']),
    keys: {
      'Gemini 4 Carbon': 'up',
      'Gemini 4 Argon': 'enter',
      low: 'no-dialog after no key',
      medium: 'no-dialog after no key',
      high: 'no-dialog after no key',
      'GPT-OSS 120B (Medium)': 'down',
      'Back (Esc)': 'esc',
    },
  },
];

for (const question of questions) {
  test(`${question.what}: each button of the card sends its keys`, async () => {
    assert.deepEqual(await keysOfEachButton(question.agent, goneAlong(question)), Object.entries(question.keys).map(([button, keys]) => `${button}: ${keys}`));
  });
}

// A terminal may lose an arrow, or count one that it shows nothing of: Claude Code counts those past the last row of what to do with a
// plan. The key that picks would give another answer then
test('No answer is picked where the cursor is not seen to come to it', async () => {
  /** What comes of keys that go somewhere first; own words go to the line under the cursor at once. @param {string} keys */
  const stopped = (keys) => (keys.includes(' ') && !/^(?:"|no-dialog)/.test(keys) ? `no-dialog after ${keys.split(' ')[0]}` : keys);
  const seen = await Promise.all(questions.map(async (question) => [question.what, ...(await keysOfEachButton(question.agent, () => goneAlong(question)([])))]));

  assert.deepEqual(seen, questions.map(({ what, keys }) => [what, ...Object.entries(keys).map(([button, all]) => `${button}: ${stopped(all)}`)]));
});
