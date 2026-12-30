// @ts-check
// Where a repository's branches start: the commit at which each left the one it was made from. That one is told by git, which
// writes it down as it makes a branch; a branch that came from elsewhere has no such record, and its parent is guessed by the
// history of both.
//
// A branch is followed by the first parents of its commits alone: what was merged into it is not its line. So a branch starts
// where it did, however often its parent was merged into it since, or it into its parent.
import { git } from './git-command.js';

/**
 * @typedef {import('../public/model/branch-changes.js').BranchStart} BranchStart
 * @typedef {import('./git-command.js').GitReply} GitReply
 */

/**
 * A repository's branches as they are now.
 * @typedef {object} Branches
 * @property {ReadonlyMap<string, string>} tips — the last commit of each, by its name: feat, origin/feat. While no branch is
 *   checked out HEAD is one of them. The one written to last comes first.
 * @property {string} current — the one checked out in the folder, or HEAD. In a repository with no commit yet it has none.
 * @property {ReadonlySet<string>} here — the names of those that are this repository's own, not a remote's
 * @property {string | undefined} main — the main branch, by its name without a remote
 * @property {History} history — of them all
 */

/** Each commit's parents, by its hash: of all commits that the branches come to by first parents. */
/** @typedef {ReadonlyMap<string, readonly string[]>} History */
/** A branch's commits by first parents, each with its place: the last one's is 0. */
/** @typedef {ReadonlyMap<string, number>} Line */
/** @typedef {{ parent: string, sha: string, place: number }} Fork — where a branch left another */

/**
 * @param {string} root — a folder in the repository
 * @param {History | Promise<History>} [read] - its history, read before the branches or along with them
 * @returns {Promise<Branches>}
 */
export async function readBranches(root, read = readHistory(root)) {
  const [history, refs, checkedOut, head] = await Promise.all([
    read,
    git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(objectname)%09%(symref)', 'refs/heads', 'refs/remotes']),
    git(root, ['symbolic-ref', '--quiet', 'HEAD']),
    git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']),
  ]);
  const all = linesOf(refs).map((line) => {
    const [ref = '', sha = '', target = ''] = line.split('\t');
    return { name: shortName(ref), sha, isHere: ref.startsWith('refs/heads/'), target: shortName(target) };
  });
  const branches = all.filter(({ target }) => target === '');
  const [detached] = checkedOut.ok ? [] : linesOf(head);
  const tips = new Map([.../** @type {[string, string][]} */ (detached === undefined ? [] : [['HEAD', detached]]), ...branches.map(({ name, sha }) => /** @type {const} */ ([name, sha]))]);
  const here = new Set(branches.filter(({ isHere }) => isHere).map(({ name }) => name));
  const names = new Set([...tips.keys()].map((name) => nameAnywhere({ here }, name)));
  // the one that a remote says is its main
  const told = all.find(({ target }) => target !== '')?.target;
  const main = [told === undefined ? undefined : nameAnywhere({ here }, told), 'main', 'master'].find((name) => name !== undefined && names.has(name));
  // a commit made after the history was read, and before the branches were, is not in it
  const isWhole = [...tips.values()].every((sha) => history.has(sha));
  return { tips, here, main, history: isWhole ? history : await readHistory(root), current: checkedOut.ok ? shortName(linesOf(checkedOut)[0] ?? 'HEAD') : 'HEAD' };
}

/**
 * Where a branch starts, and after it each of the branches it goes back to, as far as the main one. The main branch starts where
 * it was pushed last. A branch that comes from nowhere starts at its last commit: it changed nothing.
 * @param {string} root — the repository's top folder
 * @param {Branches} branches
 * @param {string} branch — one of them
 * @param {ReadonlyMap<string, string>} [chosen] - the parents chosen by hand, by their branches
 * @returns {Promise<readonly BranchStart[]>}
 */
export async function startsOf(root, branches, branch, chosen = new Map()) {
  const { history } = branches;
  /** @type {BranchStart[]} */
  const starts = [];
  /** Those told already: branches may have been made from each other in turn, as one was removed and made again. */
  const told = new Set();
  /** @type {string | undefined} */
  let name = branch;
  while (name !== undefined) {
    told.add(name);
    const tip = branches.tips.get(name) ?? '';
    const start = await startOf({ root, history, branches, chosen, told }, { name, tip, line: lineFrom(history, tip) });
    if (start.parent !== undefined || starts.length === 0) starts.push(start);
    const { parent } = start;
    name = parent === undefined || told.has(parent) || isMain(branches, parent) ? undefined : parent;
  }
  return starts;
}

/**
 * @param {{ root: string, history: History, branches: Branches, chosen: ReadonlyMap<string, string>, told: ReadonlySet<string> }} repository
 * @param {{ name: string, tip: string, line: Line }} branch
 * @returns {Promise<BranchStart>}
 */
