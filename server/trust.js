// @ts-check
// Claude Code and Antigravity CLI (agy) ask, the first time they start in a folder, whether to trust it — a dialog of
// arrow keys and Enter that a phone cannot get through. An agent the viewer starts — in a new tab or workspace, or
// resuming a session — is started in a folder the user chose: the viewer answers yes for them.
import { setTimeout as delay } from 'node:timers/promises';
import { briefLooks, paneTerminal, settleOn } from './agent-terminal.js';

/**
 * @typedef {{ cursor: 'yes' | 'no' }} TrustDialog — where the cursor stands among the answers
 */

/** The question, as Claude Code 2, older Claude Code and agy ask it. */
const trustQuestion = /trust this folder|Do you trust the (?:files in this folder|contents of this project)/i;
/** An answer to it: yes or no, and ahead of that Claude Code's "❯" or agy's ">", where the cursor is. */
const answerLine = /^\s*(?<cursor>[❯>]?)\s+(?:\d+\.\s+)?(?<says>Yes|No), (?:I trust this folder|proceed|exit)\b/;
/** The lines under the answers that tell the keys: so many at most. */
const keyLines = 2;
/** The agent at work: its welcome or its prompt box's hint. */
const atWork = /Claude Code v\d|Welcome to Claude Code|for shortcuts/;

/**
 * The trust question on a pane's screen, if it is asked there. One with more under its answers than the keys is not: it stays in view
 * over an agent's box, or over what is asked next.
 * @param {string} screen
 * @returns {TrustDialog | undefined}
 */
export function trustDialogOf(screen) {
  if (!trustQuestion.test(screen)) return undefined;
  const lines = screen.split('\n').filter((line) => line.trim() !== '');
  const answers = lines.map((line) => answerLine.exec(line)?.groups);
  const isAsked = answers.slice(-1 - keyLines).some((answer) => answer !== undefined);
  const chosen = answers.findLast((answer) => answer !== undefined && answer.cursor !== '');
  if (!isAsked || chosen === undefined) return undefined;
  return { cursor: chosen.says === 'Yes' ? 'yes' : 'no' };
}

/** @typedef {{ looks: number, stepMs: number }} TrustPace — how many times the screen is looked at for the question, how far apart */

/** Half a minute. */
const watchedFor = { looks: 60, stepMs: 500 };
/** The keys that the question gets at most, lost ones among them. */
const mostKeys = 5;

/**
 * Watches a pane an agent was just started in: when it asks whether to trust the folder, the cursor goes to yes and Enter answers;
 * when it starts without asking, nothing is sent. The question is answered once it was there at two looks: Claude Code draws it twice, up
 * to a third of a second apart, and what is pressed before the second one is lost, or chooses no, where the cursor is again. The answer
 * waits for the pane's turn, for the question may be being answered on the page. If it is answered so, or its agent is gone, the watch
 * is over: what is asked there after that is asked of the user.
 * @param {import('./composer.js').RunHerdr} herdr
 * @param {Pick<import('./pane-turns.js').PaneTurns, 'takeIn'>} panes
 * @param {string} pane
 * @param {TrustPace} [pace]
 * @returns {Promise<'trusted' | 'not-asked' | 'gave-up'>}
 */
export async function acceptTrust(herdr, panes, pane, { looks, stepMs } = watchedFor) {
  let wasAsked = false;
  for (let look = 0; look < looks; look++) {
    // its last lines, though the pane is scrolled up in herdr
    const read = await herdr(['pane', 'read', pane, '--source', 'detection', '--format', 'text']);
    const screen = read.ok ? read.text : '';
    const isAsked = trustDialogOf(screen) !== undefined;
    if (isAsked && wasAsked) {
      const isAnswered = await panes.takeIn(pane, (held) => answerYes(paneTerminal(herdr, held)));
      return isAnswered === true ? 'trusted' : 'gave-up';
    }
    if (atWork.test(screen)) return 'not-asked';
    wasAsked = isAsked;
    await delay(stepMs, undefined, { ref: false });
  }
  return 'gave-up';
}

/**
 * The question answered yes, each key right after a look that shows it asked and where its cursor is. A key that nothing comes of is
 * lost, and goes again.
 * @param {import('./agent-terminal.js').PaneTerminal} terminal
 * @returns {Promise<boolean>} — false: it is not asked any more, or takes no keys
 */
async function answerYes({ lastLines, keys, wait }) {
  for (let sent = 0; sent < mostKeys; sent++) {
    const cursor = trustDialogOf((await lastLines()) ?? '')?.cursor;
    if (cursor === undefined || !(await keys(cursor === 'yes' ? 'enter' : 'down'))) return false;
    const next = cursor === 'yes' ? undefined : 'yes';
    const taken = await settleOn({ read: lastLines, wait }, (screen) => trustDialogOf(screen)?.cursor === next, briefLooks);
    if (cursor === 'yes' && taken !== undefined) return true;
  }
  return false;
}
