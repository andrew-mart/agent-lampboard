// @ts-check
// What a session's context consists of: a bar of its shares, each share with where it came from, how it grew, its largest pieces. A piece
// leads to its place in the feed, and shows its text as the model has it.
import { adviceOn } from '../model/harness-advice.js';
import { adviceWords, kindWords, namesByKey, shareOrder, shortPath } from '../model/harness-words.js';
import { formatMoment, formatTokens } from '../model/format.js';
import { contextGauge } from '../model/session-facts.js';
import { createContextChart } from './context-chart.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { iconButton } from './icon-button.js';

/**
 * @typedef {import('../model/harness.js').ContextTold} ContextTold
 * @typedef {import('../model/harness.js').ContextSource} ContextSource
 * @typedef {import('../model/harness.js').PieceTold} PieceTold
 * @typedef {import('./harness-view.js').HarnessActs} HarnessActs
 */

/** What a piece is that has no words. @type {Readonly<Partial<Record<PieceTold['kind'], string>>>} */
const wordless = {
  thinking: 'The agent keeps no words of it, only how much there was.',
  output: 'No words: a picture, or nothing.',
  prompts: 'No words: a picture.',
  summary: 'The agent keeps it sealed: only how long it is can be told.',
};
/** So many sources of a share are told at first. */
const sourcesAtFirst = 12;

/**
 * @param {import('../model/harness.js').Harness} harness
 * @param {HarnessActs} acts
 * @returns {readonly HTMLElement[]}
 */
export function contextParts(harness, acts) {
  const { context } = harness;
  if (context === undefined) return [h('div', { className: 'panel-message', text: 'Nothing was sent to the model yet: what the context consists of is told from the first answer on. What the session will work with is under the other tabs.' })];
  const limit = acts.windowSize();
  const gauge = limit === undefined ? undefined : contextGauge({ model: '', tokens: context.tokens, extended: false, window: limit });
  const advice = adviceOn(harness);
  const names = namesByKey(harness);
  return [
    h('div', { className: 'harness-total' }, [h('strong', { text: formatTokens(context.tokens) }), h('span', { text: gauge?.window === undefined ? ' tokens in the last request' : ` of ${formatTokens(gauge.window)} tokens · ${formatTokens(gauge.left)} left` })]),
    shareBar(context, limit),
    ...(advice.length === 0 ? [] : [section('Worth a look', advice.map((one) => adviceRow(one, acts)))]),
    section('What is in it', context.shares.map((share) => shareRow(share, { whole: context.tokens, names }, acts))),
    section('How it grew', [createContextChart(context.requests, { window: limit, nameOf: pieceName, onPick: ({ at, most }) => acts.goTo({ place: most?.place, at: most?.at ?? at }) })]),
    section('The largest pieces', context.largest.map((piece) => pieceRow(piece, acts, { withKind: true }))),
  ];
}

/** @param {string} title @param {readonly HTMLElement[]} rows @param {{ isName?: boolean }} [how] - isName: the title is a name, told as it is written */
export function section(title, rows, { isName = false } = {}) {
  return h('section', { className: 'harness-section' }, [h('h3', { className: `harness-heading${isName ? ' of-name' : ''}`, text: title }), ...rows]);
}

/** The shares side by side, each as wide as it is large, and the room left. @param {ContextTold} context @param {number | undefined} limit */
function shareBar({ shares, tokens }, limit) {
  const whole = Math.max(tokens, limit ?? tokens);
  const parts = shareOrder.flatMap((colour) => {
    const of = shares.filter(({ kind }) => kindWords[kind].colour === colour);
    const size = of.reduce((sum, share) => sum + share.tokens, 0);
    if (size === 0) return [];
    const part = h('span', { className: 'share-part', title: `${of.map(({ kind }) => kindWords[kind].name).join(', ')}: ${formatTokens(size)}`, attrs: { 'data-share': colour } });
    part.style.flexGrow = String(size);
    return [part];
  });
  const room = h('span', { className: 'share-room', title: `Room left: ${formatTokens(whole - tokens)}` });
  room.style.flexGrow = String(whole - tokens);
  return h('div', { className: 'share-bar', attrs: { 'aria-hidden': 'true' } }, whole > tokens ? [...parts, room] : parts);
}

/** @param {import('../model/harness-advice.js').Advice} advice @param {HarnessActs} acts */
function adviceRow(advice, acts) {
  const row = h('button', { className: 'harness-advice', attrs: { type: 'button', 'data-about': advice.about } }, [icon(advice.tokens === undefined ? 'alert' : 'lamp'), h('span', { text: adviceWords(advice) })]);
  if (advice.tab === 'context') row.disabled = true;
  else row.addEventListener('click', () => acts.openTab(advice.tab));
  return row;
}

