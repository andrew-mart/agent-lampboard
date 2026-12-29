import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexes, codexIs, pressIn, screenOf, session, side, toldKey, typeIn } from '../test-support/driven-agents.js';
import { meanwhile, onWindows, rightAfter, rightBefore, simulatedCodex, withoutKey } from '../test-support/simulated-agents.js';

// A draft in the box, where Codex has ways of its own with it. What holds for each agent is in stash.test.js.

/** @typedef {import('../test-support/simulated-agents.js').SimulatedAgent} SimulatedAgent */

/** A test of it on every system. @param {string} what @param {(codexIs: typeof import('../test-support/driven-agents.js').codexIs) => Promise<void>} run */
function onEach(what, run) {
  for (const [codex, codexIs] of codexes) test(`${codex}: ${what}`, () => run(codexIs));
}

// ↑ leads nowhere from a box with words in it, nor with the ! of a command
for (const typed of ['and dictated', '!']) {
  onEach(`"${typed}" typed right before the draft was to come back does not keep it away`, async (codexIs) => {
    const terminal = simulatedCodex({ box: 'half a thought' });

    await codexIs('busy')(rightBefore(terminal, 'up', () => typeIn(terminal, typed))).send(session, 'Rake the paths');

    assert.deepEqual([terminal.queued(), terminal.box()], [['Rake the paths'], 'half a thought']);
  });
}

onEach('a draft that somebody brings back themselves as the prompt goes is there once', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a thought' });
  const composer = codexIs('busy')(rightAfter(terminal, 'tab', () => pressIn(terminal, 'up', 'up')));

  await composer.send(session, 'Rake the paths');

  assert.deepEqual([terminal.queued(), terminal.box().trimEnd(), await toldKey(composer)], [['Rake the paths'], 'half a thought', undefined]);
});

// The queue taken back puts nothing into the box that ↑ goes back through: the first of what it leads to may be older than the draft
onEach('an earlier prompt is not taken for the draft', async (codexIs) => {
  const terminal = simulatedCodex({ queue: ['Mind the mice'] });
  await typeIn(terminal, 'Water the beds');
  await pressIn(terminal, 'tab');
  await typeIn(terminal, 'half a thought');

  const { ok } = await codexIs('busy')(terminal).takeBackQueue(session);

  assert.deepEqual([ok, terminal.box()], [true, 'half a thought']);
});

// Among what ↑ goes back through it is still as it was then, the line breaks behind it, too
onEach('a draft that was changed since it was put by before comes back as it is now', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a thought', queue: ['Mind the mice', 'Mind the frost'] });
  const composer = codexIs('busy')(terminal);
  await composer.takeBackQueue(session);
  await typeIn(terminal, ' and more');

  const { ok } = await composer.takeBackQueue(session);

  assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, [], 'half a thought and more']);
});

// The line break behind the draft is there by then, and the key that clears the box is to come
/** @type {readonly [what: string, done: (agent: SimulatedAgent) => unknown, whole: string][]} */
const asItIsPutBy = [
  ['words typed behind it', (agent) => typeIn(agent, ' and more'), 'half a thought and more'],
  ['the cursor moved', (agent) => pressIn(agent, 'left', 'left', 'left'), 'half a thought'],
];
for (const [what, done, whole] of asItIsPutBy) {
  onEach(`a draft is whole after a prompt, with ${what} as it was put by`, async (codexIs) => {
    const terminal = simulatedCodex({ box: 'half a thought' });

    const { ok } = await codexIs('busy')(meanwhile(terminal, 1, () => void done(terminal))).send(session, 'Rake the paths');

    assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, ['Rake the paths'], whole]);
  });
}

// The cursor is behind it again, too
onEach('a letter typed right before the line breaks behind a draft are taken out is behind the draft then, and they are gone', async (codexIs) => {
  for (const box of ['half a thought', 'Water the beds\n\nRake']) {
    const terminal = simulatedCodex({ box });

    await codexIs('busy')(rightBefore(terminal, 'backspace', () => typeIn(terminal, 's'), 2)).send(session, 'Rake the paths');
    await typeIn(terminal, '!');

    assert.deepEqual([terminal.queued(), terminal.box()], [['Rake the paths'], `${box}s!`]);
  }
});

// Its box shows a part alone, and an arrow at the edge tells that there is more
onEach('a draft of very many lines, the cursor at its top, is as it was after a prompt', async (codexIs) => {
  const many = Array.from({ length: 700 }, (_, at) => `Water bed ${at + 1}`).join('\n');
  const terminal = simulatedCodex({ behind: many });

  const { ok } = await codexIs('busy')(terminal).send(session, 'Rake the paths');

  assert.deepEqual([ok, terminal.queued(), terminal.box() === many], [true, ['Rake the paths'], true]);
});

