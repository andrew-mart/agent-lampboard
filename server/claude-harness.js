// @ts-check
// What Claude Code is given in a folder: its skills, hooks, MCP servers and plugins, by the files that it reads itself — its settings,
// its state, those of the project and of the plugins. Read anew each time, and only read.
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { count, isRecord, text } from '../public/model/narrow.js';
import { skillStates } from '../public/model/harness.js';
import { serverOwner } from './claude-context.js';
import { claudeCommandFiles, claudePlugins, claudeSyncedSkills, readJson } from './commands.js';
import { folderKey } from './folders.js';
import { samePath } from '../public/model/paths.js';

/**
 * @typedef {import('../public/model/harness.js').SkillSet} SkillSet
 * @typedef {import('../public/model/harness.js').HookSet} HookSet
 * @typedef {import('../public/model/harness.js').ServerSet} ServerSet
 * @typedef {import('../public/model/harness.js').PluginSet} PluginSet
 * @typedef {import('../public/model/harness.js').SettingsScope} SettingsScope
 * @typedef {import('./commands.js').ClaudePlugin} ClaudePlugin
 *
 * A file of settings. text: as it is written, for its lines to be found; json: none where it cannot be read.
 * @typedef {{ scope: SettingsScope, path: string, text: string, json: Record<string, unknown> }} SettingsFile
 *
 * @typedef {{ config: string, stateFile: string, cwd: string | undefined }} ClaudePlace — config: Claude Code's folder, ~/.claude;
 *   stateFile: its state, ~/.claude.json; cwd: the session's folder, none while it is not known
 */

/** The skills that come with Claude Code, as of 2.1.358. One that has no file and is not among them may be new, or was taken away. */
const bundledSkills = new Set(['claude-api', 'claude-in-chrome', 'code-review', 'dataviz', 'doctor', 'fewer-permission-prompts', 'init', 'keybindings-help', 'loop', 'plugin-authoring', 'run', 'schedule', 'security-review', 'simplify', 'update-config', 'workflow-authoring']);
/** A script that a command runs: in quotes whatever its path has in it, or in the open up to a blank. */
const scriptPath = /"([^"]+\.(?:[cm]?js|ts|py|sh|ps1|rb))"|'([^']+\.(?:[cm]?js|ts|py|sh|ps1|rb))'|([^\s"';|&]+\.(?:[cm]?js|ts|py|sh|ps1|rb))(?=$|[\s"';|&])/;
/** What holds a secret in how a server is started: a flag and its value, in one word or in two. */
const secretFlag = /(token|key|secret|password|auth)/i;

/**
 * @param {ClaudePlace & { hooksOff?: readonly import('./harness-switches.js').HookOff[] }} place — hooksOff: those that were turned off on the page
 * @returns {Promise<{ skills: readonly SkillSet[], otherSkills: readonly SkillSet[], hooks: readonly HookSet[], servers: readonly ServerSet[], plugins: readonly PluginSet[] }>}
 *   otherSkills: those that the session tells whether it has them: of the user's account, and those without a file that the settings
 *   have something to say of
 */
