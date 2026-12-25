// @ts-check
// A diff's rows as the server sends them.
import { count, isRecord, text } from './narrow.js';

/** @typedef {import('./tool.js').DiffRow} DiffRow */

/** @type {ReadonlySet<string>} */
const kinds = new Set(['add', 'del', 'ctx', 'gap']);

/**
 * @param {unknown} value
 * @returns {DiffRow[]} — a row that cannot be read is left out
 */
export function diffRowsOf(value) {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    if (!isRecord(row)) return [];
    const kind = text(row.kind);
    const line = text(row.text);
    return kind === undefined || line === undefined || !isKind(kind) ? [] : [{ kind, oldNo: count(row.oldNo), newNo: count(row.newNo), text: line }];
  });
}

/**
 * @param {string} value
 * @returns {value is DiffRow['kind']}
 */
function isKind(value) {
  return kinds.has(value);
}
