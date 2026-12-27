// @ts-check
import { askViewer } from './ask-viewer.js';
import { h } from './dom.js';
import { meetingJournal } from './meeting-journal.js';
import { meetingLayout } from './meeting-layout.js';
import { meetingStyle, exportStyle } from './meeting-style.js';
import { action } from './voice-settings.js';
import { isRecord } from '../model/narrow.js';

/** @param {string} session */
export function voiceUrl(session) {
  const url = new URL('/api/voice', window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('session', session);
  return url;
}

/** One reader renders the owner's events and the follower's reconnect snapshots alike.
 * @param {string} session
 * @param {import('./overlays.js').Overlays} overlays */
export function meetingReader(session, overlays) {
  const title = h('h2', { text: 'Meeting notes' });
  const status = h('div', { className: 'meeting-note', attrs: { role: 'status' } });
  const save = action('Save HTML');
  const hide = action('Hide', 'Hide meeting reader');
  const end = action('End', 'End meeting');
  const bar = h('div', { className: 'meeting-bar' }, [h('div', {}, [title, status]), save, end, hide]);
  const topics = h('nav', { className: 'meeting-topics', attrs: { 'aria-label': 'Meeting topics' } });
  const paper = h('div', { className: 'meeting-paper' });
  const log = h('div', { className: 'meeting-log' });
  const transcript = h('details', { className: 'meeting-transcript' }, [h('summary', { text: 'Conversation' }), log]);
  const latest = h('p', { className: 'meeting-latest', attrs: { hidden: '' } });
  const records = h('select', { attrs: { hidden: '', 'aria-label': 'Saved meetings' } });
  const body = h('div', { className: 'meeting-body' }, [records, paper, transcript]);
  const input = h('input', {
    attrs: { type: 'text', placeholder: 'Ask or correct the notes…', maxlength: '4000', 'aria-label': 'Meeting question' },
  });
  const shot = action('Snapshot', 'Ask with screenshot');
  const ask = action('Ask', 'Ask in meeting');
  const form = h('form', { className: 'meeting-bar meeting-ask' }, [input, shot, ask]);
  const journal = meetingJournal(session, (visible) => {
    body.hidden = visible;
    topics.hidden = visible;
    save.hidden = visible;
  });
  bar.insertBefore(journal.button, save);
  const modal = h('dialog', { className: 'meeting-dialog meeting-reader', attrs: { 'aria-label': 'Live meeting' } }, [
    h('style', { text: meetingStyle }),
    bar,
    topics,
    body,
    journal.panel,
    latest,
    form,
  ]);
  /** @type {Map<number,HTMLElement>} */
  const rows = new Map();
  /** @type {Map<number,ReturnType<typeof createSection>>} */
  const sections = new Map();
  let newest = 0;
  let revision = 0;
  /** @type {WebSocket | undefined} */
  let viewer;
  /** @type {number|undefined} */
  let retry;
  let listening = false;
  let following = false;
  let readingDocument = false;
  /** @param {unknown} row */
  function renderRow(row) {
    if (!isRecord(row) || typeof row.id !== 'number' || typeof row.text !== 'string') return;
    const tail = body.scrollHeight - body.scrollTop - body.clientHeight < 70;
    let node = rows.get(row.id);
    if (!node) {
      node = h('article', { className: 'meeting-line' });
      log.append(node);
      rows.set(row.id, node);
      if (rows.size > 200) {
        const oldest = rows.keys().next();
        if (!oldest.done) {
          rows.get(oldest.value)?.remove();
          rows.delete(oldest.value);
        }
      }
    }
    const label = row.speaker === 'assistant' ? 'Codex' : row.state === 'pending' ? 'Working…' : 'Speech';
    node.replaceChildren(h('small', { text: label }), h('p', { text: row.text }));
    if (typeof row.answer === 'string' && row.answer) node.append(h('aside', { text: row.answer }));
    if (readingDocument && row.id >= newest) {
      newest = row.id;
      latest.hidden = false;
      latest.textContent = row.state === 'error' && typeof row.answer === 'string' ? row.answer : row.text;
    } else if (!readingDocument && tail) body.scrollTop = body.scrollHeight;
  }

  /** @param {string} heading */
  function createSection(heading) {
    const label = h('small');
    const draft = h('aside', { attrs: { hidden: '' } });
    const content = h('div', { className: 'meeting-content' });
    const node = h('article', { className: 'meeting-section' }, [label, h('h3', { text: heading }), draft, content]);
    paper.append(node);
    const link = action(heading);
    link.onclick = () => node.scrollIntoView({ block: 'start' });
    topics.append(link);
    /** The section as it was told last. @type {Record<string, unknown>} */
    const told = {};
    return { node, label, draft, content, version: 0, told };
  }

  /** @param {unknown} section */
  function renderSection(section) {
    if (
      !isRecord(section) ||
      typeof section.id !== 'number' ||
      typeof section.title !== 'string' ||
      typeof section.text !== 'string'
    )
      return;
    if (!readingDocument) readingDocument = true;
    if (!sections.size) transcript.open = false;
    title.textContent = 'Meeting notes';
    const view = sections.get(section.id) ?? createSection(section.title);
    if (typeof section.revision === 'number' && section.revision < view.version) return;
    if (typeof section.revision === 'number') view.version = section.revision;
    view.told = section;
    sections.set(section.id, view);
    const isUnderWay = section.status === 'waiting' || section.status === 'writing';
    // Keep the text being read in place if what is above the viewport changes height: a whole section, or the draft over the
    // text that stays until the next version. Measure the visible displacement so native scroll anchoring isn't applied twice.
    const edge = () => (isUnderWay ? view.content.getBoundingClientRect().top : view.node.getBoundingClientRect().bottom);
    const before = body.scrollTop > 0 ? edge() : undefined;
    const isAbove = before !== undefined && before <= body.getBoundingClientRect().top;
    const label =
      section.status === 'waiting'
        ? 'Queued'
        : section.status === 'writing'
          ? 'Updating…'
          : section.status === 'error'
            ? 'Check failed'
            : 'Updated';
    const draft = typeof section.draft === 'string' ? section.draft : '';
    view.label.textContent = label + (view.version ? ' · v' + view.version : '');
    view.draft.hidden = !draft;
    view.draft.textContent = draft;
    if (!isUnderWay || !view.content.hasChildNodes()) {
      view.content.replaceChildren();
      if (section.text) view.content.append(h('p', { text: section.text }));
      const layout = meetingLayout(section.layout);
      if (layout) view.content.append(layout);
    }
    if (isAbove) body.scrollTop += edge() - before;
  }

  /** Of a draft that grows only what is new is told. @param {unknown} id @param {unknown} added */
  function extendDraft(id, added) {
    const view = typeof id === 'number' ? sections.get(id) : undefined;
    if (view && typeof added === 'string') renderSection({ ...view.told, draft: view.draft.textContent + added });
  }

  function showEnded() {
    end.hidden = true;
    form.hidden = true;
    status.textContent = 'Ended · save before closing';
  }

  /** @param {unknown} data */
  function receive(data) {
    if (!isRecord(data)) return;
    if (data.kind === 'journalError') status.textContent = 'Journal write failed. Check storage.';
    const cursor = data.kind === 'snapshot' ? data.journal : data;
    if (isRecord(cursor) && typeof cursor.meeting === 'string' && typeof cursor.seq === 'number')
      journal.observe(cursor.meeting, cursor.seq);
    if (data.kind === 'snapshot' && Array.isArray(data.rows) && Array.isArray(data.sections)) {
      rows.clear();
      sections.clear();
      paper.replaceChildren();
      log.replaceChildren();
      topics.replaceChildren();
      newest = 0;
      readingDocument = data.documentMode === true;
      if (readingDocument) title.textContent = 'Meeting notes';
      latest.hidden = true;
      status.textContent = 'Following · read only';
      for (const section of data.sections) renderSection(section);
      for (const row of data.rows) renderRow(row);
    }
    if (data.kind === 'finishing') {
      status.textContent = 'Finishing notes…';
      end.hidden = true;
      form.hidden = true;
    }
    if (data.kind === 'ended') showEnded();
    if (data.kind === 'row') renderRow(data.row);
    if (data.kind === 'section') renderSection(data.section);
    if (data.kind === 'draft') extendDraft(data.id, data.added);
  }

  function disconnect() {
    following = false;
    window.clearTimeout(retry);
    viewer?.close();
    viewer = undefined;
  }
  const dismiss = () => overlays.close(modal);
  hide.onclick = dismiss;
  function show() {
    overlays.open(modal, {
      of: session,
      // not by a press beside them: a meeting that has ended leaves its notes here alone, unless they were saved, and whoever
      // follows one does so no more once they are put away
      closesOn: 'escape',
      onClose: () => {
        revision++;
        disconnect();
      },
    });
  }
  function connect() {
    if (!following) return;
    const url = voiceUrl(session);
    url.searchParams.set('watch', '1');
    const ws = new window.WebSocket(url);
    viewer = ws;
    ws.addEventListener('message', ({ data }) => {
      if (ws !== viewer || typeof data !== 'string') return;
      try {
        receive(JSON.parse(data));
      } catch {
        ws.close();
      }
    });
    ws.addEventListener('close', (event) => {
      if (ws !== viewer || !following) return;
      if (event.code === 1000 || event.code === 4004) {
        disconnect();
        // Notes on the page though there is no call: it ended while the line was down.
        if (event.code === 1000 || sections.size || rows.size) showEnded();
        else status.textContent = 'No call yet. Start on the computer, then follow again.';
        return;
      }
      status.textContent = 'Reconnecting…';
      retry = window.setTimeout(connect, 2200);
    });
  }
  function clear() {
    revision++;
    journal.reset();
    records.hidden = true;
    records.replaceChildren();
    transcript.hidden = false;
    save.disabled = false;
    disconnect();
    rows.clear();
    sections.clear();
    paper.replaceChildren();
    log.replaceChildren();
    topics.replaceChildren();
    newest = 0;
    latest.hidden = true;
    input.value = '';
    transcript.open = true;
    readingDocument = false;
  }

  /** @param {string} [id] */
  async function fetchArchive(id) {
    const data = await askViewer('/api/meetings', { session, meeting: id });
    if (!Array.isArray(data)) throw new Error('Cannot read meetings.');
    return data.filter(isRecord);
  }
  async function loadRecord() {
    const version = ++revision;
    journal.reset();
    const recorded = records.selectedOptions.item(0)?.dataset.journal === 'yes';
    if (recorded) journal.observe(records.value, 0);
    sections.clear();
    paper.replaceChildren();
    topics.replaceChildren();
    save.disabled = true;
    status.textContent = 'Loading…';
    try {
      const data = await fetchArchive(records.value);
      if (version !== revision) return;
      for (const row of data) renderSection(row);
      save.disabled = !sections.size;
      status.textContent = 'Saved · read only';
      if (recorded && !sections.size) journal.open(true);
    } catch {
      if (version === revision) status.textContent = 'Could not load this meeting.';
    }
  }
  async function archive() {
    clear();
    listening = false;
    const version = revision;
    end.hidden = true;
    form.hidden = true;
    transcript.hidden = true;
    save.disabled = true;
    title.textContent = 'Saved meetings';
    status.textContent = 'Loading…';
    show();
    try {
      const data = await fetchArchive();
      if (revision !== version) return;
      for (const record of data) {
        if (typeof record.meeting === 'string' && typeof record.started === 'number' && typeof record.count === 'number') {
          records.append(
            h('option', {
              attrs: {
                value: record.meeting,
                'data-journal': typeof record.events === 'number' && record.events > 0 ? 'yes' : 'no',
              },
              text: new Date(record.started).toLocaleString() + ' · ' + record.count + ' sections',
            }),
          );
        }
      }
      if (!records.value) {
        status.textContent = 'No saved meetings for this session.';
        return;
      }
      records.hidden = false;
      records.onchange = () => {
        loadRecord().catch(() => {
          status.textContent = 'Cannot read saved notes.';
        });
      };
      await loadRecord();
    } catch {
      if (revision === version) status.textContent = 'Could not load saved meetings.';
    }
  }

  save.onclick = () => {
    const page = document.implementation.createHTMLDocument('Meeting notes');
    const theme = page.createElement('label');
    const box = page.createElement('input');
    box.type = 'checkbox';
    theme.append(box, ' Light theme');
    const style = page.createElement('style');
    style.textContent = exportStyle + meetingStyle;
    page.head.append(
      h('meta', { attrs: { charset: 'utf-8' } }),
      h('meta', { attrs: { name: 'viewport', content: 'width=device-width, initial-scale=1' } }),
      style,
    );
    page.body.append(theme, h('h1', { text: 'Meeting notes' }), paper.cloneNode(true), transcript.cloneNode(true));
    const link = h('a');
    link.download = 'meeting-' + new Date().toISOString().slice(0, 10) + '.html';
    link.href = URL.createObjectURL(
      new Blob(['<!doctype html>', page.documentElement.outerHTML], { type: 'text/html;charset=utf-8' }),
    );
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  };
  return {
    receive,
    prepare: clear,
    show,
    dismiss,
    archive() {
      archive().catch(() => {
        status.textContent = 'Could not open saved meetings.';
      });
    },
    follow() {
      clear();
      following = true;
      listening = false;
      title.textContent = 'Live conversation';
      status.textContent = 'Joining as a reader…';
      end.hidden = true;
      form.hidden = true;
      show();
      connect();
    },
    /** @param {{documentMode:boolean,screen:boolean,stop:()=>void,submit:(text:string,image:boolean)=>void}} options */
    start(options) {
      listening = true;
      readingDocument = options.documentMode;
      title.textContent = readingDocument ? 'Meeting notes' : 'Meeting hints';
      status.textContent = 'Live · text only';
      end.hidden = false;
      form.hidden = false;
      shot.hidden = !options.screen;
      end.onclick = options.stop;
      /** @param {boolean} image */
      function send(image) {
        const text = input.value.trim();
        if (text || image) {
          options.submit(text || 'Explain the shared screen in the context of this meeting.', image);
          input.value = '';
        }
      }
      ask.onclick = () => send(false);
      form.onsubmit = (e) => {
        e.preventDefault();
        send(false);
      };
      shot.onclick = () => send(true);
      show();
    },
    ended() {
      if (!listening) return;
      listening = false;
      showEnded();
    },
    /** @param {string} message */
    notice(message) {
      status.textContent = message;
    },
  };
}
