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

/** @param {unknown} reply */
export function codexPickerModels(reply) {
  if (!isRecord(reply) || !Array.isArray(reply.models)) return [];
  return reply.models.flatMap((item) => {
    const choice = codexChoice(item);
    if (choice === undefined) return [];
    const efforts = choice.levels.map((level) => ({ level, id: `${choice.slug} --reasoning=${level}` }));
    return [{ name: choice.slug, efforts, defaultLevel: choice.defaultLevel }];
  });
}
