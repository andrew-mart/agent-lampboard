// @ts-check
// What the page says of a session's harness and of its context, in words.
import { formatDuration, formatTokens } from './format.js';

/**
 * @typedef {import('./harness.js').PieceKind} PieceKind
 * @typedef {'output' | 'calls' | 'words' | 'thinking' | 'rules' | 'skills' | 'mcp' | 'hooks' | 'own'} ShareColour — what the shares are
 *   coloured by: words — what was written to the agent and by it; own — what its program sends by itself
 */

/** @type {Readonly<Record<PieceKind, { name: string, colour: ShareColour, about: string }>>} */
export const kindWords = {
  output: { name: 'Tool output', colour: 'output', about: 'What commands, files read and searches gave' },
  calls: { name: 'Tool calls', colour: 'calls', about: 'What the agent wrote to call them: commands, the texts of files, edits' },
  prompts: { name: 'Your prompts', colour: 'words', about: 'What you wrote and attached' },
  answers: { name: 'Answers', colour: 'words', about: 'What the agent wrote to you' },
  summary: { name: 'Summary', colour: 'words', about: 'What was made of the conversation as it was compacted' },
  thinking: { name: 'Thinking', colour: 'thinking', about: 'The agent goes on with what it thought before' },
  rules: { name: 'Rules and memory', colour: 'rules', about: 'CLAUDE.md, AGENTS.md and the like, and the memory' },
  skills: { name: 'Skills', colour: 'skills', about: 'Their list, and the texts of those opened' },
  mcp: { name: 'MCP servers', colour: 'mcp', about: 'What they say of themselves, and their tools' },
  hooks: { name: 'Hooks', colour: 'hooks', about: 'What they had to say' },
  system: { name: 'System prompt', colour: 'own', about: "The agent's own" },
  tools: { name: 'Built-in tools', colour: 'own', about: 'How each of them is to be called' },
  agents: { name: 'Subagents', colour: 'own', about: 'Their list, and their messages' },
  notes: { name: 'Service notes', colour: 'own', about: "What the agent's program tells by itself: the folder, the date, reminders" },
};

/** The shares in the order that they stand in the bar: beside each other their colours are told apart. @type {readonly ShareColour[]} */
export const shareOrder = ['output', 'calls', 'words', 'thinking', 'rules', 'skills', 'mcp', 'hooks', 'own'];

/** A command that names no script is told by so many characters. */
const commandAtMost = 60;

/** A file by its end: the folder that it is in, and its name. @param {string} path */
export function shortPath(path) {
  const parts = path.split(/[\\/]/).filter((part) => part !== '');
  return parts.length <= 2 ? path : parts.slice(-2).join('/');
}

/** A server as its user knows it: one that a plugin brings is called by both their names. @param {string} name */
export function serverWords(name) {
  return name.replace(/^plugin:[^:]+:/, '');
}

/**
 * What the servers and the hooks of a harness are called in a row, by their keys.
 * @param {Pick<import('./harness.js').Harness, 'servers' | 'hooks'>} harness
 * @returns {ReadonlyMap<string, string>}
 */
export function namesByKey({ servers, hooks }) {
  return new Map([...servers.map(({ key, name }) => /** @type {const} */ ([key, serverWords(name)])), ...hooks.map((hook) => /** @type {const} */ ([hook.key, hookName(hook)]))]);
}

/** @param {Pick<import('./harness.js').HookTold, 'type' | 'runs'>} hook */
export function hookName({ type, runs }) {
  return type === 'command' ? commandName(runs) : runs;
}

/** @param {number} times */
export function timesWords(times) {
  return times === 1 ? 'once' : times === 2 ? 'twice' : `${times.toLocaleString('en-US')} times`;
}

/** @param {import('./harness-advice.js').Advice} advice @returns {string} */
export function adviceWords({ about, names, tokens = 0, times = 0 }) {
  const size = formatTokens(tokens);
  const files = names.map(shortPath).join(', ');
  switch (about) {
    case 'server-failed':
      return `Not connected: the MCP ${names.length === 1 ? 'server' : 'servers'} ${names.map(serverWords).join(', ')}.`;
    case 'servers-idle':
      return `${size} tokens of every request are of MCP servers that nobody called here: ${names.map(serverWords).join(', ')}.`;
    case 'rules-unseen':
      return `The session works where these rules are and has not read them: ${files}. They come with a file read by the Read tool, not by a command.`;
    case 'rules-changed':
      return `Changed on the disk since the session read them: ${files}.`;
    case 'rules-twice':
      return `In the context more than once, ${size} tokens of it for nothing: ${files}.`;
    case 'hook-talks':
      return `A hook put ${size} tokens into the context in ${times} runs: ${commandName(names[0] ?? '')}.`;
    case 'read-again':
      return `Read more than once, ${size} tokens of it in the context: ${files}.`;
    case 'cache-lost':
      return `The cache was lost ${timesWords(times)}: ${size} tokens were read anew at the full price.`;
    default:
      return unheard(about);
  }
}

