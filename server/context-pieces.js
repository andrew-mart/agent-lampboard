// @ts-check
// The pieces of a context as the records of an agent have them, each with its text. Each agent writes them down in its own way
// (claude-context.js, codex-context.js); what they come to is told here.
import { isRecord, text } from '../public/model/narrow.js';
import { summarizeCall } from '../public/model/tool.js';

/**
 * A piece of the context with its text.
 * @typedef {object} TextPiece
 * @property {import('./context-ledger.js').PieceKind} kind
 * @property {string} name
 * @property {string} text
 * @property {string} [owner] Whose it is: "skill:tdd", "server:docs", "rules:/shop/CLAUDE.md", "hook:Stop:node x.js", "agent:Plan".
 * @property {string} [path] The file that it is of.
 * @property {string} [tool] The tool that was called, or gave it.
 * @property {string} [call] The tool call that it came with, by its id.
 * @property {number} [images] How many pictures are in it.
 * @property {true} [isJson] It is a tool's definition, which takes fewer tokens than other texts of its length.
 * @property {true} [isSealed] Its text cannot be read: it takes what the others leave.
 * @property {true} [isOpened] It is the text of a skill, not its line in the list.
 * @property {true} [isError] The tool that gave it failed.
 * @property {readonly string[]} [opens] The skills whose texts a tool was called to read, by the names of their folders.
 * @property {import('./context-reading.js').TextSource} [source] Where its text is, for one that is told with a later record than its own.
 * @property {string} [why] What brought it: "start", "compaction", "resume" or "change" for a file that changed and was read anew, or
 *   the file that was read; of a hook the tool that it ran for.
 *
 * @typedef {Pick<TextPiece, 'name' | 'tool' | 'owner' | 'path' | 'opens'>} Call — what a tool was given, in short
 *
 * A hook that ran, as far as it is written down. call: the tool call that it ran for.
 * @typedef {{ owner: string, name: string, why: string, call?: string, ms: number | undefined, isFailed: boolean }} Ran
 *
 * @typedef {{ type: 'start' | 'added', pieces: readonly TextPiece[] }} TextsCame
 * @typedef {Omit<import('./context-ledger.js').Answer, 'pieces'> & { pieces: readonly TextPiece[] }} TextAnswer
 * @typedef {{ type: 'ran', hook: Ran }} HookEvent
 * @typedef {{ type: 'called', call: Ran }} CallEvent — a call to an MCP server that is told apart from the context: owner is the server
 * @typedef {{ type: 'touched', paths: readonly string[] }} TouchedEvent — the files and folders that a tool was given; some of them, from a
 *   command, may not be there
 *
 * How MCP servers stood by then. gone: tools there are no more.
 * @typedef {object} ServersEvent
 * @property {'servers'} type
 * @property {readonly { key: string, name: string, error: string }[]} failed
 * @property {readonly { key: string, name: string }[]} pending
 * @property {readonly { key: string, tool: string }[]} gone
 *
 * @typedef {HookEvent | CallEvent | TouchedEvent | ServersEvent} AsideEvent — what has to do with the harness, and not with the context
 * @typedef {TextsCame | TextAnswer | import('./context-ledger.js').Compacted | AsideEvent} TextEvent
 */

/** The text of a skill, where a tool is given its path: the folder is named as the skill is. */
const skillText = /([^\\/"'`\s*?$<>|{}]+)[\\/]+SKILL\.md/g;

/** A tool of an MCP server by its name: the server's comes as its tools' names have it. */
const mcpTool = /^mcp__(.+?)__(.+)$/;

/** @param {string} name */
export function skillOwner(name) {
  return `skill:${name}`;
}

/**
 * What the context has of a tool: one of the agent's own, or of an MCP server.
 * @param {string} name
 * @param {string} content
 * @returns {TextPiece}
 */
export function toolPiece(name, content) {
  const [, server, tool = name] = mcpTool.exec(name) ?? [];
  return server === undefined ? { kind: 'tools', name, text: content } : { kind: 'mcp', name: tool, text: content, owner: `server:${server}`, tool: name };
}

/** What a tool was given, in short: the file, the command's words, the skill. @param {string} name @param {unknown} input @returns {Call} */
export function callOf(name, input) {
  const { family, label, target } = summarizeCall(name, input);
  const fields = isRecord(input) ? input : {};
  const path = text(fields.file_path) ?? text(fields.notebook_path);
  const owner = family === 'skill' ? skillOwner(target) : family === 'mcp' ? toolPiece(name, '').owner : undefined;
  // a command has its description for a name, where it was given one
  const shown = target === '' || (family === 'shell' && label !== name) ? label : target;
  const opens = family === 'shell' || family === 'read' ? [...new Set([...JSON.stringify(fields).matchAll(skillText)].map(([, skill = '']) => skill))] : [];
  return { name: shown, tool: name, ...(owner === undefined ? {} : { owner }), ...(path === undefined ? {} : { path }), ...(opens.length === 0 ? {} : { opens }) };
}

/** @param {string} path @param {string} content @param {string} why — what brought them @returns {TextPiece} */
export function rulesPiece(path, content, why) {
  return { kind: 'rules', name: path, text: content, owner: `rules:${path}`, path, why };
}

/**
 * Cuts a text into the parts that are of different sources, and the words around them. A part may be quoted there line by line, as
 * Claude Code does with the memory; of one that is there in other words as much is taken off the words around, not to count it twice.
 * @param {string} whole
 * @param {readonly TextPiece[]} parts — in the order they stand in it
 * @param {Pick<TextPiece, 'kind' | 'name'>} around
 * @returns {readonly TextPiece[]}
 */
export function cutOut(whole, parts, around) {
  let rest = '';
  let from = 0;
  let reworded = 0;
  for (const { text: own } of parts) {
    const found = [own, quoted(own)].map((form) => ({ at: whole.indexOf(form, from), length: form.length })).find(({ at }) => at !== -1);
    if (found === undefined) reworded += own.length;
    else {
      rest += whole.slice(from, found.at);
      from = found.at + found.length;
    }
  }
  rest += whole.slice(from);
  return [...parts, { ...around, text: rest.slice(0, Math.max(0, rest.length - reworded)) }];
}

/** @param {string} words */
function quoted(words) {
  return words.split('\n').map((line) => `> ${line}`).join('\n');
}

/** @param {unknown} value @returns {readonly Record<string, unknown>[]} */
export function recordsIn(value) {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}