/** @param {ContextTold['shares'][number]} share @param {{ whole: number, names: ReadonlyMap<string, string> }} context @param {HarnessActs} acts */
function shareRow({ kind, tokens, sources }, { whole, names }, acts) {
  const { name, colour, about } = kindWords[kind];
  const part = tokens / Math.max(1, whole);
  const shown = acts.fold(
    `share:${kind}`,
    [h('span', { className: 'share-mark', attrs: { 'data-share': colour } }), h('span', { className: 'harness-name', text: name, title: about }), h('span', { className: 'harness-share', text: part < 0.01 ? '<1%' : `${Math.round(part * 100)}%` }), size(tokens)],
    () => {
      const [only] = sources;
      if (only !== undefined && sources.length === 1 && !isOfTools(kind)) return piecesOf(only, acts);
      return rowsOf(`share:${kind}`, sources, { atFirst: sourcesAtFirst, rowOf: (source) => sourceRow(kind, { ...source, name: sourceName(source.name, names) }, acts) }, acts);
    },
  );
  shown.classList.add('of-share');
  return shown;
}

/**
 * A row for each of the first of many, and a button for the rest.
 * @template Item
 * @param {string} key — theirs, for the view to keep that the rest was asked for
 * @param {readonly Item[]} items
 * @param {{ atFirst: number, rowOf: (item: Item) => HTMLElement }} how
 * @param {HarnessActs} acts
 * @returns {readonly HTMLElement[]}
 */
export function rowsOf(key, items, { atFirst, rowOf }, acts) {
  const rest = items.length - atFirst;
  if (rest <= 0 || acts.isOpen(`all:${key}`)) return items.map(rowOf);
  const more = h('button', { className: 'harness-more', text: `Show ${rest} more`, attrs: { type: 'button' } });
  more.addEventListener('click', () => acts.turn(`all:${key}`));
  return [...items.slice(0, atFirst).map(rowOf), more];
}

/** A source of a share: what came by a server of MCP is told by the name that its user knows. @param {string} name @param {ReadonlyMap<string, string>} names */
function sourceName(name, names) {
  const [server = '', ...tool] = name.split(' · ');
  return [names.get(`server:${server}`) ?? server, ...tool].join(' · ');
}

/** What came from one source: by itself where it is one piece, but a tool is told by its name. @param {PieceTold['kind']} kind @param {ContextSource} source @param {HarnessActs} acts */
function sourceRow(kind, source, acts) {
  const { name, tokens, count, pieces } = source;
  const [only] = pieces;
  if (count === 1 && only !== undefined && !isOfTools(kind)) return pieceRow(only, acts, { withKind: false });
  return acts.fold(`source:${kind}:${name}`, [h('span', { className: 'harness-name', text: shortPath(name), title: name }), h('span', { className: 'harness-dim', text: `× ${count}` }), size(tokens)], () => piecesOf(source, acts));
}

/** Whether the sources of a share are tools. @param {PieceTold['kind']} kind */
function isOfTools(kind) {
  return kind === 'output' || kind === 'calls';
}

/** The pieces of a source: the largest, where the viewer tells no more of them. @param {ContextSource} source @param {HarnessActs} acts @returns {readonly HTMLElement[]} */
function piecesOf({ count, pieces }, acts) {
  return [...pieces.map((piece) => pieceRow(piece, acts, { withKind: false })), ...(count > pieces.length ? [h('div', { className: 'harness-about', text: `The largest ${pieces.length} of ${count}.` })] : [])];
}

/** @param {PieceTold} piece */
function pieceName({ kind, name, path }) {
  return path === undefined || kind === 'skills' ? name : shortPath(path);
}

/** A piece: its text is read as it is unfolded. @param {PieceTold} piece @param {HarnessActs} acts @param {{ withKind: boolean }} how */
export function pieceRow(piece, acts, { withKind }) {
  const { kind, name, path, tokens, at, place, source } = piece;
  const go = iconButton('harness-go', 'message', 'Show it in the feed');
  go.addEventListener('click', () => acts.goTo({ place, at }));
  const head = [
    ...(withKind ? [h('span', { className: 'share-mark', title: kindWords[kind].name, attrs: { 'data-share': kindWords[kind].colour } })] : []),
    h('span', { className: 'harness-name', text: pieceName(piece), title: path ?? name }),
    ...(at === undefined ? [] : [h('span', { className: 'harness-dim', text: formatMoment(new Date(at)) })]),
    size(tokens),
  ];
  const row = source === undefined ? h('div', { className: 'harness-row' }, [h('div', { className: 'harness-row-head' }, head)]) : acts.fold(`${withKind ? 'largest' : 'piece'}:${source.line}:${source.part}`, head, () => [acts.textOf(source, wordless[kind])]);
  if (at !== undefined) row.querySelector('.harness-row-line, .harness-row-head')?.append(go);
  return row;
}

/** What something takes of the context; nothing is told of what takes none. @param {number} tokens */
export function size(tokens) {
  return tokens === 0 ? h('span', { className: 'harness-size' }) : h('span', { className: 'harness-size', text: formatTokens(tokens), title: `${tokens.toLocaleString('en-US')} tokens` });
}