/** A command by what it runs: its script, or else its first words. @param {string} command */
export function commandName(command) {
  const scripts = [...command.matchAll(/([^\\/"'\s]+\.(?:[cm]?js|ts|py|sh|ps1|rb|exe))(?=["'\s]|$)/g)].map(([, name = '']) => name).filter((name) => !/^node(?:\.exe)?$/.test(name));
  return scripts.at(-1) ?? (command.length > commandAtMost ? `${command.slice(0, commandAtMost).trimEnd()}…` : command);
}

/** What brought rules, where no file that was read did. @type {Readonly<Record<string, string>>} */
const rulesBrought = { '': 'read', start: 'read at the start', compaction: 'read again after compaction', resume: 'changed: read again as the session was taken up', change: 'changed: read again' };

/**
 * When something came into use, and by what.
 * @param {import('./harness.js').Firing} firing
 * @param {ReadonlyMap<string, string>} names — of servers and hooks, by their keys
 * @returns {{ name: string, why: string }}
 */
export function firingWords({ of, key, name, why, ms }, names) {
  const took = ms === undefined || ms < 1000 ? '' : ` · ${formatDuration(ms)}`;
  switch (of) {
    case 'rules':
      return { name: shortPath(name), why: rulesBrought[why] ?? `came with ${shortPath(why)}` };
    case 'skill':
      return { name, why: why === 'agent' ? 'opened by the agent' : why === 'user' ? 'called by you' : why === 'compaction' ? 'given again after compaction' : 'its text read as a file' };
    case 'server':
      return { name: `${names.get(key) ?? key.replace(/^server:/, '')} · ${name}`, why: `${why}${took}` };
    case 'hook':
      return { name: names.get(key) ?? (commandName(key.replace(/^hook:[^:]*:/, '')) || name), why: `${name}${took}` };
    default:
      return unheard(of);
  }
}

/**
 * The files of rules that the session does not see, by why it does not: what its reader may not expect first.
 * @param {readonly import('./harness.js').RulesTold[]} rules
 * @returns {readonly { why: string, rules: readonly import('./harness.js').RulesTold[] }[]}
 */
export function unseenRules(rules) {
  /** @type {readonly (readonly [string, (rule: import('./harness.js').RulesTold) => boolean])[]} */
  const reasons = [
    ['It works with files there by commands alone: rules come with a file read by the Read tool', ({ why }) => why === 'by-command'],
    ['Gone from the context as it was compacted: they come again with the next file read there', ({ state }) => state === 'compacted'],
    ['Not there, or not read, as the session began', ({ state, why }) => state === 'unread' && (why === 'new' || why === undefined)],
    ['For some files alone: they come once one of those is read', ({ why }) => why === 'waits-for-files'],
    ['Not read beside a CLAUDE.md, unless /config says so: Project instructions', ({ why }) => why === 'beside-claude-md'],
    ['Below the folder that Codex started in: it reads rules down to that one', ({ why }) => why === 'deeper'],
    ["Out of the session's folder, where it works too: rules there are not read by themselves", ({ why }) => why === 'outside'],
  ];
  return reasons.map(([why, isSo]) => ({ why, rules: rules.filter(isSo) })).filter(({ rules: some }) => some.length > 0);
}

/** @type {Readonly<Record<import('./harness.js').SkillState, string>>} */
export const skillStateWords = { on: 'On', 'name-only': 'Name only', 'user-invocable-only': 'Only you', off: 'Off' };

/** Why the viewer did not do as it was told. @param {string} error */
export function refusalWords(error) {
  /** @type {Readonly<Record<string, string>>} */
  const known = {
    'no-answer': 'the viewer did not answer',
    'viewer-failed': 'the viewer could not do it: its log says why',
    'no-json': 'the settings file is no valid JSON now: mend it first',
    'no-folder': "the session's folder is not known",
    'not-found': 'it is not there any more',
    unreachable: "Codex's app server does not answer: codex app-server daemon start",
  };
  return known[error] ?? error;
}

/** @param {never} value @returns {never} */
function unheard(value) {
  throw new Error(`Nothing to say of ${JSON.stringify(value)}`);
}
