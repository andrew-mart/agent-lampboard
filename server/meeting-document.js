// @ts-check
/** @typedef {import('./meeting-answer.js').Answer & {id:number,title:string,draft:string,status:'writing'|'waiting'|'ready'|'error',line:number,revision:number}} Section */
/** @typedef {{id:number,title:string,context:string,image?:string,partial:(text:string)=>void,finish:(text:string)=>void,fail:(reason:string)=>void}} Work */
/** @typedef {{id:number,question:string,history:string,explicit:boolean,image?:string,lines?:readonly number[],received?:number}} Input */
import { isRecord } from '../public/model/narrow.js';
import { answerText, writerAnswer, writerDraft } from './meeting-answer.js';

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

/** @param {string} text */
function parse(text) {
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

/** One serial editor per section, two simultaneous writers across the document.
 * @param {(job:Work)=>void} write @param {(section:Section)=>void} publish
 * @param {import('./meeting-store.js').MeetingRecord} [record] */
export function createMeetingDocument(write, publish, record) {
  /** @type {Map<number,Section>} */
  const sections = new Map();
  /** @type {Map<number,{input:Input, task:string}>} */
  const waiting = new Map();
  /** @type {Set<number>} */
  const busy = new Set();
  /** @type {Map<number,string>} */
  const tasks = new Map();
  // Keep the opening question and a small tail even if the worker has been recycled.
  /** @type {Map<number, readonly string[]>} */
  const topicHistory = new Map();
  let stopped = false;
  /** @param {Section} section */
  function save(section) {
    sections.set(section.id, section);
    publish(section);
  }
  function pump() {
    if (stopped || busy.size >= 2) return;
    for (const [id, job] of waiting) {
      const current = sections.get(id);
      if (!current || busy.has(id)) continue;
      waiting.delete(id);
      busy.add(id);
      const { input, task } = job;
      const started = Date.now();
      const meta = { section: id, revision: current.revision, title: current.title, lines: input.lines ?? [input.id] };
      record?.note({ ...meta, kind: 'writing', text: task, withImage: Boolean(input.image) });
      const outline = [...sections.values()]
        .filter((s) => s.id !== id)
        .slice(-12)
        .map((s) => [s.title, answerText(s).slice(0, 280)]);
      const evidence = topicHistory.get(id) ?? [];
      const context = JSON.stringify({
        topicHistory: evidence,
        title: current.title,
        previous: answerText(current),
        related: outline,
        task,
        recent: input.history,
        update: input.question,
      });
      const memories = evidence.concat(input.question.slice(-550));
      if (memories.length > 8) memories.splice(1, memories.length - 8);
      topicHistory.set(id, memories);
      /** @type {Section} */
      const writing = { ...current, draft: '', status: 'writing' };
      save(writing);
      let isFirstLineNoted = false;
      /** @param {string} output */
      function preview(output) {
        if (stopped || waiting.has(id)) return;
        const { text: draft, firstLine } = writerDraft(output);
        if (!draft) return;
        if (draft !== sections.get(id)?.draft) save({ ...writing, draft });
        if (!firstLine || isFirstLineNoted) return;
        isFirstLineNoted = true;
        const now = Date.now();
        record?.note({
          ...meta,
          kind: 'preview',
          text: firstLine,
          durationMs: now - started,
          totalMs: now - (input.received ?? started),
        });
      }
      /** @param {Section} result */
      function settle(result) {
        if (stopped) return;
        busy.delete(id);
        const now = Date.now();
        const timing = { durationMs: now - started, totalMs: now - (input.received ?? started) };
        if (result.status === 'ready') record?.note({ ...meta, ...timing, kind: 'reply', text: answerText(result) });
        else record?.note({ ...meta, ...timing, kind: 'error', text: result.draft });
        if (waiting.has(id)) {
          record?.note({ ...meta, kind: 'superseded', text: 'A newer correction is waiting.' });
        } else {
          try {
            if (result.status === 'ready' && record && !record.commit(id, writing.revision, result.text, result.layout)) {
              record.note({ ...meta, kind: 'superseded', text: 'A newer revision already exists.' });
              save({ ...writing, status: 'error', draft: 'A newer revision already exists.' });
            } else save(result);
          } catch {
            record?.note({ ...meta, kind: 'error', text: 'Could not save this section.' });
            save({ ...result, status: 'error', draft: 'Not saved. Download a local copy.' });
          }
        }
        pump();
      }
      write({
        id,
        title: current.title,
        context,
        ...(input.image ? { image: input.image } : {}),
        partial: preview,
        finish: (output) => {
          const answer = writerAnswer(output);
          if (!answer) return settle({ ...writing, status: 'error', draft: 'Missing summary. Previous version kept.' });
          settle({
            id,
            title: writing.title,
            line: writing.line,
            revision: writing.revision,
            status: 'ready',
            draft: '',
            ...answer,
          });
        },
        fail: (draft) => settle({ ...writing, status: 'error', draft }),
      });
      if (busy.size >= 2) return;
    }
  }

  return {
    /** Import accepted section bodies only. The previous meeting is immutable.
     * @param {readonly (import('./meeting-answer.js').Answer & {title:string})[]} prior */
    seed(prior) {
      for (const { title, text, layout } of prior) {
        const id = sections.size + 1;
        const revision = record ? record.reserve(id, title) : 1;
        if (record && !record.commit(id, revision, text, layout)) throw new Error('Cannot seed meeting section ' + id);
        save({ id, title, text, ...(layout ? { layout } : {}), draft: '', line: 0, status: 'ready', revision });
      }
    },
    briefing() {
      const budget = Math.floor(11000 / Math.max(1, sections.size));
      return [...sections.values()].map((s) => {
        const text = answerText(s);
        const accepted =
          text.length <= budget
            ? text
            : text.slice(0, Math.floor(budget * 0.65)) + ' … ' + text.slice(-Math.floor(budget * 0.35));
        const active = s.status === 'writing' || s.status === 'waiting';
        return { id: s.id, title: s.title, status: s.status, accepted, ...(active ? { task: tasks.get(s.id) } : {}) };
      });
    },
    /** @param {Input} input @param {string} output @param {number} [durationMs] */
    route(input, output, durationMs) {
      const routes = parse(output);
      if (!routes || stopped) return false;
      if (!routes.length)
        record?.note({
          kind: 'skip',
          lines: input.lines ?? [input.id],
          text: 'No task selected by the dispatcher.',
          ...(durationMs === undefined ? {} : { durationMs }),
        });
      let areAllTaken = true;
      for (const route of routes) {
        const existing =
          sections.get(route.section) ?? [...sections.values()].find((s) => s.title.toLowerCase() === route.title.toLowerCase());
        if (!existing && sections.size >= 48) {
          areAllTaken = false;
          continue;
        }
        const id = existing?.id ?? sections.size + 1;
        const title = existing?.title ?? route.title;
        let revision;
        try {
          revision = record ? record.reserve(id, title) : (existing?.revision ?? 0) + 1;
        } catch {
          areAllTaken = false;
          continue;
        }
        record?.note({
          kind: 'assignment',
          section: id,
          title,
          revision,
          text: route.task,
          lines: input.lines ?? [input.id],
          ...(durationMs === undefined ? {} : { durationMs }),
        });
        tasks.set(id, route.task);
        save({
          id,
          title,
          revision,
          text: existing?.text ?? '',
          draft: '',
          status: 'waiting',
          line: input.id,
          ...(existing?.layout ? { layout: existing.layout } : {}),
        });
        const older = waiting.get(id);
        const question = older ? (older.input.question + '\n' + input.question).slice(-6500) : input.question;
        if (older) {
          const lines = [...(older.input.lines ?? [older.input.id]), ...(input.lines ?? [input.id])];
          record?.note({ kind: 'combined', lines, section: id, title, revision, text: 'Joined a queued section update.' });
          waiting.set(id, { input: { ...input, lines, question }, task: route.task });
        } else waiting.set(id, { input: { ...input, question }, task: route.task });
      }
      pump();
      return areAllTaken;
    },
    close() {
      for (const row of sections.values()) {
        if (row.status === 'waiting' || row.status === 'writing')
          record?.note({
            kind: 'cancelled',
            lines: [row.line],
            section: row.id,
            title: row.title,
            revision: row.revision,
            text: 'Section update interrupted.',
          });
      }
      stopped = true;
      waiting.clear();
      sections.clear();
      tasks.clear();
      topicHistory.clear();
    },
  };
}
