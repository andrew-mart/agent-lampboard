// @ts-check
// The viewer's HTTP server: static files, the session list, the stream of transcript entries.
// Transcripts contain everything the agent saw, secrets included, so the server listens only on a local address
// and answers only requests whose Host is that address: a page from another site cannot read it via DNS rebinding.
import { setTimeout as delay } from 'node:timers/promises';
import http from 'node:http';
import { createVoiceGateway } from './codex-voice.js';
import {projectIdentity} from './meeting-project.js';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { withAttachedImages } from '../public/model/attachments.js';
import { parseBookmarkChange } from '../public/model/bookmarks.js';
import { parseCheckChange } from '../public/model/checks.js';
import { parseLaterChange } from '../public/model/later.js';
import { parseNoteChange } from '../public/model/notes.js';
import { parsePinChange, pinAsFound } from '../public/model/pins.js';
import { placeOf, runningSessionFolder } from '../public/model/herdr.js';
import { commandsAddress, readCommand } from '../public/model/herdr-commands.js';
import { endingOf } from '../public/model/open-tabs.js';
import { isRecord, text } from '../public/model/narrow.js';
import { stoppedPrompt, unansweredPrompt } from './branch.js';
import { branchChanges, branchFileDiff } from './branch-changes.js';
import { subagentsWorkOn, withSubagentsAtWork } from './subagent-turns.js';
import { createCutWatch } from './prompt-cuts.js';
import { parseSteps } from '../public/model/dialog.js';
import { pinnableAt } from './files.js';
import { computerAddresses } from './api/computer.js';
import { fileAddresses } from './api/files.js';
import { vscodeAddresses } from './api/vscode.js';
import { computersByRequest, pinnableThere } from './computers.js';
import { eventStream, parseJson, readBody, refuse, refuseSocket, refuseStranger, sendJson, sendPicture, sendRevalidated } from './http.js';
import { folderAt } from './project.js';
import { createToldOnce } from './told-once.js';
import { isCommit, readBranch } from './git.js';
import { imageLinks, withImageLinks } from './images.js';
import { menuMessages, rewindTarget } from './rewind.js';
import { createFeedPages } from './feeds.js';
import { earlierPrompts, openingPart, streamTranscript } from './stream.js';
import { feedVersion } from './feed-version.js';
import { createChanges } from './changes.js';
import { createPageFiles } from './page-files.js';
import { createTranscripts } from './transcripts.js';
import { readTaskOutput, seenTasks } from './tasks.js';
import { maxChunkBytes, maxImageBytes as maxUploadImageBytes, maxUploads, parseImages, parseImageType, parseUploadChunk, parseUploadNames } from './uploads.js';
import { needsPromptFileForImages, readPromptLine } from './prompt-files.js';

/** How many prompts, and how many changes, told under an id are kept, to type or to make each once. */
const toldOnceKept = 500;
/** How often a transcript is read for the prompt sent into it, and how long the prompt is waited for: Claude Code writes
 * one it queued only once it takes it. */
const cutPollMs = 250;
const cutWatchMs = 15 * 60_000;

const sessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const agentIdPattern = /^[0-9a-z]{1,64}$/i;
/** herdr's pane ids: w2:p1, w3D:pK */
const paneIdPattern = /^[\w:-]{1,40}$/;

/**
 * What the page does in a session's terminal (composer.js).
 * @typedef {object} Composer
 * @property {(sessionId: string) => Promise<import('./composer.js').LiveState>} liveState
 * @property {(sessionId: string, text: string) => Promise<import('./composer.js').SendOutcome>} send
 * @property {(sessionId: string, text: string) => Promise<import('./composer.js').SendOutcome>} sendNow
 * @property {(sessionId: string) => Promise<import('./composer.js').StopReply>} interrupt
 * @property {(sessionId: string) => Promise<import('../public/model/composer.js').ArchiveReply>} archiveSide
 * @property {(sessionId: string) => Promise<import('../public/model/composer.js').ClearInputOutcome>} clearInput
 * @property {(sessionId: string, shown?: string) => Promise<import('../public/model/composer.js').TakeBackOutcome>} takeBackQueue
 * @property {(sessionId: string, request: import('./composer.js').RewindRequest) => Promise<import('./composer.js').RewindReply>} rewind
 * @property {(sessionId: string, question: string) => Promise<import('./composer.js').BtwReply>} btw
 * @property {(sessionId: string, question: string) => Promise<import('./composer.js').BtwReply>} resumeBtw
 * @property {(sessionId: string, steps: readonly import('../public/model/dialog.js').DialogStep[], shown: string, menu: () => Promise<readonly import('./rewind.js').MenuMessage[]>) => Promise<import('./composer.js').AnswerOutcome>} answer
 *
 * @typedef {{ name: string, version: string }} About
 * @typedef {() => Promise<import('../public/model/usage.js').Usage | undefined>} ReadUsage — none until Claude Code has read it
 * @typedef {(sessionId: string) => Promise<import('../public/model/session-status.js').SessionStatus | undefined>} ReadSessionStatus
 * @typedef {(conversation: string) => Promise<import('./agy-live.js').AgyRewind | undefined>} AgyRewound — agy's latest rewind of a
 *   conversation, as its runs' logs tell; none if it never rewound it
 * @typedef {'sleep' | 'hibernate'} PowerAction
 * @typedef {Readonly<{ computer: string } & Record<PowerAction, () => Promise<boolean>>>} Power — what puts the viewer's
 *   computer to sleep or hibernates it, false if it refused; supplied only by a host launcher
 * @typedef {() => Promise<readonly import('../public/model/codex-models.js').CodexChoice[]>} ReadCodexModels
 * @typedef {() => Promise<readonly import('../public/model/agy-models.js').AgyModel[]>} ReadAgyModels — agy's available models and their effort levels
 * @typedef {(sessionId: string) => Promise<boolean>} IsRunning
 * @typedef {(path: string, line: number) => Promise<import('./editor.js').EditorOutcome>} OpenEditor
 * @typedef {(session: { agent: import('./sessions.js').Agent, cwd: string | undefined }) => Promise<readonly import('./commands.js').SlashCommand[]>} SessionCommands —
 *   what a session's "/" offers, by its agent, in its folder
 * @typedef {(target: import('./file-manager.js').FileManagerTarget) => Promise<boolean>} OpenFileManager — a folder
 *   opened in the computer's file manager, or a file shown in its folder; whether it started
 * @typedef {import('./viewer-state.js').ViewerState} ViewerState
 * @typedef {{ read: () => Promise<import('./system-usage.js').SystemUsage> }} SystemUsage
 * @typedef {{ read: (by: import('./processes.js').Resource) => Promise<import('./processes.js').ProcessUse[]> }} Processes
 */

/**
 * @param {{ index: SessionIndex, host: string, port: number, pollMs: number, changesEveryMs: number, composer: Composer, state: ViewerState, desks: import('./desks.js').Desks, about: About, palette: import('../public/model/palettes.js').Palette, publicAddresses: readonly PublicAddress[], herdrView: HerdrView, terminals: Terminals, usage: ReadUsage, system: SystemUsage, processes: Processes, tabMemory: import('./tab-memory.js').ReadTabMemory, chatgptUsage?: ReadUsage, agyUsage?: ReadUsage, connectVoice?: (() => import('ws').WebSocket) | undefined, power?: Power | undefined, codexModels?: ReadCodexModels, agyModels?: ReadAgyModels, agyRewound?: AgyRewound, sessionStatus?: ReadSessionStatus, isRunning: IsRunning, editor: OpenEditor | undefined, fileManager: OpenFileManager, commands: SessionCommands, vscode?: import('./vscode.js').VsCode | undefined, languageServers: import('./language-servers.js').LanguageServers, browse?: readonly string[], computers?: readonly import('./other-viewer.js').Computer[], codexInUse: () => Promise<boolean> }} options
 *   about — package name and version for /api/health; palette — the page's colours (public/model/palettes.js);
 *   publicAddresses — where else the page is opened at, answered as the local address is; herdrView — what herdr
 *   shows (herdr-view.js); terminals — herdr panes' terminals (terminal.js); usage — the account's usage (usage.js);
 *   agyUsage — Antigravity CLI's, as its status line dropped it (usage.js); agyRewound — agy's rewinds (agy-live.js); state — what the viewer keeps (viewer-state.js); system — how busy the viewer's computer is (system-usage.js);
 *   isRunning — whether Claude Code has a session open, Codex a thread, agy a conversation — Claude Code's file
 *   written only with its first message; editor — opens a file at a line in the editor of this computer, if the viewer was given one; browse — the folders whose files open by their path (browse.js), none
 *   unless given; computers — the other ones whose files open here (computers.js), none unless given; codexInUse —
 *   whether Codex has a thread open (codex-live.js)
 * @returns {Promise<{ port: number, close: () => void }>}
 */
