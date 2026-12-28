import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandNames, readCommand, readReply } from '../public/model/herdr-commands.js';

const session = '7d4e1b20-2222-4333-8444-955566667777';

/** Each command as the page asks for it, and what is said when a part it needs is left out. @type {Record<string, [told: Record<string, unknown>, refusal?: string]>} */
const commands = {
  renameTab: [{ tab: 'w1:t2', label: '🐞 api' }, 'Bad tab name'],
  closeTab: [{ tab: 'w1:t2' }, 'Bad tab'],
  focusTab: [{ tab: 'w1:t2' }, 'Bad tab'],
  moveTab: [{ tab: 'w1:t2', place: 0 }, 'Bad tab place'],
  moveTabToWorkspace: [{ tab: 'w1:t2', workspace: 'w3D' }, 'Bad tab or workspace'],
  setTabLamps: [{ tab: 'w1:t2', lamps: 'off' }, 'Bad tab lamps'],
  createTab: [{ tab: 'w1:t2', start: 'claude-gpt' }, 'Bad new tab'],
  duplicateTab: [{ tab: 'w1:t2' }, 'Bad tab'],
  continueTab: [{ tab: 'w1:t2' }, 'Bad tab'],
  createWorkspace: [{ label: 'notes', folder: '~/notes', start: 'shell' }, 'Bad new workspace'],
  renameWorkspace: [{ workspace: 'w1', label: 'shop' }, 'Bad workspace name'],
  setWorkspaceIcon: [{ workspace: 'w1', icon: 'lucide:wallet@green' }, 'Bad workspace icon'],
  closeWorkspace: [{ workspace: 'w1' }, 'Bad workspace'],
  moveWorkspace: [{ workspace: 'w1', place: 2 }, 'Bad workspace place'],
  hideWorkspace: [{ workspace: 'w1' }, 'Bad workspace'],
  showWorkspace: [{ workspace: 'w1' }, 'Bad workspace'],
  groupWorkspace: [{ workspace: 'w1', group: 'Work' }, 'Bad workspace group'],
  renameGroup: [{ group: 'Work', name: 'Office' }, 'Bad group name'],
  moveGroup: [{ group: 'Office', before: 'Home' }, 'Bad group place'],
  hidePane: [{ pane: 'w3D:pK' }, 'Bad pane'],
  showHiddenPanes: [{}],
  restartSession: [{ session }, 'Bad session id'],
  exitSession: [{ session }, 'Bad session id'],
  reopenSession: [{ session }, 'Bad session id'],
};
/** What a command that is told no more than that is taken to ask for. @type {Record<string, Record<string, unknown>>} */
const unlessTold = {
  createTab: { label: undefined, folder: undefined },
  createWorkspace: { create: false },
  restartSession: { variables: 'given', launcher: 'as-it-ran', compactAt: undefined },
};

test('Every command there is is read, with what goes with it', () => {
  const read = Object.entries(commands).map(([name, [told]]) => readCommand(name, told));

  assert.deepEqual(read, Object.entries(commands).map(([name, [told]]) => ({ name, parts: { ...told, ...unlessTold[name] } })));
  assert.deepEqual(Object.keys(commands).toSorted(), commandNames.toSorted());
});

