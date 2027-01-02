// @ts-check
// What the records of a Codex transcript put into the context. Codex tells of each part of a message what it is, and after each
// answer how many tokens its request had. Its calls are read as Claude Code's are (codex.js).
import { homedir } from 'node:os';
import { anchorLabel } from '../public/model/bookmarks.js';
import { count, isRecord, text } from '../public/model/narrow.js';
import { createCodexReading } from './codex.js';
import { codexServerOwner } from './codex-harness.js';
import { callOf, cutOut, recordsIn, rulesPiece, skillOwner, toolPiece } from './context-pieces.js';
import { pathsFrom, pathsNamed } from './named-paths.js';

/**
 * @typedef {import('./context-pieces.js').TextPiece} TextPiece
 * @typedef {import('./context-pieces.js').TextEvent} TextEvent
 */

/** The user's own rules and the project's, in the one text that Codex makes of them. */
const rulesText = /^# AGENTS\.md instructions(?: for (.+))?\n+<INSTRUCTIONS>\n([\s\S]*?)\n*<\/INSTRUCTIONS>/;
const projectRules = /\n*--- project-doc ---\n*/;
/** A skill in the list, with its file; and a folder that files there are told from, by a short name. */
const skillLine = /^- (.+?): (?:.*?)\(file: (.+?)\)\n/gm;
const skillRoot = /^- `(r\d+)` = `(.+?)`$/gm;
/** A group of tools that are loaded on demand. */
const namespaceLine = /^- ([\w-]+)(?::.*)?\n/gm;

/**
 * A reading of one transcript, record by record in its order.
 * @param {{ home: string, computer?: import('./named-paths.js').OfComputer }} options — home: Codex's folder; computer: whose paths its
 *   tools name
 */
