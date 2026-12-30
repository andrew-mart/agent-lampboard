// @ts-check
// A branch's changes, from git: where the branch starts (branch-starts.js), and what changed since — by its own commits one by
// one, or as a whole — file by file, what is not committed yet included, where the branch is checked out.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { partsOf } from '../public/model/change-parts.js';
import { everywhere, ownCommits, readBranches, startsOf } from './branch-starts.js';
import { createCommitChanges } from './commit-changes.js';
import { git, repositoryTop } from './git-command.js';
import { changesBetween, changesByCommits, changesByMerges } from './raw-changes.js';
import { maxDiffRows, readUnifiedDiff } from './unified-diff.js';
import { fileInside, hashedAsNow, isNoFile, untrackedFiles } from './working-files.js';
import { folderOfBranch, isFolder } from './worktrees.js';

/**
 * @typedef {import('../public/model/branch-changes.js').BranchChangesFound} BranchChangesFound
 * @typedef {import('../public/model/branch-changes.js').ChangesRefusal} ChangesRefusal
 * @typedef {import('../public/model/branch-changes.js').BranchBase} BranchBase
 * @typedef {import('../public/model/branch-changes.js').BranchCommit} BranchCommit
 * @typedef {import('../public/model/branch-changes.js').BranchStart} BranchStart
 * @typedef {import('../public/model/branch-changes.js').ChangedFile} ChangedFile
 * @typedef {import('../public/model/branch-changes.js').ChangesMode} ChangesMode
 * @typedef {import('../public/model/branch-changes.js').ChangeStatus} ChangeStatus
 * @typedef {import('../public/model/branch-changes.js').FileDiff} FileDiff
 * @typedef {import('./branch-starts.js').Branches} Branches
 * @typedef {ReturnType<typeof createCommitChanges>} CommitChanges
 * @typedef {import('./git-command.js').GitReply} GitReply
 * @typedef {import('./raw-changes.js').RawChange} RawChange
 */

/**
 * What of a repository is asked for.
 * @typedef {object} AskedChanges
 * @property {ChangesMode | undefined} [mode] - what counts as a change; common, unless told: an older page tells none
 * @property {string | undefined} [branch] - the one whose changes they are: the one checked out in the folder, unless told
 * @property {string | undefined} [base] - the parent of that branch, of an older page: it is not kept
 * @property {string | undefined} [since] - the branch from whose start they are counted: that one, or one that it goes back to
 * @property {string | undefined} [after] - the commit after which they are counted, instead of a start
 * @property {ReadonlyMap<string, string> | Promise<ReadonlyMap<string, string>>} [parents] - the parents chosen by hand, by their
 *   branches; they may be being read still
 */

/**
 * What is compared.
 * @typedef {object} Range
 * @property {string} root — the repository's top folder, as asked
 * @property {string | undefined} folder — the one where the branch is checked out: its files as they are now are what the branch came
 *   to; none: its last commit is
 * @property {string} base — the commit it is counted from
 * @property {string} tip — the branch's last commit
 * @property {readonly string[] | undefined} commits — its own between the two, the earliest first; none: the base is not on the branch's
 *   line, and which of its commits come after it, git alone knows
 */

/** The commits listed at most. */
const maxCommits = 5000;
/** The tree with nothing in it: the base of a repository with no commit yet. */
const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/**
 * What a branch changed since it started.
 * @param {string} dir — a folder in the repository
 * @param {AskedChanges} asked
 * @param {CommitChanges} [remembered] - what commits changed, as far as it was asked for before
 * @returns {Promise<BranchChangesFound | { ok: false, error: ChangesRefusal }>}
 */