export async function claudeHarness({ config, stateFile, cwd, hooksOff = [] }) {
  const [settings, state, plugins, files, synced] = await Promise.all([settingsOf({ config, cwd }), readJson(stateFile), claudePlugins({ config, cwd }), claudeCommandFiles({ config, cwd }), claudeSyncedSkills({ config })]);
  const running = plugins.flatMap((plugin) => (plugin.isOn && plugin.folder !== undefined ? [{ ...plugin, folder: plugin.folder }] : []));
  const [ofPlugins, servers] = await Promise.all([Promise.all(running.map(pluginHooks)), serversOf(state ?? {}, { cwd, plugins: running })]);
  const hooks = [...settings.flatMap((file) => [...hooksIn(file, { scope: file.scope, root: cwd }), ...turnedOff(file, { hooksOff, root: cwd })]), ...ofPlugins.flat()];
  const known = { settings, plugins, usage: usageIn(state?.skillUsage) };
  const [skills, ofAccount] = [files.map((file) => skillSet(file, known)), synced.map((file) => skillSet(file, known))];
  const withFile = new Set([...skills, ...ofAccount].map(({ name }) => name));
  const spokenOf = new Set(settings.flatMap(({ json }) => (isRecord(json.skillOverrides) ? Object.keys(json.skillOverrides) : [])));
  const withoutFile = [...spokenOf].filter((name) => !withFile.has(name)).map((name) => ({ key: `skill:${name}`, name, about: '', ...originOf(name), ...(stateOf(name, settings) ?? { state: /** @type {const} */ ('on') }), ...known.usage(name) }));
  const agents = await Promise.all(plugins.map(({ folder }) => (folder === undefined ? 0 : markdownIn(join(folder, 'agents')))));
  return {
    skills,
    otherSkills: [...ofAccount, ...withoutFile],
    hooks,
    servers,
    plugins: plugins.map((plugin, at) => ({
      ...told(plugin),
      decidedIn: scopeOf(settings, 'enabledPlugins', plugin.id) ?? 'user',
      brings: {
        skills: skills.filter((skill) => skill.plugin === plugin.id).length,
        servers: servers.filter((server) => server.plugin === plugin.id).length,
        hooks: new Set(hooks.filter((hook) => hook.plugin === plugin.id).map(({ key }) => key)).size,
        agents: plugin.isOn ? (agents[at] ?? 0) : 0,
      },
      ...usageIn(state?.pluginUsage)(plugin.id),
    })),
  };
}

/** The files of settings, the nearest to the session last: what it says goes before the others. @param {Pick<ClaudePlace, 'config' | 'cwd'>} place @returns {Promise<readonly SettingsFile[]>} */
export async function settingsOf({ config, cwd }) {
  /** @type {readonly (readonly [SettingsScope, string])[]} */
  const places = [['user', join(config, 'settings.json')], ...(cwd === undefined ? [] : [/** @type {const} */ (['project', join(cwd, '.claude', 'settings.json')]), /** @type {const} */ (['local', join(cwd, '.claude', 'settings.local.json')])])];
  // in the home folder the settings of the user are the project's too
  const files = places.filter(([, path], at) => places.findIndex(([, other]) => samePath(other, path)) === at);
  return Promise.all(files.map(async ([scope, path]) => ({ scope, path, text: await readFile(path, 'utf8').catch(() => ''), json: (await readJson(path)) ?? {} })));
}

/** Whether Claude Code is set to read AGENTS.md beside CLAUDE.md: the plugin that reads it goes by the user's settings. @param {readonly SettingsFile[]} settings */
export function readsBothRules(settings) {
  const plugins = settings.find(({ scope }) => scope === 'user')?.json.pluginConfigs;
  const reading = isRecord(plugins) ? (plugins['cc-plugin-agents-md@builtin'] ?? plugins['agents-md@builtin']) : undefined;
  return isRecord(reading) && isRecord(reading.options) && reading.options.instructionFiles === 'claude-md-and-agents-md';
}

/** The nearest settings that have something to say of one thing. @param {readonly SettingsFile[]} settings @param {string} key @param {string} name */
function scopeOf(settings, key, name) {
  return settings.findLast(({ json }) => isRecord(json[key]) && json[key][name] !== undefined)?.scope;
}

/**
 * @param {import('./commands.js').CommandFile} file
 * @param {{ settings: readonly SettingsFile[], plugins: readonly ClaudePlugin[], usage: ReturnType<typeof usageIn> }} known
 * @returns {SkillSet}
 */
function skillSet({ name: called, about, source, path, isForUser }, { settings, plugins, usage }) {
  const name = called.slice('/'.length);
  const plugin = source === 'personal' || source === 'project' ? undefined : plugins.find((one) => one.folder !== undefined && path.startsWith(one.folder))?.id;
  const set = plugin === undefined ? stateOf(name, settings) : undefined;
  return {
    key: `skill:${name}`,
    name,
    about,
    source,
    path,
    ...(plugin === undefined ? {} : { plugin }),
    ...(isForUser && set?.state !== 'off' ? { state: /** @type {const} */ ('user-invocable-only'), decidedIn: /** @type {const} */ ('skill') } : (set ?? { state: /** @type {const} */ ('on') })),
    ...usage(name),
  };
}

