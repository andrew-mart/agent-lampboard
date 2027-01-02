import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { commandsAddress } from '../public/model/herdr-commands.js';
import { isRecord } from '../public/model/narrow.js';
import { opensAt } from '../test-support/clock.js';
import { createMemoryViewer, prompt, session } from '../test-support/memory-viewer.js';
import { askedBy, startRealViewer } from '../test-support/real-viewer.js';
import { checkout, icons } from '../test-support/sessions.js';

// The viewer in memory that the page is tested with answers as the server does: the same questions are put to both, over
// the same sessions, files, desks and tabs of herdr. A page tested against an answer the server does not give is tested
// for nothing

/** A session with no tab of its own in herdr, in the folder of one that has. */
const older = session({ title: 'Fix the old test', cwd: '/home/ann/shop', minutesAgo: 900, said: [prompt('Fix it')] });
const herdr = { shop: { tests: { session: checkout }, server: {} }, site: { icons: { session: icons, status: /** @type {const} */ ('done') } } };
/** One in the folder of a desk whose file is broken. */
const parts = session({ title: 'Count the parts', cwd: '/home/ann/parts', minutesAgo: 950, said: [prompt('Count them')] });
const release = { name: 'Release', folder: '/home/ann/shop', notes: ['Ask Ben', 'Freeze on Friday'], pins: ['/home/ann/shop/CHANGELOG.md'] };
const ideas = { name: 'Ideas', folder: '/home/ann', notes: ['A dark theme'] };
const broken = { name: 'Parts', folder: '/home/ann/parts', isBroken: true };
const files = { '/home/ann/shop/CHANGELOG.md': 'Faster checkout.\nCheckout tests.\n', '/home/ann/shop/src/clock.ts': 'export {};\n' };
const knows = { sessions: [checkout, icons, older, parts], herdr, desks: [release, ideas, broken], files };

/** A session its agent runs in herdr, and one that runs nowhere. */
const [there, nowhere] = [{ session: checkout.id }, { session: older.id }];
const todo = { path: '/home/ann/shop/todo.md', at: '2026-11-10T12:00:00.000Z' };
/**
 * What either is asked, in order: one asked after a change is asked of what is so by then. Those the server cannot read,
 * or refuses, are among them. changeId: the id that a change is told under.
 * @type {[request: string, told?: Readonly<Record<string, unknown>>, changeId?: string][]}
 */