export function createCodexContext({ home, computer = { platform: process.platform, home: homedir() } }) {
  const { translate } = createCodexReading();
  /** The calls of tools, by their ids. @type {Map<string, import('./context-pieces.js').Call>} */
  const calls = new Map();
  /** What the model wrote since its last answer was counted. @type {TextPiece[]} */
  let made = [];
  /** @param {readonly TextPiece[]} pieces @param {number} line */
  const make = (pieces, line) => void made.push(...pieces.map((piece, part) => ({ ...piece, source: { line, part } })));
  /** The files and folders that the last call named. @type {readonly string[]} */
  let touched = [];
  /** What brings the rules that come next: Codex gives them anew once they have changed. @type {'start' | 'change' | 'compaction'} */
  let beginning = 'start';

  /** What one part of a message is, by what Codex calls it. @param {string} kind @param {string} words @returns {readonly TextPiece[]} */
  const partPieces = (kind, words) => {
    switch (kind) {
      case 'model.base_instructions':
        return [{ kind: 'system', name: 'System prompt', text: words }];
      case 'memories.instructions':
        return [{ kind: 'rules', name: 'Memory', text: words, owner: 'memory' }];
      case 'agents_md.instructions':
        return rulesIn(words, { home, why: beginning });
      case 'host_skills.instructions':
        return skillsIn(words);
      case 'skills.selected_skill_instructions': {
        const name = /<name>(.+?)<\/name>/.exec(words)?.[1] ?? 'A skill';
        const path = /<path>(.+?)<\/path>/.exec(words)?.[1];
        return [{ kind: 'skills', name, text: words, owner: skillOwner(name), isOpened: true, ...(path === undefined ? {} : { path }) }];
      }
      case 'tools.deferred_namespaces':
        return cutOut(words, [...words.matchAll(namespaceLine)].map(([line, name = '']) => namespacePiece(name, line)), { kind: 'tools', name: 'Words around the names' });
      case 'hooks.additional_context':
        return [{ kind: 'hooks', name: 'Hook', text: words, owner: 'hook::' }];
      case 'user.text':
        return [{ kind: 'prompts', name: anchorLabel(words), text: words }];
      default: {
        const group = (kind.split('.')[0] ?? kind).replaceAll('_', ' ');
        return [{ kind: kind.startsWith('multi_agent.') ? 'agents' : 'notes', name: group, text: words }];
      }
    }
  };
  /** @param {Record<string, unknown>} payload @returns {readonly TextPiece[]} */
  const messagePieces = (payload) => {
    const told = isRecord(payload.internal_chat_message_metadata_passthrough) ? payload.internal_chat_message_metadata_passthrough : {};
    const kinds = Array.isArray(told.content_item_kinds) ? told.content_item_kinds : [];
    const pieces = recordsIn(payload.content).flatMap((part, at) => (typeof part.text === 'string' ? partPieces(String(kinds[at] ?? (payload.role === 'user' ? 'user.text' : 'notes')), part.text) : []));
    const images = recordsIn(payload.content).filter(({ type }) => type === 'input_image').length;
    return images === 0 ? pieces : [...pieces, { kind: 'prompts', name: 'Picture', text: '', images }];
  };
  /** What came into the context, of an item of the conversation. @param {Record<string, unknown>} payload @returns {readonly TextPiece[]} */
  const inputPieces = (payload) => {
    switch (payload.type) {
      case 'message':
        return messagePieces(payload);
      case 'additional_tools':
        return recordsIn(payload.tools).map((tools) => ({ ...namespacePiece(String(tools.name), JSON.stringify(tools)), isJson: /** @type {const} */ (true) }));
      case 'agent_message':
        return [{ kind: 'agents', name: `Message of ${String(payload.author)}`, text: recordsIn(payload.content).map((part) => text(part.text) ?? '').join('\n') }];
      case 'compaction':
        return [{ kind: 'summary', name: 'Summary of what was before', text: '', isSealed: true }];
      default:
        return [];
    }
  };
  /** What a tool gave. @param {Record<string, unknown>} payload @returns {TextPiece} */
  const outputPiece = (payload) => {
    const id = text(payload.call_id) ?? '';
    const words = text(payload.output) ?? recordsIn(payload.output).map((part) => text(part.text) ?? '').join('');
    const images = recordsIn(payload.output).filter(({ type }) => type === 'input_image').length;
    return { kind: 'output', ...(calls.get(id) ?? { name: 'A tool' }), text: words, call: id, ...(images === 0 ? {} : { images }) };
  };
  /** What the model called, named as its call in the feed is. @param {Record<string, unknown>} raw @param {Record<string, unknown>} payload @returns {TextPiece} */
  const callPiece = (raw, payload) => {
    const id = text(payload.call_id) ?? '';
    const translated = translate(raw);
    touched = translated.flatMap((record) => [...pathsNamed(record, computer).map(({ path }) => path), ...pathsFrom(record, computer)]);
    const block = translated.flatMap(({ message }) => recordsIn(message?.content)).find(({ type }) => type === 'tool_use');
    const call = callOf(String(block?.name ?? payload.name), block?.input);
    calls.set(id, call);
    return { kind: 'calls', ...call, text: text(payload.input) ?? text(payload.arguments) ?? '', call: id };
  };

  /** @param {Record<string, unknown>} raw @param {Record<string, unknown>} payload @param {number} line @returns {readonly TextEvent[]} */
  const readItem = (raw, payload, line) => {
    switch (payload.type) {
      case 'reasoning':
        make([{ kind: 'thinking', name: 'Thinking', text: '' }], line);
        return [];
      case 'custom_tool_call':
      case 'function_call':
        make([callPiece(raw, payload)], line);
        return touched.length === 0 ? [] : [{ type: 'touched', paths: [...new Set(touched)] }];
      case 'custom_tool_call_output':
      case 'function_call_output':
        return [{ type: 'added', pieces: [outputPiece(payload)] }];
      case 'message':
        if (payload.role !== 'assistant') break;
        make(recordsIn(payload.content).map((part) => ({ kind: /** @type {const} */ ('answers'), name: anchorLabel(text(part.text) ?? ''), text: text(part.text) ?? '' })), line);
        return [];
    }
    const pieces = inputPieces(payload);
    return pieces.length === 0 ? [] : [{ type: 'added', pieces }];
  };

  return {
    /** What was read and is told with a later record. @returns {readonly TextPiece[]} */
    waiting: () => made,
    /** @param {unknown} raw @param {number} [line] - where the record is, for what is told later @returns {readonly TextEvent[]} */
    read(raw, line = 0) {
      if (!isRecord(raw) || !isRecord(raw.payload)) return [];
      const { payload } = raw;
      switch (raw.type) {
        case 'response_item':
          return readItem(raw, payload, line);
        case 'token_usage_record': {
          const pieces = made;
          made = [];
          beginning = 'change';
          const usage = isRecord(payload.usage) ? payload.usage : {};
          const input = count(usage.input_tokens) ?? 0;
          if (input === 0) return [];
          return [{ type: 'answer', id: String(payload.response_id), model: String(payload.model), input, output: count(usage.output_tokens) ?? 0, thinking: count(usage.reasoning_output_tokens) ?? 0, cached: count(usage.cached_input_tokens) ?? 0, pieces }];
        }
        case 'session_meta':
        case 'turn_context':
          // the folder that the calls after it are made in
          translate(raw);
          return [];
        case 'event_msg':
          return isRecord(payload.item) && payload.type === 'item_completed' && payload.item.type === 'McpToolCall' ? [serverCall(payload.item)] : [];
        case 'compacted':
          made = [];
          beginning = 'compaction';
          return [{ type: 'compacted', keeps: new Set() }, { type: 'added', pieces: recordsIn(payload.replacement_history).flatMap(historyPieces) }];
        default:
          return [];
      }
    },
  };

  /** An item of the history that was made in the place of the conversation: the answers kept are in it too. @param {Record<string, unknown>} item */
  function historyPieces(item) {
    if (item.type !== 'message' || item.role !== 'assistant') return inputPieces(item);
    return recordsIn(item.content).map((part) => ({ kind: /** @type {const} */ ('answers'), name: anchorLabel(text(part.text) ?? ''), text: text(part.text) ?? '' }));
  }
}

