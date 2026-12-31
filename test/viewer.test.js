import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFile, cp, mkdir, readFile, utimes } from 'node:fs/promises';
import { once } from 'node:events';
import http from 'node:http';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { markOf } from '../public/model/notes.js';
import { createListCatchUp } from '../public/view/list-catch-up.js';
import { createPageState } from '../public/view/page-state.js';
import { agyStartedId } from '../server/agy-live.js';
import { herdrTurnedOff } from '../server/herdr.js';
import { agyHome, agyTranscript } from '../test-support/agy-home.js';
import { opensAt } from '../test-support/clock.js';
import { freePort } from '../test-support/free-port.js';
import { prompt, session } from '../test-support/memory-viewer.js';
import { programOf } from '../test-support/program.js';
import { idleComputer, put, startRealViewer, startViewerIn } from '../test-support/real-viewer.js';
import { showing, simulatedAgy, simulatedClaude, simulatedCodex } from '../test-support/simulated-agents.js';
import { simulatedHerdr } from '../test-support/simulated-herdr.js';
import { tempDir } from '../test-support/temp-dir.js';

// A viewer put together, over a herdr made up and a home where each agent keeps what it keeps of its sessions: that what one
// part of it needs of another is there

/** @typedef {import('../test-support/simulated-herdr.js').Session} Session */

const garden = '/home/ann/garden';
/** A session of each agent, in the garden. @type {readonly [beans: Session, apples: Session, peas: Session]} */
const [beans, apples, peas] = [
  { agent: 'claude', id: '7d4e1b20-2222-4333-8444-955566667777', title: 'Water the beans', starts: () => simulatedClaude() },
  { agent: 'agy', id: 'c2da1db1-1271-4baa-aac2-0f4026b2453a', title: '/usr/bin/agy', starts: () => simulatedAgy() },
  { agent: 'codex', id: '01a13634-a2b7-7c90-ae35-9f11f984db97', title: 'Water the peas | garden', starts: () => simulatedCodex() },
];

/** A home for the test, where the viewer has nothing left to move onto desks. */
async function newHome() {
  const home = tempDir('viewer-');
  await put(join(home, 'kept', 'desks-moved.json'), '{}');
  return home;
}
/** What Claude Code keeps of a session it has open. @param {string} home @param {string} session @param {number} pid @param {number} [startedAt] */
const keptByClaude = (home, session, pid, startedAt = 1000) =>
  putLines(home, `claude/sessions/${pid}.json`, { pid, startedAt, sessionId: session, cwd: garden, kind: 'interactive', status: 'idle', updatedAt: startedAt });
/** A session's transcript with one prompt in it, as Claude Code writes it. @param {string} home @param {Session} session @param {string} [cwd] */
const saidToClaude = (home, { id, title }, cwd = garden) =>
  putLines(home, `claude/projects/${basename(cwd)}/${id}.jsonl`, { type: 'user', uuid: `said ${title}`, cwd, promptSource: 'typed', message: { role: 'user', content: title } });
/** What agy keeps of a run in a terminal: its log, with more lines. @param {string} home @param {number} pid @param {...string} more */
const keptByAgy = (home, pid, ...more) =>
  put(join(home, 'gemini/antigravity-cli/log/cli-20261109_090000.log'), [`Starting language server process with pid ${pid}`, `workspaceDirs=[${garden}]`, ...more, ''].join('\n'));
/** What Codex keeps of a thread it has open, once something was said in it. @param {string} home @param {Session} thread @param {...object} records */
async function keptByCodex(home, { id, title }, ...records) {
  await put(join(home, `codex/thread-writer-locks/${id}.lock`), '');
  await putLines(home, 'codex/session_index.jsonl', { id, thread_name: title.replace(' | garden', '') });
  await writtenByCodex(home, `09-00-00-${id}`, { type: 'session_meta', payload: { id, cwd: garden, source: 'cli' } }, ...records);
}
/** More lines in a file of Codex's. @param {string} home @param {string} name - when its thread began it, and the thread's id @param {...object} records */
async function writtenByCodex(home, name, ...records) {
  const day = join(home, 'codex/sessions/2026/11/09');
  await mkdir(day, { recursive: true });
  await appendFile(join(day, `rollout-2026-11-09T${name}.jsonl`), records.map((record) => `${JSON.stringify(record)}\n`).join(''));
}
/** An entry's id. @param {{ uuid: string }} entry */
const uuidOf = ({ uuid }) => uuid;
/** @param {string} home @param {string} path @param {...object} lines - of JSON */
const putLines = (home, path, ...lines) => put(join(home, path), lines.map((line) => `${JSON.stringify(line)}\n`).join(''));

/** A computer where every process and lock that an agent tells of is alive. */
const computer = { ...idleComputer, agyAmong: async (/** @type {readonly number[]} */ pids) => pids, isLockHeld: async () => true };

