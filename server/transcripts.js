// @ts-check
// The transcripts, asked for by a session's id, or by a session's and a subagent's. This module answers what is in a
// transcript: its entries, one of them whole, a picture, the background tasks, the agent's last answer, the prompts written
// down since a moment, and what still counts after a rewind.
//
// server/sessions.js answers which sessions there are, in which files each one is, and what the list and the tabs show of
// it. server/formats.js tells how the agents' transcripts differ. This module finds the file anew for every question: it
// is made with the first message, it moves with /cd, and a fork shows its parent's until it has one of its own.
import { stat } from 'node:fs/promises';
import { interpretEntry } from '../public/model/entry.js';
import { createAgyRewinds } from './agy.js';
import { countedEntries, createPageRewind, linkOf, promptText, stoppedPrompt } from './branch.js';
import { formats } from './formats.js';
import { imageOf } from './images.js';
import { lastPath, openJoined, whileUnchanged } from './joined.js';
import { slimEntry } from './slim.js';
import { eachLine, lookBack, parseLine, placeAt, readLineAt } from './tail.js';
import { createTranscriptCache } from './transcript-cache.js';

/** This many transcripts stay in memory: the sessions opened lately, which pages switch between. */
const keptRead = 8;

/**
 * @typedef {import('./joined.js').TranscriptFile} TranscriptFile
 * @typedef {import('./transcript-cache.js').CachedEntry} CachedEntry
 * @typedef {import('./sessions.js').SessionIndex} SessionIndex
 * @typedef {import('./sessions.js').SubagentInfo} SubagentInfo
 *
 * What a transcript holds.
 * @typedef {object} Conversation
 * @property {readonly CachedEntry[]} entries The entries in their order. It is one list, which grows with the transcript
 *   while the generation stays.
 * @property {number} generation It changes when the transcript was read anew from its start.
 * @property {import('../public/model/session-status.js').SessionStatus | undefined} status The model and the context, if
 *   the transcript tells them by themselves.
 * @property {string | undefined} rewoundFrom The id of the first entry that a rewind took away, while the transcript does
 *   not tell of the rewind itself. This entry and all that grew from it count no more (branch.js).
 *
 * A moment in a session, to read on from.
 * @typedef {object} Mark
 * @property {import('./tail.js').Place} place Where the transcript ended then.
 * @property {number | undefined} since When the mark was made, in ms, if the session had no transcript yet.
 *
 * A rewind made on a page.
 * @typedef {object} PageRewind
 * @property {number | undefined} openSince Since when the agent had the session open, if it tells. An agent that opens the
 *   session anew reads the transcript, and has back what was rewound.
 * @property {string} path The transcript that the session had then.
 * @property {string} rewoundFrom The first entry taken away.
 * @property {ReturnType<typeof createPageRewind>} phaseIn It tells whether the rewind stands in a transcript.
 *
 * What the module works with.
 * @typedef {object} TranscriptsDeps
 * @property {Pick<SessionIndex, 'find' | 'findSubagent' | 'subagents' | 'info' | 'openSince'>} index It finds the files.
 * @property {(session: string) => Promise<string | undefined>} forkedFrom It gives the session that another was forked from,
 *   while the fork runs.
 * @property {(session: string) => Promise<import('./agy-live.js').AgyRewind | undefined>} agyRewound It gives agy's latest
 *   rewind of a conversation, from its runs' logs.
 * @property {number} [maxRead] How many transcripts stay in memory.
 *
 * @typedef {ReturnType<typeof createTranscripts>} Transcripts
 * @typedef {ReturnType<Transcripts['ofSubagent']>} TranscriptReader What may be asked of any transcript.
 */

