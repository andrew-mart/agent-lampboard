// @ts-check
// herdr's commands: all that the page has done to herdr's tabs, workspaces and panes, to the sessions that run in them, and to
// the groups the viewer lists the workspaces in. Each is described here once, for both sides: what goes with it and how that
// is read from outside, and what comes of it. The page asks its viewer for one (public/view/herdr-catch-up.js: carryOut), and
// the viewer's view of herdr carries it out (server/herdr-view.js). A new command is a line here, and there what does it.
import { compactAtOf } from './agy-compact.js';
import { iconValue, parseIcon } from './icon-choice.js';
import { isPaneId, isSessionId, isTabId, isWorkspaceId } from './ids.js';
import { isRecord, text as textOf } from './narrow.js';

/** Where the viewer is asked for a command: this, and its name. */
export const commandsAddress = '/api/herdr/';

/** What a new tab can start with: the shell, ordinary Claude Code, Claude Code through GPT, Codex, or Antigravity CLI. */
const tabStarts = /** @type {const} */ (['shell', 'claude', 'claude-gpt', 'codex', 'agy']);
/** What a session restarts in: the launcher it ran in, or for Claude Code's its ordinary one, or the one through GPT. */
const launchers = /** @type {const} */ (['as-it-ran', 'claude', 'claude-gpt']);

/**
 * @typedef {typeof tabStarts[number]} TabStart
 * @typedef {typeof launchers[number]} RestartLauncher
 */

/**
 * What comes of a command that is not known to be done.
 * @template {string} [Reason=never] - why not, where the command has reasons of its own
 * @typedef {{ ok: false, error: Reason | 'failed' | 'no-answer' }} NotDone — failed: herdr did not do it; no-answer: the page
 *   heard nothing of it, and it may be done all the same
 */
/**
 * What comes of a command.
 * @typedef {{ ok: true } | NotDone<'empty'>} Done — empty: a name of nothing but spaces
 * @typedef {{ ok: true, target: string } | NotDone<'no-folder'>} NewTab — target: its page address; no-folder: the folder it
 *   was to open in is not there
 * @typedef {{ ok: true, target: string } | NotDone<'empty' | 'no-folder' | 'not-created'>} NewWorkspace — target: its first
 *   pane's page address; not-created: its folder could not be made
 * @typedef {{ from: string, to: string }} PaneMoved — a pane's id before, and the new one herdr gave it
 * @typedef {{ ok: true } | (NotDone & { why?: string })} TabActed — why: what the plugin says of its failure
 * @typedef {{ ok: true, panes: readonly PaneMoved[] } | NotDone} TabMoved — panes: the tab's, but for those herdr told no new
 *   id of
 */

/** What a reader gives for what it cannot read: the command is refused. */
const unread = Symbol('unread');

/**
 * Reads a part of a command as it comes from outside.
 * @template Part
 * @typedef {(told: unknown) => Part | typeof unread} Reader
 */

/** @type {Reader<string>} */
const text = (told) => textOf(told) ?? unread;
/** @type {Reader<boolean>} */
const flag = (told) => (typeof told === 'boolean' ? told : unread);
/** @param {(told: unknown) => told is string} isOne @returns {Reader<string>} */
const idBy = (isOne) => (told) => (isOne(told) ? told : unread);
/** @template {string} One @param {readonly One[]} ones @returns {Reader<One>} */
const oneOf = (ones) => (told) => ones.find((one) => one === told) ?? unread;
/** One that may be none: null tells so. @template Part @param {Reader<Part>} read @returns {Reader<Part | null>} */
const orNull = (read) => (told) => (told === null ? null : read(told));
/** One that may be left out. @template Part @param {Reader<Part>} read @returns {Reader<Part | undefined>} */
const optional = (read) => (told) => (told === undefined ? undefined : read(told));

const tabId = idBy(isTabId);
const paneId = idBy(isPaneId);
const workspaceId = idBy(isWorkspaceId);
const sessionId = idBy(isSessionId);
/** A group's name heads its workspaces in the sidebar: it is so long at most. @type {Reader<string>} */
const groupName = (told) => (typeof told === 'string' && told.length <= 60 ? told : unread);
/** A place between the others as they stand: 0 before the first. @type {Reader<number>} */
const place = (told) => (typeof told === 'number' && Number.isSafeInteger(told) && told >= 0 ? told : unread);
/** @type {Reader<string>} */
const icon = (told) => {
  const known = typeof told === 'string' ? parseIcon(told) : undefined;
  return known === undefined ? unread : iconValue(known);
};
/** Where agy compacts a conversation. It is typed into a shell, so nothing but a threshold passes. @type {Reader<string>} */
const threshold = (told) => compactAtOf(told) ?? unread;

