// @ts-check
// Antigravity CLI's (agy) terminal, as its screen shows it: its prompt box — a line opened by ">" between two rules of ─
// — and what it asks, a dialog in the box's place: a list, its chosen row marked ">", over a row of the keys that
// answer it (as herdr's agy manifest tells them, from live panes of agy):
//   a permission:   "↑/↓ Navigate · tab Amend · ctrl+g edit/expand command" — or "· f full diff"
//   a question:     "↑/↓ Navigate · enter Select · esc Skip" — one of several: "· ← Back · → Next ·" in the middle
//                   (agy 1.5.8)
//   trust:          "↑/↓ Navigate · enter Confirm"
//   the slash menu: "↑/↓ Navigate · enter Select · tab Complete" — under the box, still there: no dialog
// and its panels drawn under the box, the box still on the screen though keys go to the panel — /mcp's servers over
// "Keyboard: ↑/↓ Navigate  enter Actions  esc Exit", a server's actions over "Keyboard: ↑/↓ Navigate  ←/→ Action  enter
// Select  esc Cancel" (from a live pane of agy 1.5.4)
import { besideQuestions, byArrows, cancelling, effortLevels, goingBack, labelAndDetail, sideways } from './dialog-steps.js';

/**
 * @typedef {import('./dialog-steps.js').ScreenOption} ScreenOption
 * @typedef {import('./dialog-steps.js').Steps} Steps
 * @typedef {import('./dialog-steps.js').TerminalDialog} TerminalDialog
 */

const rule = /^\s*─{3,}\s*$/;
/**
 * The key rows of what agy asks; the slash menu's is not one. A question's may have more keys before its Enter: ← back
 * to the question before and → on to the next, Space to tick an answer of several; its Enter selects, or sends the
 * answers ticked — "Submit All" (agy 1.5.8).
 */
const askingKeys = /Navigate · (?:tab Amend|(?:[^·]+ · )*enter [^·]+ · esc Skip|enter Confirm)/;
/** The key row under a question's Write-in box, once Enter on "Write-in..." has opened "Your answer:". */
const writeInKeys = /^\s*enter Submit(?: All)? · esc Back\s*$/;
/** A question of several answers: Space ticks one, Enter does what the row names. */
const tickingKeys = /space Toggle · enter ([^·]+?)\s*·/;
/** An answer's box, ticked or not, ahead of its words. */
const tickBox = /^\[([ xX✓✔])\]\s+/;
/** The keys of a question of its own, not of a permission. */
const questionKeys = /esc Skip/;
/** The keys between several questions, in their row. */
const betweenQuestions = /← Back|→ Next/;
/** The choice that opens a line for one's own words, "Your answer:". */
const writeIn = 'Write-in...';
/** A row of a list: the cursor ">" on the chosen one, then the text — numbered or not. */
const cursorRow = /^(\s*>\s+)(?:\d+\.\s+)?(\S.*)$/;
/** The row of keys under agy's panels, which take the keys while the box is still on the screen. */
const panelKeys = /^Keyboard:\s.*\besc\s+(?:Exit|Cancel|Go Back)\b/;
/** A server's row in /mcp: the cursor ">" on the chosen one, its state's mark, its name — after a gap, what it has. */
const serverRow = /^(?:(>)\s+|\s{2,})(\S)\s(\S+)(?:\s{2,}(\S.*?))?\s*$/;
/** An action under the chosen server: a word or a few, the chosen one in brackets. */
const action = /^(\[)?(\p{L}[\p{L} -]*?)\]?$/u;

/** A row of keys of a dialog or a panel. @param {string} line */
const takesKeys = (line) => askingKeys.test(line) || writeInKeys.test(line) || panelKeys.test(line);
/** The lines at the screen's end that hold it, the footer under it one more. */
const footerLines = 3;