// ↑ leads to what was sent before then, and that is not to stay in the box, where Enter would send it again
onEach('a draft that it did not keep is told of, and no earlier prompt is left in the box', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a thought', keepsCleared: false });
  const composer = codexIs('busy')(terminal);

  await composer.send(session, 'Rake the paths');

  assert.deepEqual([terminal.box(), await toldKey(composer)], ['', '↑']);
});

// In an empty box the key that clears it ends Codex, or its turn
for (const isAtWork of [false, true]) {
  onEach(`a hint in its empty box that the viewer does not know is not cleared, ${isAtWork ? 'at work' : 'at rest'}`, async (codexIs) => {
    const terminal = simulatedCodex({ hint: 'Tell Codex what to build', isAtWork });

    const { ok } = await codexIs(isAtWork ? 'busy' : 'idle')(terminal).send(session, 'Rake the paths');

    assert.deepEqual([ok, terminal.box(), terminal.sent.filter((one) => one.includes('ctrl+c'))], [true, '', []]);
  });
}

// Nobody tells whether those are somebody's words
onEach('a draft waits where ↑ leads, and is told of, while such a hint stands in the empty box', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a thought', hint: 'Tell Codex what to build' });
  const composer = codexIs('busy')(terminal);

  const { ok } = await composer.send(session, 'Rake the paths');

  assert.deepEqual([ok, terminal.queued(), terminal.box(), await toldKey(composer)], [true, ['Rake the paths'], '', '↑']);
});

// No look is close enough before that key: whoever sends the draft in the terminal, or moves the keys to the other box, may be quicker
/** @type {readonly [what: string, start: Parameters<typeof simulatedCodex>[0], of: string, key: string, goes: boolean][]} */
const quicker = [
  ['the draft sent in the terminal, at rest', { box: 'half a thought' }, session, 'enter', true],
  ['the draft sent in the terminal, at work', { box: 'half a thought', isAtWork: true }, session, 'enter', true],
  ['the keys moved to the empty box of the thread', { keys: 'side', sideBox: 'half a thought' }, side, 'ctrl+/', false],
];
for (const [what, start, of, key, goes] of quicker) {
  onEach(`it goes on, and so does its turn, with ${what} right before the draft was to be put by, and no draft is told to be out of its box`, async (codexIs) => {
    const terminal = simulatedCodex(start);
    const composer = codexIs(start?.isAtWork === true ? 'busy' : 'idle')(rightBefore(terminal, 'ctrl+c', () => pressIn(terminal, key)));

    const { ok } = await composer.send(of, 'Rake the paths');
    const live = await composer.liveState(of);

    assert.doesNotMatch(await screenOf(terminal), /codex resume|Conversation interrupted/);
    assert.deepEqual([ok, live.state === 'live' ? live.draftKey : 'not live'], [goes, undefined]);
  });
}

// To what Codex asks that key is a no, and the draft is in its box after that, the line break behind it
onEach('a prompt goes without the draft, too, where a question took the key that puts the draft by', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a thought', isAtWork: true });

  const { ok } = await codexIs('busy')(rightBefore(terminal, 'ctrl+c', () => terminal.asks('rm beds.txt'))).send(session, 'Rake the paths');

  assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, ['Rake the paths'], 'half a thought']);
});

// The letter that leads out of that mode goes to the key that waits, a d, say
onEach('a draft in vim\'s normal mode is put by, too, where a key waits for the next one', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a though', behind: 't', isInNormalMode: true });
  let isWaiting = true;
  /** @type {SimulatedAgent} */
  const agent = {
    ...terminal,
    async run([subject = '', command = '', pane = '', ...given]) {
      const isTaken = isWaiting && command === 'send-text';
      isWaiting &&= command === 'read';
      return terminal.run([subject, command, pane, ...(isTaken ? given.map((text) => text.slice(1)) : given)]);
    },
  };

  const { ok } = await codexIs('busy')(agent).send(session, 'Rake the paths');

  assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, ['Rake the paths'], 'half a thought']);
});

