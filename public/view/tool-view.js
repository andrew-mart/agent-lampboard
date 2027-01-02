// @ts-check
// Tool call row: collapsed to a single line; the body is built on first expand.
import { diffRows, firstChangedLine, summarizeCall, summarizeResult } from '../model/tool.js';
import { interpretEntry } from '../model/entry.js';
import { shortPath } from '../model/harness-words.js';
import { isRecord, text } from '../model/narrow.js';
import { diffTable } from './diff-table.js';
import { arrange, h } from './dom.js';
import { inlineImage } from './picture.js';
import { fileLink } from './file-links.js';
import { icon } from './icons.js';
import { codeFrame, highlightInto, languageOfPath, numberLines, renderMarkdown } from './markdown.js';

/**
 * @typedef {import('../model/entry.js').ToolCallEvent} ToolCallEvent
 * @typedef {import('../model/entry.js').ToolResultEvent} ToolResultEvent
 * @typedef {import('../model/entry.js').TaskNotificationEvent} TaskNotificationEvent
 * @typedef {import('../model/entry.js').RulesCameEvent | import('../model/entry.js').HookSaidEvent} CameEvent — what came into the
 *   context with the call
 * @typedef {(toolUseId: string, holder: HTMLElement) => void} OpenSubagent — a subagent's transcript into the holder
 * @typedef {(full: number) => Promise<unknown>} LoadEntry — the whole transcript entry on the line that starts at full
 * @typedef {'pending' | 'done' | 'error'} ToolState
 * @typedef {{ mount: () => HTMLDetailsElement, family: import('../model/tool.js').ToolFamily, state: () => ToolState, cutShort: (on: boolean) => void, applyResult: (result: ToolResultEvent) => void, applyNotification: (event: TaskNotificationEvent) => void, applyCame: (event: CameEvent) => void, rules: () => number }} ToolRow — mount: the row's element, built the first time it is shown: a folded group of calls costs no DOM;
 *   rules: how many files of rules came with the call
 */

const shownLines = 400;

/**
 * @param {ToolCallEvent} call
 * @param {{ openSubagent: OpenSubagent, loadEntry: LoadEntry }} deps
 * @returns {ToolRow}
 */
