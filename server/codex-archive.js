// @ts-check
// A side conversation archived in Codex's terminal, as Codex archives it: Ctrl+C in it, and yes to what Codex asks then —
// by two buttons in the side conversation's column, or, since 0.179, by a list drawn over both columns. No is chosen first
// in either: Enter goes only once yes is.
import { briefLooks, settleOn } from './agent-terminal.js';
import { codexColumns, codexDraft } from './codex-screen.js';

/** The question over its buttons, broken into lines as the column is wide. */
const buttonsQuestion = /Archive\s+“[^”]*”\?/;
const listQuestion = /Archive this session\?[^]*\d\. Yes, archive\b/;
/** The list's yes, the cursor on it. */
const yesChosen = /›\s*\d\. Yes, archive\b/;

/**
 * @param {import('./codex-terminal.js').CodexTerminal} terminal — the side conversation's, the keys going to it
 * @returns {Promise<import('../public/model/composer.js').ArchiveReply>}
 */
export async function archiveSide(terminal) {
  const screen = (await terminal.read()) ?? '';
  const draft = codexDraft(screen);
  // what it asks in the place of its box would take the key, and be declined
  if (draft === undefined) return { ok: false, error: 'asking' };
  // and a draft there would be all that it clears
  if (draft !== '' && !(await terminal.stash.makeRoom({ seen: screen }))) return { ok: false, error: 'not-taken' };
  if (!(await terminal.keys('ctrl+c'))) return { ok: false, error: 'send-failed' };
  const pane = { read: terminal.whole, wait: terminal.wait };
  const asked = await settleOn(pane, asksToArchive);
  if (asked === undefined) return { ok: false, error: 'not-taken' };
  const listed = listQuestion.test(asked);
  if (!yesChosen.test(asked) && !(await terminal.keys(listed ? 'down' : 'right'))) return { ok: false, error: 'send-failed' };
  // which button is chosen shows by its colour alone
  if ((await settleOn(pane, (screen) => (listed ? yesChosen.test(screen) : asksToArchive(screen)), briefLooks)) === undefined) return { ok: false, error: 'not-taken' };
  if (!(await terminal.keys('enter'))) return { ok: false, error: 'send-failed' };
  const alone = await settleOn(pane, (screen) => !asksToArchive(screen) && codexColumns(screen).side === undefined, briefLooks);
  return alone === undefined ? { ok: false, error: 'not-taken' } : { ok: true };
}

/**
 * Whether Codex asks whether to archive: in the side conversation's column, or over both.
 * @param {string} screen
 */
function asksToArchive(screen) {
  return listQuestion.test(screen) || buttonsQuestion.test(codexColumns(screen).side ?? '');
}