/** Where a skill comes from that has no file, by its name. @param {string} name @returns {Pick<SkillSet, 'source' | 'plugin'>} */
export function originOf(name) {
  if (name.startsWith('anthropic-skills:')) return { source: 'claude.ai' };
  // one of a folder inside the project has the folder's path there
  const [, plugin] = /^([^:/]+):/.exec(name) ?? [];
  return plugin === undefined ? { source: bundledSkills.has(name) ? 'built-in' : 'no file' } : { source: plugin, plugin };
}

/** What the settings nearest to the project say of a skill. @param {string} name @param {readonly SettingsFile[]} settings */
function stateOf(name, settings) {
  return settings.flatMap(({ scope, json }) => stateIn(json, name).map((state) => ({ state, decidedIn: scope === 'local' ? /** @type {const} */ ('project') : scope }))).at(-1);
}

/** @param {Record<string, unknown>} json — of settings @param {string} name */
function stateIn(json, name) {
  const said = isRecord(json.skillOverrides) ? json.skillOverrides[name] : undefined;
  return skillStates.filter((state) => state === said);
}

/**
 * The hooks that a file tells: settings, or a plugin's own.
 * @param {Pick<SettingsFile, 'path' | 'text' | 'json'>} file
 * @param {{ scope: HookSet['scope'], root: string | undefined, plugin?: string }} whose — root: the folder that their scripts are told from
 * @returns {readonly HookSet[]}
 */
function hooksIn({ path, text: written, json }, { scope, root, plugin }) {
  if (!isRecord(json.hooks)) return [];
  let from = 0;
  return Object.entries(json.hooks).flatMap(([event, groups]) =>
    (Array.isArray(groups) ? groups.filter(isRecord) : []).flatMap((group) =>
      (Array.isArray(group.hooks) ? group.hooks.filter(isRecord) : []).map((hook) => {
        const type = text(hook.type) ?? 'command';
        const runs = runBy(hook);
        const when = text(hook.if);
        // in the order that they stand in, each found after the one before
        const at = written.indexOf(JSON.stringify(runs), from);
        if (at !== -1) from = at + 1;
        const script = type === 'command' ? scriptOf(runs, root) : undefined;
        return { key: hookOwner(event, hook), event, matcher: text(group.matcher) ?? '', ...(when === undefined ? {} : { when }), type, runs, ...(script === undefined ? {} : { script }), scope, from: { path, line: at === -1 ? 1 : written.slice(0, at).split('\n').length }, ...(plugin === undefined ? {} : { plugin }) };
      }),
    ),
  );
}

/** What a hook runs: a command, an address, a prompt, a tool of a server. @param {Record<string, unknown>} hook */
function runBy(hook) {
  return text(hook.command) ?? text(hook.url) ?? text(hook.prompt) ?? [text(hook.server), text(hook.tool)].filter((part) => part !== undefined).join(' · ');
}

/**
 * What tells a hook from another: its event, and what it runs. One that has words to be shown while it runs Claude Code writes down by
 * them.
 * @param {string} event
 * @param {Record<string, unknown>} hook — as the settings have it
 */
export function hookOwner(event, hook) {
  return `hook:${event}:${text(hook.statusMessage) ?? runBy(hook)}`;
}

/** The hooks taken out of a file of settings: they are told after those in it. @param {SettingsFile} file @param {{ hooksOff: readonly import('./harness-switches.js').HookOff[], root: string | undefined }} known @returns {readonly HookSet[]} */
function turnedOff({ scope, path }, { hooksOff, root }) {
  const own = hooksOff.filter((one) => one.path === path);
  return own.flatMap(({ event, group, hook }) => hooksIn({ path, text: '', json: { hooks: { [event]: [{ ...group, hooks: [hook] }] } } }, { scope, root }).map((set) => ({ ...set, isOff: true })));
}

/** The script that a command runs, by its whole path. @param {string} command @param {string | undefined} root @returns {string | undefined} */
function scriptOf(command, root) {
  const [, double, single, open] = scriptPath.exec(command) ?? [];
  const found = (double ?? single ?? open)?.replace(/^\$\{?(?:CLAUDE_PLUGIN_ROOT|CLAUDE_PROJECT_DIR)\}?/, root ?? '').replace(/^~(?=[\\/])/, homedir());
  return found === undefined || !/^(?:[A-Za-z]:)?[\\/]/.test(found) ? undefined : found;
}

