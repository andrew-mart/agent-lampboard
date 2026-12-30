// @ts-check
// What a branch changed: its files, both versions of one with whose their lines were, and what the viewer keeps of them for every device:
// which were viewed, and the parents chosen by hand for branches. And beside a session, the work trees whose branches there are to look at.
import { resolve } from 'node:path';
import { isSessionId } from '../../public/model/ids.js';
import { text } from '../../public/model/narrow.js';
import { commitIn, versionBlame } from '../blame.js';
import { branchChanges, branchFileDiff } from '../branch-changes.js';
import { createCommitChanges } from '../commit-changes.js';
import { fileVersions } from '../file-versions.js';
import { folderKey } from '../folders.js';
import { isCommit, workTreeOf } from '../git.js';
import { fieldsOf, goneSignal, refuse, sendJson, sendRevalidated, sendSoon } from '../http.js';
import { inTrouble } from '../state-file.js';
import { createWorkTrees, workTreesOffered } from '../work-trees.js';
import { repositoryKey } from '../worktrees.js';
import { askedFolders } from './asked-folder.js';

/**
 * @typedef {import('../../public/model/branch-changes.js').ChangesMode} ChangesMode
 * @typedef {import('../../public/model/branch-changes.js').ChangeStatus} ChangeStatus
 *
 * @typedef {import('./asked-folder.js').FolderDeps & OwnDeps} ChangesDeps
 * @typedef {object} OwnDeps
 * @property {Pick<import('../sessions.js').SessionIndex, 'find' | 'info'>} sessions
 * @property {Pick<import('../viewer-state.js').ViewerState, 'branchParents' | 'pins' | 'viewedChanges'>} state
 * @property {Pick<import('../desks.js').Desks, 'own'>} desks
 */

const noRepository = { ok: false, error: 'not-a-repository' };
/** @type {readonly ChangesMode[]} */
const modes = ['own', 'net', 'common', 'merges'];
/** @type {readonly ChangeStatus[]} */
const statuses = ['modified', 'added', 'deleted', 'renamed', 'copied', 'type-changed', 'untracked'];
/** The marks a page tells of at once, at most: those of a folder with all in it. */
const maxMarks = 5000;

/**
 * @param {ChangesDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function changeAddresses({ sessions, herdrView, state, desks, computersOf }) {
  const { inFolder, toldOf } = askedFolders({ sessions, herdrView, computersOf });
  const workTrees = createWorkTrees({ find: sessions.find });
  const commitChanges = createCommitChanges();

  /** The top folder of the work tree that a folder is in. @param {string | undefined} folder */
  const topOf = async (folder) => (folder === undefined ? undefined : workTreeOf(folder));
  /** The work trees pinned beside a session, by themselves: one that a pinned folder is only a part of is none. @param {string} session */
  const pinnedBeside = async (session) => {
    const [desk, own] = await Promise.all([desks.own(session), state.pins.list(session).catch(inTrouble(() => []))]);
    const folders = [...('why' in desk ? [] : desk.pins), ...own].flatMap(({ kind, path }) => (kind === 'folder' ? [resolve(path)] : []));
    const tops = await Promise.all(folders.map(topOf));
    return folders.filter((folder, at) => folderKey(tops[at] ?? '') === folderKey(folder));
  };
  /** @param {string} session @param {string | undefined} folder — that it runs in */
  const treesBeside = async (session, folder) => {
    const [own, touched, pinned] = await Promise.all([topOf(folder), workTrees.touchedBy(session), pinnedBeside(session)]);
    return workTreesOffered({ own, touched, pinned });
  };

  /** The parents chosen by hand for the branches of the repository that a folder is in. @param {string} folder @returns {Promise<ReadonlyMap<string, string>>} */
  const parentsIn = async (folder) => {
    const repository = await repositoryKey(folder);
    return repository === undefined ? new Map() : state.branchParents.of(repository);
  };

  /**
   * The changes, with those of them that were viewed.
   * @param {string} folder
   * @param {import('../branch-changes.js').AskedChanges} asked
   */
  const changesIn = async (folder, asked) => {
    const parents = parentsIn(folder);
    // the parents once more: refused, the changes do without them, but that they cannot be read is to be heard all the same
    const [changes, viewed] = await Promise.all([branchChanges(folder, { ...asked, parents }, commitChanges), state.viewedChanges.all(), parents]);
    return changes.ok ? { ...changes, viewed: changes.files.map(({ mark }) => mark).filter((mark) => viewed.has(mark)) } : changes;
  };

  return {
    get: {
      // ?session=<id>: over a terminal there is its folder alone
      '/api/work-trees': inFolder(async ({ url, response }, folder) => {
        const session = url.searchParams.get('session');
        if (!isSessionId(session)) return refuse(response, 400, 'Bad session id');
        return sendRevalidated(response, { trees: await treesBeside(session, folder) });
      }),
      '/api/changes': inFolder(async ({ url, response }, folder) => {
        const asked = changesAsked(url.searchParams);
        if (asked === undefined) return refuse(response, 400, 'Bad way to count changes');
        return folder === undefined ? sendJson(response, noRepository) : sendSoon(response, changesIn(folder, asked));
      }),
      '/api/changes/versions': inFolder(async ({ url, response }, folder) => {
        const asked = versionsAsked(url.searchParams);
        if (asked === undefined) return refuse(response, 400, 'Bad change');
        return sendJson(response, folder === undefined ? noRepository : await fileVersions(folder, asked));
      }),
      // who had changed each line of one of the versions last by then, and the commit behind one of them
      '/api/changes/blame': inFolder(async ({ url, response }, folder) => {
        const asked = blameAsked(url.searchParams);
        if (asked === undefined) return refuse(response, 400, 'Bad version');
        return sendJson(response, folder === undefined ? noRepository : await versionBlame(folder, { ...asked, signal: goneSignal(response) }));
      }),
      '/api/changes/commit': inFolder(async ({ url, response }, folder) => {
        const asked = commitAsked(url.searchParams);
        if (asked === undefined) return refuse(response, 400, 'Bad commit or file');
        return sendJson(response, folder === undefined ? noRepository : await commitIn(folder, asked));
      }),
      // a page from before both versions were shown asks for the lines that differ
      '/api/changes/file': inFolder(async ({ url, response }, folder) => {
        const file = changedFileIn(url);
        if (file === undefined) return refuse(response, 400, 'Bad file or base');
        return sendJson(response, folder === undefined ? noRepository : await branchFileDiff(folder, file));
      }),
    },
    post: {
      // { folder, marks, viewed }: the folder only where it is not on this computer, for the viewer there to keep them
      '/api/changes/viewed': toldOf(async ({ body, response }) => {
        const { marks, viewed } = fieldsOf(body);
        if (!isMarks(marks) || typeof viewed !== 'boolean') return refuse(response, 400, 'Bad marks');
        await state.viewedChanges.mark(marks, viewed);
        return sendJson(response, { ok: true });
      }),
      // { session, pane or folder, branch, parent }: with no parent the branch is to find it by itself again
      '/api/changes/parent': toldOf(async ({ body, response }, find) => {
        const { branch, parent } = fieldsOf(body);
        const found = await find();
        if (!found.ok) return refuse(response, 400, found.words);
        const name = text(branch);
        if (name === undefined || (parent !== undefined && text(parent) === undefined)) return refuse(response, 400, 'Bad branch');
        const repository = found.folder === undefined ? undefined : await repositoryKey(found.folder);
        if (repository === undefined) return sendJson(response, noRepository);
        await state.branchParents.choose(repository, name, text(parent));
        return sendJson(response, { ok: true });
      }),
    },
  };
}