export function createToolRow(call, { openSubagent, loadEntry }) {
  const summary = summarizeCall(call.name, call.input);
  /** @type {ToolResultEvent | undefined} */
  let result;
  /** @type {ToolState} */
  let state = 'pending';
  /** Whether its agent is at its prompt, the call still waiting for its output. */
  let cut = false;
  let metaText = '';
  /** @type {readonly CameEvent[]} */
  let came = [];
  /** @type {BuiltRow | undefined} */
  let built;
  // The call and its result whole, for the body: the stream may have sent them without their big parts.
  /** @type {ToolCallEvent | undefined} */
  let wholeCall = call.full === undefined ? call : undefined;
  /** @type {ToolResultEvent | undefined} */
  let wholeResult;
  let loading = false;
  const startsSubagent = agentTools.has(call.name);
  /** The task and the subagent's work stay in the row of an Agent call, however often its body is drawn anew. */
  /** @type {readonly HTMLElement[]} */
  let standing = [];
  /** @param {import('../model/entry.js').DisplayEvent} event @returns {event is ToolCallEvent} */
  const isThisCall = (event) => event.kind === 'tool-call' && event.id === call.id;
  /** @param {import('../model/entry.js').DisplayEvent} event @returns {event is ToolResultEvent} */
  const isThisResult = (event) => event.kind === 'tool-result' && event.toolUseId === call.id;

  const loadWhole = async () => {
    if (wholeCall === undefined && call.full !== undefined) wholeCall = findEvent(await loadEntry(call.full), isThisCall) ?? call;
    const deferred = result?.deferred;
    if (wholeResult === undefined && deferred !== undefined) wholeResult = findEvent(await loadEntry(deferred.full), isThisResult) ?? result;
  };
  const render = () => {
    if (built === undefined) return;
    const row = built;
    row.rendered = true;
    const resultShown = result?.deferred === undefined ? result : wholeResult;
    if (wholeCall !== undefined && (result === undefined || resultShown !== undefined)) {
      if (startsSubagent && standing.length === 0) standing = agentParts(wholeCall, openSubagent);
      arrange(row.body, [...(startsSubagent ? [...standing, ...agentReport(resultShown)] : toolBody(wholeCall, resultShown)), ...came.map(cameBlock)]);
      return;
    }
    arrange(row.body, [...standing, h('div', { className: 'tool-loading', text: 'Loading…' })]);
    if (loading) return;
    loading = true;
    loadWhole().then(
      () => {
        loading = false;
        render();
      },
      () => {
        loading = false;
        arrange(row.body, [...standing, h('div', { className: 'tool-loading', text: 'Could not load the output — the viewer server did not answer.' })]);
      },
    );
  };
  // What the result says goes onto the row once it is built; the changed line of an edit takes a diff, so only a row
  // someone can see pays for it — or the server worked it out already, when it left the output out.
  const show = () => {
    if (built === undefined) return;
    // a call still waiting while its agent is at its prompt was cut short: its output never comes
    built.element.dataset.state = state === 'pending' && cut ? 'stopped' : state;
    built.meta.textContent = metaText;
    built.extras.replaceChildren(...came.map(cameMark));
    const changed = result === undefined ? undefined : result.deferred !== undefined ? result.deferred.line : firstChangedLine(diffRows(call.name, call.input, result.details));
    if (built.target instanceof HTMLAnchorElement && changed !== undefined) built.target.setAttribute('data-line', String(changed));
  };

  return {
    family: summary.family,
    state: () => state,
    mount() {
      if (built === undefined) {
        built = buildRow(call, summary);
        const row = built;
        row.element.addEventListener('toggle', () => {
          if (row.element.open && !row.rendered) render();
        });
        if (summary.family === 'question') row.element.open = true;
        show();
      }
      return built.element;
    },
    cutShort(on) {
      cut = on;
      show();
    },
    applyResult(event) {
      result = event;
      state = event.isError ? 'error' : 'done';
      const summarized = event.deferred !== undefined ? event.deferred.meta : summarizeResult(call.name, { isError: event.isError, details: event.details });
      metaText = summarized ?? '';
      show();
      if (built !== undefined && (built.rendered || built.element.open)) render();
    },
    rules: () => came.filter(({ kind }) => kind === 'rules-came').length,
    applyCame(event) {
      came = [...came, event];
      show();
      if (built !== undefined && (built.rendered || built.element.open)) render();
    },
    applyNotification(event) {
      metaText = event.status === 'completed' ? 'completed' : event.status;
      if (event.status === 'failed' || event.status === 'killed') state = 'error';
      show();
    },
  };
}

/**
 * @typedef {{ element: HTMLDetailsElement, meta: HTMLElement, extras: HTMLElement, target: HTMLElement, body: HTMLElement, rendered: boolean }} BuiltRow
 */

/**
 * The event of a whole entry that the row needs.
 * @template {import('../model/entry.js').DisplayEvent} T
 * @param {unknown} raw — the whole entry
 * @param {(event: import('../model/entry.js').DisplayEvent) => event is T} wanted
 * @returns {T | undefined}
 */
function findEvent(raw, wanted) {
  return interpretEntry(raw).find(wanted);
}

/**
 * The row's elements: one line with the tool, its target and the result's summary; the body stays empty until opened.
 * @param {ToolCallEvent} call
 * @param {{ family: import('../model/tool.js').ToolFamily, label: string, target: string }} summary
 * @returns {BuiltRow}
 */
