// @ts-check
// Skills, hooks, MCP servers and plugins turned on and off, in the settings that the agents read. Claude Code's are files that its user
// writes: one value is changed in them, and a session running hears of it by itself. Codex changes its own when its app server is asked.
//
// Claude Code has no switch for a single hook. One that is turned off here is taken out of all the settings that have it and kept by the
// viewer, to be put back where it was.
import { join } from 'node:path';
import { isRecord } from '../public/model/narrow.js';
import { changeText } from './change-text.js';
import { hookOwner, settingsOf } from './claude-harness.js';
import { recordsIn } from './context-pieces.js';
import { objectIn, withValueAt } from './json-edit.js';
import { createStateFile } from './state-file.js';
import { createTurns } from './turns.js';

/**
 * A hook taken out of a file of settings. group: what it stood with, such as the matcher; hook: as it was written there.
 * @typedef {{ path: string, event: string, group: Record<string, unknown>, hook: Record<string, unknown> }} HookOff
 *
 * What came of a change. command: to be typed in the session, for it to take the change; error: in the agent's words, or "not-found",
 * "no-folder", "no-json", "unreachable".
 * @typedef {{ ok: true, command?: string } | { ok: false, error: string }} Switched
 *
 * @typedef {{ agent: 'claude' | 'codex', cwd: string | undefined }} Where
 */

/** The hooks turned off. @param {string} file */
export function hooksOffFile(file) {
  return createStateFile(file, { what: 'hooks turned off', empty: /** @type {readonly HookOff[]} */ ([]), parse: parseHooksOff, startsOver: false });
}

/**
 * @param {object} deps
 * @param {string} deps.claudeFolder ~/.claude
 * @param {import('./state-file.js').StateFile<readonly HookOff[]>} deps.hooksOff
 * @param {<Answer>(talk: (ask: import('./codex-asking.js').AskCodex) => Promise<Answer>) => Promise<Answer>} deps.askCodex
 */
export function createHarnessSwitches({ claudeFolder, hooksOff, askCodex }) {
  /** Two changes of one file at a time would lose one of them. */
  const inTurn = createTurns();
  /**
   * Changes one value in a file of settings.
   * @param {string} path
   * @param {readonly [string, ...string[]]} keys
   * @param {(settings: Record<string, unknown>) => unknown} valueOf — by what the file holds then; undefined takes the value out
   * @returns {Promise<Switched>}
   */
  const write = async (path, keys, valueOf) => {
    try {
      await changeText(path, (text) => withValueAt(text, keys, valueOf(objectIn(text))));
      return { ok: true };
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return { ok: false, error: 'no-json' }; // its user is in the middle of writing it, or made a mistake: it is theirs to mend
    }
  };
  /** @param {readonly (readonly [string, Readonly<Record<string, unknown>>])[]} questions @returns {Promise<Switched>} */
  const tellCodex = (questions) =>
    askCodex(async (ask) => {
      for (const [method, params] of questions) {
        const reply = await ask(method, params);
        if (!reply.ok) return reply;
      }
      return { ok: true };
    });

  return {
    /**
     * @param {Where} where
     * @param {{ name: string, path?: string, state: import('../public/model/harness.js').SkillState, scope: 'user' | 'project' }} skill
     * @returns {Promise<Switched>}
     */
    async skill({ agent, cwd }, { name, path, state, scope }) {
      if (agent === 'codex') return tellCodex([['skills/config/write', { ...(path === undefined ? { name } : { path }), enabled: state !== 'off' }]]);
      if (scope === 'project' && cwd === undefined) return { ok: false, error: 'no-folder' };
      // what is nowhere set is on, but the project may have to say so against the user's word
      const isPlain = state === 'on' && scope === 'user';
      const file = scope === 'user' || cwd === undefined ? join(claudeFolder, 'settings.json') : join(cwd, '.claude', 'settings.local.json');
      return inTurn(() => write(file, ['skillOverrides', name], () => (isPlain ? undefined : state)));
    },

    /** @param {Where} where @param {{ id: string, isOn: boolean }} plugin @returns {Promise<Switched>} */
    async plugin({ agent, cwd }, { id, isOn }) {
      if (agent === 'codex') return tellCodex([['config/value/write', { keyPath: `plugins.${JSON.stringify(id)}.enabled`, value: isOn, mergeStrategy: 'upsert' }]]);
      const settings = await settingsOf({ config: claudeFolder, cwd });
      const has = settings.findLast(({ json }) => isRecord(json.enabledPlugins) && json.enabledPlugins[id] !== undefined);
      const written = await inTurn(() => write(has?.path ?? join(claudeFolder, 'settings.json'), ['enabledPlugins', id], () => isOn));
      return written.ok ? { ok: true, command: '/reload-plugins' } : written;
    },

    /** A server of Codex's: Claude Code turns its own on and off by a command typed in the session. @param {Where} where @param {{ name: string, isOn: boolean }} server @returns {Promise<Switched>} */
    async server({ agent }, { name, isOn }) {
      if (agent !== 'codex') return { ok: true, command: `/mcp ${isOn ? 'enable' : 'disable'} ${name}` };
      const key = /^[\w-]+$/.test(name) ? name : JSON.stringify(name);
      return tellCodex([['config/value/write', { keyPath: `mcp_servers.${key}.enabled`, value: isOn, mergeStrategy: 'upsert' }], ['config/mcpServer/reload', {}]]);
    },

    /** A hook of Claude Code's. @param {Where} where @param {{ key: string, isOn: boolean }} hook @returns {Promise<Switched>} */
    hook: ({ cwd }, { key, isOn }) =>
      inTurn(async () => {
        const settings = await settingsOf({ config: claudeFolder, cwd });
        return isOn ? putBack(key, settings) : takeOut(key, settings);
      }),
  };

  /** @param {string} key @param {readonly import('./claude-harness.js').SettingsFile[]} settings @returns {Promise<Switched>} */
  async function takeOut(key, settings) {
    const found = settings.flatMap(({ path, json }) => Object.entries(isRecord(json.hooks) ? json.hooks : {}).flatMap(([event, groups]) => hooksIn(groups).filter(({ hook }) => hookOwner(event, hook) === key).map((one) => ({ path, event, ...one }))));
    if (found.length === 0) return { ok: false, error: 'not-found' };
    const taken = new Set(found.map(textOf));
    // kept first: taken out and lost is worse than in both places
    await hooksOff.change((list) => [...list.filter((one) => !taken.has(textOf(one))), ...found]);
    for (const { path, event } of found) {
      const written = await write(path, ['hooks', event], (json) => {
        // one that came there this moment is kept nowhere, and stays
        const left = without(groupsOf(json, event), (group, hook) => taken.has(textOf({ path, event, group, hook })));
        return left.length === 0 ? undefined : left;
      });
      if (!written.ok) return written;
    }
    return { ok: true };
  }

  /** @param {string} key @param {readonly import('./claude-harness.js').SettingsFile[]} settings @returns {Promise<Switched>} */
  async function putBack(key, settings) {
    const off = (await hooksOff.read()).filter(({ path, event, hook }) => hookOwner(event, hook) === key && settings.some((file) => file.path === path));
    if (off.length === 0) return { ok: false, error: 'not-found' };
    for (const one of off) {
      const written = await write(one.path, ['hooks', one.event], (json) => withHook(groupsOf(json, one.event), one));
      if (!written.ok) return written;
      await hooksOff.change((list) => list.filter((kept) => textOf(kept) !== textOf(one)));
    }
    return { ok: true };
  }
}

