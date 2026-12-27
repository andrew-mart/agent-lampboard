// @ts-check
// The other computers whose files open here (--computers), each asked through the viewer that runs there.
import { computerHolding } from '../public/model/computers.js';
import { parseFilesNamed } from '../public/model/file-ref.js';
import { parseMachine } from '../public/model/machine.js';
import { isRecord } from '../public/model/narrow.js';
import { parseFolderListing } from '../public/model/project.js';
import { createOtherViewer, passedOnMark } from './other-viewer.js';

/**
 * @typedef {import('./other-viewer.js').Computer} Computer
 * @typedef {import('./other-viewer.js').OtherViewer} OtherViewer
 * @typedef {import('../public/model/computers.js').OtherComputer} OtherComputer
 * @typedef {import('../public/model/computers.js').ComputerNow} ComputerNow
 * @typedef {import('../public/model/file-ref.js').FileNamed} FileNamed
 * @typedef {{ list: readonly OtherComputer[], now: () => Promise<readonly ComputerNow[]>, holding: (paths: readonly string[]) => OtherViewer | undefined, existing: (paths: readonly string[], where: { address: string, isHere: (path: string) => Promise<boolean> }) => Promise<readonly string[]>, filesNamed: (named: { paths: readonly string[], folders: readonly string[] }) => Promise<readonly FileNamed[]> }} Computers
 *   — now: which of them answer; holding: the viewer on the computer all the paths of a request are on; none when one of
 *   them is not in the folders given of it, or there is no path; existing: the paths that are there, each looked for on its
 *   own computer: isHere — on this one; address — what a viewer is asked of those on its own; filesNamed: the files on the
 *   other computers that the paths in a document on this one lead to, from the folders it names there (document-paths.js)
 */

/** How long another computer is waited for: one asleep, or gone from the network, does not refuse a connection. */
const asking = { connectMs: 8000, answerMs: 5000, log: (/** @type {string} */ line) => console.error(line) };

/**
 * The other computers as each request has them. One that another viewer passed on has none: it is answered here and not
 * passed on again, for it might come back.
 * @param {readonly Computer[]} computers
 * @returns {(request: import('node:http').IncomingMessage) => Computers}
 */
export function computersByRequest(computers) {
  const all = createComputers(computers);
  const none = createComputers([]);
  return (request) => (request.headers[passedOnMark] === undefined ? all : none);
}

/**
 * @param {readonly Computer[]} computers
 * @returns {Computers}
 */
function createComputers(computers) {
  const viewers = computers.map((computer) => createOtherViewer(computer, asking));
  const holderOf = (/** @type {string} */ path) => computerHolding(viewers, path);
  return {
    list: computers.map(({ name, folders }) => ({ name, folders })),
    now: () =>
      Promise.all(
        viewers.map(async (viewer) => {
          const machine = parseMachine(await viewer.ask('/api/machine'));
          const browse = (machine?.browse ?? []).filter((folder) => holderOf(folder) === viewer);
          return { name: viewer.name, answers: machine !== undefined, browse };
        }),
      ),
    holding: ([first, ...others]) => {
      const viewer = first === undefined ? undefined : holderOf(first);
      return others.every((path) => holderOf(path) === viewer) ? viewer : undefined;
    },
    async existing(paths, { address, isHere }) {
      const told = await Promise.all(
        [undefined, ...viewers].map(async (viewer) => {
          const own = paths.filter((path) => holderOf(path) === viewer);
          if (own.length === 0) return [];
          return viewer === undefined ? thoseThat(own, isHere) : existingOf(await viewer.ask(address, { paths: own }));
        }),
      );
      const existing = new Set(told.flat());
      return paths.filter((path) => existing.has(path));
    },
    async filesNamed({ paths, folders }) {
      const told = await Promise.all(
        viewers.map(async (viewer) => {
          const own = folders.filter((folder) => holderOf(folder) === viewer);
          const [first] = own;
          // the document is looked for its files as if it were in the first folder it names there
          return first === undefined ? [] : parseFilesNamed(await viewer.ask('/api/paths/in-document', { document: `${first}/.`, paths, folders: own }));
        }),
      );
      const found = told.flat();
      return paths.flatMap((path) => found.find((one) => one.path === path) ?? []);
    },
  };
}

/**
 * What is at a path on another computer to pin: its viewer, asked what is in the folder there, tells a file from one.
 * @param {OtherViewer} there
 * @param {string} path
 * @returns {Promise<{ ok: true, path: string, kind: 'file' | 'folder' } | { ok: false, error: 'not-absolute' | 'not-found' | 'computer-away' }>}
 */
export async function pinnableThere(there, path) {
  const listing = parseFolderListing(await there.ask(`/api/dir?${new URLSearchParams({ path })}`));
  if (listing === undefined) return { ok: false, error: 'computer-away' };
  if (listing.ok) return { ok: true, path, kind: 'folder' };
  if (listing.error === 'not-a-folder') return { ok: true, path, kind: 'file' };
  return { ok: false, error: listing.error === 'not-absolute' ? 'not-absolute' : 'not-found' };
}

/**
 * @param {readonly string[]} paths
 * @param {(path: string) => Promise<boolean>} holds
 */
async function thoseThat(paths, holds) {
  const held = await Promise.all(paths.map(holds));
  return paths.filter((_path, at) => held[at]);
}

/**
 * @param {unknown} answer — another viewer's, of the paths that are there; none when it does not answer
 * @returns {readonly string[]}
 */
function existingOf(answer) {
  return isRecord(answer) && Array.isArray(answer.existing) ? answer.existing.filter((path) => typeof path === 'string') : [];
}
