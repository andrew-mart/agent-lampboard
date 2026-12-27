// @ts-check
// What differs between the agents for whoever reads their transcripts. server/transcripts.js, its cache and server/desks.js
// ask this table and compare no agent by name. A new agent needs a line here, and its files found in server/sessions.js.
import { createAgyReading } from './agy.js';
import { createCodexReading } from './codex.js';

/**
 * @typedef {import('./sessions.js').Agent} Agent
 *
 * A transcript read record by record, in its order.
 * @typedef {object} Reading
 * @property {(raw: unknown) => readonly unknown[]} translate It turns one record of the agent into Claude Code's records:
 *   none, one, or a few.
 * @property {() => import('../public/model/session-status.js').SessionStatus | undefined} [status] It gives the model and
 *   the context that the records read so far tell.
 * @property {() => unknown} [metadata] It gives the session's own facts as a record, of an agent that writes them down
 *   apart from the messages.
 *
 * How an agent writes its sessions down.
 * @typedef {object} Format
 * @property {() => Reading} reading It begins a reading of a transcript.
 * @property {boolean} lineStandsAlone A line that is read by itself gives the entry it gave in turn. Where it does not, the
 *   lines before it have to be read first.
 * @property {boolean} keepsRewound What was rewound stays in the transcript, and nothing in it tells of the rewind until the
 *   next prompt.
 * @property {boolean} logsRewinds The agent tells its rewinds in a log of its own (agy-live.js).
 * @property {boolean} showsStopped The agent goes on showing a prompt that it was stopped at before it began on it. Where it
 *   does not, it takes the prompt back into its box, though the transcript may have it.
 * @property {boolean} mayCutPrompts A long prompt may reach the agent with a piece missing (prompt-cuts.js).
 * @property {boolean} namesSubagents The transcript tells by itself which conversation each subagent is.
 * @property {boolean} worksWhereItRuns The work of a session is in the folder that it runs in now. Otherwise it is in the one
 *   that the session started in, wherever it went since (desks.js).
 */

/** @type {Readonly<Record<Agent, Format>>} */
export const formats = {
  claude: {
    reading: () => ({ translate: (raw) => [raw] }),
    lineStandsAlone: true,
    keepsRewound: true,
    logsRewinds: false,
    showsStopped: false,
    mayCutPrompts: true,
    // it does once a subagent is done. The files beside it tell of one at work, too
    namesSubagents: false,
    // its project stays the folder that it started in, wherever cd takes it
    worksWhereItRuns: false,
  },
  codex: {
    reading: createCodexReading,
    // the lines before tell the model and the folder, which an entry opened whole does not need
    lineStandsAlone: true,
    // Codex goes on in a new file, which is read in the place of what was rewound
    keepsRewound: false,
    logsRewinds: false,
    showsStopped: true,
    mayCutPrompts: false,
    namesSubagents: false,
    // each turn tells the folder that it works in
    worksWhereItRuns: true,
  },
  agy: {
    reading: createAgyReading,
    // a tool's output does not name its call: the lines before tell which call it answers
    lineStandsAlone: false,
    keepsRewound: true,
    logsRewinds: true,
    showsStopped: true,
    mayCutPrompts: true,
    namesSubagents: true,
    // agy tells one folder of a conversation: it is both
    worksWhereItRuns: false,
  },
};
