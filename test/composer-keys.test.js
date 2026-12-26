import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComposer } from '../server/composer.js';
import { dialogPrint } from '../public/model/dialog.js';
import { simulatedAgy, simulatedClaude, simulatedCodex, simulatedPid } from '../test-support/simulated-agents.js';

const session = '7d4e1b20-2222-4333-8444-955566667777';
const side = '01a292ae-3e02-7252-9e03-e31e82094a06';
const nowhere = /** @type {const} */ ({ found: 'none' });

/**
 * @typedef {ReturnType<typeof createComposer>} Composer
 * @typedef {import('../test-support/simulated-agents.js').SimulatedAgent} SimulatedAgent
 * @typedef {import('../test-support/simulated-agents.js').Trouble} Trouble
 */

/** @param {'busy' | 'idle'} status @returns {(agent: SimulatedAgent) => Composer} */
const claudeIs = (status) => (agent) =>
  createComposer({
    readRecords: async () => [{ pid: simulatedPid, sessionId: session, kind: 'interactive', status, updatedAt: 1 }],
    herdr: agent.run,
    codexPlace: async () => nowhere,
  });
/** @param {'busy' | 'idle'} status @returns {(agent: SimulatedAgent) => Composer} */
const agyIs = (status) => (agent) =>
  createComposer({
    readRecords: async () => [],
    herdr: agent.run,
    codexPlace: async () => nowhere,
    agyPlace: async () => ({ found: 'pane', pane: 'w1:p1', working: status === 'busy' }),
  });
/** @param {'busy' | 'idle'} status @returns {(agent: SimulatedAgent) => Composer} */
const codexIs = (status) => (agent) =>
  createComposer({
    readRecords: async () => [],
    herdr: agent.run,
    codexSideToggle: 'keys',
    codexSideOf: async () => (agent.sent.includes('enter') ? side : undefined),
    codexPlace: async (id) => ({ found: 'pane', pane: 'w1:p1', working: status === 'busy', ...(id === side ? { column: 'side' } : {}) }),
  });

/** An answer to what the page shows the session asks. @param {Parameters<Composer['answer']>[1]} steps */
const answering = (steps) => async (/** @type {Composer} */ composer) => {
  const live = await composer.liveState(session);
  return composer.answer(session, steps, live.state === 'live' && live.dialog !== undefined ? dialogPrint(live.dialog) : 'nothing asked', async () => ['Add a price filter']);
};
/** @param {string} prompt @param {'both' | 'conversation'} action */
const rewinding = (prompt, action) => (/** @type {Composer} */ composer) => composer.rewind(session, { stepsUp: 1, prompt, sentAt: undefined, action });

/**
 * @typedef {object} Command — of the page, in an agent's terminal
 * @property {string} name
 * @property {(trouble?: Trouble) => SimulatedAgent} starts
 * @property {(agent: SimulatedAgent) => Composer} over
 * @property {(composer: Composer) => Promise<{ ok: boolean, error?: string }>} command
 * @property {readonly string[]} sent — all it sends there
 */

/**
 * A command as the table tells it: over an agent at work, unless told.
 * @template Start
 * @typedef {object} Row
 * @property {Start} [start]
 * @property {'busy' | 'idle'} [status]
 * @property {Command['command']} command
 * @property {Command['sent']} sent
 */
/** @param {string} name @param {Row<Parameters<typeof simulatedClaude>[0]>} row @returns {Command} */
const claude = (name, { start, status = 'busy', command, sent }) =>
  ({ name: `Claude Code: ${name}`, starts: (trouble) => simulatedClaude({ ...start, trouble }), over: claudeIs(status), command, sent });
/** @param {string} name @param {Row<Parameters<typeof simulatedAgy>[0]>} row @returns {Command} */
const agy = (name, { start, status = 'busy', command, sent }) =>
  ({ name: `agy: ${name}`, starts: (trouble) => simulatedAgy({ ...start, trouble }), over: agyIs(status), command, sent });
/** @param {string} name @param {Row<Parameters<typeof simulatedCodex>[0]>} row @returns {Command} */
const codex = (name, { start, status = 'busy', command, sent }) =>
  ({ name: `Codex: ${name}`, starts: (trouble) => simulatedCodex({ ...start, trouble }), over: codexIs(status), command, sent });

