// @ts-check
// The notes of a meeting, written while it goes on. A dispatcher tells which sections something said is for, and each of them
// is written anew by a writer, which is told what the section has come to so far.
import { isRecord } from '../public/model/narrow.js';
import { answerText, writerAnswer, writerDraft } from './meeting-answer.js';

/** @typedef {import('./meeting-answer.js').Answer} Answer */
/** @typedef {import('./meeting-store.js').MeetingRecord} MeetingRecord */

/**
 * @typedef {Answer & Progress} Section — the answer accepted last, and how far the next one is
 *
 * @typedef {object} Progress
 * @property {number} id
 * @property {string} title
 * @property {'waiting' | 'writing' | 'ready' | 'error'} status
 * @property {string} draft — what has come in of the answer being written; after an error, what went wrong
 * @property {number} line — the line of the conversation that asked for it last
 * @property {number} revision — the one asked for last
 *
 * @typedef {object} Question — something said or typed, for the notes to take in
 * @property {number} id — its line in the conversation
 * @property {string} question
 * @property {string} history — what was said before it
 * @property {boolean} explicit — typed: it is answered in any case
 * @property {string} [image] - the shared screen, as a data: URL
 * @property {readonly number[]} lines — the lines it is made of: more than one when several were joined
 * @property {number} received — when it came, ms
 *
 * @typedef {{ section: number, title: string, task: string }} Route — what the dispatcher wants done, and in which section:
 *   by its id, or else by its title; a new one when there is none
 *
 * @typedef {object} Job — a section to be written
 * @property {Section} section
 * @property {string} task
 * @property {Question} input
 *
 * @typedef {object} Work — a job as a writer is given it
 * @property {number} id
 * @property {string} title
 * @property {string} context
 * @property {string} [image]
 * @property {(output: string) => void} partial — what has come in so far: of the answer, or of a hint given before it
 * @property {(output: string) => void} finish — the whole answer
 * @property {(reason: string) => void} fail
 */

const maxWriters = 2;
const maxSections = 48;

export const routesSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['routes'],
  properties: {
    routes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['section', 'title', 'task'],
        properties: { section: { type: 'integer' }, title: { type: 'string' }, task: { type: 'string' } },
      },
    },
  },
};

/** @param {string} text @returns {Route[] | undefined} */
function parseRoutes(text) {
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return;
  }
  if (!isRecord(value) || !Array.isArray(value.routes)) return;
  const routes = [];
  for (const entry of value.routes.slice(0, 4)) {
    if (
      !isRecord(entry) ||
      typeof entry.section !== 'number' ||
      !Number.isSafeInteger(entry.section) ||
      typeof entry.title !== 'string' ||
      !entry.title.trim() ||
      typeof entry.task !== 'string'
    )
      return;
    routes.push({ section: entry.section, title: entry.title.trim().slice(0, 100), task: entry.task.slice(0, 800) });
  }
  return routes;
}

/** A section as the journal names it. @param {Section} section */
const named = ({ id, title, revision }) => ({ section: id, title, revision });

/**
 * One round of writing a section: what comes in is shown, and at the end kept as the section's next version. The journal is
 * told of each step, and how long it took.
 * @param {Job} job
 * @param {object} meeting
 * @param {(section: Section) => void} meeting.show
 * @param {() => boolean} meeting.isOvertaken — a newer question waits for the section: nothing more is shown of this round
 * @param {MeetingRecord | undefined} meeting.record
 */