/** Footer under agy's prompt box while follow-up messages wait in its queue (or are being flushed). */
const editQueuedFooter = /^\s*Press\s+\S+\s+to edit queued messages\b/;
/** Line drawn directly below queued messages once alt+m starts sending them into the active turn. */
const sendingQueuedLine = /^\s*⎿\s+Sending to agent\b/;
/** A queued follow-up row directly above agy's prompt box. */
const queuedRow = /^\s*▸\s+(.+?)\s*$/;
/** Trailing shortcut hint on the latest queued row — e.g. "(alt+m to send immediately)". */
const sendImmediatelyHint = /\s*\([^()]*to send immediately\)\s*$/i;

/**
 * Locate agy's prompt box rules (`top`, `bottom`) and lines between them; none while a dialog or panel takes keys.
 * @param {readonly string[]} lines
 * @returns {{ top: number, bottom: number, box: readonly string[] } | undefined}
 */
export function agyBoxBounds(lines) {
  const found = boxRules(lines);
  // a panel under the box takes the keys: the box is on the screen, out of reach — as is a message sent, drawn as the box was,
  // over a dialog. A row of such keys in the box or over it is quoted
  return found === undefined || lines.slice(found.bottom + 1).some(takesKeys) ? undefined : found;
}

/**
 * @param {readonly string[]} lines
 * @returns {{ top: number, bottom: number, box: readonly string[] } | undefined}
 */
function boxRules(lines) {
  // the box is under a rule and over the next one, only the typed text between them — its first line opened by ">", the
  // rest indented: a message sent stays on the screen drawn as the box was, agy's own lines after it; the slash menu's
  // rows under the box are opened by ">" as well
  for (let top = lines.length - 2; top >= 0; top--) {
    if (!rule.test(lines[top] ?? '') || !(lines[top + 1] ?? '').startsWith('>')) continue;
    const bottom = lines.findIndex((line, at) => at > top && rule.test(line));
    const box = bottom === -1 ? [] : lines.slice(top + 1, bottom);
    if (box.length > 0 && box.slice(1).every((line) => line.trim() === '' || line.startsWith(' '))) return { top, bottom, box };
  }
  return undefined;
}

/**
 * The text in agy's prompt box — empty while nothing is typed; none while a dialog takes its place.
 * @param {string} screen
 * @returns {string | undefined}
 */
export function agyInputBox(screen) {
  const found = agyBoxBounds(screen.split('\n'));
  return found === undefined ? undefined : found.box.map((line, at) => (at === 0 ? line.replace(/^>\s?/, '') : line.replace(/^ {2}/, '')).trimEnd()).join('\n');
}

/**
 * Messages queued in agy while it works — listed directly above its prompt box (`▸ ...`) while the footer offers
 * `Press up to edit queued messages`, and not yet marked `⎿  Sending to agent...`.
 * @param {string} screen
 * @returns {string[]}
 */
export function agyQueued(screen) {
  const lines = screen.split('\n');
  const found = agyBoxBounds(lines);
  if (found === undefined) return [];
  if (!lines.slice(found.bottom + 1).some((line) => editQueuedFooter.test(line))) return [];
  let index = found.top - 1;
  while (index >= 0 && (lines[index] ?? '').trim() === '') index -= 1;
  if (index < 0 || sendingQueuedLine.test(lines[index] ?? '')) return [];
  /** @type {string[]} */
  const reversed = [];
  for (; index >= 0; index--) {
    const match = queuedRow.exec(lines[index] ?? '');
    if (match === null) break;
    const item = (match[1] ?? '').replace(sendImmediatelyHint, '').trim();
    if (item !== '') reversed.push(item);
  }
  return reversed.reverse();
}

/**
 * What agy asks: what it says above its choices — the command it would run, the question — and the choices, each row
 * its label and, after a gap, its note; the arrows go to one, Enter picks it, or Space ticks it.
 * @param {string} screen
 * @returns {TerminalDialog | undefined}
 */
