// @ts-check
// Narrowing of values of unknown shape from transcript JSON.

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {string | undefined}
 */
export function text(value) {
  return typeof value === 'string' ? value : undefined;
}

/**
 * @param {unknown} value
 * @returns {number | undefined}
 */
export function count(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Reads the values of a record one by one, and leaves out those of another shape.
 * @template Value
 * @param {unknown} json
 * @param {(value: unknown) => Value | undefined} valueOf — reads one value, as text and count do
 * @returns {Record<string, Value> | undefined} — undefined when the JSON is no record
 */
export function recordOf(json, valueOf) {
  if (!isRecord(json)) return undefined;
  /** @type {Record<string, Value>} */
  const values = {};
  for (const [key, one] of Object.entries(json)) {
    const value = valueOf(one);
    if (value !== undefined) values[key] = value;
  }
  return values;
}
