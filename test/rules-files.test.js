// Which files of rules a session goes by, and which it does not see (server/rules-files.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { rulesSets } from '../server/rules-files.js';

/** A folder with these files. @param {Readonly<Record<string, string>>} files */
async function folderWith(files) {
  const dir = tempDir('rules-');
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  const at = (/** @type {string} */ path) => join(dir, ...path.split('/'));
  /** The sets by their paths from the folder, in short. @param {Partial<Parameters<typeof rulesSets>[0]>} known */
  const told = async (known) => {
    const sets = await rulesSets({ agent: 'claude', config: at('home/.claude'), cwd: at('shop'), readsBoth: false, loaded: [], readBefore: [], touched: [], ...known });
    return sets.map(({ path, scope, state, why }) => [relative(dir, path).replaceAll('\\', '/'), scope, state, ...(why === undefined ? [] : [why])].join(' | '));
  };
  return { at, told };
}

test('The rules in the context are told as they stand to the disk: the same, changed since, or gone from it', async () => {
  const { at, told } = await folderWith({ 'home/.claude/CLAUDE.md': 'Be brief.\r\n', 'shop/CLAUDE.md': '<!-- for people -->\nUse tabs, and two blanks.', 'shop/api/CLAUDE.md': 'Api rules.\n', 'shop/CLAUDE.local.md': 'Mine.' });

  assert.deepEqual(
    await told({
      loaded: [
        { path: at('home/.claude/CLAUDE.md'), text: 'Be brief.' },
        { path: at('shop/CLAUDE.md'), text: 'Use tabs.' },
        { path: at('shop/api/CLAUDE.md'), text: `Contents of ${at('shop/api/CLAUDE.md')}:\n\nApi rules.` },
        { path: at('shop/CLAUDE.local.md'), text: 'Mine.' },
        { path: at('shop/gone/CLAUDE.md'), text: 'Old.' },
      ],
    }),
    ['home/.claude/CLAUDE.md | user | read', 'shop/CLAUDE.md | project | changed', 'shop/api/CLAUDE.md | folder | read', 'shop/CLAUDE.local.md | local | read', 'shop/gone/CLAUDE.md | folder | deleted'],
  );
});

test('The rules of the folders worked in that the session did not read are told with the reason', async () => {
  const { at, told } = await folderWith({
    'CLAUDE.md': 'Above.',
    'shop/CLAUDE.md': 'Use tabs.',
    'shop/AGENTS.md': 'For others.',
    'shop/api/v1/a.js': '',
    'shop/api/CLAUDE.md': 'Api rules.',
    'shop/web/CLAUDE.md': 'Nobody was there.',
    'bank/src/b.js': '',
    'bank/AGENTS.md': 'Bank rules.',
    'shop/.claude/rules/tests.md': '---\npaths:\n  - "**/*.test.js"\n---\nTest rules.',
    'shop/.claude/rules/all.md': 'All rules.',
  });

  assert.deepEqual(await told({ loaded: [{ path: at('shop/CLAUDE.md'), text: 'Use tabs.' }], readBefore: [at('shop/.claude/rules/all.md'), at('shop/CLAUDE.local.md')], touched: [at('shop/api/v1/a.js'), at('bank/src/b.js'), at('shop')] }), [
    'shop/CLAUDE.md | project | read',
    'shop/.claude/rules/all.md | project | compacted',
    'shop/api/CLAUDE.md | folder | unread | by-command',
    'bank/AGENTS.md | folder | unread | outside',
    'CLAUDE.md | project | unread | new',
    'shop/AGENTS.md | project | unread | beside-claude-md',
    'shop/.claude/rules/tests.md | project | unread | waits-for-files',
  ]);
});

test('The rules of a folder are found however much else was named before it that is not there, or is a file', async () => {
  const { at, told } = await folderWith({ 'shop/api/CLAUDE.md': 'Api rules.', 'shop/api/.claude/CLAUDE.md': 'More.', 'shop/api/a.js': '' });
  const words = Array.from({ length: 600 }, (_, index) => at(`shop/word${index}/main`));

  assert.deepEqual(await told({ touched: [...words, at('shop/api/a.js')] }), ['shop/api/CLAUDE.md | folder | unread | by-command', 'shop/api/.claude/CLAUDE.md | folder | unread | by-command']);
});

test('Rules with a line more on the disk have changed, but of a long memory the agent has the beginning alone', async () => {
  const { at, told } = await folderWith({ 'shop/CLAUDE.md': 'Use tabs.\nShip on Fridays.', 'home/.claude/projects/shop/memory/MEMORY.md': '- One\n- Two\n- Three' });

  assert.deepEqual(await told({ loaded: [{ path: at('shop/CLAUDE.md'), text: 'Use tabs.' }, { path: at('home/.claude/projects/shop/memory/MEMORY.md'), text: '- One\n- Two' }] }), ['shop/CLAUDE.md | project | changed', 'home/.claude/projects/shop/memory/MEMORY.md | memory | read']);
});

test('AGENTS.md is no rule left out where Claude Code is set to read both', async () => {
  const { at, told } = await folderWith({ 'shop/CLAUDE.md': 'Use tabs.', 'shop/AGENTS.md': 'For others.' });

  assert.deepEqual(await told({ readsBoth: true, loaded: [{ path: at('shop/CLAUDE.md'), text: 'Use tabs.' }] }), ['shop/CLAUDE.md | project | read', 'shop/AGENTS.md | project | unread | new']);
});

test('Codex reads the rules from the top of the repository down to its folder, as it starts alone, one file of each', async () => {
  const { at, told } = await folderWith({
    '.git/HEAD': '',
    'AGENTS.md': 'Top rules.',
    'shop/AGENTS.md': 'Overridden.',
    'shop/AGENTS.override.md': 'Shop rules.',
    'shop/api/AGENTS.md': 'Api rules.',
    'shop/CLAUDE.md': 'For others.',
    'home/.codex/AGENTS.md': 'Be brief.',
  });

  assert.deepEqual(
    await told({
      agent: 'codex',
      config: at('home/.codex'),
      // Codex makes one text of the project's
      loaded: [{ path: at('home/.codex/AGENTS.md'), text: 'Be brief.' }, { path: at('shop/AGENTS.md'), text: 'Top rules.\n\nShop rules.' }],
      touched: [at('shop/api/a.js')],
    }),
    ['home/.codex/AGENTS.md | user | read', 'AGENTS.md | project | read', 'shop/AGENTS.override.md | project | read', 'shop/api/AGENTS.md | folder | unread | deeper'],
  );
});
