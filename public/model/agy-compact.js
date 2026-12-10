// @ts-check
// Where an agy session compacts its conversation, set for it in the page: as agy's AGY_CLI_AUTO_COMPACT_OVERRIDE takes it
// (agy 1.5.15) — a count of tokens, K or M of them, or a share of the model's window. Shared by the page, which checks
// what is typed, and the viewer, which keeps it and types it into a shell ahead of agy — nothing else gets that far.

/**
 * A threshold as typed, or none: a whole count of tokens (700000), K or M of them (800K, 0.5M — either case), or a
 * share of the window up to the whole (80%); the spaces around it dropped, none of it zero.
 * @param {unknown} value
 * @returns {string | undefined} — as agy takes it: K and M upper case
 */
export function compactAtOf(value) {
  if (typeof value !== 'string') return undefined;
  const typed = value.trim();
  if (/^\d+$/.test(typed)) return Number(typed) > 0 ? typed : undefined;
  // a number, then its unit or its percent sign: the last character
  const count = Number(typed.slice(0, -1));
  if (/^\d+(?:\.\d+)?[kKmM]$/.test(typed)) return count > 0 ? `${typed.slice(0, -1)}${typed.slice(-1).toUpperCase()}` : undefined;
  if (/^\d+(?:\.\d+)?%$/.test(typed)) return count > 0 && count <= 100 ? typed : undefined;
  return undefined;
}
