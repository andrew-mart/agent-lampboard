// @ts-check
// What Codex is given in a folder: its skills, hooks, MCP servers and plugins, as its app server tells them. The servers' own state is
// not asked for: that would start each of them.
import { isRecord, text } from '../public/model/narrow.js';
import { howStarted } from './claude-harness.js';
import { recordsIn } from './context-pieces.js';

/**
 * @typedef {import('../public/model/harness.js').SkillSet} SkillSet
 * @typedef {import('../public/model/harness.js').HookSet} HookSet
 * @typedef {import('../public/model/harness.js').ServerSet} ServerSet
 * @typedef {import('../public/model/harness.js').PluginSet} PluginSet
 */

/** @type {Readonly<Record<string, string>>} */
const sources = { user: 'personal', repo: 'project', system: 'built-in', admin: 'admin' };
/** Why a hook that is set up does not run. @type {Readonly<Record<string, string>>} */
const whyOff = { untrusted: 'not trusted yet: /hooks in Codex', modified: 'changed since it was trusted: /hooks in Codex' };

/**
 * @param {import('./codex-asking.js').AskCodex} ask
 * @param {string | undefined} cwd
 * @returns {Promise<{ skills: readonly SkillSet[], hooks: readonly HookSet[], servers: readonly ServerSet[], plugins: readonly PluginSet[] } | undefined>}
 *   None when its app server is out of reach.
 */
export async function codexHarness(ask, cwd) {
  const cwds = cwd === undefined ? {} : { cwds: [cwd] };
  const [skillsTold, hooksTold, pluginsTold, configTold] = await Promise.all([ask('skills/list', cwds), ask('hooks/list', cwds), ask('plugin/installed', cwds), ask('config/read', { includeLayers: false, ...(cwd === undefined ? {} : { cwd }) })]);
  if (!skillsTold.ok && !configTold.ok) return undefined;
  const skills = listedIn(skillsTold, 'data').flatMap((entry) => recordsIn(entry.skills)).map(skillSet);
  const hooks = listedIn(hooksTold, 'data').flatMap((entry) => recordsIn(entry.hooks)).map(hookSet);
  const config = configTold.ok && isRecord(configTold.result) && isRecord(configTold.result.config) ? configTold.result.config : {};
  const servers = Object.entries(isRecord(config.mcp_servers) ? config.mcp_servers : {}).flatMap(([name, how]) => (isRecord(how) ? [serverSet(name, how)] : []));
  const plugins = listedIn(pluginsTold, 'marketplaces').flatMap((marketplace) => recordsIn(marketplace.plugins).map((plugin) => pluginSet(plugin, text(marketplace.name), { skills, hooks })));
  return { skills, hooks, servers, plugins };
}

/** So long what Codex told of a folder is good. */
const goodForMs = 5000;

/**
 * What is set up for Codex in each folder. It is asked for again and again while a page shows it: what the app server told is good for
 * a while, unless something was changed since.
 * @param {<Answer>(talk: (ask: import('./codex-asking.js').AskCodex) => Promise<Answer>) => Promise<Answer>} askCodex
 * @param {{ now: () => number }} clock
 */
export function codexSetUps(askCodex, { now }) {
  /** @type {Map<string, { at: number, told: ReturnType<typeof codexHarness> }>} */
  const byFolder = new Map();
  return {
    /** @param {string | undefined} cwd */
    of(cwd) {
      const known = byFolder.get(cwd ?? '');
      if (known !== undefined && now() - known.at < goodForMs) return known.told;
      const told = askCodex((ask) => codexHarness(ask, cwd)).catch(() => undefined);
      byFolder.set(cwd ?? '', { at: now(), told });
      return told;
    },
    /** Something of it is changed. @type {typeof askCodex} */
    async change(talk) {
      try {
        return await askCodex(talk);
      } finally {
        byFolder.clear();
      }
    },
  };
}

/** A server by the name that its tools have in Codex. @param {string} name */
export function codexServerOwner(name) {
  return `server:${name.replaceAll(/\W/g, '_')}`;
}

/** @param {import('./codex-asking.js').CodexReply} reply @param {string} field */
function listedIn(reply, field) {
  return reply.ok && isRecord(reply.result) ? recordsIn(reply.result[field]) : [];
}

/** @param {Record<string, unknown>} skill @returns {SkillSet} */
function skillSet({ name, description, path, scope, enabled, pluginId }) {
  const plugin = text(pluginId);
  return {
    key: `skill:${String(name)}`,
    name: String(name),
    about: text(description) ?? '',
    source: plugin?.replace(/@.*$/, '') ?? sources[String(scope)] ?? String(scope),
    ...(typeof path === 'string' ? { path } : {}),
    ...(plugin === undefined ? {} : { plugin }),
    state: enabled === false ? 'off' : 'on',
    ...(enabled === false ? { decidedIn: /** @type {const} */ ('user') } : {}),
  };
}

/** @param {Record<string, unknown>} hook @returns {HookSet} */
function hookSet({ eventName, matcher, handlerType, command, server, tool, sourcePath, source, pluginId, enabled, trustStatus }) {
  const event = String(eventName).replace(/^./, (first) => first.toUpperCase());
  const runs = text(command) ?? [text(server), text(tool)].filter((part) => part !== undefined).join(' · ');
  const plugin = text(pluginId);
  const offBecause = enabled === false ? 'turned off: /hooks in Codex' : whyOff[String(trustStatus)];
  return {
    key: `hook:${event}:${runs}`,
    event,
    matcher: text(matcher) ?? '',
    type: text(handlerType) ?? 'command',
    runs,
    scope: plugin !== undefined ? 'plugin' : source === 'project' ? 'project' : 'user',
    from: { path: String(sourcePath) },
    ...(plugin === undefined ? {} : { plugin }),
    ...(offBecause === undefined ? {} : { isOff: true, offBecause }),
  };
}

/** @param {string} name @param {Record<string, unknown>} how @returns {ServerSet} */
function serverSet(name, how) {
  return { key: codexServerOwner(name), name, scope: 'user', how: howStarted(how), isOff: how.enabled === false };
}

/** @param {Record<string, unknown>} plugin @param {string | undefined} marketplace @param {{ skills: readonly SkillSet[], hooks: readonly HookSet[] }} known @returns {PluginSet} */
function pluginSet({ id, name, localVersion, version, enabled }, marketplace, { skills, hooks }) {
  const key = String(id);
  const told = text(localVersion) ?? text(version);
  return {
    id: key,
    name: String(name),
    ...(marketplace === undefined ? {} : { marketplace }),
    ...(told === undefined ? {} : { version: told }),
    isOn: enabled !== false,
    brings: { skills: skills.filter(({ plugin }) => plugin === key).length, servers: 0, hooks: hooks.filter(({ plugin }) => plugin === key).length, agents: 0 },
  };
}
