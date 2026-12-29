import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { composerOver as createComposer } from '../test-support/agents.js';
import { pressing } from '../test-support/dialogs.js';
import { claudeIs, dialogOf, pressIn, screenOf, session, toldKey, typeIn } from '../test-support/driven-agents.js';
import { inPane } from '../test-support/session-place.js';
import { losingItsFirstEnter, rightAfter, rightBefore, showing, simulatedClaude } from '../test-support/simulated-agents.js';

// A draft in the box, where Claude Code has ways of its own with it. What holds for each agent is in stash.test.js.

/**
 * @typedef {import('../test-support/driven-agents.js').Composer} Composer
 * @typedef {import('../test-support/simulated-agents.js').SimulatedAgent} SimulatedAgent
 */

/** A draft that somebody put by with Ctrl+S. */
const theirs = 'Mind the mice';

// Stop is for now
test('Claude Code: a turn is stopped at once, though somebody may be typing at the draft in its box', async () => {
  const terminal = simulatedClaude({ box: 'half a thought', stopped: 'Water the beds' });
  const from = Date.now();
  /** When Esc came. @type {number | undefined} */
  let stoppedAt;
  const composer = claudeIs('busy')({
    ...terminal,
    async run(args) {
      if (args.includes('esc')) stoppedAt ??= Date.now();
      return terminal.run(args);
    },
  });

  const { ok } = await composer.interrupt(session);

  assert.deepEqual([ok, (stoppedAt ?? 0) - from, terminal.box()], [true, 0, 'half a thought']);
});

// The page asks every few seconds how the session is, also right after Enter, the draft back in the box and ending as the prompt does: it
// is not taken for the prompt still there, and not sent for that
test('Claude Code: a look of the page\'s beside a prompt does not have the draft sent', async () => {
  const terminal = simulatedClaude({ box: 'And then: Rake the paths' });
  /** @type {Composer} */
  const composer = claudeIs('busy')({
    ...terminal,
    async run(args) {
      if (args[1] === 'read' && terminal.sent.at(-1) === 'enter' && !isLooking) {
        isLooking = true;
        await composer.liveState(session);
      }
      return terminal.run(args);
    },
  });
  let isLooking = false;

  await composer.send(session, 'Rake the paths');

  assert.deepEqual([terminal.queued(), terminal.box()], [['Rake the paths'], 'And then: Rake the paths']);
});

// Nobody tells them from the prompt
test('Claude Code: words that somebody types behind a prompt as it comes go along with it, and the draft is as it was', async () => {
  const terminal = simulatedClaude({ box: 'half a thought' });

  const { ok } = await claudeIs('busy')(rightAfter(terminal, 'Rake the paths', () => typeIn(terminal, ' and'))).send(session, 'Rake the paths');

  assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, ['Rake the paths and'], 'half a thought']);
});

// The stash has room for one draft: with a letter in the box the key puts that there, in the place of the draft
test('Claude Code: a letter typed right before the draft was to come back does not take its place in the stash', async () => {
  const terminal = simulatedClaude({ box: '!npm test' });

  await claudeIs('busy')(rightBefore(terminal, 'ctrl+s', () => typeIn(terminal, 'x'), 2)).send(session, 'Rake the paths');

  assert.deepEqual([terminal.queued(), terminal.box()], [['Rake the paths'], '!npm test']);
});

// So it does once a command is over: pressed then, the key would put the draft there again
test('Claude Code: a draft that comes back a moment after the prompt went, by itself, is left alone', async () => {
  const terminal = simulatedClaude({ box: '!npm test' });
  const agent = rightAfter(terminal, 'enter', () => void delay(300).then(() => pressIn(terminal, 'ctrl+s')));

  await claudeIs('busy')(agent).send(session, 'Rake the paths');
  await delay(1000);

  assert.deepEqual([terminal.queued(), terminal.box()], [['Rake the paths'], '!npm test']);
});

// The question has the place of the box, and of the words that tell of the stash
test('Claude Code: a draft is told of where a question comes up right behind the key that put it by, and is back once that is answered', async () => {
  const terminal = simulatedClaude({ box: 'half a thought', trouble: { at: 1, what: 'asked' } });
  const composer = claudeIs('busy')(terminal);

  const { ok } = await composer.send(session, 'Rake the paths');
  const told = await toldKey(composer);
  const answered = await composer.answer(session, pressing(await dialogOf(composer), 'No'), async () => []);

  assert.deepEqual([ok, told, answered, terminal.queued(), terminal.box(), await toldKey(composer)], [false, 'Ctrl+S', { ok: true }, [], 'half a thought', undefined]);
});

// Claude Code brings it back as soon as Enter has gone: it stands where the prompt stood, and ends as that does
test('Claude Code: a draft of the user\'s own in the stash is not sent, though it ends as the prompt does', async () => {
  const terminal = simulatedClaude({ stash: 'And then: Rake the paths' });

  const { ok } = await claudeIs('busy')(terminal).send(session, 'Rake the paths');

  assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, ['Rake the paths'], 'And then: Rake the paths']);
});