const commands = [
  claude('a prompt', { command: (c) => c.send(session, 'fix the flaky test'), sent: ['fix the flaky test', 'enter'] }),
  claude('a prompt now', { start: { queue: ['later'] }, command: (c) => c.sendNow(session, 'fix the flaky test'), sent: ['fix the flaky test', 'ctrl+x', 'ctrl+s'] }),
  claude('its queue taken back', { start: { queue: ['Check the limits'] }, command: (c) => c.takeBackQueue(session), sent: ['up', 'backspace×26'] }),
  claude('a draft cleared', { start: { box: 'half a thought' }, command: (c) => c.clearInput(session), sent: ['backspace×14', 'delete×14'] }),
  claude('a side question', { command: (c) => c.btw(session, 'where is the limit?'), sent: ['/btw where is the limit?', 'enter', 'down', 'esc'] }),
  claude('an answer', { start: { shows: 'question' }, command: answering([{ key: 'down' }, { key: 'enter' }]), sent: ['down', 'enter'] }),
  claude('an answer in own words', { start: { shows: 'question' }, command: answering([{ key: '3' }, { text: 'Purple' }, { key: 'enter' }]), sent: ['3', 'Purple', 'enter'] }),
  claude('the model picker opened', { command: (c) => c.send(session, '/model'), sent: ['/model', 'enter'] }),
  claude('a model picked', { start: { shows: 'models' }, command: answering([{ key: 'down' }, { key: 's' }]), sent: ['down', 's'] }),
  claude('rewound', {
    status: 'idle',
    command: rewinding('Add a price filter', 'conversation'),
    sent: ['/rewind', 'enter', 'down×4 up', 'enter', '1', 'esc×2'],
  }),
  claude('its rewind answered', { start: { shows: 'confirmation' }, status: 'idle', command: answering([{ key: '1' }]), sent: ['1', 'esc×2'] }),
  claude('stopped', { start: { stopped: 'fix the flaky test' }, command: (c) => c.interrupt(session), sent: ['esc', 'esc×2'] }),

  agy('a prompt', { command: (c) => c.send(session, 'fix the flaky test'), sent: ['fix the flaky test', 'enter'] }),
  agy('a prompt now', { command: (c) => c.sendNow(session, 'fix the flaky test'), sent: ['fix the flaky test', 'alt+m'] }),
  agy('its queue now', { start: { queue: ['Check the limits'] }, command: (c) => c.sendNow(session, ''), sent: ['alt+m'] }),
  agy('its queue taken back', { start: { queue: ['Check the limits'] }, command: (c) => c.takeBackQueue(session), sent: ['up', 'backspace×26'] }),
  agy('a draft cleared', { start: { box: 'half a thought' }, command: (c) => c.clearInput(session), sent: ['backspace×14', 'delete×14'] }),
  agy('a side question', { command: (c) => c.btw(session, 'is it?'), sent: ['/btw is it?', 'enter', 'enter'] }),
  agy('an answer', { start: { shows: 'question' }, command: answering([{ key: 'down' }, { key: 'enter' }]), sent: ['down', 'enter'] }),
  agy('rewound', {
    status: 'idle',
    command: rewinding('Add a price filter', 'both'),
    sent: ['/rewind', 'enter', 'down×4 up', 'enter', 'backspace×28'],
  }),
  agy('stopped', { command: (c) => c.interrupt(session), sent: ['esc'] }),

  codex('a prompt', { status: 'idle', command: (c) => c.send(session, 'fix the flaky test'), sent: ['fix the flaky test', 'enter'] }),
  codex('a prompt, the keys at the side conversation', {
    start: { keys: 'side' },
    status: 'idle',
    command: (c) => c.send(session, 'fix the flaky test'),
    sent: ['ctrl+/', 'fix the flaky test', 'enter'],
  }),
  codex('the last of its queue now', { start: { queue: ['Check the limits'] }, command: (c) => c.sendNow(session, ''), sent: ['shift+left', 'enter'] }),
  codex('the last of its queue taken back', { start: { queue: ['Check the limits'] }, command: (c) => c.takeBackQueue(session), sent: ['shift+left', 'backspace×16'] }),
  codex('a draft cleared', { start: { box: 'half a thought' }, status: 'idle', command: (c) => c.clearInput(session), sent: ['ctrl+u ctrl+k'] }),
  codex('a side question', { status: 'idle', command: (c) => c.btw(session, 'which word?'), sent: ['/btw which word?', 'enter'] }),
  codex('an answer', { start: { asks: true }, command: answering([{ key: 'down' }, { key: 'enter' }]), sent: ['down', 'enter'] }),
  codex('a side conversation archived', {
    start: { keys: 'thread' },
    status: 'idle',
    command: (c) => c.archiveSide(side),
    sent: ['ctrl+/', 'ctrl+c', 'right', 'enter'],
  }),
  codex('rewound', {
    status: 'idle',
    command: rewinding('Name the vegetable', 'conversation'),
    sent: ['esc', 'esc', 'right×4', 'enter', 'backspace×18'],
  }),
  codex('stopped', { command: (c) => c.interrupt(session), sent: ['esc'] }),
];

