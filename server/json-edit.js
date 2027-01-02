// @ts-check
// A value changed in a JSON file that somebody writes by hand: the rest of it stays as it is written, its blanks and its order.
import { isRecord } from '../public/model/narrow.js';

/**
 * An object in the text, by where it stands. entries: from — where the key begins, to — where its value ends.
 * @typedef {{ start: number, end: number, entries: readonly { key: string, from: number, value: number, to: number }[] }} ObjectAt
 */

/**
 * The object that such a file holds.
 * @param {string} text — nothing is an empty one
 * @returns {Record<string, unknown>} — throws a SyntaxError for what is no JSON object
 */
export function objectIn(text) {
  if (text.trim() === '') return {};
  const json = JSON.parse(text.replace(/^\uFEFF/, '')); // the mark that some editors put at its head
  if (!isRecord(json)) throw new SyntaxError('The JSON is of no object');
  return json;
}

/**
 * @param {string} text — a JSON object; nothing is an empty one
 * @param {readonly [string, ...string[]]} path — the keys that lead to the value, the objects on the way made where they are missing
 * @param {unknown} value — undefined takes it out
 * @returns {string}
 */
export function withValueAt(text, path, value) {
  if (text.trim() === '') return value === undefined ? text : `${written(nested(path, value), { unit: '  ', eol: '\n', depth: 0 })}\n`;
  objectIn(text); // what is no such JSON is not written over
  const style = styleOf(text);
  let object = objectAt(text, skipBlanks(text, 0));
  for (const [depth, key] of path.entries()) {
    const entry = object.entries.find((one) => one.key === key);
    const rest = path.slice(depth + 1);
    if (entry === undefined) return value === undefined ? text : withEntry(text, object, `${JSON.stringify(key)}: ${written(nested(rest, value), { ...style, depth: depth + 1 })}`, { ...style, depth });
    const isObject = text[entry.value] === '{';
    if (rest.length === 0 || !isObject) {
      if (value === undefined) return rest.length === 0 ? withoutEntry(text, object, entry) : text;
      return text.slice(0, entry.value) + written(nested(rest, value), { ...style, depth: depth + 1 }) + text.slice(entry.to);
    }
    object = objectAt(text, entry.value);
  }
  return text;
}

/** @typedef {{ unit: string, eol: string, depth: number }} Style — unit: one step of indentation; depth: how deep it stands */

/** How the file is written. @param {string} text */
function styleOf(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return { eol, unit: /\n([ \t]+)"/.exec(text)?.[1] ?? '  ' };
}

/** @param {unknown} value @param {Style} style */
function written(value, { unit, eol, depth }) {
  return JSON.stringify(value, null, unit).replaceAll('\n', `${eol}${unit.repeat(depth)}`);
}

/** @param {readonly string[]} path @param {unknown} value @returns {unknown} */
function nested(path, value) {
  return path.reduceRight((/** @type {unknown} */ inner, key) => ({ [key]: inner }), value);
}

/** @param {string} text @param {ObjectAt} object @param {string} entry @param {Style} style */
function withEntry(text, { start, end, entries }, entry, { unit, eol, depth }) {
  const last = entries.at(-1);
  const indent = `${eol}${unit.repeat(depth + 1)}`;
  if (last !== undefined) return `${text.slice(0, last.to)},${indent}${entry}${text.slice(last.to)}`;
  return `${text.slice(0, start)}{${indent}${entry}${eol}${unit.repeat(depth)}}${text.slice(end)}`;
}

/** @param {string} text @param {ObjectAt} object @param {ObjectAt['entries'][number]} entry */
function withoutEntry(text, { start, end, entries }, entry) {
  const at = entries.indexOf(entry);
  const [before, after] = [entries[at - 1], entries[at + 1]];
  if (before !== undefined) return text.slice(0, before.to) + text.slice(entry.to);
  return after !== undefined ? text.slice(0, entry.from) + text.slice(after.from) : `${text.slice(0, start)}{}${text.slice(end)}`;
}

/** @param {string} text @param {number} start — of its brace @returns {ObjectAt} */
function objectAt(text, start) {
  /** @type {{ key: string, from: number, value: number, to: number }[]} */
  const entries = [];
  let at = skipBlanks(text, start + 1);
  while (text[at] !== '}') {
    const keyEnd = endOfValue(text, at);
    const value = skipBlanks(text, skipBlanks(text, keyEnd) + 1);
    const to = endOfValue(text, value);
    entries.push({ key: JSON.parse(text.slice(at, keyEnd)), from: at, value, to });
    at = skipBlanks(text, to);
    if (text[at] === ',') at = skipBlanks(text, at + 1);
  }
  return { start, end: at + 1, entries };
}

/** Where a value ends that begins here: the text is known to be JSON. @param {string} text @param {number} start */
function endOfValue(text, start) {
  let depth = 0;
  for (let at = start; at < text.length; at++) {
    const sign = text[at];
    if (sign === '"') {
      do at = text.indexOf('"', at + 1);
      while (isEscaped(text, at));
    } else if (sign === '{' || sign === '[') depth += 1;
    else if (sign === '}' || sign === ']') depth -= 1;
    else if (depth === 0 && /[\s,}\]]/.test(text[at + 1] ?? ' ')) return at + 1;
    else continue;
    if (depth === 0) return at + 1;
  }
  return text.length;
}

/** @param {string} text @param {number} quote */
function isEscaped(text, quote) {
  let slashes = 0;
  while (text[quote - 1 - slashes] === '\\') slashes += 1;
  return slashes % 2 === 1;
}

/** @param {string} text @param {number} from */
function skipBlanks(text, from) {
  let at = from;
  while (/\s|\uFEFF/.test(text[at] ?? '')) at += 1;
  return at;
}
