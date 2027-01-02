import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { JSDOM } from 'jsdom';
import { WebSocket, WebSocketServer } from 'ws';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readdirSync, readlinkSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, realpath, rm, stat, truncate, utimes, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { tempDir } from '../test-support/temp-dir.js';
import {execFileSync} from 'node:child_process';
import { agyHome, agyTranscript } from '../test-support/agy-home.js';
import { lockForReading } from '../test-support/file-system.js';
import { gitRepo } from '../test-support/git-repo.js';
import { haveHomeAt } from '../test-support/home-folder.js';
import { createHarnessSwitches } from '../server/harness-switches.js';
import { createAgyConversations } from '../server/agy-conversations.js';
import { folderAddress } from '../public/model/folder-address.js';
import { readReply } from '../public/model/herdr-commands.js';
import { isRecord } from '../public/model/narrow.js';
import { pressedAddressTold } from '../public/model/page-link.js';
import { palettes } from '../public/model/palettes.js';
import { answerMs } from '../public/view/ask-viewer.js';
import { startServer } from '../server/app.js';
import { tagOf } from '../server/http.js';
import { createSessionIndex } from '../server/sessions.js';
import { createTranscripts } from '../server/transcripts.js';
import { readCodexUsage } from '../server/usage.js';
import { createDeskFiles } from '../server/desk-files.js';
import { createDesks } from '../server/desks.js';
import { openViewerState } from '../server/viewer-state.js';
import { createVsCode } from '../server/vscode.js';
import { createOtherViewer } from '../server/other-viewer.js';
import net from 'node:net';

const emptyThread = '01a18cb3-a5fe-7523-836f-de7520188f53';
const sessionId = '3f2c9a50-1111-4222-8333-944455556666';
/** A session forked from it — a tab duplicated from the page — with no transcript of its own yet. */
const forkedSession = '6f0e1d2c-3333-4444-8555-966677788899';
const at = '2026-10-09T07:02:11.686Z';
const home = homedir();

test('stream_Should_SendLiveModelAndWindowBeforeAnyMessages', async (t) => {
  const status = { at: 1000, model: 'gpt-6-sol', contextTokens: 0, contextWindow: 1_050_000 };
  const { base, file } = await withServer(t, { sessionStatus: status });
  await writeFile(file, '');
  const next = await openStream(base, t);

  assert.deepEqual(await next(), { event: 'session-status', data: status });
});

// What is chosen is typed into a shell behind the agent's command: nothing but a model and an effort of an agent there is gets that far
test('The model that new sessions start with is kept for each agent, until it is chosen anew or taken back', async (t) => {
  const { base, port } = await withServer(t);
  const kept = async () => (await fetch(`${base}/api/start-choices`)).json();
  /** @param {unknown} told */
  const choose = async (told) => (await post(port, '/api/start-choices', pageHeaders(port), JSON.stringify(told))).status;

  const atFirst = await kept();
  const taken = [await choose({ agent: 'claude', choice: { model: 'opus', effort: 'high' } }), await choose({ agent: 'codex', choice: { model: 'gpt-test' } }), await choose({ agent: 'claude', choice: { model: 'haiku' } })];
  const chosen = await kept();
  const refused = [
    await choose({ agent: 'shell', choice: { model: 'opus' } }),
    await choose({ agent: 'claude', choice: { model: 'opus; rm -rf ~' } }),
    await choose({ agent: 'claude', choice: { model: '--resume' } }),
    await choose({ agent: 'claude', choice: { model: 'opus', effort: '$(whoami)' } }),
    await choose({ agent: 'claude' }),
  ];
  const takenBack = await choose({ agent: 'claude', choice: null });

  assert.deepEqual([atFirst, taken, chosen], [{ choices: {} }, [200, 200, 200], { choices: { codex: { model: 'gpt-test' }, claude: { model: 'haiku' } } }]);
  assert.deepEqual([refused, takenBack, await kept()], [[400, 400, 400, 400, 400], 200, { choices: { codex: { model: 'gpt-test' } } }]);
});

test('usage_Should_ShowChatGptAccount_WhenNoCodexThreadIsOpen', async (t) => {
  const usage = { fiveHour: undefined, sevenDay: { percent: 63, resetsAt: 2_000_000 }, readAt: 900 };
  const { base } = await withServer(t, { chatgptUsage: usage });

  assert.deepEqual(await (await fetch(`${base}/api/usage/codex`)).json(), { sevenDay: { percent: 63, resetsAt: 2_000_000 }, readAt: 900 });
});

// Antigravity CLI's usage, as its status line dropped it: a row of its own on the page; none read — nothing to show
test('usage_Should_ShowAgyUsage_AsItsStatusLineDroppedIt', async (t) => {
  const usage = { fiveHour: { percent: 25, resetsAt: 1_500_000 }, sevenDay: { percent: 60, resetsAt: 2_000_000 }, readAt: 900 };
  const { base } = await withServer(t, { agyUsage: usage });
  const { base: noneRead } = await withServer(t);

  assert.deepEqual([await (await fetch(`${base}/api/usage/agy`)).json(), await (await fetch(`${noneRead}/api/usage/agy`)).json()], [usage, {}]);
});
/** @param {string} uuid @param {string} text */
const promptLine = (uuid, text) =>
  `${JSON.stringify({ type: 'user', uuid, timestamp: at, cwd: 'D:\\dev\\x', promptSource: 'typed', message: { role: 'user', content: text } })}\n`;

/**
 * A fake terminal sender: records calls, sends nothing to herdr.
 * @param {string} [takenBack] - the prompt Esc takes back into the box, as if Claude had not started on it
 * @param {string | ((text: string) => boolean)} [refused] - a prompt the terminal does not take
 */
function fakeComposer(takenBack, refused) {
  /** @type {string[][]} */
  const calls = [];
  return {
    calls,
    composer: {
      /** @param {string} id @returns {Promise<import('../server/composer.js').LiveState>} */
      liveState: async (id) => {
        calls.push(['liveState', id]);
        return { state: 'live', status: 'idle', pane: 'w3D:p1', dialog: undefined, queued: [] };
      },
      /** @param {string} id @param {string} text @returns {Promise<import('../server/composer.js').SendOutcome>} */
      send: async (id, text) => {
        calls.push(['send', id, text]);
        const rejected = typeof refused === 'function' ? refused(text) : text === refused;
        return rejected ? { ok: false, error: 'not-typed' } : { ok: true, pane: 'w3D:p1' };
      },
      /** @param {string} id @param {string} text @returns {Promise<import('../server/composer.js').SendOutcome>} */
      sendNow: async (id, text) => {
        calls.push(['sendNow', id, text]);
        return { ok: true, pane: 'w3D:p1' };
      },
      /** @param {string} id @returns {Promise<import('../public/model/composer.js').ClearInputOutcome>} */
      clearInput: async (id) => {
        calls.push(['clearInput', id]);
        return { ok: true, cleared: true };
      },
      /** @param {string} id @param {string} [shown] @returns {Promise<import('../public/model/composer.js').TakeBackOutcome>} */
      takeBackQueue: async (id, shown) => {
        calls.push(shown === undefined ? ['takeBackQueue', id] : ['takeBackQueue', id, shown]);
        return { ok: true, text: 'Check the limits' };
      },
      /** @param {string} id @returns {Promise<import('../public/model/composer.js').ArchiveReply>} */
      archiveSide: async (id) => {
        calls.push(['archiveSide', id]);
        return { ok: true };
      },
      /** @param {string} id @param {import('../server/composer.js').Unanswered} [_unanswered] @returns {Promise<import('../server/composer.js').StopReply>} */
      interrupt: async (id, _unanswered) => {
        calls.push(['interrupt', id]);
        return { ok: true, pane: 'w3D:p1', prompt: takenBack };
      },
      /**
       * @param {string} id @param {import('../public/model/dialog.js').DialogAnswer} answer
       * @param {() => Promise<readonly import('../server/rewind.js').MenuMessage[]>} _menu
       * @returns {Promise<import('../server/composer.js').AnswerOutcome>}
       */
      answer: async (id, answer, _menu) => {
        calls.push(['answer', id, JSON.stringify(answer)]);
        return { ok: true };
      },
      /** @param {string} id @param {string} question @returns {Promise<import('../server/composer.js').BtwReply>} */
      btw: async (id, question) => {
        calls.push(['btw', id, question]);
        return { ok: true, answer: 'In src/config.ts.' };
      },
      /** @param {string} id @param {string} question @returns {Promise<import('../server/composer.js').BtwReply>} */
      resumeBtw: async (id, question) => {
        calls.push(['resumeBtw', id, question]);
        return { ok: true, answer: 'In src/config.ts.' };
      },
      /** @param {string} id @param {import('../server/composer.js').RewindRequest} request @returns {Promise<import('../server/rewind.js').RewindOutcome>} */
      rewind: async (id, request) => {
        calls.push(['rewind', id, JSON.stringify(request)]);
        return { ok: true, restoredPrompt: true };
      },
    },
  };
}

/** Where the session ran in herdr: the viewer tab of web, closed since. @type {import('../public/model/history.js').Place} */
const closedPlace = { workspace: 'web', tab: 'viewer', earlierTabs: [], terminal: undefined, folder: 'D:/dev/x', firstSeen: 1, lastSeen: 2, open: false, note: undefined };

/**
 * A command Claude ran in the background, as the transcript has it: the call, and the result naming its output file.
 * @param {string} output
 */
const backgroundCommand = (output) =>
  [
    { type: 'assistant', uuid: 'a2', timestamp: '2026-10-09T07:03:00.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_dev', name: 'Bash', input: { command: 'npm run dev', description: 'Start the dev server', run_in_background: true } }] } },
    { type: 'user', uuid: 'u3', timestamp: '2026-10-09T07:03:01.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_dev', content: `Command running in background with ID: bdev. Output is being written to: ${output}` }] }, toolUseResult: { stdout: '', backgroundTaskId: 'bdev' } },
  ]
    .map((entry) => `${JSON.stringify(entry)}\n`)
    .join('');

/** The account's usage as the viewer reads it: the 5-hour window and the week. */
const accountUsage = { fiveHour: { percent: 22, resetsAt: 1_000_000 }, sevenDay: { percent: 91, resetsAt: 2_000_000 }, readAt: 500 };

/** @type {import('../public/model/herdr.js').HerdrWorkspace} */
const webWorkspace = {
  id: 'w1',
  number: 1,
  label: 'web',
  status: 'working',
  activeTab: 'w1:t1',
  tabs: [{ id: 'w1:t1', number: 1, label: 'viewer', status: 'working', panes: [{ id: 'w1:p1', agent: 'claude', status: 'working', title: 'First question', session: sessionId, size: { cols: 120, rows: 40 }, activity: 7 }] }],
};

/**
 * Makes the workspace "web" with something else about its tab, or about the pane in it.
 * @param {Partial<import('../public/model/herdr.js').HerdrTab>} tab
 * @param {Partial<import('../public/model/herdr.js').HerdrPane>} pane
 * @returns {import('../public/model/herdr.js').HerdrWorkspace}
 */
const withPane = (tab, pane) => ({ ...webWorkspace, tabs: webWorkspace.tabs.map((one) => ({ ...one, ...tab, panes: one.panes.map((shown) => ({ ...shown, ...pane })) })) });

/**
 * A workspace with a second pane beside the one in its tab.
 * @param {import('../public/model/herdr.js').HerdrWorkspace} workspace
 * @param {Partial<import('../public/model/herdr.js').HerdrPane>} beside - what is other about it
 * @returns {import('../public/model/herdr.js').HerdrWorkspace}
 */
const splitInTwo = (workspace, beside) => ({ ...workspace, tabs: workspace.tabs.map((tab) => ({ ...tab, panes: tab.panes.flatMap((pane) => [pane, { ...pane, ...beside }]) })) });

/**
 * What a viewer under test is started with, and what goes on around it.
 * @typedef {object} ServerOptions
 * @property {string} [takenBack] See fakeComposer.
 * @property {string | ((text: string) => boolean)} [refused] A prompt that the terminal does not take.
 * @property {Partial<ReturnType<typeof fakeComposer>['composer']>} [terminal] What the terminal does in place of the
 *   stand-in's acts.
 * @property {() => Promise<any>} [carryOut] What comes of a command to herdr: each is done, unless told.
 * @property {import('../public/model/palettes.js').Palette} [palette]
 * @property {readonly import('../server/app.js').PublicAddress[]} [publicAddresses]
 * @property {boolean} [sessionRunning] Claude Code has the session open.
 * @property {'set' | 'none'} [editor] Whether the viewer opens files in an editor. The files it is asked to open are
 *   recorded.
 * @property {import('../server/vscode.js').VsCode | undefined} [vscode] VS Code's web server behind /vscode/.
 * @property {import('../server/language-servers.js').LanguageServers} [languageServers] It looks names up in files.
 * @property {readonly string[]} [browse] The folders whose files open by their path.
 * @property {readonly import('../server/other-viewer.js').Computer[]} [computers] The other computers whose files open here.
 * @property {string | undefined} [codexRoot] Codex's sessions folder.
 * @property {boolean} [codexInUse] Codex has a thread open.
 * @property {import('../public/model/usage.js').Usage | undefined} [chatgptUsage]
 * @property {import('../public/model/usage.js').Usage | undefined} [agyUsage]
 * @property {readonly import('../public/model/codex-models.js').CodexChoice[]} [codexModels]
 * @property {readonly import('../public/model/agy-models.js').AgyModel[]} [agyModels]
 * @property {string | undefined} [agy] agy's home.
 * @property {{ conversation: string, step: number, at: number } | undefined} [agyRewound] agy's latest rewind, from its
 *   run's log.
 * @property {import('../public/model/session-status.js').SessionStatus | undefined} [sessionStatus]
 * @property {Promise<unknown>} [statusRead] The session's status is read once this settles: a slow read.
 * @property {import('../server/api/computer.js').Power} [power]
 * @property {() => WebSocket} [connectVoice]
 * @property {string | undefined} [paneFolder] The folder of w1:p1's tab in herdr.
 * @property {string} [besideFolder] The folder of w1:p2, in that tab beside it.
 * @property {string | undefined} [resting] The session in w1:p1, whose agent is at rest there.
 * @property {readonly import('../server/sessions.js').StartedSession[]} [started] The sessions that are open, whether their
 *   transcripts are written yet or not.
 */

/**
 * @param {import('node:test').TestContext} t
 * @param {ServerOptions} [options]
 */
async function withServer(
  t,
  {
    power,
    connectVoice = () => assert.fail('No voice in this test'),
    takenBack,
    refused,
    terminal = {},
    carryOut = async () => ({ ok: true, target: '#/pane/w1:p2' }),
    palette = 'clay',
    publicAddresses = [],
    sessionRunning = true,
    editor = 'set',
    vscode = undefined,
    languageServers = { lookUp: async () => ({ ok: false, error: 'no-server' }), close: () => undefined },
    browse = [],
    computers = [],
    codexRoot = undefined,
    codexInUse = false,
    chatgptUsage = undefined,
    agyUsage = undefined,
    codexModels = [],
    agyModels = [],
    agy = undefined,
    agyRewound = undefined,
    sessionStatus = undefined,
    statusRead = Promise.resolve(),
    paneFolder = undefined,
    besideFolder,
    resting = undefined,
    started = [],
  } = {},
) {
  const root = tempDir('csv-');
  // the folders the sessions started in, for their desks: the session and one beside it in x, another in y
  const work = tempDir('server-desks-');
  for (const folder of ['x', 'y']) await mkdir(join(work, folder));
  /** @type {Record<string, import('../server/desks.js').SessionPlace>} */
  const places = {
    [sessionId]: { startedIn: join(work, 'x'), workspace: undefined },
    '3f2c9a50-1111-4222-8333-944455557777': { startedIn: join(work, 'x'), workspace: undefined },
    '3f2c9a50-1111-4222-8333-944455558888': { startedIn: join(work, 'y'), workspace: undefined },
  };
  /** @type {string[]} */
  const deskLookups = [];
  const desks = createDesks({
    registry: join(work, 'desks.json'), files: createDeskFiles(),
    place: async (id) => {
      deskLookups.push(id);
      return places[id];
    },
  });
  const project = join(root, 'D--dev-x');
  await mkdir(project);
  const file = join(project, `${sessionId}.jsonl`);
  await writeFile(file, promptLine('u1', 'First question'));
  const { composer, calls } = fakeComposer(takenBack, refused);
  // herdr puts every listed session into the workspace "web", whose one tab runs the session
  // its commands are recorded, and each done
  /** @type {[name: string, parts: object][]} */
  const carriedOut = [];
  const workspaceShown = () => {
    if (besideFolder !== undefined) return splitInTwo(withPane({ folder: paneFolder ?? root }, {}), { id: 'w1:p2', folder: besideFolder, session: undefined });
    if (paneFolder !== undefined) return withPane({ folder: paneFolder }, { agent: 'codex', session: emptyThread });
    return resting === undefined ? webWorkspace : withPane({}, { status: 'done', session: resting });
  };
  let looks = 0;
  /** The workspace that the sessions are in. */
  let workspace = 'web';
  /** @type {import('../server/app.js').ServerParts['herdrView']} */
  const herdrView = {
    workspacesOf: async (listed) => ({ herdr: true, sessions: Object.fromEntries(listed.map(({ id }) => [id, workspace])), icons: {} }),
    layout: async () => {
      looks += 1;
      return { herdr: true, workspaces: [workspaceShown()] };
    },
    history: async () => ({ [sessionId]: { ...closedPlace, workspace } }),
    carryOut: async (name, parts) => {
      carriedOut.push([name, parts]);
      return readReply(name, await carryOut());
    },
    changedBy: async (act) => {
      const outcome = await act();
      calls.push(['herdr looked at anew']);
      return outcome;
    },
  };
  // A pane's terminal shows one screen and closes; the keys typed into a pane are recorded
  /** @type {Parameters<ReturnType<typeof import('../server/terminal.js').createTerminals>['type']>[]} */
  const typed = [];
  /** @type {Pick<ReturnType<typeof import('../server/terminal.js').createTerminals>, 'stream' | 'type'>} */
  const terminals = {
    stream: async (pane, send) => {
      send('screen', { text: `\u001b[32m${pane}\u001b[0m $` });
      send('gone', { missing: false });
    },
    type: async (...keys) => {
      typed.push(keys);
      return { ok: true };
    },
  };
  // the editor opens what is asked; a file named missing.cs is not there
  /** @type {(string | number)[][]} */
  const opened = [];
  /** @type {import('../server/editor.js').OpenEditor} */
  const openEditor = async (path, line) => {
    if (path.endsWith('missing.cs')) return { ok: false, error: 'not-a-file' };
    opened.push([path, line]);
    return { ok: true };
  };
  // the file manager opens what is asked
  /** @type {import('../server/file-manager.js').FileManagerTarget[]} */
  const shownInFileManager = [];
  const sessions = createSessionIndex(root, {
    summaryBudgetMs: 1500,
    missRetryMs: 0,
    codexRoot,
    started: async () => started,
    agy: agy === undefined ? undefined : createAgyConversations(agy),
  });
  /** @param {string} agent @returns {import('../server/agents.js').Agent['commands']} */
  const commandsOf = (agent) => async (folder) => [{ name: `/${agent}`, hint: '', about: folder ?? 'nowhere', source: 'built-in' }];
  /** @type {import('../server/app.js').ServerParts['agents']} */
  const agents = {
    claude: {
      holds: async (id) => sessionRunning && id === sessionId,
      statusOf: async (id) => {
        await statusRead;
        return id === sessionId ? sessionStatus : undefined;
      },
      commands: commandsOf('claude'),
      usage: async () => accountUsage,
    },
    agy: { holds: async () => false, commands: commandsOf('agy'), usage: async () => agyUsage, models: async () => agyModels },
    codex: {
      holds: async () => false,
      commands: commandsOf('codex'),
      usage: () => readCodexUsage({ account: async () => chatgptUsage, isInUse: async () => codexInUse, written: sessions.codexUsage }),
      models: async () => codexModels,
    },
  };
  const state = openViewerState(root);
  const server = await startServer({
    host: '127.0.0.1',
    port: 0,
    publicAddresses,
    palette,
    about: { name: 'claude-code-webview', version: '9.9.9' },
    sessions,
    agents,
    transcripts: createTranscripts({
      index: sessions,
      forkedFrom: async (id) => (id === forkedSession ? sessionId : undefined),
      agyRewound: async (conversation) => (agyRewound?.conversation === conversation ? { step: agyRewound.step, at: agyRewound.at } : undefined),
    }),
    herdrView,
    composer: { ...composer, ...terminal },
    terminals,
    tabMemory: async (tabs) => Object.fromEntries(tabs.map(({ id, panes }) => [id, panes.length * 1024])),
    state,
    desks,
    computer: {
      system: { read: async () => ({ cpu: 31, memory: { used: 24_000, total: 32_000 }, gpu: undefined }) },
      processes: { read: async (by) => [{ pid: 4120, name: `node by ${by}`, cpu: 12, memory: 104_857_600, gpu: by === 'gpu' ? 3 : undefined }] },
      openInFileManager: async (target) => (shownInFileManager.push(target), true),
      openInEditor: editor === 'set' ? openEditor : undefined,
      vscode,
      power,
    },
    browse,
    computers,
    languageServers,
    harness: { of: async () => undefined, textAt: async () => undefined },
    harnessSwitches: createHarnessSwitches({ claudeFolder: root, hooksOff: state.hooksOff, askCodex: () => Promise.reject(new Error('Codex is not asked in these tests')) }),
    naming: undefined,
    connectCodex: connectVoice,
    pollMs: 30,
    changesEveryMs: 40,
  });
  t.after(() => {
    server.close();
    state.close();
  });
  return { file, root, work, base: `http://127.0.0.1:${server.port}`, port: server.port, calls, typed, carriedOut, opened, shownInFileManager, deskLookups, looksAtHerdr: () => looks, moveSessionsTo: (/** @type {string} */ name) => (workspace = name) };
}

/**
 * POST to the server with headers set by hand (fetch in Node does not pass all of them through).
 * @param {number} port
 * @param {string} path
 * @param {Record<string, string>} headers
 * @param {string} body
 * @returns {Promise<{ status: number | undefined, body: string }>}
 */
function post(port, path, headers, body) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path, method: 'POST', headers }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        text += chunk;
      });
      response.on('end', () => resolve({ status: response.statusCode, body: text }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

/** @param {number} port */
const pageHeaders = (port) => ({ 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, 'x-viewer': '1' });

test('send_Should_PassTextFromViewerPageToSessionTerminal', async (t) => {
  const { port, calls } = await withServer(t);

  const response = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Go on' }));

  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(response.body), { ok: true, pane: 'w3D:p1' });
  assert.deepEqual(calls, [['send', sessionId, 'Go on']]);
});

// A prompt sent again under the id it went by — its reply lost while the page was out of reach — is typed once, the
// reply it had given back
test('send_Should_TypePromptOnce_When_SentAgainUnderItsId', async (t) => {
  const { port, calls } = await withServer(t);
  const body = JSON.stringify({ session: sessionId, text: 'Go on', id: 'p-1' });

  const replies = [await post(port, '/api/send', pageHeaders(port), body), await post(port, '/api/send', pageHeaders(port), body)];

  assert.deepEqual(
    { replies: replies.map((reply) => JSON.parse(reply.body)), calls },
    { replies: [{ ok: true, pane: 'w3D:p1' }, { ok: true, pane: 'w3D:p1' }], calls: [['send', sessionId, 'Go on']] },
  );
});

// A page takes a prompt back into its box: from then on it may be sent from there, so nothing is typed under the id it went by,
// a request for it that was long on its way, or another tab's, notwithstanding
test('A prompt taken back is not typed any more under its id, whether it was told before or not; one that was typed is told as it went', async (t) => {
  const { port, calls } = await withServer(t, { refused: 'Drop it all' });
  /** @param {string} address @param {object} told */
  const tell = async (address, told) => JSON.parse((await post(port, address, pageHeaders(port), JSON.stringify({ session: sessionId, ...told }))).body);

  const typed = await tell('/api/send', { id: 'p-1', text: 'Go on' });
  const backs = [await tell('/api/send/back', { id: 'p-1' }), await tell('/api/send/back', { id: 'p-2' })];
  const late = [await tell('/api/send', { id: 'p-2', text: 'Never mind' }), await tell('/api/send/back', { id: 'p-2' })];
  const refused = await tell('/api/send', { id: 'p-3', text: 'Drop it all', refusalStands: true });
  const again = await tell('/api/send', { id: 'p-3', text: 'Go on then' });
  const unnamed = await post(port, '/api/send/back', pageHeaders(port), JSON.stringify({ session: sessionId }));

  const isBack = { ok: true, isBack: true };
  assert.deepEqual([backs, late], [[typed, isBack], [isBack, isBack]]);
  assert.deepEqual([refused, again], [{ ok: false, error: 'not-typed' }, isBack]);
  assert.deepEqual(calls, [['send', sessionId, 'Go on'], ['send', sessionId, 'Drop it all']]);
  assert.equal(unnamed.status, 400);
});

// a menu may stay open in the terminal for a night, and the ids of the prompts typed before are few enough
test('A prompt that waits is told of again and again while its agent asks something, and goes under its id at last; no other one refused so does', async (t) => {
  /** @type {import('../server/composer.js').SendOutcome} */
  let outcome = { ok: false, error: 'asking' };
  const { port, root } = await withServer(t, { terminal: { send: async () => outcome } });
  /** @param {object} told */
  const tell = async (told) => JSON.parse((await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Go on', refusalStands: true, ...told }))).body);

  const whileAsking = [await tell({ id: 'p-1', waits: true }), await tell({ id: 'p-1', waits: true }), await tell({ id: 'p-2' })];
  outcome = { ok: true, pane: 'w3D:p1' };
  const answered = [await tell({ id: 'p-1', waits: true }), await tell({ id: 'p-2' })];

  const asking = { ok: false, error: 'asking' };
  assert.deepEqual([whileAsking, answered], [[asking, asking, asking], [outcome, { ok: true, isBack: true }]]);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(root, 'prompts-sent.json'), 'utf8'))), [`${sessionId} p-2`, `${sessionId} p-1`]);
});

test('A prompt taken back while it is being typed is told as it went; refused just then, it is not typed any more', async (t) => {
  /** @type {readonly import('../server/composer.js').SendOutcome[]} */
  const outcomes = [{ ok: true, pane: 'w3D:p1' }, { ok: false, error: 'not-typed' }];
  for (const outcome of outcomes) {
    let typed = 0;
    /** @type {() => void} */
    let isTyped = () => undefined;
    const typing = new Promise((done) => (isTyped = () => done(undefined)));
    const send = async () => {
      typed += 1;
      await typing;
      return outcome;
    };
    const { port } = await withServer(t, { terminal: { send } });
    /** @param {string} address */
    const tell = async (address) => JSON.parse((await post(port, address, pageHeaders(port), JSON.stringify({ session: sessionId, id: 'p-1', text: 'Go on' }))).body);

    const sending = tell('/api/send');
    while (typed === 0) await new Promise((done) => setImmediate(done));
    const takingBack = tell('/api/send/back');
    isTyped();
    const told = [await sending, await takingBack];
    await tell('/api/send');

    assert.deepEqual([told[1], typed], [outcome.ok ? told[0] : { ok: true, isBack: true }, 1]);
  }
});

// Sent now — Ctrl+Enter on the page while Claude works — the text and what waits in the queue go at once, an empty box
// sending the queue alone
test('send_Should_SendNow_WhenPageAsks', async (t) => {
  const { port, calls } = await withServer(t);

  const replies = await Promise.all([
    post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Stop and check the logs', now: true })),
    post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: '', now: true })),
  ]);

  assert.deepEqual({ statuses: replies.map(({ status }) => status), calls: calls.toSorted() }, { statuses: [200, 200], calls: [['sendNow', sessionId, ''], ['sendNow', sessionId, 'Stop and check the logs']] });
});

// A side question from the page goes to the session's terminal, and its answer comes back to the page
test('btw_Should_PassSideQuestionFromViewerPage_And_GiveAnswerBack', async (t) => {
  const { port, calls } = await withServer(t);

  const response = await post(port, '/api/btw', pageHeaders(port), JSON.stringify({ session: sessionId, question: 'Where is the retry limit?' }));

  assert.deepEqual({ status: response.status, body: JSON.parse(response.body) }, { status: 200, body: { ok: true, answer: 'In src/config.ts.' } });
  assert.deepEqual(calls, [['btw', sessionId, 'Where is the retry limit?']]);
});

/** What is done in herdr or in a terminal, which takes its time: its turn there, an agent that ends, a summary written for minutes. */
const takesItsTime = [
  { what: 'A side question', path: '/api/btw', told: { question: 'Which limit?' } },
  { what: 'A rewind', path: '/api/rewind', told: { prompt: 'u1', action: 'conversation' } },
  { what: 'The archiving of a side conversation', path: '/api/side/archive', told: {} },
  { what: 'A command to herdr', path: '/api/herdr/restartSession', told: { variables: 'none', launcher: 'as-it-ran' } },
];
for (const { what, path, told } of takesItsTime) {
  // a page takes a request of which nothing comes for lost, and so does a proxy in front of the viewer
  test(`${what} under way says so twice in the time a page waits for a sign of it, until it is done`, async (t) => {
    /** @type {((outcome: { ok: true }) => void) | undefined} */
    let end;
    /** @returns {Promise<any>} */
    const underWay = () => new Promise((resolve) => (end = resolve));
    const { port } = await withServer(t, { terminal: { btw: underWay, rewind: underWay, archiveSide: underWay }, carryOut: underWay });
    t.mock.timers.enable({ apis: ['setInterval'] });
    const reply = post(port, path, pageHeaders(port), JSON.stringify({ session: sessionId, ...told }));
    while (end === undefined) await new Promise((resolve) => setTimeout(resolve, 5));

    t.mock.timers.tick(answerMs);
    end({ ok: true });

    assert.match((await reply).body, /^ {2,}\{"ok":true\}$/);
  });
}

test('What the viewer fails at while its reply was under way is told as that, and why is in its log', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const why = new Error('The disk is full');
  const { port } = await withServer(t, { carryOut: () => Promise.reject(why) });

  const reply = await askFor(port, 'closeTab', { tab: 'w1:t1' });

  assert.deepEqual(JSON.parse(reply.body), { ok: false, error: 'viewer-failed' });
  assert.deepEqual(logged.mock.calls.map(({ arguments: [, error] }) => error), [why]);
});

// The page asking again for its side question — its request lost — gets the answer of the one asked, not a question
// asked anew
test('btw_Should_ResumeSideQuestionAskedBefore_When_PageAsksAgain', async (t) => {
  const { port, calls } = await withServer(t);

  const response = await post(port, '/api/btw', pageHeaders(port), JSON.stringify({ session: sessionId, question: 'Where is the retry limit?', resume: true }));

  assert.deepEqual({ status: response.status, body: JSON.parse(response.body), calls }, { status: 200, body: { ok: true, answer: 'In src/config.ts.' }, calls: [['resumeBtw', sessionId, 'Where is the retry limit?']] });
});

/** A command asked for by the page. @param {number} port @param {string} name @param {unknown} told @param {Record<string, string>} [headers] */
const askFor = (port, name, told, headers = pageHeaders(port)) => post(port, `/api/herdr/${name}`, headers, JSON.stringify(told));

// What each command takes, and what of it is refused, is its description's (herdr-commands.test.js)
test('A command of the page is carried out by the view of herdr, and what came of it is told', async (t) => {
  const { port, carriedOut } = await withServer(t);

  const replies = [await askFor(port, 'renameTab', { tab: 'w1:t1', label: 'viewer' }), await askFor(port, 'duplicateTab', { tab: 'w1:t1' })];

  assert.deepEqual(replies.map(({ status, body }) => [status, JSON.parse(body)]), [[200, { ok: true }], [200, { ok: true, target: '#/pane/w1:p2' }]]);
  assert.deepEqual(carriedOut, [['renameTab', { tab: 'w1:t1', label: 'viewer' }], ['duplicateTab', { tab: 'w1:t1' }]]);
});

test('What is no command, or cannot be read as one, is refused in plain words and not carried out', async (t) => {
  const { port, carriedOut } = await withServer(t);

  const refused = [await askFor(port, 'closeTab', { tab: '../w1 t1' }), await askFor(port, 'restartSession', { session: sessionId, variables: 'none', launcher: 'as-it-ran', compactAt: '800K; rm -rf ~' }), await askFor(port, 'reboot', { tab: 'w1:t1' }), await askFor(port, '', {})];

  assert.deepEqual(refused.map(({ status, body }) => [status, body]), [[400, 'Bad tab'], [400, 'Bad compactAt'], [404, 'Not found'], [404, 'Not found']]);
  assert.deepEqual(carriedOut, []);
});

test('A command is taken from a page of the viewer alone', async (t) => {
  const { port, carriedOut } = await withServer(t);
  const { origin, ...withoutOrigin } = pageHeaders(port);

  const forged = await Promise.all(
    [{ ...withoutOrigin, origin: 'https://evil.example' }, withoutOrigin, { ...withoutOrigin, origin, 'x-viewer': '' }, { ...withoutOrigin, origin, 'content-type': 'text/plain' }].map((headers) => askFor(port, 'closeTab', { tab: 'w1:t1' }, headers)),
  );

  assert.deepEqual([forged.map(({ status }) => status), carriedOut], [[403, 403, 403, 403], []]);
});

// It asks for a command where the viewer took it then, until it is reloaded
test('A page from before the viewer was updated is refused in plain words, nothing done for it', async (t) => {
  const { port, carriedOut } = await withServer(t);
  /** @type {readonly [address: string, told: unknown][]} */
  const asked = [
    ['/api/tab/rename', { tab: 'w1:t1', label: 'viewer' }],
    ['/api/workspace/close', { workspace: 'w1' }],
    ['/api/herdr/hide', { pane: 'w1:p1' }],
    ['/api/herdr/show', {}],
    ['/api/session/restart', { session: sessionId, variables: 'none', launcher: 'as-it-ran' }],
    ['/api/history/reopen', { session: sessionId }],
  ];

  const replies = await Promise.all(asked.map(([address, told]) => post(port, address, pageHeaders(port), JSON.stringify(told))));

  assert.deepEqual(replies.map(({ status, body }) => [status, body]), [[400, 'Bad session id'], [400, 'Bad session id'], [404, 'Not found'], [404, 'Not found'], [404, 'Not found'], [404, 'Not found']]);
  assert.deepEqual(carriedOut, []);
});

test('The page is told where an agy session compacts, null for one kept at its own', async (t) => {
  const { base, root } = await withServer(t);
  await writeFile(join(root, 'agy-compact.json'), JSON.stringify({ [sessionId]: '800K' }));

  const told = await Promise.all([sessionId, forkedSession].map(async (session) => (await fetch(`${base}/api/agy-compact?session=${session}`)).json()));

  assert.deepEqual(told, [{ compactAt: '800K' }, { compactAt: null }]);
});

// Lucide's icons to pick a workspace's from come from the viewer itself: the sprite they are drawn from, the words they
// are found by
test('page_Should_GetLucideIconsAndTheirWords_FromTheViewer', async (t) => {
  const { port } = await withServer(t);

  const sprite = await rawGet(port, '/vendor/lucide/sprite.svg', {});
  const tags = await rawGet(port, '/vendor/lucide/tags.json', {});

  /** @type {unknown} */
  const words = tags.status === 200 ? JSON.parse(tags.body.toString('utf8')) : undefined;
  assert.deepEqual(
    { statuses: [sprite.status, tags.status], wallet: /<symbol[^>]*id="wallet"/.test(sprite.body.toString('utf8')), finance: typeof words === 'object' && words !== null && 'wallet' in words && Array.isArray(words.wallet) && words.wallet.includes('finance') },
    { statuses: [200, 200], wallet: true, finance: true },
  );
});

// A workspace's icon is drawn from its own file, the page asking for those it draws rather than the whole set; a name
// that is not an icon's — another of the package's files, one outside it — finds nothing
test('page_Should_GetALucideIconOnItsOwn_AndNothingElseUnderItsIcons', async (t) => {
  const { port } = await withServer(t);

  const wallet = await rawGet(port, '/vendor/lucide/icons/wallet.svg', {});
  const strangers = await Promise.all(['/vendor/lucide/icons/..%2Fpackage.json', '/vendor/lucide/icons/..%2F..%2Fmarked%2Fpackage.json', '/vendor/lucide/icons/no-such-icon.svg', '/vendor/lucide/icons/wallet.json'].map((path) => rawGet(port, path, {})));

  assert.deepEqual(
    { status: wallet.status, type: wallet.headers['content-type'], drawn: /^<svg[^>]*lucide-wallet/m.test(wallet.body.toString('utf8')), strangers: strangers.map((reply) => reply.status) },
    { status: 200, type: 'image/svg+xml', drawn: true, strangers: [404, 404, 404, 404] },
  );
});

// A page file's tag follows what is in it, not when it was written: an update of the viewer writes every file anew,
// and a page that kept the file is told it has not changed, by the tag it kept, as long as what is in it has not
test('A page file is tagged by what is in it alone', async (t) => {
  const { port, build } = await withPage(t);
  const wallet = await readFile(fileURLToPath(import.meta.resolve('lucide-static/icons/wallet.svg')));

  const first = await rawGet(port, `/b/${build}/vendor/lucide/icons/wallet.svg`, {});
  const asked = await rawGet(port, `/b/${build}/vendor/lucide/icons/wallet.svg`, { 'If-None-Match': String(first.headers.etag) });

  assert.deepEqual({ tag: first.headers.etag, statuses: [first.status, asked.status] }, { tag: tagOf(wallet), statuses: [200, 304] });
});

// A page of the build before is open still, or comes from the browser's store: a file of this build in the place of one of its
// own would be kept among them, and the page put together of two builds. Not even "not changed" may be said
test('A file is refused under the address of another build, with the tag of this one too', async (t) => {
  const { port, build } = await withPage(t);
  const { headers: { etag: tag } } = await rawGet(port, `/b/${build}/app.js`, {});
  /** @param {string} path @param {Record<string, string>} [headers] */
  const ofAnother = async (path, headers = {}) => {
    const { status, headers: { 'cache-control': kept } } = await rawGet(port, `/b/0123abcd${path}`, headers);
    return [status, kept];
  };

  const refused = await Promise.all([ofAnother('/app.js'), ofAnother('/app.js', { 'If-None-Match': String(tag) }), ofAnother('/vendor/marked.js'), ofAnother('/vendor/file-icons/theme.json')]);

  assert.deepEqual(refused, Array(4).fill([404, 'no-store']));
});

// An answer to a question goes to the session's terminal as the page gives it: to which question, what was pressed there, one's
// own words. Keys are taken from no page — one still open from before an update sends them — nor words that would press Enter
test('dialog_Should_PassAnswerFromViewerPage_And_RefuseKeys', async (t) => {
  const { port, calls } = await withServer(t);
  const ask = (/** @type {object} */ body) => post(port, '/api/dialog', pageHeaders(port), JSON.stringify({ session: sessionId, ...body }));
  const own = { dialog: 'which-colour', pressed: { option: 2 }, words: 'Purple' };
  const onward = { dialog: 'which-colour', pressed: { way: 1 }, words: '' };

  const answered = await ask(own);
  await ask(onward);
  const refused = await Promise.all(
    [
      { steps: [{ key: '1' }], shown: '[["Which colour?"],[["1","Red",null,null,true]],null,null]' },
      { ...own, words: 'two\nlines' },
      { ...own, words: ['Purple'] },
      { ...own, pressed: { key: 'ctrl+c' } },
      { pressed: own.pressed },
    ].map(ask),
  );

  assert.deepEqual(
    { answered: [answered.status, JSON.parse(answered.body)], refused: refused.map((reply) => reply.status), calls },
    { answered: [200, { ok: true }], refused: [400, 400, 400, 400, 400], calls: [['answer', sessionId, JSON.stringify(own)], ['answer', sessionId, JSON.stringify(onward)]] },
  );
});

