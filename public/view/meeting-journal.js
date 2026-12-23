// @ts-check
import { h } from './dom.js';
import { action } from './voice-settings.js';
import { isRecord } from '../model/narrow.js';

/** @param {string} kind */
function label(kind) {
  switch (kind) {
    case 'speech':
      return 'Transcript';
    case 'manual':
      return 'Typed question';
    case 'dispatch':
      return 'Sent for analysis';
    case 'skip':
      return 'Skipped';
    case 'combined':
      return 'Combined';
    case 'assignment':
      return 'Task assigned';
    case 'writing':
      return 'Writer started';
    case 'reply':
      return 'Writer reply';
    case 'preview':
      return 'First hint';
    case 'published':
      return 'Version saved';
    case 'superseded':
      return 'Superseded';
    case 'cancelled':
      return 'Cancelled';
    case 'hint':
      return 'Hint';
    case 'lookup':
      return 'Project lookup';
    case 'error':
      return 'Error';
    case 'frame':
      return 'Screenshot unavailable';
    case 'start':
      return 'Meeting started';
    case 'finish':
      return 'Meeting ended';
    default:
      return kind;
  }
}

/** @param {unknown} value */
function parseEvent(value) {
  if (
    !isRecord(value) ||
    typeof value.kind !== 'string' ||
    typeof value.at !== 'number' ||
    typeof value.seq !== 'number' ||
    typeof value.text !== 'string'
  )
    throw new Error('Invalid meeting event');
  return {
    kind: value.kind,
    at: value.at,
    seq: value.seq,
    text: value.text,
    section: typeof value.section === 'number' ? value.section : undefined,
    revision: typeof value.revision === 'number' ? value.revision : undefined,
    lines: typeof value.lines === 'string' ? value.lines : undefined,
    title: typeof value.title === 'string' ? value.title : undefined,
    durationMs: typeof value.durationMs === 'number' ? value.durationMs : undefined,
    totalMs: typeof value.totalMs === 'number' ? value.totalMs : undefined,
    image: value.image === 1,
  };
}

/** @typedef {ReturnType<typeof parseEvent>} Entry */
/** @param {number} ms */
function duration(ms) {
  return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(2) + ' s';
}

/** @param {Entry} event @param {Entry | undefined} older @param {string|undefined} title */
function card(event, older, title) {
  const at = new Date(event.at);
  const info = [at.toLocaleTimeString([], { hour12: false }), label(event.kind)];
  if (event.lines) info.push('Line ' + event.lines);
  if (event.section !== undefined)
    info.push((title ?? 'Section ' + event.section) + (event.revision ? ' · v' + event.revision : ''));
  if (event.durationMs !== undefined) info.push((event.kind === 'dispatch' ? 'Wait ' : '') + duration(event.durationMs));
  if (event.totalMs !== undefined) info.push('Total ' + duration(event.totalMs));
  if (event.image) info.push('With screenshot');
  const node = h('article', { attrs: { 'data-seq': String(event.seq), 'data-kind': event.kind } }, [
    h('small', { text: info.join('  ·  '), title: at.toLocaleString() }),
    h('p', { text: event.text }),
  ]);
  if (older)
    node.append(h('details', {}, [h('summary', { text: 'Compare with v' + older.revision }), h('aside', { text: older.text })]));
  return node;
}

/** One window per reader. Live notifications contain only the latest cursor.
 * @param {string} session
 * @param {(visible:boolean)=>void} toggle */
