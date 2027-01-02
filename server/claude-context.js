// @ts-check
// What the records of a Claude Code transcript put into the context. Claude Code writes down all that the model is sent: the system
// prompt and the tools with a request, and in attachments what its program adds by itself, each with the text as the model gets it.
import { homedir } from 'node:os';
import { anchorLabel } from '../public/model/bookmarks.js';
import { rulesBrought } from '../public/model/entry.js';
import { count, isRecord, text } from '../public/model/narrow.js';
import { callOf, cutOut, recordsIn, rulesPiece, skillOwner, toolPiece } from './context-pieces.js';
import { pathsFrom, pathsNamed } from './named-paths.js';

/**
 * @typedef {import('./context-pieces.js').TextPiece} TextPiece
 * @typedef {import('./context-pieces.js').TextEvent} TextEvent
 */

/** How the text of a skill begins once it is opened. */
const skillFolder = /^Base directory for this skill: (.+)/;
/** What Claude Code writes as a user by itself, by how it begins. @type {readonly (readonly [RegExp, string])[]} */
const serviceWords = [
  [/^<task-notification>/, 'Background tasks'],
  [/^<(?:command-name|command-message|local-command-stdout|local-command-stderr|bash-input|bash-stdout|bash-stderr)>/, 'Commands typed in the terminal'],
];

/** What the attachments are called that come from Claude Code's program by itself. @type {Readonly<Record<string, string>>} */
const noteNames = {
  environment: 'Environment',
  model: 'Model',
  language: 'Language',
  date: 'Date',
  session_context: 'Account and git status',
  auto_mode: 'Permission mode',
  total_tokens_reminder: 'Tokens left',
  silent_turn_reminder: 'Reminders',
  critical_system_reminder: 'Reminders',
  edited_text_file: 'Files changed meanwhile',
  compact_file_reference: 'Files named after compaction',
  diagnostics: 'Diagnostics',
  task_status: 'Background tasks',
  queued_command: 'Background tasks',
};