/** Claude Code at something else for eight seconds as a key comes: it draws nothing till then. @param {SimulatedAgent} agent @param {string} key @param {number} [nth] */
function standingStill(agent, key, nth) {
  /** @type {{ lines: readonly string[], until: number } | undefined} */
  let still;
  const standing = rightBefore(agent, key, async () => {
    still = { lines: (await screenOf(agent)).split('\n'), until: Date.now() + 8000 };
  }, nth);
  return showing(standing, () => (still !== undefined && Date.now() < still.until ? still.lines : undefined));
}

// Pressed once more, Enter would send what Claude Code brings back as soon as it takes the first one
for (const [whose, start] of /** @type {const} */ ([['of somebody\'s', { box: 'half a thought' }], ['that its user put by', { stash: 'half a thought' }]])) {
  test(`Claude Code: a draft ${whose} is not sent, though Claude Code stands still for seconds as Enter comes`, async () => {
    const terminal = simulatedClaude(start);

    const { ok } = await claudeIs('busy')(standingStill(terminal, 'enter')).send(session, 'Rake the paths');

    assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, ['Rake the paths'], 'half a thought']);
  });
}

// Pressed once more, the key would put it there again, less the letters that the Backspaces before it take
test('Claude Code: a draft comes back whole, though Claude Code stands still for seconds as the key for that comes', async () => {
  const terminal = simulatedClaude({ box: '!npm test' });
  const composer = claudeIs('busy')(standingStill(terminal, 'ctrl+s', 2));

  const { ok } = await composer.send(session, 'Rake the paths');
  await delay(8000);

  assert.deepEqual([ok, terminal.queued(), terminal.box(), await toldKey(composer)], [true, ['Rake the paths'], '!npm test', undefined]);
});

// A key that does something else with it, or a word for the stash that nobody here knows
test('Claude Code: a draft that a key took with no word of that is in the box again', async () => {
  const [forTheShell, words] = [simulatedClaude({ box: '!npm test', tellsOfStash: false }), simulatedClaude({ box: 'Water the beds, ', tellsOfStash: false })];

  const told = [await claudeIs('busy')(forTheShell).send(session, 'rake the paths'), await claudeIs('busy')(words).send(session, 'rake the paths')];

  assert.deepEqual(told.map(({ ok }) => ok), [false, true]);
  assert.deepEqual([forTheShell.box(), forTheShell.queued(), words.queued()], ['!npm test', [], ['Water the beds, rake the paths']]);
});

test('Claude Code: a draft that its key does not bring back any more is told of', async () => {
  const terminal = simulatedClaude({ box: '!npm test' });
  let isPutBy = false;
  const composer = claudeIs('busy')({
    ...terminal,
    async run(args) {
      if (isPutBy && args.includes('ctrl+s')) return { ok: true, json: undefined, text: '' };
      isPutBy ||= args.includes('ctrl+s');
      return terminal.run(args);
    },
  });

  const { ok } = await composer.send(session, 'Rake the paths');

  assert.deepEqual([ok, terminal.queued(), await toldKey(composer)], [true, ['Rake the paths'], 'Ctrl+S']);
});

// It is drawn faint, which the last lines of a terminal do not tell: those are read where what is in view has no box
test('Claude Code: a reply that it suggests in the empty box of a low terminal is no draft', async () => {
  const terminal = simulatedClaude();
  const rule = '─'.repeat(50);
  const suggesting = showing(terminal, ({ sent, isInView }) => (sent > 0 ? undefined : ['● They are wet.', '', rule, isInView ? '❯ \u001b[7mR\u001b[0m\u001b[2make the paths then\u001b[0m' : '❯ Rake the paths then']));

  const { ok } = await claudeIs('idle')(suggesting).send(session, 'Water the pots');

  assert.deepEqual([ok, terminal.sent], [true, ['Water the pots', 'enter']]);
});

// Claude Code brings a draft back once a command is over, and the message rewound to would take its place then: no command opens the menu
/** @type {readonly [what: string, command: (composer: Composer) => Promise<{ ok: boolean }>][]} */
const rewinds = [
  ['a rewind', (composer) => composer.rewind(session, { stepsUp: 1, prompt: 'Add a price filter', sentAt: undefined, action: 'conversation' })],
  ['the menu of one opened, and an answer to it', async (composer) => {
    await composer.send(session, '/rewind');
    for (const pressed of ['Add a price filter', 'Restore conversation']) {
      const { ok } = await composer.answer(session, pressing(await dialogOf(composer), pressed), async () => [{ prompt: 'Add a price filter', sentAt: undefined, rewind: { rewoundFrom: 'p1', lastPrompt: 'p2' } }]);
      if (!ok) return { ok };
    }
    return { ok: true };
  }],
];
for (const [what, command] of rewinds) {
  test(`Claude Code: a draft that its user put by is there after ${what}`, async () => {
    const terminal = simulatedClaude({ stash: theirs });

    const { ok } = await command(claudeIs('idle')(terminal));
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'ctrl+s']);

    assert.deepEqual([ok, terminal.box()], [true, theirs]);
  });
}