// The page learns where sessions ran in herdr, closed ones included, to find them and open them again
test('history_Should_TellWhereSessionsRanInHerdr', async (t) => {
  const { base } = await withServer(t);

  const response = await fetch(`${base}/api/history`);

  assert.deepEqual({ status: response.status, history: await response.json() }, { status: 200, history: { [sessionId]: { workspace: 'web', tab: 'viewer', earlierTabs: [], folder: 'D:/dev/x', firstSeen: 1, lastSeen: 2, open: false } } });
});

// The page learns what a session runs in the background; what still ran when Claude Code closed the session was cut
// short with it
test('tasks_Should_TellWhatSessionRunsInBackground', async (t) => {
  const open = await withServer(t);
  const output = join(open.root, 'bdev.output');
  await writeFile(output, 'ready on :3000\n');
  await appendFile(open.file, backgroundCommand(output));
  const closed = await withServer(t, { sessionRunning: false });
  await appendFile(closed.file, backgroundCommand(join(closed.root, 'gone.output')));

  const replies = await Promise.all([open, closed].map(async ({ base }) => (await fetch(`${base}/api/tasks?session=${sessionId}`)).json()));

  const started = { id: 'toolu_dev', kind: 'shell', title: 'Start the dev server', detail: 'npm run dev', startedAt: '2026-10-09T07:03:00.000Z', taskId: 'bdev' };
  assert.deepEqual(replies, [[{ ...started, state: 'running', hasOutput: true }], [{ ...started, state: 'interrupted', hasOutput: false }]]);
});

// The page asks for a session's tasks every few seconds while one runs, and a long session has a hundred and more: a
// list as it was comes back as 304 with nothing in it, by the tag of its last reply in a header of the viewer's own too
// — Cloudflare does not pass ETag on to Safari; a list that changed comes whole
test('tasks_Should_AnswerUnchangedListWithNotModified', async (t) => {
  const { port, root, file } = await withServer(t);
  await appendFile(file, backgroundCommand(join(root, 'bdev.output')));
  const at = `/api/tasks?session=${sessionId}`;

  const first = await rawGet(port, at, {});
  const tag = String(first.headers['x-viewer-tag']);
  const again = await rawGet(port, at, { 'if-none-match': tag });
  await appendFile(file, backgroundCommand(join(root, 'blint.output')).replaceAll('toolu_dev', 'toolu_lint').replaceAll('bdev', 'blint'));
  const changed = await rawGet(port, at, { 'if-none-match': tag });

  assert.deepEqual(
    { first: first.status, again: [again.status, again.body.length], changed: [changed.status, JSON.parse(changed.body.toString('utf8')).length] },
    { first: 200, again: [304, 0], changed: [200, 2] },
  );
});

/**
 * Sets a subagent of the session's going in the background, "Find the routes".
 * @param {string} file - the session's transcript
 * @returns {Promise<(when: Date) => Promise<void>>} has the subagent write to its own transcript last at that time
 */
async function launchSubagent(file) {
  const folder = join(file.replace(/[.]jsonl$/, ''), 'subagents');
  await mkdir(folder, { recursive: true });
  const transcript = join(folder, 'agent-aroutes.jsonl');
  await writeFile(transcript, '{}');
  const call = { type: 'assistant', uuid: 'a3', timestamp: '2026-10-09T07:04:00.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_routes', name: 'Agent', input: { description: 'Find the routes', subagent_type: 'Explore', prompt: 'Find them' } }] } };
  const launched = { type: 'user', uuid: 'u4', timestamp: '2026-10-09T07:04:01.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_routes', content: 'Async agent launched successfully.' }] }, toolUseResult: { status: 'async_launched', isAsync: true, agentId: 'aroutes' } };
  await appendFile(file, `${JSON.stringify(call)}\n${JSON.stringify(launched)}\n`);
  return (when) => utimes(transcript, when, when);
}

// A subagent at work tells when it last wrote to its transcript: one silent for long has likely stopped without a word
test('tasks_Should_TellWhenSubagentLastWrote', async (t) => {
  const { file, base } = await withServer(t);
  const wroteAt = await launchSubagent(file);
  await wroteAt(new Date('2026-10-09T07:10:00.000Z'));

  const tasks = await (await fetch(`${base}/api/tasks?session=${sessionId}`)).json();

  assert.deepEqual(tasks, [{ id: 'toolu_routes', kind: 'agent', title: 'Find the routes', detail: 'Explore', startedAt: '2026-10-09T07:04:00.000Z', state: 'running', taskId: 'aroutes', hasOutput: false, lastActiveAt: '2026-10-09T07:10:00.000Z' }]);
});

// A command's output in the background, as it grows: the page reads on from where it stopped; only the session's own
// background commands are read
test('taskOutput_Should_ReadCommandOutputOnFromWherePageStopped', async (t) => {
  const { root, file, base } = await withServer(t);
  const output = join(root, 'bdev.output');
  await writeFile(output, 'compiling\n');
  await appendFile(file, backgroundCommand(output));

  const first = await (await fetch(`${base}/api/tasks/output?session=${sessionId}&task=toolu_dev`)).json();
  await appendFile(output, 'ready on :3000\n');
  const next = await (await fetch(`${base}/api/tasks/output?session=${sessionId}&task=toolu_dev&from=10`)).json();
  const other = await fetch(`${base}/api/tasks/output?session=${sessionId}&task=toolu_other`);

  assert.deepEqual([first, next, other.status], [{ text: 'compiling\n', from: 0, size: 10 }, { text: 'ready on :3000\n', from: 10, size: 25 }, 404]);
});

/**
 * Has an agy that asked a subagent for a review of the cart, and waits for its report. The subagent is a conversation of its own,
 * and the session list leaves it out once agy tells whose it is.
 */
async function agyWithSubagent() {
  const [parent, subagent] = ['9342f993-b892-4839-845d-ce2d261b092e', '5f0c2b7e-1111-4222-8333-944455556666'];
  const folder = 'file:///D:/dev/shop';
  const home = await agyHome({
    conversations: [
      { id: parent, request: 'Ask for a review of the cart', summary: { title: 'Cart review', folder } },
      { id: subagent, request: 'Review the cart', summary: { title: 'Reviewing the cart', folder, depth: 1, parent } },
    ],
    typedIn: [parent],
  });
  /** Writes the parent's next steps. @param {readonly Record<string, unknown>[]} steps */
  const write = (steps) => appendFile(agyTranscript(home, parent), steps.map((step) => `${JSON.stringify({ status: 'DONE', created_at: '2026-11-10T06:35:01Z', ...step })}\n`).join(''));
  await write([
    { step_index: 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'invoke_subagent', args: { Prompt: 'Review the cart', Role: 'Cart reviewer', TypeName: 'research' } }] },
    { step_index: 2, type: 'GENERIC', content: `Created the following subagent:\n{\n  "conversationId": "${subagent}"\n}\n` },
  ]);
  return { home, parent, subagent, write };
}

// The parent rests until the subagent's report comes. It is shown at work while the subagent writes, and its task tells when the
// subagent wrote last
test('herdr_Should_ShowAgyAtWork_While_TheSubagentItWaitsForWrites', async (t) => {
  const { home, parent, subagent, write } = await agyWithSubagent();
  const { base } = await withServer(t, { agy: home, resting: parent });
  const read = async (/** @type {string} */ path) => (await fetch(base + path)).json();
  const shown = async () => (await read('/api/herdr')).workspaces[0].tabs[0].panes[0].status;

  const [task] = await read(`/api/tasks?session=${parent}`);
  const waiting = await shown();
  await write([{ step_index: 3, type: 'SYSTEM_MESSAGE', content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-11-10T06:36:00Z sender=${subagent} priority=normal content=The cart is right.\n</SYSTEM_MESSAGE>` }]);
  const reported = await shown();

  assert.deepEqual({ lastActiveAt: task.lastActiveAt, waiting, reported }, { lastActiveAt: (await stat(agyTranscript(home, subagent))).mtime.toISOString(), waiting: 'working', reported: 'done' });
});

// The row of the call that set agy's subagent going opens the subagent's own conversation, as the row of one of Claude Code's does.
// A command at work in the background is no subagent, and of one that was only just called agy has not told yet which it is
test('subagents_Should_OpenFromTheFeedOfAgy_ByTheCallsThatSetThemGoing', async (t) => {
  const { home, parent, subagent, write } = await agyWithSubagent();
  await write([
    { step_index: 3, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm run dev' } }, { name: 'invoke_subagent', args: { Prompt: 'Review the till', Role: 'Till reviewer' } }] },
    { step_index: 4, type: 'GENERIC', content: `Tool is running as a background task with task id: ${parent}/task-4\nTask logs are available at: file:///D:/dev/shop/x.log` },
  ]);
  const { base } = await withServer(t, { agy: home });

  const subagents = await (await fetch(`${base}/api/subagents?session=${parent}`)).json();
  const feed = await (await openStream(base, t, `&agent=${subagent}`, parent))();
  const entry = await fetch(`${base}/api/entry?session=${parent}&agent=${subagent}&at=0`);

  assert.deepEqual(subagents, [{ agentId: subagent, toolUseId: 'agy-1-0', agentType: 'research', description: 'Cart reviewer' }]);
  assert.deepEqual([uuids(feed), (await entry.json()).message], [['agy-0'], { role: 'user', content: 'Review the cart' }]);
});

// A transcript may be another user's, or held by another program: its error was the answer to every page, for all of herdr. The
// agent is shown as herdr tells it then, with no word of how its last answer ended. The log tells of each of the two once
test('A transcript that cannot be read leaves herdr and its tabs shown', async (t) => {
  const { file, base } = await withServer(t, { resting: sessionId });
  await launchSubagent(file);
  const logged = t.mock.method(console, 'error', () => undefined);
  /** @param {string} address */
  const read = async (address) => {
    const reply = await fetch(base + address);
    return reply.ok ? reply.json() : reply.status;
  };
  const shown = async () => ({ status: (await read('/api/herdr')).workspaces?.[0].tabs[0].panes[0].status, endings: await read('/api/tabs/endings') });

  const letGo = lockForReading(t, file);
  const held = [await shown(), await shown()];
  letGo();

  assert.deepEqual({ held, then: (await shown()).status }, { held: Array(2).fill({ status: 'done', endings: {} }), then: 'working' });
  assert.deepEqual(logged.mock.calls.map(({ arguments: [said] }) => String(said).includes(sessionId)), [true, true]);
});

// The page tells whether it is opened on the viewer's own computer: it asks the viewer at 127.0.0.1 which instance
// answers there — from its public address as well — and learns whether the viewer has an editor to open files in, and
// how its computer parts a path
test('machine_Should_NameViewerInstance_ToItsOwnPagesOnly', async (t) => {
  const publicAddresses = [{ origin: 'https://viewer.example.com', host: 'viewer.example.com' }];
  const { port } = await withServer(t, { publicAddresses });
  const bare = await withServer(t, { editor: 'none' });

  const [own, again, foreign, plain] = await Promise.all([
    rawGet(port, '/api/machine', { origin: 'https://viewer.example.com' }),
    rawGet(port, '/api/machine', {}),
    rawGet(port, '/api/machine', { origin: 'https://evil.example.com' }),
    rawGet(bare.port, '/api/machine', {}),
  ]);

  const told = JSON.parse(own.body.toString());
  assert.deepEqual(
    { told, sameAgain: JSON.parse(again.body.toString()).instance === told.instance, allowed: own.headers['access-control-allow-origin'], foreign: foreign.headers['access-control-allow-origin'], plain: JSON.parse(plain.body.toString()).editor },
    { told: { instance: told.instance, port, editor: true, vscode: false, separator: sep, browse: [], computers: [] }, sameAgain: true, allowed: 'https://viewer.example.com', foreign: undefined, plain: false },
  );
  assert.match(told.instance, /^[0-9a-f-]{36}$/);
});

// A file of the panel opens in the editor at its line; a file that is gone, or a viewer without an editor, opens nothing
test('openInEditor_Should_OpenFileAtLine_WhenViewerHasEditor', async (t) => {
  const { port, opened } = await withServer(t);
  const bare = await withServer(t, { editor: 'none' });
  const ask = (/** @type {number} */ at, /** @type {unknown} */ body) => post(at, '/api/open-in-editor', pageHeaders(at), JSON.stringify(body));

  const replies = await Promise.all([ask(port, { path: 'D:/dev/x/App.cs', line: 21 }), ask(port, { path: 'D:/dev/x/missing.cs', line: 1 }), ask(port, { path: 'D:/dev/x/App.cs' }), ask(bare.port, { path: 'D:/dev/x/App.cs', line: 3 })]);

  assert.deepEqual({ replies: replies.map(({ status, body }) => [status, status === 200 ? JSON.parse(body) : body]), opened }, {
    replies: [[200, { ok: true }], [200, { ok: false, error: 'not-a-file' }], [400, 'Bad file or line'], [200, { ok: false, error: 'no-editor' }]],
    opened: [['D:/dev/x/App.cs', 21]],
  });
});

// The page shows the account's usage the viewer reads: the 5-hour window and the week
test('usage_Should_TellAccountUsage', async (t) => {
  const { base } = await withServer(t);

  const response = await fetch(`${base}/api/usage`);

  assert.deepEqual({ status: response.status, usage: await response.json() }, { status: 200, usage: { fiveHour: { percent: 22, resetsAt: 1_000_000 }, sevenDay: { percent: 91, resetsAt: 2_000_000 }, readAt: 500 } });
});

// The page's corner shows how busy the viewer's computer is: its processors, its memory, its card if it has one
test('system_Should_TellHowBusyTheComputerIs', async (t) => {
  const { base } = await withServer(t);

  const response = await fetch(`${base}/api/system`);

  assert.deepEqual({ status: response.status, usage: await response.json() }, { status: 200, usage: { cpu: 31, memory: { used: 24_000, total: 32_000 } } });
});

test('send_Should_RejectRequestsThatOtherSitesCouldForge', async (t) => {
  const { port, calls } = await withServer(t);
  const body = JSON.stringify({ session: sessionId, text: 'rm -rf' });
  const { origin, ...withoutOrigin } = pageHeaders(port);

  const forged = await Promise.all([
    post(port, '/api/send', { ...pageHeaders(port), origin: 'https://evil.example' }, body),
    post(port, '/api/send', withoutOrigin, body),
    post(port, '/api/send', { ...pageHeaders(port), 'x-viewer': '' }, body),
    post(port, '/api/send', { ...pageHeaders(port), 'content-type': 'text/plain' }, body),
  ]);

  assert.deepEqual(forged.map((response) => response.status), [403, 403, 403, 403]);
  assert.deepEqual(calls, []);
});

test('health_Should_NameViewerAndItsProcessSoCommandCanStopIt', async (t) => {
  const { base } = await withServer(t);

  const response = await fetch(`${base}/api/health`);

  assert.deepEqual(await response.json(), { name: 'claude-code-webview', version: '9.9.9', pid: process.pid });
});

test('live_Should_ReportWhetherSessionCanReceiveText', async (t) => {
  const { base } = await withServer(t);

  const response = await fetch(`${base}/api/live?session=${sessionId}`);

  assert.deepEqual(await response.json(), { state: 'live', status: 'idle', pane: 'w3D:p1', queued: [] });
});

/**
 * Reads an SSE stream and returns events one at a time.
 * @param {ReadableStream<Uint8Array>} body
 * @param {'skipped' | 'read'} [cursors] whether to give the events telling where the reading stands, sent after each
 *   send: their own tests read them
 * @param {'skipped' | 'read'} [changes] whether to give the events telling a page's stream what changed of what the page
 *   shows, no feed's: their own tests read them
 */
function sseEvents(body, cursors = 'skipped', changes = 'skipped') {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return async function next() {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        // where the reading stands, told after each send: the tests of it read it themselves
        if (event !== undefined && (event !== 'cursor' || cursors === 'read') && (event !== 'changed' || changes === 'read')) return { event, data: data === undefined ? undefined : JSON.parse(data) };
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('stream ended');
      buffer += decoder.decode(value, { stream: true });
    }
  };
}

test('stream_Should_SendExistingEntriesThenLinesAppendedLater', async (t) => {
  const { file, base } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());

  const response = await fetch(`${base}/api/stream?session=${sessionId}`, { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body);

  const initial = await next();
  assert.equal(initial.event, 'entries');
  assert.deepEqual(initial.data.map((/** @type {{ uuid: string }} */ e) => e.uuid), ['u1']);
  assert.equal((await next()).event, 'ready');

  await appendFile(file, promptLine('u2', 'Second question'));
  const appended = await next();
  assert.equal(appended.event, 'entries');
  assert.deepEqual(appended.data.map((/** @type {{ uuid: string }} */ e) => e.uuid), ['u2']);
});

/**
 * The next event, or none once this long has gone by without one.
 * @param {() => Promise<{ event: string, data: unknown }>} next
 * @param {number} ms
 */
const nextWithin = (next, ms) => Promise.race([next(), new Promise((resolve) => setTimeout(() => resolve('none'), ms))]);

test('a foreground check echoes on the subscribed stream and rejects a missing feed', async (t) => {
  const { base, port } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(base + '/api/feeds?page=phone', { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body);
  const target = { page: 'phone', feed: 'f1' };
  const probe = JSON.stringify({ ...target, check: 'back1' });
  await post(port, '/api/feeds/watch', pageHeaders(port), JSON.stringify({ ...target, session: sessionId }));
  assert.equal((await next()).event, 'entries');
  assert.equal((await next()).event, 'ready');
  assert.equal((await post(port, '/api/feeds/probe', pageHeaders(port), probe)).status, 200);
  assert.deepEqual(await nextWithin(next, 1500), { event: 'ping', data: 'back1' });
  await post(port, '/api/feeds/unwatch', pageHeaders(port), JSON.stringify(target));
  assert.equal((await post(port, '/api/feeds/probe', pageHeaders(port), probe)).status, 404);
  assert.equal((await post(port, '/api/feeds/probe', pageHeaders(port), JSON.stringify(target))).status, 400);
});

// A page follows several sessions over one stream — one connection, where a stream each would use up the few a browser
// opens to the viewer: each feed's events come marked with the page's name for it; a feed let go of hears no more; a feed
// of a page whose stream is not open is refused
test('feeds_Should_FollowSessionsOverOneStream_EachMarked_UntilLetGo', async (t) => {
  const { file, base, port } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${base}/api/feeds?page=p1`, { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body);
  const ask = (/** @type {string} */ path, /** @type {unknown} */ body) => post(port, path, pageHeaders(port), JSON.stringify(body));
  /** @param {{ event: string, data: unknown }} got — "<feed> <event> <uuids of its entries>" */
  const told = (got) => {
    const feed = isRecord(got.data) ? got.data.feed : undefined;
    const data = isRecord(got.data) ? got.data.data : undefined;
    const uuids = Array.isArray(data) ? ` ${data.map((entry) => (isRecord(entry) ? entry.uuid : '')).join(',')}` : '';
    return `${feed} ${got.event}${uuids}`;
  };

  const watched = [await ask('/api/feeds/watch', { page: 'p1', feed: 'a', session: sessionId }), await ask('/api/feeds/watch', { page: 'p1', feed: 'b', session: sessionId })];
  const opening = [told(await next()), told(await next()), told(await next()), told(await next())].sort();
  const letGo = await ask('/api/feeds/unwatch', { page: 'p1', feed: 'a' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  await appendFile(file, promptLine('u2', 'Second question'));
  const afterwards = [told(await next()), await nextWithin(next, 300)];
  const refused = await ask('/api/feeds/watch', { page: 'p9', feed: 'a', session: sessionId });

  assert.deepEqual(
    { watched: watched.map((reply) => reply.status), opening, letGo: letGo.status, afterwards, refused: refused.status },
    { watched: [200, 200], opening: ['a entries u1', 'a ready', 'b entries u1', 'b ready'], letGo: 200, afterwards: ['b entries u2', 'none'], refused: 404 },
  );
});

// The page heard no answer: its request was lost, or the answer was, and what was sent since may still be on its way over a slow line
test('A feed that its page asks for again goes on where it is, and begins if the viewer had not heard of it', async (t) => {
  const { file, base, port } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${base}/api/feeds?page=p1`, { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body);
  /** @param {object} asked */
  const watch = async (asked) => (await post(port, '/api/feeds/watch', pageHeaders(port), JSON.stringify({ page: 'p1', session: sessionId, ...asked }))).status;
  /** The entries of the feed told of next, by their ids, and the feed. */
  const told = async () => {
    const { event, data } = await next();
    return event === 'entries' && isRecord(data) && Array.isArray(data.data) ? [data.feed, ...data.data.map(({ uuid }) => uuid)] : event;
  };
  await watch({ feed: 'a' });
  const opening = [await told(), await told()];

  const again = await watch({ feed: 'a', again: true });
  await appendFile(file, promptLine('u2', 'Second question'));
  const goesOn = await told();
  await watch({ feed: 'b', again: true });

  assert.deepEqual([opening, again, goesOn], [[['a', 'u1'], 'ready'], 200, ['a', 'u2']]);
  assert.deepEqual(await told(), ['b', 'u1', 'u2']);
});

test('A feed asked for wrongly is refused, whatever of it is wrong', async (t) => {
  const { port } = await withServer(t);
  /** @param {object} asked */
  const watch = async (asked) => (await post(port, '/api/feeds/watch', pageHeaders(port), JSON.stringify({ page: 'p1', feed: 'a', session: sessionId, ...asked }))).status;
  const wrong = [{ page: 'p 1' }, { feed: '' }, { session: 'none' }, { agent: '../x' }, { agent: null }, { tail: 0 }, { tail: '5' }, { from: '' }, { from: 'x'.repeat(401) }];

  // this page has no stream open, which is told to one that asks rightly
  assert.deepEqual([await Promise.all(wrong.map(watch)), await watch({ agent: 'a1', tail: 5, from: 'x' })], [wrong.map(() => 400), 404]);
});

test('feeds identify the session snapshot that pages can request after a change', async (t) => {
  const { base, file } = await withServer(t);
  const first = await (await fetch(base + '/api/sessions?since=')).json();
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(base + '/api/feeds?page=reader', { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body, 'skipped', 'read');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await appendFile(file, promptLine('u2', 'Another question'));
  const notice = await nextWithin(next, 3000);
  assert.ok(isRecord(notice) && notice.event === 'changed' && isRecord(notice.data));
  assert.ok(typeof notice.data.observed === 'string' && notice.data.observed.length > 0);
  const query = new URLSearchParams({ since: String(first.version), run: first.run, observed: notice.data.observed });
  const delta = await (await fetch(base + '/api/sessions?' + query)).json();
  assert.equal(delta.sessions.length, 1);
  assert.equal(delta.sessions[0].id, sessionId);
  assert.ok(delta.version > first.version);
});

// What every page asked about every few seconds — herdr's tabs, the answers seen and kept, the sessions — the viewer
// looks at itself and tells each page over its stream what changed: an answer seen on another device, and the page
// hears the answers seen changed, to ask for them then
test('feeds_Should_TellEveryPageWhatChanged_AnAnswerSeenElsewhere', async (t) => {
  const { base, port, moveSessionsTo } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${base}/api/feeds?page=p1`, { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body, 'skipped', 'read');
  // the viewer has looked once since the page came: what each is, noted
  await new Promise((resolve) => setTimeout(resolve, 300));

  for (const topic of ['seen', 'kept']) {
    await post(port, `/api/${topic}`, pageHeaders(port), JSON.stringify({ pane: 'w1:p1', count: 3 }));
    assert.deepEqual(await nextWithin(next, 2000), { event: 'changed', data: { topics: [topic] } });
  }
  await post(port, '/api/last-opened', pageHeaders(port), JSON.stringify({ tab: 'w1:t1', at: 5 }));
  assert.deepEqual(await nextWithin(next, 2000), { event: 'changed', data: { topics: ['last-opened'] } });
  moveSessionsTo('shed');
  assert.deepEqual(await nextWithin(next, 2000), { event: 'changed', data: { topics: ['workspaces', 'history'] } });
});

// An agent at rest is shown at work while a subagent of its is (subagent-turns.js). herdr has no news as the subagent falls
// silent, or writes again: a page out of sight, which asks nothing by itself, chimes when it is told
test('Every page is told as an agent at rest is shown at work no more, its subagent silent for long, and as it is again', async (t) => {
  const { file, base, looksAtHerdr } = await withServer(t, { resting: sessionId });
  const wroteAt = await launchSubagent(file);
  const shown = async () => (await (await fetch(`${base}/api/herdr`)).json()).workspaces[0].tabs[0].panes[0].status;
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${base}/api/feeds?page=p1`, { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body, 'skipped', 'read');
  // looked at twice: the first look, which notes what each is, is over
  for (let tries = 0; looksAtHerdr() < 2; tries++) {
    assert.ok(tries < 200, 'herdr is not looked at');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const before = await shown();

  await wroteAt(new Date(Date.now() - 16 * 60_000));
  const silent = [await nextWithin(next, 2000), await shown()];
  await wroteAt(new Date());
  const again = [await nextWithin(next, 2000), await shown()];

  const told = { event: 'changed', data: { topics: ['herdr'] } };
  assert.deepEqual({ before, silent, again }, { before: 'working', silent: [told, 'done'], again: [told, 'working'] });
});

test('What every page shows is looked at while a page is open, and left alone otherwise', async (t) => {
  const { base, looksAtHerdr } = await withServer(t);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const alone = looksAtHerdr();
  const controller = new AbortController();
  t.after(() => controller.abort());

  await fetch(`${base}/api/feeds?page=p1`, { signal: controller.signal });

  assert.equal(alone, 0);
  for (let tries = 0; looksAtHerdr() < 2; tries++) {
    assert.ok(tries < 200, 'herdr is not looked at');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
});

// Firefox tells its page that a stream is open once the first byte of it is there: a feed waited for the first ping
test('A page has the first byte of its stream at once, with nothing to tell yet', async (t) => {
  const { base } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const { body } = await fetch(`${base}/api/feeds?page=p1`, { signal: controller.signal });
  assert.ok(body);

  const first = await Promise.race([body.getReader().read(), new Promise((resolve) => setTimeout(() => resolve('nothing'), 1000))]);

  assert.notEqual(first, 'nothing');
});

// A page's stream tells it is alive now and then, with nothing else to say — as an event the page hears, where a comment
// it would not: a page brought back into sight tells a stream gone from one that has been quiet (view/feed-hub.js)
test('feeds_Should_TellThePageTheStreamIsAlive_NowAndThen', async (t) => {
  const { base } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  t.mock.timers.enable({ apis: ['setInterval'] });
  const response = await fetch(`${base}/api/feeds?page=p1`, { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body);

  t.mock.timers.tick(15_000);

  assert.deepEqual(await nextWithin(next, 1000), { event: 'ping', data: null });
});

// A page closing its stream while a feed over it still reads the session's status — the browser reloaded, a phone
// went to sleep: what the feed tells next goes nowhere, and the viewer goes on. It wrote into the closed stream and
// stopped, ERR_STREAM_WRITE_AFTER_END, as every page came back at once after a restart
test('feeds_Should_KeepViewerUp_When_PageClosesStreamWhileFeedReadsStatus', async (t) => {
  /** @type {(value?: unknown) => void} */
  let readStatus = () => undefined;
  const statusRead = new Promise((resolve) => (readStatus = resolve));
  const { base, port } = await withServer(t, { sessionStatus: { at: 1000, model: 'claude-opus-5-5', contextTokens: 1000, contextWindow: 1_000_000 }, statusRead });
  const controller = new AbortController();
  const page = await fetch(`${base}/api/feeds?page=p1`, { signal: controller.signal, headers: { 'Accept-Encoding': 'gzip' } });
  const watched = await post(port, '/api/feeds/watch', pageHeaders(port), JSON.stringify({ page: 'p1', feed: 'a', session: sessionId }));

  controller.abort();
  await new Promise((resolve) => setTimeout(resolve, 100));
  readStatus();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const health = await fetch(`${base}/api/health`);

  assert.deepEqual({ page: page.status, watched: watched.status, health: health.status }, { page: 200, watched: 200, health: 200 });
});

test('sessions_Should_ListSessionWithTitleAndFolder', async (t) => {
  const { base } = await withServer(t);

  const response = await fetch(`${base}/api/sessions`);
  const sessions = await response.json();

  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].id, sessionId);
  assert.equal(sessions[0].title, 'First question');
  assert.equal(sessions[0].cwd, 'D:\\dev\\x');
});

test('file_Should_ReturnTextForPanelAndNotFoundForMissingFile', async (t) => {
  const { file, base } = await withServer(t);

  const found = await fetch(`${base}/api/file?path=${encodeURIComponent(file)}`);
  const missing = await fetch(`${base}/api/file?path=${encodeURIComponent(`${file}.missing`)}`);

  assert.equal(found.status, 200);
  assert.equal((await found.json()).content, promptLine('u1', 'First question'));
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { ok: false, error: 'not-found' });
});

// The panel shows a text file up to 20 MB — a long log, an export of notes — and refuses a larger one
test('file_Should_ReturnTextUpTo20MB_AndRefuseLargerFile', async (t) => {
  const { root, base } = await withServer(t);
  const shown = join(root, 'export.md');
  const tooLarge = join(root, 'dump.md');
  await writeFile(shown, 'a line of notes\n'.repeat(12 * 1024 * 1024 / 16));
  await writeFile(tooLarge, 'a line of notes\n'.repeat(21 * 1024 * 1024 / 16));

  const found = await fetch(`${base}/api/file?path=${encodeURIComponent(shown)}`);
  const { content } = await found.json();
  const refused = await fetch(`${base}/api/file?path=${encodeURIComponent(tooLarge)}`);

  assert.deepEqual(
    { found: found.status, length: content?.length, refused: refused.status, error: (await refused.json()).error },
    { found: 200, length: 12 * 1024 * 1024, refused: 413, error: 'too-large' },
  );
});

// The panel shows a linked picture as an <img>: its bytes come with their type, and a file that is no picture is refused
test('fileImage_Should_SendPictureWithItsType_And_RefuseFileThatIsNoPicture', async (t) => {
  const { file, root, base } = await withServer(t);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const picture = join(root, 'shot.png');
  await writeFile(picture, png);

  const found = await fetch(`${base}/api/file/image?path=${encodeURIComponent(picture)}`);
  const transcript = await fetch(`${base}/api/file/image?path=${encodeURIComponent(file)}`);

  assert.deepEqual(
    { status: found.status, type: found.headers.get('content-type'), nosniff: found.headers.get('x-content-type-options'), bytes: Buffer.from(await found.arrayBuffer()) },
    { status: 200, type: 'image/png', nosniff: 'nosniff', bytes: png },
  );
  assert.deepEqual({ status: transcript.status, body: await transcript.json() }, { status: 415, body: { ok: false, error: 'not-image' } });
});

// A scan in TIFF comes to the panel as a picture too — the page draws it, as browsers but Safari do not
test('fileImage_Should_SendTiffScanAsPicture', async (t) => {
  const { root, base } = await withServer(t);
  const tiff = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]);
  const scans = [join(root, 'scan.tif'), join(root, 'fax.TIFF')];
  await Promise.all(scans.map((scan) => writeFile(scan, tiff)));

  const sent = await Promise.all(scans.map(async (scan) => {
    const reply = await fetch(`${base}/api/file/image?path=${encodeURIComponent(scan)}`);
    return { status: reply.status, type: reply.headers.get('content-type'), bytes: Buffer.from(await reply.arrayBuffer()) };
  }));

  assert.deepEqual(sent, scans.map(() => ({ status: 200, type: 'image/tiff', bytes: tiff })));
});

// The panel plays a linked video as a <video>. A browser goes to a place in it by asking for the bytes from there on, and Safari
// plays none that does not come in parts
test('A video comes as one, whole or the part a player asks for, however large it is', async (t) => {
  const { port, root } = await withServer(t);
  const path = join(root, 'demo.MP4');
  await writeFile(path, '0123456789');
  const long = join(root, 'long.mp4');
  await writeFile(long, '');
  await truncate(long, 300 * 1024 * 1024); // more than any file the panel draws may be
  /** @param {string} video @param {string} [range] */
  const asked = (video, range) => rawGet(port, `/api/file/video?${new URLSearchParams({ path: video })}`, range === undefined ? {} : { range });
  /** @param {Awaited<ReturnType<typeof asked>>} reply */
  const sent = ({ status, headers, body }) => [status, headers['content-type'], headers['accept-ranges'], headers['content-range'], body.toString()];

  const whole = await asked(path);
  const probe = await asked(path, 'bytes=0-1');
  const further = await asked(path, 'bytes=6-');
  const end = await asked(long, 'bytes=314572798-');

  assert.deepEqual([whole, probe, further, end].map(sent), [
    [200, 'video/mp4', 'bytes', undefined, '0123456789'],
    [206, 'video/mp4', 'bytes', 'bytes 0-1/10', '01'],
    [206, 'video/mp4', 'bytes', 'bytes 6-9/10', '6789'],
    [206, 'video/mp4', 'bytes', 'bytes 314572798-314572799/314572800', '\0\0'],
  ]);
});

test('What is no video, or is not there, is not sent as a video', async (t) => {
  const { base, file, root } = await withServer(t);

  const refusals = await Promise.all([file, join(root, 'gone.mp4'), root, 'demo.mp4'].map(async (path) => {
    const reply = await fetch(`${base}/api/file/video?${new URLSearchParams({ path })}`);
    return [reply.status, (await reply.json()).error];
  }));

  assert.deepEqual(refusals, [[415, 'not-video'], [404, 'not-found'], [400, 'not-a-file'], [400, 'not-absolute']]);
});

test('The viewer answers at this computer\'s names alone, and at no foreign host', async (t) => {
  const { port } = await withServer(t);
  /** @param {string} host - the page is opened at @returns {Promise<number | undefined>} */
  const statusAt = (host) =>
    new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/api/sessions', headers: { host } }, (reply) => resolve(reply.resume().statusCode)).on('error', reject);
    });

  assert.deepEqual(await Promise.all([`127.0.0.1:${port}`, `localhost:${port}`, 'evil.example:80'].map(statusAt)), [200, 200, 403]);
});

// The thread runs in no pane, which is told only to who may ask
test('A socket is refused at a host that is not the viewer\'s, though it says that it comes from its page', async (t) => {
  const { base, port } = await withServer(t);
  const asked = { Origin: base, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' };
  /** @param {string} host @returns {Promise<number | undefined>} */
  const statusAt = (host) => new Promise((done) => http.get(`${base}/api/voice?session=${emptyThread}`, { headers: { ...asked, Host: host } }, (reply) => done(reply.resume().statusCode)));

  assert.deepEqual([await statusAt(`127.0.0.1:${port}`), await statusAt('evil.example:80')], [404, 403]);
});

// A browser lets go of its connections so when the page that opened them is left. That of another site could end the viewer
test('A socket asked for and let go of ends nothing but itself', async (t) => {
  const { base, port } = await withServer(t);
  /** @param {string} path @param {string} origin */
  const letGoAt = (path, origin) =>
    new Promise((done) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${origin}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
      socket.once('data', () => socket.resetAndDestroy()).once('close', done);
    });

  for (const path of ['/', '/api/voice', '/vscode/socket']) for (const origin of [base, 'https://evil.example']) await letGoAt(path, origin);

  assert.equal((await fetch(`${base}/api/health`)).status, 200);
});

// Any site's page may name an address of the viewer's in a <script>, and read what the script leaves behind. What lies beside a
// document is asked for by a page of no origin, the document in its sandbox
test('A page of another site is handed nothing of the viewer\'s to run or to show, but what lies beside a document', async (t) => {
  const { base, root } = await withServer(t);
  const path = join(root, 'config.js');
  await writeFile(path, 'module.exports = {};\n');
  const addresses = ['/', '/app.js', '/api/sessions', `/api/file?path=${encodeURIComponent(path)}`, `/api/file/download?path=${encodeURIComponent(path)}`, '/api/file/image?path=/none.png', `/api/folder/download?path=${encodeURIComponent(root)}`, folderAddress(path, 'off')];

  const policies = await Promise.all(addresses.map(async (address) => (await fetch(base + address)).headers.get('cross-origin-resource-policy')));

  assert.deepEqual(policies, [...addresses.slice(0, -1).map(() => 'same-origin'), null]);
});

// Behind a tunnel (Cloudflare Tunnel, say) the page is opened at a public address: its requests carry that Host and Origin
test('server_Should_ServePageOpenedAtPublicAddress_And_TakeItsPrompts', async (t) => {
  const { port, calls } = await withServer(t, { publicAddresses: [{ origin: 'https://viewer.example.com', host: 'viewer.example.com' }] });
  const fromPublicPage = { ...pageHeaders(port), host: 'viewer.example.com', origin: 'https://viewer.example.com' };

  const list = await rawGet(port, '/api/sessions', { host: 'viewer.example.com' });
  const sent = await post(port, '/api/send', fromPublicPage, JSON.stringify({ session: sessionId, text: 'Go on' }));

  assert.deepEqual({ list: list.status, sent: sent.status }, { list: 200, sent: 200 });
  assert.deepEqual(calls, [['send', sessionId, 'Go on']]);
});

/** @type {import('../public/model/bookmarks.js').Bookmark} */
const report = { id: 'a1:0', kind: 'answer', label: 'Test results', at: '2026-10-09T10:05:00.000Z' };

test('bookmarks_Should_KeepBookmarkAddedOnViewerPageForEveryLaterRequest', async (t) => {
  const { base, port } = await withServer(t);

  const added = await post(port, '/api/bookmarks', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'add', bookmark: report } }));
  const listed = await fetch(`${base}/api/bookmarks?session=${sessionId}`);

  assert.equal(added.status, 200);
  assert.deepEqual(await listed.json(), [report]);
});

test('bookmarks_Should_RejectChangeOfUnknownShape', async (t) => {
  const { port } = await withServer(t);
  const malformed = [{ action: 'add', bookmark: { id: 1 } }, { action: 'rename', id: 'a1:0' }, undefined];

  const responses = await Promise.all(malformed.map((change) => post(port, '/api/bookmarks', pageHeaders(port), JSON.stringify({ session: sessionId, change }))));

  assert.deepEqual(responses.map((response) => response.status), [400, 400, 400]);
});

/** A prompt's lines, together longer than Claude Code's read of its terminal — 1,024 bytes: only such a prompt can lose a read. */
const longLines = ['1. Check the totals of last month.', '2. Round the taxes to cents.', '3. Send the report to the team.'].map((line) => `${line}${' Keep the notes short and clear.'.repeat(12)}`);

/** Gives the prompt that the viewer holds for a session because it was cut short. @param {string} base @param {string} session */
const cutHeld = async (base, session) => (await (await fetch(`${base}/api/live?session=${session}`)).json()).cut;

