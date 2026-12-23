// @ts-check
import { randomUUID } from 'node:crypto';
import { isLayout } from '../public/model/meeting-layout.js';
import { answerText } from './meeting-answer.js';

/** A missing or unreadable visual leaves the plain answer available.
 * @param {unknown} raw */
function storedLayout(raw) {
  if (typeof raw !== 'string') return;
  try {
    const value = /** @type {unknown} */ (JSON.parse(raw));
    if (isLayout(value)) return value;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return undefined;
}

/**
 * @typedef {{lines?:readonly number[],section?:number,revision?:number,title?:string,durationMs?:number,totalMs?:number,withImage?:boolean}} Context
 * @typedef {Context & (
 *  {kind:'speech'|'manual'|'skip'|'dispatch'|'assignment'|'error'|'reply'|'superseded'|'start'|'finish'|'combined'|'cancelled'|'frame'|'hint'|'writing'|'lookup'|'preview',text:string}
 *  | {kind:'published',section:number,revision:number,text:string}
 * )} JournalEvent
 */

/** @param {import('node:sqlite').DatabaseSync} db @param {string} session @param {string} meeting @param {number} started */
function writer(db, session, meeting, started) {
  const insert =
    db.prepare(`INSERT INTO meeting_events(session,meeting,started,at,kind,section,revision,body,title,lines,duration,total,image)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  /** @param {JournalEvent} event */
  return (event) => {
    const row = insert.run(
      session,
      meeting,
      started,
      Date.now(),
      event.kind,
      event.section ?? null,
      event.revision ?? null,
      event.text,
      event.title ?? null,
      event.lines?.join(',') ?? null,
      event.durationMs ?? null,
      event.totalMs ?? null,
      event.withImage === undefined ? null : Number(event.withImage),
    );
    return Number(row.lastInsertRowid);
  };
}

/**
 * One database per viewer. A writer may publish exactly once for a reservation,
 * only while no newer revision has been requested for that section.
 * @param {string} file
 */
export function meetingStore(file) {
  /** @type {import('node:sqlite').DatabaseSync | undefined} */
  let database;
  function storage() {
    if (database) return database;
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(file);
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS meeting_sections (
        session TEXT NOT NULL, meeting TEXT NOT NULL, started INTEGER NOT NULL,
        id INTEGER NOT NULL, title TEXT NOT NULL, requested INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL DEFAULT '', updated INTEGER, layout TEXT,
        PRIMARY KEY(session, meeting, id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS meeting_events (
        seq INTEGER PRIMARY KEY, session TEXT NOT NULL, meeting TEXT NOT NULL, started INTEGER NOT NULL,
        at INTEGER NOT NULL, kind TEXT NOT NULL, section INTEGER, revision INTEGER, body TEXT,
        title TEXT, lines TEXT, duration INTEGER, total INTEGER, image INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS meeting_event_order ON meeting_events(session,meeting,seq)`);
      const columns = db.prepare('PRAGMA table_info(meeting_sections)').all();
      if (!columns.some((row) => row.name === 'layout')) db.exec('ALTER TABLE meeting_sections ADD COLUMN layout TEXT');
    } catch (error) {
      db.close();
      throw error;
    }
    database = db;
    return db;
  }

  return {
    /** @param {string} session @param {{keepJournal?:boolean,onChange?:(meeting:string,seq:number)=>void,onFailure?:()=>void}} [options] */
    begin(session, options) {
      const id = randomUUID();
      const started = Date.now();
      const db = storage();
      const append = options?.keepJournal ? writer(db, session, id, started) : undefined;
      const reserve = db.prepare(`INSERT INTO meeting_sections(session, meeting, started, id, title, requested)
        VALUES(?,?,?,?,?,1)
        ON CONFLICT(session,meeting,id) DO UPDATE SET requested = requested + 1
        RETURNING requested`);
      const commit = db.prepare(`UPDATE meeting_sections SET revision=?,text=?,layout=?,updated=?
        WHERE session=? AND meeting=? AND id=? AND requested=? AND revision<?`);
      return {
        id,
        /** @param {JournalEvent} event */
        note(event) {
          if (!append) return;
          try {
            const seq = append(event);
            options?.onChange?.(id, seq);
          } catch {
            options?.onFailure?.();
          }
        },
        /** @param {number} section @param {string} title */
        reserve(section, title) {
          const row = reserve.get(session, id, started, section, title);
          if (typeof row?.requested !== 'number') throw new Error('Cannot reserve meeting section ' + section);
          return row.requested;
        },
        /** @param {number} section @param {number} revision @param {string} text
         * @param {import('../public/model/meeting-layout.js').Layout} [layout] */
        commit(section, revision, text, layout) {
          const serialized = layout ? JSON.stringify(layout) : null;
          const update = () =>
            commit.run(revision, text, serialized, Date.now(), session, id, section, revision, revision).changes === 1;
          if (!append) return update();
          let seq;
          let saved;
          db.exec('BEGIN IMMEDIATE');
          try {
            saved = update();
            if (saved) seq = append({ kind: 'published', section, revision, text: layout ? answerText({ text, layout }) : text });
            db.exec('COMMIT');
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
          if (seq !== undefined) options?.onChange?.(id, seq);
          return saved;
        },
      };
    },
    /** @param {string} session @param {string} id @param {number} after */
    events(session, id, after) {
      return storage()
        .prepare(
          `SELECT seq,at,kind,section,revision,body AS text,title,lines,
        duration AS durationMs,total AS totalMs,image FROM meeting_events
        WHERE session=? AND meeting=? AND seq>? ORDER BY seq LIMIT 100`,
        )
        .all(session, id, after)
        .map((row) => {
          if (typeof row.seq !== 'number') throw new Error('Invalid meeting event sequence');
          return {
            seq: row.seq,
            at: row.at,
            kind: row.kind,
            section: row.section,
            revision: row.revision,
            text: row.text,
            title: row.title,
            lines: row.lines,
            durationMs: row.durationMs,
            totalMs: row.totalMs,
            image: row.image,
          };
        });
    },
    /** @param {string} session */
    list(session) {
      return storage()
        .prepare(
          `SELECT meeting,started,sum(sections) AS count,max(latest) AS updated,sum(events) AS events FROM (
          SELECT meeting,started,count(*) AS sections,max(updated) AS latest,0 AS events
          FROM meeting_sections WHERE session=? AND revision>0 GROUP BY meeting,started
          UNION ALL
          SELECT meeting,started,0 AS sections,max(at) AS latest,count(*) AS events
          FROM meeting_events WHERE session=? GROUP BY meeting,started
        ) GROUP BY meeting,started ORDER BY started DESC LIMIT 100`,
        )
        .all(session, session);
    },
    /** @param {string} session @param {string} id */
    load(session, id) {
      return storage()
        .prepare(
          `SELECT id,title,text,revision,updated,layout
        FROM meeting_sections WHERE session=? AND meeting=? AND revision>0 ORDER BY id`,
        )
        .all(session, id)
        .map((row) => {
          const { id: section, title, text, revision, updated } = row;
          if (
            typeof title !== 'string' ||
            typeof text !== 'string' ||
            typeof section !== 'number' ||
            typeof revision !== 'number' ||
            typeof updated !== 'number'
          )
            throw new Error('Invalid meeting section in ' + id);
          const layout = storedLayout(row.layout);
          return { id: section, title, text, revision, updated, ...(layout ? { layout } : {}) };
        });
    },
    close() {
      database?.close();
      database = undefined;
    },
  };
}

/** @typedef {ReturnType<typeof meetingStore>} MeetingStore */
/** @typedef {ReturnType<MeetingStore['begin']>} MeetingRecord */
