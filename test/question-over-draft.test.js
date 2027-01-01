import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pressing } from '../test-support/dialogs.js';
import { claudeIs, codexes, dialogOf, session, toldKey, typeIn } from '../test-support/driven-agents.js';
import { showing, simulatedClaude, simulatedCodex, withoutKey } from '../test-support/simulated-agents.js';

/**
 * @typedef {import('../test-support/driven-agents.js').Composer} Composer
 * @typedef {import('../test-support/simulated-agents.js').SimulatedAgent} SimulatedAgent
 */

// A draft in the box has the keys, and what the agent asks waits till that is gone. Claude Code shows it over the box meanwhile, and so the page
// has it to answer: the draft is in the way of the answer alone
const rows = (/** @type {number} */ count) => Array.from({ length: count }, (_, at) => `Water bed ${at + 1}`).join('\n');
const drafts = ['half a thought', '!npm test', rows(30)];
const overDrafts = [
  ...drafts.map((box) => ({ where: 'Claude Code', box, terminal: simulatedClaude({ shows: 'question', box }) })),
  ...drafts.slice(0, 2).map((box) => ({ where: 'Claude Code on the terminal\'s own screen', box, terminal: simulatedClaude({ shows: 'question', box, isOnOwnScreen: true }) })),
];
for (const { where, box, terminal } of overDrafts) {
  test(`${where}: a question over a draft is told with its answers, and answered at one press, the draft back after that: ${box.split('\n')[0]}`, async () => {
    const composer = claudeIs('waiting')(terminal);
    const asked = await dialogOf(composer);

    const answered = await composer.answer(session, pressing(asked, 'Green'), async () => []);

    assert.deepEqual([asked?.lines, asked?.options.map(({ label }) => label)], [['Which colour do you prefer?'], ['Red', 'Green', 'Type something.']]);
    assert.deepEqual([answered, terminal.sent.slice(0, 2)], [{ ok: true }, ['ctrl+s', '2']]);
    assert.deepEqual([terminal.box(), await toldKey(composer)], [box, undefined]);
  });
}

for (const { what, name, words, keys } of [
  { what: 'one\'s own words', name: 'Type something.', words: 'Teal', keys: ['3', 'Teal', 'enter'] },
  { what: 'the way out of it', name: 'Cancel (Esc)', words: '', keys: ['esc'] },
]) {
  test(`Claude Code: a question over a draft takes ${what}`, async () => {
    const terminal = simulatedClaude({ shows: 'question', box: 'half a thought' });
    const composer = claudeIs('waiting')(terminal);

    const answered = await composer.answer(session, pressing(await dialogOf(composer), name, words), async () => []);

    assert.deepEqual([answered, terminal.sent.slice(0, 1 + keys.length), terminal.box()], [{ ok: true }, ['ctrl+s', ...keys], 'half a thought']);
  });
}

// A tall draft on the terminal's own screen leaves nothing of the question in view, and Codex keeps one that it asks as it works out of sight.
// The page tells that there is one, for its reader to have it shown in the place of the box
/** @type {readonly { agent: string, box: string, terminal: SimulatedAgent, over: (agent: SimulatedAgent) => Composer, answers: readonly string[] }[]} */
const behindDrafts = [
  { agent: 'Claude Code', box: rows(30), terminal: simulatedClaude({ shows: 'question', box: rows(30), isOnOwnScreen: true }), over: claudeIs('waiting'), answers: ['Red', 'Green', 'Type something.'] },
  ...drafts.flatMap((box) => codexes.map(([agent, codexIs]) => ({ agent, box, terminal: simulatedCodex({ box, isAtWork: true, asksLater: true }), over: codexIs('busy'), answers: ['The sunny one', 'The other'] }))),
];
for (const { agent, box, terminal, over, answers } of behindDrafts) {
  test(`${agent}: a question that waits behind a draft is shown for the page to answer, and the draft is back after that: ${box.split('\n')[0]}`, async () => {
    const composer = over(terminal);
    const waiting = await dialogOf(composer);

    const opened = await composer.answer(session, pressing(waiting, 'Show the question'), async () => []);
    const asked = await dialogOf(composer);
    const told = await toldKey(composer);
    const answered = await composer.answer(session, pressing(asked, answers[1] ?? ''), async () => []);

    assert.deepEqual([opened, asked?.options.map(({ label }) => label), told !== undefined, answered], [{ ok: true }, answers, true, { ok: true }]);
    assert.deepEqual([terminal.box(), await toldKey(composer)], [box, undefined]);
  });
}

// What was put by before stands further back among what ↑ leads to, and is not to come in the place of this one
for (const [codex, codexIs] of codexes) {
  test(`${codex}: a draft that was changed since a prompt went without it is back as it is now, once a question behind it is answered`, async () => {
    const terminal = simulatedCodex({ box: 'half a thought', isAtWork: true, asksLater: true });
    const composer = codexIs('busy')(terminal);
    await composer.send(session, 'Rake the paths');
    await typeIn(terminal, ' and more');

    await composer.answer(session, pressing(await dialogOf(composer), 'Show the question'), async () => []);
    const answered = await composer.answer(session, pressing(await dialogOf(composer), 'The other'), async () => []);

    assert.deepEqual([answered, terminal.box(), await toldKey(composer)], [{ ok: true }, 'half a thought and more', undefined]);
  });
}