async function startOf({ root, history, branches, chosen, told }, { name, tip, line }) {
  /** @param {string | undefined} parent @returns {Fork | undefined} */
  const forkAt = (parent) => (parent === undefined || told.has(parent) ? undefined : forkFrom(history, branches, line, parent, told));
  /** @param {Fork | undefined} fork @param {BranchStart['how']} how @returns {BranchStart} */
  const start = (fork, how) => (fork === undefined ? { branch: name, parent: undefined, sha: tip, how: 'head' } : { branch: name, parent: fork.parent, sha: fork.sha, how });

  const byHand = forkAt(chosen.get(name));
  if (byHand !== undefined) return start(byHand, 'chosen');
  if (isMain(branches, name)) {
    // the main one of a remote was pushed: nothing is before it
    const remotes = [...branches.tips.keys()].filter((other) => !branches.here.has(other) && isMain(branches, other));
    const pushed = remotes.find((other) => other.startsWith('origin/')) ?? remotes[0];
    return start(branches.here.has(name) ? forkAt(pushed) : undefined, 'upstream');
  }
  const making = await makingOf(root, branches, name);
  const recorded = forkAt(making?.from);
  if (recorded !== undefined) return start(recorded, 'made-from');
  return start(guessedFork(history, branches, { name, tip, line, madeAt: making?.sha }, told), 'guessed');
}

/** @param {string} root @returns {Promise<History>} */
async function readHistory(root) {
  const commits = await git(root, ['rev-list', '--first-parent', '--parents', '--branches', '--remotes', 'HEAD', '--']);
  return new Map(
    linesOf(commits).map((line) => {
      const [sha = '', ...parents] = line.split(' ');
      return [sha, parents];
    }),
  );
}

/**
 * The commits of a branch after an earlier one of its line, the earliest first. Merges are left out: they are none of its own.
 * @param {History} history
 * @param {{ base: string, tip: string }} range
 * @returns {readonly string[] | undefined} — none: the line does not come to that one
 */
export function ownCommits(history, { base, tip }) {
  /** @type {string[]} */
  const commits = [];
  for (let sha = /** @type {string | undefined} */ (tip); sha !== undefined; sha = history.get(sha)?.[0]) {
    if (sha === base) return commits.reverse();
    if ((history.get(sha)?.length ?? 0) < 2) commits.push(sha);
  }
  return undefined;
}

/** @param {History} history @param {string} tip @returns {Line} */
function lineFrom(history, tip) {
  /** @type {Map<string, number>} */
  const line = new Map();
  for (let sha = /** @type {string | undefined} */ (tip); sha !== undefined; sha = history.get(sha)?.[0]) line.set(sha, line.size);
  return line;
}

/**
 * Where a branch left its parent: the last commit that their lines have in common. The parent here and the same one on a remote
 * are one branch, and either may be behind: of the two it is the one that the branch left last.
 * @param {History} history
 * @param {Branches} branches
 * @param {Line} line — the branch's
 * @param {string} parent
 * @param {ReadonlySet<string>} told — no parents: the branches it leads to
 * @returns {Fork | undefined}
 */
function forkFrom(history, branches, line, parent, told) {
  const names = everywhere(branches, parent).filter((one) => one === parent || !told.has(one));
  const forks = names.flatMap((one) => leftAt(history, line, one, branches.tips.get(one)) ?? []);
  return forks.toSorted((one, other) => one.place - other.place)[0];
}

/** Where a line leaves another branch's. @param {History} history @param {Line} line @param {string} name @param {string | undefined} tip @returns {Fork | undefined} */
function leftAt(history, line, name, tip) {
  for (let sha = tip; sha !== undefined; sha = history.get(sha)?.[0]) {
    const place = line.get(sha);
    if (place !== undefined) return { parent: name, sha, place };
  }
  return undefined;
}

/**
 * Where a branch left the one it was made from, for all that the history of both tells: the main branch, or one that is nearer.
 * That is one that the branch was merged into, or that already had the commit it was made at.
 * @param {History} history
 * @param {Branches} branches
 * @param {{ name: string, tip: string, line: Line, madeAt: string | undefined }} branch
 * @param {ReadonlySet<string>} told
 * @returns {Fork | undefined}
 */