/** Waits for such a prompt, for three seconds at most. @type {typeof cutHeld} */
async function cutHeldSoon(base, session) {
  for (let waited = 0; waited < 3000 && (await cutHeld(base, session)) === undefined; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  return cutHeld(base, session);
}

// A prompt the page sent that Claude Code wrote down with a piece gone — it lost part of a long one reading it from its
// terminal — has Claude stopped at once, as the page's Stop does, and is held whole in the session's live state till a
// page takes it to put it back into its box
test('send_Should_StopClaudeAndHoldThePromptWhole_When_ClaudeCodeWritesItDownCutShort', async (t) => {
  const { base, port, file, calls } = await withServer(t);
  const [first, second, third] = longLines;
  const sent = [first, second, third].join('\n');

  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: sent }));
  await appendFile(file, promptLine('u2', [first, third].join('\n')));
  const held = await cutHeldSoon(base, sessionId);
  const stopped = calls.filter(([call]) => call === 'interrupt').length;
  const { id } = held;
  const another = await post(port, '/api/cut-taken', pageHeaders(port), JSON.stringify({ session: sessionId, id: 'another' }));
  const isHeldStill = (await cutHeld(base, sessionId)) !== undefined;
  const taken = await post(port, '/api/cut-taken', pageHeaders(port), JSON.stringify({ session: sessionId, id }));

  assert.deepEqual({ held, stopped }, { held: { id, text: sent, lost: 413, after: 'notes short and clear.' }, stopped: 1 });
  assert.deepEqual([another.status, isHeldStill, taken.status, await cutHeld(base, sessionId)], [200, true, 200, undefined]);
});

test('A page of an older version, which does not say which prompt cut short it took, took the one it was told of', async (t) => {
  const { base, port, file } = await withServer(t);
  const [first, second, third] = longLines;
  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: [first, second, third].join('\n') }));
  await appendFile(file, promptLine('u2', [first, third].join('\n')));
  await cutHeldSoon(base, sessionId);

  await post(port, '/api/cut-taken', pageHeaders(port), JSON.stringify({ session: sessionId }));

  assert.equal(await cutHeld(base, sessionId), undefined);
});

// It goes back into the terminal's box as it came, where a tall one shows in part alone. Left there, it would go ahead of the whole one
test('What came of a prompt cut short is told by the transcript as Claude is stopped on it', async (t) => {
  /** @type {(string | undefined)[]} */
  const told = [];
  const { base, port, file } = await withServer(t, {
    terminal: {
      async interrupt(_, unanswered = async () => undefined) {
        told.push((await unanswered())?.text);
        return { ok: true, pane: 'w3D:p1', prompt: undefined };
      },
    },
  });
  const [first, second, third] = longLines;

  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: [first, second, third].join('\n') }));
  await appendFile(file, promptLine('u2', [first, third].join('\n')));
  await cutHeldSoon(base, sessionId);

  assert.deepEqual(told, [[first, third].join('\n')]);
});

for (const [how, address] of /** @type {const} */ ([['taken back out of the queue', '/api/queue/back'], ['given back as the agent was stopped', '/api/interrupt']])) {
  test(`A long prompt ${how} is looked for no more: the next one, made of its words, is not taken for it cut short`, async (t) => {
    const [first, second, third] = longLines;
    const sent = [first, second, third].join('\n');
    const terminal = { takeBackQueue: async () => ({ ok: /** @type {const} */ (true), text: sent }), interrupt: async () => ({ ok: /** @type {const} */ (true), pane: 'w1:p1', prompt: sent }) };
    const { base, port, file } = await withServer(t, { terminal });
    await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: sent }));

    await post(port, address, pageHeaders(port), JSON.stringify({ session: sessionId }));
    await appendFile(file, promptLine('u2', [first, third].join('\n')));
    await new Promise((resolve) => setTimeout(resolve, 700));

    assert.equal(await cutHeld(base, sessionId), undefined);
  });
}

// What is written down is read all the while for the one before, which waits in the queue
test('A long prompt that is written down cut short the moment it goes is found though another one is looked for', async (t) => {
  const [first, second, third] = longLines;
  const waiting = [third, second, first].join('\n');
  const sent = [first, second, third].join('\n');
  const { base, port, file } = await withServer(t, {
    terminal: {
      async send(_, text) {
        if (text === sent) {
          await appendFile(file, promptLine('u2', [first, third].join('\n')));
          await new Promise((resolve) => setTimeout(resolve, 700));
        }
        return { ok: true, pane: 'w3D:p1' };
      },
    },
  });

  for (const prompt of [waiting, sent]) await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: prompt }));

  assert.equal((await cutHeldSoon(base, sessionId))?.text, sent);
});

test('A long prompt that was refused is looked for no more, and one of the same words that went before it still is', async (t) => {
  const [first, second, third] = longLines;
  const sent = [first, second, third].join('\n');
  let sends = 0;
  const [went, refused] = [await withServer(t, { refused: () => (sends += 1) === 2 }), await withServer(t, { refused: () => true })];
  for (const { port } of [went, went, refused]) await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: sent }));

  // in the terminal of the one that was refused somebody sends a part of it
  for (const { file } of [went, refused]) await appendFile(file, promptLine('u2', [first, third].join('\n')));
  const held = await cutHeldSoon(went.base, sessionId);
  await new Promise((resolve) => setTimeout(resolve, 300));

  assert.deepEqual([held?.text, await cutHeld(refused.base, sessionId)], [sent, undefined]);
});

// Claude Code took a long prompt for a paste where a viewer of an older version sent it all at once: its tags are no piece gone, nor added
test('A long prompt that is written down within the tags of a pasted text is there whole', async (t) => {
  const [first, second, third] = longLines;
  const sent = [first, second, third].join('\n');
  const { base, port, file } = await withServer(t);
  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: sent }));

  // it is looked for no more by the next one, which is made of its words
  await appendFile(file, promptLine('u2', `\n\n<pasted_content id="0cf2">\n${sent}\n</pasted_content id="0cf2">\n`) + promptLine('u3', [first, third].join('\n')));
  await new Promise((resolve) => setTimeout(resolve, 700));

  assert.equal(await cutHeld(base, sessionId), undefined);
});

/** Makes the line of a prompt that Claude Code writes down now. @param {string} uuid @param {string} text */
const promptWrittenNow = (uuid, text) => promptLine(uuid, text).replace(at, new Date().toISOString());

// A session has no transcript until its first prompt. That prompt is watched too: it is found cut short once Claude Code has
// made the transcript with it
test('send_Should_StopClaudeAndHoldThePromptWhole_When_ItIsTheSessionsFirst', async (t) => {
  const fresh = '9b1d2c30-5555-4666-8777-988899990000';
  const { root, base, port, calls } = await withServer(t, { started: [{ id: fresh, cwd: 'D:\\dev\\x', startedAt: Date.now(), agent: 'claude' }] });
  const [first, second, third] = longLines;
  const sent = [first, second, third].join('\n');

  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: fresh, text: sent }));
  await writeFile(join(root, 'D--dev-x', `${fresh}.jsonl`), promptWrittenNow('f1', [first, third].join('\n')));
  const held = await cutHeldSoon(base, fresh);

  assert.deepEqual({ held, stopped: calls.filter(([call, session]) => call === 'interrupt' && session === fresh).length }, { held: { id: held.id, text: sent, lost: 413, after: 'notes short and clear.' }, stopped: 1 });
});

// A fork's transcript is made with its first prompt, and begins with its parent's conversation. An old prompt there may be a
// part of the prompt sent now, but it is not that prompt cut short
test('send_Should_LetClaudeBe_When_AForksFirstPromptIsWrittenDownWhole_AfterTheOnesItWasForkedWith', async (t) => {
  const { root, base, port, calls } = await withServer(t, { started: [{ id: forkedSession, cwd: 'D:\\dev\\x', startedAt: Date.now(), agent: 'claude' }] });
  const [first] = longLines;
  const sent = longLines.join('\n');

  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: forkedSession, text: sent }));
  await writeFile(join(root, 'D--dev-x', `${forkedSession}.jsonl`), promptLine('u1', String(first)) + answerLine('a1', 'u1') + promptWrittenNow('f2', sent));
  await new Promise((resolve) => setTimeout(resolve, 700));
  const held = await cutHeld(base, forkedSession);

  assert.deepEqual({ held, stopped: calls.filter(([call]) => call === 'interrupt').length }, { held: undefined, stopped: 0 });
});

// A prompt sent through a file — typed in whole, it came cut short — goes into a file of the viewer's, and the agent's
// terminal gets a line telling it to read the prompt there: short enough to come in one read
test('send_Should_PutThePromptInAFileAndTypeALineToReadIt_When_SentThroughAFile', async (t) => {
  const { port, calls } = await withServer(t);
  const sent = longLines.join('\n');

  const response = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: sent, throughFile: true }));
  const typed = calls.find(([call]) => call === 'send')?.[2] ?? '';
  const file = /file (\S+\.md)/.exec(typed)?.[1];

  assert.deepEqual(
    { status: response.status, oneRead: Buffer.byteLength(typed) <= 1024, inFile: file === undefined ? `no file named in: ${typed.slice(0, 60)}` : await readFile(file, 'utf8') },
    { status: 200, oneRead: true, inFile: sent },
  );
});

// agy too: a prompt the page sent that agy wrote down with a piece gone — its request, as agy wraps it — has agy stopped
// at once and is held whole for a page to take
test('send_Should_StopAgyAndHoldThePromptWhole_When_AgyWritesItDownCutShort', async (t) => {
  const id = '9342f993-b892-4839-845d-ce2d261b092e';
  const home = await agyHome({ conversations: [{ id, request: 'Add the price filter', summary: { title: 'Price filter', folder: 'file:///D:/dev/shop' } }], typedIn: [id] });
  const { base, port, calls } = await withServer(t, { agy: home });
  const [first, second, third] = longLines;
  const sent = [first, second, third].join('\n');
  const request = `<USER_REQUEST>\n${[first, third].join('\n')}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-11-10T11:36:00+05:00.\n</ADDITIONAL_METADATA>`;

  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: id, text: sent }));
  await appendFile(join(home, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl'), `${JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-10T06:36:00Z', content: request })}\n`);
  const held = await cutHeldSoon(base, id);

  assert.deepEqual(
    { held, stopped: calls.filter(([call, session]) => call === 'interrupt' && session === id).length },
    { held: { id: held.id, text: sent, lost: 413, after: 'notes short and clear.' }, stopped: 1 },
  );
});

// A prompt with pictures goes with their paths after its words, and Claude Code writes it down so, paths and all —
// the feed shows the pictures in their place: written whole, Claude is let be
test('send_Should_LetClaudeBe_When_APromptWithPicturesIsWrittenDownWhole', async (t) => {
  const { base, port, file, calls } = await withServer(t);
  const sent = `${longLines.join('\n')}\n\nAttached images:\nC:\\Users\\dev\\.claude-code-webview\\uploads\\20261018_101500-1a2b3c4d.png`;

  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: sent }));
  await appendFile(file, promptLine('u2', sent));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const held = await cutHeld(base, sessionId);

  assert.deepEqual({ held, stopped: calls.filter(([call]) => call === 'interrupt').length }, { held: undefined, stopped: 0 });
});

// A message checked on the page is the viewer's: the page asks for the checks again — on another device too — and a
// change of another shape is refused
test('checks_Should_KeepMessageCheckedOnPage_AndRefuseChangeOfUnknownShape', async (t) => {
  const { base, port } = await withServer(t);

  const checked = await post(port, '/api/checks', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'check', id: 'a1:0' } }));
  const listed = await fetch(`${base}/api/checks?session=${sessionId}`);
  const refused = await post(port, '/api/checks', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'toggle', id: 'a1:0' } }));

  assert.deepEqual({ checked: checked.status, listed: await listed.json().catch(() => 'not JSON'), refused: refused.status }, { checked: 200, listed: ['a1:0'], refused: 400 });
});

/** @type {import('../public/model/later.js').LaterPrompt} */
const setAside = { id: 'l1', text: 'Then update the README', at: '2026-10-22T09:00:00.000Z' };

// A prompt set aside for later on the page is the viewer's: the page asks for it again — on another device too — and a
// change of another shape is refused
test('later_Should_KeepPromptSetAsideOnPage_AndRefuseChangeOfUnknownShape', async (t) => {
  const { base, port } = await withServer(t);

  const added = await post(port, '/api/later', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'add', prompt: setAside } }));
  const listed = await fetch(`${base}/api/later?session=${sessionId}`);
  const refused = await post(port, '/api/later', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'add', prompt: { id: 'l2' } } }));

  assert.deepEqual({ added: added.status, listed: await listed.json(), refused: refused.status }, { added: 200, listed: [setAside], refused: 400 });
});

// A folder is pinned as a file is, marked a folder by the viewer — its path as typed, without the slash it may end in;
// what the viewer finds there decides it, not what the page says: a file said to be a folder is pinned as a file
test('pins_Should_PinFolderToo_MarkedFolderByWhatIsThere', async (t) => {
  const { port, root } = await withServer(t);
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, 'docs', 'spec.md'), '# Spec\n');
  const at = '2026-10-28T09:00:00.000Z';

  const folder = await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope: 'session', change: { action: 'add', pin: { path: `${join(root, 'docs')}${sep}`, at } } }));
  const file = await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope: 'session', change: { action: 'add', pin: { path: join(root, 'docs', 'spec.md'), at, kind: 'folder' } } }));

  assert.deepEqual(
    { folder: [folder.status, JSON.parse(folder.body)], file: JSON.parse(file.body) },
    {
      folder: [200, { home, folder: [], session: [{ path: join(root, 'docs'), at, kind: 'folder' }] }],
      file: { home, folder: [], session: [{ path: join(root, 'docs', 'spec.md'), at }, { path: join(root, 'docs'), at, kind: 'folder' }] },
    },
  );
});

/** @type {import('../public/model/notes.js').Note} */
const note = { id: 'n1', text: '**TODO** check the build', at: '2026-10-27T09:00:00.000Z', shown: 'inline' };

// A file pinned beside a session to its project folder shows beside every session started in that folder, one pinned
// to the session beside it alone; a session of another folder has neither; a path with no file there — typed by hand —
// is refused and pinned nowhere, as a change of another shape is
test('pins_Should_ShowFolderPinsBesideEverySessionInIt_AndSessionPinsBesideItAlone', async (t) => {
  const { base, port, root, work } = await withServer(t);
  const sameFolder = '3f2c9a50-1111-4222-8333-944455557777';
  const otherFolder = '3f2c9a50-1111-4222-8333-944455558888';
  await writeFile(join(root, 'D--dev-x', `${sameFolder}.jsonl`), promptLine('u2', 'Second question'));
  await mkdir(join(root, 'D--dev-y'));
  await writeFile(join(root, 'D--dev-y', `${otherFolder}.jsonl`), promptLine('u3', 'A question elsewhere'));
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, 'docs', 'spec.md'), '# Spec\n');
  await writeFile(join(root, 'docs', 'design.pdf'), '%PDF-1.7\n');
  const spec = { path: join(root, 'docs', 'spec.md'), at: '2026-10-28T09:00:00.000Z' };
  const design = { path: join(root, 'docs', 'design.pdf'), at: '2026-10-28T09:05:00.000Z' };
  const desk = join(work, 'x', '.desks', 'x.json');
  const missing = { path: join(root, 'docs', 'gone.md'), at: '2026-10-28T09:10:00.000Z' };

  const pinned = await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope: 'folder', change: { action: 'add', pin: spec } }));
  await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope: 'session', change: { action: 'add', pin: design } }));
  const listed = await Promise.all([sessionId, sameFolder, otherFolder].map(async (id) => (await fetch(`${base}/api/pins?session=${id}`)).json()));
  const refused = await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope: 'everywhere', change: { action: 'add', pin: spec } }));
  const nothingThere = await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope: 'session', change: { action: 'add', pin: missing } }));
  const after = await (await fetch(`${base}/api/pins?session=${sessionId}`)).json();

  assert.deepEqual(
    { pinned: [pinned.status, JSON.parse(pinned.body)], listed, refused: refused.status, nothingThere: [nothingThere.status, JSON.parse(nothingThere.body)], after },
    {
      pinned: [200, { desk, home, folder: [spec], session: [] }],
      listed: [
        { desk, home, folder: [spec], session: [design] },
        { desk, home, folder: [spec], session: [] },
        { home, folder: [], session: [] },
      ],
      refused: 400,
      nothingThere: [404, { ok: false, error: 'not-found' }],
      after: { desk, home, folder: [spec], session: [design] },
    },
  );
});

// As it is typed, the page offers what is there. A desk keeps the paths of its pins from its own folder on.
test('What is pinned by its path from the home folder is that file, pinned once', async (t) => {
  const { base, port, root, work } = await withServer(t);
  haveHomeAt(t, root);
  await writeFile(join(root, 'plan.md'), '# Plan\n');

  for (const scope of ['folder', 'session', 'folder', 'session']) {
    await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope, change: { action: 'add', pin: { path: '~/plan.md', at } } }));
  }

  const plan = { path: join(root, 'plan.md'), at };
  assert.deepEqual(await (await fetch(`${base}/api/pins?session=${sessionId}`)).json(), { desk: join(work, 'x', '.desks', 'x.json'), home: root, folder: [plan], session: [plan] });
});

// What waits behind the pin names it as it was typed: the page had not been told the whole path by then
test('What was pinned by its path from the home folder is named, moved and unpinned by that path too', async (t) => {
  const { port, root } = await withServer(t);
  haveHomeAt(t, root);
  await writeFile(join(root, 'plan.md'), '# Plan\n');
  await mkdir(join(root, 'docs'));
  /** What is pinned after a change. @param {'folder' | 'session'} scope @param {Record<string, unknown>} change */
  const after = async (scope, change) => {
    const { body } = await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope, change }));
    return JSON.parse(body)[scope];
  };

  const [plan, docs] = [{ path: join(root, 'plan.md'), at, name: 'Plan' }, { path: join(root, 'docs'), at, kind: 'folder' }];
  for (const scope of /** @type {const} */ (['folder', 'session'])) {
    for (const path of ['~/plan.md', '~/docs/']) await after(scope, { action: 'add', pin: { path, at } });
    await after(scope, { action: 'name', path: '~/plan.md', name: 'Plan' });
    const moved = await after(scope, { action: 'move', path: '~/plan.md', before: '~/docs/' });
    const unpinned = await after(scope, { action: 'remove', path: '~/docs/' });

    assert.deepEqual([moved, unpinned], [[plan, docs], [plan]], scope);
  }
});

// A note written beside a session is its project folder's: another session started in the same folder shows it, one in
// another folder does not; a change of another shape is refused
test('notes_Should_BeSharedBySessionsOfOneFolder_AndRefuseChangeOfUnknownShape', async (t) => {
  const { base, port, root } = await withServer(t);
  const sameFolder = '3f2c9a50-1111-4222-8333-944455557777';
  const otherFolder = '3f2c9a50-1111-4222-8333-944455558888';
  await writeFile(join(root, 'D--dev-x', `${sameFolder}.jsonl`), promptLine('u2', 'Second question'));
  await mkdir(join(root, 'D--dev-y'));
  await writeFile(join(root, 'D--dev-y', `${otherFolder}.jsonl`), promptLine('u3', 'A question elsewhere'));

  const added = await post(port, '/api/notes', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'add', note } }));
  const listed = await Promise.all([sameFolder, otherFolder].map(async (id) => (await fetch(`${base}/api/notes?session=${id}`)).text()));
  const refused = await post(port, '/api/notes', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'add', note: { id: 'n2' } } }));

  assert.deepEqual({ added: [added.status, added.body], listed, refused: refused.status }, { added: [200, JSON.stringify([note])], listed: [JSON.stringify([note]), '[]'], refused: 400 });
});

// The page is heard late, and another session of the folder has taken up another desk since
test('Notes and pins are told with their desk, and what was changed at one is changed there, though its session is at another by then', async (t) => {
  const { base, port, work } = await withServer(t);
  const [first, next] = ['x', 'next'].map((name) => join(work, 'x', '.desks', `${name}.json`));
  const pin = { path: fileURLToPath(import.meta.url), at };
  const second = { ...note, id: 'n2', text: 'Ask Ann' };
  /** @param {string} address @param {Record<string, unknown>} told @param {string} [id] - the change's own */
  const tell = async (address, told, id) =>
    JSON.parse((await post(port, address, { ...pageHeaders(port), ...(id === undefined ? {} : { 'x-viewer-change': id }) }, JSON.stringify({ session: sessionId, ...told }))).body);
  /** @param {string} address @param {Record<string, string>} [query] */
  const ask = async (address, query = {}) => (await fetch(`${base}${address}?${new URLSearchParams({ session: sessionId, ...query })}`)).json();
  const before = [await ask('/api/notes', { with: 'desk' }), await ask('/api/pins')];

  const made = await tell('/api/notes?with=desk', { change: { action: 'add', note } });
  await tell('/api/pins', { scope: 'folder', change: { action: 'add', pin } });
  await tell('/api/desk', { session: '3f2c9a50-1111-4222-8333-944455557777', action: 'create', name: 'next' });
  // told again, its answer lost on the way
  const added = [await tell('/api/notes?with=desk', { desk: first, change: { action: 'add', note: second } }, 'c1'), await tell('/api/notes?with=desk', { desk: first, change: { action: 'add', note: second } }, 'c1')];
  const unpinned = await tell('/api/pins', { desk: first, scope: 'folder', change: { action: 'remove', path: pin.path } });
  const history = [await ask('/api/notes/history', { desk: String(first) }), await ask('/api/notes/history')].map((steps) => steps.length);

  assert.deepEqual([before, made], [[{ notes: [] }, { home, folder: [], session: [] }], { desk: first, notes: [note] }]);
  assert.deepEqual([added, unpinned, history], [Array(2).fill({ desk: next, notes: [] }), { desk: next, home, folder: [], session: [] }, [2, 0]]);

  await tell('/api/notes/move', { desk: first, id: note.id, to: next });
  const onNext = await ask('/api/notes', { with: 'desk' });
  const moved = await tell('/api/desk', { action: 'move', folder: work, path: first });
  // a page loaded before the notes told their desk is told them alone
  const ofFirst = [await ask('/api/notes', { with: 'desk' }), await ask('/api/notes'), await tell('/api/notes', { change: { action: 'remove', id: 'n3' } }), await ask('/api/pins')];

  const there = join(work, '.desks', 'x.json');
  assert.deepEqual([onNext, moved.current.path], [{ desk: next, notes: [note] }, there]);
  // a page may know the desk by where it was
  assert.deepEqual(ofFirst, [{ desk: there, was: [first], notes: [second] }, [second], [second], { desk: there, was: [first], home, folder: [], session: [] }]);
});

test('What goes on a desk is refused for a session that no folder is known of', async (t) => {
  const { port } = await withServer(t);
  const nowhere = 'aaaaaaaa-0000-4000-8000-000000000000';
  /** @param {string} address @param {object} told */
  const tell = (address, told) => post(port, address, pageHeaders(port), JSON.stringify({ session: nowhere, ...told }));

  const refused = [
    await tell('/api/notes', { change: { action: 'add', note } }),
    await tell('/api/pins', { scope: 'folder', change: { action: 'add', pin: { path: fileURLToPath(import.meta.url), at } } }),
  ];

  assert.deepEqual(refused, [0, 1].map(() => ({ status: 404, body: 'No folder known for the session to keep its desk in' })));
});

/** The page's changes of what the viewer keeps, by where they are told: one made, one that takes it back, and what is kept after. */
const thisFile = fileURLToPath(import.meta.url);
/** @type {[address: string, made: Record<string, unknown>, takenBack: Record<string, unknown>, after: unknown][]} */
const changesTakenBack = [
  ['/api/notes', { change: { action: 'add', note } }, { change: { action: 'remove', id: note.id } }, []],
  ['/api/bookmarks', { change: { action: 'add', bookmark: report } }, { change: { action: 'remove', id: report.id } }, []],
  ['/api/checks', { change: { action: 'check', id: 'a1' } }, { change: { action: 'uncheck', id: 'a1' } }, []],
  ['/api/later', { change: { action: 'add', prompt: setAside } }, { change: { action: 'remove', id: setAside.id } }, []],
  ['/api/pins', { scope: 'session', change: { action: 'add', pin: { path: thisFile, at: note.at } } }, { scope: 'session', change: { action: 'remove', path: thisFile } }, { home, folder: [], session: [] }],
];

// Its answer lost on the way, a change is told again; the one told first may come after all, late, over a slow line
for (const [address, made, takenBack, after] of changesTakenBack) {
  test(`A change told to ${address} again under its id is made once: it does not undo what was changed since`, async (t) => {
    const { port } = await withServer(t);
    /** @param {string} id @param {Record<string, unknown>} change */
    const tell = (id, change) => post(port, address, { ...pageHeaders(port), 'x-viewer-change': id }, JSON.stringify({ session: sessionId, ...change }));

    const first = await tell('c1', made);
    await tell('c2', takenBack);
    const late = await tell('c1', made);

    assert.notDeepEqual(JSON.parse(first.body), after);
    assert.deepEqual([late.status, JSON.parse(late.body)], [200, after]);
  });
}

test('A change refused and told again under its id is looked at anew, though it was told again before it was refused', async (t) => {
  const { port, root } = await withServer(t);
  const path = join(root, 'todo.md');
  const pin = () => post(port, '/api/pins', { ...pageHeaders(port), 'x-viewer-change': 'c1' }, JSON.stringify({ session: sessionId, scope: 'session', change: { action: 'add', pin: { path, at: note.at } } }));

  const refused = await Promise.all(Array.from({ length: 5 }, pin));
  await writeFile(path, 'Ask Ben\n');
  const pinned = await pin();

  assert.deepEqual(refused.map(({ status }) => status), Array(5).fill(404));
  assert.deepEqual([pinned.status, JSON.parse(pinned.body).session.length], [200, 1]);
});

// It names the file of the desk and says what is wrong with it: over 1 KB the answer is gzipped before it goes
test('A change that the viewer failed at is made once it is told again, though the answer that said so was a long one', async (t) => {
  const { port, work } = await withServer(t);
  t.mock.method(console, 'error', () => undefined);
  const deep = join(work, 'd'.repeat(200), 'e'.repeat(200));
  await mkdir(deep, { recursive: true });
  /** @param {string} address @param {Record<string, unknown>} told @param {Record<string, string>} [headers] */
  const tell = (address, told, headers = {}) => post(port, address, { ...pageHeaders(port), ...headers }, JSON.stringify({ session: sessionId, ...told }));
  await tell('/api/desk', { action: 'create', name: 'Release' });
  await tell('/api/desk', { action: 'move', folder: deep });
  const file = join(deep, '.desks', 'Release.json');
  const whole = await readFile(file, 'utf8');
  const change = () => tell('/api/notes', { change: { action: 'add', note } }, { 'accept-encoding': 'gzip', 'x-viewer-change': 'c1' });

  await writeFile(file, '<<<<<<< HEAD');
  const failed = await change();
  await writeFile(file, whole);
  const again = await change();

  const { notes } = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual([failed.status, again.status, notes], [500, 200, [note]]);
});

// Two tabs tell the same change, which one of them had kept waiting: the second one waits for what becomes of the first
test('A change that is refused is refused as well to who tells it meanwhile', async (t) => {
  const pc = await viewerOnPc(t, (_, response) => {
    const gone = JSON.stringify({ ok: false, error: 'not-found' });
    setTimeout(() => response.writeHead(200, { 'content-type': 'application/json' }).end(gone), 100);
  });
  const { port } = await withServer(t, { computers: [pc.computer] });
  const pin = () => post(port, '/api/pins', { ...pageHeaders(port), 'x-viewer-change': 'c1' }, JSON.stringify({ session: sessionId, scope: 'session', change: { action: 'add', pin: { path: 'Q:/gone.md', at: note.at } } }));

  const replies = await Promise.all([pin(), pin()]);

  assert.deepEqual(replies.map(({ status }) => status), [404, 404]);
});

// The page tells its reader why a change was not kept, in the viewer's words, and goes on over the same connection: over a slow
// line the rest of it comes long after the viewer has had enough
test('A change longer than the viewer takes is refused for that, and what is asked next is answered', async (t) => {
  const { port } = await withServer(t);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  /** @param {string} text @returns {Promise<{ status: number | undefined, words: string, isOverTheSame: boolean }>} */
  const add = (text) =>
    new Promise((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port, path: '/api/notes', method: 'POST', headers: pageHeaders(port), agent }, async (response) => {
        const words = Buffer.concat(await response.toArray());
        resolve({ status: response.statusCode, words: words.toString(), isOverTheSame: request.reusedSocket });
      });
      request.on('error', reject);
      const body = JSON.stringify({ session: sessionId, change: { action: 'add', note: { ...note, text } } });
      request.write(body.slice(0, 270 * 1024));
      setTimeout(() => request.end(body.slice(270 * 1024)), 100);
    });

  const [tooLong, next] = [await add('x'.repeat(300 * 1024)), await add('Ask Ben')];

  assert.deepEqual([tooLong.status, tooLong.words], [413, 'Too long: the viewer takes 256 KB at once']);
  assert.deepEqual([next.status, next.isOverTheSame], [200, true]);
});

// The history of a folder's notes, asked for from one of its sessions: each change, the latest first — a note removed
// there to be put back; a session whose folder has no notes has no history
test('notesHistory_Should_TellFolderChanges_LatestFirst', async (t) => {
  const { base, port, root } = await withServer(t);
  const otherFolder = '3f2c9a50-1111-4222-8333-944455558888';
  await mkdir(join(root, 'D--dev-y'));
  await writeFile(join(root, 'D--dev-y', `${otherFolder}.jsonl`), promptLine('u3', 'A question elsewhere'));

  await post(port, '/api/notes', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'add', note } }));
  await post(port, '/api/notes', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'remove', id: note.id } }));
  const [here, elsewhere] = await Promise.all([sessionId, otherFolder].map(async (id) => (await fetch(`${base}/api/notes/history?session=${id}`)).json()));

  assert.deepEqual(
    { here: here.map((/** @type {Record<string, unknown>} */ step) => [step.action, step.before, step.after]), elsewhere },
    {
      here: [
        ['remove', note, undefined],
        ['add', undefined, note],
      ],
      elsewhere: [],
    },
  );
});

// A session's desk: none before its first note, then the one made in the folder it started in, named after the folder;
// a desk made anew is the session's, and one chosen again; the desk moved to another folder is still the session's; a
// note moved to another desk is there, gone from this one; an action of no known kind is refused
test('one desk response resolves a session only once for both the current and offered desks', async (t) => {
  const { base, deskLookups } = await withServer(t);
  const response = await fetch(`${base}/api/desk?session=${sessionId}`);
  assert.deepEqual(await response.json(), { current: null, offered: [] });
  assert.deepEqual(deskLookups, [sessionId]);
});

// A desk lies in its project, and a merge may leave its marks in the file. The page is told of the desk by the name of its file,
// and what is wrong with it, not that there is nothing on it. It asks again and again meanwhile: the log is told once
test('A desk whose file is broken is told to be there, and why nothing on it can be read or changed', async (t) => {
  const { port, work } = await withServer(t);
  const change = JSON.stringify({ session: sessionId, change: { action: 'add', note } });
  await post(port, '/api/notes', pageHeaders(port), change);
  const file = join(work, 'x', '.desks', 'x.json');
  await writeFile(file, '<<<<<<< HEAD');
  const log = t.mock.method(console, 'error', () => undefined);
  /** @param {string} address */
  const ask = async (address) => {
    const { status, body } = await rawGet(port, `${address}session=${sessionId}`, {});
    return { status, body: String(body) };
  };

  const [notes, pins, desk, history] = [await ask('/api/notes?with=desk&'), await ask('/api/pins?'), await ask('/api/desk?'), await ask('/api/notes/history?')];
  const [changed, toOlderPage] = [await post(port, '/api/notes', pageHeaders(port), change), await ask('/api/notes?')];

  const why = `Cannot read the desk in ${file}: it is not valid JSON; fix or remove the file`;
  const broken = { path: file, name: 'x', folder: join(work, 'x'), trouble: why };
  // which desk it is, for what is changed there meanwhile to wait for that one
  assert.deepEqual([notes, pins, desk].map(({ status, body }) => [status, JSON.parse(body)]), [
    [200, { desk: file, why }],
    [200, { desk: file, home, session: [], why }],
    [200, { current: broken, offered: [broken] }],
  ]);
  assert.deepEqual([changed, toOlderPage].map(({ status, body }) => [status, JSON.parse(body)]), Array(2).fill([500, { ok: false, error: 'viewer-failed', desk: file, why }]));
  assert.deepEqual(history, { status: 500, body: why });
  assert.deepEqual(log.mock.calls.map(({ arguments: [told] }) => told instanceof Error && told.message), [why]);
});

test('A change of a desk that was left and cannot be read is told at which desk the session is by now, and where that was before', async (t) => {
  const { port, work } = await withServer(t);
  t.mock.method(console, 'error', () => undefined);
  /** @param {string} address @param {Record<string, unknown>} told */
  const tell = async (address, told) => {
    const { status, body } = await post(port, address, pageHeaders(port), JSON.stringify({ session: sessionId, ...told }));
    return { status, ...JSON.parse(body) };
  };
  const change = { action: 'add', note };
  await tell('/api/notes', { change });
  const { current: left } = JSON.parse(String((await rawGet(port, `/api/desk?session=${sessionId}`, {})).body));
  const { current: taken } = await tell('/api/desk', { action: 'create', name: 'Next task' });
  const { current: moved } = await tell('/api/desk', { action: 'move', folder: join(work, 'y') });
  await writeFile(left.path, '<<<<<<< HEAD');

  const { status, error, desk, was } = await tell('/api/notes', { desk: left.path, change });

  assert.deepEqual([status, error, desk, was], [500, 'viewer-failed', moved.path, [taken.path]]);
});

/** The pin of a file that is there. */
const pinned = { path: thisFile, at: note.at };
// The page goes on telling a change until it is made, over what others change there meanwhile
for (const { what, address, made, takenBack, on, told } of [
  { what: 'A change of the notes', address: '/api/notes?with=desk', made: { change: { action: 'add', note } }, takenBack: { change: { action: 'remove', id: note.id } }, on: 'notes', told: {} },
  {
    what: 'A file pinned to a desk',
    address: '/api/pins',
    made: { scope: 'folder', change: { action: 'add', pin: pinned } },
    takenBack: { scope: 'folder', change: { action: 'remove', path: thisFile } },
    on: 'pins',
    told: { home, session: [] },
  },
]) {
  test(`${what} is told to be made, though the desk that the session is at by then cannot be read, and is not made again`, async (t) => {
    const { port, work } = await withServer(t);
    t.mock.method(console, 'error', () => undefined);
    const [release, ideas] = ['Release', 'Ideas'].map((name) => join(work, 'x', '.desks', `${name}.json`));
    /** @param {string} address @param {Record<string, unknown>} told @param {Record<string, string>} [headers] */
    const tell = async (address, told, headers = {}) => {
      const { status, body } = await post(port, address, { ...pageHeaders(port), ...headers }, JSON.stringify({ session: sessionId, ...told }));
      return [status, JSON.parse(body)];
    };
    for (const name of ['Release', 'Ideas']) await tell('/api/desk', { action: 'create', name });
    await writeFile(String(ideas), '<<<<<<< HEAD');

    const first = await tell(address, { desk: release, ...made }, { 'x-viewer-change': 'c1' });
    await tell(address, { desk: release, ...takenBack });
    const again = await tell(address, { desk: release, ...made }, { 'x-viewer-change': 'c1' });

    const why = `Cannot read the desk in ${ideas}: it is not valid JSON; fix or remove the file`;
    assert.deepEqual([first, again], Array(2).fill([200, { desk: ideas, ...told, why }]));
    assert.deepEqual(JSON.parse(await readFile(String(release), 'utf8'))[on], []);
  });
}

test("A file pinned to a desk is told to be, and those pinned there are told, though the session's own pins cannot be read", async (t) => {
  const { base, port, root, work } = await withServer(t);
  t.mock.method(console, 'error', () => undefined);
  const file = join(root, 'pins.json');
  await writeFile(file, '<<<<<<< HEAD');
  /** @param {'folder' | 'session'} scope */
  const pin = async (scope) => {
    const { status, body } = await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope, change: { action: 'add', pin: pinned } }));
    return [status, JSON.parse(body)];
  };

  const [toDesk, toSession] = [await pin('folder'), await pin('session')];
  const listed = await (await fetch(`${base}/api/pins?session=${sessionId}`)).json();

  const why = `Cannot read the pinned files in ${file}: it is not valid JSON; fix or remove the file`;
  const desk = join(work, 'x', '.desks', 'x.json');
  const told = { desk, home, folder: [pinned], why };
  assert.deepEqual([toDesk, listed], [[200, told], told]);
  assert.deepEqual(toSession, [500, { ok: false, error: 'viewer-failed', desk, why }]);
});

test('What goes wrong in the viewer itself is told to its log, and the page is told that it failed', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  const { port } = await withServer(t, { terminal: { liveState: () => Promise.reject(new Error('a mistake')) } });

  const { status, body } = await rawGet(port, `/api/live?session=${sessionId}`, {});

  assert.deepEqual([status, String(body)], [500, '']);
  assert.deepEqual(log.mock.calls.map((call) => call.arguments[0]), [`GET /api/live?session=${sessionId} failed`]);
});

test('desk_Should_TellSessionsDesk_TakeUpOneMadeOrChosen_AndMoveItOrANote', async (t) => {
  const { base, port, work } = await withServer(t);
  const desk = async () => (await fetch(`${base}/api/desk?session=${sessionId}`)).json();
  /** @param {Record<string, unknown>} body */
  const act = async (body) => JSON.parse((await post(port, '/api/desk', pageHeaders(port), JSON.stringify({ session: sessionId, ...body }))).body);

  const before = await desk();
  await post(port, '/api/notes', pageHeaders(port), JSON.stringify({ session: sessionId, change: { action: 'add', note } }));
  const first = (await desk()).current;
  const made = await act({ action: 'create', name: 'Next task' });
  const chosen = await act({ action: 'choose', path: first.path });
  const moved = await act({ action: 'move', folder: work });
  const left = JSON.parse((await post(port, '/api/notes/move', pageHeaders(port), JSON.stringify({ session: sessionId, id: note.id, to: made.current.path }))).body);
  const onNext = await act({ action: 'choose', path: made.current.path });
  const refused = await post(port, '/api/desk', pageHeaders(port), JSON.stringify({ session: sessionId, action: 'paint' }));

  assert.deepEqual(
    { before, first, made: made.current.name, chosen: chosen.current.name, moved: moved.current.path, left, onNext: (await (await fetch(`${base}/api/notes?session=${sessionId}`)).json()).map((/** @type {{ id: string }} */ one) => one.id), refused: refused.status },
    {
      before: { current: null, offered: [] },
      first: { path: join(work, 'x', '.desks', 'x.json'), name: 'x', folder: join(work, 'x') },
      made: 'Next task',
      chosen: 'x',
      moved: join(work, '.desks', 'x.json'),
      left: [],
      onNext: [note.id],
      refused: 400,
    },
  );
  assert.equal(onNext.ok, true);
});

test('A desk is not put into a folder that is not there, nor where another has its name', async (t) => {
  const { port, work } = await withServer(t);
  const act = async (/** @type {Record<string, unknown>} */ told) => {
    const { status, body } = await post(port, '/api/desk', pageHeaders(port), JSON.stringify({ session: sessionId, ...told }));
    return [status, JSON.parse(body).error];
  };
  await act({ action: 'create', name: 'Release' });
  await mkdir(join(work, 'y', '.desks'));
  await writeFile(join(work, 'y', '.desks', 'Release.json'), '{}');

  assert.deepEqual([await act({ action: 'move', folder: join(work, 'z') }), await act({ action: 'move', folder: join(work, 'y') })], [[404, 'not-found'], [409, 'exists']]);
});

/** The start of a PNG file: the bytes do not have to form a whole picture, only to come back unchanged. */
const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
/**
 * @param {string} uuid
 * @param {string} mediaType
 */
const imageLine = (uuid, mediaType) =>
  `${JSON.stringify({ type: 'user', uuid, timestamp: at, cwd: 'D:\\dev\\x', promptSource: 'typed', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mediaType, data: pngBytes.toString('base64') } }, { type: 'text', text: 'see the screenshot' }] } })}\n`;

/**
 * The link the stream sent instead of the image of the entry.
 * @param {string} base
 * @param {import('node:test').TestContext} t
 * @param {string} uuid
 * @returns {Promise<string>}
 */
async function streamedImageLink(base, t, uuid) {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${base}/api/stream?session=${sessionId}`, { signal: controller.signal });
  assert.ok(response.body);
  const { data } = await sseEvents(response.body)();
  const entry = data.find((/** @type {{ uuid: string }} */ e) => e.uuid === uuid);
  return entry.message.content[0].source.url;
}

