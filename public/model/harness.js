// @ts-check
// What an agent works with besides the conversation — its rules, skills, MCP servers, hooks and plugins — and what its context
// consists of, as the page shows them.
import { count, isRecord, text } from './narrow.js';

/** What a piece of the context may be, in the order that they are told in. */
export const pieceKinds = /** @type {const} */ (['system', 'tools', 'rules', 'skills', 'mcp', 'agents', 'hooks', 'notes', 'prompts', 'answers', 'calls', 'thinking', 'output', 'summary']);

/**
 * What a piece of the context is:
 * system — the agent's own prompt; tools — the definitions of its own tools; rules — CLAUDE.md, AGENTS.md and the like, and the
 * memory; skills — their list, and the texts of those opened; mcp — what MCP servers say of themselves and their tools; agents —
 * the list of subagents; hooks — what hooks had to say; notes — what the agent's program tells by itself, such as the date;
 * prompts — what the user wrote or attached; answers and thinking — the model's; calls — what it gave to tools; output — what
 * came back from them; summary — what was made of a conversation as it was compacted.
 * @typedef {typeof pieceKinds[number]} PieceKind
 *
 * A piece of the context.
 * @typedef {object} PieceTold
 * @property {PieceKind} kind
 * @property {string} name
 * @property {number} tokens
 * @property {number} [at] When it came, in ms.
 * @property {string} [place] Where in the feed it is: "call:" and a tool call's id, or "entry:" and a record's.
 * @property {{ line: number, part: number }} [source] Where the viewer reads its text.
 * @property {string} [path] The file that it is of.
 *
 * What came from one source: a tool, a file of rules, a server.
 * @typedef {object} ContextSource
 * @property {string} name
 * @property {number} tokens
 * @property {number} count How many pieces.
 * @property {readonly PieceTold[]} pieces The largest of them.
 *
 * @typedef {{ kind: PieceKind, tokens: number, sources: readonly ContextSource[] }} ContextShare — the largest source first
 *
 * How the context stood with a request, or with a few of them one after another.
 * @typedef {object} RequestTold
 * @property {number | undefined} at
 * @property {number} tokens
 * @property {number} cached How many of them were read from the cache.
 * @property {number} grown By how much it is longer than the one before.
 * @property {boolean} isAnew The context was compacted before it, or this is the first one.
 * @property {PieceTold | undefined} most The largest piece that came with it.
 *
 * @typedef {{ at: number | undefined, tokens: number, after: number | undefined }} CacheLoss — tokens: those that had been in
 *   it, and were read anew; after: how long the session had been at rest, in ms
 *
 * A rule, a skill, a server or a hook come into use.
 * @typedef {object} Firing
 * @property {'rules' | 'skill' | 'server' | 'hook'} of
 * @property {string} key Which one: "skill:tdd", "hook:PostToolUse:node lint.cjs".
 * @property {string} name Of a server the tool called, of a hook the event that it ran at.
 * @property {string} why What brought rules: "start", "compaction", "resume" for a file that changed while the session was put away,
 *   "change" for one that changed else, or the file that was read. Who opened a skill: "agent", "user",
 *   "read" for its text read as a file, or "compaction", which it outlived. What a server was asked, and the tool that a hook ran for.
 * @property {number} at In ms.
 * @property {string} [place] Where in the feed it is.
 * @property {number} [tokens] How many it brought into the context.
 * @property {number} [ms] How long it took.
 * @property {boolean} [isFailed]
 *
 * @typedef {object} ContextTold
 * @property {number} tokens How many the last request had.
 * @property {readonly ContextShare[]} shares The largest first.
 * @property {readonly PieceTold[]} largest
 * @property {readonly ContextSource[]} repeated The files that were read more than once.
 * @property {readonly RequestTold[]} requests
 * @property {readonly CacheLoss[]} cacheLosses
 */

/**
 * How the agent sees a skill, as Claude Code's settings have it: with its description; by its name alone; not at all, while its user may
 * call it; or nobody does. Codex knows the first and the last.
 */
export const skillStates = /** @type {const} */ (['on', 'name-only', 'user-invocable-only', 'off']);

