import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tellsOfStash } from '../server/claude-screen.js';
import { readStashKey, stashKeyIn } from '../server/claude-stash.js';
import { tempDir } from '../test-support/temp-dir.js';

/** keybindings.json with these, by the context they hold in. @param {readonly [context: string, bindings: Record<string, string | null>][]} blocks */
const bound = (...blocks) => ({ bindings: blocks.map(([context, bindings]) => ({ context, bindings })) });

// Whoever uses Claude Code may have given its stash another key, and the usual one something else to do, which may be to send the draft
/** @type {readonly [what: string, json: unknown, key: string | undefined][]} */
const keys = [
  ['nothing told', undefined, 'ctrl+s'],
  ['nothing of it told', bound(['Chat', { 'ctrl+g': 'chat:externalEditor' }]), 'ctrl+s'],
  ['another key besides', bound(['Chat', { 'alt+s': 'chat:stash' }]), 'ctrl+s'],
  ['another key in its place', bound(['Chat', { 'ctrl+s': null, 'alt+s': 'chat:stash' }]), 'alt+s'],
  ['the last of several', bound(['Chat', { 'ctrl+s': 'chat:submit', 'ctrl+q': 'chat:stash', 'meta+q': 'chat:stash' }]), 'alt+q'],
  ['keys pressed one after another', bound(['Chat', { 'Ctrl+S': null, 'Ctrl+K  Control+S': 'chat:stash' }]), 'ctrl+k ctrl+s'],
  ['none', bound(['Chat', { 'ctrl+s': null }]), undefined],
  ['the usual one to send', bound(['Chat', { 'control+s': 'chat:queueSubmit' }]), undefined],
  ['the usual one to do something everywhere, told before', bound(['Global', { 'ctrl+s': 'app:toggleTodos' }], ['Chat', { 'ctrl+s': 'chat:stash' }]), undefined],
  ['the usual one to wait for the next', bound(['Chat', { 'ctrl+s ctrl+d': 'chat:cancel' }]), undefined],
  ['another one in a list alone', bound(['Autocomplete', { 'ctrl+s': 'autocomplete:accept' }]), undefined],
  ['one of another context', bound(['Transcript', { 'ctrl+s': 'transcript:exit' }]), 'ctrl+s'],
  ['no bindings', { bindings: 'ctrl+s' }, 'ctrl+s'],
  ['a block that is none', { bindings: [null, { context: 'Chat' }, { context: 'Chat', bindings: ['ctrl+s'] }] }, 'ctrl+s'],
];
for (const [what, json, key] of keys) {
  test(`The key for Claude Code's stash, with ${what}`, () => {
    assert.equal(stashKeyIn(json), key);
  });
}

// What stands in a file that is there and cannot be read nobody knows: the usual key may send the draft
test('The key for Claude Code\'s stash is read anew each time, from a file that may not be there', async () => {
  const folder = tempDir('ccw-keybindings-');
  const file = join(folder, 'keybindings.json');

  const told = [await readStashKey(folder), await readStashKey(file)];
  for (const written of ['{ "bindings": [', JSON.stringify(bound(['Chat', { 'ctrl+s': null, 'ctrl+q': 'chat:stash' }]))]) {
    await writeFile(file, written);
    told.push(await readStashKey(file));
  }

  assert.deepEqual(told, [undefined, 'ctrl+s', 'ctrl+s', 'ctrl+q']);
});

const rule = '─'.repeat(60);
/** At the right edge of the box, two columns before its end. @param {string} words @param {string} [left] */
const atEdge = (words, left = '') => left + words.padStart(rule.length - 2 - left.length);
/** @type {readonly [what: string, screen: readonly string[], told: boolean | undefined][]} */
const screens = [
  ['over the box', ['● Done.', atEdge('◐ medium · /effort · draft stashed'), rule, '❯', rule, '  ⏵⏵ auto mode on'], true],
  ['under the box', ['● Done.', rule, '❯ Water the', rule, atEdge('draft stashed', '  ⏵⏵ auto mode on')], true],
  ['none', ['● Done.', atEdge('draft restored'), rule, '❯ Water the', rule, '  ⏵⏵ auto mode on'], false],
  ['the words in the conversation', ['● It says: draft stashed', rule, '❯', rule, '  ⏵⏵ auto mode on'], false],
  ['a list of commands in its place', ['  ❯ /compact   Free up context', rule, '❯ /comp', rule, '  ⏵⏵ auto mode on'], undefined],
  ['a list of files in its place', ['    + garden.md', rule, '❯ look at @gar and at the beds', rule, '  ⏵⏵ auto mode on'], undefined],
  ['a question in the place of the box', ['Which bed?', '❯ 1. The sunny one', '  2. The other', '', 'Enter to select · Esc to cancel'], undefined],
];
for (const [what, screen, told] of screens) {
  test(`Whether Claude Code has a draft in its stash, by its screen: ${what}`, () => {
    assert.equal(tellsOfStash(screen.join('\n')), told);
  });
}