/**
 * @param {URLSearchParams} params — ?mode=<how they are counted>&branch=<another than the one checked out>&since=<the branch from whose
 *   start>&after=<a commit>; &base=<the parent to compare with>, of an older page
 * @returns {import('../branch-changes.js').AskedChanges | undefined}
 */
function changesAsked(params) {
  const named = params.get('mode');
  const mode = modes.find((one) => one === named);
  if (named !== null && mode === undefined) return undefined;
  const [branch, base, since, after] = ['branch', 'base', 'since', 'after'].map((name) => params.get(name) || undefined);
  return { mode, branch, base, since, after };
}

/**
 * @param {URLSearchParams} params — ?mode=&branch=, as the changes were asked for, and &commit=&path=&from=&to= of the change
 * @returns {Parameters<typeof fileVersions>[1] | undefined}
 */
function versionsAsked(params) {
  const mode = modes.find((one) => one === params.get('mode'));
  const [branch, commit, path, from, to] = ['branch', 'commit', 'path', 'from', 'to'].map((name) => params.get(name) || undefined);
  if (mode === undefined || path === undefined || from === undefined || to === undefined) return undefined;
  return { mode, branch, commit, path, from, to };
}

/**
 * @param {URLSearchParams} params — ?path=<the file's in that version>&commit=<the one that left it so>&before=1 for what that one found, and
 *   &branch= as the changes were asked for; with no commit it is what is not committed yet
 * @returns {import('../../public/model/branch-changes.js').VersionAsked & { branch: string | undefined } | undefined}
 */
function blameAsked(params) {
  const [branch, path, commit] = ['branch', 'path', 'commit'].map((name) => params.get(name) || undefined);
  if (path === undefined || (commit !== undefined && !isCommit(commit))) return undefined;
  return { branch, path, commit, isBefore: params.get('before') === '1' };
}

/**
 * @param {URLSearchParams} params — ?commit=&path=<the file's in that commit>&old=<before it>, as the blame named them
 * @returns {import('../blame.js').CommitAsked | undefined}
 */
function commitAsked(params) {
  const [commit, path, oldPath] = ['commit', 'path', 'old'].map((name) => params.get(name) || undefined);
  return commit === undefined || !isCommit(commit) || path === undefined ? undefined : { commit, path, oldPath };
}

/** @param {unknown} value @returns {value is readonly string[]} */
function isMarks(value) {
  return Array.isArray(value) && value.length <= maxMarks && value.every((mark) => typeof mark === 'string' && /^[\w-]{22}$/.test(mark));
}

/**
 * The changed file a diff is asked for.
 * @param {URL} url — ?base=<a commit>&path=<the file>&old=<its path before it was renamed>&status=<how it changed>
 * @returns {{ base: string, path: string, oldPath: string | undefined, status: ChangeStatus } | undefined}
 */
function changedFileIn({ searchParams }) {
  const base = searchParams.get('base') ?? '';
  const path = searchParams.get('path') ?? '';
  const status = statuses.find((one) => one === searchParams.get('status'));
  if (!isCommit(base) || path === '' || status === undefined) return undefined;
  return { base, path, oldPath: searchParams.get('old') || undefined, status };
}