/** A call to an MCP server: Codex makes it in a script of its own. @param {Record<string, unknown>} item @returns {TextEvent} */
function serverCall({ server, tool, arguments: given, status, duration, result }) {
  const took = isRecord(duration) ? (count(duration.secs) ?? 0) * 1000 + (count(duration.nanos) ?? 0) / 1e6 : undefined;
  const asked = isRecord(given) ? Object.values(given).find((value) => typeof value === 'string') : undefined;
  return { type: 'called', call: { owner: codexServerOwner(String(server)), name: String(tool), why: (text(asked) ?? '').split('\n', 1)[0] ?? '', ms: took === undefined ? undefined : Math.round(took), isFailed: status !== 'completed' || (isRecord(result) && result.isError === true) } };
}

/** @param {string} words @param {{ home: string, why: string }} told — home: Codex's folder; why: what brought them @returns {readonly TextPiece[]} */
function rulesIn(words, { home, why }) {
  const [, folder, rules = ''] = rulesText.exec(words) ?? [];
  const parts = rules.split(projectRules);
  const own = { path: `${home}/AGENTS.md`, rules: parts[0] ?? '' };
  // a project's without the user's own are not parted
  const files = folder === undefined ? [own] : parts.length === 1 ? [{ path: inFolder(folder), rules }] : [own, { path: inFolder(folder), rules: parts.slice(1).join('\n') }];
  return cutOut(words, files.filter((file) => file.rules !== '').map((file) => rulesPiece(file.path, file.rules, why)), { kind: 'rules', name: 'Words around the rules' });
}

/** @param {string} folder */
function inFolder(folder) {
  return `${folder}${folder.includes('\\') ? '\\' : '/'}AGENTS.md`;
}

/** @param {string} words @returns {readonly TextPiece[]} */
function skillsIn(words) {
  const roots = new Map([...words.matchAll(skillRoot)].map(([, short = '', folder = '']) => [short, folder]));
  const skills = [...words.matchAll(skillLine)].map(([line, name = '', file = '']) => {
    const [short = '', ...rest] = file.split('/');
    const root = roots.get(short);
    return { kind: /** @type {const} */ ('skills'), name, text: line, owner: skillOwner(name), path: root === undefined ? file : [root, ...rest].join('/') };
  });
  return cutOut(words, skills, { kind: 'skills', name: 'Words around the list' });
}

/** A group of tools: of an MCP server, or a part of one — mcp__apps__mail — or of Codex's own. @param {string} name @param {string} words @returns {TextPiece} */
function namespacePiece(name, words) {
  const [, server] = /^mcp__((?:(?!__).)+)$/.exec(name) ?? [];
  return server === undefined ? toolPiece(name, words) : { kind: 'mcp', name: server, text: words, owner: `server:${server}` };
}