test('stream_Should_SendImageAsLinkThatServerAnswersWithImageBytes', async (t) => {
  const { file, base } = await withServer(t);
  await appendFile(file, imageLine('u2', 'image/png'));

  const link = await streamedImageLink(base, t, 'u2');
  const image = await fetch(`${base}${link}`);

  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), pngBytes);
});

// A page that opens asks for the lamps before the feed. For the lamps the transcript of a session at rest is read, as it may
// be waiting for its subagents. Its pictures are linked all the same, in the feed and in the copy to read offline
test('image_Should_BeLinked_When_TheLampsReadTheTranscriptBeforeTheFeed', async (t) => {
  const { file, base } = await withServer(t, { resting: sessionId });
  await appendFile(file, imageLine('u2', 'image/png'));

  await fetch(`${base}/api/herdr`);
  const link = await streamedImageLink(base, t, 'u2');
  const snapshot = await (await fetch(`${base}/api/snapshot?session=${sessionId}`)).json();

  const place = `/api/image?session=${sessionId}&at=${Buffer.byteLength(promptLine('u1', 'First question'))}&n=0`;
  assert.deepEqual({ link, offline: snapshot.entries.at(-1).message.content[0].source.url }, { link: place, offline: place });
});

// A page opens a long output whole. A picture in it is linked as in the feed, whether the output is the session's or its
// subagent's
for (const whose of ['session', 'subagent']) {
  test(`entry_Should_LinkThePicturesOfAnEntryOpenedWhole (${whose})`, async (t) => {
    const { file, base } = await withServer(t);
    const side = whose === 'subagent' ? { isSidechain: true } : {};
    const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: pngBytes.toString('base64') } };
    const call = { type: 'assistant', uuid: 'c1', parentUuid: 'u1', timestamp: at, ...side, message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }] } };
    const result = { type: 'user', uuid: 'r1', parentUuid: 'c1', timestamp: at, ...side, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'line of output\n'.repeat(400) }, picture] }] } };
    const folder = join(file.replace(/[.]jsonl$/, ''), 'subagents');
    await mkdir(folder, { recursive: true });
    await appendFile(whose === 'subagent' ? join(folder, 'agent-a1.jsonl') : file, `${JSON.stringify(call)}\n${JSON.stringify(result)}\n`);
    const agent = whose === 'subagent' ? '&agent=a1' : '';

    const feed = (await (await openStream(base, t, agent))()).data;
    const { full } = feed.find((/** @type {{ uuid: string }} */ entry) => entry.uuid === 'r1');
    const whole = await (await fetch(`${base}/api/entry?session=${sessionId}${agent}&at=${full}`)).json();
    const { source } = whole.message.content[0].content[1];

    assert.deepEqual([source.url, Buffer.from(await (await fetch(base + source.url)).arrayBuffer())], [`/api/image?session=${sessionId}${agent}&at=${full}&n=0`, pngBytes]);
  });
}

// A picture in a subagent's feed is in the subagent's transcript, and its link says so
test('image_Should_BeLinkedToTheSubagentsTranscript_InItsFeed', async (t) => {
  const { file, base } = await withServer(t);
  const folder = join(file.replace(/[.]jsonl$/, ''), 'subagents');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'agent-a1.jsonl'), imageLine('s1', 'image/png'));

  const feed = (await (await openStream(base, t, '&agent=a1'))()).data;
  const image = await fetch(base + feed[0].message.content[0].source.url);

  assert.deepEqual(Buffer.from(await image.arrayBuffer()), pngBytes);
});

test('image_Should_RefuseOffsetInsideLineMissingImageAndImageThatCouldRunScript', async (t) => {
  const { file, base } = await withServer(t);
  await appendFile(file, imageLine('u2', 'image/png'));
  await appendFile(file, imageLine('u3', 'image/svg+xml'));
  const link = new URL(await streamedImageLink(base, t, 'u2'), base);
  const svg = new URL(await streamedImageLink(base, t, 'u3'), base);
  /** @param {URL} url @param {string} name @param {string} value */
  const changed = (url, name, value) => {
    const copy = new URL(url);
    copy.searchParams.set(name, value);
    return copy;
  };

  const statuses = await Promise.all(
    [changed(link, 'at', String(Number(link.searchParams.get('at')) + 5)), changed(link, 'n', '1'), svg].map(async (url) => (await fetch(url)).status),
  );

  assert.deepEqual(statuses, [404, 404, 415]);
});

/**
 * A GET whose body comes back as raw bytes, compressed or not.
 * @param {number} port
 * @param {string} path
 * @param {Record<string, string>} headers
 * @returns {Promise<{ status: number | undefined, headers: http.IncomingHttpHeaders, body: Buffer }>}
 */
function rawGet(port, path, headers) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path, headers }, (response) => {
        /** @type {Buffer[]} */
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
      })
      .on('error', reject);
  });
}

test('server_Should_GzipRepliesForBrowsersThatAcceptIt', async (t) => {
  const { port } = await withServer(t);

  const [zipped, plain] = await Promise.all([rawGet(port, '/app.js', { 'accept-encoding': 'gzip, deflate, br' }), rawGet(port, '/app.js', {})]);

  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.ok(zipped.body.length < plain.body.length / 2, 'the page script did not get smaller');
  assert.deepEqual(gunzipSync(zipped.body), plain.body);
});

test('stream_Should_DeliverEachGzippedEventWithoutWaitingForMore', async (t) => {
  const { base } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());

  // fetch unzips by itself; the events must arrive while the stream stays open
  const response = await fetch(`${base}/api/stream?session=${sessionId}`, { headers: { 'accept-encoding': 'gzip' }, signal: controller.signal });
  assert.equal(response.headers.get('content-encoding'), 'gzip');
  assert.ok(response.body);
  const next = sseEvents(response.body);

  assert.equal((await next()).event, 'entries');
  assert.equal((await next()).event, 'ready');
});

test('server_Should_AnswerUnchangedPageFileWithNotModified', async (t) => {
  const { port } = await withServer(t);

  const first = await rawGet(port, '/style.css', {});
  const again = await rawGet(port, '/style.css', { 'if-none-match': String(first.headers.etag) });

  assert.equal(first.status, 200);
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);
});

/** @param {string} html */
const buildOf = (html) => /\/b\/([0-9a-f]+)\/app\.js/.exec(html)?.[1];

/** A server, and the build of its page. @param {import('node:test').TestContext} t */
async function withPage(t) {
  const { port } = await withServer(t);
  return { port, build: buildOf((await rawGet(port, '/', {})).body.toString('utf8')) };
}

test('page_Should_LinkItsFilesUnderCurrentBuildSoNoCacheCanServeOldOnes', async (t) => {
  const { port } = await withServer(t);

  const page = await rawGet(port, '/', {});
  const html = page.body.toString('utf8');
  const build = buildOf(html);

  assert.ok(build, 'the page script is not under a build path');
  for (const file of ['style.css', 'app.js', 'favicons/clay.svg', 'vendor/marked.js', 'vendor/purify.js', 'vendor/highlight.js']) {
    assert.ok(html.includes(`/b/${build}/${file}`), `${file} is not under the build path`);
  }
  assert.equal(page.headers['cache-control'], 'no-store');
  const [plain, built] = await Promise.all([rawGet(port, '/app.js', {}), rawGet(port, `/b/${build}/app.js`, {})]);
  assert.equal(built.status, 200);
  assert.deepEqual(built.body, plain.body);
  assert.match(String(built.headers['cache-control']), /immutable/);
});

// The page names the modules it loads at its start, for the browser to ask for them at once — not a step at a time as
// each one's imports come to light, seven steps deep, a round trip each over a slow link: those app.js imports
// outright, and theirs, under the build path; not app.js itself, which the page's script is, nor those imported when
// asked — the terminal's xterm.js, the side panel's file-views
test('page_Should_NameTheModulesItLoadsAtItsStart_ForTheBrowserToAskForThemAtOnce', async (t) => {
  const { port } = await withServer(t);

  const html = (await rawGet(port, '/', {})).body.toString('utf8');
  const build = buildOf(html);
  const named = [...html.matchAll(/<link rel="modulepreload" href="\/b\/([0-9a-f]+)\/([^"]+)">/g)].map(([, under, path]) => (under === build ? path : `${path} under another build`));

  assert.deepEqual(
    ['view/session-view.js', 'model/feed-check.js', 'vendor/marked.js', 'app.js', 'vendor/xterm.js', 'vendor/file-views/file-views.js'].map((path) => [path, named.includes(path)]),
    [
      ['view/session-view.js', true],
      ['model/feed-check.js', true],
      ['vendor/marked.js', true],
      ['app.js', false],
      ['vendor/xterm.js', false],
      ['vendor/file-views/file-views.js', false],
    ],
  );
});

// The page's meter of a resource pressed: the computer's processes, the busiest with it first, as the viewer reads them
// by it — the processors, the memory, the graphics card; another resource is refused
test('systemProcesses_Should_TellTheProcessesByTheResourceAsked_AndRefuseAnother', async (t) => {
  const { port } = await withServer(t);

  const [memory, card, disk] = await Promise.all([rawGet(port, '/api/system/processes?by=memory', {}), rawGet(port, '/api/system/processes?by=gpu', {}), rawGet(port, '/api/system/processes?by=disk', {})]);

  /** @param {{ status: number | undefined, body: Buffer }} reply */
  const told = (reply) => [reply.status, reply.status === 200 ? JSON.parse(reply.body.toString('utf8')) : reply.body.toString('utf8')];
  assert.deepEqual(
    { memory: told(memory), card: told(card), disk: disk.status },
    {
      memory: [200, { by: 'memory', processes: [{ pid: 4120, name: 'node by memory', cpu: 12, memory: 104_857_600 }] }],
      card: [200, { by: 'gpu', processes: [{ pid: 4120, name: 'node by gpu', cpu: 12, memory: 104_857_600, gpu: 3 }] }],
      disk: 400,
    },
  );
});

test('api_Should_NameBuildSoOpenPageNoticesUpdate', async (t) => {
  const { port, base } = await withServer(t);
  const build = buildOf((await rawGet(port, '/', {})).body.toString('utf8'));

  const sessions = await fetch(`${base}/api/sessions`);

  assert.equal(sessions.headers.get('x-viewer-build'), build);
});

test('send_Should_SaveAttachedImageAndSendItsPathAfterText', async (t) => {
  const { port, base, calls } = await withServer(t);
  const body = JSON.stringify({ session: sessionId, text: 'Why is the legend cut off?', images: [{ mediaType: 'image/png', data: pngBytes.toString('base64') }] });

  const response = await post(port, '/api/send', pageHeaders(port), body);

  assert.equal(response.status, 200);
  const sent = calls[0]?.[2] ?? '';
  const path = /^Why is the legend cut off\?\n\nAttached images:\n(.+\.png)$/.exec(sent)?.[1];
  assert.ok(path, `the prompt does not end with the image path: ${sent}`);
  assert.deepEqual(await readFile(path), pngBytes);
  const served = await fetch(`${base}/api/upload/${basename(path)}`);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), pngBytes);
});

test('A picture that came with a prompt is kept only if the terminal took the prompt', async (t) => {
  const { port, root } = await withServer(t, { refused: (prompt) => prompt.startsWith('Look') });
  // larger than anything else a page tells
  const picture = { mediaType: 'image/png', data: Buffer.concat([pngBytes, Buffer.alloc(300 * 1024)]).toString('base64') };
  /** @param {string} text */
  const kept = async (text) => {
    await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text, images: [picture] }));
    return (await readdir(join(root, 'uploads'))).length;
  };

  assert.deepEqual([await kept('Look at the legend'), await kept('Mend the legend')], [0, 1]);
});

test('send_Should_RefuseImagesItCannotSafelyShowAndSaveNothing', async (t) => {
  const { port, root, calls } = await withServer(t);
  const attempts = [
    [{ mediaType: 'image/svg+xml', data: Buffer.from('<svg onload="alert(1)"/>').toString('base64') }],
    [{ mediaType: 'image/png', data: 12345 }],
    'not a list',
  ];

  const statuses = await Promise.all(
    attempts.map(async (images) => (await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Look', images }))).status),
  );

  assert.deepEqual(statuses, [400, 400, 400]);
  assert.deepEqual(calls, []);
  assert.deepEqual(await readdir(join(root, 'uploads')).catch(() => []), []);
});

test('upload_Should_ServeOnlyImagesTheViewerSaved', async (t) => {
  const { base, root } = await withServer(t);
  await mkdir(join(root, 'uploads'), { recursive: true });
  await writeFile(join(root, 'outside.png'), pngBytes);
  await writeFile(join(root, 'uploads', 'notes.txt'), 'not an image');

  const statuses = await Promise.all(['/api/upload/..%2Foutside.png', '/api/upload/missing.png', '/api/upload/notes.txt'].map(async (path) => (await fetch(`${base}${path}`)).status));

  assert.deepEqual(statuses, [404, 404, 404]);
});

test('uploadImage_Should_SaveBinaryImagesIndividually_And_RouteLargeImageBatchesThroughPromptFile', async (t) => {
  const { port, base, calls } = await withServer(t);
  /** @type {string[]} */
  const names = [];
  for (let i = 0; i < 12; i++) {
    const response = await fetch(`${base}/api/upload`, {
      method: 'POST',
      headers: { Origin: `http://127.0.0.1:${port}`, 'X-Viewer': '1', 'Content-Type': 'image/png' },
      body: pngBytes,
    });
    assert.equal(response.status, 200);
    const json = await response.json();
    assert.equal(json.ok, true);
    assert.equal(typeof json.name, 'string');
    names.push(json.name);
  }

  // Small batch (<= 10 images and <= 1024 bytes) still goes directly into the terminal
  const smallResponse = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Check 2 pages', uploads: names.slice(0, 2) }));
  assert.equal(smallResponse.status, 200);
  const smallTyped = calls[0]?.[2] ?? '';
  const smallLines = smallTyped.split('\n');
  assert.equal(smallLines[0], 'Check 2 pages');
  assert.equal(smallLines[2], 'Attached images:');
  assert.deepEqual(
    smallLines.slice(3).map((filePath) => basename(filePath)),
    names.slice(0, 2),
  );
  assert.deepEqual(await readFile(smallLines[3] ?? ''), pngBytes);

  // Large batch (> 10 images) automatically goes through a prompt file so terminal input never overflows or scrambles paths
  const largeResponse = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Check all 12 pages', uploads: names }));
  assert.equal(largeResponse.status, 200);
  const largeTyped = calls[1]?.[2] ?? '';
  assert.ok(Buffer.byteLength(largeTyped) <= 1024, `expected short prompt-file line, got ${Buffer.byteLength(largeTyped)} bytes`);
  assert.ok(largeTyped.includes('12 attached images'), `expected image count in prompt-file line, got: ${largeTyped}`);
  const largePromptFile = /file (\S+\.md)/.exec(largeTyped)?.[1];
  assert.ok(largePromptFile !== undefined, `expected prompt file path in: ${largeTyped}`);
  const largeSaved = (await readFile(largePromptFile, 'utf8')).split('\n');
  assert.equal(largeSaved[0], 'Check all 12 pages');
  assert.equal(largeSaved[2], 'Attached images:');
  assert.deepEqual(
    largeSaved.slice(3).map((filePath) => basename(filePath)),
    names,
  );

  // Even a single image whose combined prompt exceeds 1024 bytes goes through a prompt file
  const longText = 'Explain every line in detail. '.repeat(40).trim();
  const longResponse = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: longText, uploads: names.slice(0, 1) }));
  assert.equal(longResponse.status, 200);
  const longTyped = calls[2]?.[2] ?? '';
  assert.ok(Buffer.byteLength(longTyped) <= 1024, `expected short prompt-file line, got ${Buffer.byteLength(longTyped)} bytes`);
  assert.ok(longTyped.includes('1 attached image'), `expected singular image count, got: ${longTyped}`);
  const longPromptFile = /file (\S+\.md)/.exec(longTyped)?.[1];
  assert.ok(longPromptFile !== undefined, `expected prompt file path in: ${longTyped}`);
  const longSaved = (await readFile(longPromptFile, 'utf8')).split('\n');
  assert.equal(longSaved[0], longText);
  assert.equal(longSaved[2], 'Attached images:');
  assert.equal(basename(longSaved[3] ?? ''), names[0]);
});

test('uploadImage_Should_RejectBadRequests_And_SendShouldReportMissingUploadsWithoutDeletingOnRefusal', async (t) => {
  const { port, base, calls } = await withServer(t, { refused: (/** @type {string} */ text) => text.startsWith('Refuse me') });
  const noViewer = await fetch(`${base}/api/upload`, {
    method: 'POST',
    headers: { Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'image/png' },
    body: pngBytes,
  });
  const svgType = await fetch(`${base}/api/upload`, {
    method: 'POST',
    headers: { Origin: `http://127.0.0.1:${port}`, 'X-Viewer': '1', 'Content-Type': 'image/svg+xml' },
    body: Buffer.from('<svg/>'),
  });
  const emptyBody = await fetch(`${base}/api/upload`, {
    method: 'POST',
    headers: { Origin: `http://127.0.0.1:${port}`, 'X-Viewer': '1', 'Content-Type': 'image/png' },
    body: Buffer.alloc(0),
  });
  const badName = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Look', uploads: ['../outside.png'] }));
  const missing = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Look', uploads: ['20261126_000000-deadbeef.png'] }));
  const missingJson = JSON.parse(missing.body);

  // Pre-uploaded image stays on disk even if /api/send is refused by the terminal, so retry does not re-upload it
  const uploaded = await fetch(`${base}/api/upload`, {
    method: 'POST',
    headers: { Origin: `http://127.0.0.1:${port}`, 'X-Viewer': '1', 'Content-Type': 'image/png' },
    body: pngBytes,
  });
  const { name } = await uploaded.json();
  const refusedSend = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Refuse me', uploads: [name] }));
  const stillThere = await fetch(`${base}/api/upload/${name}`);
  const retriedSend = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Accept me', uploads: [name] }));

  assert.deepEqual(
    {
      noViewer: noViewer.status,
      svgType: svgType.status,
      emptyBody: emptyBody.status,
      badName: badName.status,
      missingStatus: missing.status,
      missingJson,
      refusedOutcome: JSON.parse(refusedSend.body),
      stillThere: stillThere.status,
      retriedOutcome: JSON.parse(retriedSend.body),
      calls: calls.length,
    },
    {
      noViewer: 403,
      svgType: 400,
      emptyBody: 400,
      badName: 400,
      missingStatus: 409,
      missingJson: { ok: false, error: 'missing-uploads', missing: ['20261126_000000-deadbeef.png'] },
      refusedOutcome: { ok: false, error: 'not-typed' },
      stillThere: 200,
      retriedOutcome: { ok: true, pane: 'w3D:p1' },
      calls: 2,
    },
  );
});

test('uploadImage_Should_AssembleMultiChunkUpload_HidePartialFiles_And_RecoverOffsetMismatch', async (t) => {
  const { port, base, root } = await withServer(t);
  const total = 700 * 1024;
  const payload = Buffer.alloc(total);
  for (let i = 0; i < total; i++) payload[i] = i % 251;
  pngBytes.copy(payload, 0);
  const chunkSize = 256 * 1024;
  const uploadId = 'chunked-test-01';
  const headers = { Origin: `http://127.0.0.1:${port}`, 'X-Viewer': '1', 'Content-Type': 'image/png' };
  /** @param {number} offset @param {Uint8Array<ArrayBuffer>} slice */
  const sendChunk = (offset, slice) =>
    fetch(`${base}/api/upload?id=${uploadId}&offset=${offset}&total=${total}`, { method: 'POST', headers, body: slice });

  const bytes = new Uint8Array(payload);
  const first = await sendChunk(0, bytes.slice(0, chunkSize));
  const firstJson = await first.json();
  const hiddenPartial = await fetch(`${base}/api/upload/.part-${uploadId}.png`);
  // Client resends wrong offset (e.g. lost reply): server reports exact bytes on disk via 409
  const mismatch = await sendChunk(100, bytes.slice(100, 200));
  const mismatchJson = await mismatch.json();
  const second = await sendChunk(chunkSize, bytes.slice(chunkSize, chunkSize * 2));
  const secondJson = await second.json();
  const third = await sendChunk(chunkSize * 2, bytes.slice(chunkSize * 2));
  const thirdJson = await third.json();
  // Retrying the final chunk after a dropped 200 ACK returns the same finalized name idempotently
  const replayFinal = await sendChunk(chunkSize * 2, bytes.slice(chunkSize * 2));
  const replayFinalJson = await replayFinal.json();

  assert.equal(first.status, 200);
  assert.deepEqual(firstJson, { ok: true, done: false, received: chunkSize });
  assert.equal(hiddenPartial.status, 404);
  assert.equal(mismatch.status, 409);
  assert.deepEqual(mismatchJson, { ok: false, error: 'offset-mismatch', received: chunkSize });
  assert.equal(second.status, 200);
  assert.deepEqual(secondJson, { ok: true, done: false, received: chunkSize * 2 });
  assert.equal(third.status, 200);
  assert.equal(thirdJson.ok, true);
  assert.equal(thirdJson.done, true);
  assert.equal(typeof thirdJson.name, 'string');
  assert.equal(replayFinal.status, 200);
  assert.deepEqual(replayFinalJson, thirdJson);

  const served = await fetch(`${base}/api/upload/${thirdJson.name}`);
  assert.equal(served.status, 200);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), payload);
  const files = await readdir(join(root, 'uploads'));
  assert.deepEqual(files, [thirdJson.name]);
});

test('uploadImage_Should_RejectInvalidChunkParameters_And_OversizedChunks', async (t) => {
  const { port, base } = await withServer(t);
  const headers = { Origin: `http://127.0.0.1:${port}`, 'X-Viewer': '1', 'Content-Type': 'image/png' };
  /** @param {string} query @param {Uint8Array<ArrayBuffer>} body */
  const send = (query, body) => fetch(`${base}/api/upload?${query}`, { method: 'POST', headers, body });
  const sample = new Uint8Array(pngBytes);

  const badId = await send('id=../evil&offset=0&total=100', sample);
  const missingOffset = await send('id=valid-id-01&total=100', sample);
  const totalTooBig = await send(`id=valid-id-02&offset=0&total=${16 * 1024 * 1024}`, sample);
  const offsetPastEnd = await send('id=valid-id-03&offset=100&total=100', sample);
  const exceedsTotal = await send('id=valid-id-04&offset=0&total=4', new Uint8Array(10));
  const chunkTooBig = await send(`id=valid-id-05&offset=0&total=${2 * 1024 * 1024}`, new Uint8Array(1024 * 1024 + 1));
  const missingPart = await send('id=valid-id-06&offset=50&total=200', new Uint8Array(50));

  assert.deepEqual(
    {
      badId: badId.status,
      missingOffset: missingOffset.status,
      totalTooBig: totalTooBig.status,
      offsetPastEnd: offsetPastEnd.status,
      exceedsTotal: exceedsTotal.status,
      chunkTooBig: chunkTooBig.status,
      missingPartStatus: missingPart.status,
      missingPartBody: await missingPart.json(),
    },
    {
      badId: 400,
      missingOffset: 400,
      totalTooBig: 413,
      offsetPastEnd: 400,
      exceedsTotal: 400,
      chunkTooBig: 413,
      missingPartStatus: 409,
      missingPartBody: { ok: false, error: 'offset-mismatch', received: 0 },
    },
  );
});

/** @param {string} uuid @param {string | null} parentUuid @param {string} text */
const childPrompt = (uuid, parentUuid, text) =>
  `${JSON.stringify({ type: 'user', uuid, parentUuid, timestamp: at, promptSource: 'typed', message: { role: 'user', content: text } })}\n`;
/** @param {string} uuid @param {string} parentUuid */
const answerLine = (uuid, parentUuid) =>
  `${JSON.stringify({ type: 'assistant', uuid, parentUuid, timestamp: at, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: `answer ${uuid}` }] } })}\n`;

/**
 * @param {string} base
 * @param {import('node:test').TestContext} t
 * @param {string} [query] - more of the query string, from "&"
 * @param {string} [session]
 */
async function openStream(base, t, query = '', session = sessionId) {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${base}/api/stream?session=${session}${query}`, { signal: controller.signal });
  assert.ok(response.body);
  return sseEvents(response.body);
}

/** @param {{ data: unknown }} event */
const uuids = (event) => (Array.isArray(event.data) ? event.data.map((/** @type {{ uuid: string }} */ entry) => entry.uuid) : []);

test('stream_Should_ShowOnlyActiveBranchOfRewoundConversation', async (t) => {
  const { file, base } = await withServer(t);
  // u1 is the first prompt; p2 was rewound and p3 sent from the same point instead
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Now test it') + answerLine('a2', 'p2') + childPrompt('p3', 'a1', 'Now test it properly'));

  const next = await openStream(base, t);

  assert.deepEqual(uuids(await next()), ['u1', 'a1', 'p3']);
});

// The README tells of this address, for whoever follows one session alone
test('A stream asked for with the token of a copy goes on from it', async (t) => {
  const { file, base } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const { body } = await fetch(`${base}/api/stream?session=${sessionId}`, { signal: controller.signal });
  assert.ok(body);
  const copied = sseEvents(body, 'read');
  const [entries, cursor] = [await copied(), await copied()];
  await appendFile(file, promptLine('u2', 'Second question'));

  const next = await openStream(base, t, `&from=${encodeURIComponent(cursor.data.token)}`);

  assert.deepEqual([uuids(entries), uuids(await next())], [['u1'], ['u2']]);
});

// Its status line tells of the session. A subagent may be at another model
test("The feed of a subagent does not tell its session's model", async (t) => {
  const { file, base } = await withServer(t, { sessionStatus: { at: 1000, model: 'claude-opus-5-5' } });
  const folder = join(file.replace(/[.]jsonl$/, ''), 'subagents');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'agent-a1.jsonl'), promptLine('s1', 'Look for the limit'));

  const [ofSession, ofSubagent] = [await openStream(base, t), await openStream(base, t, '&agent=a1')];

  assert.deepEqual([(await ofSession()).event, (await ofSubagent()).event], ['session-status', 'entries']);
});

// A session started just now has no transcript until its first message: it is ready, with nothing in it — waiting for
// that message — not missing; its entries come once Claude Code writes them
test('stream_Should_ShowRunningSessionAsReady_BeforeItsTranscriptIsWritten', async (t) => {
  const { file, base } = await withServer(t);
  await rm(file);
  const next = await openStream(base, t);

  const before = (await next()).event;
  await writeFile(file, promptLine('f1', 'Hello'));
  const entries = await next();

  assert.deepEqual([before, uuids(entries)], ['ready', ['f1']]);
});

// A session Claude Code has not open, with no transcript: the page hears it is missing, then — should the transcript
// come after all — its entries, and that the feed is ready to be shown
test('stream_Should_ShowTranscriptThatAppearsAfterItWasMissing', async (t) => {
  const { root, base } = await withServer(t);
  const fresh = '9b1d2c30-5555-4666-8777-988899990000';
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${base}/api/stream?session=${fresh}`, { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body);

  const before = (await next()).event;
  await writeFile(join(root, 'D--dev-x', `${fresh}.jsonl`), promptLine('f1', 'Hello'));
  const entries = await next();
  // a ready that never comes is waited for two seconds, not forever
  const after = (await Promise.race([next(), new Promise((done) => setTimeout(() => done({ event: 'nothing' }), 2000))])).event;

  assert.deepEqual([before, entries.event, uuids(entries), after], ['missing', 'entries', ['f1'], 'ready']);
});