export async function startServer({ index, host, port, pollMs, changesEveryMs, composer, state, desks, about, palette, publicAddresses, herdrView, terminals, usage, system, processes, tabMemory, chatgptUsage = async () => undefined, agyUsage = async () => undefined, connectVoice, power, codexModels = async () => [], agyModels = async () => [], agyRewound = async () => undefined, sessionStatus = async () => undefined, isRunning, editor, fileManager, commands, vscode, languageServers, browse = [], computers = [], codexInUse }) {
  const page = await createPageFiles(palette);
  const feeds = createFeedPages();
  // What every page asked about every few seconds is looked at here, once for all of them, while one is open: each is
  // told what changed (changes.js), and asks for it then.
  const changes = createChanges({
    snapshot: index.snapshot,
    topics: {
      herdr: (read) => herdrView.layout(async () => (await read()).sessions),
      seen: state.seen.all,
      kept: state.kept.all,
      workspaces: async (read) => herdrView.workspacesOf((await read()).sessions),
      history: () => herdrView.history(),
      sessions: async (read) => (await read()).revision,
    },
    tell: async (topics, read) => {
      const observed = topics.includes('sessions') ? (await read()).observed : undefined;
      feeds.tellAll('changed', { topics, observed });
    },
  });
  let closed = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let looking;
  const lookAgain = () => {
    if (closed) return;
    looking = setTimeout(() => {
      void (feeds.anyOpen() ? changes.look() : Promise.resolve())
        .catch((error) => console.error('Looking for what changed failed', error))
        .finally(lookAgain);
    }, changesEveryMs);
  };
  lookAgain();
  // what a feed's entries are: a page's copy of a feed is gone on from while they are as they were (feed-version.js)
  const feedEntries = await feedVersion([fileURLToPath(new URL('./transcript-cache.js', import.meta.url)), fileURLToPath(new URL('./stream.js', import.meta.url))]);
  const transcripts = createTranscripts({ index, forkedFrom: herdrView.forkedFrom, agyRewound });
  /** @type {Set<string>} */
  const allowedHosts = new Set();
  /** @type {Set<string>} */
  const allowedOrigins = new Set();
  const computersOf = computersByRequest(computers);
  /** @type {import('./api/computer.js').Computer} */
  const computer = { system, processes, openInFileManager: fileManager, openInEditor: editor, vscode, power };
  const groups = [
    fileAddresses({ computersOf, browse, languageServers }),
    vscodeAddresses({ computer, isFromPage: (request) => fromViewerPages(allowedOrigins, request, 'request') }),
    computerAddresses({ about, computer, browse, computersOf, state, origins: allowedOrigins }),
  ];
  /** The prompts sent under an id, so that one sent again — its reply lost on the way — is typed once. */
  /** @type {import('./told-once.js').ToldOnce<import('../public/model/composer.js').SendOutcome>} */
  const sentPrompts = createToldOnce(toldOnceKept);
  /** The changes of what the viewer keeps, told under an id as well. */
  /** @type {import('./told-once.js').ToldOnce<{ ok: boolean }>} */
  const changesMade = createToldOnce(toldOnceKept);
  // a prompt Claude Code wrote down with a piece gone: Claude stopped, the prompt held whole for a page (prompt-cuts.js)
  /** @type {PromptCuts} */
  const promptCuts = createCutWatch({
    written: (session, mark) => transcripts.of(session).promptsSince(mark),
    stop: (session) => composer.interrupt(session),
    // a watch keeps nothing running: the server closed, it goes with it
    wait: (ms) => delay(ms, undefined, { ref: false }),
    now: () => Date.now(),
    pollMs: cutPollMs,
    giveUpMs: cutWatchMs,
  });
  /** @type {Deps} */
  const deps = {
    ...state, index, allowedHosts, allowedOrigins, pollMs, composer, desks,
    codexInUse, page, feedEntries, transcripts, feeds,
    herdrView, terminals, usage, tabMemory, chatgptUsage, agyUsage, codexModels,
    agyModels, sessionStatus, isRunning, commands,
    sentPrompts, changesMade, promptCuts, computersOf,
    asked: addressBook(groups.map(({ get }) => get)),
    told: addressBook(groups.map(({ post }) => post)),
    sent: addressBook(groups.map(({ bytes }) => bytes)),
    any: addressBook(groups.map(({ any }) => any)),
    maxBytes: Object.assign({}, ...groups.map(({ maxBytes }) => maxBytes)),
  };
  const server = http.createServer((request, response) => {
    handle(deps, request, response).catch((error) => {
      console.error(`${request.method} ${request.url} failed`, error);
      if (!response.headersSent) response.writeHead(500).end();
      else response.end();
    });
  });
  const voice = connectVoice === undefined ? undefined : createVoiceGateway(connectVoice, state.meetings, id=>sessionFolder(deps,id));
  const sockets = addressBook(groups.map((group) => group.sockets));
  /** @param {http.IncomingMessage} request @param {import('node:stream').Duplex} socket @param {Buffer} head */
  const joinSocket = async (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const known = allowedHosts.has(request.headers.host ?? '') && fromViewerPages(allowedOrigins, request, 'socket') ? sockets(url.pathname) : undefined;
    return known === undefined ? refuseSocket(socket, '403 Forbidden') : known.answer({ url, rest: known.rest, request, socket, head });
  };
  server.on('upgrade', (request, socket, head) => {
    if (!request.url?.startsWith('/api/voice?')) {
      joinSocket(request, socket, head).catch(() => socket.destroy());
      return;
    }
    const id = new URL(request.url, 'http://localhost').searchParams.get('session');
    if (!voice || !id || !sessionIdPattern.test(id) || !allowedHosts.has(request.headers.host ?? '') || !fromViewerPages(allowedOrigins, request, 'socket')) {
      refuseSocket(socket, '403 Forbidden');
      return;
    }
    void herdrView.layout().then((layout) => {
      const live = placeOf(layout, { kind: 'session', id })?.tab.panes.some((pane) => pane.agent === 'codex' && pane.session === id);
      if (!live || closed) refuseSocket(socket, '404 Not Found');
      else voice.upgrade(request, socket, head, id);
    }).catch(() => socket.destroy());
  });
  await new Promise((done) => server.listen(port, host, () => done(undefined)));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error(`Unexpected server address ${String(address)}`);
  for (const name of ['127.0.0.1', 'localhost', '[::1]', host]) {
    allowedHosts.add(`${name}:${address.port}`);
    allowedOrigins.add(`http://${name}:${address.port}`);
  }
  for (const publicAddress of publicAddresses) {
    allowedHosts.add(publicAddress.host);
    allowedOrigins.add(publicAddress.origin);
  }
  return {
    port: address.port,
    close: () => {
      closed = true;
      clearTimeout(looking);
      voice?.close();
      server.closeAllConnections();
      server.close();
    },
  };
}

/**
 * @typedef {ReturnType<typeof import('./sessions.js').createSessionIndex>} SessionIndex — the agents' sessions (sessions.js)
 * @typedef {import('./transcripts.js').Transcripts} Transcripts
 * @typedef {ReturnType<typeof createCutWatch<import('./transcripts.js').Mark>>} PromptCuts
 *
 * What the handlers work with: what the server was given (startServer), and what it made as it started.
 * @typedef {object} Deps
 * @property {ViewerState['meetings']} meetings
 * @property {Pick<SessionIndex, 'list' | 'info' | 'changes' | 'codexUsage'>} index The handlers look no files up, so its
 *   lookup of them is left out. What is in a transcript, they ask of `transcripts`.
 * @property {ReadonlySet<string>} allowedHosts
 * @property {ReadonlySet<string>} allowedOrigins
 * @property {number} pollMs
 * @property {Composer} composer
 * @property {ViewerState['bookmarks']} bookmarks
 * @property {ViewerState['checks']} checks
 * @property {ViewerState['later']} later
 * @property {import('./desks.js').Desks} desks
 * @property {ViewerState['pins']} pins
 * @property {ViewerState['uploads']} uploads
 * @property {ViewerState['promptFiles']} promptFiles
 * @property {import('./page-files.js').PageFiles} page
 * @property {string} feedEntries
 * @property {Transcripts} transcripts
 * @property {ReturnType<typeof createFeedPages>} feeds
 * @property {HerdrView} herdrView
 * @property {Terminals} terminals
 * @property {ReadUsage} usage
 * @property {import('./tab-memory.js').ReadTabMemory} tabMemory
 * @property {ReadUsage} chatgptUsage
 * @property {ReadUsage} agyUsage
 * @property {ReadCodexModels} codexModels
 * @property {ReadAgyModels} agyModels
 * @property {ViewerState['phrases']} phrases
 * @property {ViewerState['agyCompact']} agyCompact
 * @property {ReadSessionStatus} sessionStatus
 * @property {IsRunning} isRunning
 * @property {SessionCommands} commands
 * @property {ReturnType<typeof computersByRequest>} computersOf The other computers whose files open here.
 * @property {ReturnType<typeof addressBook<(asked: import('./http.js').Asked) => Promise<void> | void>>} asked
 * @property {ReturnType<typeof addressBook<(told: import('./http.js').Told) => Promise<void> | void>>} told
 * @property {ReturnType<typeof addressBook<(asked: import('./http.js').Asked) => Promise<void> | void>>} sent
 * @property {ReturnType<typeof addressBook<(asked: import('./http.js').Asked) => Promise<void> | void>>} any
 * @property {Readonly<Record<string, number>>} maxBytes
 * @property {ViewerState['seen']} seen
 * @property {ViewerState['kept']} kept
 * @property {() => Promise<boolean>} codexInUse
 * @property {import('./told-once.js').ToldOnce<import('../public/model/composer.js').SendOutcome>} sentPrompts
 * @property {import('./told-once.js').ToldOnce<{ ok: boolean }>} changesMade
 * @property {PromptCuts} promptCuts
 *
 * @typedef {Pick<ReturnType<typeof import('./herdr-view.js').createHerdrView>, 'forkedFrom' | 'workspacesOf' | 'layout' | 'history' | 'carryOut'>} HerdrView
 * @typedef {Pick<ReturnType<typeof import('./terminal.js').createTerminals>, 'stream' | 'type'>} Terminals
 * @typedef {{ origin: string, host: string }} PublicAddress — where the page is opened from outside, behind a tunnel:
 *   origin https://viewer.example.com, host viewer.example.com
 */

