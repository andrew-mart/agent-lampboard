import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createTasksView } = await import('../public/view/tasks-view.js');

const dev = { id: 'toolu_dev', kind: 'shell', title: 'Start the dev server', detail: 'npm run dev', startedAt: '2026-10-12T10:07:00.000Z', state: 'running', taskId: 'bdev', hasOutput: true };
const routes = { id: 'toolu_routes', kind: 'agent', title: 'Find the routes', detail: 'Explore', startedAt: '2026-10-12T10:00:00.000Z', endedAt: '2026-10-12T10:02:10.000Z', state: 'completed', note: 'Agent "Find the routes" finished', taskId: 'aroutes', hasOutput: false };
const settle = () => new Promise((done) => setTimeout(done, 5));
/** No output of a task is read. */
const noOutput = { askForOutput: async () => undefined };

// Over the input box: how many tasks run in the background and which; opened, every task of the session, the running
// ones first — a command shows its output, a subagent its own transcript
test('tasksView_Should_ListBackgroundWork_AndShowWhatEachDid', async () => {
  /** @type {[string, number | undefined][]} */
  const asked = [];
  /** @type {string[]} */
  const subagents = [];
  const view = createTasksView({
    askForTasks: async () => [routes, dev],
    askForOutput: async (task, from) => {
      asked.push([task, from]);
      return { text: 'ready on :3000\n', from: 0, size: 15 };
    },
    openSubagent: (toolUseId, holder) => {
      subagents.push(toolUseId);
      holder.append(window.document.createElement('article'));
    },
  });
  window.document.body.append(view.element);
  await settle();
  const bar = view.element.querySelector('.tasks-bar');
  assert.ok(bar instanceof window.HTMLButtonElement);
  const line = { shown: !view.element.hidden, summary: view.element.querySelector('.tasks-summary')?.textContent, running: [...view.element.querySelectorAll('.tasks-chip')].map((chip) => chip.textContent) };

  bar.click();
  const rows = [...view.element.querySelectorAll('.task-row')];
  for (const row of rows) {
    assert.ok(row instanceof window.HTMLDetailsElement);
    row.open = true;
    row.dispatchEvent(new window.Event('toggle'));
  }
  await settle();
  view.dispose();

  assert.deepEqual(
    {
      line,
      rows: rows.map((row) => row.querySelector('.task-title')?.textContent),
      output: view.element.querySelector('.task-output')?.textContent,
      subagents,
      asked: asked.slice(0, 1),
    },
    {
      line: { shown: true, summary: '1 running in the background · 1 ended', running: ['Start the dev server'] },
      rows: ['Start the dev server', 'Find the routes'],
      output: 'ready on :3000\n',
      subagents: ['toolu_routes'],
      asked: [['toolu_dev', undefined]],
    },
  );
});

// The list is asked for again now and then — every minute while nothing runs, as the session writes something too: a
// row that shows as it did is left as it is — not moved, not written again — so a long list costs a phone nothing until
// it changes
test('tasksView_Should_LeaveListAsItIs_When_AskedAgainAndNothingChanged', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lint = { id: 'toolu_lint', kind: 'shell', title: 'Lint the sources', detail: 'npm run lint', startedAt: '2026-10-12T10:03:00.000Z', endedAt: '2026-10-12T10:03:20.000Z', state: 'completed', taskId: 'blint', hasOutput: true };
  const docs = { id: 'toolu_docs', kind: 'shell', title: 'Build the docs', detail: 'npm run docs', startedAt: '2026-10-12T10:05:00.000Z', endedAt: '2026-10-12T10:06:00.000Z', state: 'failed', taskId: 'bdocs', hasOutput: true };
  const replies = [[routes, lint], [routes, lint], [routes, lint, docs]];
  let asked = 0;
  const view = createTasksView({ ...noOutput, askForTasks: async () => replies[asked++], openSubagent: () => undefined });
  const flush = () => new Promise((done) => setImmediate(done));
  await flush();
  /** @type {MutationRecord[]} */
  const changes = [];
  new window.MutationObserver((records) => void changes.push(...records)).observe(view.element, { subtree: true, childList: true, attributes: true, characterData: true });

  t.mock.timers.tick(60_000);
  await flush();
  const untouched = changes.length;
  t.mock.timers.tick(60_000);
  await flush();
  const touched = changes.length > untouched;
  view.dispose();

  assert.deepEqual(
    { untouched, touched, rows: [...view.element.querySelectorAll('.task-title')].map((title) => title.textContent), states: [...view.element.querySelectorAll('.task-row')].map((row) => row.getAttribute('data-state')) },
    { untouched: 0, touched: true, rows: ['Build the docs', 'Lint the sources', 'Find the routes'], states: ['failed', 'completed', 'completed'] },
  );
});

// The session wrote something — a task started or ended shows in its transcript — and the list is asked for at once, not
// at its time: told so again while it is asked for, once more as that answer comes; then at its time, a while after
test('tasksView_Should_AskAtOnceWhenTheSessionWrote_OnceMoreIfToldSoMeanwhile', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  /** @type {(() => void)[]} */
  const answers = [];
  let asked = 0;
  const view = createTasksView({
    ...noOutput,
    askForTasks: () => {
      asked++;
      return new Promise((resolve) => answers.push(() => resolve([routes])));
    },
    openSubagent: () => undefined,
  });
  const flush = () => new Promise((done) => setImmediate(done));
  answers.shift()?.();
  await flush();
  const atStart = asked;

  view.poke();
  view.poke();
  const whileAsking = asked;
  answers.shift()?.();
  await flush();
  const afterThatAnswer = asked;
  answers.shift()?.();
  await flush();
  t.mock.timers.tick(59_999);
  await flush();
  const beforeItsTime = asked;
  t.mock.timers.tick(1);
  await flush();
  view.dispose();

  assert.deepEqual({ atStart, whileAsking, afterThatAnswer, beforeItsTime, atItsTime: asked }, { atStart: 1, whileAsking: 2, afterThatAnswer: 3, beforeItsTime: 3, atItsTime: 4 });
});

