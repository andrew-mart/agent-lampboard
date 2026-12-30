// @ts-check
// What the commits of branches changed, kept once it was read. git compares the files of each commit to tell of it, a second for a
// branch of a hundred; but a commit stays what it is, and one made anew has another hash. So of a branch read again it is asked for
// the commits made since, and for no others. Which files have lines to count .gitattributes tells: once that is changed, the lines of
// a commit known before stay counted as they were, until the viewer is started again.
import { changesByCommits } from './raw-changes.js';

/**
 * @typedef {import('./raw-changes.js').RawChange} RawChange
 * @typedef {import('./raw-changes.js').RawReply} RawReply
 */

/** So many commits and changes of theirs are kept, all together: some twenty megabytes. A branch of 150 commits has 700. */
const keptAtMost = 20_000;
/** The commits of a long branch are shared out among so many gits at once: they tell them twice as soon as one. */
const gitsAtMost = 4;
/** Fewer commits than this are not worth a git of their own: it takes its time to start. */
const commitsApiece = 40;

/**
 * @param {object} [deps]
 * @param {typeof changesByCommits} [deps.read] - how git is asked for the changes of commits
 * @param {number} [deps.most] - how many commits and changes are kept, all together
 * @param {number} [deps.apiece] - how many commits one git is asked for at least
 */
export function createCommitChanges({ read = changesByCommits, most = keptAtMost, apiece = commitsApiece } = {}) {
  const kept = createKept(most);

  return {
    /**
     * What the commits of a branch changed, one by one, the earliest first.
     * @param {string} root
     * @param {{ base: string, commits: readonly string[] }} line — commits: those that follow the base by first parents, the earliest
     *   first; merges among them may be left out
     * @returns {Promise<RawReply>}
     */
    async of(root, { base, commits }) {
      const known = kept.knownOf(commits);
      const unknown = commits.slice(known.length);
      const parts = inParts(unknown, { after: commits[known.length - 1] ?? base, apiece });
      const replies = await Promise.all(parts.map((range) => read(root, range)));
      const changes = replies.flatMap((reply) => (reply.ok ? reply.changes : []));
      if (!replies.every(({ ok }) => ok)) return { ok: false };
      /** Of those read just now. @type {Map<string, RawChange[]>} */
      const byCommit = new Map(unknown.map((commit) => [commit, []]));
      for (const change of changes) byCommit.get(change.commit ?? '')?.push(change);
      kept.keep(byCommit);
      return { ok: true, changes: [...known.flat(), ...changes] };
    },
  };
}

/**
 * Commits that follow each other, shared out among several gits.
 * @param {readonly string[]} commits
 * @param {{ after: string, apiece: number }} how — after: the commit before the first of them
 * @returns {readonly { base: string, tip: string }[]}
 */
function inParts(commits, { after, apiece }) {
  const size = Math.max(apiece, Math.ceil(commits.length / gitsAtMost));
  const parts = [];
  for (let at = 0, base = after; at < commits.length; at += size) {
    const tip = commits.slice(at, at + size).at(-1) ?? base;
    parts.push({ base, tip });
    base = tip;
  }
  return parts;
}

/**
 * The changes by their commits: once there is no room for more, those of the commits asked about longest ago are forgotten.
 * @param {number} most
 */
function createKept(most) {
  /** In the order of use. A commit that changed nothing is known as well. @type {Map<string, readonly RawChange[]>} */
  const byCommit = new Map();
  /** How many commits and changes there are in it. */
  let size = 0;

  /** @param {string} commit */
  const forget = (commit) => {
    const changes = byCommit.get(commit);
    if (changes === undefined) return;
    byCommit.delete(commit);
    size -= 1 + changes.length;
  };
  /** @param {string} commit @param {readonly RawChange[]} changes */
  const putLast = (commit, changes) => {
    forget(commit);
    byCommit.set(commit, changes);
    size += 1 + changes.length;
  };

  return {
    /** @param {ReadonlyMap<string, readonly RawChange[]>} read — by the commits */
    keep(read) {
      for (const [commit, changes] of read) putLast(commit, changes);
      for (const oldest of byCommit.keys()) {
        if (size <= most) break;
        forget(oldest);
      }
    },
    /** What the first of these commits changed, one after another, as far as they are known. @param {readonly string[]} commits */
    knownOf(commits) {
      /** @type {(readonly RawChange[])[]} */
      const known = [];
      for (const commit of commits) {
        const changes = byCommit.get(commit);
        if (changes === undefined) break;
        putLast(commit, changes);
        known.push(changes);
      }
      return known;
    },
  };
}