test('Every command sends its keys, and nothing else', async () => {
  const seen = await Promise.all(commands.map(async ({ name, starts, over, command }) => {
    const agent = starts();
    const outcome = await command(over(agent));
    return { name, ok: outcome.ok, sent: agent.sent };
  }));

  assert.deepEqual(seen, commands.map(({ name, sent }) => ({ name, ok: true, sent })));
});

// Claude Code's box has a few lines in view: a prompt with more scrolls in it, no line of it marked then — nor is a question it
// quotes one that is asked. A shell command has its ! in the mark's place. Both are in the box, and are sent; an Enter taken
// for none is pressed again
test('A prompt taller than the box, and a shell command, are sent', async () => {
  const tall = [...Array.from({ length: 12 }, (_, at) => `Water bed ${at + 1}`), 'It asked me this:', '────────', 'Which bed?', '❯ 1. The sunny one', '  2. The other', 'Enter to select · Esc to cancel'].join('\n');
  const outcomes = await Promise.all([tall, '!npm test'].map(async (prompt) => {
    const terminal = simulatedClaude();
    let lost = false;
    const composer = claudeIs('busy')({ ...terminal, run: async (args) => {
      if (lost || !args.includes('enter')) return terminal.run(args);
      lost = true;
      return { ok: true, json: undefined, text: '' };
    } });
    return { outcome: await composer.send(session, prompt), sent: terminal.sent, left: terminal.box() };
  }));

  assert.deepEqual(outcomes, [tall, '!npm test'].map((prompt) => ({ outcome: { ok: true, pane: 'w1:p1' }, sent: [prompt, 'enter'], left: '' })));
});

// A question the prompt quotes — of agy's own — is not one that is asked
test('A prompt that quotes a question is sent', async () => {
  const terminal = simulatedAgy();
  const prompt = ['Why did you ask me this?', 'Run command?', '> Allow once', '  Deny', '', '  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command'].join('\n');

  assert.deepEqual([await agyIs('busy')(terminal).send(session, prompt), terminal.sent], [{ ok: true, pane: 'w1:p1' }, [prompt, 'enter']]);
});

// herdr's failure in one command is told to the page that asked for it: the terminal is free for the next one
test('A command that fails does not hold up the next', async () => {
  const terminal = simulatedClaude();
  let broken = true;
  const composer = claudeIs('busy')({ ...terminal, run: async (args) => {
    if (broken && args[1] === 'send-text') throw new Error('herdr is gone');
    return terminal.run(args);
  } });
  const failed = composer.send(session, 'one');
  await assert.rejects(failed, /herdr is gone/);
  broken = false;

  assert.deepEqual(await composer.send(session, 'two'), { ok: true, pane: 'w1:p1' });
});

// Someone types in the terminal just as the page clears its box: what is being typed is let be
test('A draft being typed in the terminal is not cleared', async () => {
  const terminal = simulatedClaude({ box: 'Half' });
  const composer = claudeIs('busy')(terminal);
  setTimeout(() => void terminal.run(['pane', 'send-text', 'w1:p1', ' a thought']), 60);

  assert.deepEqual({ outcome: await composer.clearInput(session), left: terminal.box() }, { outcome: { ok: false, error: 'input-changed' }, left: 'Half a thought' });
});