export function agyDialog(screen) {
  const lines = screen.split('\n');
  if (agyBoxBounds(lines) !== undefined) return undefined;
  const footer = lines.findLastIndex((line) => askingKeys.test(line) || writeInKeys.test(line));
  const chosen = lines.findLastIndex((line, at) => at < footer && cursorRow.test(line));
  const keys = lines[footer];
  if (keys === undefined || chosen === -1) return mcpPanel(lines) ?? rewindPanel(screen) ?? modelPanel(lines);
  const { rows, first } = rowsAround(lines, chosen);
  const over = linesOver(lines, first);
  const said = over.map((line) => line.trim()).filter((line) => line !== '');
  if (writeInKeys.test(keys)) return { lines: said, question: said.at(-1), options: [writingLine], ways: [goingBack] };
  /** What Enter does in a question of several answers, which are ticked with Space. */
  const sending = tickingKeys.exec(keys)?.[1];
  const options = rows.map((row) => choiceIn(row, { hasBox: sending !== undefined }));
  const isOneOfSeveral = betweenQuestions.test(keys);
  return {
    lines: said,
    // a question of its own loses its first lines in a low terminal, once the line for one's own words opens under it
    question: questionKeys.test(keys) ? said.at(-1) : over.join('\n'),
    options: byArrows(options, { pick: pickOf }),
    ways: [...(isOneOfSeveral ? besideQuestions : []), ...(sending === undefined ? [] : [toSend(sending)]), cancelling],
  };
}

/** A row of a list, with the line it goes on in; current: the cursor is on it. @typedef {{ text: string, current: boolean }} Row */

/**
 * The rows around the chosen one, one after another. A choice too long for the screen goes on in the line under it, from nearer
 * the line's start.
 * @param {readonly string[]} lines
 * @param {number} chosen
 * @returns {{ rows: Row[], first: number }} — first: the line the first of them is on
 */
function rowsAround(lines, chosen) {
  const column = (cursorRow.exec(lines[chosen] ?? '')?.[1] ?? '').length;
  const isRow = (line = '') => cursorRow.test(line) || (line.trim() !== '' && indentOf(line) === column);
  const goesOn = (line = '') => line.trim() !== '' && !isRow(line) && indentOf(line) < column;
  let first = chosen;
  for (;;) {
    if (isRow(lines[first - 1])) first -= 1;
    else if (goesOn(lines[first - 1]) && isRow(lines[first - 2])) first -= 2;
    else break;
  }
  let last = chosen;
  while (isRow(lines[last + 1]) || goesOn(lines[last + 1])) last++;
  /** @type {Row[]} */
  const rows = [];
  for (const line of lines.slice(first, last + 1)) {
    const row = rows.at(-1);
    if (isRow(line) || row === undefined) rows.push({ text: (cursorRow.exec(line)?.[2] ?? line.slice(column).replace(/^\d+\.\s+/, '')).trim(), current: cursorRow.test(line) });
    else row.text = `${row.text} ${line.trim()}`;
  }
  return { rows, first };
}

/** @param {string} line */
const indentOf = (line) => line.length - line.trimStart().length;

/**
 * What it says over the rows: up to the rule over the dialog — or, with none, the gap under the banner.
 * @param {readonly string[]} lines
 * @param {number} first — the line the first row is on
 */
function linesOver(lines, first) {
  const ruleAbove = lines.findLastIndex((line, at) => at < first && rule.test(line));
  const top = ruleAbove !== -1 ? ruleAbove : lines.findLastIndex((line, at) => at < first - 1 && line.trim() === '');
  return lines.slice(top + 1, first);
}

/**
 * @param {Row} row — its label and, after a gap, its note
 * @param {{ hasBox: boolean }} question — hasBox: it takes several answers, each with a box to tick before it
 * @returns {ScreenOption}
 */
function choiceIn({ text, current }, { hasBox }) {
  const box = hasBox ? tickBox.exec(text) : null;
  if (box === null) return { ...labelAndDetail(text), current };
  return { ...labelAndDetail(text.slice(box[0].length)), checked: box[1] !== ' ', current };
}

/** The line for one's own words, once it is open. @type {TerminalDialog['options'][number]} */
const writingLine = { label: 'Type your answer', current: true, steps: ['words', 'enter'] };

/** The answers ticked sent, as Enter does it there. @param {string} name @returns {TerminalDialog['ways'][number]} */
const toSend = (name) => ({ label: `${name} (Enter)`, leaves: false, steps: ['enter'] });

/**
 * What picks a choice once the cursor is on it, or ticks it.
 * @param {ScreenOption} option
 * @returns {Steps}
 */
