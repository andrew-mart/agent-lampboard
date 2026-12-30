// @ts-check
// The model that a Claude Code session last answered with. The transcript names the model an answer really came from, through
// an LLM gateway too.
import { isModelWord } from '../public/model/ids.js';
import { isRecord, text } from '../public/model/narrow.js';
import { parseLine } from './tail.js';

/**
 * @typedef {object} LastAnswer
 * @property {string} model
 * @property {number} at When the model answered, in ms.
 * @property {string} [effort] The effort it answered with, where Claude Code wrote that down.
 */

/**
 * Finds the latest answer of a model.
 * @param {readonly string[]} lines
 * @returns {LastAnswer | undefined} Nothing if there is none in these lines.
 */
export function claudeAnswerIn(lines) {
  for (const line of lines.toReversed()) {
    const record = parseLine(line);
    if (!isRecord(record) || record.type !== 'assistant' || !isRecord(record.message)) continue;
    const model = text(record.message.model);
    const at = Date.parse(text(record.timestamp) ?? '');
    // Claude Code names this model for its own words
    if (model !== undefined && model !== '<synthetic>' && !Number.isNaN(at)) return { model, at, ...(isModelWord(record.effort) ? { effort: record.effort } : {}) };
  }
  return undefined;
}
