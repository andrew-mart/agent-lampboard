import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composerOver } from '../test-support/agents.js';
import { inPane } from '../test-support/session-place.js';
import { simulatedClaude, simulatedCodex } from '../test-support/simulated-agents.js';

/** @typedef {import('../test-support/simulated-agents.js').SimulatedAgent} SimulatedAgent */

const session = '7d4e1b20-2222-4333-8444-955566667777';
/** The page's prompt box over an agent at work. @param {'claude' | 'codex'} agent @param {SimulatedAgent} terminal */
const composerTo = (agent, terminal) => composerOver({ herdr: terminal.run, find: inPane({ agent, pane: 'w1:p1', status: 'busy' }) });
/** @param {number} count @param {(n: number) => string} line */
const lines = (count, line) => Array.from({ length: count }, (_, at) => line(at + 1)).join('\n');
const sent = { ok: true, pane: 'w1:p1' };
/** What Claude Code writes down of its queue: the messages there, and those that went back into its box. @param {readonly string[]} waiting @param {readonly string[]} takenBack */
const queueOf = (waiting, takenBack) => async () => ({ waiting, takenBack: async () => takenBack });

/** The screens that Claude Code draws on: what is taller than its box there, and what than the terminal. */
const screens = /** @type {const} */ ([['its box', { isOnOwnScreen: false }], ['the terminal', { isOnOwnScreen: true }]]);

/** An agent into whose box somebody types a ! right before the page's words come there. @param {SimulatedAgent} agent @returns {SimulatedAgent} */
function markedForTheShell(agent) {
  let isMarked = false;
  return {
    ...agent,
    async run(args) {
      if (!isMarked && (args[1] === 'send-text' || args[1] === 'paste-text')) {
        isMarked = true;
        await agent.run(['pane', 'send-text', 'w1:p1', '!']);
      }
      return agent.run(args);
    },
  };
}

// The first line in view may open with a ! of its own, two blanks in. The one of a command for the shell stands in the place of the box's mark
for (const [place, screen] of screens) {
  test(`Claude Code: a prompt taller than ${place} is sent though its lines open with a !`, async () => {
    const terminal = simulatedClaude(screen);
    const prompt = `Put these into the page:\n${lines(60, (n) => `![Bed ${n}](pictures/bed-${n}.png)`)}`;

    const told = await composerTo('claude', terminal).send(session, prompt);

    assert.deepEqual({ told, queued: terminal.queued(), left: terminal.box() }, { told: sent, queued: [prompt], left: '' });
  });

  test(`Claude Code: a prompt taller than ${place} whose lines end with a ! does not run behind one typed ahead of it`, async () => {
    const terminal = simulatedClaude(screen);

    const told = await composerTo('claude', markedForTheShell(terminal)).send(session, lines(60, (n) => `Water bed ${n}!`));

    assert.deepEqual({ told, queued: terminal.queued() }, { told: { ok: false, error: 'box-not-empty' }, queued: [] });
  });
}

test('Codex: a prompt taller than its box is sent though its lines open with a !, and not behind one typed ahead of it', async () => {
  const [terminal, marked] = [simulatedCodex(), simulatedCodex()];
  const prompt = `Put these into the page:\n${lines(12, (n) => `![Bed ${n}](bed-${n}.png)`)}`;

  const told = [await composerTo('codex', terminal).send(session, prompt), await composerTo('codex', markedForTheShell(marked)).send(session, lines(12, (n) => `Water bed ${n}!`))];

  assert.deepEqual({ told, queued: [terminal.queued(), marked.queued()] }, { told: [sent, { ok: false, error: 'box-not-empty' }], queued: [[prompt], []] });
});

const tall = lines(30, (n) => `Water bed ${n}`);