export function meetingJournal(session, toggle) {
  const button = action('Journal', 'Meeting journal');
  button.hidden = true;
  const filter = h('select', { attrs: { 'aria-label': 'Journal filter' } }, [
    h('option', { text: 'All events', attrs: { value: 'all' } }),
    h('option', { text: 'Speech & questions', attrs: { value: 'speech manual' } }),
    h('option', { text: 'Dispatch & tasks', attrs: { value: 'dispatch assignment combined skip writing preview lookup' } }),
    h('option', { text: 'Published versions', attrs: { value: 'published' } }),
    h('option', { text: 'Issues', attrs: { value: 'error frame cancelled superseded' } }),
  ]);
  const summary = h('span', { attrs: { role: 'status' } });
  const retry = action('Retry');
  const entries = h('div');
  const panel = h('div', { className: 'meeting-journal', attrs: { hidden: '' } }, [
    h('div', { className: 'meeting-journal-bar' }, [filter, summary, retry]),
    entries,
  ]);
  /** @type {Map<number,Entry>} */
  const previous = new Map();
  /** @type {Map<number,string>} */
  const titles = new Map();
  let meeting = '';
  let after = 0;
  let latest = 0;
  let generation = 0;
  let loading = false;
  let initial = true;
  let issues = 0;
  let count = 0;

  /** @param {HTMLElement} row */
  function apply(row) {
    row.hidden = filter.value !== 'all' && !filter.value.split(' ').includes(row.dataset.kind ?? '');
  }
  filter.onchange = () => {
    for (const node of entries.querySelectorAll('article')) apply(node);
    panel.scrollTop = 0;
  };

  /** @param {Entry} event */
  function append(event) {
    if (event.seq <= after) return;
    const { section } = event;
    if (section !== undefined && event.title) titles.set(section, event.title);
    const published = section !== undefined && event.kind === 'published';
    const node = card(
      event,
      published ? previous.get(section) : undefined,
      section === undefined ? undefined : titles.get(section),
    );
    if (published) previous.set(section, event);
    if (['error', 'frame', 'cancelled', 'superseded'].includes(event.kind)) issues++;
    apply(node);
    entries.prepend(node);
    count++;
    after = event.seq;
  }

  async function load() {
    if (!meeting || panel.hidden || loading || (!initial && after >= latest)) return;
    const current = generation;
    loading = true;
    retry.hidden = true;
    summary.textContent = 'Loading…';
    try {
      while (current === generation && !panel.hidden) {
        const params = new URLSearchParams({ session, meeting, journal: '1', after: String(after) });
        const response = await fetch('/api/meetings?' + params, { cache: 'no-store' });
        if (!response.ok) throw new Error('Cannot read journal');
        /** @type {unknown} */
        const rows = await response.json();
        if (current !== generation) return;
        if (!Array.isArray(rows)) throw new Error('Invalid journal');
        const last = after;
        for (const row of rows) append(parseEvent(row));
        if (after === last || (rows.length < 100 && after >= latest)) {
          initial = false;
          break;
        }
      }
      if (current === generation) summary.textContent = count + ' events · ' + issues + ' issues';
    } catch {
      if (current === generation) {
        summary.textContent = 'Cannot load journal';
        retry.hidden = false;
      }
    } finally {
      if (current === generation) loading = false;
    }
  }
  function refresh() {
    load().catch(() => {
      retry.hidden = false;
    });
  }
  retry.onclick = refresh;
  /** @param {boolean} visible */
  function open(visible) {
    panel.hidden = !visible;
    button.textContent = visible ? 'Notes' : 'Journal';
    button.setAttribute('aria-pressed', String(visible));
    toggle(visible);
    if (visible) refresh();
  }
  button.onclick = () => open(panel.hidden);
  function reset() {
    generation++;
    loading = false;
    meeting = '';
    after = latest = count = issues = 0;
    initial = true;
    entries.replaceChildren();
    previous.clear();
    titles.clear();
    filter.value = 'all';
    button.hidden = true;
    open(false);
  }
  /** @param {string} id @param {number} seq */
  function observe(id, seq) {
    if (meeting !== id) reset();
    meeting = id;
    latest = Math.max(latest, seq);
    button.hidden = false;
    if (!panel.hidden) refresh();
  }
  return { button, panel, observe, reset, open };
}