function buildRow(call, summary) {
  const meta = h('span', { className: 'tool-meta' });
  const extras = h('span', { className: 'tool-extras' });
  const target = targetElement(call, summary.target);
  const head = h('summary', { className: 'tool-head' }, [
    icon(summary.family),
    h('span', { className: 'tool-label', text: summary.label }),
    target,
    extras,
    meta,
    h('span', { className: 'tool-status' }),
    h('span', { className: 'chevron' }, [icon('chevron')]),
  ]);
  const body = h('div', { className: 'tool-body' });
  const element = h('details', { className: 'tool', attrs: { 'data-family': summary.family, 'data-state': 'pending' } }, [head, body]);
  return { element, meta, extras, target, body, rendered: false };
}

/** That something came into the context with the call, in its row. @param {CameEvent} event */
function cameMark(event) {
  if (event.kind === 'rules-came') return h('span', { className: 'tool-extra', text: `+ ${event.path.split(/[\\/]/).at(-1)}`, title: `Rules that came with it: ${event.path}` });
  return h('span', { className: 'tool-extra', title: `${event.name} hook: ${event.text}` }, [icon('links')]);
}

/** What that was, in its body. @param {CameEvent} event */
function cameBlock(event) {
  if (event.kind === 'rules-came') return h('div', { className: 'tool-came' }, [h('span', { text: 'Rules that came with it: ' }), fileLink({ path: event.path, line: undefined, endLine: undefined }, shortPath(event.path))]);
  return h('div', { className: 'tool-came' }, [h('span', { text: `${event.name} hook:` }), h('pre', { className: 'output', text: event.text })]);
}

/**
 * The row target: for file tools, a link that opens the file in the right-hand panel.
 * @param {ToolCallEvent} call
 * @param {string} label
 * @returns {HTMLElement}
 */
function targetElement(call, label) {
  const input = isRecord(call.input) ? call.input : {};
  const path = fileTools.has(call.name) ? text(input.file_path) ?? text(input.notebook_path) : undefined;
  if (path === undefined) return h('span', { className: 'tool-target', text: label, title: label });
  const line = typeof input.offset === 'number' && input.offset > 0 ? input.offset : undefined;
  const link = fileLink({ path, line, endLine: undefined }, label);
  link.classList.add('tool-target');
  link.title = `Open ${path} in the side panel`;
  return link;
}

const fileTools = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookRead', 'NotebookEdit']);
/** Tools that start a subagent; Task is the name earlier versions of Claude Code gave it. */
const agentTools = new Set(['Agent', 'Task']);

/**
 * @param {ToolResultEvent | undefined} result
 * @returns {string} — the text of the result, empty while there is none
 */
function outputOf(result) {
  return result === undefined ? '' : result.parts.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
}

/**
 * @param {ToolCallEvent} call
 * @param {ToolResultEvent | undefined} result
 * @returns {Node[]}
 */
function toolBody(call, result) {
  const input = isRecord(call.input) ? call.input : {};
  const output = outputOf(result);
  const images = result === undefined ? [] : result.parts.flatMap((part) => (part.type === 'image' ? [inlineImage(part.image)] : []));
  const diff = diffRows(call.name, call.input, result?.details);
  /** @type {Node[]} */
  const parts = [];
  switch (call.name) {
    case 'Bash':
    case 'PowerShell':
      parts.push(codeBlock(text(input.command) ?? '', call.name === 'Bash' ? 'bash' : 'powershell', '$'));
      break;
    case 'Read':
      if (result !== undefined && !result.isError) return [numberedFile(output, text(input.file_path) ?? ''), ...images];
      break;
    default:
      if (diff === undefined) parts.push(inputBlock(input));
  }
  if (diff !== undefined) parts.push(diffTable(diff, languageOfPath(text(input.file_path) ?? ''), shownLines * 2));
  if (result === undefined) parts.push(h('div', { className: 'tool-waiting', text: 'Waiting for the result…' }));
  else if (output.trim() !== '' && (diff === undefined || result.isError)) parts.push(outputBlock(output, result.isError));
  return [...parts, ...images];
}