/**
 * @param {Deps} deps
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
async function handle(deps, request, response) {
  if (!deps.allowedHosts.has(request.headers.host ?? '')) {
    return refuse(response, 403, 'Forbidden host');
  }
  // An open page compares this with the build it was loaded from and offers to reload after an update.
  response.setHeader('X-Viewer-Build', deps.page.build);
  const url = new URL(request.url ?? '/', 'http://localhost');
  const passed = deps.any(url.pathname);
  if (passed !== undefined) return passed.answer({ url, rest: passed.rest, request, response });
  if (request.method === 'POST') return handleWrite(deps, url, request, response);
  if (request.method !== 'GET') {
    response.writeHead(405).end();
    return;
  }
  return answerQuestion(deps, url, request, response);
}

/**
 * @param {Deps} deps
 * @param {URL} url — what is asked for
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
async function answerQuestion(deps, url, request, response) {
  const known = deps.asked(url.pathname);
  if (known !== undefined) return known.answer({ url, rest: known.rest, request, response });
  if (url.pathname.startsWith('/api/upload/')) return sendUpload(deps, decodeURIComponent(url.pathname.slice('/api/upload/'.length)), response);
  switch (url.pathname) {
    case '/api/live':
      return withSession(url, response, async (id) => sendJson(response, withHeldCut(await deps.composer.liveState(id), deps.promptCuts.held(id))));
    case '/api/sessions': {
      // ?since=<version from the last reply> — only what changed since; an empty version — everything, with a version.
      const since = url.searchParams.get('since');
      if (since === null) return sendJson(response, await deps.index.list());
      const version = Number(since);
      const observed = url.searchParams.get('observed');
      return sendJson(response, await deps.index.changes(since === '' || !Number.isFinite(version) ? undefined : version, observed === null ? undefined : observed));
    }
    // what the session's "/" offers: its agent's commands, the skills of the folder it started in — its project's, where
    // Claude Code finds them, though the session moved on with cd
    case '/api/commands':
      return withSession(url, response, async (id) => {
        const session = await deps.index.info(id);
        return sendJson(response, await deps.commands({ agent: session?.agent ?? 'claude', cwd: session?.startedIn }));
      });
    case '/api/branch':
      // The branch checked out in the session's or pane's folder now, for the header.
      return withFolder(deps, url, response, async (cwd) => sendJson(response, { branch: cwd === undefined ? undefined : await readBranch(cwd) }));
    case '/api/changes':
      // What the branch checked out in the session's or pane's folder changed since it was made: its commits and files,
      // what is not committed yet too; ?base= — a branch to compare with instead
      return withFolder(deps, url, response, async (cwd) => {
        const base = url.searchParams.get('base') || undefined;
        return sendJson(response, cwd === undefined ? { ok: false, error: 'not-a-repository' } : await branchChanges(cwd, { base }));
      });
    case '/api/changes/file':
      // One changed file's diff since the base the page was given
      return withFolder(deps, url, response, async (cwd) => {
        const file = changedFileOf(url);
        if (file === undefined) {
          return refuse(response, 400, 'Bad file or base');
        }
        return sendJson(response, cwd === undefined ? { ok: false, error: 'not-a-repository' } : await branchFileDiff(cwd, file));
      });
    // The page asks about herdr every few seconds: an unchanged reply goes without its body.
    case '/api/workspaces':
      return sendRevalidated(response, await deps.herdrView.workspacesOf(await deps.index.list()));
    case '/api/herdr':
      return sendRevalidated(response, await shownLayout(deps));
    // the answers seen on any device: the green lamps out on every one
    case '/api/seen':
      return sendRevalidated(response, await deps.seen.all());
    case '/api/kept':
      return sendRevalidated(response, await deps.kept.all());
    // Where sessions ran in herdr, closed ones included: the session list finds them by workspace and tab.
    case '/api/tasks':
      return withSession(url, response, async (id) => sendTasks(deps, id, response));
    case '/api/tasks/output':
      return withSession(url, response, async (id) => sendTaskOutput(deps, url, id, response));
    case '/api/usage':
      return sendJson(response, (await deps.usage()) ?? {});
    // Codex's, as its transcripts tell it, while it is in use: with nothing of Codex's open, the page shows Claude's alone
    // the open tabs summed up (public/model/open-tabs.js): how their sessions' last answers end, the memory they hold
    case '/api/tabs/endings':
      return sendJson(response, await tabEndings(deps));
    case '/api/tabs/memory':
      return sendJson(response, await deps.tabMemory(tabsOf(await deps.herdrView.layout()).map((tab) => ({ id: tab.id, panes: tab.panes.map((pane) => pane.id) }))));
    case '/api/usage/codex': {
      const readings = await Promise.all([deps.chatgptUsage(), (await deps.codexInUse()) ? deps.index.codexUsage() : undefined]);
      const latest = readings.filter((reading) => reading !== undefined).toSorted((one, other) => other.readAt - one.readAt)[0];
      return sendJson(response, latest ?? {});
    }
    // Antigravity CLI's, as its status line dropped it last
    case '/api/usage/agy':
      return sendJson(response, (await deps.agyUsage()) ?? {});
    case '/api/codex/models':
      return sendJson(response, { models: await deps.codexModels() });
    // Antigravity CLI's available models and their effort levels, for the session header's picker
    case '/api/agy/models':
      return sendJson(response, { models: await deps.agyModels() });
    // the commands and phrases sent from the page most, the most first (phrase-bar.js)
    case '/api/phrases':
      return sendJson(response, (await deps.phrases.top(10)).map(({ text, count }) => ({ text, count })));
    case '/api/history':
      return sendRevalidated(response, await deps.herdrView.history());
    case '/api/pane/stream':
      return streamPane(deps, url, request, response);
    case '/api/subagents':
      return withSession(url, response, async (id) => sendJson(response, await deps.transcripts.of(id).subagents()));
    case '/api/bookmarks':
      return withSession(url, response, async (id) => sendJson(response, await deps.bookmarks.list(id)));
    // the messages checked in the session's feed
    case '/api/checks':
      return withSession(url, response, async (id) => sendJson(response, await deps.checks.list(id)));
    // the prompts set aside for later in the session's box
    case '/api/later':
      return withSession(url, response, async (id) => sendJson(response, await deps.later.list(id)));
    // the notes of the session's desk (desks.js)
    case '/api/notes':
      return withSession(url, response, async (id) => sendJson(response, await deps.desks.notes(id)));
    // the files pinned beside a session: its desk's and its own
    case '/api/pins':
      return withSession(url, response, async (id) => sendJson(response, await sessionPins(deps, id)));
    // where an agy session compacts, kept for it: none — agy's own
    case '/api/agy-compact':
      return withSession(url, response, async (id) => sendJson(response, { compactAt: (await deps.agyCompact.get(id)) ?? null }));
    // the changes of the desk's notes, the latest first
    case '/api/notes/history':
      return withSession(url, response, async (id) => sendJson(response, await deps.desks.history(id)));
    // the session's desk, and the desks it can take up
    case '/api/desk':
      return withSession(url, response, async (id) => sendJson(response, await deskOf(deps, id)));
    case '/api/meeting-project':
      return withSession(url,response,async id=>{
        response.setHeader('Cache-Control','no-store');
        return sendJson(response, (await projectIdentity(await sessionFolder(deps,id))) ?? null);
      });
    case '/api/meetings':
      return withSession(url, response, async (id) => {
        response.setHeader('Cache-Control', 'no-store');
        const meeting = url.searchParams.get('meeting');
        if (meeting !== null && !sessionIdPattern.test(meeting)) return sendJson(response, [], 400);
        if (url.searchParams.get('journal') === '1') {
          const cursor = url.searchParams.get('after') ?? '0';
          const after = Number(cursor);
          if (!meeting || !/^\d+$/.test(cursor) || !Number.isSafeInteger(after)) return sendJson(response, [], 400);
          return sendJson(response, deps.meetings.events(id,meeting,after));
        }
        return sendJson(response, meeting ? deps.meetings.load(id,meeting) : deps.meetings.list(id));
      });
    case '/api/stream':
      return withSession(url, response, async (id) => stream(deps, url, id, request, response));
    case '/api/feeds':
      return feedsStream(deps, url, request, response);
    case '/api/image':
      return withSession(url, response, async (id) => sendImage(deps, url, id, response));
    case '/api/entry':
      return withSession(url, response, async (id) => sendEntry(deps, url, id, response));
    case '/api/snapshot':
      return withSession(url, response, async (id) => sendSnapshot(deps, url, id, response));
    case '/api/prompts':
      return withSession(url, response, async (id) => sendEarlierPrompts(deps, url, id, response));
    default:
      return deps.page.serve(url.pathname, response);
  }
}

/**
 * All the addresses of one kind, out of every group's.
 * @template Answer
 * @param {readonly (Readonly<Record<string, Answer>> | undefined)[]} tables
 * @returns {(pathname: string) => { answer: Answer, rest: string } | undefined} — none at an address that is no group's
 */