// Brought back with ↑ in the terminal and changed there at its beginning, a prompt ends as the one that the page sent. The page's own may
// be a later one, not written down yet
for (const [place, screen] of screens) {
  test(`Claude Code: of two prompts taller than ${place} that end alike the one that was stopped comes back`, async () => {
    const [first, second] = [`Do step one:\n${tall}`, `Do step two:\n${tall}`];
    const [changed, sentAgain] = [simulatedClaude({ ...screen, stopped: second }), simulatedClaude({ ...screen, stopped: second })];
    const [inTerminal, onPage] = [composerTo('claude', changed), composerTo('claude', sentAgain)];
    await inTerminal.sendNow(session, first);
    for (const prompt of [first, second]) await onPage.sendNow(session, prompt);

    const told = [await inTerminal.interrupt(session, async () => ({ uuid: 'p2', text: second })), await onPage.interrupt(session, async () => ({ uuid: 'p1', text: first }))];

    assert.deepEqual(told, [{ ...sent, prompt: second }, { ...sent, prompt: second }]);
  });
}

// What Claude Code writes down as its messages go back into the box is what is there. Those of one that was killed are in the transcript's
// queue for good. A command for the shell is written down without its !, and stays in the queue while there are other messages
for (const [place, screen] of screens) {
  /** @type {readonly [what: string, queue: readonly string[], waiting: readonly string[], takenBack: readonly string[], text: string, left: readonly string[]][]} */
  const queues = [
    ['of a Claude Code that was killed before', [tall], ['Lost long ago', tall], [tall], tall, []],
    ['that is a command for the shell', [`!${tall}`], [tall], [tall], `!${tall}`, []],
    ['among which is a command for the shell', ['Mind the frost', '!npm test', tall], ['Mind the frost', 'npm test', tall], ['Mind the frost', tall], `Mind the frost\n\n${tall}`, ['!npm test']],
  ];
  for (const [what, queue, waiting, takenBack, text, left] of queues) {
    test(`Claude Code: a queue taller than ${place}, ${what}, comes back as it is in the box`, async () => {
      const terminal = simulatedClaude({ ...screen, queue });

      const told = await composerTo('claude', terminal).takeBackQueue(session, undefined, queueOf(waiting, takenBack));

      assert.deepEqual({ told, left: terminal.box(), queued: terminal.queued() }, { told: { ok: true, text }, left: '', queued: left });
    });
  }
}

// On the alternate screen of a low terminal the rule under the box is out of view, and so may be the last lines of the draft
const threeLines = 'Water the beds\nand the pots\nby the wall';
for (const [rows, rowsOfBox] of /** @type {const} */ ([['11 rows', 3], ['9 rows', 2], ['7 rows', 1]])) {
  for (const [what, prompt] of /** @type {const} */ ([['three lines', threeLines], ['many lines', tall], ['a numbered list', '1. Water the beds\n2. Rake the paths\n3. Rest']])) {
    test(`Claude Code: in a terminal of ${rows} a prompt of ${what} is sent, taken back out of the queue, and out of the box once it is stopped`, async () => {
      const [terminal, stopped] = [simulatedClaude({ rowsOfBox }), simulatedClaude({ rowsOfBox, stopped: prompt })];

      const told = {
        sent: await composerTo('claude', terminal).send(session, prompt),
        takenBack: await composerTo('claude', terminal).takeBackQueue(session, undefined, queueOf([prompt], [prompt])),
        stopped: await composerTo('claude', stopped).interrupt(session, async () => ({ uuid: 'p1', text: prompt })),
      };

      assert.deepEqual({ told, left: [terminal.box(), stopped.box()] }, { told: { sent, takenBack: { ok: true, text: prompt }, stopped: { ...sent, prompt } }, left: ['', ''] });
    });
  }

  test(`Claude Code: in a terminal of ${rows} a draft is cleared, and a corrected prompt goes in the place of the one left there`, async () => {
    const [draft, terminal] = [simulatedClaude({ rowsOfBox, box: tall }), simulatedClaude({ rowsOfBox, trouble: { at: 1, what: 'asked' } })];
    const composer = composerTo('claude', terminal);
    await composer.send(session, tall);
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);

    const told = [await composerTo('claude', draft).clearInput(session), await composer.send(session, threeLines)];

    assert.deepEqual({ told, left: draft.box(), queued: terminal.queued() }, { told: [{ ok: true, cleared: true }, sent], left: '', queued: [threeLines] });
  });
}
