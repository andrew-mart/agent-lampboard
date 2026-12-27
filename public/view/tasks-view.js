// @ts-check
// The work a session runs in the background — subagents and commands — over its input box: a line saying how many run
// and which; opened, every task of the session, the running ones first. A command shows its output as it grows, a
// subagent its own transcript as it works.
import { parseTasks, tasksSummary, taskState } from '../model/tasks.js';
import { isRecord, text } from '../model/narrow.js';
import { arrange, h } from './dom.js';
import { icon } from './icons.js';
import { pollWhileShown } from './polling.js';

/**
 * @typedef {import('../model/tasks.js').Task} Task
 * @typedef {import('./polling.js').PollPatience} PollPatience
 * @typedef {{ element: HTMLElement, size: number | undefined, poll: { stop: () => void } | undefined }} Output
 *   — a command's output shown: size: where it was read to; poll: what reads it on, none while nothing does
 */

/**
 * @typedef {object} TaskRow
 * @property {HTMLDetailsElement} element
 * @property {HTMLElement} title
 * @property {HTMLElement} detail
 * @property {HTMLElement} state
 * @property {HTMLElement} body
 * @property {Task} task
 * @property {boolean} opened
 * @property {Output | undefined} output
 * @property {AbortController} life — ended as the row goes: what is followed in it is let go of
 */

/**
 * The viewer is asked this often while something runs, and this often while nothing does — and at once whenever the
 * session writes something (poke): a task started or ended shows in its transcript. Not while the page is out of sight.
 */
const runningEveryMs = 15_000;
const idleEveryMs = 60_000;
/** A command's output, open, is read on this often while it runs. */
const outputEveryMs = 1500;
/** How many running tasks the line names; the rest it counts. */
const namedRunning = 3;
const notKept = 'The output is no longer kept: it is cleared after a while.';

/**
 * @param {{
 *   askForTasks: (patience: PollPatience) => Promise<unknown>,
 *   askForOutput: (task: string, from: number | undefined, patience: PollPatience) => Promise<unknown>,
 *   openSubagent: (toolUseId: string, holder: HTMLElement, signal: AbortSignal) => void,
 * }} deps — askForTasks, askForOutput: what the viewer replies, none if it did not answer; from: where a task's output was read
 *   to last; openSubagent: a subagent's live transcript into the holder, followed until the signal
 */