/**
 * @param {Readonly<Record<string, unknown>>} input
 * @returns {Node}
 */
function inputBlock(input) {
  const json = JSON.stringify(input, undefined, 2);
  return codeFrame(h('pre', { className: 'code' }, [highlighted(json, 'json')]), json, 'input');
}

/**
 * @param {string} source
 * @param {string} language
 * @param {string} prompt — the prompt symbol before the command
 * @returns {Node}
 */
function codeBlock(source, language, prompt) {
  const pre = h('pre', { className: 'code command' }, [h('span', { className: 'prompt', text: `${prompt} ` }), highlighted(source, language)]);
  return codeFrame(pre, source, language);
}

/**
 * @param {string} source
 * @param {string} language
 * @returns {HTMLElement}
 */
function highlighted(source, language) {
  const code = h('code');
  highlightInto(code, source, language);
  return code;
}

/**
 * Tool output; a long one is shown partially, the rest behind a button.
 * @param {string} output
 * @param {boolean} isError
 * @returns {Node}
 */
function outputBlock(output, isError) {
  const lines = output.split('\n');
  const pre = h('pre', { className: isError ? 'output error' : 'output', text: lines.slice(0, shownLines).join('\n') });
  if (lines.length <= shownLines) return pre;
  const more = h('button', { className: 'more', text: `Show ${lines.length - shownLines} more lines`, attrs: { type: 'button' } });
  more.addEventListener('click', () => {
    pre.textContent = output;
    more.remove();
  });
  return h('div', {}, [pre, more]);
}

/**
 * Read returns text in `cat -n` format: "     12\tline". The numbers go into a separate column.
 * @param {string} output
 * @param {string} path
 * @returns {Node}
 */
function numberedFile(output, path) {
  const lines = output.split('\n').slice(0, shownLines);
  const parsed = lines.map((line) => /^\s*(\d+)\t(.*)$/.exec(line));
  if (parsed.some((match) => match === null)) return outputBlock(output, false);
  const numbers = parsed.map((match) => match?.[1] ?? '');
  const source = parsed.map((match) => match?.[2] ?? '').join('\n');
  const code = h('code');
  highlightInto(code, source, languageOfPath(path) ?? 'plaintext');
  const pre = h('pre', { className: 'code' }, [code]);
  numberLines(pre, code, numbers);
  return codeFrame(pre, source, path.split(/[\\/]/).pop());
}

/**
 * What stands over an Agent call's report: the task the subagent was given, and its work. The work is a button until it is
 * pressed, and the subagent's transcript then.
 * @param {ToolCallEvent} call
 * @param {OpenSubagent} openSubagent
 * @returns {HTMLElement[]}
 */
function agentParts(call, openSubagent) {
  const prompt = isRecord(call.input) ? text(call.input.prompt) : undefined;
  const task = h('details', { className: 'agent-task' }, [h('summary', { text: 'Task for the subagent' }), h('div', { className: 'md' }, [renderMarkdown(prompt ?? '')])]);
  const open = h('button', { className: 'open-subagent', text: "Show the subagent's work", attrs: { type: 'button' } });
  const work = h('div', { className: 'subagent-holder' }, [open]);
  open.addEventListener('click', () => {
    open.remove();
    openSubagent(call.id, work);
  });
  return [task, work];
}

/**
 * What the subagent reported. A call that launched one in the background has only word of the launch for its result, and
 * the report comes later, as a message of its own.
 * @param {ToolResultEvent | undefined} result
 * @returns {HTMLElement[]}
 */
function agentReport(result) {
  const report = outputOf(result);
  const isLaunch = isRecord(result?.details) && result.details.status === 'async_launched';
  return isLaunch || report.trim() === '' ? [] : [h('div', { className: 'md agent-report' }, [renderMarkdown(report)])];
}