const questions = [
  // what the page asks for as it opens
  ['GET /api/sessions', { since: '' }],
  // since a version that another run of the viewer told
  ['GET /api/sessions', { since: '9999999999999', run: 'before' }],
  ['GET /api/herdr'],
  ['GET /api/workspaces'],
  ['GET /api/history'],
  ['GET /api/seen'],
  ['GET /api/kept'],
  ['GET /api/machine'],
  ['GET /api/computers'],
  ['GET /api/system'],
  ['GET /api/usage'],
  ['GET /api/usage/codex'],
  ['GET /api/usage/agy'],
  // the answers seen, the agents kept lit
  ['POST /api/seen', { pane: 'w2:p1', count: 2 }],
  ['POST /api/seen', { pane: 'w2:p1' }],
  ['GET /api/seen'],
  ['POST /api/kept', { pane: 'w2:p1', count: 2 }],
  ['GET /api/kept'],
  ['POST /api/kept', { pane: 'w2:p1' }],
  ['POST /api/kept', { pane: 'w2:p1', count: null }],
  ['GET /api/kept'],
  // when the tabs were opened last
  ['GET /api/last-opened'],
  ['POST /api/last-opened', { tab: 'w1:t2', at: opensAt }],
  ['POST /api/last-opened', { tab: 'w1:t2', at: opensAt - 60_000 }],
  ['POST /api/last-opened', { tab: 'w1:t2' }],
  ['GET /api/last-opened'],
  // the short names of the sessions, which neither makes up
  ['GET /api/session-names'],
  ['POST /api/session-names/another', there],
  ['POST /api/session-names/another'],
  // what stands around a session
  ['GET /api/live', there],
  ['GET /api/live', nowhere],
  ['GET /api/live'],
  ['GET /api/tasks', there],
  ['GET /api/tasks/output', { ...there, task: 'none' }],
  ['GET /api/subagents', there],
  // none left out: the ids of messages are each viewer's own
  ['GET /api/prompts', { ...there, first: '0' }],
  ['GET /api/prompts', there],
  ['GET /api/agy-compact', there],
  // its harness, of which nothing is set up
  ['GET /api/harness', there],
  ['GET /api/harness', nowhere],
  ['GET /api/harness'],
  ['GET /api/harness/text', { ...there, line: 9_000_000, part: 0 }],
  ['GET /api/harness/text', { ...there, line: 'first', part: 0 }],
  ['POST /api/harness/switch', { ...there, of: 'hook', key: 'hook:Stop:none', isOn: false }],
  ['GET /api/branch', there],
  ['GET /api/branch', { pane: 'w1:p2' }],
  ['GET /api/branch'],
  ['GET /api/branch', { folder: '/home/ann/none' }],
  ['GET /api/work-trees', there],
  ['GET /api/work-trees', { pane: 'w1:p2' }],
  ['GET /api/work-trees'],
  ['GET /api/changes', { ...there, mode: 'own' }],
  ['GET /api/changes', { folder: '/home/ann/none', mode: 'own' }],
  ['GET /api/changes', { ...there, mode: 'any' }],
  ['GET /api/changes/versions', { ...there, mode: 'own', path: 'a.md', from: 'a'.repeat(40), to: 'b'.repeat(40) }],
  ['GET /api/changes/versions', { ...there, path: 'a.md' }],
  ['GET /api/changes/blame', { ...there, path: 'a.md' }],
  ['GET /api/changes/blame', { ...there, commit: 'a'.repeat(40) }],
  ['GET /api/changes/commit', { ...there, path: 'a.md', commit: 'a'.repeat(40) }],
  ['GET /api/changes/commit', { ...there, path: 'a.md' }],
  ['POST /api/changes/viewed', { marks: ['m'.repeat(22)], viewed: true }],
  ['POST /api/changes/viewed', { marks: 'all', viewed: true }],
  ['POST /api/changes/parent', { ...there, branch: 'feat', parent: 'main' }],
  ['POST /api/changes/parent', { folder: '/home/ann/none', branch: 'feat' }],
  ['POST /api/changes/parent', there],
  // of an older page
  ['GET /api/changes', there],
  ['GET /api/changes/file', { ...there, base: 'a'.repeat(40), path: 'a.md', status: 'added' }],
  ['GET /api/changes/file', { ...there, path: 'a.md', status: 'added' }],
  ['GET /api/phrases'],
  ['GET /api/codex/models'],
  ['GET /api/agy/models'],
  // what new sessions start with
  ['GET /api/start-choices'],
  ['POST /api/start-choices', { agent: 'claude', choice: { model: 'opus', effort: 'high' } }],
  ['POST /api/start-choices', { agent: 'codex', choice: { model: 'gpt test' } }],
  ['POST /api/start-choices', { agent: 'shell', choice: null }],
  ['POST /api/start-choices', { agent: 'codex' }],
  ['GET /api/start-choices'],
  ['POST /api/start-choices', { agent: 'claude', choice: null }],
  ['GET /api/start-choices'],
  ['GET /api/tabs/endings'],
  ['GET /api/tabs/memory'],
  ['GET /api/system/processes', { by: 'cpu' }],
  ['GET /api/system/processes'],
  ['POST /api/diagnostics', { seconds: 15 }],
  ['POST /api/send', { ...nowhere, text: 'Go on' }],
  // taken back, it is not typed though it is told once more
  ['POST /api/send', { ...nowhere, text: 'Go on', id: 'p1', refusalStands: true }],
  ['POST /api/send', { ...nowhere, text: 'Go on', id: 'p1' }],
  // an id is of its session alone
  ['POST /api/send', { session: '3f2c9a50-1111-4222-8333-944455556666', text: 'Go on', id: 'p1' }],
  ['POST /api/send/back', { ...nowhere, id: 'p2' }],
  ['POST /api/send', { ...nowhere, text: 'Go on', id: 'p2' }],
  ['POST /api/send/back', nowhere],
  ['POST /api/interrupt', nowhere],
  ['POST /api/queue/back', nowhere],
  ['POST /api/btw', { ...nowhere, question: 'Which one?' }],
  ['POST /api/dialog', { ...there, dialog: 'of a question', pressed: { option: 0 }, words: '' }],
  ['POST /api/dialog', { ...nowhere, dialog: 'of a question', pressed: { option: 0 }, words: '' }],
  ['POST /api/dialog', there],
  ['POST /api/side/archive', nowhere],
  ['POST /api/pane/input', { pane: 'w1:p2', data: 'x' }],
  ['POST /api/pane/input', { pane: 'w1:p2' }],
  ['POST /api/rewind', { ...there, prompt: 'none of it', action: 'both' }],
  ['POST /api/rewind', { ...there, prompt: 'none of it' }],
  // the lists kept of a session
  ['POST /api/bookmarks', { ...there, change: { action: 'add', bookmark: { id: 'u1', kind: 'prompt', label: 'Why' } } }],
  ['POST /api/bookmarks', { ...there, change: { action: 'add' } }],
  ['GET /api/bookmarks', there],
  ['POST /api/later', { ...there, change: { action: 'add', prompt: { id: 'p1', text: 'Then commit', at: todo.at } } }],
  ['GET /api/later', there],
  // the desks
  ['GET /api/desk', there],
  ['GET /api/desk', { session: icons.id }],
  ['GET /api/notes', { ...there, with: 'desk' }],
  ['GET /api/pins', there],
  ['GET /api/notes/history', there],
  ['POST /api/notes', { ...there, change: { action: 'remove', id: 'Release-1' } }],
  ['POST /api/notes', { ...there, change: { action: 'burn' } }],
  ['GET /api/notes/history', there],
  ['POST /api/notes/move', { ...there, id: 'Release-0', to: '/home/ann/.desks/Ideas.json' }],
  // told again, its answer lost
  ['POST /api/notes/move', { ...there, id: 'Release-0', to: '/home/ann/.desks/Ideas.json' }],
  ['POST /api/notes/move', { ...there, id: 'Release-0', to: '/home/ann/.desks/None.json' }],
  // back again, with other words in it, it goes to the desk that has it
  ['POST /api/notes', { ...there, change: { action: 'add', note: { id: 'Release-0', text: 'Ask Ben again', at: todo.at, shown: 'panel' } } }],
  ['POST /api/notes/move', { ...there, id: 'Release-0', to: '/home/ann/.desks/Ideas.json' }],
  ['POST /api/file/create', { path: todo.path, content: 'Write tests', replace: false }],
  ['POST /api/file/create', { path: todo.path, content: 'Write tests', replace: false }],
  ['POST /api/file/create', { path: todo.path, content: 'Write more tests', replace: true }],
  ['POST /api/file/create', { path: todo.path, content: 'Write tests' }],
  ['POST /api/file/create', { path: '/home/ann/none/todo.md', content: '', replace: false }],
  ['POST /api/pins', { ...there, scope: 'session', change: { action: 'add', pin: todo } }],
  ['POST /api/pins', { ...there, scope: 'folder', change: { action: 'add', pin: { ...todo, path: '/home/ann/shop/src' } } }],
  ['POST /api/pins', { ...there, scope: 'folder', change: { action: 'add', pin: { ...todo, path: '/home/ann/none' } } }],
  ['POST /api/pins', { ...there, scope: 'folder', change: { action: 'add', pin: { ...todo, path: 'todo.md' } } }],
  ['POST /api/pins', { ...there, change: { action: 'add', pin: todo } }],
  // by paths from the home folder
  ['POST /api/pins', { ...there, scope: 'session', change: { action: 'add', pin: { ...todo, path: '~/shop/CHANGELOG.md' } } }],
  ['POST /api/pins', { ...there, scope: 'session', change: { action: 'add', pin: { ...todo, path: '~/none' } } }],
  ['POST /api/pins', { ...there, scope: 'folder', change: { action: 'remove', path: '~/shop/CHANGELOG.md' } }],
  ['GET /api/pins', { session: older.id }],
  ['POST /api/desk', { ...there, action: 'choose', path: '/home/ann/.desks/Ideas.json' }],
  ['GET /api/notes', { ...there, with: 'desk' }],
  // of the desk that it has left
  ['POST /api/notes?with=desk', { ...there, desk: '/home/ann/shop/.desks/Release.json', change: { action: 'name', id: 'Release-0', name: 'Ben' } }],
  ['GET /api/notes/history', { ...there, desk: '/home/ann/shop/.desks/Release.json' }],
  ['POST /api/pins', { ...there, scope: 'folder', desk: '/home/ann/shop/.desks/Release.json', change: { action: 'remove', path: '/home/ann/shop/src' } }],
  ['POST /api/desk', { ...there, action: 'choose', path: '/home/ann/.desks/None.json' }],
  ['POST /api/desk', { ...there, action: 'create', name: 'New one' }],
  ['POST /api/desk', there],
  // moved, and known by where it was
  ['POST /api/desk', { ...there, action: 'move', folder: '/home/ann/none' }],
  ['POST /api/desk', { ...there, action: 'move', folder: todo.path }],
  ['POST /api/desk', { ...there, action: 'move', folder: 'site' }],
  ['POST /api/desk', { ...there, action: 'move', path: '/home/ann/.desks/None.json', folder: '~/site' }],
  ['POST /api/desk', { ...there, action: 'move', path: '/home/ann/shop/.desks/New one.json', folder: '~/site' }],
  ['POST /api/desk', { ...there, action: 'move', path: '/home/ann/shop/.desks/New one.json', folder: '/home/ann/site' }],
  ['GET /api/notes', { ...there, with: 'desk' }],
  ['POST /api/notes?with=desk', { ...there, desk: '/home/ann/shop/.desks/New one.json', change: { action: 'add', note: { id: 'n0', text: 'Ship it', at: todo.at, shown: 'panel' } } }],
  // told again under its id, a change is not made again
  ['POST /api/notes?with=desk', { ...there, change: { action: 'name', id: 'n0', name: 'Ship' } }, 'c1'],
  ['POST /api/notes?with=desk', { ...there, change: { action: 'name', id: 'n0', name: 'Shipped' } }, 'c2'],
  ['POST /api/notes?with=desk', { ...there, change: { action: 'name', id: 'n0', name: 'Ship' } }, 'c1'],
  // a desk whose file is broken
  ['GET /api/desk', { session: parts.id }],
  ['GET /api/notes', { session: parts.id }],
  ['GET /api/notes', { session: parts.id, with: 'desk' }],
  ['GET /api/notes/history', { session: parts.id }],
  ['GET /api/pins', { session: parts.id }],
  ['POST /api/notes', { session: parts.id, change: { action: 'remove', id: 'Parts-1' } }],
  ['POST /api/pins', { session: parts.id, scope: 'folder', change: { action: 'remove', path: todo.path } }],
  ['POST /api/pins', { session: parts.id, scope: 'session', change: { action: 'remove', path: todo.path } }],
  ['POST /api/notes/move', { session: parts.id, id: 'Parts-1', to: '/home/ann/.desks/Ideas.json' }],
  ['POST /api/desk', { session: parts.id, action: 'move', folder: '/home/ann/site' }],
  // what is done at another desk, and for the session alone, is done
  ['POST /api/notes?with=desk', { session: parts.id, desk: '/home/ann/.desks/Ideas.json', change: { action: 'name', id: 'Ideas-0', name: 'Dark' } }],
  ['POST /api/pins', { session: parts.id, scope: 'folder', desk: '/home/ann/.desks/Ideas.json', change: { action: 'add', pin: todo } }],
  ['GET /api/notes/history', { session: parts.id, desk: '/home/ann/.desks/Ideas.json' }],
  ['POST /api/notes/move', { session: parts.id, desk: '/home/ann/.desks/Ideas.json', id: 'Release-0', to: '/home/ann/shop/.desks/Release.json' }],
  ['GET /api/pins', { session: icons.id }],
  ['POST /api/pins', { session: parts.id, scope: 'session', change: { action: 'add', pin: todo } }],
  ['GET /api/pins', { session: parts.id }],
  ['POST /api/notes', { ...there, change: { action: 'add', note: { id: 'n1', text: 'To be counted', at: todo.at, shown: 'panel' } } }],
  ['POST /api/notes/move', { ...there, id: 'n1', to: '/home/ann/parts/.desks/Parts.json' }],
  ['POST /api/desk', { ...there, action: 'choose', path: '/home/ann/parts/.desks/Parts.json' }],
  // the files
  ['GET /api/file', { path: todo.path }],
  ['GET /api/file', { path: '~/shop/todo.md' }],
  ['GET /api/file', { path: '/home/ann/shop/none.md' }],
  ['POST /api/file/save', { path: todo.path, content: 'Write tests first', version: 'another' }],
  ['POST /api/file/save', { path: '/home/ann/shop/none.md', content: '', version: 'another' }],
  ['POST /api/file/save', { path: todo.path, content: 'Write tests first' }],
  ['GET /api/dir', { path: '/home/ann/shop', order: 'name' }],
  ['GET /api/dir', { path: '/home/ann/none', order: 'name' }],
  ['GET /api/browse', { path: todo.path, order: 'name' }],
  ['GET /api/file/blame', { path: todo.path }],
  ['GET /api/links', { path: todo.path, root: '/home/ann/shop' }],
  ['GET /api/search', { root: '/home/ann/shop', q: 'checkout', mode: 'text', case: '0', word: '0' }],
  ['GET /api/search', { root: '/home/ann/shop', q: 'checkout', mode: 'text', case: '1', word: '1' }],
  ['GET /api/search', { root: '/home/ann/shop', q: '^check.*t', mode: 'regex', case: '0', word: '0' }],
  ['GET /api/search', { root: '/home/ann/shop' }],
  ['POST /api/names', { name: 'now', path: todo.path, line: 1, column: 1, intent: 'uses' }],
  ['POST /api/open-in-editor', { path: todo.path, line: 1 }],
  ['POST /api/vscode/desktop', { path: todo.path }],
  ['POST /api/folder/open', { folder: '/home/ann/shop' }],
  ['POST /api/folder/open', { path: '/home/ann/none.md' }],
  ['POST /api/folder/open'],
  ['POST /api/folders/existing', { paths: ['/home/ann/shop', '/home/ann/none'] }],
  ['POST /api/folders/existing'],
  // the feeds of a page with no stream open
  ['POST /api/feeds/watch', { ...there, page: 'nobody', feed: 'f1' }],
  ['POST /api/feeds/probe', { page: 'nobody', feed: 'f1', check: '1' }],
  ['POST /api/feeds/unwatch', { page: 'nobody', feed: 'f1' }],
  // the tabs and the workspaces
  ['POST /api/herdr/renameTab', { tab: 'w1:t2', label: ' back\nend ' }],
  ['POST /api/herdr/renameTab', { tab: 'w1:t2', label: '🧪 back end' }],
  ['POST /api/herdr/renameTab', { tab: 'w1:t2', label: ' ' }],
  ['POST /api/herdr/renameTab', { tab: 'w1:t2' }],
  ['POST /api/herdr/renameTab', { tab: 'w9:t9', label: 'none' }],
  ['POST /api/herdr/setTabLamps', { tab: 'w1:t2', lamps: 'off' }],
  ['POST /api/herdr/setTabLamps', { tab: 'w1:t2' }],
  ['POST /api/herdr/focusTab', { tab: 'w1:t2' }],
  ['POST /api/herdr/duplicateTab', { tab: 'w1:t2' }],
  ['POST /api/herdr/duplicateTab', { tab: 'w1:t3' }],
  ['POST /api/herdr/createTab', { tab: 'w1:t1', start: 'shell', label: '🐞 logs' }],
  ['POST /api/herdr/createTab', { tab: 'w1:t1', start: 'shell', folder: '/home/ann/site' }],
  ['POST /api/herdr/createTab', { tab: 'w1:t1', start: 'shell', folder: '/home/ann/none' }],
  ['POST /api/herdr/createTab', { tab: 'w1:t1' }],
  ['POST /api/herdr/moveTab', { tab: 'w1:t1', place: 3 }],
  ['POST /api/herdr/moveTab', { tab: 'w1:t1' }],
  ['POST /api/last-opened', { tab: 'w1:t4', at: opensAt }],
  ['POST /api/herdr/moveTabToWorkspace', { tab: 'w1:t4', workspace: 'w2' }],
  ['POST /api/herdr/moveTabToWorkspace', { tab: 'w1:t4', workspace: 'w2' }],
  ['POST /api/herdr/moveTabToWorkspace', { tab: 'w1:t5' }],
  ['GET /api/herdr'],
  ['POST /api/herdr/closeTab', { tab: 'w1:t2' }],
  ['POST /api/herdr/closeTab', { tab: 'w1:t2' }],
  ['POST /api/herdr/continueTab', { tab: 'w1:t1' }],
  ['POST /api/herdr/runTabAction', { tab: 'w1:t1', plugin: 'tab-tools', action: 'sort' }],
  ['POST /api/herdr/runTabAction', { tab: 'w1:t1', plugin: 'tab-tools' }],
  ['POST /api/herdr/createWorkspace', { label: 'blog', folder: '/home/ann/blog', start: 'shell', create: false }],
  ['POST /api/herdr/createWorkspace', { label: ' ', folder: '/home/ann/shop', start: 'shell', create: false }],
  ['POST /api/herdr/createWorkspace', { label: 'blog', folder: '/home/ann/blog', start: 'shell', create: true }],
  ['POST /api/herdr/createWorkspace', { label: 'blog', start: 'shell' }],
  ['POST /api/herdr/renameWorkspace', { workspace: 'w1', label: 'store' }],
  ['POST /api/herdr/renameWorkspace', { workspace: 'w9', label: 'none' }],
  ['POST /api/herdr/setWorkspaceIcon', { workspace: 'w2', icon: 'lucide:wallet@green' }],
  ['POST /api/herdr/setWorkspaceIcon', { workspace: 'w2', icon: 'wallet' }],
  ['POST /api/herdr/setWorkspaceIcon', { workspace: 'w9', icon: 'lucide:wallet' }],
  ['POST /api/herdr/renameWorkspace', { workspace: 'w1', label: '🐙 store' }],
  ['POST /api/herdr/groupWorkspace', { workspace: 'w1', group: 'Work' }],
  ['POST /api/herdr/groupWorkspace', { workspace: 'w2', group: 'Home' }],
  ['POST /api/herdr/groupWorkspace', { workspace: 'w2' }],
  ['POST /api/herdr/renameGroup', { group: 'Home', name: 'Fun' }],
  ['POST /api/herdr/moveGroup', { group: 'Work', before: null }],
  ['POST /api/herdr/moveGroup', { group: 'Work' }],
  ['POST /api/herdr/moveWorkspace', { workspace: 'w1', place: 2 }],
  ['POST /api/herdr/hideWorkspace', { workspace: 'w3' }],
  ['POST /api/herdr/hidePane', { pane: 'w1:p1' }],
  ['GET /api/herdr'],
  ['GET /api/workspaces'],
  ['GET /api/history'],
  ['POST /api/herdr/groupWorkspace', { workspace: 'w2', group: null }],
  ['POST /api/herdr/setWorkspaceIcon', { workspace: 'w2', icon: null }],
  ['POST /api/herdr/showWorkspace', { workspace: 'w3' }],
  ['POST /api/herdr/showHiddenPanes'],
  ['POST /api/herdr/closeWorkspace', { workspace: 'w3' }],
  ['GET /api/herdr'],
  ['POST /api/herdr/restartSession', { ...nowhere, variables: 'none', launcher: 'as-it-ran' }],
  ['POST /api/herdr/exitSession', nowhere],
];