// A reading of one transcript, record by record in its order: what a tool gave is told by the call before.
/** @param {{ computer?: import('./named-paths.js').OfComputer }} [options] - computer: whose paths its tools name */
export function createClaudeContext({ computer = { platform: process.platform, home: homedir() } } = {}) {
  /** The calls of tools, by their ids. @type {Map<string, import('./context-pieces.js').Call>} */
  const calls = new Map();
  /** The commands of the hooks that ran last, by the call and the event they ran for. @type {Map<string, string>} */
  const hookCommands = new Map();
  /** What the requests are made with besides the messages, by its hash. @type {Map<string, readonly TextPiece[]>} */
  const shapes = new Map();
  /** What the last of them has, until a request is made with it. @type {readonly TextPiece[]} */
  let waiting = [];
  /** @type {string | undefined} */
  let shapeNow;
  /** What brings the rules next that the whole session goes by. @type {'start' | 'compaction'} */
  let beginning = 'start';
  /** The tool call answered last: what a file brings with it follows the reading of it. */
  let lastCall = '';

  /** @param {Record<string, unknown>} attachment @param {string} rendered @returns {readonly TextPiece[]} */
  const attachmentPieces = (attachment, rendered) => {
    switch (attachment.type) {
      case 'instructions': {
        // the files are read once more as a session is taken up again, or as a hook asks for it: those that changed are given anew
        const why = attachment.changed !== true ? beginning : attachment.reason === 'session_start' ? 'resume' : 'change';
        return cutOut(rendered, recordsIn(attachment.files).map((file) => rulesPiece(String(file.path), text(file.content) ?? '', why)), { kind: 'rules', name: 'Words around the rules' });
      }
      case 'nested_memory':
        return [broughtBy(lastCall, String(attachment.path), rendered)];
      case 'skill_listing':
        return cutOut(rendered, listedSkills(text(attachment.content) ?? '', textsIn(attachment.names)), { kind: 'skills', name: 'Words around the list' });
      case 'invoked_skills':
        return cutOut(rendered, recordsIn(attachment.skills).map((skill) => ({ ...skillPiece(String(skill.name), text(skill.content) ?? ''), isOpened: /** @type {const} */ (true), why: 'compaction' })), { kind: 'skills', name: 'Words around the list' });
      case 'skill_mention':
        return [skillPiece(String(attachment.skillName), rendered)];
      case 'mcp_instructions_delta': {
        const blocks = textsIn(attachment.addedBlocks);
        return cutOut(rendered, textsIn(attachment.addedNames).map((name, at) => ({ kind: /** @type {const} */ ('mcp'), name, text: blocks[at] ?? '', owner: serverOwner(name) })), { kind: 'mcp', name: 'Words around the servers' });
      }
      case 'deferred_tools_delta': {
        const lines = textsIn(attachment.addedLines);
        return cutOut(rendered, textsIn(attachment.addedNames).map((name, at) => toolPiece(name, lines[at] ?? name)), { kind: 'tools', name: 'Words around the names' });
      }
      case 'deferred_tools_record':
        return recordsIn(attachment.entries).map(definitionPiece);
      case 'agent_listing_delta': {
        const lines = textsIn(attachment.addedLines);
        return cutOut(rendered, textsIn(attachment.addedTypes).map((name, at) => ({ kind: /** @type {const} */ ('agents'), name, text: lines[at] ?? '', owner: `agent:${name}` })), { kind: 'agents', name: 'Words around the list' });
      }
      case 'queued_command': {
        const isHuman = attachment.commandMode === 'prompt' && isRecord(attachment.origin) && attachment.origin.kind === 'human';
        return [isHuman ? { kind: 'prompts', name: anchorLabel(wordsOf(attachment.prompt)), text: rendered } : { kind: 'notes', name: 'Background tasks', text: rendered }];
      }
      case 'file':
        return [{ kind: 'prompts', name: String(attachment.filename), text: rendered, path: String(attachment.filename) }];
      default:
        return [String(attachment.type).startsWith('hook_') ? hookPiece(attachment, rendered) : { kind: 'notes', name: noteNames[String(attachment.type)] ?? String(attachment.type).replaceAll('_', ' '), text: rendered }];
    }
  };
  /** The rules of a folder, come with a file that was read in it. @param {string} call @param {string} path @param {string} rendered @returns {TextPiece} */
  const broughtBy = (call, path, rendered) => {
    const read = calls.get(call);
    return { ...rulesPiece(path, rendered, read?.path ?? read?.name ?? ''), ...(read === undefined ? {} : { call }) };
  };
  /** @param {Record<string, unknown>} attachment @param {string} rendered @returns {TextPiece} */
  const hookPiece = (attachment, rendered) => {
    const name = String(attachment.hookName);
    const event = String(attachment.hookEvent);
    const path = recordsOrTexts(attachment.content).map(rulesBrought).find((found) => found !== undefined);
    if (path !== undefined) return broughtBy(String(attachment.toolUseID).replace(/-context$/, ''), path, rendered);
    // at the start of a session what a hook said is not written down with the run that said it
    const command = text(attachment.command) ?? hookCommands.get(hookKey(attachment)) ?? hookCommands.get(event) ?? '';
    return { kind: 'hooks', name, text: rendered, owner: `hook:${event}:${command}`, ...ranFor(attachment) };
  };
  /** The tool call that a hook ran for. @param {Record<string, unknown>} attachment */
  const ranFor = ({ toolUseID, hookName }) => {
    const call = text(toolUseID) ?? '';
    const [, why = ''] = /^[^:]+:(.*)$/.exec(String(hookName)) ?? [];
    return { why, ...(calls.has(call) ? { call } : {}) };
  };
  /** A hook that ran, and is told by its command. @param {Record<string, unknown>} attachment @returns {readonly TextEvent[]} */
  const ran = (attachment) => {
    const command = text(attachment.command);
    if (command === undefined) return [];
    const isFailed = attachment.type !== 'hook_success' || (count(attachment.exitCode) ?? 0) !== 0;
    return [{ type: 'ran', hook: { owner: `hook:${String(attachment.hookEvent)}:${command}`, name: String(attachment.hookName), ms: count(attachment.durationMs), isFailed, ...ranFor(attachment) } }];
  };

  /** @param {Record<string, unknown>} raw @param {Record<string, unknown>} message @returns {readonly TextPiece[]} */
  const userPieces = (raw, message) => {
    const results = recordsIn(message.content).filter(({ type }) => type === 'tool_result');
    if (results.length > 0) return results.map(resultPiece);
    const words = wordsOf(message.content);
    if (raw.isCompactSummary === true) return [{ kind: 'summary', name: 'Summary of what was before', text: words }];
    const [, folder] = skillFolder.exec(words) ?? [];
    if (folder !== undefined) {
      const call = text(raw.sourceToolUseID) ?? '';
      return [{ ...skillPiece(calls.get(call)?.name ?? lastPart(folder), words), isOpened: true, ...(calls.has(call) ? { call } : {}) }];
    }
    const service = serviceWords.find(([begins]) => begins.test(words.trimStart()))?.[1] ?? (raw.isMeta === true ? 'Service messages' : undefined);
    if (service !== undefined) return [{ kind: 'notes', name: service, text: words }];
    const images = recordsIn(message.content).filter(({ type }) => type === 'image').length;
    return [{ kind: 'prompts', name: anchorLabel(words) || 'Picture', text: words, ...(images === 0 ? {} : { images }) }];
  };
  /** @param {Record<string, unknown>} result @returns {TextPiece} */
  const resultPiece = (result) => {
    const id = text(result.tool_use_id) ?? '';
    lastCall = id;
    const images = recordsIn(result.content).filter(({ type }) => type === 'image').length;
    const { name, tool, owner, path } = calls.get(id) ?? { name: 'A tool' };
    return {
      kind: owner?.startsWith('skill:') ? 'skills' : 'output',
      name,
      text: wordsOf(result.content),
      call: id,
      ...(tool === undefined ? {} : { tool }),
      ...(owner === undefined ? {} : { owner }),
      ...(path === undefined ? {} : { path }),
      ...(images === 0 ? {} : { images }),
      ...(result.is_error === true ? { isError: /** @type {const} */ (true) } : {}),
    };
  };

  /** @param {Record<string, unknown>} block @returns {readonly TextPiece[]} */
  const answerPieces = (block) => {
    switch (block.type) {
      case 'thinking':
      case 'redacted_thinking':
        // Claude Code keeps no words of it: how much there was the API tells
        return [{ kind: 'thinking', name: 'Thinking', text: text(block.thinking) ?? '' }];
      case 'text':
        return [{ kind: 'answers', name: anchorLabel(text(block.text) ?? ''), text: text(block.text) ?? '' }];
      case 'tool_use': {
        const id = text(block.id) ?? '';
        const call = callOf(String(block.name), block.input);
        calls.set(id, call);
        return [{ kind: 'calls', ...call, text: JSON.stringify(block.input ?? {}), call: id }];
      }
      default:
        return [];
    }
  };
  /** @param {Record<string, unknown>} message @returns {readonly TextEvent[]} */
  const answer = (message) => {
    const usage = isRecord(message.usage) ? message.usage : {};
    const cached = count(usage.cache_read_input_tokens) ?? 0;
    const input = (count(usage.input_tokens) ?? 0) + (count(usage.cache_creation_input_tokens) ?? 0) + cached;
    const pieces = recordsIn(message.content).flatMap(answerPieces);
    // what Claude Code writes in the place of an answer had no request
    if (input === 0 || message.model === '<synthetic>') return [];
    const details = isRecord(usage.output_tokens_details) ? usage.output_tokens_details : {};
    return [{ type: 'answer', id: String(message.id), model: String(message.model), input, output: count(usage.output_tokens) ?? 0, thinking: count(details.thinking_tokens) ?? 0, cached, pieces }];
  };
  /** The system prompt and the tools of a request, if they are others than before. @param {string} hash @returns {readonly TextEvent[]} */
  const start = (hash) => {
    const pieces = shapes.get(hash);
    if (pieces === undefined || hash === shapeNow) return [];
    shapeNow = hash;
    return [{ type: 'start', pieces }];
  };

  return {
    /** What was read and is told with a later record. */
    waiting: () => waiting,
    /** @param {unknown} raw @param {number} [line] - where the record is, for what is told later @returns {readonly TextEvent[]} */
    read(raw, line = 0) {
      if (!isRecord(raw) || raw.isSidechain === true) return [];
      switch (raw.type) {
        case 'attachment': {
          const attachment = isRecord(raw.attachment) ? raw.attachment : {};
          if (typeof attachment.command === 'string') hookCommands.set(hookKey(attachment), attachment.command).set(String(attachment.hookEvent), attachment.command);
          return [...ran(attachment), ...serversIn(attachment), ...came(attachmentPieces(attachment, renderedText(raw.rendered)))];
        }
        case 'user':
          return isRecord(raw.message) ? came(userPieces(raw, raw.message)) : [];
        case 'assistant':
          return isRecord(raw.message) ? [...answer(raw.message), ...touched([...pathsNamed(raw, computer).map(({ path }) => path), ...pathsFrom(raw, computer)])] : [];
        case 'api-request-shape':
          if (isRecord(raw.shape)) waiting = shapePieces(raw.shape).map((piece, part) => ({ ...piece, source: { line, part } }));
          shapes.set(String(raw.shapeHash), waiting);
          return [];
        case 'api-request':
          return start(String(raw.shapeHash));
        case 'system':
          if (raw.subtype === 'stop_hook_summary') return stopHooks(raw);
          if (raw.subtype !== 'compact_boundary') return [];
          beginning = 'compaction';
          return [{ type: 'compacted', keeps: keptBy(raw.compactMetadata) }];
        default:
          return [];
      }
    },
  };
}