// A tab duplicated from the page runs a fork of its session, whose transcript Claude Code writes only with its first new
// message: until then the fork's feed is the conversation it was forked from; once the fork's own transcript is written —
// that conversation again, and what came after — the feed starts over from it
test('stream_Should_ShowConversationForkedFrom_UntilForksOwnTranscriptIsWritten', async (t) => {
  const { root, base } = await withServer(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${base}/api/stream?session=${forkedSession}`, { signal: controller.signal });
  assert.ok(response.body);
  const next = sseEvents(response.body);
  /** The next event of these kinds, those of others passed by — waited for three seconds, not forever. @param {readonly string[]} kinds */
  const nextOf = (kinds) => {
    const found = (async () => {
      for (;;) {
        const event = await next();
        if (kinds.includes(event.event)) return event;
      }
    })();
    return Promise.race([found, new Promise((done) => setTimeout(() => done({ event: 'nothing' }), 3000))]);
  };

  const forkedFromFeed = uuids(await nextOf(['entries', 'missing']));
  await writeFile(join(root, 'D--dev-x', `${forkedSession}.jsonl`), promptLine('u1', 'First question') + childPrompt('f2', 'u1', 'And the fork goes on'));
  const startedOver = (await nextOf(['reset', 'entries'])).event;
  const ownFeed = uuids(await nextOf(['entries']));

  assert.deepEqual({ forkedFromFeed, startedOver, ownFeed }, { forkedFromFeed: ['u1'], startedOver: 'reset', ownFeed: ['u1', 'f2'] });
});

// The fork's feed shows its parent's conversation. A long output that was left out of the feed, and a picture, open there as
// they do in the parent's own
test('entryAndImage_Should_OpenFromAForksFeed_BeforeItsFirstMessage', async (t) => {
  const { file, base } = await withServer(t);
  const output = 'line of output\n'.repeat(400);
  const call = { type: 'assistant', uuid: 'c1', parentUuid: 'u2', timestamp: at, message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }] } };
  const result = { type: 'user', uuid: 'r1', parentUuid: 'c1', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: output }] }, toolUseResult: { stdout: output, stderr: '' } };
  await appendFile(file, `${imageLine('u2', 'image/png')}${JSON.stringify(call)}\n${JSON.stringify(result)}\n`);
  const feed = (await (await openStream(base, t, '', forkedSession))()).data;
  const entryOf = (/** @type {string} */ uuid) => feed.find((/** @type {{ uuid: string }} */ entry) => entry.uuid === uuid);

  const whole = await fetch(`${base}/api/entry?session=${forkedSession}&at=${entryOf('r1').full}`);
  const picture = await fetch(`${base}${entryOf('u2').message.content[0].source.url}`);

  assert.deepEqual([whole.status, picture.status], [200, 200]);
  assert.equal((await whole.json()).message.content[0].content, output);
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), pngBytes);
});

// A page keeps a copy to read offline, and asks for the prompts of the entries it opened without. For a fork both are of the
// conversation that the fork's feed shows
test('snapshotAndPrompts_Should_BeOfTheConversationForkedFrom_BeforeAForksFirstMessage', async (t) => {
  const { file, base } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Second question') + answerLine('a2', 'p2'));
  const read = async (/** @type {string} */ path) => (await fetch(`${base}${path}`)).json();

  const snapshot = await read(`/api/snapshot?session=${forkedSession}&tail=2`);
  const { prompts } = await read(`/api/prompts?session=${forkedSession}&first=2`);

  assert.deepEqual(
    { earlier: snapshot.earlier, entries: uuids({ data: snapshot.entries }), prompts: prompts.map((/** @type {{ label: string }} */ prompt) => prompt.label) },
    { earlier: 2, entries: ['p2', 'a2'], prompts: ['First question'] },
  );
});

// The fork's terminal has its parent's conversation, and /rewind there lists the messages of it. The fork can be rewound among
// them, and only the fork's own feed loses the branch
test('rewind_Should_RewindAFork_BeforeItsFirstMessage_LeavingTheConversationForkedFrom', async (t) => {
  const { file, base, port, calls } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Now test it') + answerLine('a2', 'p2'));

  const response = await post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: forkedSession, prompt: 'p2', action: 'conversation' }));
  const shown = await Promise.all([forkedSession, sessionId].map(async (session) => uuids(await (await openStream(base, t, '', session))())));

  assert.deepEqual(
    { reply: JSON.parse(response.body), rewound: calls.map(([call, session]) => [call, session]), shown },
    { reply: { ok: true, prompt: 'Now test it' }, rewound: [['rewind', forkedSession]], shown: [['u1', 'a1'], ['u1', 'a1', 'p2', 'a2']] },
  );
});

// A subagent's row in the fork's feed opens the subagent's transcript, which is kept beside the parent's. What the parent runs
// in the background is not the fork's
test('subagents_Should_OpenFromAForksFeed_BeforeItsFirstMessage_ItsTasksNone', async (t) => {
  const { file, root, base } = await withServer(t);
  const folder = join(file.replace(/[.]jsonl$/, ''), 'subagents');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'agent-aroutes.meta.json'), JSON.stringify({ toolUseId: 'toolu_routes', agentType: 'Explore', description: 'Find the routes' }));
  await writeFile(join(folder, 'agent-aroutes.jsonl'), childPrompt('s1', 'none', 'Find them'));
  await appendFile(file, backgroundCommand(join(root, 'bdev.output')));
  const listed = async (/** @type {string} */ path) => (await fetch(`${base}${path}?session=${forkedSession}`)).json();

  const [subagent] = await listed('/api/subagents');
  const feed = uuids(await (await openStream(base, t, `&agent=${subagent?.agentId}`, forkedSession))());

  assert.deepEqual({ subagent, feed, tasks: await listed('/api/tasks') }, { subagent: { agentId: 'aroutes', toolUseId: 'toolu_routes', agentType: 'Explore', description: 'Find the routes' }, feed: ['s1'], tasks: [] });
});

test('stream_Should_RebuildFeedWhenSessionIsRewoundWhileOpen', async (t) => {
  const { file, base } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Now test it') + answerLine('a2', 'p2'));
  const next = await openStream(base, t);
  assert.deepEqual(uuids(await next()), ['u1', 'a1', 'p2', 'a2']);
  assert.equal((await next()).event, 'ready');

  await appendFile(file, childPrompt('p3', 'a1', 'Now test it properly'));

  assert.equal((await next()).event, 'reset');
  assert.deepEqual(uuids(await next()), ['u1', 'a1', 'p3']);
});

test('rewind_Should_RewindToChosenMessageAndHideItsBranchFromFeedAtOnce', async (t) => {
  const { file, base, port, calls } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Now test it') + answerLine('a2', 'p2'));
  const next = await openStream(base, t);
  assert.deepEqual(uuids(await next()), ['u1', 'a1', 'p2', 'a2']);
  assert.equal((await next()).event, 'ready');

  const response = await post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: sessionId, prompt: 'p2', action: 'conversation' }));

  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(response.body), { ok: true, prompt: 'Now test it' });
  assert.deepEqual(calls, [['rewind', sessionId, JSON.stringify({ stepsUp: 1, prompt: 'Now test it', sentAt: Date.parse(at), action: 'conversation' })]]);
  // the terminal no longer shows the rewound messages, so neither does the page
  assert.equal((await next()).event, 'reset');
  assert.deepEqual(uuids(await next()), ['u1', 'a1']);
});

// A rewind the terminal did not go through — the next prompt goes on from the branch rewound on the page, not from beside
// it — hides that branch no longer: the feed starts over with the conversation as it goes on
test('rewind_Should_ShowBranchConversationWentOnIn_WhenNextPromptComesFromIt', async (t) => {
  const { file, base, port } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Now test it') + answerLine('a2', 'p2'));
  const next = await openStream(base, t);
  await next();
  await next();
  await post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: sessionId, prompt: 'p2', action: 'conversation' }));
  const rewound = [(await next()).event, uuids(await next())];

  // an entry the feed always shows comes with the prompt: the page is sent something either way
  await appendFile(file, childPrompt('p3', 'a2', 'Go on') + `${JSON.stringify({ type: 'ai-title', aiTitle: 'Testing it' })}\n`);

  const wentOn = [(await next()).event, uuids(await next()).filter((uuid) => uuid !== undefined)];

  assert.deepEqual({ rewound, wentOn }, { rewound: ['reset', ['u1', 'a1']], wentOn: ['reset', ['u1', 'a1', 'p2', 'a2', 'p3']] });
});

// A session may be rewound again before the next prompt. The terminal's menu does not list the messages that were rewound
// already, so the chosen message is counted without them, and none of them can be rewound to
test('rewind_Should_CountOnlyMessagesStillThere_When_RewoundAgain', async (t) => {
  const { file, port, calls } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Now test it') + answerLine('a2', 'p2') + childPrompt('p3', 'a2', 'And publish it') + answerLine('a3', 'p3'));
  const rewindTo = (/** @type {string} */ prompt) => post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: sessionId, prompt, action: 'conversation' }));

  const statuses = [(await rewindTo('p3')).status, (await rewindTo('p2')).status, (await rewindTo('p3')).status];

  assert.deepEqual({ statuses, stepsUp: calls.map(([, , request]) => JSON.parse(String(request)).stepsUp) }, { statuses: [200, 200, 404], stepsUp: [1, 1] });
});

/** After the session's first prompt, u1: its answer, and the prompts p2 and p3 with theirs. */
const threeTurns = answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Now test it') + answerLine('a2', 'p2') + childPrompt('p3', 'a2', 'And publish it') + answerLine('a3', 'p3');

/** Gives the prompts that a page is shown of the session now. @param {string} base */
const shownPrompts = async (base) => {
  const { entries } = await (await fetch(`${base}/api/snapshot?session=${sessionId}`)).json();
  return uuids({ data: entries }).filter((/** @type {string} */ uuid) => !uuid.startsWith('a'));
};

// After a rewind to the first message the next prompt follows no entry: the conversation begins anew with it. What was rewound
// does not come back into the feed then, though the page's own note of the rewind ends
test('rewind_Should_LeaveTheNewConversationAlone_When_TheFirstMessageWasRewound', async (t) => {
  const { file, base, port } = await withServer(t);
  await writeFile(file, childPrompt('p1', null, 'Build it') + answerLine('a1', 'p1') + childPrompt('p2', 'a1', 'Now test it') + answerLine('a2', 'p2'));

  await post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: sessionId, prompt: 'p1', action: 'conversation' }));
  const rewound = await shownPrompts(base);
  await appendFile(file, childPrompt('p3', null, 'Build another') + answerLine('a3', 'p3'));

  assert.deepEqual([rewound, await shownPrompts(base)], [[], ['p3']]);
});

// Claude Code holds a rewind in memory alone. If it is restarted before the next prompt, it reads the transcript and has the
// messages back. The feed shows them again then, and the terminal's menu counts them all
test('rewind_Should_BeForgotten_When_ClaudeCodeOpensTheSessionAnew', async (t) => {
  const open = { id: sessionId, cwd: 'D:\\dev\\x', startedAt: 1000, agent: /** @type {const} */ ('claude') };
  const started = [open];
  const { file, base, port, calls } = await withServer(t, { started });
  await appendFile(file, threeTurns);
  const rewindTo = (/** @type {string} */ prompt) => post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: sessionId, prompt, action: 'conversation' }));

  await rewindTo('p2');
  const rewound = await shownPrompts(base);
  const next = await openStream(base, t);
  const feed = [uuids(await next())];
  await next();
  started[0] = { ...open, startedAt: 2000 };
  const startedOver = (await next()).event;
  feed.push(uuids(await next()));
  await rewindTo('u1');

  assert.deepEqual({ rewound, feed, startedOver }, { rewound: ['u1'], feed: [['u1', 'a1'], ['u1', 'a1', 'p2', 'a2', 'p3', 'a3']], startedOver: 'reset' });
  assert.deepEqual(calls.map(([, , request]) => JSON.parse(String(request)).stepsUp), [2, 3]);
});

// /rewind typed in the page's box opens Claude Code's own menu, which the page shows as a card. The message picked there goes
// from the feed at once, as one rewound to by the feed's button does
test('dialog_Should_TakeTheRewoundMessagesOffTheFeed_When_TheAnswerRewindsTheSession', async (t) => {
  /** @type {Partial<ReturnType<typeof fakeComposer>['composer']>} */
  const terminal = {
    answer: async (_id, _answer, menu) => {
      const message = (await menu()).find(({ prompt }) => prompt === 'Now test it');
      assert.ok(message);
      return { ok: true, prompt: message.prompt, rewind: message.rewind };
    },
  };
  const { file, base, port } = await withServer(t, { terminal });
  await appendFile(file, threeTurns);

  const { body } = await post(port, '/api/dialog', pageHeaders(port), JSON.stringify({ session: sessionId, dialog: 'of what is asked', pressed: { option: 0 }, words: '' }));

  assert.deepEqual({ reply: JSON.parse(body), shown: await shownPrompts(base) }, { reply: { ok: true, prompt: 'Now test it' }, shown: ['u1'] });
});

for (const [what, action, reply] of /** @type {const} */ ([
  ['that the terminal refused', 'conversation', { ok: false, error: 'message-not-found' }],
  ['of the code alone', 'code', { ok: true, restoredPrompt: false }],
])) {
  test(`A rewind ${what} leaves the feed as it is`, async (t) => {
    const { file, base, port } = await withServer(t, { terminal: { rewind: async () => reply } });
    await appendFile(file, threeTurns);

    await post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: sessionId, prompt: 'p2', action }));

    assert.deepEqual(await shownPrompts(base), ['u1', 'p2', 'p3']);
  });
}

// The terminal takes seconds to rewind. If a message reaches the agent meanwhile, the conversation goes on from it and was not
// rewound: all of it stays in the feed. So the message must not be taken for the last one before the rewind
test('rewind_Should_LeaveTheFeedWhole_When_TheConversationWentOnMeanwhile', async (t) => {
  /** @type {() => Promise<void>} */
  let goOn = async () => undefined;
  const { file, base, port } = await withServer(t, { terminal: { rewind: async () => {
    await goOn();
    return { ok: true, restoredPrompt: true };
  } } });
  await appendFile(file, threeTurns);
  goOn = () => appendFile(file, childPrompt('p4', 'a3', 'And deploy it'));

  await post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: sessionId, prompt: 'p3', action: 'conversation' }));

  assert.deepEqual(await shownPrompts(base), ['u1', 'p2', 'p3', 'p4']);
});

test('rewind_Should_RefuseUnknownMessageOrActionWithoutTouchingTerminal', async (t) => {
  const { file, port, calls } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1'));
  /** @param {unknown} request */
  const rewind = (request) => post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: sessionId, ...Object(request) }));

  const replies = await Promise.all([rewind({ prompt: 'a1', action: 'conversation' }), rewind({ prompt: 'u1', action: 'delete' })]);

  assert.deepEqual(replies.map((reply) => reply.status), [404, 400]);
  assert.deepEqual(calls, []);
});

test('Clearing CLI input requires a viewer request for a valid session and never sends a prompt', async (t) => {
  const { port, calls } = await withServer(t);
  const path = '/api/input/clear';
  const body = JSON.stringify({ session: sessionId });
  assert.equal((await post(port, path, {}, body)).status, 403);
  assert.equal((await post(port, path, pageHeaders(port), '{}')).status, 400);
  const reply = await post(port, path, pageHeaders(port), body);
  assert.equal(reply.status, 200);
  assert.deepEqual(JSON.parse(reply.body), { ok: true, cleared: true });
  assert.deepEqual(calls.filter(([name]) => name !== undefined && ['send', 'sendNow', 'interrupt', 'clearInput'].includes(name)), [['clearInput', sessionId]]);
});

// What waits in the session's queue is taken back for the page's box: the terminal's words come back to the page
test('queueBack_Should_TakeSessionsQueueBackForThePagesBox', async (t) => {
  const { port, calls } = await withServer(t);

  const response = await post(port, '/api/queue/back', pageHeaders(port), JSON.stringify({ session: sessionId }));

  assert.deepEqual({ reply: JSON.parse(response.body), asked: calls.filter(([name]) => name === 'takeBackQueue') }, { reply: { ok: true, text: 'Check the limits' }, asked: [['takeBackQueue', sessionId]] });
});

test('queueBack_Should_PassTheCodexPreviewTheUserChoseToEdit', async (t) => {
  const { port, calls } = await withServer(t);
  await post(port, '/api/queue/back', pageHeaders(port), JSON.stringify({ session: sessionId, shown: 'Check the limits' }));
  assert.deepEqual(calls.filter(([name]) => name === 'takeBackQueue'), [['takeBackQueue', sessionId, 'Check the limits']]);
});

// The terminal's box may show a part of them alone, or a mark for what was pasted. Claude Code writes down each as it goes there. It did so
// for all of an earlier queue as well
test('The messages taken back out of the queue are told by the transcript', async (t) => {
  const noted = (/** @type {string} */ operation, /** @type {string} */ content) => `${JSON.stringify({ type: 'queue-operation', operation, timestamp: at, content })}\n`;
  const pasted = 'Look:\n\n<pasted_content id="0cf2">\none\ntwo\n</pasted_content id="0cf2">';
  /** @type {import('../server/composer.js').Composer['takeBackQueue']} */
  const takeBackQueue = async (_, shown, queue) => {
    if (queue === undefined) throw new Error('nobody tells of the queue');
    const { waiting, takenBack } = await queue();
    const before = await takenBack();
    await appendFile(file, noted('popAll', 'Mind the frost') + noted('popAll', pasted));
    return { ok: true, text: [waiting, before, await takenBack()].map((messages) => messages.join('|')).join(' / ') };
  };
  const { file, port } = await withServer(t, { terminal: { takeBackQueue } });
  await appendFile(file, noted('enqueue', 'Water the beans') + noted('popAll', 'Water the beans') + noted('enqueue', 'Mind the frost') + noted('enqueue', pasted));

  const response = await post(port, '/api/queue/back', pageHeaders(port), JSON.stringify({ session: sessionId }));

  assert.deepEqual(JSON.parse(response.body), { ok: true, text: 'Mind the frost|Look:\none\ntwo /  / Mind the frost|Look:\none\ntwo' });
});

// A Codex side conversation is archived from the page, as Codex archives it in its terminal; the page that asks about herdr next is told
// that it is gone
test('sideArchive_Should_ArchiveSideConversationFromThePage_AndHaveHerdrLookedAtAnew', async (t) => {
  const { port, calls } = await withServer(t);

  const response = await post(port, '/api/side/archive', pageHeaders(port), JSON.stringify({ session: sessionId }));

  assert.deepEqual({ reply: JSON.parse(response.body), done: calls }, { reply: { ok: true }, done: [['archiveSide', sessionId], ['herdr looked at anew']] });
});

test('interrupt_Should_HideStoppedPromptClaudeGaveBackFromFeedAtOnce', { timeout: 5000 }, async (t) => {
  const { file, base, port } = await withServer(t, { takenBack: 'Now test it' });
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Now test it'));
  const next = await openStream(base, t);
  assert.deepEqual(uuids(await next()), ['u1', 'a1', 'p2']);
  assert.equal((await next()).event, 'ready');

  const response = await post(port, '/api/interrupt', pageHeaders(port), JSON.stringify({ session: sessionId }));

  assert.deepEqual(JSON.parse(response.body), { ok: true, pane: 'w3D:p1', prompt: 'Now test it' });
  // the terminal takes the prompt out of the conversation, so does the page
  assert.equal((await next()).event, 'reset');
  assert.deepEqual(uuids(await next()), ['u1', 'a1']);
});

// agy rewound from the page: the message counted among those its /rewind lists, the conversation and the files changed
// since rewound together — the message back for the page's box — and its branch out of the feed at once, as agy's
// terminal shows it, before agy writes anything of it
test('rewind_Should_RewindAgysConversationWithItsFiles_AndHideItsBranchAtOnce', async (t) => {
  const id = '9342f993-b892-4839-845d-ce2d261b092e';
  const home = await agyHome({ conversations: [{ id, request: 'Add the price filter', summary: { title: 'Price filter', folder: 'file:///D:/dev/shop' } }], typedIn: [id] });
  const step = (/** @type {number} */ index, /** @type {string} */ type, /** @type {Record<string, unknown>} */ fields) => JSON.stringify({ step_index: index, source: type === 'USER_INPUT' ? 'USER_EXPLICIT' : 'MODEL', type, status: 'DONE', created_at: `2026-11-10T06:35:0${index}Z`, ...fields });
  const steps = [step(1, 'PLANNER_RESPONSE', { content: 'Added.' }), step(2, 'USER_INPUT', { content: '<USER_REQUEST>Now test it</USER_REQUEST>' }), step(3, 'PLANNER_RESPONSE', { content: 'Tested.' })];
  await appendFile(join(home, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl'), steps.map((line) => `${line}\n`).join(''));
  const { base, port, calls } = await withServer(t, { agy: home });

  const response = await post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: id, prompt: 'agy-2', action: 'both' }));
  const controller = new AbortController();
  t.after(() => controller.abort());
  const stream = await fetch(`${base}/api/stream?session=${id}`, { signal: controller.signal });
  assert.ok(stream.body);
  const shown = uuids(await sseEvents(stream.body)());

  assert.deepEqual(
    { reply: JSON.parse(response.body), calls: calls.filter((call) => call[0] === 'rewind'), prompts: shown.filter((uuid) => /^agy-\d+$/.test(uuid)) },
    { reply: { ok: true, prompt: 'Now test it' }, calls: [['rewind', id, JSON.stringify({ stepsUp: 1, prompt: 'Now test it', sentAt: Date.parse('2026-11-10T06:35:02Z'), action: 'both' })]], prompts: ['agy-0', 'agy-1'] },
  );
});

// agy rewound in its own terminal — the page did nothing: its run's log tells to which step, the transcript nothing
// until the next message — the rewound steps are out of the feed and of the page's copy to read offline, as agy's
// terminal shows the conversation
test('stream_Should_HideStepsAgyRewoundInItsTerminal_AsItsLogTells', async (t) => {
  const id = '9342f993-b892-4839-845d-ce2d261b092e';
  const home = await agyHome({ conversations: [{ id, request: 'Add the price filter', summary: { title: 'Price filter', folder: 'file:///D:/dev/shop' } }], typedIn: [id] });
  const step = (/** @type {number} */ index, /** @type {string} */ type, /** @type {Record<string, unknown>} */ fields) => JSON.stringify({ step_index: index, source: type === 'USER_INPUT' ? 'USER_EXPLICIT' : 'MODEL', type, status: 'DONE', created_at: `2026-11-10T06:35:0${index}Z`, ...fields });
  const steps = [step(1, 'PLANNER_RESPONSE', { content: 'Added.' }), step(2, 'USER_INPUT', { content: '<USER_REQUEST>Now test it</USER_REQUEST>' }), step(3, 'PLANNER_RESPONSE', { content: 'Tested.' })];
  await appendFile(join(home, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl'), steps.map((line) => `${line}\n`).join(''));
  const { base } = await withServer(t, { agy: home, agyRewound: { conversation: id, step: 1, at: Date.parse('2026-11-10T06:40:00Z') } });

  const controller = new AbortController();
  t.after(() => controller.abort());
  const stream = await fetch(`${base}/api/stream?session=${id}`, { signal: controller.signal });
  assert.ok(stream.body);
  const shown = uuids(await sseEvents(stream.body)());
  const snapshot = await (await fetch(`${base}/api/snapshot?session=${id}`)).json();
  /** @type {unknown[]} */
  const offline = snapshot.entries;

  assert.deepEqual(
    { shown, offline: offline.flatMap((entry) => (isRecord(entry) && typeof entry.uuid === 'string' ? [entry.uuid] : [])) },
    { shown: ['agy-0', 'agy-1', 'agy-1-end'], offline: ['agy-0', 'agy-1', 'agy-1-end'] },
  );
});

// The phrases sent from the page — a command, a word or a few — count once the terminal took them: the page is told
// the ten sent most, the most first, each as typed last; one refused, or a prompt of several lines, counts for none
test('phrases_Should_CountPhrasesSentFromThePage_TheMostSentFirst', async (t) => {
  const { base, port } = await withServer(t, { refused: 'not this one' });
  for (const text of ['давай', '/clear', 'Давай', 'not this one', 'line one\nline two', '/clear', 'давай']) await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text }));

  const told = await (await fetch(`${base}/api/phrases`)).json();

  assert.deepEqual(told, [
    { text: 'давай', count: 3 },
    { text: '/clear', count: 2 },
  ]);
});

// agy stopped puts nothing back into its box, as Claude Code does: the prompt it had done nothing for yet comes back to
// the page's box from its conversation — staying in it, as agy's terminal shows it; one agy had started on does not
test('interrupt_Should_GiveAgysPromptBack_When_AgyHadDoneNothingForItYet', { timeout: 5000 }, async (t) => {
  const waiting = '9342f993-b892-4839-845d-ce2d261b092e';
  const started = '2632fe17-eb57-4aa1-b031-4ea2fd962dda';
  const home = await agyHome({
    conversations: [
      { id: waiting, request: 'Count the shop tests', summary: { title: 'Shop tests', folder: 'file:///D:/dev/shop' } },
      { id: started, request: 'Sort the price list', summary: { title: 'Prices', folder: 'file:///D:/dev/shop' } },
    ],
    typedIn: [],
  });
  const thinking = { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-10T06:35:01Z', thinking: 'The list is long' };
  await appendFile(join(home, 'brain', started, '.system_generated', 'logs', 'transcript_full.jsonl'), `${JSON.stringify(thinking)}\n`);
  const { base, port } = await withServer(t, { agy: home, terminal: { interrupt: async (_, unanswered = async () => undefined) => ({ ok: true, pane: 'w3D:p1', prompt: (await unanswered())?.text }) } });
  const stop = async (/** @type {string} */ session) => JSON.parse((await post(port, '/api/interrupt', pageHeaders(port), JSON.stringify({ session }))).body);

  assert.deepEqual([await stop(waiting), await stop(started)], [
    { ok: true, pane: 'w3D:p1', prompt: 'Count the shop tests' },
    { ok: true, pane: 'w3D:p1' },
  ]);
  const { entries } = await (await fetch(`${base}/api/snapshot?session=${waiting}`)).json();
  assert.deepEqual(uuids({ data: entries }), ['agy-0']);
});

// What a session's "/" offers is asked for by its agent and the folder it started in — its project's skills and commands
// are there, as Claude Code has them, though the session moved on with cd; a session id that is no id is refused
test('commands_Should_OfferWhatSessionsAgentHasInFolderItStartedIn', async (t) => {
  const { file, base } = await withServer(t);
  const folder = tempDir('csv-commands-');
  await appendFile(file, `${JSON.stringify({ type: 'user', uuid: 'u2', timestamp: at, cwd: folder, message: { role: 'user', content: 'Next' } })}\n`);

  const offered = await (await fetch(`${base}/api/commands?session=${sessionId}`)).json();
  const refused = await fetch(`${base}/api/commands?session=nope`);

  assert.deepEqual({ offered, refused: refused.status }, { offered: [{ name: '/claude', hint: '', about: 'D:\\dev\\x', source: 'built-in' }], refused: 400 });
});

test('A Codex session without a transcript reads the branch in its live project folder', async (t) => {
  const repo = tempDir('csv-live-codex-');
  await mkdir(join(repo, '.git'));
  await writeFile(join(repo, '.git', 'HEAD'), 'ref: refs/heads/feature/cart\n');
  const { base } = await withServer(t, { paneFolder: repo });
  const response = await fetch(`${base}/api/branch?session=${emptyThread}`);
  assert.deepEqual(await response.json(), { branch: 'feature/cart' });
});

test('branch_Should_ReadBranchCheckedOutInSessionFolderNotOneTranscriptRecorded', async (t) => {
  const { file, base } = await withServer(t);
  const repo = tempDir('csv-repo-');
  await mkdir(join(repo, '.git'));
  await writeFile(join(repo, '.git', 'HEAD'), 'ref: refs/heads/feat/header\n');
  // Claude Code records the branch it saw first; the session moved to another folder with /cd
  await appendFile(file, `${JSON.stringify({ type: 'user', uuid: 'u2', timestamp: at, cwd: repo, gitBranch: 'HEAD', message: { role: 'user', content: 'Next' } })}\n`);

  const response = await fetch(`${base}/api/branch?session=${sessionId}`);

  assert.deepEqual(await response.json(), { branch: 'feat/header' });
});

// The changes of the branch checked out in the session's folder, and one file's diff; a base for the diff that is not
// a commit is refused — git would take "--output=…" for an order
test('changes_Should_GiveBranchChangesInSessionFolder_AndFileDiff_RefusingBaseThatIsNotCommit', async (t) => {
  const { file, base } = await withServer(t);
  const repo = tempDir('csv-repo-');
  const git = (/** @type {string[]} */ ...args) => promisify(execFile)('git', ['-c', 'user.name=Ann', '-c', 'user.email=ann@example.com', ...args], { cwd: repo });
  await git('init', '-q', '-b', 'main');
  await writeFile(join(repo, 'a.txt'), 'one\n');
  await writeFile(join(repo, 'b.txt'), 'three\n');
  await git('add', '-A');
  await git('commit', '-q', '-m', 'start');
  await git('branch', 'next');
  await git('checkout', '-q', '-b', 'feat');
  await writeFile(join(repo, 'a.txt'), 'one\ntwo\n');
  await git('mv', 'b.txt', 'c.txt');
  await appendFile(file, `${JSON.stringify({ type: 'user', uuid: 'u2', timestamp: at, cwd: repo, message: { role: 'user', content: 'Next' } })}\n`);

  const changes = await (await fetch(`${base}/api/changes?session=${sessionId}`)).json();
  const diff = await (await fetch(`${base}/api/changes/file?session=${sessionId}&base=${changes.base.sha}&path=a.txt&status=modified`)).json();
  const refused = await fetch(`${base}/api/changes/file?session=${sessionId}&base=--output=x&path=a.txt&status=modified`);
  const toNext = await (await fetch(`${base}/api/changes?session=${sessionId}&base=next`)).json();
  const renamed = await (await fetch(`${base}/api/changes/file?session=${sessionId}&base=${changes.base.sha}&path=c.txt&old=b.txt&status=renamed`)).json();

  // compared with the branch that the page picks, and a file with what it was before it was renamed
  assert.deepEqual([toNext.base.name, renamed.rows], ['next', []]);
  assert.deepEqual(
    { branch: changes.branch, base: changes.base.name, files: changes.files.map((/** @type {{ path: string }} */ one) => one.path), diff: diff.rows.map((/** @type {{ kind: string, text: string }} */ row) => `${row.kind} ${row.text}`), refused: refused.status },
    { branch: 'feat', base: 'main', files: ['a.txt', 'c.txt'], diff: ['ctx one', 'add two'], refused: 400 },
  );
});

// The file panel asks who changed a file's lines last, and then for the commit behind one, by what it was told of it; a
// commit that is none is refused — git would take "--output=…" for an order
test('blame_Should_TellWhoChangedLinesLast_AndCommitBehindThem_RefusingWhatIsNoCommit', async (t) => {
  const { base } = await withServer(t);
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\n' }, 'Add the cart\n\nPrices come later.');
  const file = encodeURIComponent(join(repo.dir, 'cart.js'));

  const blame = await (await fetch(`${base}/api/file/blame?path=${file}`)).json();
  const [commit] = blame.commits;
  const shown = await (await fetch(`${base}/api/file/commit?path=${file}&commit=${commit?.sha}&file=${commit?.path}`)).json();
  const refused = await fetch(`${base}/api/file/commit?path=${file}&commit=--output=x&file=cart.js`);

  assert.deepEqual(
    { author: commit?.author, runs: blame.runs, message: shown.message, rows: shown.rows, refused: refused.status },
    { author: 'Ann', runs: [{ line: 1, count: 1, commit: commit.sha }], message: 'Add the cart\n\nPrices come later.', rows: [{ kind: 'add', newNo: 1, text: 'one' }], refused: 400 },
  );
});

// Over a pane's terminal the header asks for the branch and its changes by the pane's id — its tab's folder in herdr;
// a pane id that is no id is refused
test('branchAndChanges_Should_ReadPanesFolder_WhenAskedByPaneId', async (t) => {
  const repo = tempDir('csv-pane-repo-');
  const git = (/** @type {string[]} */ ...args) => promisify(execFile)('git', ['-c', 'user.name=Ann', '-c', 'user.email=ann@example.com', ...args], { cwd: repo });
  await git('init', '-q', '-b', 'main');
  await writeFile(join(repo, 'a.txt'), 'one\n');
  await git('add', '-A');
  await git('commit', '-q', '-m', 'start');
  await git('checkout', '-q', '-b', 'feat');
  await writeFile(join(repo, 'a.txt'), 'one\ntwo\n');
  const { base } = await withServer(t, { paneFolder: repo });

  const branch = await (await fetch(`${base}/api/branch?pane=w1:p1`)).json();
  const changes = await (await fetch(`${base}/api/changes?pane=w1:p1`)).json();
  const diff = await (await fetch(`${base}/api/changes/file?pane=w1:p1&base=${changes.base.sha}&path=a.txt&status=modified`)).json();
  const bad = await fetch(`${base}/api/branch?pane=../bad`);

  assert.deepEqual(
    { branch, changes: changes.files.map((/** @type {{ path: string }} */ one) => one.path), diff: diff.rows.map((/** @type {{ kind: string, text: string }} */ row) => `${row.kind} ${row.text}`), bad: bad.status },
    { branch: { branch: 'feat' }, changes: ['a.txt'], diff: ['ctx one', 'add two'], bad: 400 },
  );
});

/** A pane in the folder of a branch, feat, that changed one file; and what the page asks and tells there. @param {import('node:test').TestContext} t */
async function paneOnBranch(t) {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\n' }, 'Add the cart');
  await repo.git('branch', 'next');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'cart.js': 'one\ntwo\n' }, 'Add two');
  const { base, port } = await withServer(t, { paneFolder: repo.dir });
  /** @param {string} address @param {Record<string, string>} [query] */
  const ask = async (address, query = {}) => {
    const response = await fetch(`${base}${address}?${new URLSearchParams({ pane: 'w1:p1', ...query })}`);
    return response.ok ? await response.json() : response.status;
  };
  /** @param {string} address @param {object} told */
  const tell = async (address, told) => {
    const { status, body } = await post(port, address, pageHeaders(port), JSON.stringify(told));
    return status === 200 ? JSON.parse(body) : status;
  };
  return { repo, ask, tell };
}

test('A changed file comes in both versions, by the change told of it', async (t) => {
  const { ask } = await paneOnBranch(t);

  const { files } = await ask('/api/changes', { mode: 'own' });
  const { commit, path, from, to } = files[0].edits[0];
  const versions = await ask('/api/changes/versions', { mode: 'own', commit, path, from, to });
  const refused = [await ask('/api/changes', { mode: 'any' }), await ask('/api/changes/versions', { mode: 'own', path, from }), await ask('/api/changes/versions', { mode: 'own', from, to })];

  assert.deepEqual({ versions, refused }, { versions: { ok: true, before: 'one\n', after: 'one\ntwo\n', isNow: true }, refused: [400, 400, 400] });
});

test('The viewer remembers what the commits of a branch changed: asked again, it tells it though git itself could not any more', async (t) => {
  const { repo, ask } = await paneOnBranch(t);
  await repo.commit({ 'cart.js': 'one\ntwo\nthree\n' }, 'Add three');

  const first = await ask('/api/changes', { mode: 'own' });
  // the file as it was between the two commits: nothing but the commits one by one needs it
  const between = first.files[0].edits[0].to;
  await rm(join(repo.dir, '.git', 'objects', between.slice(0, 2), between.slice(2)));

  assert.equal(first.files[0].edits.length, 2);
  assert.deepEqual(await ask('/api/changes', { mode: 'own' }), first);
});

test('Of a version of a changed file it is told who had changed each line last by then, and the commit behind one; what names no version, or no commit, is refused', async (t) => {
  const { ask } = await paneOnBranch(t);

  const { files } = await ask('/api/changes', { mode: 'own' });
  const { commit, path } = files[0].edits[0];
  const blames = [await ask('/api/changes/blame', { path, commit, before: '1' }), await ask('/api/changes/blame', { path, commit }), await ask('/api/changes/blame', { path })];
  const { message, rows } = await ask('/api/changes/commit', { path, commit });
  const refused = [await ask('/api/changes/blame', { commit }), await ask('/api/changes/blame', { path, commit: '--output=x' }), await ask('/api/changes/commit', { path }), await ask('/api/changes/commit', { path, commit: '--output=x' })];

  const subjects = new Map(blames[1].commits.map((/** @type {{ sha: string, subject: string }} */ one) => [one.sha, one.subject]));
  const told = blames.map(({ runs }) => runs.map((/** @type {{ line: number, commit: string }} */ run) => `${run.line} ${subjects.get(run.commit)}`));
  assert.deepEqual({ told, message, rows, refused }, {
    told: [['1 Add the cart'], ['1 Add the cart', '2 Add two'], ['1 Add the cart', '2 Add two']],
    message: 'Add two',
    rows: [{ kind: 'ctx', oldNo: 1, newNo: 1, text: 'one' }, { kind: 'add', newNo: 2, text: 'two' }],
    refused: [400, 400, 400, 400],
  });
});

test('A session is offered the work trees that it works in and those pinned beside it, and the changes of one are told, marked and counted by its folder', async (t) => {
  const { file, base, port } = await withServer(t);
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\n' }, 'Add the cart');
  // where it really is: a temporary folder may be a link
  const dir = await realpath(repo.dir);
  const [feat, spare] = ['feat', 'spare'].map((branch) => `${dir}-${branch}`);
  for (const [branch, folder] of /** @type {const} */ ([['feat', feat], ['spare', spare]])) await repo.git('worktree', 'add', '-q', '-b', branch, folder ?? '');
  await writeFile(join(feat ?? '', 'cart.js'), 'one\ntwo\n');
  const calls = { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'Bash', input: { command: `cd "${feat}" && npm test` } }] };
  await appendFile(file, `${JSON.stringify({ type: 'assistant', uuid: 'a1', timestamp: at, cwd: dir, message: calls })}\n`);
  const part = join(spare ?? '', 'docs');
  await mkdir(part);
  for (const path of [spare, part]) await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope: 'session', change: { action: 'add', pin: { path, at } } }));
  /** @param {string} address @param {Record<string, string>} query */
  const ask = async (address, query) => (await fetch(`${base}${address}?${new URLSearchParams(query)}`)).json();

  const { trees } = await ask('/api/work-trees', { session: sessionId });
  const folder = trees[0].folder;
  const { branch, files, viewed: before } = await ask('/api/changes', { folder, mode: 'own' });
  const { path, from, to } = files[0].edits[0];
  const versions = await ask('/api/changes/versions', { folder, mode: 'own', path, from, to });
  const told = [
    await post(port, '/api/changes/viewed', pageHeaders(port), JSON.stringify({ folder, marks: [files[0].mark], viewed: true })),
    await post(port, '/api/changes/parent', pageHeaders(port), JSON.stringify({ folder, branch: 'feat', parent: 'spare' })),
  ];
  const after = await ask('/api/changes', { folder, mode: 'own' });
  const refused = await Promise.all(['', '?pane=w1:p1', '?session=../x'].map(async (query) => (await fetch(`${base}/api/work-trees${query}`)).status));

  assert.deepEqual(
    {
      trees: trees.map((/** @type {{ folder: string, branch: string, repository: string, isOwn: boolean, at?: number }} */ tree) => [tree.folder, tree.branch, tree.repository, tree.isOwn, tree.at]),
      changes: [branch, path, versions.after, before],
      told: told.map(({ status }) => status),
      after: [after.viewed.length, after.starts[0].parent, after.starts[0].how],
      none: [await ask('/api/changes', { folder: join(repo.dir, 'gone'), mode: 'own' }), await ask('/api/branch', { folder })],
      refused,
    },
    {
      trees: [[feat, 'feat', basename(dir), false, Date.parse(at)], [dir, 'main', basename(dir), true, Date.parse(at)], [spare, 'spare', basename(dir), false, undefined]],
      changes: ['feat', 'cart.js', 'one\ntwo\n', []],
      told: [200, 200],
      after: [1, 'spare', 'chosen'],
      none: [{ ok: false, error: 'not-a-repository' }, { branch: 'feat' }],
      refused: [400, 400, 400],
    },
  );
});

test('A change marked as viewed is told as viewed until the mark is taken off', async (t) => {
  const { ask, tell } = await paneOnBranch(t);
  const viewed = async () => {
    const { files, viewed } = await ask('/api/changes', { mode: 'own' });
    return files.map((/** @type {{ mark: string }} */ { mark }) => viewed.includes(mark));
  };
  const { files } = await ask('/api/changes', { mode: 'own' });
  const marks = files.map((/** @type {{ mark: string }} */ { mark }) => mark);

  const before = await viewed();
  const marked = [await tell('/api/changes/viewed', { marks, viewed: true }), await viewed()];
  const unmarked = [await tell('/api/changes/viewed', { marks, viewed: false }), await viewed()];
  const refused = [await tell('/api/changes/viewed', { marks: 'all', viewed: true }), await tell('/api/changes/viewed', { marks: ['../x'], viewed: true }), await tell('/api/changes/viewed', { marks })];

  assert.deepEqual({ before, marked, unmarked, refused }, { before: [false], marked: [{ ok: true }, [true]], unmarked: [{ ok: true }, [false]], refused: [400, 400, 400] });
});

test('The parent chosen for a branch is kept, until the branch is left to find it by itself again', async (t) => {
  const { ask, tell } = await paneOnBranch(t);
  const start = async () => {
    const [{ parent, how }] = (await ask('/api/changes', { mode: 'own' })).starts;
    return [parent, how];
  };

  const found = await start();
  const chosen = [await tell('/api/changes/parent', { pane: 'w1:p1', branch: 'feat', parent: 'next' }), await start()];
  const left = [await tell('/api/changes/parent', { pane: 'w1:p1', branch: 'feat' }), await start()];
  const refused = [await tell('/api/changes/parent', { pane: 'w1:p1', parent: 'next' }), await tell('/api/changes/parent', { branch: 'feat' })];

  assert.deepEqual({ found, chosen, left, refused }, { found: ['main', 'made-from'], chosen: [{ ok: true }, ['next', 'chosen']], left: [{ ok: true }, ['main', 'made-from']], refused: [400, 400] });
});

test('Over a terminal in a split tab the branch is that of its own pane, not of the first one', async (t) => {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\n' }, 'Add the cart');
  const { base } = await withServer(t, { besideFolder: repo.dir });

  const branches = await Promise.all(['w1:p1', 'w1:p2'].map(async (pane) => (await fetch(`${base}/api/branch?pane=${pane}`)).json()));

  assert.deepEqual(branches, [{}, { branch: 'main' }]);
});

test('sessions_Should_SendOnlySessionsChangedSinceVersionPageHas', async (t) => {
  const { file, base } = await withServer(t);
  /** @param {{ version: number | '', run?: string }} from — an answer before */
  const changes = async ({ version, run = '' }) => (await fetch(`${base}/api/sessions?since=${version}&run=${run}`)).json();
  await new Promise((resolve) => setTimeout(resolve, 5));

  const first = await changes({ version: '' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const quiet = await changes(first);
  await appendFile(file, promptLine('u2', 'Next question'));
  const written = await changes(quiet);

  assert.deepEqual([first.sessions.map((/** @type {{ id: string }} */ session) => session.id), quiet.sessions, written.sessions.map((/** @type {{ id: string }} */ session) => session.id)], [[sessionId], [], [sessionId]]);
  assert.equal(written.total, 1);
});

// It was loaded before the viewer told of its runs, and stays open over an update. The clock may have been set back since the run
// before: what that one told is ahead of all that this one has
test('A page that names no run is told what changed since what this run told it, and the whole list for the version of another', async (t) => {
  const { file, base } = await withServer(t);
  await writeFile(join(dirname(file), '3f2c9a50-1111-4222-8333-944455557777.jsonl'), promptLine('u1', 'Another one'));
  await new Promise((resolve) => setTimeout(resolve, 5));
  /** @param {number | ''} version @returns {Promise<{ version: number, sessions: unknown[] }>} */
  const since = async (version) => (await fetch(`${base}/api/sessions?since=${version}`)).json();
  const first = await since('');
  await new Promise((resolve) => setTimeout(resolve, 5));
  await appendFile(file, promptLine('u2', 'Next question'));

  const [ofThisRun, ofOneBefore, ofOneAhead] = [await since(first.version), await since(first.version - 1), await since(first.version + 3_600_000)];

  assert.deepEqual([first, ofThisRun, ofOneBefore, ofOneAhead].map(({ sessions }) => sessions.length), [2, 1, 2, 2]);
});

test('stream_Should_SendOnlyLatestEntriesOfLongSessionAndCountEarlierOnes', async (t) => {
  const { file, base } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Second question') + answerLine('a2', 'p2'));

  const next = await openStream(base, t, '&tail=2');

  assert.deepEqual(await next(), { event: 'earlier', data: { count: 2 } });
  assert.deepEqual(uuids(await next()), ['p2', 'a2']);
  assert.equal((await next()).event, 'ready');
});

// A long session's feed opens without its earlier entries, counted: the prompts among them are given at once — their
// outline lists them all — labelled as the feed labels its prompts; a count that is no count is refused
test('prompts_Should_GivePromptsOfEarlierEntriesTheFeedOpenedWithout', async (t) => {
  const { file, base } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', '## Second *question*\nwith more') + answerLine('a2', 'p2') + childPrompt('p3', 'a2', 'Third question') + answerLine('a3', 'p3'));

  const reply = await (await fetch(`${base}/api/prompts?session=${sessionId}&first=4`)).json();
  const strange = await fetch(`${base}/api/prompts?session=${sessionId}&first=many`);

  assert.deepEqual(
    { prompts: reply.prompts, strange: strange.status },
    {
      prompts: [
        { id: 'u1', kind: 'prompt', label: 'First question', at },
        { id: 'p2', kind: 'prompt', label: 'Second question', at },
      ],
      strange: 400,
    },
  );
});

test('entry_Should_GiveWholeEntryWhoseToolOutputTheStreamLeftOut', async (t) => {
  const { file, base } = await withServer(t);
  const output = 'x'.repeat(5000);
  const readCall = { type: 'assistant', uuid: 'c1', parentUuid: 'u1', timestamp: at, message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'D:\\x\\a.cs' } }] } };
  const readResult = { type: 'user', uuid: 'r1', parentUuid: 'c1', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: output }] }, toolUseResult: { type: 'text', file: { filePath: 'D:\\x\\a.cs', content: output, numLines: 120 } } };
  await appendFile(file, `${JSON.stringify(readCall)}\n${JSON.stringify(readResult)}\n`);
  const next = await openStream(base, t);
  const lite = (await next()).data.find((/** @type {{ uuid: string }} */ entry) => entry.uuid === 'r1');

  const whole = await (await fetch(`${base}/api/entry?session=${sessionId}&at=${lite.full}`)).json();
  const inside = await fetch(`${base}/api/entry?session=${sessionId}&at=${lite.full + 1}`);

  assert.equal(lite.message.content[0].deferred.meta, '120 lines');
  assert.deepEqual([whole.toolUseResult.file.numLines, whole.message.content[0].content], [120, output]);
  assert.equal(inside.status, 404);
});

test('snapshot_Should_GiveLatestEntriesOfSessionAtOnceToKeepForReadingOffline', async (t) => {
  const { file, base } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Second question') + answerLine('a2', 'p2'));

  const snapshot = await (await fetch(`${base}/api/snapshot?session=${sessionId}&tail=2`)).json();

  assert.deepEqual({ earlier: snapshot.earlier, uuids: snapshot.entries.map((/** @type {{ uuid: string }} */ entry) => entry.uuid) }, { earlier: 2, uuids: ['p2', 'a2'] });
});

test('page_Should_WearPaletteTheViewerWasStartedWith', async (t) => {
  const { base } = await withServer(t, { palette: 'sea' });

  const page = await (await fetch(`${base}/`)).text();

  assert.match(page, /<html lang="en" data-palette="sea">/);
  assert.match(page, /<link rel="icon" href="\/b\/[0-9a-f]+\/favicons\/sea\.svg"/);
});

// iOS puts no SVG on the home screen: without a PNG of its own it takes a shot of the page instead
test('page_Should_OfferHomeScreenIconInItsPalette_ForEveryPalette', async (t) => {
  for (const palette of palettes) {
    const { base } = await withServer(t, { palette });

    const page = await (await fetch(`${base}/`)).text();
    const href = /<link rel="apple-touch-icon" href="([^"]+)">/.exec(page)?.[1];
    assert.match(String(href), new RegExp(`^/b/[0-9a-f]+/favicons/${palette}\\.png$`));
    const icon = await fetch(`${base}${href}`);
    const body = Buffer.from(await icon.arrayBuffer());

    assert.equal(icon.headers.get('content-type'), 'image/png');
    // PNG header: the size iOS asks for, and colour type 2 — no alpha channel, since iOS paints transparent corners black
    assert.deepEqual(
      { signature: body.subarray(1, 4).toString('ascii'), width: body.readUInt32BE(16), height: body.readUInt32BE(20), colourType: body.readUInt8(25) },
      { signature: 'PNG', width: 180, height: 180, colourType: 2 },
      palette,
    );
  }
});

// The herdr workspaces of the listed sessions, for the page to group and search by; asked every few seconds
test('workspaces_Should_ServeWorkspacesOfListedSessions_And_AnswerUnchangedReplyWithNotModified', async (t) => {
  const { port } = await withServer(t);

  const first = await rawGet(port, '/api/workspaces', {});
  const again = await rawGet(port, '/api/workspaces', { 'if-none-match': String(first.headers.etag) });

  assert.equal(first.status, 200);
  assert.deepEqual({ reply: JSON.parse(first.body.toString('utf8')), again: again.status }, { reply: { herdr: true, sessions: { [sessionId]: 'web' }, icons: {} }, again: 304 });
});

// herdr as it is — workspaces, tabs, panes — for the sidebar and the tabs in the session header; asked every few seconds
test('herdr_Should_ServeWhatHerdrShows_And_AnswerUnchangedReplyWithNotModified', async (t) => {
  const { port } = await withServer(t);

  const first = await rawGet(port, '/api/herdr', {});
  const again = await rawGet(port, '/api/herdr', { 'if-none-match': String(first.headers.etag) });

  assert.equal(first.status, 200);
  assert.deepEqual({ reply: JSON.parse(first.body.toString('utf8')), again: again.status }, { reply: { herdr: true, workspaces: [webWorkspace] }, again: 304 });
});

// A proxy that recompresses the reply — Cloudflare, gzip into brotli — drops a strong tag or hands it back weakened
// (W/"…"), and a cache may send several: the tag is weak from the start — the same for the reply gzipped and not — and
// tags are compared weakly, as RFC 9110 has it for If-None-Match, so an unchanged reply still comes back empty; a tag
// of another reply does not pass for it
test('herdr_Should_TagReplyWeakly_And_AnswerNotModified_When_TagComesBackWeakenedOrAmongOthers', async (t) => {
  const { port } = await withServer(t);
  const tag = String((await rawGet(port, '/api/herdr', {})).headers.etag);
  const opaque = tag.replace(/^W\//, '');

  const status = async (/** @type {string} */ ifNoneMatch) => (await rawGet(port, '/api/herdr', { 'if-none-match': ifNoneMatch })).status;

  assert.deepEqual(
    { weak: tag.startsWith('W/"'), weakened: await status(`W/${opaque}`), strong: await status(opaque), amongOthers: await status(`"old", ${tag}`), another: await status('W/"another-reply"') },
    { weak: true, weakened: 304, strong: 304, amongOthers: 304, another: 200 },
  );
});

// The reply's tag comes in a header of the viewer's own as well: Cloudflare does not pass ETag on to Safari, and the
// page sends the tag back itself
test('herdr_Should_GiveReplyTagInHeaderOfItsOwn', async (t) => {
  const { port } = await withServer(t);

  const reply = await rawGet(port, '/api/herdr', {});

  assert.equal(reply.headers['x-viewer-tag'], reply.headers.etag);
});

// A herdr pane's terminal on the page: its screen as it changes, until the pane is gone
test('pane_Should_StreamScreenOfPaneUntilItIsGone', async (t) => {
  const { port } = await withServer(t);

  const reply = await rawGet(port, '/api/pane/stream?pane=w1:p2', {});

  assert.equal(reply.status, 200);
  assert.equal(reply.body.toString('utf8'), `:\n\nevent: screen\ndata: ${JSON.stringify({ text: '\u001b[32mw1:p2\u001b[0m $' })}\n\nevent: gone\ndata: {"missing":false}\n\n`);
});

// Keys go into a terminal — with the power of whoever sits at it — only from the viewer's own page
test('pane_Should_TypeKeysFromViewerPage_And_RefuseOtherSites', async (t) => {
  const { port, typed } = await withServer(t);
  const body = { pane: 'w1:p2', data: 'ls\r', typist: 'phone', turn: 7 };
  /** @param {object} what @param {Record<string, string>} [headers] */
  const tell = (what, headers) => post(port, '/api/pane/input', { ...pageHeaders(port), ...headers }, JSON.stringify(what));

  const typedFromPage = await tell(body);
  const forged = await tell(body, { origin: 'https://evil.example' });
  await tell({ pane: 'w1:p2', data: 'q' });

  assert.deepEqual([typedFromPage.status, JSON.parse(typedFromPage.body), forged.status], [200, { ok: true }, 403]);
  assert.deepEqual(typed, [['w1:p2', 'ls\r', { typist: 'phone', turn: 7 }], ['w1:p2', 'q', undefined]]);
});

// The page imports the terminal as an ES module: a CommonJS file would leave the whole page script unloaded
test('page_Should_GetTerminalLibraryAsModuleItCanImport', async (t) => {
  const { port } = await withServer(t);

  const library = await rawGet(port, '/vendor/xterm.js', {});

  assert.equal(library.status, 200);
  assert.match(library.body.toString('utf8'), /export\s*\{[^}]*\bas Terminal\b/);
});

// The icon picker's full choice of emoji comes from the viewer itself, not the network: the picker's module, the
// database module it imports beside it, and the emoji's data
test('page_Should_GetEmojiPickerAndItsData_FromTheViewer', async (t) => {
  const { port } = await withServer(t);

  const picker = await rawGet(port, '/vendor/emoji-picker/picker.js', {});
  const database = await rawGet(port, '/vendor/emoji-picker/database.js', {});
  const data = await rawGet(port, '/vendor/emoji-picker/data.json', {});

  /** @type {unknown} */
  const emoji = data.status === 200 ? JSON.parse(data.body.toString('utf8')) : undefined;
  assert.deepEqual(
    { statuses: [picker.status, database.status, data.status], imports: /from '\.\/database\.js'/.test(picker.body.toString('utf8')), fox: Array.isArray(emoji) && emoji.some((one) => typeof one === 'object' && one !== null && 'emoji' in one && one.emoji === '🦊') },
    { statuses: [200, 200, 200], imports: true, fox: true },
  );
});

// The emoji picker asks so for the tag of the emoji it keeps, to learn whether there are others by now. What the viewer answers
// itself, at an address of its own, is told whole or not at all
test('A file of the page tells its headers alone to who asks for them alone', async (t) => {
  const { base } = await withServer(t);
  /** @param {string} path @param {string} method */
  const told = async (path, method) => {
    const reply = await fetch(base + path, { method });
    const [type, tag, cache] = ['content-type', 'etag', 'cache-control'].map((name) => reply.headers.get(name));
    return { status: reply.status, type, tag, cache, bytes: (await reply.arrayBuffer()).byteLength };
  };

  for (const path of ['/vendor/emoji-picker/data.json', '/app.js', '/', '/vendor/file-icons/theme.json', '/none.js']) {
    assert.deepEqual(await told(path, 'HEAD'), { ...(await told(path, 'GET')), bytes: 0 }, path);
  }
  assert.equal((await told('/api/health', 'HEAD')).status, 405);
});

// A page with its scripts on is out of the panel's reach, so it is sent with a script of the viewer's at its end that
// tells the panel its height and its scroll: the sheet on a phone grows the page's frame by it and scrolls it. A page
// with its scripts off, and what a page loads beside it, come as they are
test('folderFile_Should_SendPageWithScriptsOn_WithWhatTellsThePanelItsHeight', async (t) => {
  const { root, base } = await withServer(t);
  const site = join(root, 'site');
  await mkdir(site);
  await writeFile(join(site, 'page.html'), '<p>Привет</p>');
  await writeFile(join(site, 'style.css'), 'p { color: red }');
  const folder = Buffer.from(site).toString('base64url');
  const sent = async (/** @type {string} */ file) => (await fetch(`${base}/api/folder/${folder}/${file}`)).text();

  const scripted = await sent('page.html?scripts=1');

  assert.deepEqual(
    { page: scripted.slice(0, 13), tellsHeight: /<script>[^]*fileViews: 'height'[^]*<\/script>\s*$/.test(scripted), plain: await sent('page.html'), beside: await sent('style.css?scripts=1') },
    { page: '<p>Привет</p>', tellsHeight: true, plain: '<p>Привет</p>', beside: 'p { color: red }' },
  );
});

// Out of the panel's reach, it tells the panel of a press on a link to a file, and the browser is kept from going there;
// a link that the page's own script has followed is the page's
test('A page sent with its scripts on tells the panel of its links to files as they are pressed', async (t) => {
  const { root, base } = await withServer(t);
  await writeFile(join(root, 'page.html'), `<a id="code" href="file:///D:/dev/shop/limits.ts#L2"><b>limits</b></a><a id="site" href="https://example.com/">site</a>
    <a id="own" href="own.html">own</a><script>document.getElementById('own').addEventListener('click', (event) => event.preventDefault())</script>`);
  const sent = await (await fetch(`${base}/api/folder/${Buffer.from(root).toString('base64url')}/page.html?scripts=1`)).text();
  const { window } = new JSDOM('<iframe></iframe>', { url: base, runScripts: 'dangerously' });
  t.after(() => window.close());
  const page = window.document.querySelector('iframe')?.contentWindow;
  assert.ok(page);
  // jsdom has no layout: nothing is ever resized
  Reflect.set(page, 'ResizeObserver', class { observe() {} });
  /** @type {unknown[]} */
  const told = [];
  window.addEventListener('message', ({ data }) => told.push(data));
  page.document.write(sent);
  page.document.close();
  const press = (/** @type {string} */ selector) => page.document.querySelector(selector)?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  const left = { code: press('#code b'), site: press('#site'), own: press('#own') };
  await new Promise((done) => setTimeout(done, 50));

  assert.equal(left.code, false);
  assert.equal(left.site, true);
  assert.deepEqual(told.map(pressedAddressTold).filter((address) => address !== undefined), ['file:///D:/dev/shop/limits.ts#L2']);
});

// Beside the code it links it has half of the panel, and the viewer's page cannot scroll it
test('A page sent with its scripts on keeps its reader where they are as it is made narrower', async (t) => {
  const { root, base } = await withServer(t);
  await writeFile(join(root, 'page.html'), '<p>The word is read</p>');
  const sent = await (await fetch(`${base}/api/folder/${Buffer.from(root).toString('base64url')}/page.html?scripts=1`)).text();
  const { window } = new JSDOM('<iframe></iframe>', { url: base, runScripts: 'dangerously' });
  t.after(() => window.close());
  const page = window.document.querySelector('iframe')?.contentWindow;
  assert.ok(page);
  // jsdom has no layout: the word is so far down the view, and the page so wide
  const layout = { width: 800, word: 500 };
  /** @type {(() => void)[]} */
  const observers = [];
  /** @type {number[]} */
  const scrolledBy = [];
  Reflect.set(page, 'ResizeObserver', class { constructor(/** @type {() => void} */ told) { observers.push(told); } observe() {} });
  Reflect.set(page, 'scrollBy', (/** @type {{ top: number }} */ { top }) => scrolledBy.push(top));
  Object.defineProperty(page, 'scrollY', { value: 2000 });
  Reflect.set(page.document, 'caretPositionFromPoint', () => ({ offsetNode: page.document.querySelector('p')?.firstChild, offset: 0 }));
  const boxes = { Range: () => new window.DOMRect(0, layout.word, 8, 16), Element: () => new window.DOMRect(0, 0, layout.width, 9000) };
  for (const [name, box] of Object.entries(boxes)) Object.assign(Reflect.get(page, name).prototype, { getBoundingClientRect: box });
  page.document.write(sent);
  page.document.close();

  Object.assign(layout, { width: 600, word: 700 });
  for (const told of observers) told();

  assert.deepEqual(scrolledBy, [200]);
});

// A page drawn in the panel comes from its folder by the folder's name in the address, so what it loads beside it —
// styles, pictures — comes from there too; it comes in a sandbox that runs no script unless asked, and then in an
// origin of its own; nothing outside the folder is given
test('folderFile_Should_SendPageInSandbox_And_RefuseWhatLiesOutsideItsFolder', async (t) => {
  const { root, base } = await withServer(t);
  const site = join(root, 'site');
  await mkdir(site);
  await writeFile(join(site, 'page.html'), '<p>hi</p>');
  await writeFile(join(root, 'secret.txt'), 'secret');
  const folder = Buffer.from(site).toString('base64url');

  const page = await fetch(`${base}/api/folder/${folder}/page.html`);
  const scripted = await fetch(`${base}/api/folder/${folder}/page.html?scripts=1`);
  const outside = await fetch(`${base}/api/folder/${folder}/..%2Fsecret.txt`);

  assert.deepEqual(
    [page, scripted].map((response) => ({ status: response.status, type: response.headers.get('content-type'), sandbox: response.headers.get('content-security-policy'), nosniff: response.headers.get('x-content-type-options') })),
    [
      { status: 200, type: 'text/html', sandbox: 'sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox', nosniff: 'nosniff' },
      { status: 200, type: 'text/html', sandbox: 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox', nosniff: 'nosniff' },
    ],
  );
  assert.equal(await page.text(), '<p>hi</p>');
  assert.deepEqual({ status: outside.status, body: await outside.json() }, { status: 403, body: { ok: false, error: 'outside' } });
});

// A document linked from the home folder — ~/docs/page.html, as an answer names it — comes from its folder there, as a
// text file linked so does
test('folderFile_Should_SendDocumentOfFolderNamedFromHome', async (t) => {
  const { root, base } = await withServer(t);
  haveHomeAt(t, root);
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, 'docs', 'page.html'), '<p>from home</p>');

  const page = await fetch(`${base}/api/folder/${Buffer.from('~/docs').toString('base64url')}/page.html`);

  assert.deepEqual({ status: page.status, body: await page.text() }, { status: 200, body: '<p>from home</p>' });
});

// The file panel's views come with what they load as they go — the bundle, pdf.js's character maps and decoders, the
// decoders as WebAssembly; nothing above their folders is given
// Its modules name what they load as they go from where they are: ../vendor/…
test('All that the page names is there: what its document links, what its modules load, what its styles do', async (t) => {
  const { base } = await withServer(t);
  const view = fileURLToPath(new URL('../public/view', import.meta.url));
  /** @param {string} source @param {RegExp} name */
  const namesIn = (source, name) => [...source.matchAll(name)].flatMap(([, address]) => address ?? []);
  const modules = await Promise.all((await readdir(view)).map((file) => readFile(join(view, file), 'utf8')));
  const linked = namesIn(await (await fetch(base)).text(), /"(\/b\/[^"]+)"/g);
  const loaded = modules.flatMap((source) => namesIn(source, /'\.\.(\/vendor\/[^']*\w)'/g));

  const missing = [];
  // the styles' own are added as they are read
  const named = new Set([...linked, ...loaded]);
  for (const address of named) {
    const reply = await fetch(base + address);
    if (reply.status !== 200) missing.push(address);
    if (!address.endsWith('.css')) continue;
    for (const path of namesIn(await reply.text(), /url\(["']?(?!data:)([^"')]+)["']?\)/g)) named.add(new URL(path, base + address).pathname);
  }

  assert.deepEqual(missing, []);
  const fonts = [...named].filter((address) => address.endsWith('.woff2'));
  assert.ok(loaded.length > 3 && fonts.length > 10, `${loaded.length} loaded by the modules, ${fonts.length} fonts`);
});

test('vendor_Should_ServeFileViewsAssets_And_NothingAboveThem', async (t) => {
  const { base } = await withServer(t);

  const bundle = await fetch(`${base}/vendor/file-views/file-views.js`);
  const map = await fetch(`${base}/vendor/file-views/pdfjs/cmaps/78-H.bcmap`);
  const decoder = await fetch(`${base}/vendor/file-views/pdfjs/wasm/openjpeg.wasm`);
  const above = await fetch(`${base}/vendor/file-views/pdfjs/cmaps/..%2F..%2Fpackage.json`);

  assert.deepEqual(
    { bundle: [bundle.status, bundle.headers.get('content-type')], map: map.status, decoder: [decoder.status, decoder.headers.get('content-type')], above: above.status },
    { bundle: [200, 'text/javascript; charset=utf-8'], map: 200, decoder: [200, 'application/wasm'], above: 404 },
  );
});

// Its files are read as it is sent: one that is gone by then leaves nothing to tell the browser with but the connection
test('The zip of a folder that cannot be read to its end breaks off, and is not passed off whole', async (t) => {
  const { base, root } = await withServer(t);
  const folder = join(root, 'photos');
  await mkdir(folder);
  // more than waits between the two on its way, and nothing in it to make smaller
  await writeFile(join(folder, 'a.jpg'), randomBytes(16 * 1024 * 1024));
  await writeFile(join(folder, 'b.jpg'), 'beans');
  /** @type {http.IncomingMessage} */
  const reply = await new Promise((done) => http.get(`${base}/api/folder/download?path=${encodeURIComponent(folder)}`, done));

  await rm(join(folder, 'b.jpg'));
  reply.on('error', () => undefined).resume();
  await new Promise((done) => reply.once('close', done));

  assert.deepEqual({ status: reply.statusCode, isWhole: reply.complete }, { status: 200, isWhole: false });
});

// A tab is closed, a connection breaks. The system tells which files a process has open on Linux alone
test('A file is let go of when whoever asked for it leaves in the middle, or before it begins', { skip: process.platform !== 'linux' }, async (t) => {
  const { base, root } = await withServer(t);
  const path = join(root, 'scan.pdf');
  // more than waits between the two on its way
  await writeFile(path, Buffer.alloc(50 * 1024 * 1024));
  const timesOpen = () => readdirSync('/proc/self/fd').filter((name) => {
    try {
      return readlinkSync(`/proc/self/fd/${name}`) === path;
    } catch {
      return false; // closed meanwhile, as that of the folder just read
    }
  }).length;

  for (const address of [folderAddress(path, 'off'), `/api/file/download?path=${encodeURIComponent(path)}`]) {
    /** @type {http.IncomingMessage} */
    const reply = await new Promise((done) => http.get(base + address, done));
    assert.equal(timesOpen(), 1, address);
    reply.destroy();
    for (let times = 0; times < 20; times++) {
      const asked = http.get(base + address).on('error', () => undefined);
      asked.once('finish', () => asked.destroy());
      await new Promise((done) => asked.once('close', done));
    }
    for (let looks = 0; looks < 100 && timesOpen() > 0; looks++) await delay(20);
    assert.equal(timesOpen(), 0, address);
  }
});

test('VS Code is let go of when whoever asks it leaves in the middle of what they send, or are sent', { timeout: 5000 }, async (t) => {
  /** The connections to it, each once it is over. @type {Promise<unknown>[]} */
  const over = [];
  // it answers with the first half, and waits for the rest of what it is sent
  const code = http.createServer((request, response) => {
    over.push(new Promise((done) => request.socket.once('close', done)));
    response.write('half');
  });
  await new Promise((done) => code.listen(0, '127.0.0.1', () => done(undefined)));
  t.after(() => {
    code.closeAllConnections();
    code.close();
  });
  const address = code.address();
  const target = { port: typeof address === 'object' && address !== null ? address.port : 0, token: 'token' };
  const { base } = await withServer(t, { vscode: { target: async () => target, openDesktop: async () => false, close: () => undefined } });

  for (const [method, headers, sent] of /** @type {const} */ ([['GET', {}, ''], ['POST', { 'Content-Length': '1000' }, 'half']])) {
    const asked = http.request(`${base}/vscode/files`, { method, headers });
    asked.write(sent);
    if (method === 'GET') asked.end();
    const [reply] = await once(asked, 'response');
    reply.destroy();
  }

  await Promise.all(over);
  assert.equal(over.length, 2);
});

// The first page to ask starts it, which takes seconds
test('VS Code is not asked for a page that has left while it started', async (t) => {
  let asked = 0;
  const code = net.createServer((socket) => {
    asked++;
    socket.destroy();
  });
  await new Promise((done) => code.listen(0, '127.0.0.1', () => done(undefined)));
  t.after(() => code.close());
  const address = code.address();
  const target = { port: typeof address === 'object' && address !== null ? address.port : 0, token: 'token' };
  /** @type {(target: import('../server/vscode.js').VsCodeTarget) => void} */
  let start = () => undefined;
  /** @type {Promise<import('../server/vscode.js').VsCodeTarget>} */
  const started = new Promise((done) => (start = done));
  const { base, port } = await withServer(t, { vscode: { target: () => started, openDesktop: async () => false, close: () => undefined } });

  for (const upgrade of ['', 'Connection: Upgrade\r\nUpgrade: websocket\r\n']) {
    for (const leave of /** @type {const} */ (['destroy', 'resetAndDestroy'])) {
      const socket = net.connect(port, '127.0.0.1');
      socket.write(`GET /vscode/files HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${base}\r\n${upgrade}\r\n`);
      await delay(50);
      socket[leave]();
    }
  }
  await delay(50);
  start(target);
  await delay(200);

  assert.equal(asked, 0);
});

/**
 * The viewer with VS Code's web server — the stand-in of test-support — behind it at /vscode/.
 * @param {import('node:test').TestContext} t
 */
async function withVsCode(t) {
  const dir = tempDir('csv-vscode-');
  const fake = [process.execPath, join(import.meta.dirname, '..', 'test-support', 'fake-serve-web.mjs')];
  const vscode = createVsCode({ command: fake, desktop: fake, tokenFile: join(dir, 'token'), bringForward: () => undefined });
  t.after(() => vscode.close());
  const served = await withServer(t, { vscode });
  const target = await vscode.target();
  assert.ok(target !== undefined);
  return { ...served, target };
}

/**
 * A WebSocket upgrade asked of the viewer by hand: the status line of its answer, and what comes back of a line sent.
 * @param {number} port
 * @param {string | undefined} origin
 */
function upgradeAt(port, origin) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(`GET /vscode/socket HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n${origin === undefined ? '' : `Origin: ${origin}\r\n`}\r\n`);
    });
    let got = '';
    socket.on('data', (chunk) => {
      got += String(chunk);
      if (got.includes('\r\n\r\n') && !got.includes('ping')) socket.write('ping');
      if (got.includes('ping')) {
        socket.destroy();
        resolve({ status: got.split('\r\n')[0], echoed: true, origin: /X-Seen-Origin: (\S+)/.exec(got)?.[1] });
      }
    });
    socket.on('close', () => resolve({ status: got.split('\r\n')[0] ?? '', echoed: false, origin: undefined }));
    socket.on('error', () => resolve({ status: '', echoed: false, origin: undefined }));
  });
}

// VS Code's server is reached through the viewer at /vscode/: a request goes on with VS Code's token — which the page
// never gets — and as if the server's own page sent it; a WebSocket from the viewer's page is passed through
test('vscode_Should_PassPageRequestsOnWithItsToken_AsSentToItsOwnAddress', async (t) => {
  const { base, port, target } = await withVsCode(t);
  const own = `http://127.0.0.1:${target.port}`;

  const get = await (await fetch(`${base}/vscode/workbench`, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).json();
  const posted = await post(port, '/vscode/files', { origin: base, 'content-type': 'text/plain' }, 'saved text');
  const socket = await upgradeAt(port, base);

  assert.deepEqual(
    { get, posted: JSON.parse(posted.body), socket },
    {
      get: { method: 'GET', url: '/vscode/workbench', host: `127.0.0.1:${target.port}`, body: '' },
      posted: { method: 'POST', url: '/vscode/files', host: `127.0.0.1:${target.port}`, origin: own, body: 'saved text' },
      socket: { status: 'HTTP/1.1 101 Switching Protocols', echoed: true, origin: own },
    },
  );
});

// VS Code's page is told to connect where the browser reached the viewer — the viewer's own address, or the public one
// a gate in front of it names — not to VS Code's own; it keeps the cookies VS Code leaves: its client reads its token
// from one of them to open its connection
test('vscode_Should_TellPageAddressBrowserAskedAt_AndLeaveItsCookies', async (t) => {
  const { base, port, target } = await withVsCode(t);

  const local = await fetch(`${base}/vscode/page`, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
  const gated = await fetch(`${base}/vscode/page`, { headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-Host': 'viewer.example.com' } });

  assert.deepEqual(
    { local: (await local.json()).remoteAuthority, gated: (await gated.json()).remoteAuthority, cookies: local.headers.getSetCookie() },
    { local: `127.0.0.1:${port}`, gated: 'viewer.example.com', cookies: [`vscode-tkn=${target.token}; Max-Age=604800; SameSite=Lax`, 'vscode-secret-key-path=/vscode/_vscode-cli/mint-key; SameSite=Strict; Path=/'] },
  );
});

// Another site cannot reach VS Code through the browser of the viewer's user: its requests — a picture, a form, a
// WebSocket — are turned away; nor can anything when the viewer runs no VS Code
test('vscode_Should_TurnAwayAnotherSite_And_AnswerNotFoundWithoutVsCode', async (t) => {
  const { base, port } = await withVsCode(t);
  const plain = await withServer(t);

  const embedded = await fetch(`${base}/vscode/vscode-remote-resource?path=C:/secret.png`, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  const form = await post(port, '/vscode/files', { origin: 'https://evil.example', 'content-type': 'text/plain' }, 'x');
  const socket = await upgradeAt(port, 'https://evil.example');
  const noOrigin = await upgradeAt(port, undefined);
  const none = await fetch(`${plain.base}/vscode/`);
  // its address typed, or a bookmark of it
  const typed = await fetch(`${base}/vscode/`, { headers: { 'Sec-Fetch-Site': 'none' } });

  assert.deepEqual(
    { embedded: embedded.status, form: form.status, socket: socket.echoed, noOrigin: noOrigin.echoed, none: none.status, typed: typed.status },
    { embedded: 403, form: 403, socket: false, noOrigin: false, none: 404, typed: 200 },
  );
});

// A browser on the viewer's computer has the computer's own VS Code opened: at a session's folder, or at a file's
// project — the nearest folder above it with git's .git — the file at its line; a folder or a file not there, or a
// viewer with no VS Code, opens nothing
test('vscode_Should_OpenComputersOwnVsCode_AtFolderOrAtFilesProject', async (t) => {
  const told = join(tempDir('csv-vscode-desktop-'), 'opened.json');
  process.env.FAKE_VSCODE_OPENED = told;
  t.after(() => delete process.env.FAKE_VSCODE_OPENED);
  const { port } = await withVsCode(t);
  const plain = await withServer(t);
  const offered = await Promise.all([port, plain.port].map(async (at) => (await (await fetch(`http://127.0.0.1:${at}/api/machine`)).json()).vscode));
  assert.deepEqual(offered, [true, false]);
  const shop = join(tempDir('csv-vscode-shop-'), 'shop');
  await mkdir(join(shop, '.git'), { recursive: true });
  await mkdir(join(shop, 'src'), { recursive: true });
  const cart = join(shop, 'src', 'cart.js');
  await writeFile(cart, 'x\n');
  /** @param {number} at @param {unknown} body */
  const asked = async (at, body) => {
    const reply = await post(at, '/api/vscode/desktop', pageHeaders(at), JSON.stringify(body));
    let given;
    for (let waited = 0; waited < 3000 && given === undefined; waited += 50) {
      given = await readFile(told, 'utf8').then(JSON.parse, () => undefined);
      if (given === undefined) await new Promise((done) => setTimeout(done, 50));
    }
    await rm(told, { force: true });
    return { reply: JSON.parse(reply.body), given };
  };

  assert.deepEqual(
    [await asked(port, { folder: shop }), await asked(port, { path: cart, line: 12 }), (await asked(port, { path: join(shop, 'gone.js'), line: 1 })).reply, (await asked(plain.port, { folder: shop })).reply],
    [
      { reply: { ok: true }, given: [shop] },
      { reply: { ok: true }, given: [shop, '--goto', `${cart}:12`] },
      { ok: false, error: 'not-there' },
      { ok: false, error: 'no-vscode' },
    ],
  );
});

// A browser on the viewer's computer opens a folder — a session's — in the computer's file manager, or a file's folder
// with the file picked out; a folder or a file not there opens nothing
test('fileManager_Should_OpenFolderOrShowFileInIt_ThatIsThere', async (t) => {
  const { port, shownInFileManager } = await withServer(t);
  const folder = tempDir('csv-file-manager-');
  const cart = join(folder, 'cart.js');
  await writeFile(cart, 'x\n');
  /** @param {unknown} body */
  const asked = async (body) => JSON.parse((await post(port, '/api/folder/open', pageHeaders(port), JSON.stringify(body))).body);

  const replies = [await asked({ folder }), await asked({ path: cart }), await asked({ folder: join(folder, 'gone') }), await asked({ path: folder })];

  assert.deepEqual({ replies, shownInFileManager }, {
    replies: [{ ok: true }, { ok: true }, { ok: false, error: 'not-there' }, { ok: false, error: 'not-there' }],
    shownInFileManager: [{ folder }, { path: cart }],
  });
});

// A file opened in VS Code goes there at its project's folder — the nearest above it with git's .git, a worktree's own
// though it is inside another repository, else the file's own folder — named under the address VS Code's page is
// reached at; a file not there, or a viewer with no VS Code, opens nothing
test('vscode_Should_OpenFileAtItsProjectFolder_UnderAddressPageIsReachedAt', async (t) => {
  const { base, port } = await withVsCode(t);
  const plain = await withServer(t);
  const root = tempDir('csv-vscode-files-');
  const shop = join(root, 'shop');
  const fix = join(shop, '.claude', 'worktrees', 'fix');
  const notes = join(root, 'notes');
  for (const folder of [join(shop, '.git'), join(shop, 'src', 'cart'), join(fix, 'src'), notes]) await mkdir(folder, { recursive: true });
  await writeFile(join(fix, '.git'), 'gitdir: ../../../.git/worktrees/fix\n');
  const inShop = join(shop, 'src', 'cart', 'total.js');
  const inFix = join(fix, 'src', 'total.js');
  const loose = join(notes, 'todo.md');
  for (const file of [inShop, inFix, loose]) await writeFile(file, 'x\n');
  const uriPath = (/** @type {string} */ path) => path.replaceAll('\\', '/').replace(/^(?=[A-Za-z]:)/, '/');
  /** @param {string} at @param {string} file @param {Record<string, string>} [headers] */
  const opened = async (at, file, headers = {}) => {
    const reply = await fetch(`${at}/api/vscode/open?${new URLSearchParams({ path: file, line: '12' })}`, { redirect: 'manual', headers });
    const to = new URL(reply.headers.get('location') ?? '/', at);
    const payload = JSON.parse(to.searchParams.get('payload') ?? '[]');
    return reply.status === 302 ? { folder: to.searchParams.get('folder'), file: payload[0]?.[1] } : reply.status;
  };

  assert.deepEqual(
    [await opened(base, inShop), await opened(base, inFix), await opened(base, loose, { 'X-Forwarded-Host': 'viewer.example.com' }), await opened(base, join(shop, 'gone.js')), await opened(plain.base, inShop)],
    [
      { folder: uriPath(shop), file: `vscode-remote://127.0.0.1:${port}${uriPath(inShop)}:12` },
      { folder: uriPath(fix), file: `vscode-remote://127.0.0.1:${port}${uriPath(inFix)}:12` },
      { folder: uriPath(notes), file: `vscode-remote://viewer.example.com${uriPath(loose)}:12` },
      404,
      404,
    ],
  );
});

// A Codex session is listed beside Claude Code's and shows as they do: its feed comes as Claude Code's records, and a
// command's long output — left out of the feed at first — comes whole when its row opens; whether it can be typed into
// the composer tells, as for Claude Code's
test('codex_Should_ListSession_And_ShowItsFeed_WithLongOutputComingWhole', async (t) => {
  const codexRoot = tempDir('csv-codex-');
  const day = join(codexRoot, '2026', '10', '13');
  await mkdir(day, { recursive: true });
  const id = '01a13634-a2b7-7c90-ae35-9f11f984db97';
  const output = Array.from({ length: 300 }, (_, line) => `line ${line}`).join('\n');
  await writeFile(
    join(day, `rollout-2026-10-13T21-59-41-${id}.jsonl`),
    [
      { timestamp: at, ordinal: 0, type: 'session_meta', payload: { id, cwd: 'D:\\dev\\shop', source: 'cli' } },
      { timestamp: at, ordinal: 1, type: 'response_item', payload: { type: 'message', id: 'msg_1', role: 'user', content: [{ type: 'input_text', text: 'Show the log' }] } },
      { timestamp: at, ordinal: 2, type: 'response_item', payload: { type: 'function_call', id: 'fc_2', call_id: 'call_log', name: 'exec_command', arguments: JSON.stringify({ cmd: 'cat app.log' }) } },
      { timestamp: at, ordinal: 3, type: 'response_item', payload: { type: 'function_call_output', id: 'fco_3', call_id: 'call_log', output } },
    ]
      .map((record) => JSON.stringify(record))
      .join('\n') + '\n',
  );
  const { base } = await withServer(t, { codexRoot });

  const listed = (await (await fetch(`${base}/api/sessions`)).json()).find((/** @type {{ id: string }} */ session) => session.id === id);
  const snapshot = await (await fetch(`${base}/api/snapshot?session=${id}`)).json();
  /** @type {unknown[]} */
  const entries = snapshot.entries;
  const result = entries.find((entry) => JSON.stringify(entry).includes('tool_result'));
  const full = isRecord(result) ? result.full : undefined;
  const whole = await (await fetch(`${base}/api/entry?session=${id}&at=${String(full)}`)).json();
  const live = await (await fetch(`${base}/api/live?session=${id}`)).json();

  assert.deepEqual(
    {
      listed: { agent: listed?.agent, title: listed?.title, cwd: listed?.cwd },
      feed: entries.map((entry) => (isRecord(entry) ? entry.type : undefined)),
      deferred: typeof full,
      whole: whole.message.content[0].content.length,
      live,
    },
    { listed: { agent: 'codex', title: 'Show the log', cwd: 'D:\\dev\\shop' }, feed: ['user', 'assistant', 'user'], deferred: 'number', whole: output.length, live: { state: 'live', status: 'idle', pane: 'w3D:p1', queued: [] } },
  );
});

// A Codex session that went on in another file — its user edited a prompt and sent it again — shows as one: the file
// before up to where the session goes on from, then the next one, whose command's long output comes whole when its row
// opens
test('codex_Should_ShowSessionGoingOnInAnotherFileAsOne_WithLongOutputThereComingWhole', async (t) => {
  const codexRoot = tempDir('csv-codex-');
  const day = join(codexRoot, '2026', '10', '13');
  await mkdir(day, { recursive: true });
  const id = '01a0d69a-fc7e-7fe1-9d40-9392029cb8a5';
  const output = Array.from({ length: 300 }, (_, line) => `line ${line}`).join('\n');
  const lines = (/** @type {unknown[]} */ records) => records.map((record) => `${JSON.stringify(record)}\n`).join('');
  /** @param {number} ordinal @param {string} text */
  const prompted = (ordinal, text) => ({ timestamp: at, ordinal, type: 'response_item', payload: { type: 'message', id: `msg_${ordinal}`, role: 'user', content: [{ type: 'input_text', text }] } });
  const kept = lines([{ timestamp: at, ordinal: 0, type: 'session_meta', payload: { id, cwd: 'D:\dev\shop', source: 'cli' } }, prompted(1, 'Show the log')]);
  await writeFile(join(day, `rollout-2026-10-13T21-59-41-${id}.jsonl`), kept + lines([prompted(2, 'Show the errors')]));
  await writeFile(
    join(day, `rollout-2026-10-13T22-05-00-${id}_01a0d6a1-6035-7851-ac0d-fba569172c88.jsonl`),
    lines([
      { timestamp: at, ordinal: 2, type: 'session_meta', payload: { id, cwd: 'D:\dev\shop', source: 'cli', history_base: { thread_id: id, end_ordinal_exclusive: 2, end_byte_offset: Buffer.byteLength(kept) } } },
      prompted(3, 'Show the warnings'),
      { timestamp: at, ordinal: 4, type: 'response_item', payload: { type: 'function_call', id: 'fc_4', call_id: 'call_log', name: 'exec_command', arguments: JSON.stringify({ cmd: 'grep WARN app.log' }) } },
      { timestamp: at, ordinal: 5, type: 'response_item', payload: { type: 'function_call_output', id: 'fco_5', call_id: 'call_log', output } },
    ]),
  );
  const { base } = await withServer(t, { codexRoot });

  const listed = (await (await fetch(`${base}/api/sessions`)).json()).filter((/** @type {{ id: string }} */ session) => session.id === id);
  const snapshot = await (await fetch(`${base}/api/snapshot?session=${id}`)).json();
  /** @type {unknown[]} */
  const entries = snapshot.entries;
  const result = entries.find((entry) => JSON.stringify(entry).includes('tool_result'));
  const full = isRecord(result) ? result.full : undefined;
  const whole = await (await fetch(`${base}/api/entry?session=${id}&at=${String(full)}`)).json();

  assert.deepEqual(
    {
      listed: listed.length,
      prompts: entries.flatMap((entry) => (isRecord(entry) && entry.type === 'user' && isRecord(entry.message) && typeof entry.message.content === 'string' ? [entry.message.content] : [])),
      whole: whole.message.content[0].content.length,
    },
    { listed: 1, prompts: ['Show the log', 'Show the warnings'], whole: output.length },
  );
});

// A file edited in the panel is saved from the viewer's own page — a long one too, longer than other writes are — and
// not from another site
test('saveFile_Should_SaveTextFromViewerPage_AndNotFromAnotherSite', async (t) => {
  const { port, base, root } = await withServer(t);
  const path = join(root, 'limits.ts');
  await writeFile(path, 'export const perSecond = 10;\n');
  const read = await (await fetch(`${base}/api/file?path=${encodeURIComponent(path)}`)).json();
  const long = `export const perSecond = 20;\n${'// note\n'.repeat(40_000)}`;

  const elsewhere = await post(port, '/api/file/save', { ...pageHeaders(port), origin: 'https://evil.example' }, JSON.stringify({ path, content: 'pwned', version: read.version }));
  const saved = await post(port, '/api/file/save', pageHeaders(port), JSON.stringify({ path, content: long, version: read.version }));

  assert.deepEqual(
    { elsewhere: elsewhere.status, saved: saved.status, ok: JSON.parse(saved.body).ok, file: (await readFile(path, 'utf8')) === long },
    { elsewhere: 403, saved: 200, ok: true, file: true },
  );
});

// A note saved to a file from the viewer's own page — not from another site — makes a new file; one there already is
// written over only when the page says to replace it
test('createFile_Should_WriteNoteToNewFileFromViewerPage_AndReplaceOnlyWhenTold', async (t) => {
  const { port, root } = await withServer(t);
  const path = join(root, 'Plan.md');

  const elsewhere = await post(port, '/api/file/create', { ...pageHeaders(port), origin: 'https://evil.example' }, JSON.stringify({ path, content: 'pwned', replace: false }));
  const made = await post(port, '/api/file/create', pageHeaders(port), JSON.stringify({ path, content: '# Plan\n', replace: false }));
  const there = await post(port, '/api/file/create', pageHeaders(port), JSON.stringify({ path, content: '# Plan, again\n', replace: false }));
  const long = '# Plan, again\n'.repeat(20_000);
  const replaced = await post(port, '/api/file/create', pageHeaders(port), JSON.stringify({ path, content: long, replace: true }));

  assert.deepEqual(
    { elsewhere: elsewhere.status, made: [made.status, JSON.parse(made.body)], there: [there.status, JSON.parse(there.body)], replaced: replaced.status, file: (await readFile(path, 'utf8')) === long },
    { elsewhere: 403, made: [200, { ok: true, path }], there: [409, { ok: false, error: 'exists' }], replaced: 200, file: true },
  );
});

// The file panel's editor loads CodeMirror as the page's modules load: every module the page's import map names is
// served, and every module those import — by name, or beside them — is named or served too
test('editorModules_Should_ServeEveryModuleTheImportMapNames_AndWhatTheyImport', async (t) => {
  const { base } = await withServer(t);
  const page = await (await fetch(`${base}/`)).text();
  const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(page)?.[1] ?? '{}');
  /** @type {Record<string, string>} */
  const imports = map.imports;
  const urls = Object.entries(imports).filter(([name]) => name.startsWith('@codemirror/') || name.startsWith('@lezer/')).map(([, url]) => url);
  /** @type {string[]} */
  const unnamed = [];
  /** @type {string[]} */
  const unserved = [];
  const seen = new Set();
  while (urls.length > 0) {
    const url = urls.pop() ?? '';
    if (seen.has(url)) continue;
    seen.add(url);
    const reply = await fetch(new URL(url, base));
    if (reply.status !== 200 || !(reply.headers.get('content-type') ?? '').startsWith('text/javascript')) {
      unserved.push(url);
      continue;
    }
    for (const [, from, alone] of (await reply.text()).matchAll(/^(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]|^import\s*['"]([^'"]+)['"]/gm)) {
      const name = from ?? alone;
      if (name === undefined) continue;
      if (name.startsWith('.')) urls.push(new URL(name, new URL(url, base)).pathname);
      else if (imports[name] === undefined) unnamed.push(name);
      else urls.push(imports[name]);
    }
  }

  assert.deepEqual({ view: imports['@codemirror/view'] !== undefined, unnamed, unserved }, { view: true, unnamed: [], unserved: [] });
});

// Only the editor's packages' scripts are served from where they are installed: not a package's other files, not a script
// the page does not load, not a file out of it, not another package
test('editorModules_Should_ServeOnlyScriptsOfEditorsPackages', async (t) => {
  const { port } = await withServer(t);
  /** @param {string} path */
  const status = (path) =>
    new Promise((done, fail) => {
      http.get({ host: '127.0.0.1', port, path }, (reply) => done(reply.resume().statusCode)).on('error', fail);
    });

  const statuses = await Promise.all(['/vendor/cm/crelt/index.js', '/vendor/cm/crelt/package.json', '/vendor/cm/@codemirror/legacy-modes/mode/apl.js', '/vendor/cm/crelt/..%2Fmarked%2Flib%2Fmarked.esm.js', '/vendor/cm/marked/lib/marked.esm.js'].map(status));

  assert.deepEqual(statuses, [200, 404, 404, 404, 404]);
});

// The file panel browses a project's folders — by name, or by date modified when asked — and searches its text through
// the viewer
test('project_Should_ListFolder_And_SearchText', async (t) => {
  const { base, root } = await withServer(t);
  const project = join(root, 'shop');
  await mkdir(join(project, 'src'), { recursive: true });
  await writeFile(join(project, 'src', 'limits.ts'), 'export const perSecond = 10;\nexport const perSecondAtNight = 2;\n');
  await writeFile(join(project, 'README.md'), '# Shop\n');
  await writeFile(join(project, 'NOTES.md'), '- prices\n');
  await utimes(join(project, 'NOTES.md'), new Date('2026-01-01'), new Date('2026-01-01'));
  await utimes(join(project, 'README.md'), new Date('2026-02-01'), new Date('2026-02-01'));

  const listed = await (await fetch(`${base}/api/dir?path=${encodeURIComponent(project)}`)).json();
  const byDate = await (await fetch(`${base}/api/dir?path=${encodeURIComponent(project)}&order=modified`)).json();
  const found = await (await fetch(`${base}/api/search?root=${encodeURIComponent(project)}&q=perSecond&mode=text&case=1&word=1`)).json();
  const bad = await fetch(`${base}/api/search?root=${encodeURIComponent(project)}&q=&mode=text`);

  assert.deepEqual(
    { entries: listed.entries, byDate: byDate.entries.map((/** @type {{ name: string }} */ entry) => entry.name), found: found.matches.map((/** @type {{ path: string, line: number }} */ match) => [match.path, match.line]), bad: bad.status },
    { entries: [{ name: 'src', kind: 'folder' }, { name: 'NOTES.md', kind: 'file' }, { name: 'README.md', kind: 'file' }], byDate: ['src', 'README.md', 'NOTES.md'], found: [[join(project, 'src', 'limits.ts'), 1]], bad: 400 },
  );
});

// The page learns which folders those are from what the viewer says of itself; one given none is told of none
test('A path typed into the page opens in the folders the viewer was given to browse, and nowhere else', async (t) => {
  const projects = tempDir('server-browse-');
  await mkdir(join(projects, 'shop'));
  await writeFile(join(projects, 'shop', 'a.md'), '');
  await writeFile(join(projects, 'shop', 'b.md'), '');
  await utimes(join(projects, 'shop', 'a.md'), new Date('2026-01-01'), new Date('2026-01-01'));
  const { base, root } = await withServer(t, { browse: [projects] });
  const { base: givenNone } = await withServer(t);
  /** @param {string} from @param {Record<string, string>} asked */
  const look = async (from, asked) => {
    const reply = await fetch(`${from}/api/browse?${new URLSearchParams(asked)}`);
    return [reply.status, await reply.json()];
  };
  /** @param {string} from */
  const told = async (from) => (await (await fetch(`${from}/api/machine`)).json()).browse;

  const shop = join(projects, 'shop');
  assert.deepEqual(
    {
      told: [await told(base), await told(givenNone)],
      folder: await look(base, { path: shop }),
      latestFirst: (await look(base, { path: shop, order: 'modified' }))[1].entries.map((/** @type {{ name: string }} */ entry) => entry.name),
      file: await look(base, { path: join(shop, 'a.md') }),
      gone: await look(base, { path: join(shop, 'c.md') }),
      outside: await look(base, { path: root }),
      relative: await look(base, { path: 'shop' }),
      givenNone: await look(givenNone, { path: shop }),
    },
    {
      told: [[projects], []],
      folder: [200, { ok: true, kind: 'folder', path: shop, entries: [{ name: 'a.md', kind: 'file' }, { name: 'b.md', kind: 'file' }], more: false }],
      latestFirst: ['b.md', 'a.md'],
      file: [200, { ok: true, kind: 'file', path: join(shop, 'a.md') }],
      gone: [404, { ok: false, error: 'not-found' }],
      outside: [403, { ok: false, error: 'outside' }],
      relative: [400, { ok: false, error: 'not-absolute' }],
      givenNone: [403, { ok: false, error: 'outside' }],
    },
  );
});

// A name in a file is searched for in the whole repository the file is in, whatever folder the session works in — above
// it or below; a file in no repository leaves the search to that folder
test('search_Should_CoverFilesRepository_When_FileIsNamed', async (t) => {
  const { base, root } = await withServer(t);
  const { dir, commit } = await gitRepo();
  await commit({ 'src/limits.ts': 'export const perSecond = 10;\n', 'web/app.ts': 'use(perSecond);\n' }, 'Limits');
  await writeFile(join(root, 'notes.txt'), 'perSecond is 10\n');
  /** @param {string} folder @param {string} file */
  const found = async (folder, file) => {
    const reply = await (await fetch(`${base}/api/search?${new URLSearchParams({ root: folder, file, q: 'perSecond', mode: 'text', case: '1', word: '1' })}`)).json();
    return reply.matches.map((/** @type {{ path: string }} */ match) => match.path);
  };

  assert.deepEqual(
    { deeper: await found(join(dir, 'web'), join(dir, 'web', 'app.ts')), elsewhere: await found(root, join(dir, 'web', 'app.ts')), outside: await found(root, join(root, 'notes.txt')) },
    { deeper: [join(dir, 'src', 'limits.ts'), join(dir, 'web', 'app.ts')], elsewhere: [join(dir, 'src', 'limits.ts'), join(dir, 'web', 'app.ts')], outside: [join(root, 'notes.txt')] },
  );
});

// A name is looked up by the viewer's language servers for its own page alone: one starts a program over the file's project
test('names_Should_BeLookedUpByLanguageServers_ForViewersPage', async (t) => {
  /** @type {unknown[]} */
  const asked = [];
  const { base, root } = await withServer(t, {
    languageServers: {
      lookUp: async (question) => {
        asked.push(question);
        return { ok: false, error: 'loading' };
      },
      close: () => undefined,
    },
  });
  const question = { name: 'save', path: join(root, 'shop', 'src', 'app.ts'), line: 7, column: 9, intent: 'definition' };
  /** @param {unknown} body @param {Record<string, string>} headers */
  const post = async (body, headers = { Origin: base, 'X-Viewer': '1' }) => {
    const reply = await fetch(`${base}/api/names`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return [reply.status, reply.ok ? await reply.json() : undefined];
  };

  assert.deepEqual(
    { page: await post(question), elsewhere: await post(question, { Origin: 'https://example.com', 'X-Viewer': '1' }), bad: await Promise.all([{ ...question, line: 0 }, { ...question, intent: 'rename' }, { ...question, path: 'app.ts' }, null].map((body) => post(body))), asked },
    { page: [200, { ok: false, error: 'loading' }], elsewhere: [403, undefined], bad: Array(4).fill([400, undefined]), asked: [question] },
  );
});

// A file's links come through the viewer: what it imports, and what imports it
test('links_Should_TellFilesImportsAndImporters', async (t) => {
  const { base, root } = await withServer(t);
  const project = join(root, 'shop');
  await mkdir(join(project, 'src'), { recursive: true });
  await writeFile(join(project, 'src', 'limits.ts'), "import { clock } from './clock';\n");
  await writeFile(join(project, 'src', 'clock.ts'), 'export const clock = 1;\n');

  const links = await (await fetch(`${base}/api/links?path=${encodeURIComponent(join(project, 'src', 'clock.ts'))}&root=${encodeURIComponent(project)}`)).json();
  const missing = await fetch(`${base}/api/links?path=${encodeURIComponent(join(project, 'gone.ts'))}&root=${encodeURIComponent(project)}`);

  assert.deepEqual(
    { importedBy: links.importedBy.map((/** @type {{ path: string, line: number }} */ link) => [link.path, link.line]), missing: missing.status },
    { importedBy: [[join(project, 'src', 'limits.ts'), 1]], missing: 404 },
  );
});

// File icons — Material Icon Theme's — come from the viewer: the theme's choices, and each icon it names; nothing else
// of the package
test('fileIcons_Should_ServeThemeAndItsIcons_AndNothingElse', async (t) => {
  const { base, port } = await withServer(t);
  const theme = await (await fetch(`${base}/vendor/file-icons/theme.json`)).json();
  const icon = await fetch(`${base}/vendor/file-icons/typescript.svg`);
  /** @param {string} path */
  const status = (path) =>
    new Promise((done, fail) => {
      http.get({ host: '127.0.0.1', port, path }, (reply) => done(reply.resume().statusCode)).on('error', fail);
    });

  assert.deepEqual(
    {
      ts: theme.fileExtensions.ts,
      src: theme.folderNames.src,
      icon: [icon.status, icon.headers.get('content-type'), (await icon.text()).startsWith('<svg')],
      others: await Promise.all(['/vendor/file-icons/no-such-icon.svg', '/vendor/file-icons/..%2Fpackage.json', '/vendor/file-icons/..%2F..%2Fpackage.json'].map(status)),
    },
    { ts: 'typescript', src: 'folder-src', icon: [200, 'image/svg+xml', true], others: [404, 404, 404] },
  );
});

// The page asks which of the paths it found are files on the viewer's computer — a path through a folder with spaces
// it may link whole: the files there are told, as asked; a folder, nothing there, a path not from a root are not; what
// is no list of paths is refused
test('pathsExisting_Should_TellWhichPathsAreFiles', async (t) => {
  const { port, root } = await withServer(t);
  const folder = join(root, '20261016 - checkout move', 'server-logic');
  await mkdir(folder, { recursive: true });
  const file = join(folder, 'catalog.md');
  await writeFile(file, '# Catalog\n');

  const reply = await post(port, '/api/paths/existing', pageHeaders(port), JSON.stringify({ paths: [file, folder, join(root, 'nothing.md'), 'server-logic/catalog.md'] }));
  const strange = await post(port, '/api/paths/existing', pageHeaders(port), JSON.stringify({ paths: 'catalog.md' }));

  const existing = reply.status === 200 ? JSON.parse(reply.body).existing : reply.body;

  assert.deepEqual({ status: reply.status, existing, strange: strange.status }, { status: 200, existing: [file], strange: 400 });
});

// The page asks which files the paths in a document lead to, given its whole paths, a folder's among them: each found
// is told by the path as asked, one that leads nowhere is not; a document told by no whole path, and what is no list of
// paths, is refused
test('The files that the paths in a document lead to are told by the paths as asked', async (t) => {
  const { port, root } = await withServer(t);
  const document = join(root, 'papers', 'brief.md');
  const file = join(root, 'code', 'shop', 'src', 'cart.ts');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, '');
  const ask = (/** @type {unknown} */ body) => post(port, '/api/paths/in-document', pageHeaders(port), JSON.stringify(body));

  const reply = await ask({ document, paths: ['src/cart.ts', 'src/gone.ts'], folders: [join(root, 'code', 'shop')] });
  const strange = await Promise.all([{ document: 'papers/brief.md', paths: [], folders: [] }, { document, paths: 'src/cart.ts', folders: [] }, { document, paths: [], folders: [1] }].map(ask));

  assert.deepEqual({ status: reply.status, body: reply.status === 200 ? JSON.parse(reply.body) : reply.body, strange: strange.map(({ status }) => status) }, { status: 200, body: { files: [{ path: 'src/cart.ts', file }] }, strange: [400, 400, 400] });
});

// The page asks which of the folders worked in are folders on the viewer's computer still — a new workspace's form
// offers those alone: the folders there are told, as asked; a file, nothing there, a path not from a root are not; all
// the folders a long history ran in are asked about at once; what is no list of paths is refused
test('foldersExisting_Should_TellWhichPathsAreFolders', async (t) => {
  const { port, root } = await withServer(t);
  const folder = join(root, 'shop');
  await mkdir(folder, { recursive: true });
  const file = join(folder, 'catalog.md');
  await writeFile(file, '# Catalog\n');
  const many = Array.from({ length: 300 }, (_, at) => join(root, `gone-${at}`));

  const reply = await post(port, '/api/folders/existing', pageHeaders(port), JSON.stringify({ paths: [folder, file, join(root, 'billing'), 'shop'] }));
  const long = await post(port, '/api/folders/existing', pageHeaders(port), JSON.stringify({ paths: [...many, folder] }));
  const strange = await post(port, '/api/folders/existing', pageHeaders(port), JSON.stringify({ paths: 'shop' }));

  /** @param {{ status: number | undefined, body: string }} answer */
  const existing = (answer) => (answer.status === 200 ? JSON.parse(answer.body).existing : answer.body);

  assert.deepEqual({ told: existing(reply), long: existing(long), strange: strange.status }, { told: [folder], long: [folder], strange: 400 });
});

// A page's diagnostics are written down by the viewer with the browser that told them; what is no report is refused,
// and another site writes none
test('diagnostics_Should_WriteDownPagesReport_WithItsBrowser', async (t) => {
  const { port, root } = await withServer(t);

  const elsewhere = await post(port, '/api/diagnostics', { ...pageHeaders(port), origin: 'https://evil.example' }, JSON.stringify({ frames: { frames: 1 } }));
  const strange = await post(port, '/api/diagnostics', pageHeaders(port), JSON.stringify([1, 2]));
  const written = await post(port, '/api/diagnostics', { ...pageHeaders(port), 'user-agent': 'iPad Safari' }, JSON.stringify({ frames: { frames: 60 } }));
  const lines = (await readFile(join(root, 'diagnostics.jsonl'), 'utf8').catch(() => ''))
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const { agent, report } = JSON.parse(line);
      return { agent, report };
    });

  assert.deepEqual({ statuses: [elsewhere.status, strange.status, written.status], lines }, { statuses: [403, 400, 200], lines: [{ agent: 'iPad Safari', report: { frames: { frames: 60 } } }] });
});

// An answer seen on one device counts on every one: the page tells the viewer, which keeps it for the others; another
// site cannot
test('seen_Should_KeepAnswerSeenFromViewerPage_ForEveryDevice', async (t) => {
  const { base, port } = await withServer(t);

  const elsewhere = await post(port, '/api/seen', { ...pageHeaders(port), origin: 'https://evil.example' }, JSON.stringify({ pane: 'w1:p1', count: 5 }));
  const marked = await post(port, '/api/seen', pageHeaders(port), JSON.stringify({ pane: 'w1:p2', count: 7 }));
  const seen = await (await fetch(`${base}/api/seen`)).json();

  assert.deepEqual({ elsewhere: elsewhere.status, marked: marked.status, seen }, { elsewhere: 403, marked: 200, seen: { 'w1:p2': 7 } });
});

// A page tells of a tab opened as it reaches the viewer, late maybe, or twice, with another device in between
test('The viewer keeps when each tab was opened last, for every device; an earlier time told later, and one yet to come, change nothing for the worse', async (t) => {
  const { base, port } = await withServer(t);
  const tell = async (/** @type {unknown} */ told, headers = pageHeaders(port)) => (await post(port, '/api/last-opened', headers, JSON.stringify(told))).status;
  const [noon, evening] = [Date.parse('2026-11-10T12:00:00Z'), Date.parse('2026-11-10T18:00:00Z')];

  const statuses = [
    await tell({ tab: 'w1:t1', at: evening }),
    await tell({ tab: 'w1:t1', at: noon }),
    await tell({ tab: 'w1:t2', at: noon }, { ...pageHeaders(port), origin: 'https://evil.example' }),
    await tell({ tab: 'w1:t2', at: 'noon' }),
    await tell({ tab: 'no tab', at: noon }),
    await tell({ tab: 'w1:t3', at: Date.now() + 86_400_000 }),
  ];
  const { 'w1:t3': byClockAhead, ...times } = await (await fetch(`${base}/api/last-opened`)).json();

  assert.deepEqual({ statuses, times }, { statuses: [200, 200, 403, 400, 400, 200], times: { 'w1:t1': evening } });
  assert.ok(byClockAhead <= Date.now(), 'a tab opened tomorrow would be fresh till then');
});

// The file panel's files go both ways: one uploaded from the viewer's page — its bytes as they are — lands in the folder
// asked for, one by that name already there stays unless it is to be replaced, and another site cannot upload; a file
// downloads under its name, a folder as a zip under its own
test('files_Should_UploadFromViewerPageIntoFolder_AndDownloadFileAndFolderUnderTheirNames', async (t) => {
  const { base, port } = await withServer(t);
  const folder = join(tempDir('csv-transfer-'), 'shop');
  await mkdir(folder, { recursive: true });
  const bytes = { origin: `http://127.0.0.1:${port}`, 'x-viewer': '1', 'content-type': 'application/octet-stream' };
  const into = (/** @type {string} */ name, /** @type {boolean} */ replace) => `/api/file/upload?${new URLSearchParams({ folder, name, ...(replace ? { replace: '1' } : {}) })}`;

  const uploaded = await post(port, into('notes.md', false), bytes, 'first');
  const again = await post(port, into('notes.md', false), bytes, 'second');
  const replaced = await post(port, into('notes.md', true), bytes, 'second');
  const elsewhere = await post(port, into('evil.md', false), { ...bytes, origin: 'https://evil.example' }, 'x');
  const file = await fetch(`${base}/api/file/download?${new URLSearchParams({ path: join(folder, 'notes.md') })}`);
  const zip = await fetch(`${base}/api/folder/download?${new URLSearchParams({ path: folder })}`);

  assert.deepEqual(
    {
      statuses: [uploaded.status, again.status, replaced.status, elsewhere.status],
      again: JSON.parse(again.body),
      file: [file.headers.get('content-disposition'), await file.text()],
      zip: [zip.status, zip.headers.get('content-type'), zip.headers.get('content-disposition'), (await zip.arrayBuffer()).byteLength > 0],
    },
    {
      statuses: [200, 409, 200, 403],
      again: { ok: false, error: 'exists', name: 'notes.md' },
      file: ['attachment; filename="notes.md"; filename*=UTF-8\'\'notes.md', 'second'],
      zip: [200, 'application/zip', 'attachment; filename="shop.zip"; filename*=UTF-8\'\'shop.zip', true],
    },
  );
});

// A download cut midway — a tablet's connection gone — is taken up where it stopped: the file tells the browser it can
// be asked for in parts and what it is now, by its ETag or its date; asked from a byte on, it sends the rest as a part
// of the whole, while what the browser had is still the file — changed meanwhile, it comes whole; a part past its end
// is refused, its length named
test('fileDownload_Should_ResumeFromByteAsked_WhileFileIsAsItWas', async (t) => {
  const { port } = await withServer(t);
  const path = join(tempDir('csv-resume-'), 'video.mp4');
  await writeFile(path, '0123456789');
  const at = `/api/file/download?${new URLSearchParams({ path })}`;

  const whole = await rawGet(port, at, {});
  const { etag } = whole.headers;
  const lastModified = whole.headers['last-modified'];
  const rest = await rawGet(port, at, { range: 'bytes=4-', ...(etag === undefined ? {} : { 'if-range': etag }) });
  const byDate = await rawGet(port, at, { range: 'bytes=7-', ...(lastModified === undefined ? {} : { 'if-range': lastModified }) });
  const middle = await rawGet(port, at, { range: 'bytes=2-5' });
  const changed = await rawGet(port, at, { range: 'bytes=4-', 'if-range': '"another"' });
  const past = await rawGet(port, at, { range: 'bytes=20-' });
  /** @param {{ status: number | undefined, headers: http.IncomingHttpHeaders, body: Buffer }} reply */
  const part = (reply) => [reply.status, reply.headers['content-range'], reply.headers['content-length'], reply.body.toString()];

  assert.deepEqual(
    { whole: [whole.status, whole.headers['accept-ranges'], typeof etag, typeof lastModified], rest: part(rest), byDate: part(byDate), middle: part(middle), changed: part(changed), past: [past.status, past.headers['content-range']] },
    {
      whole: [200, 'bytes', 'string', 'string'],
      rest: [206, 'bytes 4-9/10', '6', '456789'],
      byDate: [206, 'bytes 7-9/10', '3', '789'],
      middle: [206, 'bytes 2-5/10', '4', '2345'],
      changed: [200, undefined, '10', '0123456789'],
      past: [416, 'bytes */10'],
    },
  );
});

// An agent kept lit to come back to on one device is lit on every one: the page tells the viewer, which keeps the mark
// for the others until a page takes it off; another site cannot, and a mark of another shape is refused
test('kept_Should_KeepAgentLitFromViewerPage_ForEveryDevice_UntilTakenOff', async (t) => {
  const { base, port } = await withServer(t);
  const kept = async () => (await fetch(`${base}/api/kept`)).json();

  const elsewhere = await post(port, '/api/kept', { ...pageHeaders(port), origin: 'https://evil.example' }, JSON.stringify({ pane: 'w1:p1', count: 5 }));
  await post(port, '/api/kept', pageHeaders(port), JSON.stringify({ pane: 'w1:p1', count: 5 }));
  await post(port, '/api/kept', pageHeaders(port), JSON.stringify({ pane: 'w1:p2', count: 3 }));
  const marked = await kept();
  await post(port, '/api/kept', pageHeaders(port), JSON.stringify({ pane: 'w1:p1', count: null }));
  const takenOff = await kept();
  const odd = [{ pane: 'w1:p1', count: 'five' }, { pane: '../w1 p1', count: 5 }].map((mark) => post(port, '/api/kept', pageHeaders(port), JSON.stringify(mark)));

  assert.deepEqual(
    { elsewhere: elsewhere.status, marked, takenOff, odd: (await Promise.all(odd)).map(({ status }) => status) },
    { elsewhere: 403, marked: { 'w1:p1': 5, 'w1:p2': 3 }, takenOff: { 'w1:p2': 3 }, odd: [400, 400] },
  );
});

// A Codex session is rewound as Claude Code's: its prompt found among the prompts of its transcript, counted from the
// newest
test('rewind_Should_FindPromptOfCodexSession_InItsTranscript', async (t) => {
  const codexRoot = tempDir('csv-codex-');
  const day = join(codexRoot, '2026', '10', '14');
  await mkdir(day, { recursive: true });
  const id = '01a13a06-5376-7481-9aa7-ec19297d2f7c';
  /** @param {number} ordinal @param {'user' | 'assistant'} role @param {string} said */
  const said = (ordinal, role, said) => ({ timestamp: at, ordinal, type: 'response_item', payload: { type: 'message', id: `msg_${ordinal}`, role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text: said }] } });
  const records = [{ timestamp: at, ordinal: 0, type: 'session_meta', payload: { id, cwd: 'D:/gits/maptool', source: 'cli' } }, said(1, 'user', 'Redraw the old map'), said(2, 'assistant', 'Done.'), said(3, 'user', 'Now the levels'), said(4, 'assistant', 'Done too.')];
  await writeFile(join(day, `rollout-2026-10-14T15-47-35-${id}.jsonl`), records.map((record) => `${JSON.stringify(record)}\n`).join(''));
  const { port, calls } = await withServer(t, { codexRoot });

  const response = await post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: id, prompt: 'codex-1', action: 'conversation' }));

  assert.deepEqual({ status: response.status, calls: calls.filter((call) => call[0] === 'rewind') }, { status: 200, calls: [['rewind', id, JSON.stringify({ stepsUp: 2, prompt: 'Redraw the old map', sentAt: Date.parse(at), action: 'conversation' })]] });
});