function addressBook(tables) {
  /** @type {Map<string, Answer>} */
  const whole = new Map();
  /** By what they start with. @type {Map<string, Answer>} */
  const starred = new Map();
  for (const [address, answer] of tables.flatMap((table) => Object.entries(table ?? {}))) {
    const [known, key] = address.endsWith('*') ? [starred, address.slice(0, -1)] : [whole, address];
    if (known.has(key)) throw new Error(`Two of the groups answer at ${address}`);
    known.set(key, answer);
  }
  return (pathname) => {
    const answer = whole.get(pathname);
    if (answer !== undefined) return { answer, rest: '' };
    for (const [start, under] of starred) if (pathname.startsWith(start)) return { answer: under, rest: pathname.slice(start.length) };
    return undefined;
  };
}

/**
 * Whether a request to VS Code comes from a page of the viewer — VS Code's own included — not from another site in the
 * browser: VS Code would read and write any file for it. A browser tells the site a request comes from (Sec-Fetch-Site:
 * a link followed, an address typed — "none") and the origin of what it sends; a program that is no browser tells
 * neither, and is no other site's page.
 * @param {ReadonlySet<string>} origins — those of the viewer's pages
 * @param {http.IncomingMessage} request
 * @param {'request' | 'socket'} kind — a WebSocket is sent by a page always, with its origin
 */
function fromViewerPages(origins, request, kind) {
  const site = request.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  const origin = request.headers.origin;
  if (origin === undefined) return kind === 'request';
  return origins.has(origin);
}

/**
 * Writes — text to a session's terminal, bookmark changes — come only from the viewer's own page: sessions run
 * with permission to execute commands. So the request is accepted only from that page:
 * Origin is our address, the body is JSON, and the X-Viewer header is present. A form or fetch from another
 * site cannot send such a request without a CORS preflight, and the server does not allow CORS.
 * @param {Deps} deps
 * @param {URL} url
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
async function handleWrite(deps, url, request, response) {
  // a file's bytes as they are: from the viewer's page alone, as its JSON is
  const sent = deps.sent(url.pathname);
  if (sent !== undefined) {
    const isFromPage = deps.allowedOrigins.has(request.headers.origin ?? '') && request.headers['x-viewer'] === '1';
    return isFromPage ? sent.answer({ url, rest: sent.rest, request, response }) : refuseStranger({ request, response });
  }
  if (url.pathname === '/api/upload') return receiveImageUpload(deps, url, request, response);
  const fromViewer =
    deps.allowedOrigins.has(request.headers.origin ?? '') &&
    (request.headers['content-type'] ?? '').startsWith('application/json') &&
    request.headers['x-viewer'] === '1';
  if (!fromViewer) {
    return refuse(response, 403, 'Forbidden: request did not come from the viewer page');
  }
  const limit = url.pathname === '/api/send' ? maxSendBytes : (deps.maxBytes[url.pathname] ?? maxBodyBytes);
  const bytes = await readBody(request, limit);
  if (bytes === undefined) {
    return refuse(response, 413, `Too long: the viewer takes ${limit / 1024} KB at once`);
  }
  const body = parseJson(bytes);
  const told = deps.told(url.pathname);
  if (told !== undefined) return told.answer({ url, rest: told.rest, request, response, body });
  if (url.pathname === '/api/seen') return markSeen(deps, body, response);
  if (url.pathname === '/api/kept') return markKept(deps, body, response);
  if (url.pathname === '/api/pane/input') return typeIntoPane(deps, body, response);
  if (url.pathname.startsWith(commandsAddress)) return carryOut(deps, url.pathname.slice(commandsAddress.length), body, response);
  if (url.pathname === '/api/feeds/watch') return watchFeed(deps, body, response);
  if (url.pathname === '/api/feeds/probe') return probeFeed(deps, body, response);
  if (url.pathname === '/api/feeds/unwatch') return unwatchFeed(deps, body, response);
  const sessionId = isRecord(body) && typeof body.session === 'string' && sessionIdPattern.test(body.session) ? body.session : undefined;
  if (sessionId === undefined) {
    return refuse(response, 400, 'Bad session id');
  }
  const write = () => writeOfSession(deps, sessionId, url, body, response);
  // a change of what the viewer keeps comes under an id of the page's: told again, its answer lost on the way, or come late,
  // after it was told again, it is not made again, for it would undo what was changed since
  const id = request.headers['x-viewer-change'];
  if (typeof id !== 'string') return write();
  let isMadeNow = false;
  const { ok } = await deps.changesMade.once(sessionId, id, async () => {
    isMadeNow = true;
    await write();
    return { ok: response.statusCode === 200 };
  });
  if (isMadeNow) return;
  if (!ok) return write();
  // made before: what is kept by now is its answer, as to the question at the same address
  url.searchParams.set('session', sessionId);
  return answerQuestion(deps, url, request, response);
}

/**
 * What a page tells of a session of its own accord: a prompt, a key, a change of what the viewer keeps of it.
 * @param {Deps} deps
 * @param {string} sessionId
 * @param {URL} url
 * @param {unknown} body
 * @param {http.ServerResponse} response
 */