function pickOf({ label, checked }) {
  if (checked !== undefined) return ['space'];
  return label === writeIn ? ['enter', 'words', 'enter'] : ['enter'];
}

/**
 * One's own words in the line open for them, as many of them as are in view: down to the keys, from right under "Your answer:" or, that one
 * out of view, from the screen's first line.
 * @param {string} screen
 */
function ownWordsIn(screen) {
  const lines = screen.split('\n');
  const keys = lines.findLastIndex((line) => writeInKeys.test(line));
  const over = lines.findLastIndex((line, at) => at < keys && line.trim() === 'Your answer:');
  return keys === -1 ? undefined : lines.slice(over + 1, keys).join('\n');
}

/** agy's prompt box, or what it asks in the box's place. @type {import('./agent-terminal.js').PromptBox} */
export const agyBox = {
  textIn: agyInputBox,
  isCutAbove: () => false,
  isForShell: (screen) => agyInputBox(screen)?.trimStart().startsWith('!') === true,
  dialogOf: agyDialog,
  asks: (screen) => agyDialog(screen) !== undefined || (agyInputBox(screen) === undefined && screen.trimEnd().split('\n').slice(-footerLines).some(takesKeys)),
  ownWordsIn,
};

/**
 * agy's /mcp under its box: its servers — each row its state's mark and name, what it has after a gap — gone along
 * with the arrows, Enter opening the chosen one's actions; or those actions in a row under it, the chosen one in
 * brackets — gone along with ← and →, Enter doing it, Esc back to the servers.
 * @param {readonly string[]} lines — the screen's
 * @returns {TerminalDialog | undefined}
 */
function mcpPanel(lines) {
  const keys = lines.findLastIndex((line) => panelKeys.test(line));
  const title = lines.findLastIndex((line, at) => at < keys && line.trim() === 'MCP Servers');
  if (keys === -1 || title === -1) return undefined;
  const body = lines.slice(title + 1, keys);
  const servers = body.flatMap((line, at) => {
    const row = serverRow.exec(line);
    return row === null ? [] : [{ at, label: `${row[2]} ${row[3]}`, detail: row[4], current: row[1] !== undefined }];
  });
  const chosen = servers.find((server) => server.current);
  const actions = chosen === undefined ? [] : actionsOf(body[chosen.at + 1] ?? '');
  if (/←\/→ Action/.test(lines[keys] ?? '') && chosen !== undefined && actions.length > 0) {
    return { lines: ['MCP Servers', chosen.label, ...(chosen.detail === undefined ? [] : [chosen.detail])], options: byArrows(actions, { along: sideways }), ways: [goingBack] };
  }
  if (servers.length === 0) return undefined;
  // what it says above its first server: the group they are in — the plugins' folder
  const head = body.slice(0, servers[0]?.at).map((line) => line.trim()).filter((line) => line !== '');
  return { lines: ['MCP Servers', ...head], options: byArrows(servers.map(({ at, ...server }) => server)), ways: [cancelling] };
}

/**
 * The actions in the row under /mcp's chosen server — "[Restart]   Disable" — the bracketed one chosen; none for a
 * row of anything else.
 * @param {string} line
 * @returns {ScreenOption[]}
 */
function actionsOf(line) {
  const words = line.trim().split(/\s{2,}/);
  const found = words.flatMap((word) => {
    const named = action.exec(word);
    return named === null ? [] : [{ label: named[2] ?? '', current: named[1] !== undefined }];
  });
  return line.startsWith('  ') && found.length === words.length && found.filter((one) => one.current).length === 1 ? found : [];
}

/** agy's /rewind under its box: its title, and the row of keys under it. */
const rewindTitle = 'Rewind Conversation';
const rewindKeys = /^Keyboard:\s.*enter Select\s+esc Cancel/;
/** A row of /rewind: the cursor ">" on the chosen one, then the message as agy cuts it — "(current)" the last. */
const rewindRow = /^(>| ) (\S.*?)\s*$/;
/** How long ago a message was sent, in a line of its own under its row. */
const rewindWhen = /^\s{3,}(\(.+\))\s*$/;