/**
 * @typedef {typeof skillStates[number]} SkillState
 * @typedef {'user' | 'project' | 'local'} SettingsScope — whose settings: the user's for all projects; the project's own, which others
 *   may share; and those for this project that stay on this computer
 *
 * A file of rules, as it stands to the session.
 * @typedef {object} RulesSet
 * @property {string} key "rules:/shop/CLAUDE.md"
 * @property {string} path
 * @property {'user' | 'project' | 'local' | 'memory' | 'folder'} scope folder: of a folder inside the project, or elsewhere.
 * @property {'read' | 'changed' | 'deleted' | 'compacted' | 'unread'} state read: the context has it as it is on the disk; changed: it
 *   has an older text; deleted: the file is there no more; compacted: it was read, and is gone from the context since.
 * @property {'by-command' | 'outside' | 'deeper' | 'beside-claude-md' | 'waits-for-files' | 'new'} [why] Why it is unread: files there
 *   were touched by commands alone; it is out of the session's folder; or below it, where Codex does not look; AGENTS.md beside a
 *   CLAUDE.md; rules for some files, none of which was read; or it was not there as the session began.
 *
 * A skill set up.
 * @typedef {object} SkillSet
 * @property {string} key "skill:tdd"
 * @property {string} name
 * @property {string} about
 * @property {string} source "personal", "project", the name of a plugin; "claude.ai" for one of the user's account; of one that has no
 *   file "built-in", or "no file" where it is not known to come with the agent.
 * @property {string} [path] Its text.
 * @property {string} [plugin] The plugin that brings it, by its id, or by its name where no more is known.
 * @property {SkillState} state
 * @property {'user' | 'project' | 'skill'} [decidedIn] Where the state is set: in the user's settings, in the project's, in the skill
 *   itself. Nowhere, if it is as skills are.
 * @property {number} [uses] How often it was used ever.
 * @property {number} [lastUsedAt]
 *
 * How often something came into use in the session, and when last, in ms.
 * @typedef {{ times: number, lastAt?: number }} Used
 *
 * tokens: how many the context has of it now; copies: how many copies.
 * @typedef {RulesSet & Used & { tokens: number, copies: number }} RulesTold
 * listed, opened: how many tokens its line in the list takes, and its text; line: where that line is to be read.
 * @typedef {SkillSet & Used & { listed: number, opened: number, line?: NonNullable<PieceTold['source']> }} SkillTold
 *
 * gave: how many tokens came of its calls, or of what a hook said, ever; failures: how many of these failed; ms: how long all took.
 * @typedef {Used & { tokens: number, gave: number, failures: number, ms: number }} Work
 *
 * status: how it stands to the session, absent — the session has nothing of it; tools: how many it has there.
 * @typedef {ServerSet & Work & { status: 'connected' | 'starting' | 'failed' | 'off' | 'absent', error?: string, tools: number }} ServerTold
 *
 * What runs at an event, with the places that set it up. One of the session's own is set up no more. matched: how many calls of tools it
 * was to run for, where its matchers alone decide that.
 * @typedef {Omit<HookSet, 'scope' | 'matcher' | 'when' | 'from'> & Work & { scope: HookSet['scope'] | 'session', places: readonly HookPlace[], matched?: number }} HookTold
 *
 * runsFor: the names of tools, or what is to be true of a call, "Bash(git push *)": empty for all.
 * @typedef {HookSet['from'] & { runsFor: string }} HookPlace
 *
 * A session's harness.
 * @typedef {object} Harness
 * @property {'claude' | 'codex'} agent
 * @property {string} [cwd] The folder that the session started in.
 * @property {boolean} isSetUpKnown Codex's app server answers, which alone tells what is set up.
 * @property {ContextTold | undefined} context None before the first answer.
 * @property {readonly RulesTold[]} rules
 * @property {readonly SkillTold[]} skills
 * @property {readonly ServerTold[]} servers
 * @property {readonly HookTold[]} hooks
 * @property {readonly PluginSet[]} plugins
 * @property {readonly Firing[]} firings The latest, in the order of time.
 *
 * A hook set up in one place.
 * @typedef {object} HookSet
 * @property {string} key "hook:PostToolUse:node lint.cjs": by what it runs, or by the words that are shown while it does.
 * @property {string} event
 * @property {string} matcher What it runs for, such as the names of tools: empty for all.
 * @property {string} [when] What is to be true of the call besides: "Bash(git push *)".
 * @property {string} type "command", "http", "prompt" and the like.
 * @property {string} runs The command, the address, the words.
 * @property {string} [script] The script that the command runs, by its whole path.
 * @property {SettingsScope | 'plugin'} scope
 * @property {{ path: string, line?: number }} from Where it is set up.
 * @property {string} [plugin]
 * @property {boolean} [isOff] It is set up, and does not run.
 * @property {string} [offBecause] Why it does not, in the agent's words.
 *
 * An MCP server set up.
 * @typedef {object} ServerSet
 * @property {string} key "server:docs": by the name that its tools have.
 * @property {string} name
 * @property {SettingsScope | 'plugin' | 'session'} scope session: only the session tells of it, such as a connector of the account's.
 * @property {string} how How it is started or reached.
 * @property {boolean} isOff
 * @property {string} [from] The file that sets it up, if it is to be looked into.
 * @property {string} [plugin]
 *
 * A plugin set up.
 * @typedef {object} PluginSet
 * @property {string} id With its marketplace: "docs@official".
 * @property {string} name
 * @property {string} [marketplace]
 * @property {string} [version]
 * @property {boolean} isOn
 * @property {string} [folder]
 * @property {SettingsScope} [decidedIn] Whose settings have it on, or off.
 * @property {{ skills: number, servers: number, hooks: number, agents: number }} brings
 * @property {number} [uses]
 * @property {number} [lastUsedAt]
 */