async function writeOfSession(deps, sessionId, url, body, response) {
  switch (url.pathname) {
    case '/api/send': {
      const attached = parseImages(isRecord(body) ? body.images : undefined);
      if (!attached.ok) {
        return refuse(response, 400, attached.error);
      }
      const uploaded = parseUploadNames(isRecord(body) ? body.uploads : undefined);
      if (!uploaded.ok) return sendJson(response, { ok: false, error: 'bad-uploads', message: uploaded.error }, 400);
      if (uploaded.names.length + attached.images.length > maxUploads) {
        return sendJson(response, { ok: false, error: 'bad-uploads', message: `Attach at most ${maxUploads} images at a time.` }, 400);
      }
      const resolved = await deps.uploads.resolve(uploaded.names);
      if (!resolved.ok) return sendJson(response, { ok: false, error: 'missing-uploads', missing: resolved.missing }, 409);
      /** @returns {Promise<import('../public/model/composer.js').SendOutcome>} */
      const sending = async () => {
        // Claude Code and Codex open attached images by path; inline images stay only if the terminal took the prompt,
        // while pre-uploaded images stay on disk so a refused send can retry without re-uploading.
        const inlinePaths = await deps.uploads.save(attached.images);
        const paths = [...resolved.paths, ...inlinePaths];
        const typed = isRecord(body) && typeof body.text === 'string' ? body.text : '';
        const whole = withAttachedImages(typed, paths);
        // sent through a file — either asked for after a cut, or automatically for large image batches that would overflow
        // the terminal's 1 KB reads / scramble pasted image paths: the terminal gets only a short line to read it there
        const sendThroughFile = (isRecord(body) && body.throughFile === true) || needsPromptFileForImages(whole, paths.length);
        const prompt = sendThroughFile ? readPromptLine(await deps.promptFiles.save(whole), paths.length) : whole;
        // where Claude Code's transcript stood before the prompt went: what it writes down past it is read for the prompt
        const mark = await deps.transcripts.of(sessionId).end();
        // now: what waits in Claude Code's queue goes at once, the prompt with it — Ctrl+Enter on the page
        const outcome = isRecord(body) && body.now === true ? await deps.composer.sendNow(sessionId, prompt) : await deps.composer.send(sessionId, prompt);
        if (!outcome.ok) await deps.uploads.remove(inlinePaths);
        // a phrase the terminal took counts as sent once more — unless sent by a UI control (/model, /effort)
        else if (!isRecord(body) || body.phrase !== false) await deps.phrases.sent(typed, Date.now());
        if (outcome.ok && mark !== undefined) void deps.promptCuts.watch(sessionId, prompt, mark).catch((error) => console.error(`Watching session ${sessionId} for its prompt failed`, error));
        return outcome;
      };
      // a prompt sent again under the id it went by — its reply lost while the page was out of reach — is typed once
      const id = isRecord(body) ? text(body.id) : undefined;
      return sendJson(response, id === undefined ? await sending() : await deps.sentPrompts.once(sessionId, id, sending));
    }
    case '/api/interrupt':
      return stop(deps, sessionId, response);
    case '/api/input/clear':
      return sendJson(response, await deps.composer.clearInput(sessionId));
    // a Codex side conversation archived, as Codex archives it (composer.js: archiveSide)
    case '/api/side/archive':
      return sendJson(response, await deps.composer.archiveSide(sessionId));
    // what waits in the session's queue, taken out of its terminal for the page's box (composer.js: takeBackQueue)
    case '/api/queue/back':
      return sendJson(response, await deps.composer.takeBackQueue(sessionId, isRecord(body) ? text(body.shown) : undefined));
    // a page put the prompt Claude Code got cut short back into its box: no other page puts it there again
    case '/api/cut-taken':
      deps.promptCuts.take(sessionId);
      return sendJson(response, { ok: true });
    case '/api/rewind':
      return rewind(deps, sessionId, isRecord(body) ? body : {}, response);
    case '/api/dialog': {
      const steps = parseSteps(isRecord(body) ? body.steps : undefined);
      // what the page showed: the keys go only while the terminal shows the same
      const shown = isRecord(body) && typeof body.shown === 'string' ? body.shown : undefined;
      if (steps === undefined || shown === undefined) {
        return refuse(response, 400, 'Bad answer');
      }
      // the answer to /rewind, typed in the page's box, puts a message back: the page gets it whole, from the transcript
      const outcome = await deps.composer.answer(sessionId, steps, shown, async () => menuMessages(await conversationOf(deps, sessionId)));
      if (!outcome.ok) return sendJson(response, outcome);
      if (outcome.rewind !== undefined) await deps.transcripts.of(sessionId).noteRewind(outcome.rewind);
      return sendJson(response, { ok: true, prompt: outcome.prompt });
    }
    // a file pinned beside the session, or unpinned: to its project folder, or to it alone
    case '/api/pins': {
      const scope = isRecord(body) && (body.scope === 'folder' || body.scope === 'session') ? body.scope : undefined;
      const change = parsePinChange(isRecord(body) ? body.change : undefined);
      if (scope === undefined || change === undefined) {
        return refuse(response, 400, 'Bad change of the pinned files');
      }
      // a file or folder pinned is one there — a path typed by hand may name none — and pinned as what it is
      const found = change.action === 'add' ? await pinnable(deps, response.req, change.pin.path) : undefined;
      if (found?.ok === false) return sendJson(response, { ok: false, error: found.error }, pinRefusalStatus[found.error]);
      const made = change.action === 'add' && found?.ok === true ? { ...change, pin: pinAsFound(change.pin, found.kind) } : change;
      if (scope === 'session') {
        await deps.pins.change(sessionId, made);
        return sendJson(response, await sessionPins(deps, sessionId));
      }
      if ((await deps.desks.changePins(sessionId, made)) === undefined) {
        return refuse(response, 404, 'No folder known for the session to keep its desk in');
      }
      return sendJson(response, await sessionPins(deps, sessionId));
    }
    case '/api/btw':
      // resume: asked again, the page's request for it lost — its answer, not the question asked anew
      return askAside(deps, sessionId, isRecord(body) && typeof body.question === 'string' ? body.question : '', isRecord(body) && body.resume === true ? 'resume' : 'ask', response);
    case '/api/bookmarks': {
      const change = parseBookmarkChange(isRecord(body) ? body.change : undefined);
      if (change === undefined) {
        return refuse(response, 400, 'Bad bookmark change');
      }
      return sendJson(response, await deps.bookmarks.change(sessionId, change));
    }
    case '/api/checks': {
      const change = parseCheckChange(isRecord(body) ? body.change : undefined);
      if (change === undefined) {
        return refuse(response, 400, 'Bad check change');
      }
      return sendJson(response, await deps.checks.change(sessionId, change));
    }
    case '/api/later': {
      const change = parseLaterChange(isRecord(body) ? body.change : undefined);
      if (change === undefined) {
        return refuse(response, 400, 'Bad change of the prompts set aside');
      }
      return sendJson(response, await deps.later.change(sessionId, change));
    }
    case '/api/notes': {
      const change = parseNoteChange(isRecord(body) ? body.change : undefined);
      if (change === undefined) {
        return refuse(response, 400, 'Bad change of the notes');
      }
      const notes = await deps.desks.changeNotes(sessionId, change);
      if (notes === undefined) {
        return refuse(response, 404, 'No folder known for the session to keep its desk in');
      }
      return sendJson(response, notes);
    }
    // a note of the session's desk put on another desk: the notes left
    case '/api/notes/move': {
      const id = isRecord(body) ? text(body.id) : undefined;
      const to = isRecord(body) ? text(body.to) : undefined;
      const left = id === undefined || to === undefined ? undefined : await deps.desks.moveNote(sessionId, id, to);
      if (left === undefined) {
        return refuse(response, 404, 'No such note on the session\'s desk, or no such desk to put it on');
      }
      return sendJson(response, left);
    }
    // the session's desk: another taken up, one made anew, or this one put in another folder
    case '/api/desk':
      return changeDesk(deps, sessionId, body, response);
    default:
      refuse(response, 404, 'Not found');
  }
}

/**
 * What is at a path to pin: on this computer, or on the other one it is on.
 * @param {Deps} deps
 * @param {http.IncomingMessage} request
 * @param {string} path
 */
async function pinnable(deps, request, path) {
  const there = deps.computersOf(request).holding([path]);
  return there === undefined ? pinnableAt(path, homedir()) : pinnableThere(there, path);
}

/** @type {Readonly<Record<'not-absolute' | 'not-found' | 'computer-away', number>>} */
const pinRefusalStatus = { 'not-absolute': 400, 'not-found': 404, 'computer-away': 502 };

/**
 * A side question, as /btw in the session's terminal. Claude may think for minutes — longer than a proxy in front of
 * the viewer waits for a reply that has not started (Cloudflare gives up after 100 s) — so the reply starts at once
 * and gets a space every few seconds until the answer comes: JSON allows spaces before the value.
 * @param {Deps} deps
 * @param {string} sessionId
 * @param {string} question
 * @param {'ask' | 'resume'} how — resume: the question asked before, its answer read
 * @param {http.ServerResponse} response
 */
async function askAside(deps, sessionId, question, how, response) {
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  const keepAlive = setInterval(() => response.write(' '), keepAliveMs);
  try {
    response.end(JSON.stringify(await (how === 'resume' ? deps.composer.resumeBtw(sessionId, question) : deps.composer.btw(sessionId, question))));
  } finally {
    clearInterval(keepAlive);
  }
}

const keepAliveMs = 15_000;

/**
 * A command of herdr's asked for by the page (public/model/herdr-commands.js), carried out by the viewer's view of herdr.
 * @param {Deps} deps
 * @param {string} name
 * @param {unknown} body — what goes with it
 * @param {http.ServerResponse} response
 */
async function carryOut(deps, name, body, response) {
  const asked = readCommand(name, body);
  if (asked === undefined) return refuse(response, 404, 'Not found');
  if ('refusal' in asked) return refuse(response, 400, asked.refusal);
  return sendJson(response, await deps.herdrView.carryOut(asked.name, asked.parts));
}

/**
 * Keys from the page's terminal, typed into a herdr pane.
 * @param {Deps} deps
 * @param {unknown} body — { pane, data }
 * @param {http.ServerResponse} response
 */
async function typeIntoPane(deps, body, response) {
  const pane = isRecord(body) && typeof body.pane === 'string' && paneIdPattern.test(body.pane) ? body.pane : undefined;
  if (pane === undefined || !isRecord(body) || typeof body.data !== 'string') {
    return refuse(response, 400, 'Bad pane input');
  }
  return sendJson(response, await deps.terminals.type(pane, body.data));
}

