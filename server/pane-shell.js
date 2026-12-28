// @ts-check
// The shell of a herdr pane: a command run at its prompt, and what runs over it — an agent, an editor — ended, the shell
// left there.
import { setTimeout as delay } from 'node:timers/promises';
import { overShell, shellAtPrompt, succeeded } from './herdr.js';

/** A shell an agent was ended over shows its prompt within a few seconds. */
export const shellStepMs = 150;
export const shellLooks = 30;
/** A new one may take longer: a computer just started reads its start-up files for the first time. */
const promptLooks = 100;

/**
 * @param {import('./composer.js').RunHerdr} herdr
 * @param {string} pane
 */
export function paneShell(herdr, pane) {
  const processes = () => herdr(['pane', 'process-info', '--pane', pane]);
  /** What runs over the shell; nothing when herdr does not tell the shell. */
  const running = async () => {
    const info = await processes();
    return succeeded(info) ? overShell(info.json) : [];
  };
  /** The shell shows something, its prompt, and nothing runs over it: what it starts with, an agent on its way out. */
  const atItsPrompt = async () => {
    for (let look = 0; look < promptLooks; look++) {
      const screen = await herdr(['pane', 'read', pane, '--source', 'visible', '--format', 'text']);
      if (screen.ok && screen.text.trim() !== '' && (await running()).length === 0) return true;
      await delay(shellStepMs);
    }
    return false;
  };
  return {
    running,
    /**
     * A command typed at the shell's prompt, and Enter. What is typed before may be lost, or taken by what runs over the shell.
     * @param {string} command
     * @returns {Promise<number | undefined>} — when, ms; none: the prompt never came, or herdr did not take the keys
     */
    async run(command) {
      if (!(await atItsPrompt())) return undefined;
      const at = Date.now();
      const taken = succeeded(await herdr(['pane', 'send-text', pane, command])) && succeeded(await herdr(['pane', 'send-keys', pane, 'enter']));
      return taken ? at : undefined;
    },
    /**
     * A line someone left unfinished at the prompt given up, as Ctrl+C does it in every shell: it stays in view, and is not run
     * with the command typed next.
     * @returns {Promise<boolean>} — false: herdr did not take the key
     */
    giveUpLine: async () => succeeded(await herdr(['pane', 'send-keys', pane, 'ctrl+c'])),
    /** @returns {Promise<boolean | undefined>} — whether nothing runs over the shell; none: herdr does not tell */
    async isAtPrompt() {
      const info = await processes();
      return succeeded(info) ? shellAtPrompt(info.json) : undefined;
    },
    /**
     * All that runs over the shell ended.
     * @param {(pid: number) => Promise<boolean>} endProcess
     * @returns {Promise<boolean>} — false: nothing is known to run over it, or a process did not end
     */
    async clear(endProcess) {
      const pids = await running();
      for (const pid of pids) if (!(await endProcess(pid))) return false;
      return pids.length > 0;
    },
  };
}