// Codex's usage of the account comes from the session it worked in last: the latest token count there — while Codex
// is in use, a thread of its open; none before a token count, none while Codex is not in use
test('usage_Should_TellCodexsUsage_FromSessionItWorkedInLast_WhileCodexIsInUse', async (t) => {
  const codexRoot = tempDir('csv-codex-');
  const day = join(codexRoot, '2026', '10', '14');
  await mkdir(day, { recursive: true });
  const id = '01a13a06-5376-7481-9aa7-ec19297d2f7c';
  const records = [
    { timestamp: at, ordinal: 0, type: 'session_meta', payload: { id, cwd: 'D:/gits/maptool', source: 'cli' } },
    { timestamp: at, ordinal: 1, type: 'response_item', payload: { type: 'message', id: 'msg_1', role: 'user', content: [{ type: 'input_text', text: 'Redraw the old map' }] } },
    { timestamp: '2026-10-14T10:02:00.000Z', ordinal: 2, type: 'event_msg', payload: { type: 'token_count', info: null, rate_limits: { limit_id: 'codex', primary: { used_percent: 39, window_minutes: 10080, resets_at: 1792491476 }, secondary: null } } },
  ];
  const { base: none } = await withServer(t, { codexInUse: true });
  await writeFile(join(day, `rollout-2026-10-14T15-47-35-${id}.jsonl`), records.map((record) => `${JSON.stringify(record)}\n`).join(''));
  const { base } = await withServer(t, { codexRoot, codexInUse: true });
  const { base: unused } = await withServer(t, { codexRoot, codexInUse: false });
  /** @param {string} at */
  const usageAt = async (at) => (await fetch(`${at}/api/usage/codex`)).json();

  assert.deepEqual([await usageAt(base), await usageAt(none), await usageAt(unused)], [{ sevenDay: { percent: 39, resetsAt: 1792491476000 }, readAt: Date.parse('2026-10-14T10:02:00.000Z') }, {}, {}]);
});

