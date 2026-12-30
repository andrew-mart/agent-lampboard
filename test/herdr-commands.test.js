import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandNames, readCommand, readReply } from '../public/model/herdr-commands.js';

const session = '7d4e1b20-2222-4333-8444-955566667777';

/** Each command as the page asks for it, with the parts it needs. @type {Record<string, Record<string, unknown>>} */
const commands = {
  renameTab: { tab: 'w1:t2', label: '🐞 api' },
  closeTab: { tab: 'w1:t2' },
  focusTab: { tab: 'w1:t2' },
  moveTab: { tab: 'w1:t2', place: 0 },
  moveTabToWorkspace: { tab: 'w1:t2', workspace: 'w3D' },
  setTabLamps: { tab: 'w1:t2', lamps: 'off' },
  createTab: { tab: 'w1:t2', start: 'claude-gpt' },
  duplicateTab: { tab: 'w1:t2' },
  continueTab: { tab: 'w1:t2' },
  runTabAction: { tab: 'w1:t2', plugin: 'tab-tools', action: 'sort' },
  createWorkspace: { label: 'notes', folder: '~/notes', start: 'shell', create: false },
  renameWorkspace: { workspace: 'w1', label: 'shop' },
  setWorkspaceIcon: { workspace: 'w1', icon: 'lucide:wallet@green' },
  closeWorkspace: { workspace: 'w1' },
  moveWorkspace: { workspace: 'w1', place: 2 },
  hideWorkspace: { workspace: 'w1' },
  showWorkspace: { workspace: 'w1' },
  groupWorkspace: { workspace: 'w1', group: 'Work' },
  renameGroup: { group: 'Work', name: 'Office' },
  moveGroup: { group: 'Office', before: 'Home' },
  hidePane: { pane: 'w3D:pK' },
  showHiddenPanes: {},
  restartSession: { session, variables: 'given', launcher: 'as-it-ran' },
  exitSession: { session },
  reopenSession: { session },
};
/** What a command that is told no more than that is taken to ask for. @type {Record<string, Record<string, unknown>>} */
const unlessTold = {
  createTab: { label: undefined, folder: undefined },
  restartSession: { compactAt: undefined },
};

test('Every command there is is read, with what goes with it', () => {
  const read = Object.entries(commands).map(([name, told]) => readCommand(name, told));

  assert.deepEqual(read, Object.entries(commands).map(([name, told]) => ({ name, parts: { ...told, ...unlessTold[name] } })));
  assert.deepEqual(Object.keys(commands).toSorted(), commandNames.toSorted());
});

test('A command is refused when any part it needs is left out', () => {
  for (const [name, told] of Object.entries(commands)) {
    for (const part of Object.keys(told)) assert.deepEqual(readCommand(name, { ...told, [part]: undefined }), { refusal: `Bad ${part}` }, `${name} without its ${part}`);
  }
});

test('Asked for with nothing that can be read, a command is refused, but for one that needs nothing', () => {
  const told = [undefined, null, 'w1:t2', ['w1:t2']];

  assert.deepEqual(told.map((one) => readCommand('closeTab', one)), told.map(() => ({ refusal: 'Bad tab' })));
  assert.deepEqual(told.map((one) => readCommand('showHiddenPanes', one)), told.map(() => ({ name: 'showHiddenPanes', parts: {} })));
});

test('What is no command is none, whatever a plain object has by that name', () => {
  assert.deepEqual(['', 'rename', 'renametab', 'constructor', '__proto__', 'toString'].map((name) => readCommand(name, { tab: 'w1:t2', label: 'api' })), Array(6).fill(undefined));
});

/** What a part of a command is read as, by what is told in its place. @param {string} name @param {string} part @param {readonly unknown[]} told */
const readAs = (name, part, told) =>
  told.map((one) => {
    const asked = readCommand(name, { ...commands[name], [part]: one });
    if (asked === undefined || !('parts' in asked)) return asked;
    return Reflect.get(asked.parts, part);
  });

/** What stands for a part of any kind and is none. */
const strange = [undefined, null, true, {}, ['w1'], ''];

