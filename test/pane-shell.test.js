import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paneShell } from '../server/pane-shell.js';

/**
 * A pane's shell, as herdr tells of it at one look after another, the last of them staying.
 * @typedef {{ screen: string | undefined, over: readonly number[] }} ShellLook — screen: none, herdr does not tell; over: what runs
 *   over the shell
 * @param {readonly ShellLook[]} looks
 */
function shellSeen(looks) {
  /** @type {string[]} */
  const sent = [];
  let look = 0;
  /** @param {readonly string[]} args @returns {Promise<import('../server/composer.js').HerdrReply>} */
  const herdr = async ([, command, ...rest]) => {
    const { screen, over } = looks[Math.min(look, looks.length - 1)] ?? { screen: undefined, over: [] };
    if (command === 'read') {
      look++;
      return screen === undefined ? { ok: false, error: 'pane_not_found', missing: false } : { ok: true, json: undefined, text: screen };
    }
    const at = looks[Math.min(look - 1, looks.length - 1)]?.over ?? over;
    if (command === 'process-info') return { ok: true, json: { result: { process_info: { shell_pid: 90, foreground_processes: (at.length === 0 ? [90] : at).map((pid) => ({ pid })) } } }, text: '' };
    sent.push(`after ${look} looks: ${rest.slice(1).join(' ')}`);
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };
  return { shell: paneShell(herdr, 'w1:p1'), sent };
}

const prompt = { screen: 'ann@box:~$ ', over: [] };

// What a new shell runs first, and an agent on its way out, would take a command for its own
test('A command waits till its shell shows its prompt, and nothing runs over it', async () => {
  const { shell, sent } = shellSeen([{ screen: '', over: [] }, { screen: 'Loading the profile', over: [91] }, prompt]);

  const at = await shell.run('claude');

  assert.deepEqual([typeof at, sent], ['number', ['after 3 looks: claude', 'after 3 looks: enter']]);
});

for (const [what, look] of /** @type {const} */ ([
  ['herdr does not tell of', { screen: undefined, over: [] }],
  ['shows nothing', { screen: ' \n', over: [] }],
  ['has something else over it', { screen: 'Start the garden again? [y/n]', over: [91] }],
])) {
  test(`A command is not typed into a shell that ${what} for good`, async () => {
    const { shell, sent } = shellSeen([look]);

    assert.deepEqual([await shell.run('claude'), sent], [undefined, []]);
  });
}
