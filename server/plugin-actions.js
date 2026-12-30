// @ts-check
// The actions that herdr's plugins have for a tab, those whose manifest says `contexts = ["tab"]`: the page offers them in
// the tab's menu. herdr runs one beside, in the plugin's own process, and tells in the plugin's log how that ended.
import { setTimeout as delay } from 'node:timers/promises';
import { onOneLine } from '../public/model/herdr.js';
import { isRecord, text } from '../public/model/narrow.js';
import { succeeded } from './herdr.js';

/** Plugins come and go by hand: their actions are asked for this often at most. */
const askedEveryMs = 30_000;
/** Between two looks at the log of one that runs. */
const lookEveryMs = 300;
/** One that runs longer goes on by itself: the page has waited enough. */
const waitedMs = 120_000;
/** So much of what a plugin says of its failure is shown under the menu. */
const mostWhyChars = 200;

/** This computer, as herdr's manifests name it. */
const platform = /** @type {Partial<Record<NodeJS.Platform, string>>} */ ({ win32: 'windows', darwin: 'macos' })[process.platform] ?? process.platform;

/** @typedef {import('../public/model/herdr.js').TabAction} TabAction */

/** @param {import('./composer.js').RunHerdr} herdr */
export function createPluginActions(herdr) {
  /** @type {{ at: number, actions: Promise<readonly TabAction[]> } | undefined} */
  let asked;

  const ask = async () => {
    const reply = await herdr(['plugin', 'actions']);
    // a herdr without plugins, or one reached by its program alone, has none
    return succeeded(reply) ? tabActionsIn(reply.json) : [];
  };

  /** @returns {Promise<readonly TabAction[]>} */
  const forTabs = () => {
    if (asked === undefined || Date.now() - asked.at >= askedEveryMs) asked = { at: Date.now(), actions: ask() };
    return asked.actions;
  };

  /**
   * How an action that was started has ended.
   * @param {string} plugin
   * @param {string} log — its entry in the plugin's log
   * @returns {Promise<Record<string, unknown> | undefined>} — none: herdr does not tell, or it runs still
   */
  const endOf = async (plugin, log) => {
    for (const since = Date.now(); Date.now() - since < waitedMs; await delay(lookEveryMs)) {
      const reply = await herdr(['plugin', 'logs', plugin]);
      const entry = succeeded(reply) ? recordsIn(reply.json, 'logs').find((one) => one.log_id === log) : undefined;
      if (entry?.status !== 'running') return entry;
    }
    return undefined;
  };

  return {
    forTabs,
    /**
     * Runs one of those actions on a tab.
     * @param {{ plugin: string, action: string, tab: string }} what
     * @returns {Promise<import('../public/model/herdr-commands.js').TabActed>} — once it has ended
     */
    async run({ plugin, action, tab }) {
      const isOffered = (await forTabs()).some((one) => one.plugin === plugin && one.action === action);
      const reply = isOffered ? await herdr(['plugin', 'invoke', plugin, action, tab]) : undefined;
      const started = reply !== undefined && succeeded(reply) && isRecord(reply.json) && isRecord(reply.json.result) ? reply.json.result.log : undefined;
      const log = isRecord(started) ? text(started.log_id) : undefined;
      const end = log === undefined ? undefined : await endOf(plugin, log);
      if (end?.status === 'succeeded') return { ok: true };
      const why = onOneLine(text(end?.stderr) ?? '').slice(0, mostWhyChars);
      return { ok: false, error: 'failed', ...(why === '' ? {} : { why }) };
    },
  };
}

/** @param {unknown} json — herdr's reply to plugin actions @returns {TabAction[]} */
function tabActionsIn(json) {
  return recordsIn(json, 'actions').flatMap(({ plugin_id, action_id, title, contexts, platforms }) => {
    const [plugin, action, name] = [text(plugin_id), text(action_id), text(title)];
    const isForTab = Array.isArray(contexts) && contexts.includes('tab');
    const runsHere = !Array.isArray(platforms) || platforms.includes(platform);
    return plugin === undefined || action === undefined || name === undefined || !isForTab || !runsHere ? [] : [{ plugin, action, title: name }];
  });
}

/** The records of a list in herdr's reply. @param {unknown} json @param {string} list @returns {Record<string, unknown>[]} */
function recordsIn(json, list) {
  const result = isRecord(json) ? json.result : undefined;
  const found = isRecord(result) ? result[list] : undefined;
  return Array.isArray(found) ? found.filter(isRecord) : [];
}
