// @ts-check
import { WebSocket } from 'ws';

/** @typedef {{id:number, speaker:'user'|'assistant', text:string, final:boolean, answer?:string, state?:'pending'|'ready'|'quiet'|'error', image?:boolean}} Row */

/** A per-call text-only replay buffer. Never forward a signaling message, audio or an image. */
export function meetingFeed() {
  /** @type {Set<WebSocket>} */
  const readers = new Set();
  /** @type {Map<number,Row>} */
  const rows = new Map();
  /** @type {Map<string,number>} */
  const partial = new Map();
  let next = 0;
  let documentMode = false;
  /** @type {{meeting:string,seq:number}|undefined} */
  let journal;
  /** @type {Map<number,import('./meeting-document.js').Section>} */
  const sections = new Map();

  /** @param {Row} row */
  function publish(row) {
    rows.set(row.id, row);
    if (rows.size > 80) {
      const oldest = rows.keys().next();
      if (!oldest.done) rows.delete(oldest.value);
    }
    broadcast(JSON.stringify({ kind: 'row', row }));
  }
  /** @param {string} message */
  function broadcast(message) {
    for (const socket of readers) {
      if (socket.bufferedAmount > 512 * 1024) socket.terminate();
      else if (socket.readyState === WebSocket.OPEN) socket.send(message);
    }
  }

  return {
    /** @param {'user'|'assistant'} speaker @param {string} text @param {boolean} final */
    caption(speaker, text, final) {
      const id = partial.get(speaker) ?? ++next;
      if (final) partial.delete(speaker);
      else partial.set(speaker, id);
      publish({ id, speaker, text: text.slice(-6000), final });
      return id;
    },
    /** @param {import('./meeting-document.js').Section} section */
    section(section) {
      const previous = sections.get(section.id);
      sections.set(section.id, section);
      // Current readers retain the accepted layout. Snapshots always include it.
      const unchanged = section.status === 'writing' && previous?.layout === section.layout;
      const update = unchanged ? { ...section, layout: undefined } : section;
      broadcast(JSON.stringify({ kind: 'section', section: update }));
    },
    /** @param {string} text */
    manual(text) {
      const id = ++next;
      publish({ id, speaker: 'user', text, final: true, state: 'pending' });
      return id;
    },
    /** @param {number} id */
    question(id) {
      const row = rows.get(id);
      if (!row?.text.trim()) return;
      const history = [...rows.values()]
        .filter((r) => r.id < id && r.final)
        .map((r) => (r.answer ? r.text + '\n' + r.answer : r.text))
        .join('\n')
        .slice(-6500);
      return { id, question: row.text, history };
    },
    /** @param {number} id @param {'pending'|'quiet'|'ready'|'error'} state @param {string} answer */
    answer(id, state, answer) {
      const row = rows.get(id);
      if (row) publish({ ...row, state, answer });
    },
    /** Only announce progress to readers. They can fetch the journal explicitly. @param {string} meeting @param {number} seq */
    journal(meeting, seq) {
      journal = { meeting, seq };
      broadcast(JSON.stringify({ kind: 'journal', ...journal }));
    },
    journalError() {
      broadcast(JSON.stringify({ kind: 'journalError' }));
    },
    /** @param {WebSocket} socket */
    mirror(socket) {
      readers.add(socket);
    },
    /** @param {boolean} enabled */
    setDocumentMode(enabled) {
      documentMode = enabled;
      broadcast(JSON.stringify({ kind: 'snapshot', documentMode, rows: [], sections: [] }));
    },
    /** @param {WebSocket} socket */
    watch(socket) {
      socket.on('error', () => socket.terminate());
      socket.on('close', () => readers.delete(socket));
      socket.on('message', () => socket.close(1008, 'Read only'));
      readers.add(socket);
      socket.send(
        JSON.stringify({
          kind: 'snapshot',
          documentMode,
          journal,
          rows: [...rows.values()],
          sections: [...sections.values()],
        }),
      );
    },
    finishing() {
      broadcast(JSON.stringify({ kind: 'finishing' }));
    },
    close() {
      broadcast(JSON.stringify({ kind: 'ended' }));
      for (const socket of readers) socket.close(1000, 'Call ended');
      readers.clear();
      rows.clear();
      sections.clear();
    },
  };
}
