// @ts-check
// A Codex session's model before its first message. Codex writes its session file — the model in it — with that
// message; till then the footer of its terminal, its status line, names the model: read off the pane it runs in.
import { readFile, stat } from 'node:fs/promises';
import { isRecord, text } from '../public/model/narrow.js';
import { codexFooterModel } from './codex-screen.js';

/**
 * @typedef {import('../public/model/session-status.js').SessionStatus} SessionStatus
 */

/**
 * The status of a Codex session not written yet — the model and effort its footer names — as of when that was first
 * read: the session's feed asks for it every few hundred ms, and the page is told a status once, anew as another model
 * or effort is chosen. The screen read again only once in rereadMs; none once the session is written, or outside a pane.
 * @param {{ written: (id: string) => Promise<boolean>, place: (id: string) => Promise<import('./herdr-view.js').AgentPlace>, screenOf: (pane: string) => Promise<string | undefined>, models: () => Promise<readonly { slug: string, name: string }[]>, now: () => number, rereadMs: number }} deps
 *   written — whether Codex has written the session's file; place — the pane it runs in (herdr-view.js codexPlace);
 *   screenOf — what a pane shows, as text; models — Codex's models, the id and the name shown (createCodexModels)
 * @returns {(id: string) => Promise<SessionStatus | undefined>}
 */
export function createCodexScreenStatus({ written, place, screenOf, models, now, rereadMs }) {
  /** @type {Map<string, { readAt: number, status: SessionStatus | undefined }>} */
  const read = new Map();
  return async (id) => {
    if (await written(id)) {
      read.delete(id);
      return undefined;
    }
    const before = read.get(id);
    if (before !== undefined && now() - before.readAt < rereadMs) return before.status;
    const status = statusRead(before?.status, await footerModel(id), now());
    read.set(id, { readAt: now(), status });
    return status;
  };

  /**
   * @param {string} id
   * @returns {Promise<{ model: string, effort?: string } | undefined>}
   */
  async function footerModel(id) {
    const where = await place(id);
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
 * @returns {() => Promise<readonly { slug: string, name: string }[]>}
 */
export function createCodexModels(file) {
  /** @type {{ size: number, modifiedAt: number, models: readonly { slug: string, name: string }[] } | undefined} */
  let kept;
  return async () => {
    const stats = await stat(file).catch(() => undefined);
    if (stats === undefined) return [];
    if (kept !== undefined && kept.size === stats.size && kept.modifiedAt === stats.mtimeMs) return kept.models;
    const listed = await readFile(file, 'utf8')
      .then((content) => modelsOf(JSON.parse(content)))
      .catch(() => undefined);
    // a file being written, half of it there, is read the next time
    if (listed === undefined) return kept?.models ?? [];
    kept = { size: stats.size, modifiedAt: stats.mtimeMs, models: listed };
    return listed;
  };
}

/**
 * @param {unknown} cache — models_cache.json
 * @returns {{ slug: string, name: string }[]}
 */
function modelsOf(cache) {
  const listed = isRecord(cache) && Array.isArray(cache.models) ? cache.models : [];
  return listed.flatMap((model) => {
    const slug = isRecord(model) ? text(model.slug) : undefined;
    const name = isRecord(model) ? text(model.display_name) : undefined;
    return slug === undefined || name === undefined ? [] : [{ slug, name }];
  });
}