/** @param {readonly TextPiece[]} pieces @returns {readonly TextEvent[]} */
function came(pieces) {
  const told = pieces.filter((piece) => piece.text !== '' || piece.images !== undefined);
  return told.length === 0 ? [] : [{ type: 'added', pieces: told }];
}

/** @param {string} name @param {string} content @returns {TextPiece} */
function skillPiece(name, content) {
  return { kind: 'skills', name, text: content, owner: skillOwner(name) };
}

/** A server by its own name is told as its tools' names have it: each character but letters, digits, _ and - is a _ there. @param {string} name */
export function serverOwner(name) {
  return `server:${name.replaceAll(/[^\w-]/g, '_')}`;
}

/** The definition of a tool, as the request has it. @param {Record<string, unknown>} tool @returns {TextPiece} */
function definitionPiece({ name, description, input_schema }) {
  return { ...toolPiece(String(name), JSON.stringify({ name, description, input_schema })), isJson: true };
}

/** @param {Record<string, unknown>} shape @returns {readonly TextPiece[]} */
function shapePieces(shape) {
  const system = recordsIn(shape.system).map((block) => text(block.text) ?? '').join('\n');
  return [...(system === '' ? [] : [{ kind: /** @type {const} */ ('system'), name: 'System prompt', text: system }]), ...recordsIn(shape.tools).map(definitionPiece)];
}

