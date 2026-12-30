// @ts-check
import { isRecord } from './narrow.js';

/** @typedef {Readonly<{ slug: string, levels: readonly string[], defaultLevel?: string }>} CodexChoice */

/**
 * Only individual model and effort tokens may become arguments of /model.
 * @param {unknown} raw
 * @returns {CodexChoice | undefined}
 */
export function codexChoice(raw) {
  if (!isRecord(raw) || typeof raw.slug !== 'string' || !/^[a-z0-9][a-z0-9._/-]*$/i.test(raw.slug) || !Array.isArray(raw.levels)) return undefined;
  const levels = [...new Set(raw.levels.filter((level) => typeof level === 'string' && /^[a-z]+$/.test(level)))];
  const defaultLevel = levels.find((level) => level === raw.defaultLevel);
  return defaultLevel === undefined ? { slug: raw.slug, levels } : { slug: raw.slug, levels, defaultLevel };
}

/** The models that the viewer tells of (/api/codex/models). @param {unknown} reply @returns {readonly CodexChoice[]} */
export function codexChoices(reply) {
  return isRecord(reply) && Array.isArray(reply.models) ? reply.models.flatMap((item) => codexChoice(item) ?? []) : [];
}

/** The same with the arguments of /model for each effort. @param {unknown} reply */
export function codexPickerModels(reply) {
  return codexChoices(reply).map(({ slug, levels, defaultLevel }) => ({
    name: slug,
    efforts: levels.map((level) => ({ level, id: `${slug} --reasoning=${level}` })),
    defaultLevel,
  }));
}