/** @param {TranscriptsDeps} deps */
export function createTranscripts({ index, forkedFrom, agyRewound, maxRead = keptRead }) {
  const cache = createTranscriptCache({ maxFiles: maxRead });
  /** The rewinds made on the pages, by session. @type {Map<string, PageRewind>} */
  const pageRewinds = new Map();
  const agyRewoundFrom = createAgyRewinds();
  // copied: a task's note is a piece cut out of a subagent's report, and would keep the whole report in memory
  const tasksIn = whileUnchanged(async (file) => structuredClone((await cache.read(file, 'main')).tasks.list()));
  const lastWordsOf = whileUnchanged(readLastWords);

  /**
   * Finds the transcript that a session's feed shows. A fork, which is a tab duplicated from the page, shows its parent's at
   * first. Claude Code writes the fork's own with its first message or its first rewind, and copies the conversation up to
   * there into it.
   * @param {string} session
   */
  const shownBy = async (session) => {
    const own = await index.find(session);
    if (own !== undefined) return own;
    const parent = await forkedFrom(session);
    return parent === undefined ? undefined : index.find(parent);
  };

  /**
   * Gives the rewind that a page made, while the agent has the session open since the same time.
   * @param {string} session
   */
  const pageRewindOf = async (session) => {
    const rewind = pageRewinds.get(session);
    return rewind !== undefined && (await index.openSince(session)) === rewind.openSince ? rewind : undefined;
  };

  /**
   * Gives the first entry that a rewind on a page took away, while the rewind stands.
   * @param {string} session
   * @param {TranscriptFile} file
   * @param {readonly CachedEntry[]} entries
   */
  const rewoundOnPage = async (session, file, entries) => {
    const rewind = await pageRewindOf(session);
    if (rewind === undefined) return undefined;
    const phase = rewind.phaseIn(entries);
    // the transcript tells of the rewind itself now, or the session is a fork and has one of its own without what was rewound
    const isOver = phase === 'over' || (phase === 'missing' && file.parts[0].path !== rewind.path);
    // it may have been rewound again meanwhile
    if (isOver && pageRewinds.get(session) === rewind) pageRewinds.delete(session);
    return phase === 'standing' ? rewind.rewoundFrom : undefined;
  };

  /**
   * Keeps in mind that a page rewound a session: what was rewound counts no more. That ends with the next prompt, which tells
   * of the rewind in the transcript, or when the agent reads the transcript again and has back what was rewound.
   * @param {string} session
   * @param {TranscriptFile} file
   * @param {import('./branch.js').Rewind} rewind
   */
  const keepPageRewind = async (session, file, rewind) => {
    const { entries } = await cache.read(file, 'main');
    const phaseIn = createPageRewind(rewind, entries.length);
    // a fork may have got a transcript of its own with this rewind, and has nothing to hide in it
    if (phaseIn(entries) === 'missing') return;
    pageRewinds.set(session, { openSince: await index.openSince(session), path: file.parts[0].path, rewoundFrom: rewind.rewoundFrom, phaseIn });
  };

  /**
   * Gives an agent's latest rewind of a session, if the agent logs its rewinds.
   * @param {string} session
   * @param {TranscriptFile} file
   */
  const loggedRewind = async (session, { agent }) => (formats[agent].logsRewinds ? agyRewound(session) : undefined);

  /**
   * Gives the first entry that a rewind took away, while the transcript does not tell of the rewind itself.
   * @param {string} session
   * @param {TranscriptFile} file
   * @param {readonly CachedEntry[]} entries
   */
  const findRewoundFrom = async (session, file, entries) => {
    const onPage = await rewoundOnPage(session, file, entries);
    if (onPage !== undefined) return onPage;
    const logged = await loggedRewind(session, file);
    return logged === undefined ? undefined : agyRewoundFrom(entries, logged);
  };

  /**
   * Answers what may be asked of any transcript, a session's or a subagent's.
   * @param {() => Promise<TranscriptFile | undefined>} locate
   * @param {import('./transcript-cache.js').Scope} scope
   * @param {(file: TranscriptFile, entries: readonly CachedEntry[]) => Promise<string | undefined>} rewoundFromIn
   */
  const readerOf = (locate, scope, rewoundFromIn) => {
    /** @param {TranscriptFile} file @returns {Promise<Conversation>} */
    const readIn = async (file) => {
      const { entries, generation, status } = await cache.read(file, scope);
      return { entries, generation, status, rewoundFrom: await rewoundFromIn(file, entries) };
    };

    return {
      /**
       * Reads the whole transcript.
       * @returns {Promise<Conversation | undefined>} Nothing while there is no transcript.
       */
      async read() {
        const file = await locate();
        return file === undefined ? undefined : readIn(file);
      },

      /** Reads the transcript again and again. It stays in memory until it is let go, however many others are read. */
      follow() {
        /** @type {{ path: string, letGo: () => void } | undefined} */
        let kept;
        return {
          /**
           * @returns {Promise<Conversation | undefined>} Nothing while there is no transcript, or while it cannot be
           *   opened: one that is being moved this very moment is found by the next reading.
           */
          async read() {
            const file = await locate();
            if (file?.parts[0].path !== kept?.path) {
              kept?.letGo();
              kept = file === undefined ? undefined : { path: file.parts[0].path, letGo: cache.keep(file, scope) };
            }
            return file === undefined ? undefined : readIn(file).catch(() => undefined);
          },
          letGo: () => kept?.letGo(),
        };
      },

      /**
       * Reads one entry whole, with what the first reading left out of it (lite.js).
       * @param {number} at The byte its line starts at.
       * @returns {Promise<Record<string, unknown> | undefined>} Nothing if no entry that a page shows starts there.
       */
      async entryAt(at) {
        const file = await locate();
        return file === undefined ? undefined : slimEntry(await recordAt(file, at), scope, at);
      },

      /**
       * Reads one image.
       * @param {import('./images.js').ImagePlace} place
       * @returns {Promise<import('./images.js').ImageOutcome>}
       */
      async imageAt({ at, n }) {
        const file = await locate();
        return imageOf(file === undefined ? undefined : await recordAt(file, at), n);
      },

      /**
       * Tells when the transcript was written to last, in ms.
       * @returns {Promise<number | undefined>} Nothing while there is no transcript.
       */
      async writtenAt() {
        const file = await locate();
        return file === undefined ? undefined : stat(lastPath(file.parts)).then(({ mtime }) => mtime.getTime(), () => undefined);
      },
    };
  };

  return {
    /**
     * Answers for a session.
     * @param {string} session
     */
    of(session) {
      const reader = readerOf(() => shownBy(session), 'main', (file, entries) => findRewoundFrom(session, file, entries));

      return {
        ...reader,

        /**
         * Lists the subagents of the conversation that the session's feed shows, each with the call that set it going.
         * @returns {Promise<readonly SubagentInfo[]>}
         */
        async subagents() {
          const file = await shownBy(session);
          if (file === undefined) return [];
          return formats[file.agent].namesSubagents ? subagentsIn((await tasksIn(file)) ?? []) : index.subagents(file);
        },

        /** Lists the background tasks of the session itself. A fork has none before its first message. */
        async tasks() {
          const own = await index.find(session);
          return own === undefined ? [] : ((await tasksIn(own)) ?? []);
        },

        /**
         * Gives the last answer of the session's agent that still counts.
         * @returns {Promise<string | undefined>} Nothing if the user wrote after it, if no answer is near the transcript's
         *   end, or for a fork before its first message.
         */
        async lastAnswer() {
          const own = await index.find(session);
          if (own === undefined) return undefined;
          const last = await lastWordsOf(own);
          const logged = await loggedRewind(session, own);
          // words said after a rewind were not taken away by it
          const isSaidSince = logged === undefined || (last?.time !== undefined && last.time > logged.at);
          if (isSaidSince && (await pageRewindOf(session)) === undefined) return last?.answer;
          const conversation = await reader.read();
          if (conversation?.rewoundFrom === undefined) return last?.answer;
          return lastWords(countedEntries(conversation).map(({ slim }) => slim))?.answer;
        },

        /**
         * Marks this moment, so that promptsSince can tell the prompts written down after it.
         * @returns {Promise<Mark | undefined>} Nothing if the agent takes every prompt whole, if the session is not known,
         *   or if its transcript cannot be opened now.
         */
        async end() {
          const own = await index.find(session);
          const agent = own?.agent ?? (await index.info(session))?.agent;
          if (agent === undefined || !formats[agent].mayCutPrompts) return undefined;
          // a session that was just started has no transcript, and what comes will be read from its start
          if (own === undefined) return { place: placeAt(0), since: Date.now() };
          // the caller is about to send a prompt, which must go out even if the transcript is being moved this very moment
          const size = await sizeOf(own).catch(() => undefined);
          return size === undefined ? undefined : { place: placeAt(size), since: undefined };
        },

        /**
         * Gives the prompts written down since a mark, word for word as the agent took them, the paths of pictures included.
         * A prompt that Claude Code only queued is not among them: it is written down again when Claude takes it.
         * @param {Mark} mark
         * @returns {Promise<{ prompts: readonly string[], mark: Mark }>} The prompts, and the mark to go on from.
         */
        async promptsSince(mark) {
          const own = await index.find(session);
          // a transcript that is not there yet, or is being moved, is read at the next look
          const joined = own === undefined ? undefined : await openJoined(own.parts).catch(() => undefined);
          if (own === undefined || joined === undefined) return { prompts: [], mark };
          /** @type {string[]} */
          const prompts = [];
          const reading = formats[own.agent].reading();
          try {
            const place = await eachLine(joined, { from: mark.place, to: joined.size }, (line) => {
              for (const record of reading.translate(parseLine(line))) {
                const prompt = promptIn(record, mark.since);
                if (prompt !== undefined) prompts.push(prompt);
              }
            });
            return { prompts, mark: { ...mark, place } };
          } finally {
            await joined.close();
          }
        },

        /**
         * Notes that the session was rewound on a page.
         * @param {import('./branch.js').Rewind} rewind
         */
        async noteRewind(rewind) {
          const file = await shownBy(session);
          if (file !== undefined && formats[file.agent].keepsRewound) await keepPageRewind(session, file, rewind);
        },

        /**
         * Notes that the agent was stopped at a prompt before it began on it. If the agent took the prompt back, it counts no
         * more, like one that was rewound.
         * @param {string} prompt What came back of it.
         */
        async noteStopped(prompt) {
          const file = await shownBy(session);
          if (file === undefined || formats[file.agent].showsStopped) return;
          const stopped = stoppedPrompt((await cache.read(file, 'main')).entries, prompt);
          // the stopped prompt is the latest there is
          if (stopped !== undefined) await keepPageRewind(session, file, { rewoundFrom: stopped, lastPrompt: stopped });
        },
      };
    },

    /**
     * Answers for a subagent in a session's feed.
     * @param {string} session
     * @param {string} subagent Claude Code's id of the subagent, or the id of agy's conversation.
     */
    ofSubagent(session, subagent) {
      const locate = async () => {
        const shown = await shownBy(session);
        return shown === undefined ? undefined : index.findSubagent(shown, subagent);
      };
      // nobody rewinds a subagent
      return readerOf(locate, 'subagent', async () => undefined);
    },
  };
}