/** @type {readonly import('./rewind.js').RewindAction[]} */
const rewindActions = ['both', 'conversation', 'code', 'summarize-from', 'summarize-up-to'];

/**
 * Rewind to before a message, as /rewind in the terminal does. After the conversation is rewound the feed hides the
 * rewound messages at once: the transcript shows the fork only when the next prompt arrives.
 * @param {Deps} deps
 * @param {string} sessionId
 * @param {Record<string, unknown>} body — { prompt: the message's uuid, action }
 * @param {http.ServerResponse} response
 */
async function rewind(deps, sessionId, body, response) {
  const action = rewindActions.find((known) => known === body.action);
  if (action === undefined || typeof body.prompt !== 'string') {
    return refuse(response, 400, 'Bad rewind request');
  }
  // the message is looked up before the terminal is rewound: a prompt sent meanwhile comes after the rewind
  const target = rewindTarget(await conversationOf(deps, sessionId), body.prompt);
  // A message sent while Claude was working joined that turn: the menu does not list it.
  if (target === undefined) return sendJson(response, { ok: false, error: 'not-listed' }, 404);
  const { stepsUp, prompt, sentAt } = target;
  const reply = await deps.composer.rewind(sessionId, { stepsUp, prompt, sentAt, action });
  if (reply.ok && (action === 'both' || action === 'conversation')) await deps.transcripts.of(sessionId).noteRewind(target.rewind);
  return sendJson(response, reply.ok ? { ok: true, ...(reply.restoredPrompt ? { prompt } : {}) } : reply);
}

/**
 * Stop the current turn, as Esc in the terminal does. A prompt Claude had not started on goes back to the page's box;
 * if it reached the transcript anyway, the feed hides it at once, as the terminal does. agy puts nothing back into its
 * box: the prompt it had done nothing for yet goes back to the page's box from its conversation — and stays in the feed,
 * as agy's terminal shows it, marked interrupted.
 * @param {Deps} deps
 * @param {string} sessionId
 * @param {http.ServerResponse} response
 */
async function stop(deps, sessionId, response) {
  const reply = await deps.composer.interrupt(sessionId);
  if (!reply.ok) return sendJson(response, reply);
  if (reply.prompt === undefined) return sendJson(response, { ...reply, prompt: await agyPromptBack(deps, sessionId) });
  const stopped = stoppedPrompt((await conversationOf(deps, sessionId)).entries, reply.prompt);
  // the stopped prompt is the latest there is
  if (stopped !== undefined) await deps.transcripts.of(sessionId).noteRewind({ rewoundFrom: stopped, lastPrompt: stopped });
  return sendJson(response, reply);
}

/**
 * The prompt agy had done nothing for yet when stopped, from its conversation; none for another agent's session.
 * @param {Deps} deps
 * @param {string} sessionId
 * @returns {Promise<string | undefined>}
 */
async function agyPromptBack(deps, sessionId) {
  if ((await deps.index.info(sessionId))?.agent !== 'agy') return undefined;
  return unansweredPrompt((await conversationOf(deps, sessionId)).entries)?.text;
}

/**
 * Gives a session's conversation as its feed shows it. A session without a transcript has no entries.
 * @param {Deps} deps
 * @param {string} sessionId
 * @returns {Promise<import('./branch.js').Recorded>}
 */
async function conversationOf(deps, sessionId) {
  return (await deps.transcripts.of(sessionId).read()) ?? { entries: [], rewoundFrom: undefined };
}

/**
 * ?tail=<n> — the stream starts with the latest n entries.
 * @param {URL} url
 * @returns {number | undefined}
 */
function tailOf(url) {
  const tail = Number(url.searchParams.get('tail'));
  return Number.isInteger(tail) && tail > 0 ? tail : undefined;
}

/** A body larger than this is not a prompt but something else. */
const maxBodyBytes = 256 * 1024;
/** A prompt with attached images: the page shrinks photos before sending, this leaves room for several. */
const maxSendBytes = 48 * 1024 * 1024;

/**
 * The last folder recorded by the session, or its live terminal's before the first message.
 * @param {Deps} deps
 * @param {string} id
 * @returns {Promise<string | undefined>}
 */
async function sessionFolder(deps, id) {
  const cwd = (await deps.index.info(id))?.cwd;
  return cwd === undefined ? runningSessionFolder(await deps.herdrView.layout(), id) : cwd;
}

/** @type {ReadonlySet<string>} */
const changeStatuses = new Set(['modified', 'added', 'deleted', 'renamed', 'copied', 'type-changed', 'untracked']);

/**
 * The changed file a diff is asked for: ?base= a commit, ?path=, ?old= for a renamed one, ?status=.
 * @param {URL} url
 * @returns {{ base: string, path: string, oldPath: string | undefined, status: import('../public/model/branch-changes.js').ChangeStatus } | undefined}
 */
function changedFileOf(url) {
  const base = url.searchParams.get('base') ?? '';
  const path = url.searchParams.get('path') ?? '';
  const status = url.searchParams.get('status') ?? '';
  if (!isCommit(base) || path === '' || !isChangeStatus(status)) return undefined;
  return { base, path, oldPath: url.searchParams.get('old') || undefined, status };
}

/**
 * @param {string} value
 * @returns {value is import('../public/model/branch-changes.js').ChangeStatus}
 */
function isChangeStatus(value) {
  return changeStatuses.has(value);
}

/**
 * The files pinned beside a session: its desk's, and its own.
 * @param {Deps} deps
 * @param {string} sessionId
 * @returns {Promise<import('../public/model/pins.js').SessionPins>}
 */
async function sessionPins(deps, sessionId) {
  return { folder: await deps.desks.pins(sessionId), session: await deps.pins.list(sessionId) };
}

/**
 * The session's desk — null for none yet — and the desks it can take up.
 * @param {Deps} deps
 * @param {string} sessionId
 */
async function deskOf(deps, sessionId) {
  const { current, offered } = await deps.desks.state(sessionId);
  return { current: current === undefined ? null : current, offered };
}

/**
 * Another desk taken up by the session — choose, its file's path — one made anew in the folder the session started in —
 * create, its name — or the session's desk put in another folder — move, the folder, which is there: the session's desk
 * and those it can take up after it, or why not.
 * @param {Deps} deps
 * @param {string} sessionId
 * @param {unknown} body
 * @param {http.ServerResponse} response
 */
async function changeDesk(deps, sessionId, body, response) {
  const action = isRecord(body) ? body.action : undefined;
  /** @param {string} name */
  const field = (name) => (isRecord(body) ? text(body[name])?.trim() : undefined);
  const path = field('path');
  const name = field('name');
  const folder = field('folder');
  if (action === 'choose' && path !== undefined && path !== '') {
    if ((await deps.desks.choose(sessionId, path)) === undefined) return sendJson(response, { ok: false, error: 'no-desk' }, 404);
  } else if (action === 'create' && name !== undefined && name !== '') {
    if ((await deps.desks.create(sessionId, name)) === undefined) return sendJson(response, { ok: false, error: 'no-folder' }, 404);
  } else if (action === 'move' && folder !== undefined && folder !== '') {
    const there = await folderAt(folder, homedir());
    if (!there.ok) return sendJson(response, { ok: false, error: there.error }, 404);
    const moved = await deps.desks.move(sessionId, there.path);
    if (!moved.ok) return sendJson(response, moved, moved.error === 'exists' ? 409 : 404);
  } else {
    return refuse(response, 400, 'Bad change of the desk');
  }
  return sendJson(response, { ok: true, ...(await deskOf(deps, sessionId)) });
}

/**
 * The folder of the session or herdr pane a request asks about: ?pane= for a terminal's header, ?session= for a
 * session's — 400 for an id that is neither.
 * @param {Deps} deps
 * @param {URL} url
 * @param {http.ServerResponse} response
 * @param {(cwd: string | undefined) => Promise<void>} next
 */
async function withFolder(deps, url, response, next) {
  if (url.searchParams.has('pane')) {
    const pane = url.searchParams.get('pane') ?? '';
    if (!paneIdPattern.test(pane)) {
      return refuse(response, 400, 'Bad pane id');
    }
    const cwd = placeOf(await deps.herdrView.layout(), { kind: 'pane', id: pane })?.tab.folder;
    await next(cwd);
    return;
  }
  await withSession(url, response, async (id) => next(await sessionFolder(deps, id)));
}

/**
 * @param {URL} url
 * @param {http.ServerResponse} response
 * @param {(id: string) => Promise<void>} next
 */
async function withSession(url, response, next) {
  const id = url.searchParams.get('session') ?? '';
  if (!sessionIdPattern.test(id)) {
    return refuse(response, 400, 'Bad session id');
  }
  await next(id);
}

