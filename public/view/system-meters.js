// @ts-check
// How busy the viewer's computer is, in the corner of the tabs' row: the processors busy, in a share; the memory and the
// graphics card's memory, in GB taken of all, the card's load in a share after it — each with a short bar of its share
// or memory, red when nearly full — the details on hover; in a narrow row each in a share alone, the card its load, for
// the tabs to have room — and so, with no bar, in any row once the view settings make them compact (style.css). A
// computer with no card shows none; nothing heard from the viewer, nothing at all; and they give way while the side
// panel shows a document. A meter pressed lists the computer's processes under it, the busiest with its resource first,
// asked for again every few seconds while the list shows; pressed again, Escape or a press elsewhere, the list goes.
import { parseSystemProcesses, parseSystemUsage } from '../model/system-usage.js';
import { askViewer } from './ask-viewer.js';
import { h, isNarrow } from './dom.js';
import { pollWhileShown } from './polling.js';

/** A share at or past this percent is nearly full. */
const fullFrom = 90;
const gib = 1024 ** 3;
const mib = 1024 ** 2;
/** How busy it is, and its processes, are asked for again this often while they show. */
export const systemEveryMs = 3000;

/** @param {number} bytes */
const inGb = (bytes) => (bytes / gib).toFixed(1);
/** @param {number} mebibytes */
const mibInGb = (mebibytes) => (mebibytes / 1024).toFixed(1);
/** @param {number} bytes */
const memoryWords = (bytes) => (bytes >= gib ? `${inGb(bytes)} GB` : `${Math.round(bytes / mib)} MB`);

/**
 * @typedef {import('../model/system-usage.js').Resource} Resource
 * @typedef {import('../model/system-usage.js').ProcessUse} ProcessUse
 */

/** Nothing while the viewer does not tell. @param {import('./ask-viewer.js').Patience} patience */
const readUsage = async (patience) => parseSystemUsage(await askViewer('/api/system', {}, patience));