test('The Codex header gets the reasoning levels available on this viewer', async (t) => {
  const { base } = await withServer(t, { codexModels: [{ slug: 'gpt-test', levels: ['medium', 'high'] }] });
  const response = await fetch(`${base}/api/codex/models`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { models: [{ slug: 'gpt-test', levels: ['medium', 'high'] }] });
});

// Antigravity CLI's available models come from /api/agy/models; viewers without agy reply with an empty list
test('agyModels_Should_ReturnConfiguredModelsAndEmptyListByDefault', async (t) => {
  const catalog = [{ name: 'Gemini 4 Neon', defaultId: 'gemini-4-neon-high', defaultEffort: /** @type {const} */ ('high'), efforts: [{ level: /** @type {const} */ ('high'), id: 'gemini-4-neon-high' }] }];
  const { base } = await withServer(t, { agyModels: catalog });
  const { base: none } = await withServer(t);

  const [withModels, withoutModels] = await Promise.all([
    fetch(`${base}/api/agy/models`).then((r) => r.json()),
    fetch(`${none}/api/agy/models`).then((r) => r.json()),
  ]);

  assert.deepEqual([withModels, withoutModels], [{ models: catalog }, { models: [] }]);
});

// Commands triggered from UI controls (such as switching model or effort) pass phrase: false so they still reach the
// terminal without polluting the quick-phrases bar
test('send_Should_NotCountPromptAsPhrase_WhenMarkedPhraseFalse', async (t) => {
  const { port, base, calls } = await withServer(t);

  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: '/model gemini-4-neon-xhigh', images: [], phrase: false }));
  await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Run tests', images: [] }));
  const phrases = await (await fetch(`${base}/api/phrases`)).json();

  assert.deepEqual(
    { calls, phrases },
    {
      calls: [
        ['send', sessionId, '/model gemini-4-neon-xhigh'],
        ['send', sessionId, 'Run tests'],
      ],
      phrases: [{ text: 'Run tests', count: 1 }],
    },
  );
});

/**
 * A fake Codex app-server talking to a second client for a thread that the terminal already owns.
 * @param {import('node:test').TestContext} t
 */
async function voiceViewer(t, {meeting = false, trigger = 'manual', frames = false, documentMode = false, journal = false, folder='D:/shop', config={} } = {}) {
  const voiceId = meeting ? 'meeting-session' : emptyThread;
  const images = /** @type {string[]} */ ([]);
  const daemon = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((done) => daemon.once('listening', () => done(undefined)));
  t.after(() => { for (const client of daemon.clients) client.terminate(); daemon.close(); });
  const address = daemon.address();
  assert.ok(address && typeof address === 'object');
  /** @type {string[]} */
  const methods = [];
  /** @type {(value: undefined) => void} */
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  daemon.on('connection', (peer) => peer.on('message', (raw) => {
    const { id, method, params } = JSON.parse(raw.toString());
    methods.push(method);
    if (method === 'initialized') return;
    if (method === 'thread/start' && params.isolatedDynamicTools === true) {
      assert.equal(params.ephemeral,true);
      assert.deepEqual(params.environments,[]);
      assert.match(params.developerInstructions,/Reply in two words/);
      peer.send(JSON.stringify({id,result:{thread:{id:'helper'},isolatedDynamicTools:true}}));
      return;
    }
    if (method === 'turn/start') {
      assert.equal(params.threadId,'helper');
      assert.match(params.input[0].text,/Which color/);
      if (params.input[1]) images.push(params.input[1].url);
      peer.send(JSON.stringify({id,result:{turn:{id:'turn'}}}));
      const chunks = params.outputSchema ? ['{"routes":[{"section":0,"title":"Palette","task":"Check color"}]}'] : ['Deep',' blue'];
      for (const delta of chunks) peer.send(JSON.stringify({method:'item/agentMessage/delta',params:{threadId:'helper',delta}}));
      peer.send(JSON.stringify({method:'turn/completed',params:{threadId:'helper',turn:{status:'completed'}}}));
      return;
    }
    if (method === 'thread/start') {
      assert.ok(params.ephemeral);
      assert.deepEqual(params.environments, []);
      peer.send(JSON.stringify({id, result:{thread:{id:voiceId}}}));
      return;
    }
    peer.send(JSON.stringify({ id, result: method === 'thread/loaded/list' ? { data: [emptyThread], nextCursor: null } : {} }));
    if (method === 'thread/realtime/start') {
      if (params.threadId !== voiceId) { peer.close(); return; }
      assert.equal(params.includeStartupContext, false);
      assert.equal(params.delegationAckFiller, !meeting);
      assert.equal(params.version, 'v3');
      assert.equal(params.outputModality, 'audio');
      assert.deepEqual(params.transport, { type: 'webrtc', sdp: 'v=0\r\nm=audio 9 test' });
      for (const threadId of [sessionId, voiceId]) peer.send(JSON.stringify({ method: 'thread/realtime/sdp', params: { threadId, sdp: threadId === voiceId ? 'answer' : 'unrelated' } }));
    }
    if (method === 'thread/realtime/stop') stop(undefined);
    if (method === 'thread/realtime/start') {
      for (const threadId of [sessionId, voiceId]) {
        for (const [role, delta] of [['user', 'Which color?'], ['assistant', 'Blue'], ['assistant', ' light']]) {
          peer.send(JSON.stringify({ method: 'thread/realtime/transcript/delta', params: { threadId, role, delta } }));
        }
        peer.send(JSON.stringify({ method: 'thread/realtime/transcript/done', params: { threadId, role: 'user', text: 'Which color?' } }));
      }
      for (const threadId of [sessionId, voiceId]) peer.send(JSON.stringify({
        method: 'thread/realtime/transcript/done',
        params: { threadId, role: 'assistant', text: threadId === voiceId ? 'Blue lantern' : 'Another chat' },
      }));
    }
  }));
  const { base } = await withServer(t, { paneFolder: folder, connectVoice: () => new WebSocket(`ws://127.0.0.1:${address.port}`) });
  /** @param {string} [session] @param {string} [origin] */
  const call = (session = emptyThread, origin = base, { autoPong = true, prior = '' } = {}) => {
    const socket = new WebSocket(`${base.replace('http:', 'ws:')}/api/voice?session=${session}`, { origin, autoPong });
    t.after(() => socket.terminate());
    /** @type {unknown[]} */
    const messages = [];
    return new Promise((done) => {
      socket.on('open', () => socket.send(JSON.stringify({ sdp: 'v=0\r\nm=audio 9 test', ...(meeting ? {meeting:{instructions:'Reply in two words.',trigger,frames,documentMode,journal,...(prior?{prior}:{}),...config}} : {}) })));
      socket.on('error', () => done({ socket, message: 'refused', messages }));
      socket.on('close', (code) => done({ socket, message: String(code), messages }));
      socket.on('message', (raw) => {
        const message = JSON.parse(raw.toString());
        messages.push(message);
        done({ socket, message, messages });
      });
    });
  };
  const loseDaemon = () => { for (const client of daemon.clients) client.terminate(); };
  return { call, stopped, methods, base, images, loseDaemon, watchUrl: base.replace('http:', 'ws:') + '/api/voice?session=' + emptyThread + '&watch=1' };
}

test('Voice is not joined with a session of another agent, though it runs in a pane', { timeout: 5000 }, async (t) => {
  const { base } = await withServer(t);
  const socket = new WebSocket(`${base.replace('http:', 'ws:')}/api/voice?session=${sessionId}`, { origin: base });

  const status = await new Promise((done) => {
    socket.on('unexpected-response', (_, reply) => done(reply.resume().statusCode));
    socket.on('open', () => done('joined'));
  });

  assert.equal(status, 404);
});

// There is no call to follow, so it is closed at once; what it had sent by then is more than the line takes
test('A reader of a voice call that is turned away ends nothing but itself', { timeout: 5000 }, async (t) => {
  const { base } = await withServer(t, { paneFolder: 'D:/shop' });
  const reader = new WebSocket(`${base.replace('http:', 'ws:')}/api/voice?session=${emptyThread}&watch=1`, { origin: base });
  reader.on('open', () => reader.send('x'.repeat(70 * 1024)));

  await new Promise((done) => reader.on('close', done));

  assert.equal((await fetch(`${base}/api/health`)).status, 200);
});

test('Voice readers follow existing captions without owning the microphone or stopping its call', { timeout: 5000 }, async (t) => {
  const viewer = await voiceViewer(t);
  const primary = await viewer.call();
  const phone = new WebSocket(viewer.watchUrl, { origin: viewer.base });
  t.after(() => phone.terminate());
  const first = await new Promise((resolve) => {
    phone.once('message', (raw) => resolve(JSON.parse(raw.toString())));
    phone.once('close', (code) => resolve(code));
  });
  assert.equal(first.kind, 'snapshot');
  assert.deepEqual(first.rows.map((/** @type {{ text: string }} */ row) => row.text), ['Which color?', 'Blue lantern']);
  phone.close();
  assert.equal(primary.socket.readyState, WebSocket.OPEN);
  primary.socket.close();
  await viewer.stopped;
  assert.equal(viewer.methods.filter(method => method === 'thread/realtime/start').length, 1);
});

test('Voice meeting uses a separate passive V3 session and never plays the Codex transcript as a hint', {timeout: 6000}, async t => {
  const viewer = await voiceViewer(t, { meeting: true });
  const primary = await viewer.call();
  assert.deepEqual(primary.message, {sdp:'answer'});
  const reader = new WebSocket(viewer.watchUrl, {origin:viewer.base});
  t.after(()=>reader.terminate());
  const first = await new Promise(resolve=>reader.once('message', raw=>resolve(JSON.parse(raw.toString()))));
  assert.deepEqual(first.rows.map((/** @type {{text:string}} */ row)=>row.text), ['Which color?']);
  assert.ok(viewer.methods.includes('thread/start'));
  primary.socket.close();
  await viewer.stopped;
});

test('Voice meeting sends a question with instructions to an isolated text turn and replays its answer to the phone', {timeout: 6000}, async t=>{
  const viewer=await voiceViewer(t,{meeting:true,trigger:'auto'});
  const primary=await viewer.call();
  const phone=new WebSocket(viewer.watchUrl,{origin:viewer.base});
  t.after(()=>phone.terminate());
  const hint=await new Promise((resolve,reject)=>{
    const deadline=setTimeout(()=>reject(new Error('Missing reply for the first spoken question')),1200);
    phone.on('message', raw=>{
      const packet=JSON.parse(raw.toString());
      const row=packet.row ?? packet.rows?.[0];
      if(row?.state==='ready'){clearTimeout(deadline); resolve(row);}
    });
  });
  assert.equal(hint.text,'Which color?');
  assert.equal(hint.answer,'Deep blue');
  assert.equal(viewer.methods.filter(method=>method==='turn/start').length,1);
  primary.socket.close();
  await viewer.stopped;
});

test('Voice screen sends only a requested frame to the model, never to readers', {timeout: 6000}, async t=>{
  const viewer=await voiceViewer(t,{meeting:true,trigger:'all',frames:true});
  const owner=await viewer.call();
  const phone=new WebSocket(viewer.watchUrl,{origin:viewer.base});
  t.after(()=>phone.terminate());
  const packets = /** @type {string[]} */ ([]);
  const answer = new Promise((resolve,reject)=>{
    const deadline=setTimeout(()=>reject(new Error('No answer with a frame')),1500);
    phone.on('message', raw=>{
      packets.push(raw.toString());
      const packet=JSON.parse(raw.toString());
      if(packet.row?.state==='ready'){clearTimeout(deadline); resolve(packet.row);}
    });
  });
  const image = 'data:image/jpeg;base64,/9j/2Q==';
  owner.socket.send(JSON.stringify({kind:'frame',id:1,image}));
  assert.equal((await answer).answer,'Deep blue');
  assert.equal(packets.join('').includes(image),false);
  assert.deepEqual(viewer.images,[image]);
  owner.socket.close();
  await viewer.stopped;
});

test('Voice meeting accepts explicit text and a screen in manual mode without submitting every utterance', {timeout: 6000}, async t=>{
  const viewer = await voiceViewer(t,{meeting:true});
  const owner=await viewer.call();
  const reply = new Promise((resolve,reject)=>{
    const deadline=setTimeout(()=>reject(new Error('Manual question was not answered')),1300);
    owner.socket.on('message', (/** @type {import('ws').RawData} */ raw)=>{
      const row=JSON.parse(raw.toString()).row;
      if(row?.state==='ready'){clearTimeout(deadline); resolve(row);}
    });
  });
  const image = 'data:image/jpeg;base64,/9j/2Q==';
  owner.socket.send(JSON.stringify({kind:'ask',text:'Which color is on the diagram?',image}));
  const row=await reply;
  assert.equal(row.text,'Which color is on the diagram?');
  assert.equal(row.answer,'Deep blue');
  assert.deepEqual(viewer.images,[image]);
  assert.equal(viewer.methods.filter(method=>method==='turn/start').length,1);
  owner.socket.close();
  await viewer.stopped;
});

