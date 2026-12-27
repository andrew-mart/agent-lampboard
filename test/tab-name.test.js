import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tabName, tabNaming } from '../public/model/tab-name.js';

const session = '7d4e1b20-2222-4333-8444-955566667777';

/**
 * A workspace whose second tab is named so, the session running in it unless told that a shell does.
 * @param {string} label
 * @param {{ runs?: string | undefined }} [tab]
 */
function secondTab(label, { runs } = { runs: session }) {
  /** @param {string} id @param {string} name @param {string | undefined} one @returns {import('../public/model/herdr.js').HerdrTab} */
  const tabOf = (id, name, one) => ({ id, number: 7, label: name, status: 'idle', panes: [{ id: `${id}:p`, agent: undefined, status: 'idle', title: undefined, session: one, size: undefined, activity: undefined }] });
  const tab = tabOf('w3:t2', label, runs);
  /** @type {import('../public/model/herdr.js').HerdrWorkspace} */
  const workspace = { id: 'w3', number: 1, label: 'notebook', status: 'idle', activeTab: undefined, tabs: [tabOf('w3:t1', 'plan', undefined), tab] };
  return { workspace, tab };
}

// herdr numbers a tab nobody named by its place among its workspace's tabs, anew as it is moved: the number it was opened
// with is another
test('A tab goes by the name it was given, one nobody named by the session running in it, or by its number', () => {
  const [named, unnamed, shell, numbered] = [secondTab('🐞 hotels'), secondTab('2'), secondTab('2', { runs: undefined }), secondTab('7')];

  assert.deepEqual([named, unnamed, shell, numbered].map(({ workspace, tab }) => tabName(workspace, tab)), ['🐞 hotels', '7d4e1b20', '2', '7']);
});

for (const { label, runs = session, now } of /** @type {readonly { label: string, runs?: string, now: import('../public/model/tab-name.js').NameParts }[]} */ ([
  { label: 'release', now: { icon: undefined, hasId: false, words: 'release' } },
  { label: '🐞 7d4e1b20 slow tests', now: { icon: '🐞', hasId: true, words: 'slow tests' } },
  { label: '7d4e1b20', now: { icon: undefined, hasId: true, words: '' } },
  { label: '7d4e1b20release', now: { icon: undefined, hasId: false, words: '7d4e1b20release' } },
  { label: '2', now: { icon: undefined, hasId: false, words: '' } },
  { label: '7', now: { icon: undefined, hasId: false, words: '7' } },
])) {
  test(`The name "${label}" is typed over in its parts`, () => {
    const { workspace, tab } = secondTab(label, { runs });

    const naming = tabNaming(workspace, tab);

    assert.deepEqual([naming.id, naming.now], ['7d4e1b20', now]);
  });
}

test('A tab with no session running in it has no id to go ahead of its name', () => {
  const { workspace, tab } = secondTab('7d4e1b20 release', { runs: undefined });

  const naming = tabNaming(workspace, tab);

  assert.deepEqual([naming.id, naming.now], [undefined, { icon: undefined, hasId: false, words: '7d4e1b20 release' }]);
  assert.equal(naming.labelFor({ icon: undefined, hasId: true, words: 'release' }), 'release');
});

for (const { what, label, typed, given } of /** @type {readonly { what: string, label: string, typed: Partial<import('../public/model/tab-name.js').NameParts>, given: string | undefined }[]} */ ([
  { what: 'its icon, its id and its words, in this order', label: '2', typed: { icon: '🐞', hasId: true, words: ' release ' }, given: '🐞 7d4e1b20 release' },
  { what: 'its id alone', label: '2', typed: { hasId: true }, given: '7d4e1b20' },
  { what: 'its icon alone', label: '2', typed: { icon: '🐞' }, given: '🐞' },
  { what: 'an emoji typed ahead of its words as its icon', label: '2', typed: { hasId: true, words: ' 🚀 launch' }, given: '🚀 7d4e1b20 launch' },
  { what: 'an emoji typed ahead of its words after the icon it has', label: '🐞 release', typed: { words: '🚀 launch' }, given: '🐞 🚀 launch' },
  { what: 'its words with the id taken away', label: '7d4e1b20 release', typed: { hasId: false }, given: 'release' },
  { what: 'the name with another icon', label: '🐞 7d4e1b20 release', typed: { icon: '🧪' }, given: '🧪 7d4e1b20 release' },
  { what: 'nothing, when nothing is left of its name', label: '🐞 release', typed: { icon: undefined, words: ' ' }, given: undefined },
  { what: 'nothing, when its name is as it was', label: '🐞 7d4e1b20 release', typed: {}, given: undefined },
  { what: 'nothing, when it is only spaced otherwise', label: '🐞release', typed: { words: ' release ' }, given: undefined },
  { what: 'nothing, when more space stands between its words', label: 'two words', typed: { words: 'two   words' }, given: undefined },
  { what: 'nothing, when an emoji after its id is left there', label: '7d4e1b20 🚀 launch', typed: {}, given: undefined },
])) {
  test(`What a tab is named by its parts as typed: ${what}`, () => {
    const { workspace, tab } = secondTab(label);
    const naming = tabNaming(workspace, tab);

    assert.equal(naming.labelFor({ ...naming.now, ...typed }), given);
  });
}
