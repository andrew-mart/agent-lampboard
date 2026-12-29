// @ts-check
// Why a command from the page was not carried out in its session's terminal: the words the viewer tells it in (server/composer.js),
// and the page reads it by. That the session is in no pane stands in the way of every command; each has reasons of its own
// besides. What the reader is told of a reason stands with the rest that is said of the command.
import { isRecord } from './narrow.js';

/** Why a session is in no pane that the viewer could type into. The status of one that its agent has open is told with it. */
export const noPane = /** @type {const} */ ({
  alone: [
    'herdr-missing', // herdr is not installed
    'offline', // no agent has the session open
  ],
  withStatus: [
    'no-herdr', // herdr does not answer, or does not tell what a pane runs where the session may be
    'outside-herdr', // it is in front of no pane of herdr's, or of one not told apart from others
    'parked', // Claude Code moved it to the background, and its terminal shows its agents view or another session
  ],
});

const inNoPane = /** @type {const} */ ([...noPane.alone, ...noPane.withStatus]);

/** By the composer's names for the commands. A reason that means the same in several is explained at the first. */
export const refusals = /** @type {const} */ ({
  send: [
    ...inNoPane,
    'empty', // there are no words, or, the agent's queue being sent on, nothing waits in it
    'asking', // the agent asks something in its box's place, or has a menu there
    'subagent', // Codex's terminal shows a sub-agent's thread, which takes no input
    'side', // it shows a side conversation in the thread's place
    'box-not-empty', // the box holds what the page did not type
    'not-typed', // the text never showed in the box
    'partial-draft', // Codex took its beginning alone
    'not-sent', // it stands in the box: the key did not send it
    'not-taken', // Codex did not take it, and it was taken out of the box again
    'model-unavailable', // Claude Code's list of models did not open
    'send-failed', // a key did not go in: the pane closed, its agent is no longer in front there, or herdr did not take it
  ],
  interrupt: [
    ...inNoPane, 'asking', 'send-failed',
    'box-not-cleared', // the prompt came back into the terminal's box, and could not be taken out of it
  ],
  clearInput: [
    ...inNoPane, 'asking', 'subagent', 'side', 'send-failed',
    'input-changed', // someone is typing there
    'box-not-cleared',
  ],
  takeBackQueue: [
    ...inNoPane, 'empty', 'asking', 'subagent', 'side', 'box-not-empty', 'send-failed',
    'queue-changed', // the last message is not the one the page offered to edit
    'not-taken', // the messages did not show in the terminal's box, or not whole
    'box-not-cleared', // they did, and stay there
  ],
  archiveSide: [
    ...inNoPane, 'asking', 'send-failed',
    'not-taken', // Codex did not ask whether to archive it, or did not do it
  ],
  btw: [
    ...inNoPane, 'empty', 'box-not-empty',
    'side-open', // Codex has a side conversation open already
    'screen-unreadable', // no box is made out on the screen: a menu stands there, or a question
    'not-asked', // the agent opened nothing for the question
    'no-answer',
    'answer-unreadable',
    'panel-closed', // no panel is open for the question to read its answer off
  ],
  answer: [
    ...inNoPane, 'send-failed',
    'no-dialog', // the terminal shows that dialog no more: answered there, or gone, or changed
    'box-not-empty', // the dialog waits for a draft in the terminal's box to be gone, and the agent does not keep that
  ],
  rewind: [
    ...inNoPane, 'subagent', 'screen-unreadable', 'box-not-cleared',
    'busy', // the keys would go into the turn under way
    'not-listed', // the conversation goes back to no such message
    'menu-not-shown',
    'message-not-found', // the menu shows no such message
    'no-code-changes',
    'option-not-found', // the agent does not offer what was chosen
    'not-finished', // how far it went nobody knows
  ],
});

/** @typedef {(typeof noPane.alone)[number]} NoPaneAlone */
/** @typedef {(typeof noPane.withStatus)[number]} NoPaneWithStatus */
/** @typedef {typeof refusals} Refusals */
/** @typedef {keyof Refusals} TerminalCommand */
/** @template {TerminalCommand} Command @typedef {Refusals[Command][number]} Refusal */
/** @template {TerminalCommand} Command @typedef {{ ok: false, error: Refusal<Command> }} Refused */

/**
 * The viewer's refusal of a command.
 * @template {string} Reason
 * @param {unknown} json — its reply
 * @param {readonly Reason[]} reasons — the command's
 * @returns {{ ok: false, error: Reason } | undefined} — none: it did not refuse, or for no reason of the command's
 */
export function readRefusal(json, reasons) {
  const told = isRecord(json) && json.ok === false ? json.error : undefined;
  const error = reasons.find((reason) => reason === told);
  return error === undefined ? undefined : { ok: false, error };
}
