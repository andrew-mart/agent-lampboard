// @ts-check
// Questions of an agent's in tests: what the reader of its screen made out, and an answer to it as the page gives it.

/** What the other side gets of it, page or viewer: nothing of what is not there. @param {unknown} told @returns {any} */
export const overTheWire = (told) => JSON.parse(JSON.stringify(told));

/**
 * What a reader made out of a screen, but for the keys, which test/dialog-keys.test.js has for every kind of question.
 * @param {import('../server/dialog-steps.js').TerminalDialog | undefined} dialog
 * @returns {{ lines: readonly string[], options: readonly import('../server/dialog-steps.js').ScreenOption[], effort?: { levels: string, about?: string }, ways: readonly string[] } | undefined}
 */
export function factsOf(dialog) {
  if (dialog === undefined) return undefined;
  const { lines, options, effort, ways } = dialog;
  return overTheWire({
    lines,
    options: options.map(({ steps, ...option }) => option),
    effort: effort && { levels: effort.levels.map(({ name, current }) => (current ? `[${name}]` : name)).join(' '), about: effort.about },
    ways: ways.map(({ label }) => label),
  });
}

/**
 * The answer the page gives as this is pressed there: an answer of the question, an effort level, a way on from it.
 * @param {import('../public/model/dialog.js').Dialog | undefined} dialog — as the page is told it
 * @param {string} name — what stands on it, or how that begins
 * @param {string} [words] - one's own, for an answer that takes them
 * @returns {import('../public/model/dialog.js').DialogAnswer}
 */
export function pressing(dialog, name, words = '') {
  if (dialog === undefined) throw new Error(`Nothing is asked, to press "${name}"`);
  /** @param {string} text */
  const isIt = (text) => text.startsWith(name);
  const option = dialog.options.findIndex(({ label }) => isIt(label));
  if (option !== -1) return { dialog: dialog.id, pressed: { option }, words };
  const level = dialog.effort?.levels.findIndex((one) => isIt(one.name)) ?? -1;
  if (level !== -1) return { dialog: dialog.id, pressed: { level }, words };
  const way = dialog.ways.findIndex(({ label }) => isIt(label));
  if (way !== -1) return { dialog: dialog.id, pressed: { way }, words };
  throw new Error(`The question has no "${name}"`);
}
