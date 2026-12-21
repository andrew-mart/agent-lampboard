// @ts-check
// The terminal footer reflects /model immediately, even between recorded turns.
import { readFile, stat } from 'node:fs/promises';
import { isRecord, text } from '../public/model/narrow.js';
import { codexChoice } from '../public/model/codex-models.js';
import { codexFooterModel } from './codex-screen.js';

/**
 * @typedef {import('../public/model/session-status.js').SessionStatus} SessionStatus
 */

/**
 * The status of a running Codex session — the model and effort its footer names — as of when that was first
 * read: the session's feed asks for it every few hundred ms, and the page is told a status once, anew as another model
 * or effort is chosen. The screen read again only once in rereadMs; none outside a pane.
 * @param {{ place: (id: string, scope: 'pane') => Promise<import('./herdr-view.js').AgentPlace>, screenOf: (pane: string) => Promise<string | undefined>, models: () => Promise<readonly { slug: string, name: string }[]>, now: () => number, rereadMs: number }} deps
 *   place — the pane it runs in (herdr-view.js codexPlace);
 *   screenOf — what a pane shows, as text; models — Codex's models, the id and the name shown (createCodexModels)
 * @returns {(id: string) => Promise<SessionStatus | undefined>}
 */
export function createCodexScreenStatus({ place, screenOf, models, now, rereadMs }) {
  /** @type {Map<string, { readAt: number, status: SessionStatus | undefined }>} */
  const read = new Map();
  /** @type {Map<string, Promise<SessionStatus | undefined>>} */
  const pending = new Map();
  return async (id) => {
    const before = read.get(id);
    if (before !== undefined && now() - before.readAt < rereadMs) return before.status;
    const active = pending.get(id);
    if (active !== undefined) return active;
    const update = footerModel(id).then((model) => {
      const readAt = now();
      const status = statusRead(before?.status, model, readAt);
      read.set(id, { readAt, status });
      return status;
    }).finally(() => pending.delete(id));
    pending.set(id, update);
    return update;
  };

  /**
   * @param {string} id
   * @returns {Promise<{ model: string, effort?: string } | undefined>}
   */
  async function footerModel(id) {
    const where = await place(id, 'pane');
    if (where.found !== 'pane') return undefined;
    const screen = await screenOf(where.pane);
    return screen === undefined ? undefined : codexFooterModel(screen, await models());
  }
}

/**
 * The status a reading makes: the one before, kept with when it was first read, while the reading names the same
 * model and effort.
 * @param {SessionStatus | undefined} before
 * @param {{ model: string, effort?: string } | undefined} named
 * @param {number} at
 * @returns {SessionStatus | undefined}
 */
function statusRead(before, named, at) {
  if (named === undefined) return undefined;
  return before !== undefined && before.model === named.model && before.effort === named.effort ? before : { at, ...named };
}

/**
 * Codex's models, as it keeps them listed in its home (models_cache.json): the id it writes a session with, the name
 * it shows. Read anew once Codex lists them again; none while it has listed none.
 * @param {string} file
 */
export function createCodexModels(file) {
  const empty = modelsOf(undefined);
  /** @type {{ size: number, modifiedAt: number, models: ReturnType<typeof modelsOf> } | undefined} */
  let kept;
  const read = async () => {
    const stats = await stat(file).catch(() => undefined);
    if (stats === undefined) return empty;
    if (kept !== undefined && kept.size === stats.size && kept.modifiedAt === stats.mtimeMs) return kept.models;
    const listed = await readFile(file, 'utf8')
      .then((content) => modelsOf(JSON.parse(content)))
      .catch(() => undefined);
    // a file being written, half of it there, is read the next time
    if (listed === undefined) return kept?.models ?? empty;
    kept = { size: stats.size, modifiedAt: stats.mtimeMs, models: listed };
    return listed;
  };
  const names = async () => (await read()).names;
  names.choices = async () => (await read()).choices;
  return names;
}

/**
 * @param {unknown} cache — models_cache.json
 */
function modelsOf(cache) {
  const listed = isRecord(cache) && Array.isArray(cache.models) ? cache.models : [];
  const choices = listed.flatMap((model) => {
    if (!isRecord(model) || model.visibility !== 'list') return [];
    const levels = Array.isArray(model.supported_reasoning_levels)
      ? model.supported_reasoning_levels.map((item) => isRecord(item) ? item.effort : undefined)
      : [];
    const choice = codexChoice({ slug: model.slug, levels, defaultLevel: model.default_reasoning_level });
    return choice === undefined ? [] : [choice];
  });
  const names = listed.flatMap((model) => {
    const slug = isRecord(model) ? text(model.slug) : undefined;
    const name = isRecord(model) ? text(model.display_name) : undefined;
    return slug === undefined || name === undefined ? [] : [{ slug, name }];
  });
  return { names, choices };
}
