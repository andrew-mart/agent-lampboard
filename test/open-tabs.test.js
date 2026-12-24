import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endingOf, openTabGroups, parseEndings, parseMemory } from '../public/model/open-tabs.js';

// What an answer ends with tells what its tab waits for: its last paragraph in plain words — of one that asks, the
// questions alone — a code block or a table after it being no words
test('An answer is told by its last paragraph in plain words, or by the questions in it', () => {
  /** @type {readonly (readonly [string, string, string, boolean])[]} */
  const cases = [
    ['plain', 'Two tests failed.\n\nBoth are **fixed** now, see [the log](http://x.test/log) and `npm test`.', 'Both are fixed now, see the log and npm test.', false],
    ['question among sentences', 'Done.\n\nThe build is green at shop.example.com. Shall I deploy it? It takes a minute.', 'Shall I deploy it?', true],
    ['several questions', '# Report\n\n- Keep the old tabs?\n- Rename "web"?\n- The rest is ready.', 'Keep the old tabs? Rename "web"?', true],
    ['asked before the end', 'Which one?\n\nI went with the first.', 'I went with the first.', false],
    ['code last', 'Run this:\n\n```sh\ncurl "x.test/?a=1"\n\necho done?\n```\n', 'Run this:', false],
    ['table last', 'Three are left.\n\n| tab | asks? |\n|---|---|\n| web | why? |', 'Three are left.', false],
    ['link with a question mark', 'See x.test/?page=2 for the list.', 'See x.test/?page=2 for the list.', false],
    ['another script', 'Готово.\n\nУдалить старые вкладки?', 'Удалить старые вкладки?', true],
    ['no words', '```\nonly code\n```', '', false],
  ];
  for (const [name, answer, words, asks] of cases) assert.deepEqual(endingOf(answer), { words, asks }, name);
});

test('A long ending is cut at a word', () => {
  const { words } = endingOf(`${'word '.repeat(100)}end.`);
  assert.ok(words.length <= 301 && words.endsWith('word…'), words);
});

const hour = 60 * 60 * 1000;
const now = Date.parse('2026-05-20T12:00:00Z');

/**
 * A tab of one pane; its session, when an agent runs in it, named after it.
 * @param {string} id
 * @param {Partial<import('../public/model/herdr.js').HerdrPane>} pane
 * @param {Partial<import('../public/model/herdr.js').HerdrTab>} [tab]
 * @returns {import('../public/model/herdr.js').HerdrTab}
 */
const tabOf = (id, pane, tab = {}) => ({ id, number: 1, label: id, status: pane.status ?? 'idle', folder: '/srv/shop', panes: [{ id: `${id}:p`, agent: 'claude', status: 'idle', title: `${id} in the terminal`, session: `s-${id}`, size: undefined, activity: 1, ...pane }], ...tab });

/** @param {readonly import('../public/model/herdr.js').HerdrTab[]} tabs @returns {import('../public/model/herdr.js').HerdrLayout} */
const layoutOf = (tabs) => ({ herdr: true, workspaces: [{ id: 'w1', number: 1, label: 'shop', status: 'idle', activeTab: undefined, tabs }] });

/** When each session was active, in hours before now. @param {Readonly<Record<string, number>>} hoursAgo */
const activeOf = (hoursAgo) => new Map(Object.entries(hoursAgo).map(([id, hours]) => [`s-${id}`, { title: `About ${id}`, activeAt: now - hours * hour }]));

// The tabs quiet for two days come first, the quietest first — those whose agent asked something apart from the others —
// then those at work, active lately or kept to come back to, the latest first, then the terminals
test('The open tabs are told by what may be closed, what waits for an answer, and what is in use', () => {
  const layout = layoutOf([
    tabOf('fresh', {}),
    tabOf('old', { title: undefined }),
    tabOf('older', { status: 'done' }),
    tabOf('old-question', {}),
    tabOf('old-dialog', { status: 'blocked' }),
    tabOf('old-at-work', { status: 'working' }),
    tabOf('old-kept', { kept: true }),
    tabOf('never-written', { session: undefined, agent: 'codex' }),
    tabOf('terminal', { agent: undefined, session: undefined, status: 'unknown' }),
    tabOf('elsewhere', {}, { outside: true }),
  ]);
  const sessions = activeOf({ fresh: 1, old: 50, older: 400, 'old-question': 60, 'old-dialog': 70, 'old-at-work': 90, 'old-kept': 80, elsewhere: 500 });
  const endings = new Map([['s-old', { words: 'All done.', asks: false }], ['s-old-question', { words: 'Deploy it?', asks: true }], ['s-fresh', { words: 'Which one?', asks: true }]]);

  const told = openTabGroups(layout, { sessions, endings, seen: new Map(), now });

  assert.deepEqual(told.map(({ group, tabs }) => [group, tabs.map(({ tab }) => tab.id)]), [
    ['quiet', ['older', 'old']],
    ['asked', ['old-dialog', 'old-question']],
    ['inUse', ['fresh', 'old-kept', 'old-at-work', 'never-written']],
    ['shell', ['terminal']],
  ]);
  const old = told[0]?.tabs[1];
  assert.deepEqual([old?.target, old?.activeAt, old?.ending?.words], ['#/s-old', now - 50 * hour, 'All done.']);
  assert.deepEqual([told[0]?.tabs[0], old, told[3]?.tabs[0]].map((tab) => tab?.pane.title), ['older in the terminal', 'About old', undefined], "titled by the terminal, else by the session; a shell's program is no title");
});

test('Only the groups with tabs in them are told', () => {
  assert.deepEqual(openTabGroups(layoutOf([tabOf('fresh', {})]), { sessions: activeOf({ fresh: 1 }), endings: new Map(), seen: new Map(), now }).map(({ group }) => group), ['inUse']);
});

test('What the viewer tells of endings and memory is read, anything else left out', () => {
  assert.deepEqual([...parseEndings({ a: { words: 'Done.', asks: false }, b: { words: 7 }, c: null })], [['a', { words: 'Done.', asks: false }]]);
  assert.deepEqual([...parseMemory({ 'w1:t1': 1024, 'w1:t2': 'much' })], [['w1:t1', 1024]]);
  assert.deepEqual([parseEndings(undefined).size, parseMemory([]).size], [0, 0]);
});