test('The viewer in memory answers what the page asks as the server does', { skip: sep === '\\' && 'its paths are written with a slash' }, async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  const { line } = createMemoryViewer(knows, { now: () => opensAt, settled: async () => undefined, order: '' });
  const inMemory = askedBy(line.connect({ ofBuild: '1' }).fetch);
  const real = await startRealViewer(t, knows);
  /** @type {Record<string, string[]>} */
  const differing = {};
  for (const [request, told = {}, changeId] of questions) {
    const found = differences(read(await inMemory(request, told, changeId)), read(await real(request, told, changeId)));
    // the page looks at herdr as soon as a command is done
    if (request.startsWith(`POST ${commandsAddress}`)) found.push(...differences(read(await inMemory('GET /api/herdr')), read(await real('GET /api/herdr')), 'herdr'));
    if (found.length > 0) differing[`${request} ${JSON.stringify(told)}`] = found;
  }
  assert.deepEqual(differing, {});
  // a file is saved over the version that the one asked has told of it, and each has versions of its own
  for (const ask of [inMemory, real]) {
    const { version } = JSON.parse((await ask('GET /api/file', { path: todo.path })).text);
    const saved = await ask('POST /api/file/save', { path: todo.path, content: 'Write tests first', version });
    assert.deepEqual(read(saved), { status: 200, json: { ok: true, version: 'string' } });
  }
  assert.deepEqual(log.mock.calls.map(({ arguments: [told] }) => /Cannot read the desk in .*Parts\.json/.test(String(told))), [true], 'of the broken desk alone');
  const notAsked = line.requests.filter((request) => !questions.some(([asked]) => asked === request));
  // the commands are Claude Code's own, the icons are those of packages, and a tab opens again once an agent has started in it
  const ofPackages = ['file-icons/theme.json', 'lucide/tags.json', 'lucide/sprite.svg', 'lucide/icons/wallet.svg'].map((path) => `GET /vendor/${path}`);
  assert.deepEqual(notAsked, ['GET /api/commands', ...ofPackages, 'POST /api/herdr/reopenSession']);
});

/** Where two answers differ. @param {unknown} own @param {unknown} real @param {string} [way] @returns {string[]} */
function differences(own, real, way = '') {
  if (isDeepStrictEqual(own, real)) return [];
  if (!isRecord(own) || !isRecord(real)) return [`${way.slice(1)}: ${JSON.stringify(own)} in memory, ${JSON.stringify(real)} of the server`];
  return Object.keys({ ...own, ...real }).flatMap((name) => differences(own[name], real[name], `${way}.${name}`));
}

/**
 * What two computers name differently: a run of theirs, a version of a file, a terminal, a step in the notes' history, a note
 * for words that did not go into the one they were written in.
 */
const madeThere = new Set(['instance', 'run', 'version', 'terminal', 'project', 'at']);
/** An answer to compare: a number stands for any number, words for any words. @param {{ status: number, text: string }} answer */
function read({ status, text }) {
  if (!/^[[{]/.test(text)) return { status, words: 'plain' };
  /** @this {Record<string, unknown>} @param {string} key @param {unknown} value */
  function alike(key, value) {
    return typeof value === 'number' || madeThere.has(key) || (key === 'id' && ('action' in this || 'writtenIn' in this)) ? typeof value : value;
  }
  return { status, json: JSON.parse(text, alike) };
}