export async function branchChanges(dir, { mode = 'common', branch: named, base: parent, since, after, parents = new Map() }, remembered = createCommitChanges()) {
  if (!(await isFolder(dir))) return { ok: false, error: 'not-a-repository' };
  // each question starts a process, a fifth of a second on Windows: here and below none waits for an answer that it can do without
  const [top, branches, chosen] = await Promise.all([repositoryTop(dir), readBranches(dir), parents]);
  if (!top.ok) return top;
  const { root } = top;
  const branch = named ?? branches.current;
  const tip = branches.tips.get(branch);
  if (tip === undefined && branch !== branches.current) return { ok: false, error: 'no-branch' };

  const [folder, starts, point] = await Promise.all([
    branch === branches.current ? root : folderOfBranch(root, branch),
    tip === undefined ? [] : startsOf(root, branches, branch, parent === undefined ? chosen : new Map([...chosen, [branch, parent]])),
    after === undefined || mode === 'common' ? undefined : commitNamed(root, after),
  ]);
  const start = starts.find((one) => one.branch === since) ?? starts[0];
  if (after !== undefined && mode !== 'common' && point === undefined) return { ok: false, error: 'no-commit' };
  const base = await baseOf(root, branches, { mode, start, point, tip });

  const ends = { base: base.sha, tip: tip ?? emptyTree };
  const range = { root, folder, ...ends, commits: ownCommits(branches.history, ends) };
  const [files, commits] = await Promise.all([changedFiles(range, mode, remembered), start === undefined ? [] : commitsAfter(root, start.sha, range.tip)]);
  if (files === undefined) return { ok: false, error: 'refused' };
  return {
    ok: true,
    root: folder ?? root,
    branch: branch === 'HEAD' ? undefined : branch,
    isCheckedOut: folder !== undefined,
    mode,
    starts,
    since: start?.branch,
    after: point,
    base,
    commits,
    files,
    branches: [...branches.tips.keys()],
  };
}

/**
 * What the changes are counted from.
 * @param {string} root
 * @param {Branches} branches
 * @param {{ mode: ChangesMode, start: BranchStart | undefined, point: string | undefined, tip: string | undefined }} counted
 * @returns {Promise<BranchBase>}
 */
async function baseOf(root, branches, { mode, start, point, tip }) {
  if (tip === undefined || start === undefined) return { name: 'HEAD', sha: emptyTree, how: 'head' };
  if (point !== undefined) return { name: point.slice(0, 9), sha: point, how: 'chosen' };
  const how = start.how === 'guessed' ? 'main-branch' : start.how;
  if (start.parent === undefined) return { name: 'HEAD', sha: start.sha, how };
  // the last commit in common with the parent as it is here, or as it was fetched: whichever was merged last
  const parents = everywhere(branches, start.parent).filter((name) => name !== start.branch);
  const common = mode === 'common' ? lineOf(await git(root, ['merge-base', tip, ...parents])) : undefined;
  return { name: start.parent, sha: common ?? start.sha, how };
}

/**
 * A commit by its hash, or by the beginning of it.
 * @param {string} root
 * @param {string} name
 * @returns {Promise<string | undefined>}
 */