test('Voice meeting document restores the same authored section for a late reader, never routing JSON', {timeout: 6000},async t=>{
  const viewer = await voiceViewer(t,{meeting:true,trigger:'auto',documentMode:true});
  const owner=await viewer.call();
  const result=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Missing document section')),2500);
    /** @param {unknown} packet */
    function inspect(packet){
      const msg=JSON.parse(JSON.stringify(packet));
      if(msg.kind==='section' && msg.section.status==='ready'){clearTimeout(timer);resolve(msg.section);}
    }
    for (const msg of owner.messages) inspect(msg);
    owner.socket.on('message',(/** @type {import('ws').RawData} */ raw)=>inspect(JSON.parse(raw.toString())));
  });
  const reader=new WebSocket(viewer.watchUrl,{origin:viewer.base});
  t.after(()=>reader.terminate());
  const snapshot=await new Promise(resolve=>reader.once('message', raw=>resolve(JSON.parse(raw.toString()))));
  assert.equal(result.title,'Palette');
  assert.equal(result.text,'Deep blue');
  assert.deepEqual(snapshot.sections,[result]);
  assert.ok(!JSON.stringify(snapshot).includes('Check color'));
  assert.equal(viewer.methods.filter(method=>method==='turn/start').length,2);
  owner.socket.close();
  await viewer.stopped;
});

test('Voice meeting finishes the pending document before releasing the reader when capture ends', {timeout: 6500}, async t=>{
  const viewer=await voiceViewer(t,{meeting:true,trigger:'auto',documentMode:true,frames:true});
  const owner=await viewer.call();
  const phone=new WebSocket(viewer.watchUrl,{origin:viewer.base});
  t.after(()=>phone.terminate());
  const packets=/** @type {string[]} */([]);
  const closed=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Phone did not receive end of meeting')),2400);
    phone.on('message', raw=>{
      packets.push(raw.toString());
      if(packets.length===1)owner.socket.send(JSON.stringify({kind:'finish'}));
    });
    phone.on('close',code=>{clearTimeout(timer);resolve(code);});
  });
  assert.equal(await closed,1000);
  assert.ok(packets.some(packet=>packet.includes('Deep blue')));
  await viewer.stopped;
});

test('Voice meeting archive reads the published sections after End without transcript or screenshots', {timeout: 6500},async t=>{
  const viewer=await voiceViewer(t,{meeting:true,trigger:'auto',documentMode:true});
  const owner=await viewer.call();
  const ready=await new Promise((resolve,reject)=>{
    const deadline=setTimeout(()=>reject(new Error('Missing published section')),2500);
    /** @param {unknown} packet */
    function inspect(packet){
      const message=JSON.parse(JSON.stringify(packet));
      if(message.kind==='section' && message.section.status==='ready') {clearTimeout(deadline);resolve(message.section);}
    }
    for(const message of owner.messages)inspect(message);
    owner.socket.on('message',(/** @type {import('ws').RawData} */ raw)=>inspect(JSON.parse(raw.toString())));
  });
  owner.socket.close();
  await viewer.stopped;
  const url=viewer.base+'/api/meetings?session='+emptyThread;
  const listed=await fetch(url);
  assert.equal(listed.status,200);
  const meetings=await listed.json();
  assert.equal(meetings.length,1);
  const document=await (await fetch(url+'&meeting='+meetings[0].meeting)).json();
  assert.equal(document[0].text,ready.text);
  assert.equal(document[0].revision,1);
  assert.equal(JSON.stringify(document).includes('Which color?'),false);
});

test('Meeting journal persists the spoken question, routing, task, reply, and accepted revision in order', {timeout:8000}, async t=>{
  const viewer=await voiceViewer(t,{meeting:true, trigger:'auto',documentMode:true,journal:true,frames:true});
  const owner=await viewer.call();
  const image='data:image/jpeg;base64,/9j/2Q==';
  owner.socket.send(JSON.stringify({kind:'frame',id:1,image}));
  owner.socket.send(JSON.stringify({kind:'finish'}));
  await viewer.stopped;
  const url=viewer.base+'/api/meetings?session='+emptyThread;
  const [meeting]=await (await fetch(url)).json();
  assert.ok(meeting.events>0);
  const api=url+'&meeting='+meeting.meeting+'&journal=1';
  const events=await (await fetch(api)).json();
  assert.deepEqual(events.map((/** @type {{kind:string}} */ e)=>e.kind),
    ['start','speech','dispatch','assignment','writing','reply','published','finish']);
  assert.equal(events[1].text,'Which color?');
  assert.equal(events[2].image,1);
  assert.equal(events[3].title,'Palette');
  assert.equal(events[3].text,'Check color');
  assert.equal(events[3].lines,'1');
  assert.equal(events[4].revision,1);
  assert.equal(events[5].text,'Deep blue');
  assert.ok(Number.isInteger(events[5].durationMs));
  assert.ok(events[5].totalMs >= events[5].durationMs);
  assert.equal(events[6].text,events[5].text);
  assert.equal(events[6].revision,events[4].revision);
  assert.equal(JSON.stringify(events).includes('base64'),false);
  assert.ok(owner.messages.some((/** @type {unknown} */ m)=>JSON.stringify(m).includes('"kind":"journal"')));
  assert.deepEqual(await (await fetch(api+'&after='+events[6].seq)).json(),events.slice(-1));
  assert.deepEqual(await (await fetch(api.replace(emptyThread,sessionId))).json(),[]);
  assert.equal((await fetch(api+'&after=-1')).status,400);
});

test('Voice meeting verifies the selected project against the live session and refuses a different directory', {timeout: 10000},async t=>{
  const folder=tempDir('lamp-voice-project-');
  const git=(/** @type {string[]} */ ...args)=>execFileSync('git',args,{cwd:folder,windowsHide:true});
  git('init','-q');
  await writeFile(join(folder,'rules.md'),'Color: blue');
  git('add','--','rules.md');
  git('-c','user.name=Test','-c','user.email=test@example.com','-c','commit.gpgSign=false','commit','-qm','Initial');
  const config=/** @type {{project?:{folder:string,revision:string}}} */ ({});
  const viewer=await voiceViewer(t,{meeting:true,documentMode:true,folder,config});
  const response=await fetch(viewer.base+'/api/meeting-project?session='+emptyThread);
  assert.equal(response.status,200);
  const scope=await response.json();
  assert.equal(scope.revision,git('rev-parse','HEAD').toString().trim());
  config.project={folder:join(scope.folder,'elsewhere'),revision:scope.revision};
  const refused=await viewer.call();
  assert.equal(refused.message,'4010');
  assert.equal(viewer.methods.includes('thread/realtime/start'),false);
  config.project=scope;
  const accepted=await viewer.call();
  assert.deepEqual(accepted.message,{sdp:'answer'});
  accepted.socket.close();
  await viewer.stopped;
});

test('Continuing selected notes starts with accepted sections, keeps the old archive unchanged and sends no old transcript',{timeout:11000},async t=>{
  const viewer=await voiceViewer(t,{meeting:true,trigger:'auto',documentMode:true,journal:true,config:{}});
  const owner=await viewer.call();
  owner.socket.send(JSON.stringify({kind:'finish'}));
  await viewer.stopped;
  const url=viewer.base+'/api/meetings?session='+emptyThread;
  const [picked]=await (await fetch(url)).json();
  assert.ok(picked);
  await new Promise(resolve=>setTimeout(resolve,80));
  const resumed=await viewer.call(emptyThread,viewer.base,{prior:picked.meeting});
  assert.deepEqual(resumed.message,{sdp:'answer'});
  const reader=new WebSocket(viewer.watchUrl,{origin:viewer.base});
  t.after(()=>reader.terminate());
  const first=await new Promise((resolve,reject)=>{
    reader.once('message',raw=>resolve(JSON.parse(raw.toString())));
    reader.once('close',()=>reject(new Error('Reader closed before snapshot')));
  });
  const reply=await new Promise(resolve=>{
    const scan=()=>resumed.messages.some((/** @type {unknown} */ packet)=>
      isRecord(packet) && packet.kind==='section' && isRecord(packet.section) &&
        packet.section.status==='ready' && packet.section.revision===2 && packet.section.text==='Deep blue');
    if(scan())return resolve(true);
    const timer=setTimeout(()=>resolve(false),1500);
    resumed.socket.on('message',()=>{if(scan()){clearTimeout(timer);resolve(true);}});
  });
  reader.close();
  resumed.socket.close();
  assert.ok(reply,'The second revision should update the same section.');
  assert.equal(first.rows.length,1);
  const archived=await (await fetch(url+'&meeting='+picked.meeting)).json();
  assert.equal(archived[0].revision,1);
});

test('Voice negotiates WebRTC only for the selected live Codex thread and stops it on disconnect', { timeout: 5000 }, async (t) => {
  const viewer = await voiceViewer(t);
  const { socket, message } = await viewer.call();
  assert.deepEqual(message, { sdp: 'answer' });
  socket.close();
  await viewer.stopped;
  assert.deepEqual(viewer.methods, ['initialize', 'initialized', 'thread/loaded/list', 'thread/realtime/start', 'thread/realtime/stop']);
});

test('Voice refuses a second browser on a call, foreign origins and missing Codex sessions', { timeout: 5000 }, async (t) => {
  const viewer = await voiceViewer(t);
  const active = await viewer.call();
  assert.deepEqual(active.message, { sdp: 'answer' });
  assert.equal((await viewer.call()).message, '4009');
  assert.equal((await viewer.call(emptyThread, 'https://other.example')).message, 'refused');
  assert.equal((await viewer.call(sessionId)).message, 'refused');
  assert.equal(viewer.methods.filter((method) => method === 'thread/realtime/start').length, 1);
  active.socket.close();
  await viewer.stopped;
});

test('Voice ends when the browser stops answering pings without a close frame', { timeout: 26000 }, async (t) => {
  const viewer = await voiceViewer(t);
  const active = await viewer.call(undefined, undefined, { autoPong: false });
  assert.deepEqual(active.message, { sdp: 'answer' });
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; active.socket.terminate(); }, 23500);
  t.after(() => clearTimeout(timeout));
  let pinged = false;
  active.socket.on('ping', () => { pinged = true; });
  await viewer.stopped;
  assert.ok(pinged && !timedOut);
  assert.equal(viewer.methods.at(-1), 'thread/realtime/stop');
});

test('Live voice captions follow the selected thread without a late user final covering the reply', { timeout: 5000 }, async (t) => {
  const viewer = await voiceViewer(t);
  const { socket, messages } = await viewer.call();
  socket.close();
  await viewer.stopped;
  assert.deepEqual(messages, [
    { sdp: 'answer' },
    { speaker: 'user', caption: 'Which color?' },
    { speaker: 'assistant', caption: 'Blue' },
    { speaker: 'assistant', caption: 'Blue light' },
    { speaker: 'assistant', caption: 'Blue lantern' },
  ]);
});

for (const meeting of [false, true]) {
  test(`Who began a ${meeting ? 'meeting' : 'voice call'} is told why it broke off`, { timeout: 5000 }, async (t) => {
    const viewer = await voiceViewer(t, { meeting });
    const { socket } = await viewer.call();
    const closed = new Promise((resolve) => socket.on('close', (/** @type {number} */ code, /** @type {Buffer} */ reason) => resolve([code, String(reason)])));
    viewer.loseDaemon();
    assert.deepEqual(await closed, [4010, 'Codex app-server disconnected.']);
  });
}

// The open tabs summed up: how the last answer of each one's session ends, and the memory each holds
test('The viewer tells how the open tabs\' sessions end and what memory the tabs hold', async (t) => {
  const { base, file } = await withServer(t);
  await appendFile(file, `\n${JSON.stringify({ type: 'assistant', uuid: 'a1', timestamp: at, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'It is fixed.\n\nShall I **deploy** it?' }] } })}\n`);
  const told = async (/** @type {string} */ path) => (await fetch(base + path)).json();

  assert.deepEqual(await told('/api/tabs/endings'), { [sessionId]: { words: 'Shall I deploy it?', asks: true } });
  assert.deepEqual(await told('/api/tabs/memory'), Object.fromEntries(webWorkspace.tabs.map((tab) => [tab.id, tab.panes.length * 1024])));
});

// A conversation that was rewound ends with the answer before the message chosen, though its transcript tells nothing of that
// until the next prompt. The summary of the tabs gives this answer, as the feed does. Once the user has written again, there
// is none
test('endings_Should_TellTheAnswerBeforeAMessageRewound_AsTheFeedShowsTheConversation', async (t) => {
  const { file, base, port } = await withServer(t);
  await appendFile(file, answerLine('a1', 'u1') + childPrompt('p2', 'a1', 'Now test it') + answerLine('a2', 'p2'));
  const ending = async () => (await (await fetch(`${base}/api/tabs/endings`)).json())[sessionId]?.words;

  const before = await ending();
  await post(port, '/api/rewind', pageHeaders(port), JSON.stringify({ session: sessionId, prompt: 'p2', action: 'conversation' }));
  const rewound = await ending();
  await appendFile(file, childPrompt('p3', 'a1', 'Now test it properly'));
  const askedAgain = await ending();

  assert.deepEqual({ before, rewound, askedAgain }, { before: 'answer a2', rewound: 'answer a1', askedAgain: undefined });
});

// agy may be rewound in its own terminal, and only its run's log tells of it. The summary goes by the log, as the feed does
test('endings_Should_TellTheAnswerAgyWentBackTo_AsItsLogTells', async (t) => {
  const id = '9342f993-b892-4839-845d-ce2d261b092e';
  const home = await agyHome({ conversations: [{ id, request: 'Add the price filter', summary: { title: 'Price filter', folder: 'file:///D:/dev/shop' } }], typedIn: [id] });
  const steps = [
    { step_index: 1, type: 'PLANNER_RESPONSE', content: 'Added.' },
    { step_index: 2, type: 'USER_INPUT', content: '<USER_REQUEST>Now test it</USER_REQUEST>' },
    { step_index: 3, type: 'PLANNER_RESPONSE', content: 'Tested.' },
  ];
  await appendFile(agyTranscript(home, id), steps.map((step) => `${JSON.stringify({ status: 'DONE', created_at: `2026-11-10T06:35:0${step.step_index}Z`, ...step })}\n`).join(''));
  const { base } = await withServer(t, { agy: home, resting: id, agyRewound: { conversation: id, step: 1, at: Date.parse('2026-11-10T06:40:00Z') } });

  assert.deepEqual(await (await fetch(`${base}/api/tabs/endings`)).json(), { [id]: { words: 'Added.', asks: false } });
});

for (const action of /** @type {const} */ (['sleep', 'hibernate'])) {
  test(`Only a viewer given its computer's power accepts a confirmed request to ${action} for its own instance`, async (t) => {
    /** @type {string[]} */
    const done = [];
    const answers = [true, false];
    const run = (/** @type {string} */ name) => async () => { done.push(name); return answers.shift() ?? true; };
    const pc = await withServer(t, { power: { computer: 'Desk', sleep: run('sleep'), hibernate: run('hibernate') } });
    const other = await withServer(t);
    const machine = await (await fetch(pc.base + '/api/machine')).json();
    const plain = await (await fetch(other.base + '/api/machine')).json();
    assert.deepEqual([machine[action], plain[action]], ['Desk', undefined]);
    const send = (/** @type {number} */ port, /** @type {unknown} */ body) =>
      post(port, `/api/${action}`, pageHeaders(port), JSON.stringify(body));
    const confirmation = { instance: machine.instance, confirm: true };
    assert.equal((await send(other.port, { instance: plain.instance, confirm: true })).status, 404);
    assert.equal((await send(pc.port, { instance: machine.instance })).status, 400);
    assert.equal((await send(pc.port, { instance: plain.instance, confirm: true })).status, 400);
    assert.equal((await post(pc.port, `/api/${action}`, { ...pageHeaders(pc.port), origin: 'https://other.example' }, JSON.stringify(confirmation))).status, 403);
    assert.deepEqual(done, []);
    assert.equal((await send(pc.port, confirmation)).status, 200);
    assert.equal((await send(pc.port, confirmation)).status, 503, 'the computer refused');
    assert.deepEqual(done, [action, action]);
  });
}

/**
 * The viewer on another computer as this one sees it — PC, everything on its drive Q:, which this one has not: what it is
 * asked is recorded, and it answers as told, by default that it was asked.
 * @param {import('node:test').TestContext} t
 * @param {http.RequestListener} [answer]
 */
async function viewerOnPc(t, answer = (_, response) => response.writeHead(200, { 'content-type': 'application/json' }).end('{"from":"PC"}')) {
  /** @type {{ method: string | undefined, url: string | undefined, headers: http.IncomingHttpHeaders, body: string }[]} */
  const asked = [];
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    asked.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
    response.setHeader('X-Viewer-Build', 'theirs');
    answer(request, response);
  });
  const port = await listening(server);
  const close = () => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  };
  t.after(close);
  const host = `127.0.0.1:${port}`;
  return { asked, close, computer: { name: 'PC', folders: ['Q:/'], viewer: { origin: `http://${host}`, host }, tunnel: undefined, headers: {} } };
}

/** @param {import('node:net').Server} server @returns {Promise<number>} — the port it is given */
async function listening(server) {
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error(`Unexpected address ${String(address)}`);
  return address.port;
}

// What the page can do with a file here it can do with one there, by the same requests: its text, a picture, a page and
// what lies beside it, its history, a folder, a search of the project it is in, what its branch changed, a download
test('What the page reads of a file on another computer is answered by the viewer there', async (t) => {
  const pc = await viewerOnPc(t);
  const { base } = await withServer(t, { computers: [pc.computer] });
  const path = encodeURIComponent('Q:/dev/shop/src/app.ts');
  const folder = encodeURIComponent('Q:\\dev\\shop');
  const requests = [
    `/api/file?path=${path}`,
    `/api/file/image?path=${path}&load=2`,
    `/api/file/video?path=${path}&load=2`,
    `/api/file/download?path=${path}`,
    `/api/file/blame?path=${path}`,
    `/api/file/commit?path=${path}&commit=${'a'.repeat(40)}&file=src%2Fapp.ts`,
    `/api/folder/download?path=${folder}`,
    `/api/folder/${Buffer.from('Q:/dev/shop/docs').toString('base64url')}/pictures/a%20b.png?scripts=1`,
    `/api/dir?path=${folder}&order=modified`,
    `/api/browse?path=${folder}&order=name`,
    `/api/search?root=${folder}&q=limit&mode=text&case=0&word=0`,
    `/api/search?root=${folder}&q=limit&mode=text&case=1&word=1&file=${path}`,
    `/api/links?path=${path}&root=${folder}`,
    `/api/branch?folder=${folder}`,
    `/api/changes?folder=${folder}&mode=own`,
    `/api/changes/versions?folder=${folder}&mode=own&path=src%2Fapp.ts&from=${'a'.repeat(40)}&to=${'b'.repeat(40)}`,
    `/api/changes/blame?folder=${folder}&path=src%2Fapp.ts&commit=${'a'.repeat(40)}&before=1`,
    `/api/changes/commit?folder=${folder}&path=src%2Fapp.ts&commit=${'a'.repeat(40)}`,
  ];

  const answers = await Promise.all(requests.map(async (address) => (await fetch(`${base}${address}`)).text()));

  assert.deepEqual(answers, requests.map(() => '{"from":"PC"}'));
  assert.deepEqual(pc.asked.map(({ method, url }) => `${method} ${url}`).toSorted(), requests.map((address) => `GET ${address}`).toSorted());
});

// The viewer there answers its own page alone, at the address it is opened at there — and a login in front of it lets in
// by its own headers. What the browser keeps for this viewer's address is not for the other one
test('The viewer on another computer is asked as its own page asks it, and its answer comes back as this viewer\'s', async (t) => {
  const pc = await viewerOnPc(t, (_, response) => {
    response.writeHead(206, { 'content-type': 'application/octet-stream', 'content-length': '3', 'content-range': 'bytes 4-6/7', 'accept-ranges': 'bytes', etag: '"7-1"', 'set-cookie': 'theirs=1' }).end('txt');
  });
  const { port } = await withServer(t, { computers: [{ ...pc.computer, headers: { 'CF-Access-Client-Id': 'a1.access', Host: 'login.example.com' } }] });

  const own = await rawGet(port, '/api/machine', {});
  const reply = await rawGet(port, '/api/file/download?path=Q%3A%2Fnotes.txt', { range: 'bytes=4-', 'if-range': '"7-1"', cookie: 'CF_Authorization=ours', 'x-forwarded-host': 'viewer.example.com' });

  const { host, range, 'if-range': ifRange, 'cf-access-client-id': login, cookie, 'x-forwarded-host': forwarded } = pc.asked[0]?.headers ?? {};
  assert.deepEqual({ host, range, ifRange, login, cookie, forwarded }, { host: pc.computer.viewer.host, range: 'bytes=4-', ifRange: '"7-1"', login: 'a1.access', cookie: undefined, forwarded: undefined });
  const { 'content-range': contentRange, etag, 'set-cookie': setCookie, 'x-viewer-build': build } = reply.headers;
  assert.deepEqual({ status: reply.status, body: reply.body.toString(), contentRange, etag, setCookie, build }, { status: 206, body: 'txt', contentRange: 'bytes 4-6/7', etag: '"7-1"', setCookie: undefined, build: own.headers['x-viewer-build'] });
});

// Drawn from this viewer's address, a page from there could reach this one's: it comes in the sandbox it was sent in, and
// anything sent in none — in the closest one
test('What comes from another computer never runs as a page of this viewer', async (t) => {
  const pc = await viewerOnPc(t, (request, response) => {
    const sandbox = request.url?.includes('scripts=1') ? { 'content-security-policy': 'sandbox allow-scripts' } : {};
    response.writeHead(200, { 'content-type': 'text/html', ...sandbox }).end('<script>top.location = "/"</script>');
  });
  const { base } = await withServer(t, { computers: [pc.computer] });
  const page = `${base}/api/folder/${Buffer.from('Q:/dev/shop').toString('base64url')}/page.html`;

  const policies = await Promise.all([page, `${page}?scripts=1`, `${base}/api/file/image?path=Q%3A%2Fa.png`].map(async (address) => {
    const { headers } = await fetch(address);
    return [headers.get('content-security-policy'), headers.get('x-content-type-options')];
  }));

  assert.deepEqual(policies, [['sandbox', 'nosniff'], ['sandbox allow-scripts', 'nosniff'], ['sandbox', 'nosniff']]);
});

// The computer is off, asleep, or the way to it is down
test('A file on a computer that does not answer is told to be out of reach, and the others open still', async (t) => {
  const pc = await viewerOnPc(t);
  await pc.close();
  const { base, root } = await withServer(t, { computers: [pc.computer] });
  await writeFile(join(root, 'notes.txt'), 'here');

  const [there, here] = await Promise.all(['Q:/notes.txt', join(root, 'notes.txt')].map((path) => fetch(`${base}/api/file?path=${encodeURIComponent(path)}`)));

  assert.deepEqual([there?.status, await there?.json()], [502, { ok: false, error: 'computer-away' }]);
  assert.equal(here?.status, 200);
});

// The connection lost midway: the browser takes the download up again from where it stopped, as from this computer —
// ended as if whole, it would keep half a file
test('A download from another computer cut midway comes to the page cut, not whole', async (t) => {
  const pc = await viewerOnPc(t, (_, response) => {
    response.writeHead(200, { 'content-type': 'application/octet-stream' });
    response.write('half of it', () => response.destroy());
  });
  const { base } = await withServer(t, { computers: [pc.computer] });

  await assert.rejects(async () => (await fetch(`${base}/api/file/download?path=Q%3A%2Fa.iso`)).text());
});

// The page went on to another file, or was closed: a blame of a long history is not finished for nobody
test('The viewer on another computer is let go once the page does not wait for its answer', async (t) => {
  /** @type {(value: unknown) => void} */
  let letGo = () => undefined;
  const gone = new Promise((done) => {
    letGo = done;
  });
  /** @type {(value: unknown) => void} */
  let arrive = () => undefined;
  const arrived = new Promise((done) => {
    arrive = done;
  });
  const pc = await viewerOnPc(t, (_, response) => {
    response.on('close', letGo);
    arrive(undefined);
  });
  const { base } = await withServer(t, { computers: [pc.computer] });
  const page = new AbortController();

  const asked = fetch(`${base}/api/file/blame?path=Q%3A%2Fa.ts`, { signal: page.signal }).catch(() => 'left');
  await arrived;
  page.abort();

  assert.equal(await asked, 'left');
  await gone;
});

// Saved over, made anew, uploaded into a folder there; a name asked of the language servers there, which know the project
// it is in, and the paths in a document of the folders beside it
test('What the page writes and asks about a file on another computer goes to the viewer there, as from its own page', async (t) => {
  const pc = await viewerOnPc(t);
  const { port } = await withServer(t, { computers: [pc.computer] });
  /** @type {readonly (readonly [string, Record<string, unknown>])[]} */
  const writes = [
    ['/api/file/save', { path: 'Q:/dev/shop/app.ts', content: 'let a = 1;\n', version: '0f' }],
    ['/api/file/create', { path: 'Q:/dev/shop/Plan.md', content: '# Plan\n', replace: false }],
    ['/api/names', { name: 'save', path: 'Q:/dev/shop/app.ts', line: 7, column: 9, intent: 'definition' }],
    ['/api/paths/in-document', { document: 'Q:/dev/shop/docs/plan.md', paths: ['src/app.ts'], folders: ['Q:/dev/shop'] }],
    ['/api/changes/viewed', { folder: 'Q:/dev/shop', marks: ['x'.repeat(22)], viewed: true }],
    ['/api/changes/parent', { folder: 'Q:/dev/shop', branch: 'feat', parent: 'main' }],
  ];
  const upload = '/api/file/upload?folder=Q%3A%2Fdev%2Fshop&name=notes.txt';

  const answers = [];
  for (const [address, body] of writes) answers.push(await post(port, address, pageHeaders(port), JSON.stringify(body)));
  answers.push(await post(port, upload, { ...pageHeaders(port), 'content-type': 'application/octet-stream' }, 'some notes'));

  assert.deepEqual(answers, [...writes, upload].map(() => ({ status: 200, body: '{"from":"PC"}' })));
  assert.deepEqual(
    pc.asked.map(({ method, url, headers, body }) => ({ method, url, body: url === upload ? body : JSON.parse(body), type: headers['content-type'], origin: headers.origin, viewer: headers['x-viewer'] })),
    [...writes.map(([url, body]) => ({ url, body, type: 'application/json' })), { url: upload, body: 'some notes', type: 'application/octet-stream' }].map((write) => ({ method: 'POST', ...write, origin: pc.computer.viewer.origin, viewer: '1' })),
  );
});

test('Another site writes nothing on another computer through this viewer', async (t) => {
  const pc = await viewerOnPc(t);
  const { port } = await withServer(t, { computers: [pc.computer] });
  const evil = { ...pageHeaders(port), origin: 'https://evil.example' };

  const answers = [
    await post(port, '/api/file/save', evil, JSON.stringify({ path: 'Q:/dev/shop/app.ts', content: 'pwned', version: '0f' })),
    await post(port, '/api/file/upload?folder=Q%3A%2Fdev&name=a.txt', { ...evil, 'content-type': 'application/octet-stream' }, 'pwned'),
  ];

  assert.deepEqual({ answers: answers.map(({ status }) => status), asked: pc.asked }, { answers: [403, 403], asked: [] });
});

/**
 * A viewer, and the files of its folder on "another computer": those another viewer opens, as any viewer runs there.
 * @param {import('node:test').TestContext} t
 */
async function besideRealViewer(t) {
  const { base: origin, root: folder } = await withServer(t);
  const here = await withServer(t, { computers: [{ name: 'laptop', folders: [folder], viewer: { origin, host: new URL(origin).host }, tunnel: undefined, headers: {} }] });
  return { ...here, folder };
}

test('A viewer on another computer takes what this one passes on: a file read there, saved, made and uploaded', async (t) => {
  const { base, port, folder } = await besideRealViewer(t);
  const path = join(folder, 'limits.ts');
  await writeFile(path, 'export const perSecond = 10;\n');

  const read = await (await fetch(`${base}/api/file?path=${encodeURIComponent(path)}`)).json();
  const saved = await post(port, '/api/file/save', pageHeaders(port), JSON.stringify({ path, content: 'export const perSecond = 20;\n', version: read.version }));
  const made = await post(port, '/api/file/create', pageHeaders(port), JSON.stringify({ path: join(folder, 'Plan.md'), content: '# Plan\n', replace: false }));
  const uploaded = await post(port, `/api/file/upload?${new URLSearchParams({ folder, name: 'notes.txt' })}`, { ...pageHeaders(port), 'content-type': 'application/octet-stream' }, 'some notes');

  assert.deepEqual([read.content, saved.status, made.status, uploaded.status], ['export const perSecond = 10;\n', 200, 200, 200]);
  assert.deepEqual(await Promise.all(['limits.ts', 'Plan.md', 'notes.txt'].map((name) => readFile(join(folder, name), 'utf8'))), ['export const perSecond = 20;\n', '# Plan\n', 'some notes']);
});

/** Left unread, an upload holds its connection for five seconds: then the viewer closes it. */
const beforeConnectionIsGivenUp = { timeout: 4500 };

/**
 * The page's requests to a viewer, one after another over one connection: an upload of 16 MB, then another.
 * @param {import('node:test').TestContext} t
 * @param {number} port
 * @param {URLSearchParams} into - where the file is uploaded
 * @returns {Promise<(number | undefined)[]>} what each is answered
 */
function uploadThenAsk(t, port, into) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  /** @param {http.RequestOptions} options @param {Buffer | undefined} [body] @returns {Promise<number | undefined>} */
  const ask = (options, body) =>
    new Promise((resolve, reject) => {
      http
        .request({ host: '127.0.0.1', port, agent, ...options }, (response) => response.resume().on('end', () => resolve(response.statusCode)))
        .on('error', reject)
        .end(body);
    });
  const upload = ask({ method: 'POST', path: `/api/file/upload?${into}`, headers: { ...pageHeaders(port), 'content-type': 'application/octet-stream' } }, Buffer.alloc(16 * 1024 * 1024));
  return Promise.all([upload, ask({ path: '/api/health' })]);
}

// The file is there already, and the viewer there says so before the upload has come whole
test('An upload another computer refuses at once is told so, and does not hold up what the page asks next', beforeConnectionIsGivenUp, async (t) => {
  const { port, folder } = await besideRealViewer(t);
  await writeFile(join(folder, 'video.mp4'), 'the one there');

  assert.deepEqual(await uploadThenAsk(t, port, new URLSearchParams({ folder, name: 'video.mp4' })), [409, 200]);
});

test('An upload to a computer that does not answer does not hold up what the page asks next', beforeConnectionIsGivenUp, async (t) => {
  const pc = await viewerOnPc(t);
  await pc.close();
  const { port } = await withServer(t, { computers: [pc.computer] });

  assert.deepEqual(await uploadThenAsk(t, port, new URLSearchParams({ folder: 'Q:/video', name: 'video.mp4' })), [502, 200]);
});

// A path through folders with spaces is linked whole where there is such a file; a new workspace's form offers the folders
// worked in that are there still
test('Which files and folders are there is told by the computer each is on; of one that does not answer, nothing is', async (t) => {
  const pc = await viewerOnPc(t, (request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ existing: [request.url === '/api/paths/existing' ? 'Q:/my docs/plan.md' : 'Q:/my docs'] }));
  });
  const laptop = await viewerOnPc(t);
  await laptop.close();
  const { port, root } = await withServer(t, { computers: [pc.computer, { ...laptop.computer, folders: ['/Users/ann'] }] });
  const file = join(root, 'plan.md');
  await writeFile(file, '');
  /** @param {string} address @param {readonly string[]} paths */
  const existing = async (address, paths) => JSON.parse((await post(port, address, pageHeaders(port), JSON.stringify({ paths }))).body).existing;

  assert.deepEqual(
    [await existing('/api/paths/existing', [file, 'Q:/my docs/plan.md', 'Q:/gone.md', '/Users/ann/plan.md']), await existing('/api/folders/existing', ['Q:/my docs', 'Q:/gone', '/Users/ann', root])],
    [[file, 'Q:/my docs/plan.md'], ['Q:/my docs', root]],
  );
  assert.deepEqual(pc.asked.map(({ url, body }) => [url, JSON.parse(body)]), [['/api/paths/existing', { paths: ['Q:/my docs/plan.md', 'Q:/gone.md'] }], ['/api/folders/existing', { paths: ['Q:/my docs', 'Q:/gone'] }]]);
});

// Kept with the session here, found there: what is at the path only the viewer on that computer knows
test('A file or a folder on another computer is pinned beside a session as what it is there', async (t) => {
  const pc = await viewerOnPc(t, (request, response) => {
    /** @type {Record<string, object>} */
    const folders = { 'Q:/dev/shop/': { ok: true, path: 'Q:/dev/shop/', entries: [], more: false }, 'Q:/dev/plan.md': { ok: false, error: 'not-a-folder' }, 'Q:/gone.md': { ok: false, error: 'not-found' } };
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(folders[new URL(request.url ?? '', 'http://pc').searchParams.get('path') ?? '']));
  });
  const { port } = await withServer(t, { computers: [pc.computer] });
  /** @param {string} path */
  const pin = async (path) => {
    const reply = await post(port, '/api/pins', pageHeaders(port), JSON.stringify({ session: sessionId, scope: 'session', change: { action: 'add', pin: { path, at } } }));
    return [reply.status, JSON.parse(reply.body)];
  };

  const [file, folder, gone] = [await pin('Q:/dev/plan.md'), await pin('Q:/dev/shop/'), await pin('Q:/gone.md')];
  await pc.close();
  const away = await pin('Q:/dev/later.md');

  const [pinnedFile, pinnedFolder] = [{ path: 'Q:/dev/plan.md', at }, { path: 'Q:/dev/shop', at, kind: 'folder' }];
  assert.deepEqual([file, folder], [[200, { home, folder: [], session: [pinnedFile] }], [200, { home, folder: [], session: [pinnedFolder, pinnedFile] }]]);
  assert.deepEqual([gone, away], [[404, { ok: false, error: 'not-found' }], [502, { ok: false, error: 'computer-away' }]]);
});

// The page tells a file on another computer by its path, from the start and with none of them answering; whether one does,
// and what it opens by a path typed — of the folders it is given of that computer — it asks apart: a computer asleep keeps
// no page waiting
test('The page is told the other computers at once, and asks apart which of them answer', async (t) => {
  const pc = await viewerOnPc(t, (_, response) => {
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ instance: 'theirs', port: 7788, editor: true, vscode: true, separator: '\\', browse: ['Q:\\dev', 'R:\\notes'] }));
  });
  const laptop = await viewerOnPc(t);
  await laptop.close();
  const { base } = await withServer(t, { computers: [pc.computer, { ...laptop.computer, name: 'laptop', folders: ['/Users/ann'] }] });

  const told = (await (await fetch(`${base}/api/machine`)).json()).computers;
  const askedForIt = pc.asked.length;
  const now = await (await fetch(`${base}/api/computers`)).json();

  assert.deepEqual({ told, askedForIt }, { told: [{ name: 'PC', folders: ['Q:/'] }, { name: 'laptop', folders: ['/Users/ann'] }], askedForIt: 0 });
  assert.deepEqual(now, [{ name: 'PC', answers: true, browse: ['Q:\\dev'] }, { name: 'laptop', answers: false, browse: [] }]);
});

// The settings of one name the other, and the other's name the first, for the same folder
test("Two viewers that take a file each for the other's do not pass it back and forth", { timeout: 5000 }, async (t) => {
  /** @type {import('../server/other-viewer.js').OtherViewer | undefined} */
  let back;
  const pc = await viewerOnPc(t, (request, response) => void back?.pass(request, response));
  const { base } = await withServer(t, { computers: [pc.computer] });
  back = createOtherViewer({ name: 'server', folders: ['Q:/'], viewer: { origin: base, host: new URL(base).host }, tunnel: undefined, headers: {} }, { connectMs: 1000, answerMs: 1000, log: () => undefined });

  const reply = await (await fetch(`${base}/api/file?path=Q%3A%2Fnotes.txt`)).json();

  assert.deepEqual({ ok: reply.ok, asked: pc.asked.length }, { ok: false, asked: 1 });
});

// A review written here of a project there: what it names is looked for here first, then on the other computer, from the
// folder the document names there first
test('A document on this computer leads to the files of a folder it names on another', async (t) => {
  const pc = await viewerOnPc(t, (_, response) => {
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ files: [{ path: 'src/cart.ts', file: 'Q:\\dev\\shop\\src\\cart.ts' }] }));
  });
  const { port, root } = await withServer(t, { computers: [pc.computer] });
  await writeFile(join(root, 'notes.md'), '');
  /** @param {readonly string[]} folders */
  const leads = async (folders) => JSON.parse((await post(port, '/api/paths/in-document', pageHeaders(port), JSON.stringify({ document: join(root, 'review.md'), paths: ['./notes.md', 'src/cart.ts', 'src/gone.ts'], folders }))).body).files;

  const here = { path: './notes.md', file: join(root, 'notes.md') };
  assert.deepEqual([await leads([root]), pc.asked.length], [[here], 0]);
  assert.deepEqual(await leads([root, 'Q:/dev/shop', 'Q:/dev/shop/docs/plan.md']), [here, { path: 'src/cart.ts', file: 'Q:\\dev\\shop\\src\\cart.ts' }]);
  assert.deepEqual(pc.asked.map(({ url, body }) => [url, JSON.parse(body)]), [['/api/paths/in-document', { document: 'Q:/dev/shop/.', paths: ['src/cart.ts', 'src/gone.ts'], folders: ['Q:/dev/shop', 'Q:/dev/shop/docs/plan.md'] }]]);
});

// A viewer on Windows is given a whole Linux server so. What goes to a session's terminal is never passed on
test('A viewer given all the files of another computer still answers for itself all that is not about a file', async (t) => {
  const server = await viewerOnPc(t);
  const { base, port, calls } = await withServer(t, { computers: [{ ...server.computer, folders: ['/'] }] });

  const pages = await Promise.all(['/', '/app.js', '/api/health', '/api/sessions', '/api/machine', `/api/commands?session=${sessionId}`, '/api/history'].map(async (address) => (await fetch(`${base}${address}`)).status));
  const sent = await post(port, '/api/send', pageHeaders(port), JSON.stringify({ session: sessionId, text: 'Go on' }));

  assert.deepEqual({ pages, sent: sent.status, calls, asked: server.asked }, { pages: [200, 200, 200, 200, 200, 200, 200], sent: 200, calls: [['send', sessionId, 'Go on']], asked: [] });
});

// What is given of a computer may leave out its keys: neither steps back out of a folder given nor a second path beside
// one in it lead there — a search told a file in the folder looks where else it is told when the file is in no repository
test('Nothing outside the folders given of another computer is asked for there', async (t) => {
  const pc = await viewerOnPc(t);
  const { base, port } = await withServer(t, { computers: [{ ...pc.computer, folders: ['Q:/dev'] }] });
  const outside = [
    '/api/file?path=Q:/keys/id',
    '/api/file?path=Q:/dev/../keys/id',
    `/api/folder/${Buffer.from('Q:/dev/../keys').toString('base64url')}/id`,
    '/api/search?root=Q:/keys&q=KEY&mode=text&file=Q:/dev/a.ts',
    '/api/links?path=Q:/dev/a.ts&root=Q:/keys',
  ];

  const refused = await Promise.all(outside.map(async (address) => (await fetch(`${base}${address}`)).status));
  const saved = await post(port, '/api/file/save', pageHeaders(port), JSON.stringify({ path: 'Q:/dev/../keys/id', content: '', version: '0' }));
  await fetch(`${base}/api/search?root=Q:/dev/shop&q=limit&mode=text&file=Q:/dev/shop/a.ts`);

  assert.deepEqual({ passed: [...refused, saved.status].filter((status) => status === 200), asked: pc.asked.map(({ url }) => url) }, { passed: [], asked: ['/api/search?root=Q:/dev/shop&q=limit&mode=text&file=Q:/dev/shop/a.ts'] });
});
