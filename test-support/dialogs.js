// @ts-check
// Questions of an agent's in tests: what the reader of its screen made out, and an answer to it as the page gives it.

/**
 * What a reader made out of a screen, but for the keys, which test/dialog-keys.test.js has for every kind of question.
 * @param {import('../server/dialog-steps.js').TerminalDialog | undefined} dialog
 */
export function factsOf(dialog) {
  if (dialog === undefined) return undefined;
  const { lines, options, effort, ways } = dialog;
  return {
    lines,
    options: options.map(({ steps, ...option }) => option),
    ...(effort && { effort: { levels: effort.levels.map(({ name, current }) => (current ? `[${name}]` : name)).join(' '), about: effort.about } }),
    ways: ways.map(({ label }) => label),
  };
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
  /** @param {readonly string[]} texts */
  const placeIn = (texts) => texts.findIndex((text) => text.startsWith(name));
  const [option, level, way] = [dialog.options.map(({ label }) => label), dialog.effort?.levels.map((one) => one.name) ?? [], dialog.ways.map(({ label }) => label)].map(placeIn);
  if (option !== undefined && option !== -1) return { dialog: dialog.id, pressed: { option }, words };
  if (level !== undefined && level !== -1) return { dialog: dialog.id, pressed: { level }, words };
  if (way !== undefined && way !== -1) return { dialog: dialog.id, pressed: { way }, words };
  throw new Error(`The question has no "${name}"`);
}
