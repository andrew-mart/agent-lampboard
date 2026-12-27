// @ts-check
// herdr's commands: all that the page has done to herdr's tabs, workspaces and panes, to the sessions that run in them, and to
// the groups the viewer lists the workspaces in. Each is described here once, for both sides: what goes with it and how that
// is read from outside, and what comes of it. The page asks its viewer for one (public/view/herdr-catch-up.js: carryOut), and the viewer's
// view of herdr carries it out (server/herdr-view.js). A new command is a line here, and there what does it.
import { compactAtOf } from './agy-compact.js';
import { iconValue, parseIcon } from './icon-choice.js';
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
 * What comes of a command. A reply of no known shape, or none — the viewer out of reach — is a command that failed.
 * @typedef {{ ok: true } | { ok: false, error: 'empty' | 'failed' }} Done — empty: a name of nothing but spaces; failed:
 *   herdr did not do it
 * @typedef {{ ok: true, target: string } | { ok: false, error: 'no-folder' | 'failed' }} NewTab — target: its page address;
 *   no-folder: the folder it was to open in is not there
 * @typedef {{ ok: true, target: string } | { ok: false, error: 'empty' | 'no-folder' | 'not-created' | 'failed' }} NewWorkspace
 *   — target: its first pane's page address; not-created: its folder could not be made
 * @typedef {{ from: string, to: string }} PaneMoved — a pane's id before, and the new one herdr gave it
 * @typedef {{ ok: true, panes: readonly PaneMoved[] } | { ok: false, error: 'failed' }} TabMoved — panes: the tab's, but for
 *   those herdr told no new id of
 */

/** What a reader gives for what it cannot read: the command is refused, in these words or in its own. */
class Unread {
  /** @param {string} [words] */
  constructor(words) {
    this.words = words;
  }
}
const unread = new Unread();

/**
 * Reads a part of a command as it comes from outside.
 * @template Part
 * @typedef {(told: unknown) => Part | Unread} Reader
 */

/** @type {Reader<string>} */
const text = (told) => textOf(told) ?? unread;
/** @type {Reader<boolean>} */
const flag = (told) => (typeof told === 'boolean' ? told : unread);
/** @param {RegExp} pattern @returns {Reader<string>} */
const like = (pattern) => (told) => (typeof told === 'string' && pattern.test(told) ? told : unread);
/** @template {string} One @param {readonly One[]} ones @returns {Reader<One>} */
const oneOf = (ones) => (told) => ones.find((one) => one === told) ?? unread;
/** One that may be none: null tells so. @template Part @param {Reader<Part>} read @returns {Reader<Part | null>} */
const orNull = (read) => (told) => (told === null ? null : read(told));
/**
 * One that may be left out: what it is then, and when it cannot be read.
 * @template Part
 * @template {string | boolean | undefined} Otherwise
 * @param {Reader<Part>} read
 * @param {Otherwise} otherwise
 * @returns {Reader<Part | Otherwise>}
 */
const orElse = (read, otherwise) => (told) => {
  const part = read(told);
  return part instanceof Unread ? otherwise : part;
};

