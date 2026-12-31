// @ts-check
// The model that makes up the names of the sessions (naming.js): the cheapest one, without thinking, asked through the Claude Code
// that is installed, on its user's account. It gets the rules of its user's (--name-rules) and the question, and nothing else.
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { endTree, startProgram } from './program.js';

/** A name is there in two to five seconds. */
const answerMs = 60_000;

/** No tools, no settings, hooks or MCP servers of its user's, and no session left behind for the lists of them. */
const modelArgs = ['-p', '--model', 'haiku', '--effort', 'low', '--restricted', '--strict-mcp-config', '--tools', '', '--no-session-persistence'];

/**
 * The variables that Claude Code is not to have. Those of a gateway lead to where there is no cheap model; the others are of the
 * session that the viewer was started from.
 */
const notForModel = /^(?:ANTHROPIC_|CLAUDECODE$|CLAUDE_EFFORT$|CLAUDE_PID$|CLAUDE_CODE_(?:SESSION|CHILD|MESSAGING|ENTRYPOINT|EXECPATH))/;

/**
 * @param {{ rules: string, env: NodeJS.ProcessEnv, program?: string, withinMs?: number }} how — rules: the file with what a name is to be
 *   like; program: Claude Code's
 * @returns {import('./naming.js').NamingParts['ask']}
 */
export function createNamingModel({ rules, env, program = claudeProgram(), withinMs = answerMs }) {
  const own = Object.fromEntries(Object.entries(env).filter(([name]) => !notForModel.test(name)));
  return (question, signal) =>
    new Promise((resolve, reject) => {
      // in the folder of temporary files: there is no CLAUDE.md in it
      const child = startProgram([program, ...modelArgs, '--system-prompt-file', rules], { folder: tmpdir(), env: { ...own, MAX_THINKING_TOKENS: '0' } });
      let answer = '';
      let complaint = '';
      child.stdout.setEncoding('utf8').on('data', (/** @type {string} */ chunk) => (answer += chunk));
      child.stderr.setEncoding('utf8').on('data', (/** @type {string} */ chunk) => (complaint += chunk));
      /** @param {string} why @param {unknown} [cause] */
      const fail = (why, cause) => {
        reject(new Error(`${program} -p failed: ${why}`, cause === undefined ? {} : { cause }));
        endTree(child);
      };
      const timer = setTimeout(() => fail(`no answer in ${withinMs / 1000} s`), withinMs);
      const giveUp = () => fail('the viewer is closing');
      signal.addEventListener('abort', giveUp, { once: true });
      child.on('error', (error) => fail(error.message, error));
      child.on('close', (code) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', giveUp);
        if (code === 0) resolve(answer);
        else fail((complaint || answer).trim() || `exit code ${code}`);
      });
      child.stdin.on('error', () => undefined); // it ended without reading the question: its exit tells why
      child.stdin.end(question);
    });
}

/** Claude Code where its installer puts it, which may not be on the PATH that the viewer has; else the one found there. */
function claudeProgram() {
  const installed = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return existsSync(installed) ? installed : 'claude';
}