/** @param {import('./overlays.js').Overlays} overlays */
export function createSystemMeters(overlays) {
  /** @param {string} name @param {Resource} resource */
  const meter = (name, resource) => {
    const value = h('span', { className: 'system-meter-value' });
    const short = h('span', { className: 'system-meter-short' });
    const fill = h('span', { className: 'system-meter-fill' });
    const element = h('button', { className: 'system-meter', attrs: { type: 'button', 'aria-expanded': 'false' } }, [h('span', { className: 'system-meter-name', text: name }), h('span', { className: 'system-meter-bar' }, [fill]), value, short]);
    element.addEventListener('click', () => press(resource, element));
    return {
      element,
      /**
       * @param {number} percent — how full its bar is @param {string} words — beside the bar @param {string} details — on
       * hover @param {number} share — in a narrow row, beside the bar in place of the words
       */
      show(percent, words, details, share) {
        const shown = Math.max(0, Math.min(100, Math.round(percent)));
        value.textContent = words;
        short.textContent = `${Math.round(share)}%`;
        fill.style.width = `${shown}%`;
        element.classList.toggle('full', shown >= fullFrom);
        element.title = details;
      },
    };
  };
  const cpu = meter('CPU', 'cpu');
  const ram = meter('RAM', 'memory');
  const gpu = meter('GPU', 'gpu');
  const list = h('div', { className: 'system-processes', attrs: { hidden: '', role: 'dialog', 'aria-label': "The computer's processes" } });
  const element = h('div', { className: 'system-meters', attrs: { hidden: '' } }, [cpu.element, ram.element, gpu.element, list]);
  /** Whether the viewer told how busy the computer is, the last time it was asked. */
  let told = false;
  /** Whether they give way to a document the side panel shows. */
  let away = false;
  /** What the list shows the processes by, while it shows. */
  /** @type {Resource | undefined} */
  let listedBy;

  const place = () => {
    element.hidden = away || !told;
  };
  /**
   * @param {Resource} by
   * @param {ProcessUse[] | undefined} processes
   */
  const draw = (by, processes) => {
    if (listedBy !== by) return;
    if (processes === undefined) {
      list.replaceChildren(h('div', { className: 'system-processes-note', text: 'The viewer did not tell its processes.' }));
      return;
    }
    list.replaceChildren(
      ...processes.map((one) => {
        const [first, then] = by === 'cpu' ? [`${one.cpu}%`, memoryWords(one.memory)] : by === 'memory' ? [memoryWords(one.memory), `${one.cpu}%`] : [`${one.gpu === undefined ? 0 : one.gpu}%`, memoryWords(one.memory)];
        return h('div', { className: 'system-process', title: `${one.name} — process ${one.pid}` }, [h('span', { className: 'system-process-name', text: one.name }), h('span', { className: 'system-process-value', text: first }), h('span', { className: 'system-process-other', text: then })]);
      }),
    );
  };
  const close = () => overlays.close(list);
  /** @param {Resource} by @param {HTMLElement} meter */
  const press = (by, meter) => {
    const again = listedBy === by;
    close();
    if (again) return;
    list.replaceChildren(h('div', { className: 'system-processes-note', text: by === 'gpu' ? 'Reading the processes… the card takes a few seconds' : 'Reading the processes…' }));
    const poll = pollWhileShown(window, {
      // the busiest with that resource first
      ask: async (patience) => parseSystemProcesses(await askViewer('/api/system/processes', { by }, patience)),
      told: (processes) => draw(by, processes),
      everyMs: systemEveryMs,
      first: 'now',
    });
    listedBy = by;
    overlays.open(list, {
      opener: meter,
      onClose: () => {
        poll.stop();
        listedBy = undefined;
      },
    });
  };

  /** @param {import('../model/system-usage.js').SystemUsage | undefined} usage */
  const show = (usage) => {
    told = usage !== undefined;
    place();
    if (usage === undefined) return;
    const busy = Math.round(usage.cpu);
    cpu.show(busy, `${busy}%`, `Processors: ${busy}% busy`, busy);
    const { used, total } = usage.memory;
    const taken = total > 0 ? (used / total) * 100 : 0;
    ram.show(taken, `${inGb(used)}/${inGb(total)} GB`, `Memory: ${inGb(used)} of ${inGb(total)} GB taken`, taken);
    gpu.element.hidden = usage.gpu === undefined;
    if (usage.gpu !== undefined) {
      const { load, memoryUsed, memoryTotal } = usage.gpu;
      gpu.show(memoryTotal > 0 ? (memoryUsed / memoryTotal) * 100 : 0, `${mibInGb(memoryUsed)}/${mibInGb(memoryTotal)} GB · ${Math.round(load)}%`, `Graphics card: ${Math.round(load)}% busy, ${mibInGb(memoryUsed)} of ${mibInGb(memoryTotal)} GB of its memory taken`, load);
    }
  };

  return {
    element,
    show,
    /**
     * How busy the computer is now, for the corner: a phone's screen has no room for that there, and shows it in a session's details
     * (createSystemRow).
     * @param {import('./ask-viewer.js').Patience} patience
     */
    read: async (patience) => (isNarrow() ? undefined : readUsage(patience)),
    /** @param {boolean} documentShown — whether the side panel shows a document, which takes the corner's room */
    giveWay(documentShown) {
      away = documentShown;
      if (away) close();
      place();
    },
    /** The list of processes put away, its asking stopped: the meters let go of. */
    close,
  };
}

/**
 * @typedef {object} InView — what tells whether something is in view
 * @property {(target: Element) => void} observe
 * @property {() => void} disconnect
 * @typedef {import('./polling.js').PollingPage & {
 *   IntersectionObserver: new (seen: (entries: readonly { isIntersecting: boolean }[]) => void) => InView,
 * }} SystemRowPage
 */

/**
 * The meters as a row of a session's details: on a phone, whose screen has no room for them in the tabs' row. The row asks the
 * viewer only while it is in view — the details open on a narrow screen; a wide one never shows it (style.css) — and the page
 * is in sight (polling.js).
 * @param {SystemRowPage} page
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ row: HTMLElement, dispose: () => void }}
 */
export function createSystemRow(page, overlays) {
  const meters = createSystemMeters(overlays);
  const name = h('dt', { text: 'Computer' });
  const row = h('div', { className: 'head-system' }, [name, h('dd', {}, [meters.element])]);
  /** @type {{ stop: () => void } | undefined} */
  let poll;
  const observer = new page.IntersectionObserver((entries) => {
    const inView = entries.some((entry) => entry.isIntersecting);
    if (inView && poll === undefined) poll = pollWhileShown(page, { ask: readUsage, told: meters.show, everyMs: systemEveryMs, first: 'now' });
    if (!inView && poll !== undefined) {
      poll.stop();
      poll = undefined;
    }
  });
  // the row lies in the details' grid with no box of its own (display: contents): its name has one while it shows
  observer.observe(name);
  return {
    row,
    dispose() {
      meters.close();
      observer.disconnect();
      poll?.stop();
      poll = undefined;
    },
  };
}