/** @template {Reader<unknown>} One @typedef {Exclude<ReturnType<One>, typeof unread>} Read */
/**
 * The parts of a command as read; one that may be undefined may be left out.
 * @template {Readonly<Record<string, Reader<unknown>>>} Readers
 * @typedef {{ [Part in keyof Readers as undefined extends Read<Readers[Part]> ? never : Part]: Read<Readers[Part]> }
 *   & { [Part in keyof Readers as undefined extends Read<Readers[Part]> ? Part : never]?: Read<Readers[Part]> }} PartsRead
 */
/**
 * @template {Readonly<Record<string, Reader<unknown>>>} Readers
 * @template Reply
 * @param {Readers} readers — of its parts, by their names
 * @param {(json: unknown) => Reply} reply — reads what the viewer replies
 */
const command = (readers, reply) => ({
  /** @param {unknown} told @returns {{ parts: PartsRead<Readers> } | { refusal: string }} */
  read(told) {
    /** @type {Record<string, unknown>} */
    const parts = {};
    for (const [name, read] of Object.entries(readers)) {
      const part = read(isRecord(told) ? told[name] : undefined);
      if (part === unread) return { refusal: `Bad ${name}` };
      parts[name] = part;
    }
    // each part is what its own reader gave: that is lost to the type checker in a loop over their names
    return { parts: /** @type {PartsRead<Readers>} */ (parts) };
  },
  reply,
});

const commands = {
  // label: the whole name, its icon — an emoji — and its session's id ahead where it has them
  renameTab: command({ tab: tabId, label: text }, done),
  closeTab: command({ tab: tabId }, done),
  // herdr itself goes to the tab, its workspace with it
  focusTab: command({ tab: tabId }, done),
  // among the tabs of its workspace
  moveTab: command({ tab: tabId, place }, done),
  moveTabToWorkspace: command({ tab: tabId, workspace: workspaceId }, tabMoved),
  setTabLamps: command({ tab: tabId, lamps: oneOf(/** @type {const} */ (['on', 'off'])) }, done),
  // beside a tab, in its folder unless another is told; with no label herdr numbers it
  createTab: command({ tab: tabId, start: oneOf(tabStarts), label: optional(text), folder: optional(text) }, newTab),
  // its session forked into the copy
  duplicateTab: command({ tab: tabId }, newTab),
  // one with nothing running in it goes on with its conversation
  continueTab: command({ tab: tabId }, done),
  // what a plugin of herdr's has to be done on it: over once that has ended
  runTabAction: command({ tab: tabId, plugin: text, action: text }, tabActed),

  // create: its folder too, when it is not there
  createWorkspace: command({ label: text, folder: text, start: oneOf(tabStarts), create: flag }, newWorkspace),
  renameWorkspace: command({ workspace: workspaceId, label: text }, done),
  // one that its name cannot hold; null: at random again
  setWorkspaceIcon: command({ workspace: workspaceId, icon: orNull(icon) }, done),
  closeWorkspace: command({ workspace: workspaceId }, done),
  moveWorkspace: command({ workspace: workspaceId, place }, done),
  // out of the page's list, open as it is
  hideWorkspace: command({ workspace: workspaceId }, done),
  showWorkspace: command({ workspace: workspaceId }, done),
  // a group that is not there is made; null: in none
  groupWorkspace: command({ workspace: workspaceId, group: orNull(groupName) }, done),
  renameGroup: command({ group: groupName, name: groupName }, done),
  // null: after them all
  moveGroup: command({ group: groupName, before: orNull(groupName) }, done),

  // out of the page's list until its agent changes state
  hidePane: command({ pane: paneId }, done),
  showHiddenPanes: command({}, done),

  // its agent ends in its tab and starts again there; variables: the viewer's own set ahead of it, or none; compactAt: from now
  // on, for agy — null: where agy has it; left out: where it did
  restartSession: command(
    { session: sessionId, variables: oneOf(/** @type {const} */ (['given', 'none'])), launcher: oneOf(launchers), compactAt: optional(orNull(threshold)) },
    done,
  ),
  // its agent ends, the tab left at its shell
  exitSession: command({ session: sessionId }, done),
  // one closed goes on where it ran
  reopenSession: command({ session: sessionId }, newTab),
};

