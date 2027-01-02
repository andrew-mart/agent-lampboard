// @ts-check
// About how many tokens a text takes. The API counts a request whole, not text by text: these are for sharing out what it counted
// (context-ledger.js). How many tokens a character of each sort takes was worked out from some fourteen thousand requests of Claude
// Code and twenty-three thousand of Codex, by how much each had grown, and by what came before it. Half of the texts are told to
// within 5%, nine of ten to within 16%.

/** @typedef {{ latin: number, cyrillic: number, digit: number, blank: number, line: number, other: number, text: number }} Weights — text: for being one */

/** @type {Readonly<Record<import('./sessions.js').Agent, Weights>>} */
const weights = {
  claude: { latin: 0.46, cyrillic: 0.48, digit: 1.08, blank: 0.08, line: 0.79, other: 0.58, text: 4 },
  codex: { latin: 0.17, cyrillic: 0.29, digit: 0.74, blank: 0.03, line: 0.12, other: 0.78, text: 8 },
  // nothing is counted of agy's: its transcripts do not tell what its model was sent
  agy: { latin: 0.25, cyrillic: 0.4, digit: 0.8, blank: 0.05, line: 0.5, other: 0.7, text: 4 },
};
/** Of a tool's definition much is the same words over and over. */
const jsonPart = 0.7;
/** A picture, whatever is in it: its size is not looked up. */
const pictureTokens = 1500;

/**
 * @param {Pick<import('./context-pieces.js').TextPiece, 'text' | 'images' | 'isJson'>} piece
 * @param {import('./sessions.js').Agent} agent
 */
export function weightOf({ text, images = 0, isJson }, agent) {
  const of = weights[agent];
  let weight = of.text;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if ((code >= 97 && code <= 122) || (code >= 65 && code <= 90)) weight += of.latin;
    else if (code >= 0x400 && code <= 0x52f) weight += of.cyrillic;
    else if (code >= 48 && code <= 57) weight += of.digit;
    else if (code === 10) weight += of.line;
    else if (code === 32 || code === 9 || code === 13) weight += of.blank;
    else weight += of.other;
  }
  return (isJson === true ? weight * jsonPart : weight) + images * pictureTokens;
}