/**
 * What a page asks and tells a viewer.
 * @param {string} origin
 */
function pageOf(origin) {
  const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-Viewer': '1' };
  return {
    /** @param {string} address */
    ask: async (address) => (await fetch(origin + address)).json(),
    /** @param {string} address @param {object} told @param {string} [changeId] - told under it, a change is made once */
    tell: async (address, told, changeId) =>
      (await fetch(origin + address, { method: 'POST', headers: { ...headers, ...(changeId && { 'X-Viewer-Change': changeId }) }, body: JSON.stringify(told) })).json(),
    /** The beginning of a session's feed, up to what is waited for in it. @param {string} session @param {RegExp} awaited */
    async feed(session, awaited) {
      const reader = (await fetch(`${origin}/api/stream?session=${session}`)).body?.getReader();
      const decoder = new TextDecoder();
      let text = '';
      while (!awaited.test(text)) {
        const { value, done } = (await reader?.read()) ?? { done: true };
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      await reader?.cancel();
      return text;
    },
  };
}

/** Waits for what the viewer learns by and by: it looks at agy's runs, and at herdr, once in a while. @param {() => Promise<boolean>} isSo */
async function until(isSo) {
  const end = Date.now() + 20_000;
  while (!(await isSo())) {
    assert.ok(Date.now() < end, 'what the test waited for did not come about');
    await delay(50);
  }
}

// agy is at work, and set to take what is entered into the turn under way: Alt+M queues it. The computer is slow to tell which of
// its processes are agy's, and herdr has told it by then
test('A prompt goes from the page into the pane of its session, whichever agent runs there', async (t) => {
  const home = await newHome();
  const herdr = simulatedHerdr();
  const tabs = [beans, apples, peas].map((session) => herdr.open('w1', session));
  const [claude = 0, agy = 0] = tabs.map(({ runs }) => runs?.pid);
  await keptByClaude(home, beans.id, claude);
  await keptByAgy(home, agy, `Created conversation ${apples.id}`);
  await putLines(home, 'gemini/antigravity-cli/settings.json', { queuedMessages: 'send-immediately' });
  await keptByCodex(home, peas);
  for (const tab of tabs) if (tab.runs?.pid === agy) herdr.setsToWork(tab);
  const slow = { ...computer, agyAmong: () => new Promise(() => undefined) };
  const { ask, tell } = pageOf(await startViewerIn(t, home, { herdr: { run: herdr.run, isQuick: true }, computer: slow }));
  await ask('/api/herdr');
  await until(async () => (await ask(`/api/live?session=${apples.id}`)).state === 'live');

  const replies = [];
  for (const { id } of [beans, apples, peas]) replies.push(await tell('/api/send', { session: id, text: 'Water it' }));

  assert.deepEqual(replies, tabs.map(({ pane }) => ({ ok: true, pane })));
  assert.deepEqual(tabs.map(({ runs }) => runs?.terminal.sent), [['Water it', 'enter'], ['Water it', 'alt+m'], ['Water it', 'enter']]);
});

// Of a long command Codex shows the beginning, and the next one may look the same. Its thread's file tells the two apart: Codex writes there once
// a command ran, and nothing while it waits for an answer. A thread goes on in another file once its user edits a prompt
for (const [how, name] of Object.entries({ 'goes on': `09-00-00-${peas.id}`, 'goes on in another file': `09-05-00-${peas.id}_01a13634-ffff-7c90-ae35-9f11f984db97` })) {
  test(`An answer to a command that Codex shows a part of is refused once its thread ${how}`, async (t) => {
    const home = await newHome();
    const herdr = simulatedHerdr();
    const command = ['  Would you like to run the following command?', '', "  $ python3 - <<'EOF'", '  import os', '', '  [… 61 lines] ^a view all', '› 1. Yes, proceed (y)', '  2. No (esc)', '', '  Press enter to confirm or esc to cancel'];
    const tab = herdr.open('w1', { ...peas, starts: () => showing(simulatedCodex(), () => command) });
    await keptByCodex(home, peas);
    const { ask, tell } = pageOf(await startViewerIn(t, home, { herdr: { run: herdr.run, isQuick: true }, computer }));
    const asked = async () => (await ask(`/api/live?session=${peas.id}`)).dialog;
    const approve = (/** @type {{ id: string }} */ { id }) => tell('/api/dialog', { session: peas.id, dialog: id, pressed: { option: 0 }, words: '' });
    const [first, again] = [await asked(), await asked()];

    await writtenByCodex(home, name, { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', status: 'completed' } } });
    const replies = [await approve(first), await approve(await asked())];

    assert.deepEqual({ isSame: first.id === again.id, replies, sent: tab.runs?.terminal.sent }, { isSame: true, replies: [{ ok: false, error: 'no-dialog' }, { ok: true }], sent: ['enter'] });
  });
}

// It is started anew with every update. The answers were lost on the way, and the page tells both again under their ids. The agent
// would do all of it once more, and what the note said before would come back as a note of its own
test('What a page tells again after the viewer was started anew is not done a second time', async (t) => {
  const home = await newHome();
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', beans);
  const cwd = join(home, 'garden');
  await mkdir(cwd);
  await keptByClaude(home, beans.id, tab.runs?.pid ?? 0);
  await saidToClaude(home, beans, cwd);
  const start = async () => pageOf(await startViewerIn(t, home, { herdr: { run: herdr.run, isQuick: true }, computer }));
  const head = { at: '2026-11-09T09:00:00.000Z', shown: 'panel' };
  /** @param {string} over @param {string} text */
  const written = (over, text) => ({ session: beans.id, change: { action: 'edit', id: 'n1', text, over: markOf(over), apart: { ...head, id: `apart ${text}` } } });
  const prompt = { session: beans.id, text: 'Commit all of it and push', id: 'p1' };
  const before = await start();
  await before.tell('/api/notes', { session: beans.id, change: { action: 'add', note: { ...head, id: 'n1', text: 'Buy' } } });
  await before.tell('/api/send', prompt);
  await before.tell('/api/notes', written('Buy', 'Buy a hose'), 'c1');
  await before.tell('/api/notes', written('Buy a hose', 'Buy a long hose'), 'c2');

  const after = await start();
  const [sent, notes] = [await after.tell('/api/send', prompt), await after.tell('/api/notes', written('Buy', 'Buy a hose'), 'c1')];

  assert.deepEqual([sent, tab.runs?.terminal.sent], [{ ok: true, pane: tab.pane }, ['Commit all of it and push', 'enter']]);
  assert.deepEqual(notes.map((/** @type {{ text: string }} */ { text }) => text), ['Buy a long hose']);
});

/** The list of sessions in a page that stays open while one viewer takes the place of another. @param {import('node:test').TestContext} t */
function listOfPage(t) {
  const { fetch } = globalThis;
  t.after(() => void (globalThis.fetch = fetch));
  const state = createPageState();
  const list = createListCatchUp({
    page: { document: { visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined }, setTimeout: () => 0, clearTimeout: () => undefined },
    everyMs: 60_000,
    saved: { readList: async () => undefined, saveList: async () => undefined },
    tell: state.change,
    caughtUp: () => undefined,
  });
  return {
    /** The titles of the sessions, once it has asked the viewer at this address. @param {string} origin */
    async asks(origin) {
      globalThis.fetch = (address, init) => fetch(new URL(String(address), origin), init);
      await list.look();
      return state.now().sessions.map(({ title }) => title);
    },
  };
}

// The battery of the computer is dead, or another system on it keeps another time
for (const { looks, minutesOn } of [
  { looks: 'at once', minutesOn: 0 },
  { looks: 'when it is later than before again', minutesOn: 90 },
]) {
  test(`A page learns what changed until the viewer was started anew, the clock set back an hour meanwhile, though it looks ${looks}`, async (t) => {
    const home = await newHome();
    const start = () => startViewerIn(t, home, { herdr: { run: simulatedHerdr().run, isQuick: true }, computer });
    /** @param {string} title */
    const isNamed = async (title) => {
      const transcript = `claude/projects/garden/${beans.id}.jsonl`;
      await putLines(home, transcript, { type: 'custom-title', customTitle: title, cwd: garden });
      await utimes(join(home, transcript), 1, 1);
    };
    const noon = Date.parse('2026-11-09T12:00:00Z');
    t.mock.timers.enable({ apis: ['Date'], now: noon });
    const page = listOfPage(t);
    await isNamed('Water the beans');
    const before = await page.asks(await start());

    await isNamed('Pick the beans');
    t.mock.timers.setTime(noon - 60 * 60_000);
    const viewer = await start();
    await listOfPage(t).asks(viewer);
    t.mock.timers.setTime(noon + (minutesOn - 60) * 60_000);

    assert.deepEqual([before, await page.asks(viewer)], [['Water the beans'], ['Pick the beans']]);
  });
}

// Nothing was said in them yet, so none has a transcript. Claude Code leaves its record behind when it is killed, or ends with
// the computer
test('A session just started is ready for its first prompt, as its agent tells that it is open', async (t) => {
  const home = await newHome();
  const [killed, before] = ['aaaaaaaa-0000-4000-8000-000000000000', 'bbbbbbbb-0000-4000-8000-000000000000'];
  await keptByClaude(home, beans.id, 101);
  await keptByClaude(home, killed, 103);
  await keptByClaude(home, before, 104, 1);
  await keptByAgy(home, 102, 'I1109 09:00:01.000000 1 model.go:1] Propagating selected model override to backend: label="Gemini 4 (High)"');
  await put(join(home, `codex/thread-writer-locks/${peas.id}.lock`), '');
  const agyRun = agyStartedId({ serverPid: 102, startedAt: new Date(2026, 10, 9, 9).getTime(), folder: garden, conversation: undefined, print: false, ended: false });
  const since = { ...computer, isAlive: (/** @type {number} */ pid) => pid !== 103, bootedAt: 1000 };
  const { ask, feed } = pageOf(await startViewerIn(t, home, { herdr: { run: simulatedHerdr().run, isQuick: true }, computer: since }));
  await until(async () => (await ask('/api/sessions')).some((/** @type {{ agent: string }} */ { agent }) => agent === 'agy'));

  const listed = (await ask('/api/sessions')).map((/** @type {{ agent: string, id: string, cwd: string }} */ { agent, id, cwd }) => [agent, id, cwd]);
  const feeds = await Promise.all([beans.id, agyRun, peas.id, killed, before].map((id) => feed(id, /event: (?:ready|missing)/)));

  assert.deepEqual(listed.toSorted(), [['agy', agyRun, garden], ['claude', beans.id, garden]]);
  assert.deepEqual(feeds.map((text) => /event: (ready|missing)/.exec(text)?.[1]), ['ready', 'ready', 'ready', 'missing', 'missing']);
  assert.match(feeds[1] ?? '', /"model":"Gemini 4","effort":"high"/);
});

// The viewer asks every agent which sessions it has open, whose a session is and what model it is at. What keeps one of them from
// telling is no trouble of the others: here the system fails to answer about a process of agy's. The log tells of it once
test('The sessions of the other agents are listed and shown though one cannot tell what it has open', async (t) => {
  const home = await newHome();
  const herdr = simulatedHerdr();
  herdr.open('w1', peas);
  await saidToClaude(home, beans);
  await keptByCodex(home, peas);
  await putLines(home, 'codex/models_cache.json', { models: [{ slug: 'gpt-6-luna', display_name: 'GPT-6-Luna' }] });
  await keptByAgy(home, 102);
  const isAlive = (/** @type {number} */ pid) => {
    if (pid === 102) throw new Error('the system does not answer');
    return true;
  };
  const logged = t.mock.method(console, 'error', () => undefined);
  const { ask, feed } = pageOf(await startViewerIn(t, home, { herdr: { run: herdr.run, isQuick: true }, computer: { ...computer, isAlive } }));

  const told = [];
  for (const address of ['/api/sessions', `/api/tasks?session=${beans.id}`, `/api/tasks?session=${peas.id}`, '/api/sessions']) told.push(await ask(address).catch(() => 'no answer'));
  const [listed, ...rest] = told;

  assert.deepEqual(listed.map?.((/** @type {{ id: string }} */ { id }) => id).toSorted(), [peas.id, beans.id].toSorted());
  assert.deepEqual(rest, [[], [], listed]);
  assert.match(await feed(peas.id, /event: ready/), /"model":"gpt-6-luna"/);
  const troubles = logged.mock.calls.map(({ arguments: [said] }) => String(said));
  assert.deepEqual(troubles, [...new Set(troubles)]);
});

// Codex tells of a thread just started by its lock alone: it is not among the sessions listed yet
test('A session just started offers the commands of its own agent', async (t) => {
  const home = await newHome();
  await keptByClaude(home, beans.id, 101);
  await put(join(home, `codex/thread-writer-locks/${peas.id}.lock`), '');
  await put(join(home, 'claude/skills/weed/SKILL.md'), '---\nname: weed\n---\n');
  await put(join(home, 'codex/prompts/prune.md'), 'Prune them');
  const { ask } = pageOf(await startViewerIn(t, home, { herdr: { run: simulatedHerdr().run, isQuick: true }, computer }));

  const offered = await Promise.all([beans, peas].map(async ({ id }) => (await ask(`/api/commands?session=${id}`)).map((/** @type {{ name: string }} */ { name }) => name)));

  assert.deepEqual(offered.map((names) => ['/weed', '/prompts:prune'].filter((name) => names.includes(name))), [['/weed'], ['/prompts:prune']]);
});

test('A tab duplicated from a session shows the conversation it was made of, until one of its own is written', async (t) => {
  const home = await newHome();
  const herdr = simulatedHerdr();
  const copy = { ...beans, id: '0b1c2d3e-4444-4555-8666-977788899900', argv: ['claude', '--resume', beans.id, '--fork-session'] };
  await keptByClaude(home, copy.id, herdr.open('w1', copy).runs?.pid ?? 0);
  await saidToClaude(home, beans);
  const { ask } = pageOf(await startViewerIn(t, home, { herdr: { run: herdr.run, isQuick: true }, computer }));
  await ask('/api/herdr');

  const { entries } = await ask(`/api/snapshot?session=${copy.id}`);

  assert.deepEqual(entries?.map(uuidOf), [`said ${beans.title}`]);
});

test("A conversation taken back in agy's terminal is shown as far as its log tells", async (t) => {
  const home = await newHome();
  const { id } = apples;
  const kept = await agyHome({ conversations: [{ id, request: 'Pick the apples', summary: { title: 'Apples', folder: `file://${garden}` } }], typedIn: [id] });
  const pears = { step_index: 1, type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-10T06:36:00Z', content: '<USER_REQUEST>Pick the pears</USER_REQUEST>' };
  await appendFile(agyTranscript(kept, id), `${JSON.stringify(pears)}\n`);
  await cp(kept, join(home, 'gemini', 'antigravity-cli'), { recursive: true });
  await keptByAgy(home, 102, `Created conversation ${id}`, `I1111 12:00:00.000000 1 conversation.go:1] Reverted conversation ${id} to step 0`);
  const { ask } = pageOf(await startViewerIn(t, home, { herdr: { run: simulatedHerdr().run, isQuick: true }, computer }));

  assert.deepEqual((await ask(`/api/snapshot?session=${id}`)).entries?.map(uuidOf), ['agy-0']);
});

// What was left of the account while a thread was open may be long out of date once it is closed
test("The usage of an account is told as the agent's status line had it, or its open thread", async (t) => {
  const home = await newHome();
  await putLines(home, 'kept/rate-limits.json', { five_hour: { used_percentage: 17 } });
  await keptByCodex(home, peas, { timestamp: '2026-11-09T09:00:00.000Z', type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: 39, window_minutes: 300 } } } });
  const herdr = { run: simulatedHerdr().run, isQuick: true };
  const { ask } = pageOf(await startViewerIn(t, home, { herdr, computer }));
  const { ask: askLater } = pageOf(await startViewerIn(t, home, { herdr, computer: { ...computer, isLockHeld: async () => false } }));

  assert.deepEqual([(await ask('/api/usage')).fiveHour?.percent, (await ask('/api/usage/codex')).fiveHour?.percent], [17, 39]);
  assert.deepEqual(await askLater('/api/usage/codex'), {});
});

test('The model of a session is told as its status line had it, ahead of what the agent keeps', async (t) => {
  const home = await newHome();
  await keptByAgy(home, 102, `Created conversation ${apples.id}`, 'I1109 09:00:01.000000 1 model.go:1] Propagating selected model override to backend: label="Gemini 4 (High)"');
  await putLines(home, `kept/session-status/${apples.id}.json`, { at: 1000, model: 'Gemini 4 Neon', effort: 'low' });
  const { feed } = pageOf(await startViewerIn(t, home, { herdr: { run: simulatedHerdr().run, isQuick: true }, computer }));

  assert.match(await feed(apples.id, /event: (?:ready|missing)/), /"model":"Gemini 4 Neon","effort":"low"/);
});

test('The model of a Codex session is the one its terminal shows now', async (t) => {
  const home = await newHome();
  const herdr = simulatedHerdr();
  herdr.open('w1', peas);
  await keptByCodex(home, peas);
  await putLines(home, 'codex/models_cache.json', { models: [{ slug: 'gpt-6-luna', display_name: 'GPT-6-Luna' }] });
  const { feed } = pageOf(await startViewerIn(t, home, { herdr: { run: herdr.run, isQuick: true }, computer }));

  assert.match(await feed(peas.id, /event: ready/), /event: session-status\ndata: \{[^\n]*"model":"gpt-6-luna","effort":"low"/);
});

test('The models to choose from in agy are those it lists itself, by the command that the viewer was given for it', async (t) => {
  const home = await newHome();
  await mkdir(join(home, 'gemini', 'antigravity-cli'), { recursive: true });
  const agyModels = async (/** @type {string} */ command) => (command === 'my-agy' ? 'gemini-4-neon-high\tGemini 4 Neon (High)\n' : '');
  const { ask } = pageOf(await startViewerIn(t, home, { herdr: { run: simulatedHerdr().run, isQuick: true }, computer: { ...computer, agyModels } }));

  assert.deepEqual((await ask('/api/agy/models')).models.map((/** @type {{ name: string }} */ { name }) => name), ['Gemini 4 Neon']);
});

/** Claude Code as it starts in a folder it was not in before: it has its box once it was answered. @returns {import('../test-support/simulated-agents.js').SimulatedAgent} */
function askingToTrust() {
  const own = simulatedClaude();
  return {
    ...own,
    async run(args) {
      const [, command, , ...told] = args;
      if (own.sent.length > 0) return own.run(args);
      if (command === 'read') return { ok: true, json: undefined, text: 'Do you trust the files in this folder?\n ❯ 1. Yes, proceed\n   2. No, exit' };
      own.sent.push(told.join(' '));
      return { ok: true, json: { result: {} }, text: '' };
    },
  };
}

// One that nothing was said in has nothing to go on with: it starts anew
test('A session restarted from the page goes on in its tab, its agent ended first, with the variables given to the viewer', async (t) => {
  const home = await newHome();
  const herdr = simulatedHerdr();
  const silent = { ...beans, id: '0b1c2d3e-4444-4555-8666-977788899900' };
  const [tab, other] = [herdr.open('w1', beans), herdr.open('w1', silent)];
  const pids = [tab, other].map(({ runs }) => runs?.pid ?? 0);
  await keptByClaude(home, beans.id, pids[0] ?? 0);
  await keptByClaude(home, silent.id, pids[1] ?? 0);
  await saidToClaude(home, beans);
  /** @type {number[]} */
  const ended = [];
  const endProcess = async (/** @type {number} */ one) => {
    ended.push(one);
    herdr.end(one);
    return true;
  };
  const restartEnv = [{ name: 'GARDEN', value: 'north' }];
  const { tell } = pageOf(await startViewerIn(t, home, { herdr: { run: herdr.run, isQuick: true }, computer: { ...computer, endProcess }, restartEnv }));

  const replies = [
    await tell('/api/herdr/restartSession', { session: beans.id, variables: 'given', launcher: 'as-it-ran' }),
    await tell('/api/herdr/restartSession', { session: silent.id, variables: 'none', launcher: 'as-it-ran' }),
  ];
  const asking = [askingToTrust(), askingToTrust()];
  for (const [at, one] of asking.entries()) herdr.start([tab, other][at] ?? tab, { ...beans, starts: () => one });
  await until(async () => asking.every(({ sent }) => sent.length > 0));

  const setAhead = process.platform === 'win32' ? "$env:GARDEN='north'; " : 'GARDEN=north ';
  assert.deepEqual(
    { replies, ended, typed: [tab.typed, other.typed], answered: asking.map(({ sent }) => sent) },
    { replies: [{ ok: true }, { ok: true }], ended: pids, typed: [[`${setAhead}my-claude --resume ${beans.id}`, 'enter'], ['my-claude', 'enter']], answered: [['enter'], ['enter']] },
  );
});

// What is left of the prompt would go to the shell, which runs it
test('A session quit from one page has the prompt whole that another sends at that moment', async (t) => {
  const home = await newHome();
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', beans);
  const its = tab.runs?.terminal;
  await keptByClaude(home, beans.id, tab.runs?.pid ?? 0);
  const endProcess = async (/** @type {number} */ pid) => (herdr.end(pid), true);
  /** @type {Promise<{ ok: boolean }> | undefined} */
  let quit;
  /** @type {import('../server/composer.js').RunHerdr} */
  const run = async (args) => {
    if (args[1] === 'send-text' && quit === undefined) {
      quit = tell('/api/herdr/exitSession', { session: beans.id });
      await delay(200);
    }
    return herdr.run(args);
  };
  const { ask, tell } = pageOf(await startViewerIn(t, home, { herdr: { run, isQuick: true }, computer: { ...computer, endProcess } }));
  await ask('/api/herdr');

  const sent = await tell('/api/send', { session: beans.id, text: 'Water it' });

  assert.deepEqual({ sent: sent.ok, quit: await quit, its: its?.sent, shell: tab.typed }, { sent: true, quit: { ok: true }, its: ['Water it', 'enter'], shell: [] });
});

test('A page is told of the computer that the viewer was given: how busy it is, and what the processes of a tab hold', async (t) => {
  const herdr = simulatedHerdr();
  const tab = herdr.open('w1', beans);
  const system = { cpu: 23, memory: { used: 11, total: 32 }, gpu: undefined };
  const processTree = async () => [
    { pid: tab.shell, parent: 1, startedAt: 1, memory: 100 },
    { pid: tab.runs?.pid ?? 0, parent: tab.shell, startedAt: 2, memory: 20 },
    { pid: 7, parent: 1, startedAt: 1, memory: 3000 },
  ];
  const { ask } = pageOf(await startViewerIn(t, await newHome(), { herdr: { run: herdr.run, isQuick: true }, computer: { ...computer, system: { read: async () => system }, processTree } }));

  assert.deepEqual([await ask('/api/system'), await ask('/api/tabs/memory')], [JSON.parse(JSON.stringify(system)), { 'w1:t1': 120 }]);
});

test('A page is told what else the viewer was given', async (t) => {
  const elsewhere = { name: 'Laptop', folders: ['/home/ben'], viewer: { origin: 'http://127.0.0.1:1', host: '127.0.0.1:1' }, tunnel: undefined, headers: {} };
  const power = { computer: 'Desk', sleep: async () => true, hibernate: async () => true };
  const publicAddresses = [{ origin: 'https://garden.example.com', host: 'garden.example.com' }];
  const origin = await startViewerIn(t, await newHome(), {
    herdr: { run: simulatedHerdr().run, isQuick: true },
    openInEditor: async () => ({ ok: true }),
    power,
    browse: ['~/garden'],
    computers: [elsewhere],
    publicAddresses,
  });

  const { editor, vscode, sleep, browse, computers } = await pageOf(origin).ask('/api/machine');
  /** @param {string} host - the page is opened at @returns {Promise<number | undefined>} */
  const statusAt = (host) => new Promise((done) => http.get(`${origin}/api/health`, { headers: { Host: host } }, (reply) => done(reply.resume().statusCode)));

  assert.deepEqual({ editor, vscode, sleep, browse }, { editor: true, vscode: false, sleep: 'Desk', browse: [join(homedir(), 'garden')] });
  assert.deepEqual(computers.map((/** @type {{ name: string }} */ { name }) => name), ['Laptop']);
  assert.deepEqual(await Promise.all(['garden.example.com', 'shed.example.com'].map(statusAt)), [200, 403]);
});

// Codex's server for it listens in Codex's folder. On Windows it is reached through a program of Codex's own; on a Mac the path of a
// test's folder is too long for a socket
test('A voice call reaches the Codex whose folder the viewer was given', { skip: process.platform !== 'linux' }, async (t) => {
  const home = await newHome();
  const herdr = simulatedHerdr();
  herdr.open('w1', peas);
  await keptByCodex(home, peas);
  const daemon = http.createServer();
  const calls = new WebSocketServer({ server: daemon });
  const asked = new Promise((done) => calls.on('connection', (peer) => peer.once('message', (raw) => done(JSON.parse(String(raw)).method))));
  await mkdir(join(home, 'codex', 'app-server-control'));
  await new Promise((done) => daemon.listen(join(home, 'codex', 'app-server-control', 'app-server-control.sock'), () => done(undefined)));
  t.after(() => {
    for (const peer of calls.clients) peer.terminate();
    daemon.close();
  });
  const origin = await startViewerIn(t, home, { herdr: { run: herdr.run, isQuick: true }, computer });

  const page = new WebSocket(`${origin.replace('http:', 'ws:')}/api/voice?session=${peas.id}`, { origin });
  page.on('open', () => page.send(JSON.stringify({ sdp: 'v=0\r\nm=audio 9 test' })));
  const first = await Promise.race([asked, once(page, 'close').then(([, why]) => `closed: ${why}`)]);
  page.terminate();

  assert.equal(first, 'initialize');
});

// One that an earlier run of the viewer left is taken down before another is started: it is told by the file its token is in. On
// Windows VS Code's command line is no script
test('Two viewers of one user have each a VS Code of its own', { skip: process.platform === 'win32' }, async (t) => {
  if (spawnSync('ps').error !== undefined) return t.skip('no ps here to tell the processes by: what the test starts would stay');
  const home = await newHome();
  const vscodeCli = await programOf(fileURLToPath(new URL('../test-support/fake-serve-web.mjs', import.meta.url)));
  const start = async () => startViewerIn(t, home, { herdr: { run: simulatedHerdr().run, isQuick: true }, vscodeCli, port: await freePort() });
  const [first, second] = [await start(), await start()];
  const [, socket] = await once(http.get(`${first}/vscode/socket`, { headers: { Origin: first, Connection: 'Upgrade', Upgrade: 'websocket' } }), 'upgrade');

  const { status } = await fetch(`${second}/vscode/files`);
  socket.write('ping');
  const heard = await Promise.race([once(socket, 'data').then(([bytes]) => String(bytes)), once(socket, 'close').then(() => 'nothing')]);
  socket.destroy();

  assert.deepEqual({ status, heard }, { status: 200, heard: 'ping' });
});

test('Sessions of one workspace in herdr are at one desk, wherever each has started', async (t) => {
  const home = await newHome();
  const herdr = simulatedHerdr();
  const other = { ...beans, id: '0b1c2d3e-4444-4555-8666-977788899900' };
  for (const [session, folder] of /** @type {const} */ ([[beans, 'garden'], [other, 'shed']])) {
    const cwd = join(home, folder);
    await mkdir(cwd);
    await keptByClaude(home, session.id, herdr.open('w1', session).runs?.pid ?? 0);
    await saidToClaude(home, session, cwd);
  }
  const { ask, tell } = pageOf(await startViewerIn(t, home, { herdr: { run: herdr.run, isQuick: true }, computer }));

  await tell('/api/desk', { session: beans.id, action: 'create', name: 'Watering' });

  assert.equal((await ask(`/api/desk?session=${other.id}`)).current?.name, 'Watering');
});

test('The notes kept before there were desks are on one in the folder worked in, once the viewer has started', async (t) => {
  const home = tempDir('viewer-');
  const cwd = join(home, 'garden');
  await mkdir(cwd);
  await saidToClaude(home, beans, cwd);
  await putLines(home, 'kept/notes.json', { garden: [{ id: 'n1', text: 'Buy a hose', at: '2026-11-09T09:00:00.000Z', shown: 'panel' }] });
  const said = t.mock.method(console, 'log', () => undefined);
  const { ask } = pageOf(await startViewerIn(t, home, { herdr: { run: simulatedHerdr().run, isQuick: true } }));

  assert.deepEqual((await ask(`/api/notes?session=${beans.id}`)).map((/** @type {{ text: string }} */ { text }) => text), ['Buy a hose']);
  assert.match(String(said.mock.calls.at(-1)?.arguments[0]), /^Moved onto 1 desks: 1 notes, 0 files pinned; /);
  assert.match(await readFile(join(home, 'kept', 'desks.json'), 'utf8'), /garden\.json/);
});

/** A model that names a session by the first word of what it is told of it, and what it was asked. */
function modelByFirstWord() {
  /** @type {string[]} */
  const asked = [];
  /** @param {string} question */
  const nameModel = async (question) => {
    asked.push(question);
    return `the ${/(?:<prompt>\n|Title of the session: )(\w+)/.exec(question)?.[1]}`;
  };
  return { asked, nameModel };
}

// The names are made up by the transcripts alone: herdr is not there, and no page is open. Most of the sessions on a computer are a
// program's, and nothing of those goes to the model
test('A viewer names the sessions of every agent by itself, without a page and without herdr', async (t) => {
  const home = await newHome();
  const now = new Date().toISOString();
  /** @param {string} id @param {string} said @param {object} by */
  const claude = (id, said, by) => putLines(home, `claude/projects/garden/${id}.jsonl`, { type: 'user', uuid: id, timestamp: now, cwd: garden, message: { role: 'user', content: said }, ...by });
  await claude(beans.id, 'Beans are dry', { entrypoint: 'cli', promptSource: 'typed' });
  await claude('7d4e1b20-0000-4333-8444-955566667777', 'Review the branch', { entrypoint: 'sdk-cli', promptSource: 'sdk' });
  await keptByCodex(home, peas, { type: 'response_item', timestamp: now, ordinal: 1, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Look at them' }] } });
  const agy = await agyHome({ conversations: [{ id: apples.id, request: 'Apples fall', summary: { title: 'Fruit', folder: `file://${garden}` } }, { id: 'c2da1db1-0000-4baa-aac2-0f4026b2453a', request: 'Review the branch' }], typedIn: [apples.id] });
  await cp(agy, join(home, 'gemini/antigravity-cli'), { recursive: true });
  // asked just now, as the others are
  for (const id of [apples.id, 'c2da1db1-0000-4baa-aac2-0f4026b2453a']) {
    const transcript = agyTranscript(join(home, 'gemini/antigravity-cli'), id);
    await put(transcript, (await readFile(transcript, 'utf8')).replace(/"created_at":"[^"]+"/, `"created_at":"${now}"`));
  }
  const { asked, nameModel } = modelByFirstWord();

  const viewer = await startViewerIn(t, home, { herdr: { run: herdrTurnedOff, isQuick: false }, nameModel });
  await until(async () => asked.length >= 3 && Object.keys(JSON.parse(await readFile(join(home, 'kept/session-names.json'), 'utf8').catch(() => '{}'))).length >= 3);

  assert.deepEqual((await pageOf(viewer).ask('/api/session-names')), { isOffered: true, names: { [beans.id]: 'the beans', [apples.id]: 'the apples', [peas.id]: 'the water' } });
  assert.equal(asked.length, 3);
  assert.doesNotMatch(asked.join('\n'), /Review the branch/);
});

test('A viewer gives herdr the names, and another one when a page asks for it', async (t) => {
  const minutesAgo = (opensAt - Date.now()) / 60_000;
  const cart = session({ title: 'Cart', cwd: '/home/ann/shop', minutesAgo, said: [prompt('Fix the cart')] });
  const shown = session({ title: 'Sale', cwd: '/home/ann/shop', minutesAgo, said: [prompt('Plan the sale')] });
  let name = 'cart';
  const ask = await startRealViewer(t, { sessions: [cart, shown], herdr: { shop: { 1: { session: cart }, prices: { session: shown } } } }, { nameModel: async () => name });
  const read = async (/** @type {string} */ request) => JSON.parse((await ask(request)).text);
  const labels = async () => (await read('GET /api/herdr')).workspaces[0].tabs.map((/** @type {{ label: string }} */ { label }) => label);
  await until(async () => (await labels())[0] === 'cart');

  name = 'sale';
  const reply = await ask('POST /api/session-names/another', { session: shown.id });

  assert.deepEqual(JSON.parse(reply.text), { ok: true, name: 'sale' });
  assert.deepEqual([await labels(), (await read('GET /api/session-names')).names], [['cart', 'sale'], { [cart.id]: 'cart', [shown.id]: 'sale' }]);
});