/**
 * The viewer's answer about a session's harness, read field by field: what has another shape is left out.
 * @param {unknown} json
 * @returns {Harness | undefined} None for an answer about something else, such as that the agent's harness is not known.
 */
export function parseHarness(json) {
  if (!isRecord(json) || (json.agent !== 'claude' && json.agent !== 'codex')) return undefined;
  return {
    agent: json.agent,
    ...optional(json, 'cwd', text),
    isSetUpKnown: json.isSetUpKnown === true,
    context: contextIn(json.context),
    rules: listOf(json.rules, rulesIn),
    skills: listOf(json.skills, skillIn),
    servers: listOf(json.servers, serverIn),
    hooks: listOf(json.hooks, hookIn),
    plugins: listOf(json.plugins, pluginIn),
    firings: listOf(json.firings, firingIn),
  };
}

/** @template Value @param {unknown} json @param {(one: Record<string, unknown>) => Value | undefined} read @returns {Value[]} */
function listOf(json, read) {
  return (Array.isArray(json) ? json : []).flatMap((one) => (isRecord(one) ? (read(one) ?? []) : []));
}

/**
 * A field that may be missing: an object with it, or without.
 * @template {string} Name @template Value
 * @param {Record<string, unknown>} json @param {Name} name @param {(value: unknown) => Value | undefined} read
 * @returns {{ [Key in Name]?: Value }}
 */
function optional(json, name, read) {
  const value = read(json[name]);
  return /** @type {{ [Key in Name]?: Value }} */ (value === undefined ? {} : { [name]: value });
}

/** One of these words. @template {string} Word @param {readonly Word[]} words @returns {(value: unknown) => Word | undefined} */
function oneOf(words) {
  return (value) => words.find((word) => word === value);
}

/** @param {unknown} value */
const yes = (value) => (value === true ? /** @type {const} */ (true) : undefined);
/** @param {unknown} value */
const number = (value) => count(value) ?? 0;

const pieceKindOf = oneOf(pieceKinds);
const scopeOf = oneOf(/** @type {const} */ (['user', 'project', 'local', 'plugin', 'session']));

/** @param {unknown} json @returns {ContextTold | undefined} */
function contextIn(json) {
  if (!isRecord(json)) return undefined;
  return {
    tokens: number(json.tokens),
    shares: listOf(json.shares, (share) => {
      const kind = pieceKindOf(share.kind);
      return kind && { kind, tokens: number(share.tokens), sources: listOf(share.sources, sourceIn) };
    }),
    largest: listOf(json.largest, pieceIn),
    repeated: listOf(json.repeated, sourceIn),
    requests: listOf(json.requests, (request) => ({ at: count(request.at), tokens: number(request.tokens), cached: number(request.cached), grown: number(request.grown), isAnew: request.isAnew === true, most: isRecord(request.most) ? pieceIn(request.most) : undefined })),
    cacheLosses: listOf(json.cacheLosses, (loss) => ({ at: count(loss.at), tokens: number(loss.tokens), after: count(loss.after) })),
  };
}

/** @param {Record<string, unknown>} json @returns {PieceTold | undefined} */
function pieceIn(json) {
  const [kind, name] = [pieceKindOf(json.kind), text(json.name)];
  if (kind === undefined || name === undefined) return undefined;
  return { kind, name, tokens: number(json.tokens), ...optional(json, 'at', count), ...optional(json, 'place', text), ...optional(json, 'source', textSourceIn), ...optional(json, 'path', text) };
}

/** @param {unknown} json */
function textSourceIn(json) {
  const [line, part] = isRecord(json) ? [count(json.line), count(json.part)] : [];
  return line === undefined || part === undefined ? undefined : { line, part };
}

/** @param {Record<string, unknown>} json @returns {ContextSource | undefined} */
function sourceIn(json) {
  const name = text(json.name);
  return name === undefined ? undefined : { name, tokens: number(json.tokens), count: number(json.count), pieces: listOf(json.pieces, pieceIn) };
}