// What tells of the stash stands where Claude Code lists what a command alone in the box may go on as, or a file named last there
for (const isOnOwnScreen of [false, true]) {
  for (const prompt of ['/compact', 'Look at @garden.md']) {
    test(`Claude Code: a prompt that has a list open goes without a draft, too, ${isOnOwnScreen ? 'on the terminal\'s own screen' : 'on the alternate screen'}: ${prompt}`, async () => {
      const terminal = simulatedClaude({ box: 'half a thought', isOnOwnScreen });

      // it takes the first Enter for none: the prompt is there still, its list open
      const { ok } = await claudeIs('busy')(losingItsFirstEnter(terminal)).send(session, prompt);

      assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, [prompt], 'half a thought']);
    });
  }

  test(`Claude Code: a draft that has a list open does not take the place of the one that its user put by, ${isOnOwnScreen ? 'on the terminal\'s own screen' : 'on the alternate screen'}`, async () => {
    const terminal = simulatedClaude({ stash: theirs, isOnOwnScreen });
    const composer = claudeIs('busy')(terminal);
    // the page looks now and then
    await composer.liveState(session);
    await terminal.run(['pane', 'send-text', 'w1:p1', '/comp']);
    await composer.liveState(session);

    await composer.send(session, 'Rake the paths');

    assert.deepEqual([terminal.queued(), terminal.box()], [['/compRake the paths'], theirs]);
  });
}

// Ctrl+S may do something else there, and is not pressed
test('Claude Code: a draft is put by with the key that its user has given the stash, and told of by it', async () => {
  const terminal = simulatedClaude({ box: '!npm test', stashKey: 'alt+q' });
  const composer = createComposer({ herdr: terminal.run, claudeStashKey: async () => 'alt+q', find: inPane({ agent: 'claude', pane: 'w1:p1', status: 'busy' }) });

  await composer.send(session, '/model');
  const told = await toldKey(composer);
  await terminal.run(['pane', 'send-keys', 'w1:p1', 'esc']);
  await composer.send(session, 'Rake the paths');

  assert.deepEqual([told, terminal.queued(), terminal.box(), terminal.sent.includes('ctrl+s')], ['Alt+Q', ['Rake the paths'], '!npm test', false]);
});

// Closed in the terminal, the picker lets the draft go back into the box, and nothing tells the viewer so but the box itself
test('Claude Code: a draft that came back by itself as somebody closed a panel is put by again, though it has a list open', async () => {
  const terminal = simulatedClaude({ box: 'Look at @garden.md' });
  const composer = claudeIs('busy')(terminal);

  await composer.send(session, '/model');
  await terminal.run(['pane', 'send-keys', 'w1:p1', 'esc']);
  await composer.send(session, 'Rake the paths');

  assert.deepEqual([terminal.queued(), terminal.box()], [['Rake the paths'], 'Look at @garden.md']);
});

// What waits in the queue shows once the box is empty: the command that opens the picker would only wait behind it
test('Claude Code: the model picker is not opened over a queue that a draft hid', async () => {
  const terminal = simulatedClaude({ box: 'half a thought', queue: ['Mind the mice'] });

  const told = await claudeIs('busy')(terminal).send(session, '/model');

  assert.deepEqual([told, terminal.queued(), terminal.box()], [{ ok: false, error: 'box-not-empty' }, ['Mind the mice'], 'half a thought']);
});

/** Its pane is scrolled up in herdr: what was said before is in view, and the last lines tell of the box, and of the stash. @param {SimulatedAgent} agent */
const scrolledUp = (agent) => showing(agent, ({ isInView }) => (isInView ? ['❯ Water the beds', '', '● They are wet now.', '', '  1. The sunny one', '  2. The shady one'] : undefined));

test('Claude Code: a prompt goes without the draft in a pane that is scrolled up, too', async () => {
  const terminal = simulatedClaude({ box: 'And then: Rake the paths', isOnOwnScreen: true });

  const { ok } = await claudeIs('busy')(scrolledUp(terminal)).send(session, 'Rake the paths');

  assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, ['Rake the paths'], 'And then: Rake the paths']);
});

// Only its faint letters tell that hint from a draft, which would be waited for, and the key of the stash pressed for nothing
test('Claude Code: the hint in its empty box is no draft in a pane that is scrolled up, either', async () => {
  const terminal = simulatedClaude({ queue: ['Mind the mice'], isOnOwnScreen: true });
  const from = Date.now();

  const { ok } = await claudeIs('busy')(scrolledUp(terminal)).send(session, 'Rake the paths');

  assert.deepEqual([ok, terminal.sent, Date.now() - from < 1000], [true, ['Rake the paths', 'enter'], true]);
});
