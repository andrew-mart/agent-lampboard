import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asTyped } from '../server/claude-typing.js';
import { claudeIs, codexes, pressIn, session } from '../test-support/driven-agents.js';
import { rightAfter, simulatedClaude, simulatedCodex } from '../test-support/simulated-agents.js';

// Most prompts go into an empty box, with nobody at the terminal. The viewer looks and types as little for those as it takes, and nothing that
// the box makes of one — a line broken at its edge, the cursor on a line of its own, a mark, its end alone — is taken for anything but the prompt

/** @typedef {import('../test-support/simulated-agents.js').SimulatedAgent} SimulatedAgent */

const lines = (/** @type {number} */ count) => Array.from({ length: count }, (_, at) => `Water bed ${at + 1}`).join('\n');
/** @type {readonly [what: string, prompt: string][]} */
const prompts = [
  ['of a few words', 'Rake the paths'],
  ['of several lines', 'Rake the paths\n\nand water the beds'],
  ['that is a command', '/compact'],
  ['that is a command for the shell', '!echo one two'],
  ['that is one with a blank behind its !', '! echo one two'],
  ['whose last line fills the box of Codex', 'Rake the paths\nand water the beds, and then the pots'],
  ['whose last line fills the box of Claude Code', 'Rake the paths\nand water the beds and the pots, but no lawn now'],
  ['of words without blanks that end as they did before', '给花坛浇水，然后告诉我结果。'.repeat(14)],
  ['of one sign many times', '.'.repeat(200)],
  ['with a line longer than the box', `# Beds\n${'='.repeat(69)}`],
  ['that ends in a rule', `What is this?\n${'─'.repeat(60)}`],
  ['that says the same twice', 'Look at /home/ann/garden/beds.md, then change /home/ann/garden/beds.md'],
  ['that says the same over and over', 'Water the beds. '.repeat(12).trimEnd()],
  ['whose lines are set in', 'if dry:\n    rake(bed)\n    water(bed)\n'.repeat(9).trimEnd()],
  ['with a line break at its end', 'Rake the paths\n'],
  ['taller than the box', lines(30)],
  ['longer than Codex shows', lines(150)],
];

/** An agent, and all that herdr is asked for of its pane, one thing after another. @param {SimulatedAgent} agent */
function recorded(agent) {
  /** @type {string[]} */
  const asked = [];
  /** @type {SimulatedAgent['run']} */
  const run = (args) => {
    asked.push(args[1] === 'read' ? 'a look' : `${args[1]} ${args.slice(3).join(' ')}`);
    return agent.run(args);
  };
  return { asked, agent: { ...agent, run } };
}

for (const [what, prompt] of prompts) {
  // but for the line breaks at its end
  const goes = prompt.trimEnd();

  test(`Claude Code: a prompt ${what} goes into its empty box as it is`, async () => {
    const terminal = simulatedClaude();
    const { asked, agent } = recorded(terminal);

    const { ok } = await claudeIs('busy')(agent).send(session, prompt);

    assert.deepEqual([ok, asked, terminal.queued(), terminal.box()], [true, ['a look', `send-text ${asTyped(goes)}`, 'a look', 'send-keys enter', 'a look'], [goes], '']);
  });

  for (const [codex, codexIs] of codexes) {
    test(`${codex}: a prompt ${what} goes into its empty box as it is`, async () => {
      const terminal = simulatedCodex({ isAtWork: true });
      const { asked, agent } = recorded(terminal);
      const codexLength = async () => asked.push('the length of its file');

      const { ok } = await codexIs('busy', { codexLength })(agent).send(session, prompt);

      assert.deepEqual([ok, asked, terminal.queued(), terminal.box()], [true, ['a look', 'a look', `paste-text ${goes}`, 'a look', 'a look', 'send-keys tab', 'a look'], [goes], '']);
    });
  }
}

// The box does not show it then, and nobody tells why: another key would go to whatever has the keys by now
for (const [name, terminal, over] of /** @type {const} */ ([['Claude Code', simulatedClaude(), claudeIs('busy')], ...codexes.map(([codex, codexIs]) => /** @type {const} */ ([codex, simulatedCodex(), codexIs('busy')]))])) {
  test(`${name}: a prompt that somebody sends in the terminal as it comes is told not to have come, and no key follows it`, async () => {
    const told = await over(rightAfter(terminal, 'Rake the paths', () => pressIn(terminal, 'enter'))).send(session, 'Rake the paths');

    assert.deepEqual([told, terminal.sent], [{ ok: false, error: 'not-typed' }, ['Rake the paths', 'enter']]);
  });
}