/**
 * Tells the subagents that a session's tasks name.
 * @param {readonly import('./tasks.js').Task[]} tasks
 * @returns {SubagentInfo[]}
 */
function subagentsIn(tasks) {
  /** @type {SubagentInfo[]} */
  const subagents = [];
  for (const task of tasks) {
    if (task.kind !== 'agent' || task.taskId === undefined) continue;
    subagents.push({
      agentId: task.taskId,
      toolUseId: task.id,
      agentType: task.detail,
      description: task.title,
    });
  }
  return subagents;
}

/**
 * Reads the record that an entry was made of. A line may give several records. The page asks for the first: agy's answer,
 * not the end of its turn.
 * @param {TranscriptFile} file
 * @param {number} at The byte the line starts at.
 * @returns {Promise<unknown>} Nothing if no line starts there, or if the line has no end yet.
 */
async function recordAt({ agent, parts }, at) {
  const line = await readLineAt(parts, at);
  if (line === undefined) return undefined;
  const reading = formats[agent].reading();
  if (!formats[agent].lineStandsAlone) {
    const joined = await openJoined(parts);
    try {
      await eachLine(joined, { from: placeAt(0), to: at }, (before) => reading.translate(parseLine(before)));
    } finally {
      await joined.close();
    }
  }
  return reading.translate(parseLine(line))[0];
}