/** What tells a hook that was taken out from any other. @param {HookOff} one */
function textOf({ path, event, group, hook }) {
  return JSON.stringify([path, event, group, hook]);
}

/** The groups of an event, as settings have them. @param {Record<string, unknown>} json @param {string} event @returns {readonly unknown[]} */
function groupsOf(json, event) {
  const groups = isRecord(json.hooks) ? json.hooks[event] : undefined;
  return Array.isArray(groups) ? groups : [];
}

/** Each hook of these groups, with what it stands with. @param {unknown} groups @returns {readonly Pick<HookOff, 'group' | 'hook'>[]} */
function hooksIn(groups) {
  return recordsIn(groups).flatMap(({ hooks, ...group }) => recordsIn(hooks).map((hook) => ({ group, hook })));
}

/** The groups of an event without some of its hooks. @param {readonly unknown[]} groups @param {(group: Record<string, unknown>, hook: Record<string, unknown>) => boolean} isOut */
function without(groups, isOut) {
  return groups.flatMap((one) => {
    if (!isRecord(one) || !Array.isArray(one.hooks)) return [one];
    const { hooks, ...group } = one;
    const left = hooks.filter((hook) => !(isRecord(hook) && isOut(group, hook)));
    return left.length === hooks.length ? [one] : left.length === 0 ? [] : [{ ...group, hooks: left }];
  });
}

/** A hook among those that it stood with, or in a group of its own; once, if its user put it back meanwhile. @param {readonly unknown[]} groups @param {HookOff} off */
function withHook(groups, { group, hook }) {
  const [same, own] = [JSON.stringify(group), JSON.stringify(hook)];
  const at = groups.findIndex((one) => {
    if (!isRecord(one) || !Array.isArray(one.hooks)) return false;
    const { hooks, ...rest } = one;
    return JSON.stringify(rest) === same;
  });
  const there = groups[at];
  if (!isRecord(there) || !Array.isArray(there.hooks)) return [...groups, { ...group, hooks: [hook] }];
  if (there.hooks.some((one) => JSON.stringify(one) === own)) return groups;
  return groups.with(at, { ...there, hooks: [...there.hooks, hook] });
}

/** @param {unknown} json @returns {readonly HookOff[] | undefined} */
function parseHooksOff(json) {
  if (!Array.isArray(json)) return undefined;
  const hooks = json.flatMap((one) => (isRecord(one) && typeof one.path === 'string' && typeof one.event === 'string' && isRecord(one.group) && isRecord(one.hook) ? [{ path: one.path, event: one.event, group: one.group, hook: one.hook }] : []));
  return hooks.length === json.length ? hooks : undefined;
}
