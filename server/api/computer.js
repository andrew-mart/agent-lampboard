// @ts-check
// The viewer itself and the computer it runs on: what the viewer has for a page, how busy the computer is, a file or folder
// opened there before its user, the computer put to sleep.
import { randomUUID } from 'node:crypto';
import { sep } from 'node:path';
import { isRecord, text } from '../../public/model/narrow.js';
import { kindAt } from '../files.js';
import { fieldsOf, refuse, sendJson } from '../http.js';
import { vscodeFolderOf } from '../vscode.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 * @typedef {import('../http.js').Told} Told
 *
 * What the computer the viewer runs on has for a page.
 * @typedef {object} Computer
 * @property {{ read: () => Promise<import('../system-usage.js').SystemUsage> }} system How busy it is.
 * @property {{ read: (by: import('../processes.js').Resource) => Promise<import('../processes.js').ProcessUse[]> }} processes
 * @property {(target: import('../file-manager.js').FileManagerTarget) => Promise<boolean>} openInFileManager It tells whether
 *   the file manager started.
 * @property {import('../editor.js').OpenEditor | undefined} openInEditor
 * @property {import('../vscode.js').VsCode | undefined} vscode
 * @property {Power | undefined} power
 *
 * What puts the computer to sleep or hibernates it. Only a launcher of the host's own gives the viewer that.
 * @typedef {object} Power
 * @property {string} computer Its name.
 * @property {() => Promise<boolean>} sleep It tells whether the computer took it.
 * @property {() => Promise<boolean>} hibernate Likewise.
 *
 * @typedef {{ name: string, version: string }} About — the viewer's package
 *
 * @typedef {object} ComputerDeps
 * @property {About} about
 * @property {Computer} computer
 * @property {readonly string[]} browse The folders whose files open by a path typed into the page.
 * @property {(request: import('../http.js').IncomingMessage) => import('../computers.js').Computers} computersOf The other
 *   computers whose files open here, as a request has them.
 * @property {Pick<import('../viewer-state.js').ViewerState, 'diagnostics'>} state
 * @property {ReadonlySet<string>} origins The addresses the viewer's own pages are opened at.
 */

/**
 * @param {ComputerDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function computerAddresses({ about, computer, browse, computersOf, state, origins }) {
  const { system, processes, openInFileManager, openInEditor, vscode, power } = computer;
  /** It tells this run of the viewer from any other. */
  const instance = randomUUID();

  return {
    get: {
      // this reply tells the CLI that the port is held by the viewer itself, and which process to stop
      '/api/health': ({ response }) => sendJson(response, { ...about, pid: process.pid }),
      '/api/machine': sendMachine,
      // which of the other computers whose files open here answer now
      '/api/computers': async ({ request, response }) => sendJson(response, await computersOf(request).now()),
      // for the page's corner
      '/api/system': async ({ response }) => sendJson(response, await system.read()),
      // a meter of the page's pressed: the computer's processes, the busiest with its resource first
      '/api/system/processes': async ({ url, response }) => {
        const by = url.searchParams.get('by');
        if (by !== 'cpu' && by !== 'memory' && by !== 'gpu') return refuse(response, 400, 'Bad resource');
        return sendJson(response, { by, processes: await processes.read(by) });
      },
    },
    post: {
      // a file of the file panel, opened at its line
      '/api/open-in-editor': async ({ body, response }) => {
        const { path, line: at } = fieldsOf(body);
        const line = lineIn(at);
        if (typeof path !== 'string' || line === undefined) return refuse(response, 400, 'Bad file or line');
        return sendJson(response, openInEditor === undefined ? { ok: false, error: 'no-editor' } : await openInEditor(path, line));
      },
      // a file is picked out in its folder
      '/api/folder/open': (told) => openHere(told, openInFileManager),
      '/api/vscode/desktop': openInVsCode,
      '/api/sleep': changePower('sleep'),
      '/api/hibernate': changePower('hibernate'),
      // how a page fares — its frames, its keys' waits, its requests — written down with the browser that told it
      '/api/diagnostics': async ({ body, request, response }) => {
        if (!isRecord(body)) return refuse(response, 400, 'Bad diagnostics');
        await state.diagnostics.record(body, { at: Date.now(), agent: text(request.headers['user-agent']) ?? 'unknown' });
        return sendJson(response, { ok: true });
      },
    },
  };

  /**
   * Which run of the viewer answers, at which port, and what it has for a page. A page opened through a tunnel asks the
   * viewer at 127.0.0.1 on that port: the same run answering there means the browser is on the viewer's computer, where
   * a file opened in the editor shows up. So the viewer's own pages may read it from any of their addresses.
   * @param {Asked} asked
   */
  function sendMachine({ request, response }) {
    const { origin } = request.headers;
    if (origin !== undefined && origins.has(origin)) response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
    return sendJson(response, {
      instance,
      port: request.socket.localPort,
      editor: openInEditor !== undefined,
      vscode: vscode !== undefined,
      separator: sep,
      browse,
      computers: computersOf(request).list,
      sleep: power?.computer,
      hibernate: power?.computer,
    });
  }

  /**
   * A folder — a session's — or a file, opened on this computer for a browser that is on it too.
   * @param {Told} told — { folder } or { path }
   * @param {(target: import('../file-manager.js').FileManagerTarget) => Promise<boolean>} open — tells whether what opens it
   *   started
   */
  async function openHere({ body, response }, open) {
    const { folder, path } = fieldsOf(body);
    const isFolder = typeof folder === 'string';
    const named = isFolder ? folder : path;
    if (typeof named !== 'string') return refuse(response, 400, 'Bad folder or file');
    if ((await kindAt(named)) !== (isFolder ? 'folder' : 'file')) return sendJson(response, { ok: false, error: 'not-there' });
    const isStarted = await open(isFolder ? { folder: named } : { path: named });
    return sendJson(response, isStarted ? { ok: true } : { ok: false, error: 'not-started' });
  }

  /**
   * The computer's own VS Code opened: at a folder, or at a file's project with the file gone to at its line.
   * @param {Told} told — as openHere has it, and the file's line
   */
  function openInVsCode(told) {
    if (vscode === undefined) return sendJson(told.response, { ok: false, error: 'no-vscode' });
    return openHere(told, async (target) => {
      if ('folder' in target) return vscode.openDesktop(target.folder, undefined);
      return vscode.openDesktop(await vscodeFolderOf(target.path), { path: target.path, line: lineIn(fieldsOf(told.body).line) });
    });
  }

  /**
   * The computer put to sleep or hibernated, once the page's user confirmed it for this very run of the viewer.
   * @param {'sleep' | 'hibernate'} action
   * @returns {(told: Told) => Promise<void>} — told: { instance, confirm }
   */
  function changePower(action) {
    return async ({ body, response }) => {
      if (power === undefined) return sendJson(response, { ok: false }, 404);
      const fields = fieldsOf(body);
      if (fields.confirm !== true || fields.instance !== instance) return sendJson(response, { ok: false }, 400);
      const ok = await power[action]();
      return sendJson(response, { ok }, ok ? 200 : 503);
    };
  }
}

/** The number of a line in a file, counted from 1. @param {unknown} value @returns {number | undefined} */
function lineIn(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined;
}