/** @param {TranscriptFile} file */
async function sizeOf({ parts }) {
  const joined = await openJoined(parts);
  await joined.close();
  return joined.size;
}

/**
 * Gives the prompt that a record writes down.
 * @param {unknown} record
 * @param {number | undefined} since Prompts sent before this time are passed over. The transcript of a fork begins with the
 *   conversation of its parent.
 * @returns {string | undefined} Nothing for a record of something else.
 */
function promptIn(record, since) {
  const { turn, time } = linkOf(record);
  const isOlder = since !== undefined && time !== undefined && time < since;
  return turn && !isOlder ? promptText(record) : undefined;
}

/**
 * Finds the last words of a transcript, from its end back.
 * @param {TranscriptFile} file
 */
function readLastWords({ agent, parts }) {
  return lookBack(parts, (lines) => {
    const reading = formats[agent].reading();
    return lastWords(lines.flatMap((line) => reading.translate(parseLine(line))));
  });
}

/**
 * Finds the last words said, by the agent or by its user.
 * @param {readonly unknown[]} records
 * @returns {{ answer: string | undefined, time: number | undefined } | undefined} The words, if the agent said them, and when
 *   they were said, in ms. Nothing if neither of them said anything.
 */
function lastWords(records) {
  for (const record of records.toReversed()) {
    const said = interpretEntry(record).findLast(({ kind }) => kind === 'text' || kind === 'prompt');
    if (said !== undefined) return { answer: said.kind === 'text' ? said.text : undefined, time: linkOf(record).time };
  }
  return undefined;
}