async function commitNamed(root, name) {
  if (!/^[0-9a-f]{4,64}$/i.test(name)) return undefined;
  return lineOf(await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`]));
}

/**
 * The branch's commits by first parents, the latest first.
 * @param {string} root
 * @param {string} base
 * @param {string} tip
 * @returns {Promise<BranchCommit[]>}
 */
async function commitsAfter(root, base, tip) {
  const log = await git(root, ['log', '--first-parent', `--max-count=${maxCommits}`, '--format=%H%x09%as%x09%s', `${base}..${tip}`, '--']);
  return linesOf(log).map((line) => {
    const [sha = '', day = '', ...subject] = line.split('\t');
    return { sha, day, subject: subject.join('\t') };
  });
}

/**
 * @param {Range} range
 * @param {ChangesMode} mode
 * @param {CommitChanges} remembered
 * @returns {Promise<ChangedFile[] | undefined>} — by path; none: git refused
 */
async function changedFiles(range, mode, remembered) {
  switch (mode) {
    case 'own':
      return ownFiles(range, remembered);
    case 'net':
    case 'common': {
      const whole = await wholeDifference(range);
      return whole === undefined ? undefined : inOrder(whole.map((change) => fileOf([change], mode)));
    }
    case 'merges': {
      const byHand = await changesByMerges(range.root, range);
      return byHand.ok ? inOrder([...byPath(byHand.changes)].map((edits) => fileOf(edits, mode))) : undefined;
    }
    default: {
      /** @type {never} */
      const unknown = mode;
      throw new Error(`unknown mode ${String(unknown)}`);
    }
  }
}

/**
 * What the branch's own commits changed, and what is not committed yet.
 * @param {Range} range
 * @param {CommitChanges} remembered
 * @returns {Promise<ChangedFile[] | undefined>}
 */
async function ownFiles(range, remembered) {
  const { root, folder, base, tip, commits } = range;
  const [committed, uncommitted, whole] = await Promise.all([
    commits === undefined ? changesByCommits(root, { base, tip }) : remembered.of(root, { base, commits }),
    folder === undefined ? [] : filesNow(folder, tip),
    changesBetween(folder ?? root, base, folder === undefined ? tip : undefined),
  ]);
  if (!committed.ok || uncommitted === undefined) return undefined;
  const files = byPath([...committed.changes, ...uncommitted]).filter((edits) => partsOf(edits).length > 0);
  const linesOf = linesBetween(whole.ok ? whole.changes : [], uncommitted);
  return inOrder(files.map((edits) => ({ ...fileOf(edits, 'own'), ...linesOf(edits) })));
}

/**
 * Counts the lines that differ in the end in a file that several commits changed. git counts them in the difference of the whole
 * branch: that is the same one, unless a merge changed the file as well.
 * @param {readonly RawChange[]} whole — how the branch differs from the commit it is counted from
 * @param {readonly RawChange[]} uncommitted — what the changed files are in the folder now
 * @returns {(edits: readonly RawChange[]) => { added: number | undefined, removed: number | undefined } | undefined}
 */
function linesBetween(whole, uncommitted) {
  const now = new Map(uncommitted.map(({ path, to }) => [path, to]));
  const counted = new Map(whole.map((change) => [change.path, change]));
  return (edits) => {
    const [part, ...others] = partsOf(edits);
    if (part === undefined || edits.length === 1) return undefined;
    const same = counted.get(part.path);
    const to = same === undefined || !isNoFile(same.to) ? same?.to : (now.get(part.path) ?? same.to);
    const isSame = others.length === 0 && same?.from === part.from && to === part.to;
    return isSame ? { added: same.added, removed: same.removed } : undefined;
  };
}

/** @param {Range} range @returns {Promise<readonly RawChange[] | undefined>} — how the branch differs from the commit it is counted from */
async function wholeDifference({ root, folder, base, tip }) {
  if (folder !== undefined) return filesNow(folder, base);
  const whole = await changesBetween(root, base, tip);
  return whole.ok ? whole.changes : undefined;
}

/**
 * How the files in a folder differ from a commit, those that git does not know yet included.
 * @param {string} folder
 * @param {string} from
 * @returns {Promise<readonly RawChange[] | undefined>}
 */
async function filesNow(folder, from) {
  const [known, untracked] = await Promise.all([changesBetween(folder, from), untrackedFiles(folder)]);
  return known.ok ? hashedAsNow(folder, [...known.changes, ...untracked]) : undefined;
}

/**
 * The edits of each file together, as they come. One that was renamed on the way is known by its last path.
 * @param {readonly RawChange[]} changes
 * @returns {(readonly RawChange[])[]}
 */
function byPath(changes) {
  /** @type {Map<string, readonly RawChange[]>} */
  const files = new Map();
  for (const change of changes) {
    const before = change.status === 'renamed' ? (files.get(change.oldPath) ?? []) : [];
    if (change.status === 'renamed') files.delete(change.oldPath);
    files.set(change.path, [...(files.get(change.path) ?? []), ...before, change]);
  }
  return [...files.values()];
}

/**
 * @param {readonly RawChange[]} edits — of one file, the earliest first
 * @param {ChangesMode} mode
 * @returns {ChangedFile}
 */
function fileOf(edits, mode) {
  const [first] = edits;
  const last = edits.at(-1);
  if (first === undefined || last === undefined) throw new Error('a changed file has an edit');
  const { path } = last;
  const isOne = edits.length === 1;
  const parts = mode === 'merges' ? edits : partsOf(edits);
  return {
    path,
    oldPath: first.oldPath === path ? undefined : first.oldPath,
    status: isOne ? last.status : statusBetween(first, last),
    added: isOne ? last.added : undefined,
    removed: isOne ? last.removed : undefined,
    edits: edits.map(({ commit, path, oldPath, from, to, isSubmodule }) => ({ commit, path, oldPath, from, to, isSubmodule })),
    mark: createHash('sha256').update(JSON.stringify([path, ...parts.map(({ oldPath, from, to }) => [oldPath, from, to])])).digest('base64url').slice(0, 22),
  };
}

/** What became of a file by several edits. @param {RawChange} first @param {RawChange} last @returns {ChangeStatus} */
function statusBetween(first, last) {
  if (isNoFile(first.from)) return 'added';
  if (isNoFile(last.to)) return 'deleted';
  return first.oldPath === last.path ? 'modified' : 'renamed';
}

/** @param {ChangedFile[]} files @returns {ChangedFile[]} */
function inOrder(files) {
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * @param {GitReply} reply
 * @returns {string | undefined} — the reply's first line; none when git failed or said nothing
 */
function lineOf(reply) {
  return linesOf(reply)[0];
}

/**
 * @param {GitReply} reply
 * @returns {string[]}
 */
function linesOf(reply) {
  return reply.ok ? reply.out.split('\n').map((line) => line.trimEnd()).filter((line) => line !== '') : [];
}

/**
 * One changed file's diff since the base: its lines numbered on both sides; a new file git does not track yet whole, as
 * added.
 * @param {string} dir — a folder in the repository
 * @param {{ base: string, path: string, oldPath: string | undefined, status: ChangeStatus }} file — base: the commit
 *   the changes are counted from; path: from the repository's top
 * @returns {Promise<FileDiff>}
 */
export async function branchFileDiff(dir, { base, path, oldPath, status }) {
  if (!(await isFolder(dir))) return { ok: false, error: 'not-a-repository' };
  const top = await repositoryTop(dir);
  if (!top.ok) return top;
  const { root } = top;
  if (status === 'untracked') return newFileRows(root, path);
  const diff = await git(root, ['diff', '-M', base, '--', ...(oldPath === undefined ? [] : [oldPath]), path]);
  return { ok: true, ...readUnifiedDiff(diff.ok ? diff.out : '') };
}

/**
 * A new file whole, as added lines; nothing outside the repository is read.
 * @param {string} root
 * @param {string} path
 * @returns {Promise<FileDiff>}
 */
async function newFileRows(root, path) {
  const file = fileInside(root, path);
  if (file === undefined) return { ok: false, error: 'not-in-repository' };
  const bytes = await readFile(file).catch(() => undefined);
  if (bytes === undefined) return { ok: false, error: 'not-in-repository' };
  if (bytes.includes(0)) return { ok: true, rows: [], binary: true };
  const lines = bytes.toString('utf8').replace(/\r?\n$/, '').split(/\r?\n/);
  return { ok: true, rows: lines.slice(0, maxDiffRows).map((line, index) => ({ kind: 'add', oldNo: undefined, newNo: index + 1, text: line })), binary: false };
}
