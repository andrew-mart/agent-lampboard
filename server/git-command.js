// @ts-check
// git run as a program with its arguments, no shell; it takes no lock: the session's own git may be at work in the same
// folder.
import { execFile } from 'node:child_process';

/**
 * @typedef {{ ok: true, out: string } | { ok: false, why: 'no-git' | 'stopped' | 'refused' }} GitReply — no-git: there
 *   is no git program; stopped: its time was up, or nobody waits for it any more; refused: git itself said no
 */

/** Paths as they are, not quoted, and taken as they are — no pattern; a repository owned by another user — a
 * container's mount — is read all the same. */
const gitSettings = ['-c', 'core.quotepath=off', '-c', 'safe.directory=*', '--no-optional-locks', '--literal-pathspecs'];
const maxGitOutput = 32 * 1024 * 1024;

/**
 * @param {string} dir — the folder git runs in
 * @param {readonly string[]} args
 * @param {{ timeoutMs?: number, signal?: AbortSignal, input?: string }} [options] - timeoutMs: when it is stopped, unless done;
 *   signal: aborted once nobody waits for the answer; input: what it is given to read
 * @returns {Promise<GitReply>}
 */
export function git(dir, args, { timeoutMs = 15_000, signal, input } = {}) {
  return new Promise((resolve) => {
    const { stdin } = execFile('git', [...gitSettings, ...args], { cwd: dir, timeout: timeoutMs, ...(signal && { signal }), maxBuffer: maxGitOutput, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (error, stdout) => {
      if (error === null) resolve({ ok: true, out: stdout });
      else resolve({ ok: false, why: error.code === 'ENOENT' ? 'no-git' : error.killed === true || signal?.aborted === true ? 'stopped' : 'refused' });
    });
    if (input === undefined) return;
    // it may end before it has read all: why, it tells by its end
    stdin?.on('error', () => undefined);
    stdin?.end(input);
  });
}

/**
 * The repository's top folder.
 * @param {string} dir — a folder in it, at any depth
 * @returns {Promise<{ ok: true, root: string } | { ok: false, error: 'no-git' | 'not-a-repository' }>}
 */
export async function repositoryTop(dir) {
  const top = await git(dir, ['rev-parse', '--show-toplevel']);
  if (top.ok) return { ok: true, root: top.out.trim() };
  return { ok: false, error: top.why === 'no-git' ? 'no-git' : 'not-a-repository' };
}
