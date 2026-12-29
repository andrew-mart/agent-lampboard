// @ts-check
// What a branch changed: its files, both versions of one, and what the viewer keeps of them for every device: which were viewed,
// and the parents chosen by hand for branches.
import { text } from '../../public/model/narrow.js';
import { branchChanges, branchFileDiff } from '../branch-changes.js';
import { fileVersions } from '../file-versions.js';
import { isCommit } from '../git.js';
import { fieldsOf, refuse, sendJson } from '../http.js';
import { repositoryKey } from '../worktrees.js';
import { askedFolders } from './asked-folder.js';

/**
 * @typedef {import('../../public/model/branch-changes.js').ChangesMode} ChangesMode
 * @typedef {import('../../public/model/branch-changes.js').ChangeStatus} ChangeStatus
 *
 * @typedef {import('./asked-folder.js').FolderDeps & { state: Pick<import('../viewer-state.js').ViewerState, 'branchParents' | 'viewedChanges'> }} ChangesDeps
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
export function changeAddresses({ sessions, herdrView, state }) {
  const { folderOf, inFolder } = askedFolders({ sessions, herdrView });

  /**
   * The changes, with those of them that were viewed.
   * @param {string} folder
   * @param {import('../branch-changes.js').AskedChanges} asked
   */
  const changesIn = async (folder, asked) => {
    const [repository, viewed] = await Promise.all([repositoryKey(folder), state.viewedChanges.all()]);
    const parents = repository === undefined ? undefined : await state.branchParents.of(repository);
    const changes = await branchChanges(folder, { ...asked, parents });
    return changes.ok ? { ...changes, viewed: changes.files.map(({ mark }) => mark).filter((mark) => viewed.has(mark)) } : changes;
  };

  return {
    get: {
      '/api/changes': inFolder(async ({ url, response }, folder) => {
        const asked = changesAsked(url.searchParams);
        if (asked === undefined) return refuse(response, 400, 'Bad way to count changes');
        return sendJson(response, folder === undefined ? noRepository : await changesIn(folder, asked));
      }),
      '/api/changes/versions': inFolder(async ({ url, response }, folder) => {
        const asked = versionsAsked(url.searchParams);
        if (asked === undefined) return refuse(response, 400, 'Bad change');
        return sendJson(response, folder === undefined ? noRepository : await fileVersions(folder, asked));
      }),
      // a page from before both versions were shown asks for the lines that differ
      '/api/changes/file': inFolder(async ({ url, response }, folder) => {
        const file = changedFileIn(url);
        if (file === undefined) return refuse(response, 400, 'Bad file or base');
        return sendJson(response, folder === undefined ? noRepository : await branchFileDiff(folder, file));
      }),
    },
    post: {
      '/api/changes/viewed': async ({ body, response }) => {
        const { marks, viewed } = fieldsOf(body);
        if (!isMarks(marks) || typeof viewed !== 'boolean') return refuse(response, 400, 'Bad marks');
        await state.viewedChanges.mark(marks, viewed);
        return sendJson(response, { ok: true });
      },
      // { session or pane, branch, parent }: with no parent the branch is to find it by itself again
      '/api/changes/parent': async ({ body, response }) => {
        const { session, pane, branch, parent } = fieldsOf(body);
        const found = await folderOf({ session, pane });
        if (!found.ok) return refuse(response, 400, found.words);
        const name = text(branch);
        if (name === undefined || (parent !== undefined && text(parent) === undefined)) return refuse(response, 400, 'Bad branch');
        const repository = found.folder === undefined ? undefined : await repositoryKey(found.folder);
        if (repository === undefined) return sendJson(response, noRepository);
        await state.branchParents.choose(repository, name, text(parent));
        return sendJson(response, { ok: true });
      },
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