// It is to show that the box has the keys: one of the draft's own does not
for (const box of ['Water the beds, ', 'half a thought\n']) {
  onEach(`a draft is not cleared where no line break comes behind it: ${JSON.stringify(box)}`, async (codexIs) => {
    const terminal = simulatedCodex({ box });
    /** @type {SimulatedAgent['run']} */
    const withoutBreaks = (args) => terminal.run(args[1] === 'send-text' ? args.map((part) => part.replace(/\u001b\[200~\n\u001b\[201~|\n/g, '')) : args);

    const { ok } = await codexIs('busy')({ ...terminal, run: withoutBreaks }).send(session, 'Rake the paths');

    assert.deepEqual([ok, terminal.queued(), terminal.sent.filter((one) => one.includes('ctrl+c'))], [true, [`${box}Rake the paths`], []]);
  });
}

// Whichever this computer needs: nobody tells the viewer
test('Codex: a draft is put by with the keys that reach Codex on the computer of the viewer', async (t) => {
  const { platform } = process;
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }));
  const outcomes = [];
  for (const value of ['linux', 'darwin', 'win32']) {
    Object.defineProperty(process, 'platform', { value });
    const terminal = simulatedCodex({ box: 'half a thought' });
    const own = codexIs('busy', { codexCtrlKeys: 'own' });

    await own(value === 'win32' ? onWindows(terminal) : terminal).send(session, 'Rake the paths');

    outcomes.push([terminal.queued(), terminal.box()]);
  }

  assert.deepEqual(outcomes, outcomes.map(() => [['Rake the paths'], 'half a thought']));
});

// In a narrow terminal the side conversation takes the place of the thread, box and all: the draft is no part of that one
onEach('a draft of a thread is told of while a side conversation has its place, and goes back into its own box', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a thought', isNarrow: true });
  const composer = codexIs('idle')(terminal);

  const { ok } = await composer.btw(session, 'which word?');
  const { text: shown } = /** @type {{ text: string }} */ (await terminal.run(['pane', 'read', 'w1:p1', '--source', 'visible', '--format', 'text']));
  const told = await toldKey(composer);
  await terminal.run(['pane', 'send-keys', 'w1:p1', 'ctrl+/']);
  await composer.send(session, 'Rake the paths');

  assert.deepEqual([ok, shown.includes('half a thought'), told], [true, false, '↑']);
  assert.deepEqual([terminal.box(), await toldKey(composer)], ['half a thought', undefined]);
});

// Whoever sent others in the terminal since has gone on without it
onEach('a draft behind what was sent in the terminal since is let be', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a thought' });
  const composer = codexIs('busy')(meanwhile(terminal, 4, () => terminal.asks('rm beds.txt')));
  await composer.send(session, 'Rake the paths');
  await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);
  for (const typed of ['Mind the frost', 'Mind the mice']) {
    await terminal.run(['pane', 'send-text', 'w1:p1', typed]);
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'tab']);
  }

  await composer.send(session, 'Water the pots');

  assert.deepEqual([terminal.box(), await toldKey(composer)], ['', undefined]);
});

// Nobody tells them from the prompt, which is not sent then, as over an empty box
onEach('a prompt that somebody typed behind as it came stays in the box with their words, and the draft is told of', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a thought' });
  const composer = codexIs('busy')(rightAfter(terminal, 'Rake the paths', () => typeIn(terminal, ' and')));

  const told = await composer.send(session, 'Rake the paths');

  assert.deepEqual([told, terminal.queued(), terminal.box(), await toldKey(composer)], [{ ok: false, error: 'box-not-empty' }, [], 'Rake the paths and', '↑']);
});

// The keys that lead to the end of the draft do something else there
const beds = Array.from({ length: 30 }, (_, at) => `\nWater bed ${at + 1}`).join('');
for (const [what, behind] of [['of one line', 'thought'], ['taller than the box', beds]]) {
  onEach(`no line break stays in the middle of a draft ${what}`, async (codexIs) => {
    const terminal = simulatedCodex({ box: 'half a ', behind });

    const { ok } = await codexIs('busy')(withoutKey(terminal, 'ctrl+e')).send(session, 'Rake the paths');

    assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, [`half a Rake the paths${behind}`], '']);
  });
}

// It stays in the box, and the cursor goes before it: in the draft's place, nothing would tell of the draft once the next prompt went
onEach('a command that Codex does not know is taken out again, and the draft is back', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'half a thought', unknown: '/water' });

  const told = await codexIs('idle')(terminal).send(session, '/water');

  assert.deepEqual([told, terminal.queued(), terminal.box()], [{ ok: false, error: 'not-taken' }, [], 'half a thought']);
});

// A long text pasted stands in the box as a mark
const mark = '[Pasted Content 1500 chars]';
const long = 'x'.repeat(1500);
/** @param {SimulatedAgent} agent @returns {SimulatedAgent} */
const marking = (agent) => ({ ...agent, run: (args) => agent.run(args[1] === 'paste-text' && args[3] === long ? [...args.slice(0, 3), mark] : args) });

onEach('a long prompt goes behind a draft that cannot be put by, too', async (codexIs) => {
  const terminal = simulatedCodex({ box: 'Water the beds, ' });

  const { ok } = await codexIs('busy')(withoutKey(marking(terminal), 'ctrl+c')).send(session, long);

  assert.deepEqual([ok, terminal.queued()], [true, [`Water the beds, ${mark}`]]);
});