// The digit of "Type something" opens a line for the words: Claude Code draws it first, and takes none before
test('Own words wait for the line they are typed on', async () => {
  const terminal = simulatedClaude({ shows: 'question' });
  let opened = Number.POSITIVE_INFINITY;
  const composer = claudeIs('busy')({ ...terminal, run: async (args) => {
    if (args.at(-1) === '3') opened = Date.now() + 100;
    return args[1] === 'send-text' && Date.now() < opened ? { ok: true, json: undefined, text: '' } : terminal.run(args);
  } });

  await answering([{ key: '3' }, { text: 'Purple' }, { key: 'enter' }])(composer);

  assert.deepEqual(terminal.sent, ['3', 'Purple', 'enter']);
});

// An Enter the agent took for none is pressed again a second later: not into a question that came up by then. Here the first
// Enter is lost, and the question comes a second later, with a key pressed in the terminal
test('Enter is not pressed again once the agent asks something', async () => {
  const terminal = simulatedAgy({ trouble: { at: 2, what: 'asked' } });
  let lost = false;
  const composer = agyIs('busy')({ ...terminal, run: async (args) => {
    if (lost || !args.includes('enter')) return terminal.run(args);
    lost = true;
    setTimeout(() => void terminal.run(['pane', 'send-keys', 'w1:p1', 'f1']), 1100);
    return { ok: true, json: undefined, text: '' };
  } });

  await composer.send(session, 'fix the flaky test');

  assert.deepEqual({ answered: terminal.answer(), sent: terminal.sent }, { answered: undefined, sent: ['fix the flaky test', 'f1'] });
});

// An answer goes in key by key, and the question may be answered in the terminal, or taken back, between two of them: the rest is
// not for what is asked then
test('A question that comes up in the middle of an answer is left as it came', async () => {
  const answers = commands.filter(({ name }) => / answer/.test(name));
  const touched = await Promise.all(answers.flatMap(({ name, starts, over, command, sent }) => sent.map(async (key, at) => {
    const agent = starts({ at: at + 1, what: 'asked' });
    await command(over(agent));
    return agent.answer() === undefined ? [] : [`${name}: after "${key}" the question was answered "${agent.answer()}" by ${agent.sent.slice(at + 1).join(', ')}`];
  })));

  assert.deepEqual(touched.flat(), []);
});

// Long words in an answer of one's own push the question off a small screen: they are entered all the same, standing where
// they were typed. Words in the prompt box are not: the question went meanwhile, and Enter would send them as a prompt
test('Own words are entered though the question is out of view, not from the prompt box', async () => {
  const words = 'Purple, as the old one was';
  const answeredWhile = async (/** @type {readonly string[]} */ shown) => {
    const terminal = simulatedClaude({ shows: 'question' });
    const composer = claudeIs('busy')({ ...terminal, run: async (args) => {
      const typed = terminal.sent.length === 2;
      return typed && args[1] === 'read' ? { ok: true, json: undefined, text: shown.join('\n') } : terminal.run(args);
    } });
    return { outcome: await answering([{ key: '3' }, { text: words }, { key: 'enter' }])(composer), sent: terminal.sent };
  };

  assert.deepEqual(
    [await answeredWhile([`     ${words}`, ' ↑ 11 more lines · +2 more options', '  enter to submit · esc to cancel']), await answeredWhile(['────────', `❯ ${words}`, '────────'])],
    [{ outcome: { ok: true }, sent: ['3', words, 'enter'] }, { outcome: { ok: false, error: 'no-dialog' }, sent: ['3', words] }],
  );
});

// The digit of "Type something" opens a line for the words: Claude Code draws it first, and takes none before
test('Own words wait for the line they are typed on', async () => {
  const terminal = simulatedClaude({ shows: 'question' });
  let opened = Number.POSITIVE_INFINITY;
  const composer = claudeIs('busy')({ ...terminal, run: async (args) => {
    if (args.at(-1) === '3') opened = Date.now() + 100;
    return args[1] === 'send-text' && Date.now() < opened ? { ok: true, json: undefined, text: '' } : terminal.run(args);
  } });

  await answering([{ key: '3' }, { text: 'Purple' }, { key: 'enter' }])(composer);

  assert.deepEqual(terminal.sent, ['3', 'Purple', 'enter']);
});