/**
 * @param {Deps} deps
 * @param {URL} url
 * @param {string} id
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
async function stream(deps, url, id, request, response) {
  const agentId = url.searchParams.get('agent');
  if (agentId !== null && !agentIdPattern.test(agentId)) {
    return refuse(response, 400, 'Bad agent id');
  }
  const events = eventStream(request, response);
  await streamTranscript({ ...feedOf(deps, { id, agentId, tail: tailOf(url), from: fromOf(url.searchParams.get('from')) }), send: events.send, signal: events.signal });
  events.end();
}

/** A page's name for itself, or for a feed it follows: short, letters and digits. */
const feedNamePattern = /^[\w-]{1,64}$/;

/**
 * @param {unknown} name
 * @returns {string | undefined}
 */
function feedNameOf(name) {
  return typeof name === 'string' && feedNamePattern.test(name) ? name : undefined;
}

/**
 * A page's stream of the feeds it follows (feeds.js), open until the page closes it: the feeds go over it as the page
 * asks for them.
 * @param {Deps} deps
 * @param {URL} url — ?page=<the page's name for itself>
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
async function feedsStream(deps, url, request, response) {
  const page = feedNameOf(url.searchParams.get('page'));
  if (page === undefined) {
    return refuse(response, 400, 'Bad page');
  }
  const events = eventStream(request, response);
  deps.feeds.open(page, events);
  if (!events.signal.aborted) await new Promise((resolve) => events.signal.addEventListener('abort', resolve, { once: true }));
  events.end();
}

/**
 * A feed the page asks for over its stream: a session's transcript as /api/stream sends it, its events marked with the
 * page's name for it.
 * @param {Deps} deps
 * @param {unknown} body — { page, feed, session, agent?, tail?, from? }
 * @param {http.ServerResponse} response
 */
async function watchFeed(deps, body, response) {
  const asked = isRecord(body) ? body : {};
  const page = feedNameOf(asked.page);
  const feed = feedNameOf(asked.feed);
  const id = typeof asked.session === 'string' && sessionIdPattern.test(asked.session) ? asked.session : undefined;
  const agentId = asked.agent === undefined ? null : typeof asked.agent === 'string' && agentIdPattern.test(asked.agent) ? asked.agent : undefined;
  const tail = asked.tail === undefined ? undefined : Number.isSafeInteger(asked.tail) && Number(asked.tail) > 0 ? Number(asked.tail) : null;
  if (page === undefined || feed === undefined || id === undefined || agentId === undefined || tail === null || (asked.from !== undefined && fromOf(typeof asked.from === 'string' ? asked.from : undefined) === undefined)) {
    return refuse(response, 400, 'Bad feed');
  }
  const following = deps.feeds.watch(page, feed);
  if (following === undefined) return sendJson(response, { ok: false, error: 'no-stream' }, 404);
  const from = typeof asked.from === 'string' ? asked.from : undefined;
  streamTranscript({ ...feedOf(deps, { id, agentId, tail, from }), send: following.send, signal: following.signal })
    .catch((error) => console.error(`The feed of session ${id} for page ${page} failed`, error))
    .finally(following.done);
  return sendJson(response, { ok: true });
}

/** @param {Deps} deps @param {unknown} body @param {http.ServerResponse} response */
function probeFeed(deps, body, response) {
  const page = isRecord(body) ? feedNameOf(body.page) : undefined;
  const feed = isRecord(body) ? feedNameOf(body.feed) : undefined;
  const check = isRecord(body) ? feedNameOf(body.check) : undefined;
  if (page === undefined || feed === undefined || check === undefined) {
    return refuse(response, 400, 'Bad feed check');
  }
  const ok = deps.feeds.probe(page, feed, check);
  return sendJson(response, { ok }, ok ? 200 : 404);
}

/**
 * A feed the page lets go of.
 * @param {Deps} deps
 * @param {unknown} body — { page, feed }
 * @param {http.ServerResponse} response
 */
async function unwatchFeed(deps, body, response) {
  const page = isRecord(body) ? feedNameOf(body.page) : undefined;
  const feed = isRecord(body) ? feedNameOf(body.feed) : undefined;
  if (page === undefined || feed === undefined) {
    return refuse(response, 400, 'Bad feed');
  }
  deps.feeds.unwatch(page, feed);
  return sendJson(response, { ok: true });
}

/**
 * How a session's feed is read for a page — the main conversation's, or a subagent's — but where it goes.
 * @param {Deps} deps
 * @param {{ id: string, agentId: string | null, tail: number | undefined, from: string | undefined }} asked — tail: how
 *   many of the latest entries it opens with, none — all; from: the token of the copy the page goes on from
 */
function feedOf(deps, { id, agentId, tail, from }) {
  return {
    transcript: transcriptOf(deps, id, agentId),
    running: agentId === null ? () => deps.isRunning(id) : async () => false,
    sessionStatus: agentId === null ? () => deps.sessionStatus(id) : async () => undefined,
    imageLink: imageLinks(id, agentId),
    pollMs: deps.pollMs,
    tail,
    version: deps.feedEntries,
    from,
  };
}

/**
 * Gives the transcript that a request asks about: the session's, or a subagent's.
 * @param {Deps} deps
 * @param {string} id
 * @param {string | null} agentId
 */
function transcriptOf(deps, id, agentId) {
  return agentId === null ? deps.transcripts.of(id) : deps.transcripts.ofSubagent(id, agentId);
}

/** A token is short: one longer is none of the viewer's. */
const maxTokenChars = 400;

/**
 * The token of the copy a page goes on from, as it asks; none for one it does not have — or one too long to be a token.
 * @param {string | null | undefined} asked
 * @returns {string | undefined}
 */
function fromOf(asked) {
  return typeof asked === 'string' && asked !== '' && asked.length <= maxTokenChars ? asked : undefined;
}

/**
 * A herdr pane's screen for the page's terminal, as it changes, until the pane is gone or the page closes the stream.
 * @param {Deps} deps
 * @param {URL} url
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
async function streamPane(deps, url, request, response) {
  const pane = url.searchParams.get('pane');
  if (pane === null || !paneIdPattern.test(pane)) {
    return refuse(response, 400, 'Bad pane id');
  }
  const events = eventStream(request, response);
  await deps.terminals.stream(pane, events.send, events.signal);
  events.end();
}

/**
 * An image attached to a prompt from the page.
 * @param {Deps} deps
 * @param {string} name
 * @param {http.ServerResponse} response
 */
async function sendUpload(deps, name, response) {
  const image = await deps.uploads.read(name);
  if (image === undefined) {
    return refuse(response, 404, 'Not found');
  }
  return sendPicture(response, image, { cacheControl: 'private, max-age=86400' });
}

/**
 * An image of a transcript entry, whose link the stream sent instead of its bytes.
 * @param {Deps} deps
 * @param {URL} url
 * @param {string} id
 * @param {http.ServerResponse} response
 */
async function sendImage(deps, url, id, response) {
  const agentId = url.searchParams.get('agent');
  const at = Number(url.searchParams.get('at'));
  const n = Number(url.searchParams.get('n'));
  const valid = (agentId === null || agentIdPattern.test(agentId)) && Number.isSafeInteger(at) && at >= 0 && Number.isSafeInteger(n) && n >= 0;
  if (!valid) {
    return refuse(response, 400, 'Bad image link');
  }
  const outcome = await transcriptOf(deps, id, agentId).imageAt({ at, n });
  if (!outcome.ok) {
    response.writeHead(imageRefusalStatus[outcome.error]).end();
    return;
  }
  // A transcript line never changes once written, so the browser may keep the image.
  return sendPicture(response, outcome, { cacheControl: 'private, max-age=86400' });
}

/** @type {Readonly<Record<'not-found' | 'not-raster', number>>} */
const imageRefusalStatus = { 'not-found': 404, 'not-raster': 415 };

/**
 * An entry whole — with the tool output the stream left out of it (lite.js): the page asks for it when the row opens.
 * ?at= — where its line starts, as the stream gave it; an offset inside a line finds nothing.
 * @param {Deps} deps
 * @param {URL} url
 * @param {string} id
 * @param {http.ServerResponse} response
 */
async function sendEntry(deps, url, id, response) {
  const agentId = url.searchParams.get('agent');
  const at = Number(url.searchParams.get('at'));
  if ((agentId !== null && !agentIdPattern.test(agentId)) || !Number.isSafeInteger(at) || at < 0) {
    return refuse(response, 400, 'Bad entry link');
  }
  const entry = await transcriptOf(deps, id, agentId).entryAt(at);
  if (entry === undefined) {
    return refuse(response, 404, 'Not found');
  }
  return sendJson(response, withImageLinks(entry, imageLinks(id, agentId)));
}

/**
 * The opening part of a session at once, as its stream would start: the page keeps it to read offline.
 * ?tail=<n> — the latest n entries.
 * @param {Deps} deps
 * @param {URL} url
 * @param {string} id
 * @param {http.ServerResponse} response
 */