/** @param {Record<string, unknown>} json */
const usedIn = (json) => ({ times: number(json.times), ...optional(json, 'lastAt', count) });
/** @param {Record<string, unknown>} json */
const workIn = (json) => ({ ...usedIn(json), tokens: number(json.tokens), gave: number(json.gave), failures: number(json.failures), ms: number(json.ms) });

/** @param {Record<string, unknown>} json @returns {RulesTold | undefined} */
function rulesIn(json) {
  const [key, path] = [text(json.key), text(json.path)];
  const scope = oneOf(/** @type {const} */ (['user', 'project', 'local', 'memory', 'folder']))(json.scope);
  const state = oneOf(/** @type {const} */ (['read', 'changed', 'deleted', 'compacted', 'unread']))(json.state);
  if (key === undefined || path === undefined || scope === undefined || state === undefined) return undefined;
  const why = oneOf(/** @type {const} */ (['by-command', 'outside', 'deeper', 'beside-claude-md', 'waits-for-files', 'new']));
  return { key, path, scope, state, ...optional(json, 'why', why), ...usedIn(json), tokens: number(json.tokens), copies: number(json.copies) };
}

/** @param {Record<string, unknown>} json @returns {SkillTold | undefined} */
function skillIn(json) {
  const [key, name, state] = [text(json.key), text(json.name), oneOf(skillStates)(json.state)];
  if (key === undefined || name === undefined || state === undefined) return undefined;
  const decidedIn = oneOf(/** @type {const} */ (['user', 'project', 'skill']));
  return { key, name, about: text(json.about) ?? '', source: text(json.source) ?? '', ...optional(json, 'path', text), ...optional(json, 'plugin', text), state, ...optional(json, 'decidedIn', decidedIn), ...optional(json, 'uses', count), ...optional(json, 'lastUsedAt', count), ...usedIn(json), listed: number(json.listed), opened: number(json.opened), ...optional(json, 'line', textSourceIn) };
}

/** @param {Record<string, unknown>} json @returns {ServerTold | undefined} */
function serverIn(json) {
  const [key, name, scope] = [text(json.key), text(json.name), scopeOf(json.scope)];
  const status = oneOf(/** @type {const} */ (['connected', 'starting', 'failed', 'off', 'absent']))(json.status);
  if (key === undefined || name === undefined || scope === undefined || status === undefined) return undefined;
  return { key, name, scope, how: text(json.how) ?? '', isOff: json.isOff === true, ...optional(json, 'from', text), ...optional(json, 'plugin', text), ...workIn(json), status, ...optional(json, 'error', text), tools: number(json.tools) };
}

/** @param {Record<string, unknown>} json @returns {HookTold | undefined} */
function hookIn(json) {
  const [key, event, runs, scope] = [text(json.key), text(json.event), text(json.runs), scopeOf(json.scope)];
  if (key === undefined || event === undefined || runs === undefined || scope === undefined) return undefined;
  const places = listOf(json.places, (place) => (typeof place.path === 'string' ? { runsFor: text(place.runsFor) ?? '', path: place.path, ...optional(place, 'line', count) } : undefined));
  return { key, event, type: text(json.type) ?? 'command', runs, ...optional(json, 'script', text), scope, places, ...optional(json, 'plugin', text), ...optional(json, 'isOff', yes), ...optional(json, 'offBecause', text), ...workIn(json), ...optional(json, 'matched', count) };
}

/** @param {Record<string, unknown>} json @returns {PluginSet | undefined} */
function pluginIn(json) {
  const [id, name] = [text(json.id), text(json.name)];
  if (id === undefined || name === undefined) return undefined;
  const brings = isRecord(json.brings) ? json.brings : {};
  const decidedIn = oneOf(/** @type {const} */ (['user', 'project', 'local']));
  return {
    id,
    name,
    ...optional(json, 'marketplace', text),
    ...optional(json, 'version', text),
    isOn: json.isOn === true,
    ...optional(json, 'folder', text),
    ...optional(json, 'decidedIn', decidedIn),
    brings: { skills: number(brings.skills), servers: number(brings.servers), hooks: number(brings.hooks), agents: number(brings.agents) },
    ...optional(json, 'uses', count),
    ...optional(json, 'lastUsedAt', count),
  };
}

/** @param {Record<string, unknown>} json @returns {Firing | undefined} */
function firingIn(json) {
  const of = oneOf(/** @type {const} */ (['rules', 'skill', 'server', 'hook']))(json.of);
  const [key, name, at] = [text(json.key), text(json.name), count(json.at)];
  if (of === undefined || key === undefined || name === undefined || at === undefined) return undefined;
  return { of, key, name, why: text(json.why) ?? '', at, ...optional(json, 'place', text), ...optional(json, 'tokens', count), ...optional(json, 'ms', count), ...optional(json, 'isFailed', yes) };
}