/** @typedef {keyof typeof commands} CommandName */
/**
 * What goes with a command, by the names of its parts.
 * @template {CommandName} Name
 * @typedef {Extract<ReturnType<(typeof commands)[Name]['read']>, { parts: unknown }>['parts']} PartsOf
 */
/**
 * What comes of it.
 * @template {CommandName} Name
 * @typedef {ReturnType<(typeof commands)[Name]['reply']>} ReplyOf
 */
/** @typedef {<Name extends CommandName>(name: Name, parts: PartsOf<Name>) => Promise<ReplyOf<Name>>} CarryOut */
/** @typedef {{ [Name in CommandName]: (parts: PartsOf<Name>) => Promise<ReplyOf<Name>> }} HerdrCommands — what does each */

// Object.keys gives them as any strings; they are the names of the commands above
export const commandNames = /** @type {readonly CommandName[]} */ (Object.keys(commands));

/**
 * A command asked for from outside.
 * @param {string} name
 * @param {unknown} told — what goes with it
 * @returns {{ name: CommandName, parts: PartsOf<CommandName> } | { refusal: string } | undefined} — none: there is no such command
 */
export function readCommand(name, told) {
  const known = commandNames.find((one) => one === name);
  if (known === undefined) return undefined;
  const asked = commands[known].read(told);
  return 'parts' in asked ? { name: known, parts: asked.parts } : asked;
}

/**
 * What the viewer replied to a command.
 * @template {CommandName} Name
 * @param {Name} name
 * @param {unknown} json
 * @returns {ReplyOf<Name>}
 */
export function readReply(name, json) {
  // the command's own reader: that it gives its own reply the type checker does not follow through the name
  return /** @type {ReplyOf<Name>} */ (commands[name].reply(json));
}

/** What is said of a command that nothing was heard of. */
export const unheard = 'The viewer did not answer: it may be done all the same.';

/**
 * What is said of a command that is not known to be done.
 * @param {NotDone<string>} outcome
 * @param {string} words — for one that herdr did not do
 */
export const whyNotDone = ({ error }, words) => (error === 'no-answer' ? unheard : words);

/** @param {unknown} json @returns {Done} */
function done(json) {
  return isRecord(json) && json.ok === true ? { ok: true } : notDone(json, ['empty']);
}

/** @param {unknown} json @returns {NewTab} */
function newTab(json) {
  const target = targetIn(json);
  return target === undefined ? notDone(json, ['no-folder']) : { ok: true, target };
}

/** @param {unknown} json @returns {NewWorkspace} */
function newWorkspace(json) {
  const target = targetIn(json);
  return target === undefined ? notDone(json, ['empty', 'no-folder', 'not-created']) : { ok: true, target };
}

/** @param {unknown} json @returns {string | undefined} — the page address of what was opened */
function targetIn(json) {
  return isRecord(json) && json.ok === true ? textOf(json.target) : undefined;
}

/** @param {unknown} json @returns {TabMoved} */
function tabMoved(json) {
  if (!isRecord(json) || json.ok !== true || !Array.isArray(json.panes)) return notDone(json, []);
  /** @type {PaneMoved[]} */
  const panes = [];
  for (const { from, to } of json.panes.filter(isRecord)) if (typeof from === 'string' && typeof to === 'string') panes.push({ from, to });
  return { ok: true, panes };
}

/** What came of something done on a tab, or on the session in it, with the viewer's words of why not. @param {unknown} json @returns {TabActed} */
export function tabActed(json) {
  if (isRecord(json) && json.ok === true) return { ok: true };
  const why = isRecord(json) ? textOf(json.why) : undefined;
  return { ...notDone(json, []), ...(why === undefined ? {} : { why }) };
}

/**
 * @template {string} Reason
 * @param {unknown} json
 * @param {readonly Reason[]} reasons — those of the command's own
 * @returns {NotDone<Reason>}
 */
function notDone(json, reasons) {
  // only the viewer says that something was not done: a login in front of it may have answered in its place
  if (!isRecord(json) || json.ok !== false) return { ok: false, error: 'no-answer' };
  return { ok: false, error: reasons.find((reason) => reason === json.error) ?? 'failed' };
}