/**
 * The lines of the list of skills, each with the name it begins with: a description may go on over several.
 * @param {string} list
 * @param {readonly string[]} names — in its order
 * @returns {readonly TextPiece[]}
 */
function listedSkills(list, names) {
  let from = 0;
  const starts = names.map((name) => {
    const at = list.startsWith(`- ${name}`, from) ? from : list.indexOf(`\n- ${name}`, from) + 1;
    from = Math.max(from, at);
    return { name, at };
  });
  return starts.map(({ name, at }, index) => skillPiece(name, list.slice(at, starts[index + 1]?.at ?? list.length)));
}

/** What Claude Code tells of its MCP servers with the names of their tools. @param {Record<string, unknown>} attachment @returns {readonly TextEvent[]} */
function serversIn({ type, failedMcpServers, pendingMcpServers, removedNames }) {
  if (type !== 'deferred_tools_delta') return [];
  const failed = recordsIn(failedMcpServers).map(({ name, error }) => ({ key: serverOwner(String(name)), name: String(name), error: text(error) ?? '' }));
  const pending = textsIn(pendingMcpServers).map((name) => ({ key: serverOwner(name), name }));
  const gone = textsIn(removedNames).flatMap((tool) => toolPiece(tool, '').owner ?? []).map((key, at) => ({ key, tool: textsIn(removedNames).filter((name) => toolPiece(name, '').owner !== undefined)[at] ?? '' }));
  return failed.length + pending.length + gone.length === 0 ? [] : [{ type: 'servers', failed, pending, gone }];
}

/** @param {readonly string[]} paths @returns {readonly TextEvent[]} */
function touched(paths) {
  return paths.length === 0 ? [] : [{ type: 'touched', paths: [...new Set(paths)] }];
}

/** The hooks that ran as the agent was done, told together. @param {Record<string, unknown>} raw @returns {readonly TextEvent[]} */
function stopHooks({ hookInfos, failedHookErrorIndexes }) {
  const failed = Array.isArray(failedHookErrorIndexes) ? failedHookErrorIndexes : [];
  return recordsIn(hookInfos).map((info, at) => ({ type: 'ran', hook: { owner: `hook:Stop:${String(info.command)}`, name: 'Stop', why: '', ms: count(info.durationMs), isFailed: failed.includes(at) } }));
}

/** @param {unknown} metadata — of a compaction @returns {ReadonlySet<string>} */
function keptBy(metadata) {
  const kept = isRecord(metadata) && isRecord(metadata.preservedMessages) ? metadata.preservedMessages : {};
  return new Set(textsIn(kept.allUuids ?? kept.uuids));
}

/** @param {Record<string, unknown>} attachment — of a hook */
function hookKey({ toolUseID, hookName }) {
  return `${String(toolUseID)}|${String(hookName)}`;
}

/** The text that the model got of an attachment. @param {unknown} rendered */
function renderedText(rendered) {
  return recordsIn(rendered).map(({ content }) => wordsOf(content)).join('\n');
}

/** The words of a message, or of what a tool gave. @param {unknown} content */
function wordsOf(content) {
  return text(content) ?? recordsIn(content).flatMap((block) => text(block.text) ?? text(block.tool_name) ?? []).join('\n');
}

/** @param {unknown} content @returns {readonly string[]} */
function recordsOrTexts(content) {
  return typeof content === 'string' ? [content] : textsIn(content);
}

/** @param {unknown} value @returns {readonly string[]} */
function textsIn(value) {
  return Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [];
}

/** @param {string} path */
function lastPart(path) {
  return path.trim().split(/[\\/]/).findLast((part) => part !== '') ?? path;
}
