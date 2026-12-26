// Transcripts for tests. They are where the test puts them, while a viewer looks them up on disk by the session's id.
import { linkOf } from '../server/branch.js';
import { createTranscripts } from '../server/transcripts.js';

/**
 * @param {string} path
 * @param {import('../server/sessions.js').Agent} [agent]
 * @returns {import('../server/joined.js').TranscriptFile}
 */
export const fileAt = (path, agent = 'claude') => ({ agent, parts: [{ path, end: undefined }] });

/**
 * Makes transcripts that are where locate tells at each look. No session is a fork, and none is told as open.
 * @param {(session: string) => Promise<string | undefined>} locate
 * @param {{ agent?: import('../server/sessions.js').Agent, maxRead?: number }} [options]
 */
export function transcriptsAt(locate, { agent = 'claude', maxRead = 4 } = {}) {
  /** @param {string} session */
  const find = async (session) => {
    const path = await locate(session);
    return path === undefined ? undefined : fileAt(path, agent);
  };
  const none = async () => undefined;
  return createTranscripts({ index: { find, findSubagent: none, subagents: async () => [], info: none, openSince: none }, forkedFrom: none, agyRewound: none, maxRead });
}

/**
 * Makes entries of a transcript from records, with the records whole.
 * @param {readonly Record<string, unknown>[]} records
 * @returns {import('../server/branch.js').Entry[]}
 */
export const entriesOf = (records) => records.map((record) => ({ link: linkOf(record), slim: record }));