async function sendSnapshot(deps, url, id, response) {
  const conversation = await deps.transcripts.of(id).read();
  if (conversation === undefined) {
    return refuse(response, 404, 'Not found');
  }
  const { earlier, entries } = openingPart(conversation, tailOf(url));
  return sendJson(response, { earlier, entries: entries.map((entry) => withImageLinks(entry, imageLinks(id, null))) });
}

/**
 * The prompts of the earlier entries a session's feed opened without — `first`, as many as the stream counted them: its
 * outline lists them over those of the entries loaded, a click on one loading the feed back to it.
 * @param {Deps} deps
 * @param {URL} url
 * @param {string} id
 * @param {http.ServerResponse} response
 */
async function sendEarlierPrompts(deps, url, id, response) {
  const first = Number(url.searchParams.get('first'));
  if (!Number.isSafeInteger(first) || first < 0) {
    return refuse(response, 400, 'Bad count of earlier entries');
  }
  const conversation = await deps.transcripts.of(id).read();
  if (conversation === undefined) {
    return refuse(response, 404, 'Not found');
  }
  return sendJson(response, { prompts: earlierPrompts(conversation, first) });
}

/**
 * herdr's layout as the page shows it: an agent at rest whose subagents work on — it ended a turn told one's report,
 * waiting for the others — shown at work, its lamp not lit green, no chime (subagent-turns.js).
 * @param {Deps} deps
 * @returns {Promise<import('../public/model/herdr.js').HerdrLayout>}
 */
async function shownLayout(deps) {
  const layout = await deps.herdrView.layout();
  const resting = tabsOf(layout).flatMap((tab) => tab.panes).filter(({ status }) => status === 'done' || status === 'idle');
  const now = Date.now();
  /** @type {Set<string>} */
  const working = new Set();
  await Promise.all(sessionsIn(resting).map(async (session) => {
    if (await subagentsWorkOn(deps.transcripts, session, now)) working.add(session);
  }));
  return working.size === 0 ? layout : withSubagentsAtWork(layout, working);
}

/** @param {import('../public/model/herdr.js').HerdrLayout} layout */
function tabsOf(layout) {
  return layout.workspaces.flatMap((workspace) => workspace.tabs);
}

/**
 * Lists the sessions that are open in these panes, each once.
 * @param {readonly import('../public/model/herdr.js').HerdrPane[]} panes
 */
function sessionsIn(panes) {
  return [...new Set(panes.map((pane) => pane.session).filter((session) => session !== undefined))];
}

/**
 * How the last answer of each session open in a herdr tab ends: a session with none, or answered since, left out.
 * @param {Deps} deps
 * @returns {Promise<Record<string, import('../public/model/open-tabs.js').Ending>>}
 */
async function tabEndings(deps) {
  const open = sessionsIn(tabsOf(await deps.herdrView.layout()).flatMap((tab) => tab.panes));
  /** @type {Record<string, import('../public/model/open-tabs.js').Ending>} */
  const endings = {};
  await Promise.all(open.map(async (session) => {
    const answer = await deps.transcripts.of(session).lastAnswer();
    if (answer !== undefined) endings[session] = endingOf(answer);
  }));
  return endings;
}

/**
 * The work the session started in the background: subagents and commands.
 * @param {Deps} deps
 * @param {string} id
 * @param {http.ServerResponse} response
 */
async function sendTasks(deps, id, response) {
  const tasks = await deps.transcripts.of(id).tasks();
  // asked every few seconds while one runs, a long session's hundred and more: the same list again is a 304
  return sendRevalidated(response, await seenTasks(tasks, await deps.isRunning(id), (subagent) => deps.transcripts.ofSubagent(id, subagent).writtenAt()));
}

/**
 * The session's live state, with the prompt Claude Code got cut short — held whole — for the page to put back.
 * @param {import('./composer.js').LiveState} live
 * @param {import('./prompt-cuts.js').HeldCut | undefined} held
 */
function withHeldCut(live, held) {
  return held === undefined ? live : { ...live, cut: { text: held.text, lost: held.cut.lost, after: held.cut.after } };
}

/**
 * The output of a command the session runs in the background: ?task=<the call's id>, &from=<byte> to read on.
 * Only a command of this session is read, from the file Claude Code named for it.
 * @param {Deps} deps
 * @param {URL} url
 * @param {string} id
 * @param {http.ServerResponse} response
 */
async function sendTaskOutput(deps, url, id, response) {
  const tasks = await deps.transcripts.of(id).tasks();
  const task = tasks.find((one) => one.id === url.searchParams.get('task'));
  if (task?.output === undefined) {
    return refuse(response, 404, 'Not found');
  }
  const from = Number(url.searchParams.get('from') ?? Number.NaN);
  const output = await readTaskOutput(task.output, Number.isInteger(from) && from >= 0 ? from : undefined);
  return sendJson(response, output ?? { missing: true });
}

/**
 * An attached image uploaded ahead of /api/send — either whole (for small files) or as sequential byte chunks
 * (?id=...&offset=...&total=...) so large uploads never hog a slow tunnel and can resume at the chunk level.
 * @param {Deps} deps
 * @param {URL} url
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
async function receiveImageUpload(deps, url, request, response) {
  const fromViewer = deps.allowedOrigins.has(request.headers.origin ?? '') && request.headers['x-viewer'] === '1';
  if (!fromViewer) {
    request.resume();
    return refuse(response, 403, 'Forbidden: request did not come from the viewer page');
  }
  const mediaType = parseImageType(request.headers['content-type']);
  if (mediaType === undefined) {
    request.resume();
    return sendJson(response, { ok: false, error: 'Only PNG, JPEG, GIF and WebP images can be attached.' }, 400);
  }
  const parsed = parseUploadChunk(url.searchParams);
  if (parsed.kind === 'invalid') {
    request.resume();
    return sendJson(response, { ok: false, error: parsed.error }, 400);
  }
  if (parsed.kind === 'too-large') {
    request.resume();
    return sendJson(response, { ok: false, error: parsed.error }, 413);
  }
  const bodyLimit = parsed.kind === 'chunk' ? maxChunkBytes : maxUploadImageBytes;
  const tooLargeMessage = parsed.kind === 'chunk'
    ? `An upload chunk must be under ${maxChunkBytes / 1024} KB.`
    : `An attached image must be under ${maxUploadImageBytes / 1024 / 1024} MB.`;
  if (Number(request.headers['content-length'] ?? 0) > bodyLimit) {
    request.resume();
    return sendJson(response, { ok: false, error: tooLargeMessage }, 413);
  }
  const bytes = await readBody(request, bodyLimit);
  if (!request.complete) return;
  if (bytes === undefined) {
    return sendJson(response, { ok: false, error: tooLargeMessage }, 413);
  }
  if (bytes.length === 0) {
    return sendJson(response, { ok: false, error: 'An attached image must not be empty.' }, 400);
  }
  if (parsed.kind === 'whole') {
    const { name } = await deps.uploads.saveOne({ mediaType, bytes });
    return sendJson(response, { ok: true, name });
  }
  if (parsed.offset + bytes.length > parsed.total) {
    return sendJson(response, { ok: false, error: 'Upload chunk exceeds the declared image size.' }, 400);
  }
  const outcome = await deps.uploads.appendChunk({ id: parsed.id, mediaType, offset: parsed.offset, total: parsed.total, bytes });
  if (!outcome.ok) return sendJson(response, outcome, 409);
  return sendJson(response, outcome);
}

/**
 * An answer seen in a page, kept for every device.
 * @param {Deps} deps
 * @param {unknown} body — { pane, count }: herdr's pane, its count of changes when its answer was seen
 * @param {http.ServerResponse} response
 */
async function markSeen(deps, body, response) {
  const pane = isRecord(body) ? text(body.pane) : undefined;
  const count = isRecord(body) && typeof body.count === 'number' && Number.isSafeInteger(body.count) ? body.count : undefined;
  if (pane === undefined || pane.length > 100 || count === undefined) {
    return refuse(response, 400, 'Bad answer seen');
  }
  await deps.seen.set(pane, count);
  return sendJson(response, { ok: true });
}

/**
 * An agent kept lit to come back to — or its mark taken off — in a page, kept for every device.
 * @param {Deps} deps
 * @param {unknown} body — { pane, count }: herdr's pane, its count of changes when it was marked; null: the mark taken off
 * @param {http.ServerResponse} response
 */
async function markKept(deps, body, response) {
  const pane = isRecord(body) ? text(body.pane) : undefined;
  const count = isRecord(body) && typeof body.count === 'number' && Number.isSafeInteger(body.count) ? body.count : undefined;
  if (pane === undefined || pane.length > 100 || (count === undefined && !(isRecord(body) && body.count === null))) {
    return refuse(response, 400, 'Bad mark to keep lit');
  }
  await deps.kept.set(pane, count);
  return sendJson(response, { ok: true });
}