/** An id of herdr's: a tab's, a pane's, a workspace's — w2:t1, w3D:pK, w2. */
const herdrId = like(/^[\w:-]{1,40}$/);
/** The id of a workspace, and no tab's: w2, w3D. */
const workspaceId = like(/^[\w-]{1,40}$/);
const sessionId = like(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
/** A group's name heads its workspaces in the sidebar: it is so long at most. @type {Reader<string>} */
const groupName = (told) => (typeof told === 'string' && told.length <= 60 ? told : unread);
/** A place between the others as they stand: 0 before the first. @type {Reader<number>} */
const place = (told) => (typeof told === 'number' && Number.isSafeInteger(told) && told >= 0 ? told : unread);
/** @type {Reader<string>} */
const icon = (told) => {
  const known = typeof told === 'string' ? parseIcon(told) : undefined;
  return known === undefined ? unread : iconValue(known);
};
/**
 * Where an agy session compacts from now on; null: where agy has it; left out: where it did. It is typed into a shell, so
 * nothing but a threshold passes.
 * @type {Reader<string | null | undefined>}
 */
const compactAt = (told) => (told === undefined || told === null ? told : (compactAtOf(told) ?? new Unread('Bad threshold to compact at')));

/** @template {Reader<unknown>} One @typedef {Exclude<ReturnType<One>, Unread>} Read */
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
 * @param {string} [refusal] - said when a part cannot be read
 */
const command = (readers, reply, refusal) => ({
  /** @param {unknown} told @returns {{ parts: PartsRead<Readers> } | { refusal: string }} */
  read(told) {
    /** @type {Record<string, unknown>} */
    const parts = {};
    for (const [name, read] of Object.entries(readers)) {
      const part = read(isRecord(told) ? told[name] : undefined);
      if (part instanceof Unread) return { refusal: part.words ?? refusal ?? `Bad ${name}` };
      parts[name] = part;
    }
    // each part is what its own reader gave: that is lost to the type checker in a loop over their names
    return { parts: /** @type {PartsRead<Readers>} */ (parts) };
  },
  reply,
});

const commands = {
  // label: the whole name, its icon — an emoji — and its session's id ahead where it has them
  renameTab: command({ tab: herdrId, label: text }, done, 'Bad tab name'),
  closeTab: command({ tab: herdrId }, done, 'Bad tab'),
  // herdr itself goes to the tab, its workspace with it
  focusTab: command({ tab: herdrId }, done, 'Bad tab'),
  // among the tabs of its workspace
  moveTab: command({ tab: herdrId, place }, done, 'Bad tab place'),
  moveTabToWorkspace: command({ tab: herdrId, workspace: workspaceId }, tabMoved, 'Bad tab or workspace'),
  setTabLamps: command({ tab: herdrId, lamps: oneOf(/** @type {const} */ (['on', 'off'])) }, done, 'Bad tab lamps'),
  // beside a tab, in its folder unless another is told; with no label herdr numbers it
  createTab: command({ tab: herdrId, start: oneOf(tabStarts), label: orElse(text, undefined), folder: orElse(text, undefined) }, newTab, 'Bad new tab'),
  // its session forked into the copy
  duplicateTab: command({ tab: herdrId }, newTab, 'Bad tab'),
  // one with nothing running in it goes on with its conversation
  continueTab: command({ tab: herdrId }, done, 'Bad tab'),

  // create: its folder too, when it is not there
  createWorkspace: command({ label: text, folder: text, start: oneOf(tabStarts), create: orElse(flag, false) }, newWorkspace, 'Bad new workspace'),
  renameWorkspace: command({ workspace: herdrId, label: text }, done, 'Bad workspace name'),
  // one that its name cannot hold; null: at random again
  setWorkspaceIcon: command({ workspace: herdrId, icon: orNull(icon) }, done, 'Bad workspace icon'),
  closeWorkspace: command({ workspace: herdrId }, done, 'Bad workspace'),
  moveWorkspace: command({ workspace: herdrId, place }, done, 'Bad workspace place'),
  // out of the page's list, open as it is
  hideWorkspace: command({ workspace: herdrId }, done, 'Bad workspace'),
  showWorkspace: command({ workspace: herdrId }, done, 'Bad workspace'),
  // a group that is not there is made; null: in none
  groupWorkspace: command({ workspace: herdrId, group: orNull(groupName) }, done, 'Bad workspace group'),
  renameGroup: command({ group: groupName, name: groupName }, done, 'Bad group name'),
  // null: after them all
  moveGroup: command({ group: groupName, before: orNull(groupName) }, done, 'Bad group place'),

  // out of the page's list until its agent changes state
  hidePane: command({ pane: herdrId }, done, 'Bad pane'),
  showHiddenPanes: command({}, done),

  // its agent ends in its tab and starts again there; variables: the viewer's own set ahead of it, or none
  restartSession: command(
    { session: sessionId, variables: orElse(oneOf(/** @type {const} */ (['given', 'none'])), 'given'), launcher: orElse(oneOf(launchers), 'as-it-ran'), compactAt },
    done,
    'Bad session id',
  ),
  // its agent ends, the tab left at its shell
  exitSession: command({ session: sessionId }, done, 'Bad session id'),
  // one closed goes on where it ran
  reopenSession: command({ session: sessionId }, newTab, 'Bad session id'),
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

/** @param {unknown} json @returns {Done} */
function done(json) {
  if (isRecord(json) && json.ok === true) return { ok: true };
  return { ok: false, error: isRecord(json) && json.error === 'empty' ? 'empty' : 'failed' };
}

/** @param {unknown} json @returns {NewTab} */
function newTab(json) {
  const target = targetIn(json);
  if (target !== undefined) return { ok: true, target };
  return { ok: false, error: isRecord(json) && json.error === 'no-folder' ? 'no-folder' : 'failed' };
}

/** @param {unknown} json @returns {NewWorkspace} */
function newWorkspace(json) {
  const target = targetIn(json);
  if (target !== undefined) return { ok: true, target };
  const error = isRecord(json) ? json.error : undefined;
  return { ok: false, error: error === 'empty' || error === 'no-folder' || error === 'not-created' ? error : 'failed' };
}

/** @param {unknown} json @returns {string | undefined} — the page address of what was opened */
function targetIn(json) {
  return isRecord(json) && json.ok === true ? textOf(json.target) : undefined;
}

/** @param {unknown} json @returns {TabMoved} */
function tabMoved(json) {
  if (!isRecord(json) || json.ok !== true || !Array.isArray(json.panes)) return { ok: false, error: 'failed' };
  /** @type {PaneMoved[]} */
  const panes = [];
  for (const { from, to } of json.panes.filter(isRecord)) if (typeof from === 'string' && typeof to === 'string') panes.push({ from, to });
  return { ok: true, panes };
}