function startRound({ section, task, input }, { show, isOvertaken, record }) {
  const { id, title, line, revision } = section;
  /** @type {Section} */
  const writing = { ...section, status: 'writing', draft: '' };
  const started = Date.now();
  let draft = '';
  let isFirstLineNoted = false;

  /**
   * @param {'writing' | 'preview' | 'reply' | 'error' | 'superseded'} kind
   * @param {string} text
   * @param {import('./meeting-store.js').Context} [more]
   */
  function note(kind, text, more) {
    record?.note({ kind, text, ...named(section), lines: input.lines, ...more });
  }
  const noteOvertaken = () => note('superseded', 'A newer correction is waiting.');

  /** How long the writer has been at it, and how long ago the question came. */
  function elapsed() {
    const now = Date.now();
    return { durationMs: now - started, totalMs: now - input.received };
  }

  /** The section as it was, and why there is nothing new. @param {string} reason @returns {Section} */
  const failed = (reason) => ({ ...writing, status: 'error', draft: reason });

  /** Stores an answer as the section's next version. @param {Answer} answer @returns {Section} — what to show of it */
  function keep(answer) {
    /** @type {Section} */
    const next = { id, title, line, revision, status: 'ready', draft: '', ...answer };
    let isStored;
    try {
      isStored = record ? record.commit(id, revision, answer.text, answer.layout) : true;
    } catch {
      note('error', 'Could not save this section.');
      return { ...next, status: 'error', draft: 'Not saved. Download a local copy.' };
    }
    if (isStored) return next;
    note('superseded', 'A newer revision already exists.');
    return failed('A newer revision already exists.');
  }

  /** @param {string} output */
  function partial(output) {
    if (isOvertaken()) return;
    const { text, firstLine } = writerDraft(output);
    if (text && text !== draft) {
      draft = text;
      show({ ...writing, draft });
    }
    if (firstLine && !isFirstLineNoted) {
      isFirstLineNoted = true;
      note('preview', firstLine, elapsed());
    }
  }

  /** @param {string} output */
  function finish(output) {
    const answer = writerAnswer(output);
    if (!answer) return fail('Missing summary. Previous version kept.');
    note('reply', answerText(answer), elapsed());
    if (isOvertaken()) noteOvertaken();
    else show(keep(answer));
  }

  /** @param {string} reason */
  function fail(reason) {
    note('error', reason, elapsed());
    if (isOvertaken()) noteOvertaken();
    else show(failed(reason));
  }

  note('writing', task, { withImage: Boolean(input.image) });
  show(writing);
  return { partial, finish, fail };
}

/**
 * One serial editor per section, two simultaneous writers across the document.
 * @param {(work: Work) => void} write — gives a section to a writer
 * @param {(section: Section) => void} publish — told of a section whenever anything of it changes
 * @param {MeetingRecord} [record] - none for a meeting that is not kept
 */
