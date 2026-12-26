// @ts-check
// The shell of a herdr pane: a command run at its prompt, and what runs over it — an agent, an editor — ended, the shell
// left there.
import { setTimeout as delay } from 'node:timers/promises';
import { overShell, shellAtPrompt, succeeded } from './herdr.js';

/** A shell shows its prompt within a few seconds — a new tab's, and one an agent was ended over. */
export const shellStepMs = 150;
export const shellLooks = 30;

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
  return {
    running,
    /**
     * A command typed once the shell shows its prompt — what is typed before it may be lost — and Enter.
     * @param {string} command
     * @returns {Promise<number | undefined>} — when, ms; none: herdr did not take the keys
     */
    async run(command) {
      for (let look = 0; look < shellLooks; look++) {
        const screen = await herdr(['pane', 'read', pane, '--source', 'visible', '--format', 'text']);
        if (screen.ok && screen.text.trim() !== '') break;
        await delay(shellStepMs);
      }
      const at = Date.now();
      const taken = succeeded(await herdr(['pane', 'send-text', pane, command])) && succeeded(await herdr(['pane', 'send-keys', pane, 'enter']));
      return taken ? at : undefined;
    },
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