// The conversation may show such a question, too, line for line; and the box may hold a draft as Claude Code waits for something else
const rule = '─'.repeat(50);
const quoted = ['● It looks so:', '', `  ${rule}`, '  Ask · Colour', '', '  Which colour do you prefer?', '    1. Red', '    2. Green', '', '  Send or clear your message to answer', ''];
/** @type {readonly [what: string, status: 'idle' | 'waiting', over: readonly string[]][]} */
const noQuestions = [
  ['the conversation quotes one', 'idle', quoted],
  ['it was answered a moment ago', 'waiting', ['● Working on it', '']],
];
for (const [what, status, over] of noQuestions) {
  test(`Claude Code: no question is told of behind a draft where ${what}`, async () => {
    const terminal = simulatedClaude({ box: 'half a thought' });

    assert.equal(await dialogOf(claudeIs(status)(showing(terminal, () => [...over, rule, '❯ half a thought', rule, '  ⏵⏵ auto mode on']))), undefined);
  });
}

// It was answered in the terminal, say, or taken back
/** @type {readonly [what: string, isAsked: (looked: import('../test-support/simulated-agents.js').Looked) => boolean, isPutBy: boolean][]} */
const goneQuestions = [
  ['before the answer', () => false, false],
  ['as the draft is put by for the answer', ({ sent }) => sent === 0, true],
];
for (const [what, isAsked, isPutBy] of goneQuestions) {
  test(`Claude Code: a question over a draft that is gone ${what} is told so, and the draft is in the box`, async () => {
    const terminal = simulatedClaude({ box: 'half a thought' });
    const asking = ['● Working on it', rule, 'Which colour do you prefer?', '  1. Red', '', '  Send or clear your message to answer', '', rule, '❯ half a thought', rule, '  ⏵⏵ auto mode on'];
    const answer = pressing(await dialogOf(claudeIs('waiting')(showing(terminal, () => asking))), 'Red');

    const told = await claudeIs('waiting')(showing(terminal, (looked) => (isAsked(looked) ? asking : undefined))).answer(session, answer, async () => []);

    assert.deepEqual([told, terminal.box(), terminal.sent.length > 0], [{ ok: false, error: 'no-dialog' }, 'half a thought', isPutBy]);
  });
}

// It has the place of the box as soon as the draft is out
test('Claude Code: a question that comes up right behind the key that puts the draft by is shown', async () => {
  const terminal = simulatedClaude({ shows: 'question', box: rows(30), isOnOwnScreen: true, trouble: { at: 1, what: 'asked' } });
  const composer = claudeIs('waiting')(terminal);

  const opened = await composer.answer(session, pressing(await dialogOf(composer), 'Show the question'), async () => []);

  assert.deepEqual([opened, terminal.isAsking(), await toldKey(composer)], [{ ok: true }, true, 'Ctrl+S']);
});

for (const [codex, codexIs] of codexes) {
  test(`${codex}: a question behind a draft that cannot be put by is not opened, and the page is told why`, async () => {
    const terminal = simulatedCodex({ box: 'half a thought', isAtWork: true, asksLater: true });
    const composer = codexIs('busy')(withoutKey(terminal, 'ctrl+c'));

    const opened = await composer.answer(session, pressing(await dialogOf(composer), 'Show the question'), async () => []);

    assert.deepEqual([opened, terminal.box(), terminal.sent.includes('shift+left')], [{ ok: false, error: 'box-not-empty' }, 'half a thought', false]);
  });
}

test('Claude Code: an answer to what was asked before leaves the draft under the next question', async () => {
  const terminal = simulatedClaude({ shows: 'question', box: 'half a thought' });

  const answered = await claudeIs('waiting')(terminal).answer(session, { dialog: 'gone', pressed: { option: 0 }, words: '' }, async () => []);

  assert.deepEqual([answered, terminal.sent, terminal.box()], [{ ok: false, error: 'no-dialog' }, [], 'half a thought']);
});

test('Claude Code: a question over a draft is answered though it is drawn a moment after the draft is put by', async () => {
  const terminal = simulatedClaude({ shows: 'question', box: 'half a thought' });
  const answer = pressing(await dialogOf(claudeIs('waiting')(terminal)), 'Green');
  let late = 0;
  const drawnLate = showing(terminal, ({ sent }) => (sent === 1 && terminal.box() === '' && ++late <= 12 ? ['● Working on it', ''] : undefined));

  const answered = await claudeIs('waiting')(drawnLate).answer(session, answer, async () => []);

  assert.deepEqual([answered, terminal.sent.slice(0, 2)], [{ ok: true }, ['ctrl+s', '2']]);
});

// A "Yes" that was meant for one command would let another one run
for (const { what, question, second } of [
  { what: 'another question with the same answers', question: 'Which colour for the fence?', second: 'Green' },
  { what: 'the same question with other answers', question: 'Which colour do you prefer?', second: 'Teal' },
]) {
  test(`Claude Code: an answer to a question over a draft is not given to ${what} that stands there once the draft is put by`, async () => {
    const terminal = simulatedClaude({ shows: 'question', box: 'half a thought' });
    const answer = pressing(await dialogOf(claudeIs('waiting')(terminal)), 'Green');
    const askedAnew = ['● Working on it', rule, question, '❯ 1. Red', `  2. ${second}`, '', 'Enter to select · ↑/↓ to navigate · Esc to cancel'];

    const answered = await claudeIs('waiting')(showing(terminal, ({ sent }) => (sent > 0 ? askedAnew : undefined))).answer(session, answer, async () => []);

    assert.deepEqual([answered, terminal.sent], [{ ok: false, error: 'no-dialog' }, ['ctrl+s']]);
  });
}

test('Claude Code: a question over a draft that cannot be put by is not answered, and the page is told why', async () => {
  const terminal = simulatedClaude({ shows: 'question', box: 'half a thought', stash: 'Mind the mice' });
  const composer = claudeIs('waiting')(terminal);

  const answered = await composer.answer(session, pressing(await dialogOf(composer), 'Green'), async () => []);

  assert.deepEqual([answered, terminal.sent, terminal.box()], [{ ok: false, error: 'box-not-empty' }, [], 'half a thought']);
});