function guessedFork(history, branches, { name: own, tip, line, madeAt }, told) {
  const main = [...branches.tips.keys()].find((name) => isMain(branches, name) && !told.has(name));
  const fromMain = main === undefined ? undefined : forkFrom(history, branches, line, main, told);
  if (fromMain === undefined || madeAt === fromMain.sha) return fromMain;
  const madePlace = madeAt === undefined ? undefined : line.get(madeAt);
  let nearest = fromMain;
  for (const [name, sha] of branches.tips) {
    if (sha === tip || told.has(name) || isSame(branches, name, own)) continue;
    const fork = leftAt(history, line, name, sha);
    // one that left the branch at its last commit was made from it
    if (fork === undefined || fork.place === 0 || fork.place >= nearest.place) continue;
    const hadIt = madePlace !== undefined && madePlace >= fork.place && madePlace < fromMain.place;
    if (hadIt || wasMerged(history, sha, fork.sha, tip)) nearest = fork;
  }
  return nearest;
}

/** Whether a commit was merged into a line, between its last commit and an earlier one. @param {History} history @param {string} last @param {string} earlier @param {string} merged */
function wasMerged(history, last, earlier, merged) {
  for (let sha = /** @type {string | undefined} */ (last); sha !== undefined && sha !== earlier; sha = history.get(sha)?.[0]) {
    if (history.get(sha)?.slice(1).includes(merged)) return true;
  }
  return false;
}

/** @param {Branches} branches @param {string} name */
function isMain(branches, name) {
  return branches.main !== undefined && nameAnywhere(branches, name) === branches.main;
}

/** Whether two names are of one branch: here, or on a remote. @param {Pick<Branches, 'here'>} branches @param {string} one @param {string} other */
function isSame(branches, one, other) {
  return nameAnywhere(branches, one) === nameAnywhere(branches, other);
}

/**
 * A branch by all the names it has: here, and on each remote. Either may be behind the other.
 * @param {Pick<Branches, 'here' | 'tips'>} branches
 * @param {string} name — one of them, the first told
 * @returns {readonly string[]}
 */
export function everywhere(branches, name) {
  return [name, ...[...branches.tips.keys()].filter((other) => other !== name && isSame(branches, other, name))];
}

/** A branch's name without the remote it is on: feat of origin/feat. @param {Pick<Branches, 'here'>} branches @param {string} name */
function nameAnywhere({ here }, name) {
  return here.has(name) ? name : name.slice(name.indexOf('/') + 1);
}

/** @param {string} ref */
function shortName(ref) {
  return ref.replace(/^refs\/(heads|remotes)\//, '');
}

/**
 * How a branch was made, as git recorded it: the oldest line of the branch's own reflog says "branch: Created from main" — or
 * "from HEAD", and then HEAD's reflog says from which branch it moved into the new one that same second. A branch whose reflog
 * starts otherwise — cloned, fetched, made by git init — was not made from another here, nor was one taken from a remote; a checkout
 * back to a branch that already was is no making of it.
 * @param {string} root
 * @param {Branches} branches
 * @param {string} branch
 * @returns {Promise<{ sha: string, from: string | undefined } | undefined>} — sha: the commit it was made at; from: the branch it was
 *   made from, if that is one still
 */
async function makingOf(root, branches, branch) {
  const { tips, here } = branches;
  if (!here.has(branch)) return undefined;
  const [making] = (await reflogOf(root, `refs/heads/${branch}`)).slice(-1);
  const from = shortName(/^branch: Created from (.+)$/.exec(making?.subject ?? '')?.[1] ?? '');
  if (making === undefined || from === '' || isSame(branches, from, branch)) return undefined;
  if (from !== 'HEAD') return { sha: making.sha, from: tips.has(from) ? from : undefined };
  const into = (await reflogOf(root, 'HEAD')).flatMap(({ at, subject }) => {
    const [, left, entered] = /^checkout: moving from (\S+) to (\S+)$/.exec(subject) ?? [];
    return entered === branch && left !== undefined && left !== branch && Math.abs(at - making.at) <= 2 ? [left] : [];
  });
  const left = into.at(-1);
  return { sha: making.sha, from: left !== undefined && tips.has(left) ? left : undefined };
}

/**
 * What git wrote down of where a ref was, the latest first.
 * @param {string} root
 * @param {string} ref
 * @returns {Promise<{ sha: string, at: number, subject: string }[]>} — at: seconds
 */
async function reflogOf(root, ref) {
  const lines = linesOf(await git(root, ['reflog', 'show', '--date=unix', '--format=%H%x09%gd%x09%gs', ref, '--']));
  return lines.map((line) => {
    const [sha = '', selector = '', ...subject] = line.split('\t');
    return { sha, at: Number(/@\{(\d+)\}$/.exec(selector)?.[1] ?? Number.NaN), subject: subject.join('\t') };
  });
}

/** @param {GitReply} reply @returns {string[]} */
function linesOf(reply) {
  return reply.ok ? reply.out.split('\n').map((line) => line.trimEnd()).filter((line) => line !== '') : [];
}