/** The ids that commands take, by the names of the parts, and what is none of that kind. */
const ids = {
  tab: { read: ['w1:t2', 'w3D:tK', 'x'.repeat(40)], refused: ['../w1 t1', 'w1.t1', 'w1:t1\n', 'x'.repeat(41), 7] },
  pane: { read: ['w1:p2', 'w3D:pK'], refused: ['../x', 'w1:p2; ls', 'x'.repeat(41)] },
  workspace: { read: ['w1', 'w3D', 'x'.repeat(40)], refused: ['w1:t1', 'w1:p1', '../w1 x', 'w1\n', 'x'.repeat(41)] },
  session: { read: [session, session.toUpperCase()], refused: ['$(reboot)', `${session}; ls`, session.slice(1), `${session}\n`] },
};
for (const [part, { read, refused }] of Object.entries(ids)) {
  for (const name of Object.keys(commands).filter((one) => part in (commands[one] ?? {}))) {
    test(`${name} takes the id of a ${part} for one, and nothing else`, () => {
      const refusal = `Bad ${part}`;

      assert.deepEqual(readAs(name, part, read), read);
      assert.deepEqual(readAs(name, part, [...strange, ...refused]), Array(strange.length + refused.length).fill({ refusal }));
    });
  }
}

for (const { what, of: [name, part], read, refused } of /** @type {readonly { what: string, of: [string, string], read: readonly unknown[], refused: readonly unknown[] }[]} */ ([
  { what: 'A place', of: ['moveTab', 'place'], read: [0, 12], refused: [-1, 1.5, '2', 2 ** 53, Number.NaN] },
  { what: 'A place among the workspaces', of: ['moveWorkspace', 'place'], read: [0, 12], refused: [-1, 1.5, '2'] },
  { what: 'What the lamps are to be', of: ['setTabLamps', 'lamps'], read: ['on', 'off'], refused: ['dim', 'ON'] },
  { what: 'What a tab starts with', of: ['createTab', 'start'], read: ['shell', 'claude', 'claude-gpt', 'codex', 'agy'], refused: ['rm -rf', 'Claude'] },
  { what: 'The variables of a restart', of: ['restartSession', 'variables'], read: ['none', 'given'], refused: ['all'] },
  { what: 'The launcher of a restart', of: ['restartSession', 'launcher'], read: ['as-it-ran', 'claude', 'claude-gpt'], refused: ['rm -rf'] },
  { what: 'What a workspace starts with', of: ['createWorkspace', 'start'], read: ['shell', 'claude', 'claude-gpt', 'codex', 'agy'], refused: ['rm -rf'] },
]))
  test(`${what} is taken for what it is, and nothing else for it`, () => {
    const refusal = `Bad ${part}`;

    assert.deepEqual(readAs(name, part, read), read);
    assert.deepEqual(readAs(name, part, [...strange, ...refused]), Array(strange.length + refused.length).fill({ refusal }));
  });

test('A name may be anything written, a group’s no longer than sixty characters', () => {
  const [longest, longer] = ['x'.repeat(60), 'x'.repeat(61)];

  assert.deepEqual(readAs('renameTab', 'label', ['', ' a\nb ', longer, 7, null]), ['', ' a\nb ', longer, { refusal: 'Bad label' }, { refusal: 'Bad label' }]);
  for (const [name, part] of [['renameGroup', 'group'], ['renameGroup', 'name'], ['moveGroup', 'group'], ['moveGroup', 'before'], ['groupWorkspace', 'group']]) {
    const refusal = `Bad ${part}`;
    assert.deepEqual(readAs(name ?? '', part ?? '', ['', 'a\nb', longest, longer, 7]), ['', 'a\nb', longest, { refusal }, { refusal }], `${name}: ${part}`);
  }
});

test('Of no group, after them all, no icon picked: null tells it, and what is left out does not', () => {
  assert.deepEqual(
    [readAs('groupWorkspace', 'group', [null, undefined]), readAs('moveGroup', 'before', [null, undefined]), readAs('setWorkspaceIcon', 'icon', [null, undefined])],
    [[null, { refusal: 'Bad group' }], [null, { refusal: 'Bad before' }], [null, { refusal: 'Bad icon' }]],
  );
});

test('An icon is read as it is kept: an emoji, or one of Lucide’s with a colour there is', () => {
  const refusal = 'Bad icon';

  assert.deepEqual(readAs('setWorkspaceIcon', 'icon', ['🐞', 'lucide:wallet@green', 'lucide:wallet@mauve', 'lucide:../x', 'shop', 7]), ['🐞', 'lucide:wallet@green', 'lucide:wallet', { refusal }, { refusal }, { refusal }]);
});