/**
 * The rows of agy's /rewind: each message as agy cuts it, how long ago it was sent, whether the cursor is on it —
 * "(current)" the last; none while it is not shown (read off a live pane of agy 1.5.4).
 * @param {string} screen
 * @returns {{ text: string, when: string | undefined, current: boolean }[] | undefined}
 */
export function rewindRows(screen) {
  const lines = screen.split('\n');
  const top = lines.findLastIndex((line) => line.trim() === rewindTitle);
  const keys = lines.findLastIndex((line) => rewindKeys.test(line));
  if (top === -1 || keys < top) return undefined;
  const panel = lines.slice(top + 1, keys);
  return panel.flatMap((line, at) => {
    const row = rewindRow.exec(line);
    const when = rewindWhen.exec(panel[at + 1] ?? '');
    return row === null ? [] : [{ text: row[2] ?? '', when: when?.[1], current: row[1] === '>' }];
  });
}

/**
 * agy's /rewind as what it asks: the messages to rewind to, gone along with the arrows — and a message picked rewinds at
 * once, with no confirmation: the card says so above them.
 * @param {string} screen
 * @returns {TerminalDialog | undefined}
 */
function rewindPanel(screen) {
  const rows = rewindRows(screen);
  if (rows === undefined || rows.length === 0) return undefined;
  const options = rows.map(({ text, when, current }) => ({ label: text, detail: when, current }));
  return { lines: [rewindTitle, 'A message picked rewinds at once: the conversation, and the file edits made since.'], options: byArrows(options), ways: [cancelling] };
}

/** agy's /model under its box: its title, the row of keys under it — with ←/→ Effort while the chosen model has a gauge. */
const modelTitle = 'Switch Model';
const modelKeys = /^Keyboard:\s.*enter Select\s+esc Go Back/;
/** The search's underline, over the models. */
const searchLine = /^\s*─{4,}\s*$/;
/** The chosen model's effort gauge: its levels, the one set ◉, those before it ●, those after ○. */
const effortGauge = /^\s*Effort\s+◂(.*)▸\s*$/;

/**
 * agy's /model as what it asks: its models, gone along with the arrows — the chosen one marked ">", the one in use
 * "(current)" — and the chosen one's effort, its levels named under the gauge, gone along with ← and →, what the level
 * set does under them; Enter picks the model at that effort, Esc goes back (read off a live pane of agy 1.5.4). A model gone to
 * shows its default effort, not the one in use: it is not picked yet, for its effort to be seen first.
 * @param {readonly string[]} lines — the screen's
 * @returns {TerminalDialog | undefined}
 */
function modelPanel(lines) {
  const keys = lines.findLastIndex((line) => modelKeys.test(line));
  const top = lines.findLastIndex((line, at) => at < keys && line.trim() === modelTitle);
  if (keys === -1 || top === -1) return undefined;
  const body = lines.slice(top + 1, keys);
  const gauge = body.findIndex((line) => effortGauge.test(line));
  const models = body.slice(body.findIndex((line) => searchLine.test(line)) + 1, gauge === -1 ? body.length : gauge).flatMap((line) => {
    const row = rewindRow.exec(line);
    return row === null ? [] : [{ ...labelAndDetail(row[2] ?? ''), current: row[1] === '>' }];
  });
  if (models.length === 0) return undefined;
  const marks = [...(effortGauge.exec(body[gauge] ?? '')?.[1] ?? '')].filter((mark) => mark === '●' || mark === '◉' || mark === '○');
  const levels = gauge === -1 ? [] : (body[gauge + 1] ?? '').trim().split(/\s+/).filter((level) => level !== '');
  const set = marks.indexOf('◉');
  const said = gauge === -1 ? '' : (body[gauge + 2] ?? '').trim();
  const effort = { levels: effortLevels(levels, { chosen: set === -1 ? undefined : set, pick: 'enter' }), about: said === '' ? undefined : said };
  return {
    lines: [modelTitle],
    options: byArrows(models, { pick: (model) => (model.current ? ['enter'] : []) }),
    effort: levels.length === 0 ? undefined : effort,
    ways: [goingBack],
  };
}