export function createMeetingDocument(write, publish, record) {
  /** @type {Map<number, Section>} */
  const sections = new Map();
  /** What waits for a writer, by section. @type {Map<number, Job>} */
  const waiting = new Map();
  /** What a writer is at, by section. @type {Map<number, Job>} */
  const underWay = new Map();
  /** What was asked on each section's topic. @type {Map<number, readonly string[]>} */
  const topicHistory = new Map();
  let isClosed = false;

  /** @param {Section} section - as it is from now on */
  function show(section) {
    sections.set(section.id, section);
    publish(section);
  }

  /** Gives what waits to writers, as long as one is free: a section has no more than one at a time. */
  function startNext() {
    for (const [id, job] of waiting) {
      if (underWay.size >= maxWriters) return;
      if (underWay.has(id)) continue;
      waiting.delete(id);
      underWay.set(id, job);
      startWriter(job);
    }
  }

  /** @param {Job} job */
  function startWriter(job) {
    const { id, title } = job.section;
    const { question, image } = job.input;
    const context = contextFor(job);
    remember(id, question);
    const round = startRound(job, { show, isOvertaken: () => waiting.has(id), record });
    /** Whether what the writer sends still counts: not once the round has ended, nor once the meeting is closed. */
    const isUnderWay = () => underWay.get(id) === job;
    /** @param {() => void} end */
    function settle(end) {
      if (!isUnderWay()) return;
      underWay.delete(id);
      end();
      startNext();
    }
    write({
      id,
      title,
      context,
      ...(image ? { image } : {}),
      partial: (output) => {
        if (isUnderWay()) round.partial(output);
      },
      finish: (output) => settle(() => round.finish(output)),
      fail: (reason) => settle(() => round.fail(reason)),
    });
  }

  /** What a writer is told. @param {Job} job */
  function contextFor({ section, task, input }) {
    const related = [...sections.values()].filter((other) => other.id !== section.id).slice(-12);
    return JSON.stringify({
      topicHistory: topicHistory.get(section.id) ?? [],
      title: section.title,
      previous: answerText(section),
      related: related.map((other) => [other.title, answerText(other).slice(0, 280)]),
      task,
      recent: input.history,
      update: input.question,
    });
  }

  /**
   * Keeps the opening question and a small tail, even if the writer has been recycled.
   * @param {number} id
   * @param {string} question
   */
  function remember(id, question) {
    const asked = [...(topicHistory.get(id) ?? []), question.slice(-550)];
    if (asked.length > 8) asked.splice(1, asked.length - 8);
    topicHistory.set(id, asked);
  }

  /**
   * Puts a task of the dispatcher's in the queue.
   * @param {Route} route
   * @param {Question} input
   * @param {number} durationMs - how long the dispatcher took
   * @returns {boolean} whether it could be: there may be no room for a section more, or no storage
   */
  function assign(route, input, durationMs) {
    const existing =
      sections.get(route.section) ?? [...sections.values()].find((s) => s.title.toLowerCase() === route.title.toLowerCase());
    if (!existing && sections.size >= maxSections) return false;
    const { id, title } = existing ?? { id: sections.size + 1, title: route.title };
    let revision;
    try {
      revision = record ? record.reserve(id, title) : (existing?.revision ?? 0) + 1;
    } catch {
      return false;
    }
    /** @type {Section} */
    const section = { ...(existing ?? { text: '' }), id, title, revision, status: 'waiting', draft: '', line: input.id };
    record?.note({ kind: 'assignment', ...named(section), text: route.task, lines: input.lines, durationMs });
    show(section);
    queue({ section, task: route.task, input });
    return true;
  }

  /** What is asked of a section that waits already goes to its writer in one. @param {Job} job */
  function queue(job) {
    const { section, input } = job;
    const older = waiting.get(section.id);
    if (!older) {
      waiting.set(section.id, job);
      return;
    }
    const lines = [...older.input.lines, ...input.lines];
    const question = (older.input.question + '\n' + input.question).slice(-6500);
    record?.note({ kind: 'combined', ...named(section), lines, text: 'Joined a queued section update.' });
    waiting.set(section.id, { ...job, input: { ...input, lines, question } });
  }

  return {
    /** Import accepted section bodies only. The previous meeting is immutable.
     * @param {readonly (Answer & { title: string })[]} prior */
    seed(prior) {
      for (const { title, text, layout } of prior) {
        const id = sections.size + 1;
        const revision = record ? record.reserve(id, title) : 1;
        if (record && !record.commit(id, revision, text, layout)) throw new Error('Cannot seed meeting section ' + id);
        show({ id, title, text, ...(layout ? { layout } : {}), draft: '', line: 0, status: 'ready', revision });
      }
    },
    /** What the dispatcher is told of the sections. */
    briefing() {
      const budget = Math.floor(11000 / Math.max(1, sections.size));
      return [...sections.values()].map((s) => {
        const text = answerText(s);
        const accepted =
          text.length <= budget
            ? text
            : text.slice(0, Math.floor(budget * 0.65)) + ' … ' + text.slice(-Math.floor(budget * 0.35));
        const job = waiting.get(s.id) ?? underWay.get(s.id);
        return { id: s.id, title: s.title, status: s.status, accepted, ...(job ? { task: job.task } : {}) };
      });
    },
    /**
     * Takes in what was said, as the dispatcher sees it.
     * @param {Question} input
     * @param {string} output - the dispatcher's answer
     * @param {number} durationMs - how long it took
     * @returns {boolean} whether all of it could be taken
     */
    route(input, output, durationMs) {
      const routes = parseRoutes(output);
      if (!routes || isClosed) return false;
      if (!routes.length) {
        record?.note({ kind: 'skip', lines: input.lines, text: 'No task selected by the dispatcher.', durationMs });
      }
      let areAllTaken = true;
      for (const route of routes) {
        if (!assign(route, input, durationMs)) areAllTaken = false;
      }
      startNext();
      return areAllTaken;
    },
    close() {
      for (const section of sections.values()) {
        if (section.status !== 'waiting' && section.status !== 'writing') continue;
        record?.note({ kind: 'cancelled', ...named(section), lines: [section.line], text: 'Section update interrupted.' });
      }
      isClosed = true;
      waiting.clear();
      underWay.clear();
      sections.clear();
      topicHistory.clear();
    },
  };
}