test('A new tab may do without a name and a folder of its own; one that cannot be read is refused all the same', () => {
  for (const part of ['label', 'folder']) {
    const refusal = `Bad ${part}`;
    assert.deepEqual(readAs('createTab', part, ['~/shop', '', undefined, 7, null]), ['~/shop', '', undefined, { refusal }, { refusal }]);
  }
});

test('Whether the folder of a new workspace is made is told outright', () => {
  const refusal = 'Bad create';

  assert.deepEqual(readAs('createWorkspace', 'create', [true, false, undefined, 'yes', 1]), [true, false, { refusal }, { refusal }, { refusal }]);
});

// It is typed into a shell ahead of agy
test('A threshold to compact at is a threshold, null for agy’s own, or left out as it was', () => {
  const refusal = 'Bad compactAt';

  assert.deepEqual(readAs('restartSession', 'compactAt', [' 800k ', null, undefined, '800K; rm -rf ~', '', 7]), ['800K', null, undefined, { refusal }, { refusal }, { refusal }]);
});

const failed = { ok: false, error: 'failed' };
/** Nothing is heard of a command: the viewer is out of reach, or something in front of it answers in its place. */
const [unheardOf, noAnswer] = [[undefined, 'Log in', null, {}], { ok: false, error: 'no-answer' }];
/** What each command is told by any reply but its own. @param {import('../public/model/herdr-commands.js').CommandName} name */
const toldByOthers = (name) => [{ ok: false, error: 'boom', target: '#/pane/w2:p9' }, ...unheardOf].map((json) => readReply(name, json));
/** The viewer alone says that a command was not done. */
const notDoneOrUnheardOf = [failed, ...unheardOf.map(() => noAnswer)];

test('A command is done or not, a name left blank told apart; one that nothing is heard of may be done', () => {
  const told = [{ ok: true }, { ok: false, error: 'empty' }];

  assert.deepEqual([...told, { ok: true, more: 'x' }].map((json) => readReply('renameTab', json)), [...told, { ok: true }]);
  assert.deepEqual(toldByOthers('renameTab'), notDoneOrUnheardOf);
});

test('What a plugin did on a tab is done, or not for a reason that the plugin tells', () => {
  const told = [{ ok: true }, { ok: false, error: 'failed', why: 'It has one pane' }];

  assert.deepEqual([...told, { ok: false, error: 'failed', why: 7 }].map((json) => readReply('runTabAction', json)), [...told, failed]);
  assert.deepEqual(toldByOthers('runTabAction'), notDoneOrUnheardOf);
});

for (const name of /** @type {const} */ (['createTab', 'duplicateTab', 'reopenSession']))
  test(`${name} replies with the address of the tab, or that its folder is not there; without an address the tab may be open`, () => {
    const told = [{ ok: true, target: '#/pane/w2:p9' }, { ok: false, error: 'no-folder' }];

    assert.deepEqual([...told, { ok: true, target: 7 }].map((json) => readReply(name, json)), [...told, noAnswer]);
    assert.deepEqual(toldByOthers(name), notDoneOrUnheardOf);
  });

test('createWorkspace replies with the address of the workspace, or why it was not opened', () => {
  const told = [{ ok: true, target: '#/pane/w5:p1' }, { ok: false, error: 'no-folder' }, { ok: false, error: 'not-created' }, { ok: false, error: 'empty' }];

  assert.deepEqual(told.map((json) => readReply('createWorkspace', json)), told);
  assert.deepEqual(toldByOthers('createWorkspace'), notDoneOrUnheardOf);
});

test('moveTabToWorkspace replies with the new ids of its panes, one told without them left out', () => {
  const moved = { from: 'w2:p1', to: 'w3:p4' };

  assert.deepEqual(readReply('moveTabToWorkspace', { ok: true, panes: [moved, { from: 'w2:p2' }, 'w2:p3', { from: 1, to: 'w3:p5' }] }), { ok: true, panes: [moved] });
  assert.deepEqual(toldByOthers('moveTabToWorkspace'), notDoneOrUnheardOf);
});