/** @param {ClaudePlugin & { folder: string }} plugin */
async function pluginHooks({ id, folder }) {
  const path = join(folder, 'hooks', 'hooks.json');
  return hooksIn({ path, text: await readFile(path, 'utf8').catch(() => ''), json: (await readJson(path)) ?? {} }, { scope: 'plugin', root: folder, plugin: id });
}

/**
 * The servers set up: in Claude Code's state for the user and for this folder alone, in the project's .mcp.json, by the plugins.
 * @param {Record<string, unknown>} state
 * @param {{ cwd: string | undefined, plugins: readonly (ClaudePlugin & { folder: string })[] }} known
 * @returns {Promise<readonly ServerSet[]>}
 */
async function serversOf(state, { cwd, plugins }) {
  const projects = isRecord(state.projects) ? state.projects : {};
  const key = cwd === undefined ? undefined : folderKey(resolve(cwd));
  const here = Object.entries(projects).filter(([folder]) => key !== undefined && folderKey(resolve(folder)) === key).flatMap(([, project]) => (isRecord(project) ? [project] : []));
  const off = new Set(here.flatMap(({ disabledMcpServers }) => (Array.isArray(disabledMcpServers) ? disabledMcpServers : [])));
  /** @param {unknown} set @param {ServerSet['scope']} scope @param {{ from?: string, plugin?: ClaudePlugin }} [more] @returns {ServerSet[]} */
  const serversIn = (set, scope, { from, plugin } = {}) =>
    Object.entries(isRecord(set) ? set : {}).flatMap(([own, how]) => {
      if (!isRecord(how)) return [];
      const name = plugin === undefined ? own : `plugin:${plugin.name}:${own}`;
      return [{ key: serverOwner(name), name, scope, how: howStarted(how), isOff: off.has(name), ...(from === undefined ? {} : { from }), ...(plugin === undefined ? {} : { plugin: plugin.id }) }];
    });
  const projectFile = cwd === undefined ? undefined : join(cwd, '.mcp.json');
  const ofProject = projectFile === undefined ? undefined : (await readJson(projectFile))?.mcpServers;
  const ofPlugins = await Promise.all(
    plugins.map(async (plugin) => {
      const from = join(plugin.folder, '.mcp.json');
      const json = (await readJson(from)) ?? {};
      return serversIn(json.mcpServers ?? json, 'plugin', { from, plugin });
    }),
  );
  return [...serversIn(state.mcpServers, 'user'), ...here.flatMap(({ mcpServers }) => serversIn(mcpServers, 'local')), ...serversIn(ofProject, 'project', projectFile === undefined ? {} : { from: projectFile }), ...ofPlugins.flat()];
}

/** How a server is reached, what may be a secret left out. @param {Record<string, unknown>} how */
export function howStarted({ command, args, url }) {
  if (typeof url === 'string') return url.replace(/[?#].*$/, '');
  const words = (Array.isArray(args) ? args : []).map(String);
  return [String(command), ...words.map((word, at) => hidden(word, words[at - 1]))].join(' ');
}

/** @param {string} word @param {string | undefined} before */
function hidden(word, before) {
  if (secretFlag.test(word.split('=')[0] ?? '') && word.includes('=')) return `${word.slice(0, word.indexOf('='))}=…`;
  return before !== undefined && /^-/.test(before) && !before.includes('=') && secretFlag.test(before) && !word.startsWith('-') ? '…' : word;
}

/** How often each was used, as Claude Code counts it. @param {unknown} usage */
function usageIn(usage) {
  return (/** @type {string} */ name) => {
    const used = isRecord(usage) && isRecord(usage[name]) ? usage[name] : {};
    const [uses, lastUsedAt] = [count(used.usageCount), count(used.lastUsedAt)];
    return { ...(uses === undefined ? {} : { uses }), ...(lastUsedAt === undefined ? {} : { lastUsedAt }) };
  };
}

/** A plugin without what is not known of it. @param {ClaudePlugin} plugin */
function told({ id, name, marketplace, version, isOn, folder }) {
  return { id, name, ...(marketplace === undefined ? {} : { marketplace }), ...(version === undefined ? {} : { version }), isOn, ...(folder === undefined ? {} : { folder }) };
}

/** How many markdown files are in a folder. @param {string} folder */
async function markdownIn(folder) {
  return (await readdir(folder).catch(() => [])).filter((name) => name.endsWith('.md')).length;
}