test('A command is refused when any part it needs is left out', () => {
  for (const [name, [told, refusal]] of Object.entries(commands)) {
    for (const part of Object.keys(told)) assert.deepEqual(readCommand(name, { ...told, [part]: undefined }), { refusal }, `${name} without its ${part}`);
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
    const asked = readCommand(name, { ...commands[name]?.[0], [part]: one });
    if (asked === undefined || !('parts' in asked)) return asked;
    return Reflect.get(asked.parts, part);
  });

/** What stands for a part of any kind and is none. */
const strange = [undefined, null, true, {}, ['w1'], ''];

for (const { what, of: [name, part], read, refused } of /** @type {readonly { what: string, of: [string, string], read: readonly unknown[], refused: readonly unknown[] }[]} */ ([
  { what: 'A tab', of: ['closeTab', 'tab'], read: ['w1:t2', 'w3D:tK', 'x'.repeat(40)], refused: ['../w1 t1', 'w1.t1', 'w1:t1\n', 'x'.repeat(41), 7] },
  { what: 'A pane', of: ['hidePane', 'pane'], read: ['w1:p2'], refused: ['../x', 'x'.repeat(41)] },
  { what: 'A workspace', of: ['closeWorkspace', 'workspace'], read: ['w1', 'w3D'], refused: ['../w1 x', 'x'.repeat(41)] },
  { what: 'The workspace a tab goes to', of: ['moveTabToWorkspace', 'workspace'], read: ['w1', 'w3D', 'x'.repeat(40)], refused: ['w3:t1', '../x', 'x'.repeat(41)] },
  { what: 'A session', of: ['exitSession', 'session'], read: [session, session.toUpperCase()], refused: ['$(reboot)', `${session}; ls`, session.slice(1), `${session}\n`] },
  { what: 'A place', of: ['moveTab', 'place'], read: [0, 12], refused: [-1, 1.5, '2', 2 ** 53, Number.NaN] },
  { what: 'A place among the workspaces', of: ['moveWorkspace', 'place'], read: [0, 12], refused: [-1, 1.5, '2'] },
  { what: 'What the lamps are to be', of: ['setTabLamps', 'lamps'], read: ['on', 'off'], refused: ['dim', 'ON'] },
  { what: 'What a tab starts with', of: ['createTab', 'start'], read: ['shell', 'claude', 'claude-gpt', 'codex', 'agy'], refused: ['rm -rf', 'Claude'] },
  { what: 'What a workspace starts with', of: ['createWorkspace', 'start'], read: ['shell', 'claude', 'claude-gpt', 'codex', 'agy'], refused: ['rm -rf'] },
]))
  test(`${what} is taken for what it is, and nothing else for it`, () => {
    const refusal = commands[name]?.[1];

    assert.deepEqual(readAs(name, part, read), read);
    assert.deepEqual(readAs(name, part, [...strange, ...refused]), Array(strange.length + refused.length).fill({ refusal }));
  });

test('A name may be anything written, a group’s no longer than sixty characters', () => {
  const [longest, longer] = ['x'.repeat(60), 'x'.repeat(61)];

  assert.deepEqual(readAs('renameTab', 'label', ['', ' a\nb ', longer, 7, null]), ['', ' a\nb ', longer, { refusal: 'Bad tab name' }, { refusal: 'Bad tab name' }]);
  for (const [name, part] of [['renameGroup', 'group'], ['renameGroup', 'name'], ['moveGroup', 'group'], ['moveGroup', 'before'], ['groupWorkspace', 'group']]) {
    const refusal = commands[name ?? '']?.[1];
    assert.deepEqual(readAs(name ?? '', part ?? '', ['', 'a\nb', longest, longer, 7]), ['', 'a\nb', longest, { refusal }, { refusal }], `${name}: ${part}`);
  }
});

test('Of no group, after them all, no icon picked: null tells it, and what is left out does not', () => {
  assert.deepEqual(
    [readAs('groupWorkspace', 'group', [null, undefined]), readAs('moveGroup', 'before', [null, undefined]), readAs('setWorkspaceIcon', 'icon', [null, undefined])],
    [[null, { refusal: 'Bad workspace group' }], [null, { refusal: 'Bad group place' }], [null, { refusal: 'Bad workspace icon' }]],
  );
});

test('An icon is read as it is kept: an emoji, or one of Lucide’s with a colour there is', () => {
  const refusal = 'Bad workspace icon';

  assert.deepEqual(readAs('setWorkspaceIcon', 'icon', ['🐞', 'lucide:wallet@green', 'lucide:wallet@mauve', 'lucide:../x', 'shop', 7]), ['🐞', 'lucide:wallet@green', 'lucide:wallet', { refusal }, { refusal }, { refusal }]);
});

test('What a command may do without is as if left out when it cannot be read', () => {
  assert.deepEqual(readAs('createTab', 'label', ['tests', 7, null]), ['tests', undefined, undefined]);
  assert.deepEqual(readAs('createTab', 'folder', ['~/shop', 7, null]), ['~/shop', undefined, undefined]);
  assert.deepEqual(readAs('createWorkspace', 'create', [true, false, 'yes', 1]), [true, false, false, false]);
  assert.deepEqual(readAs('restartSession', 'variables', ['none', 'given', 'all']), ['none', 'given', 'given']);
  assert.deepEqual(readAs('restartSession', 'launcher', ['claude', 'claude-gpt', 'rm -rf']), ['claude', 'claude-gpt', 'as-it-ran']);
});

// It is typed into a shell ahead of agy
test('A threshold to compact at is a threshold, null for agy’s own, or left out as it was', () => {
  const refusal = 'Bad threshold to compact at';

  assert.deepEqual(readAs('restartSession', 'compactAt', [' 800k ', null, undefined, '800K; rm -rf ~', '', 7]), ['800K', null, undefined, { refusal }, { refusal }, { refusal }]);
});

// The viewer may be out of reach, or something in front of it answer in its place
const noReply = [{ ok: true, more: 'x' }, undefined, 'Log in', null, { ok: false, error: 'boom', target: '#/pane/w2:p9' }];

test('A command is done or not, a name left blank told apart; any other reply is one not done', () => {
  const failed = { ok: false, error: 'failed' };

  assert.deepEqual([{ ok: true }, { ok: false, error: 'empty' }, ...noReply].map((json) => readReply('renameTab', json)), [{ ok: true }, { ok: false, error: 'empty' }, { ok: true }, failed, failed, failed, failed]);
});

for (const name of /** @type {const} */ (['createTab', 'duplicateTab', 'reopenSession']))
  test(`${name} replies with the address of the tab, or that its folder is not there; any other reply is a tab not opened`, () => {
    const [opened, noFolder, failed] = [{ ok: true, target: '#/pane/w2:p9' }, { ok: false, error: 'no-folder' }, { ok: false, error: 'failed' }];

    assert.deepEqual([opened, noFolder, { ok: true, target: 7 }, ...noReply].map((json) => readReply(name, json)), [opened, noFolder, ...Array(6).fill(failed)]);
  });

test('createWorkspace replies with the address of the workspace, or why it was not opened', () => {
  const told = [{ ok: true, target: '#/pane/w5:p1' }, { ok: false, error: 'no-folder' }, { ok: false, error: 'not-created' }, { ok: false, error: 'empty' }];

  assert.deepEqual([...told, ...noReply].map((json) => readReply('createWorkspace', json)), [...told, ...Array(5).fill({ ok: false, error: 'failed' })]);
});

test('moveTabToWorkspace replies with the new ids of its panes, one told without them left out', () => {
  const [moved, failed] = [{ from: 'w2:p1', to: 'w3:p4' }, { ok: false, error: 'failed' }];

  assert.deepEqual(readReply('moveTabToWorkspace', { ok: true, panes: [moved, { from: 'w2:p2' }, 'w2:p3', { from: 1, to: 'w3:p5' }] }), { ok: true, panes: [moved] });
  assert.deepEqual(noReply.map((json) => readReply('moveTabToWorkspace', json)), Array(5).fill(failed));
});