/** The row of a task, opened. @param {HTMLElement} shown @param {string} title */
function openRow(shown, title) {
  const row = [...shown.querySelectorAll('.task-row')].find((one) => one.querySelector('.task-title')?.textContent === title);
  assert.ok(row instanceof window.HTMLDetailsElement, `no task ${title}`);
  row.open = true;
  row.dispatchEvent(new window.Event('toggle'));
}

// A session rewound before a task was started has the task no longer: its row goes, and what was followed in it — a
// subagent's transcript, a command's output, one being asked for just then too — with it; the others go on until the
// list of the tasks itself goes
test('What a task shows is followed until its row goes, or the view of the tasks', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flush = () => new Promise((done) => setImmediate(done));
  const other = { ...routes, id: 'toolu_tests', title: 'Find the tests' };
  const slow = { ...dev, id: 'toolu_slow', title: 'Build it all' };
  let listed = [routes, other, dev, slow];
  let outputs = 0;
  /** @type {(output: unknown) => void} */
  let answerSlow = () => undefined;
  /** @type {Record<string, AbortSignal>} */
  const followed = {};
  const view = createTasksView({
    askForTasks: async () => listed,
    askForOutput: async (task) => {
      outputs++;
      const output = { text: 'ready on :3000\n', from: 0, size: 15 };
      return task === 'toolu_slow' ? new Promise((resolve) => (answerSlow = () => resolve(output))) : output;
    },
    openSubagent: (toolUseId, _holder, signal) => void (followed[toolUseId] = signal),
  });
  await flush();
  for (const { title } of listed) openRow(view.element, title);
  await flush();
  const letGo = () => Object.entries(followed).filter(([, signal]) => signal.aborted).map(([id]) => id);
  const opened = letGo();

  listed = [other];
  view.poke();
  await flush();
  const rewound = { rows: view.element.querySelectorAll('.task-row').length, letGo: letGo() };
  const read = outputs;
  answerSlow(undefined);
  await flush();
  t.mock.timers.tick(5000);
  await flush();
  const readOn = outputs - read;
  view.dispose();

  assert.deepEqual({ opened, rewound, readOn, disposed: letGo() }, { opened: [], rewound: { rows: 1, letGo: ['toolu_routes'] }, readOn: 0, disposed: ['toolu_routes', 'toolu_tests'] });
});

// agy runs commands in the background as well, and an output of its own may be gone, too
test('Of a command whose output is gone it is told that it is, and no agent named for it', async () => {
  const [unread, unkept] = [{ ...dev, id: 'toolu_unread', title: 'Build' }, { ...dev, id: 'toolu_unkept', title: 'Lint', hasOutput: false }];
  const view = createTasksView({ ...noOutput, askForTasks: async () => [unread, unkept], openSubagent: () => undefined });
  await settle();
  for (const { title } of [unread, unkept]) openRow(view.element, title);
  await settle();
  view.dispose();

  const told = 'The output is no longer kept: it is cleared after a while.';
  assert.deepEqual([...view.element.querySelectorAll('.task-note')].map((note) => note.textContent), [told, told]);
});

// A row out of its place is taken out of the list and put back, and a browser shows what was scrolled in it from its
// beginning then; jsdom does not, so the transcripts here do it themselves
test("What is read in a task's row stays at its place as tasks start and end around it", async () => {
  window.customElements.define(
    'read-transcript',
    class extends window.HTMLElement {
      disconnectedCallback() {
        this.scrollTop = 0;
      }
    },
  );
  /** @param {string} title @param {number} minute @param {string} [state] */
  const task = (title, minute, state = 'running') => ({ ...routes, id: `toolu_${title}`, title, startedAt: `2026-10-12T10:0${minute}:00.000Z`, state });
  const [first, second, third] = [task('first', 1), task('second', 2), task('third', 3)];
  /** @type {object[]} */
  let listed = [first, second, third];
  const view = createTasksView({ ...noOutput, askForTasks: async () => listed, openSubagent: (_toolUseId, holder) => holder.append(Object.assign(window.document.createElement('read-transcript'), { scrollTop: 600 })) });
  window.document.body.append(view.element);
  await settle();
  for (const { title } of [first, second, third]) openRow(view.element, title);
  /** @param {object[]} tasks */
  const listedNow = async (tasks) => {
    listed = tasks;
    view.poke();
    await settle();
    return [...view.element.querySelectorAll('.task-row')].map((row) => `${row.querySelector('.task-title')?.textContent} ${row.querySelector('read-transcript')?.scrollTop ?? 'closed'}`);
  };

  const started = await listedNow([first, second, third, task('fourth', 4)]);
  const ended = await listedNow([first, second, task('third', 3, 'completed'), task('fourth', 4)]);
  view.dispose();

  assert.deepEqual({ started, ended }, { started: ['fourth closed', 'third 600', 'second 600', 'first 600'], ended: ['fourth closed', 'second 600', 'first 600', 'third 600'] });
});