export function createTasksView({ askForTasks, askForOutput, openSubagent }) {
  const summary = h('span', { className: 'tasks-summary' });
  const chips = h('span', { className: 'tasks-chips' });
  const bar = h('button', { className: 'tasks-bar', attrs: { type: 'button', 'aria-expanded': 'false' } }, [icon('agent'), summary, chips, h('span', { className: 'chevron' }, [icon('chevron')])]);
  const list = h('div', { className: 'tasks-list', attrs: { hidden: '' } });
  const element = h('section', { className: 'tasks', attrs: { hidden: '', 'aria-label': 'Background work' } }, [bar, list]);
  /** @type {Map<string, TaskRow>} */
  const rows = new Map();

  bar.addEventListener('click', () => {
    list.hidden = !list.hidden;
    bar.setAttribute('aria-expanded', String(!list.hidden));
    element.classList.toggle('open', !list.hidden);
  });

  /** A command's output is read no more, until its row is opened again. @param {TaskRow} row */
  const stopReading = ({ output }) => {
    if (output === undefined) return;
    output.poll?.stop();
    output.poll = undefined;
  };
  /** A row gone, by itself or with the view. @param {TaskRow} row */
  const letGo = (row) => {
    row.life.abort();
    stopReading(row);
  };

  /**
   * A command's output from where it was read last, and on while its row is open: while the command runs, and once
   * more after it ends — until nothing new comes.
   * @param {TaskRow} row
   * @param {Output} output
   */
  const readOn = (row, output) => {
    output.poll = pollWhileShown(window, {
      ask: (patience) => askForOutput(row.task.id, output.size, patience),
      told(reply) {
        // the viewer did not answer, and is asked again
        if (reply === undefined) return;
        const chunk = isRecord(reply) && typeof reply.size === 'number' ? { text: text(reply.text) ?? '', size: reply.size } : undefined;
        if (chunk === undefined) {
          stopReading(row);
          row.output = undefined;
          if (output.size === undefined) output.element.replaceWith(h('div', { className: 'task-note', text: notKept }));
          return;
        }
        const atEnd = output.element.scrollTop + output.element.clientHeight >= output.element.scrollHeight - 4;
        output.element.append(withoutColours(chunk.text));
        if (atEnd) output.element.scrollTop = output.element.scrollHeight;
        output.size = chunk.size;
        if (row.task.state !== 'running' && chunk.text === '') stopReading(row);
      },
      everyMs: outputEveryMs,
      first: 'now',
    });
  };

  /** @param {TaskRow} row */
  const openRow = (row) => {
    if (row.opened) {
      if (row.output !== undefined && row.output.poll === undefined) readOn(row, row.output);
      return;
    }
    row.opened = true;
    if (row.task.note !== undefined) row.body.append(h('div', { className: 'task-note', text: row.task.note }));
    if (row.task.kind === 'agent') {
      openSubagent(row.task.id, row.body, row.life.signal);
      return;
    }
    if (row.task.detail !== undefined) row.body.append(h('pre', { className: 'task-command', text: row.task.detail }));
    if (!row.task.hasOutput) {
      row.body.append(h('div', { className: 'task-note', text: notKept }));
      return;
    }
    row.output = { element: h('pre', { className: 'task-output' }), size: undefined, poll: undefined };
    row.body.append(row.output.element);
    readOn(row, row.output);
  };

  /** @param {Task} task */
  const rowOf = (task) => {
    const known = rows.get(task.id);
    if (known !== undefined) return known;
    const title = h('span', { className: 'task-title' });
    const detail = h('span', { className: 'task-detail' });
    const state = h('span', { className: 'task-state' });
    const body = h('div', { className: 'task-body' });
    const rowElement = h('details', { className: 'task-row' }, [h('summary', { className: 'task-head' }, [icon(task.kind === 'shell' ? 'shell' : 'agent'), title, detail, state]), body]);
    /** @type {TaskRow} */
    const row = { element: rowElement, title, detail, state, body, task, opened: false, output: undefined, life: new AbortController() };
    rowElement.addEventListener('toggle', () => {
      if (rowElement.open) openRow(row);
      else stopReading(row);
    });
    rows.set(task.id, row);
    return row;
  };

  // Asked for again every few seconds, a session's tasks — a long session's are a hundred and more — are written only
  // where they changed: a row that shows as it did is neither moved nor written again, for a phone to do nothing.
  /** @param {readonly Task[]} tasks */
  const render = (tasks) => {
    const said = tasksSummary(tasks);
    if (element.hidden !== (said === undefined)) element.hidden = said === undefined;
    writeText(summary, said ?? '');
    const running = tasks.filter((task) => task.state === 'running');
    const named = running.slice(0, namedRunning).map((task) => task.title);
    if ([...chips.children].map((chip) => chip.textContent).join('\n') !== named.join('\n')) chips.replaceChildren(...named.map((title) => h('span', { className: 'tasks-chip', text: title })));
    const now = Date.now();
    const ordered = [...running.toReversed(), ...tasks.filter((task) => task.state !== 'running').toReversed()];
    const rowElements = ordered.map((task) => {
      const row = rowOf(task);
      row.task = task;
      if (row.element.dataset.state !== task.state) row.element.dataset.state = task.state;
      writeText(row.title, task.title);
      writeText(row.detail, task.kind === 'agent' ? (task.detail ?? '') : '');
      writeText(row.state, taskState(task, now));
      return row.element;
    });
    arrange(list, rowElements);
    // a session rewound past the start of a task has it no longer
    const listed = new Set(tasks.map((task) => task.id));
    for (const [id, row] of rows) {
      if (listed.has(id)) continue;
      letGo(row);
      rows.delete(id);
    }
  };

  /** Whether any runs, as the viewer told last. */
  let doesAnyRun = false;
  const poll = pollWhileShown(window, {
    ask: askForTasks,
    told(reply) {
      if (reply === undefined) return;
      const tasks = parseTasks(reply);
      doesAnyRun = tasks.some((task) => task.state === 'running');
      render(tasks);
    },
    everyMs: () => (doesAnyRun ? runningEveryMs : idleEveryMs),
    first: 'now',
  });

  return {
    element,
    /** The session wrote something — a task started or ended shows in its transcript: the list asked for at once. */
    poke: () => poll.poke(),
    dispose() {
      poll.stop();
      for (const row of rows.values()) letGo(row);
    },
  };
}

/**
 * The element's text, written only when it says something else: the same text written again is a change all the same.
 * @param {HTMLElement} element
 * @param {string} text
 */
function writeText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

/**
 * A terminal's colour codes left out of a command's output.
 * @param {string} output
 */
function withoutColours(output) {
  return output.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
}
