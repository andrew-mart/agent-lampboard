// @ts-check
// A name in a file's code looked up in its project: where it is defined, what implements it, and where it is used. The
// lines with the name are a text search's, told apart by their words (definitions.js); of several definitions, the one
// meant is guessed by where the name stands — its own file's variable, a file of its language.
import { languageOfPath } from './code-language.js';
import { definitionsOf, typed } from './definitions.js';
import { knownAt } from './name-scope.js';
import { samePath } from './project.js';

/**
 * @typedef {import('./code-language.js').CodeLanguage} CodeLanguage
 * @typedef {import('./project.js').Match} Match
 * @typedef {import('./project.js').SearchFound} SearchFound
 * @typedef {import('./project.js').SearchQuery} SearchQuery
 * @typedef {'definition' | 'implementations' | 'uses'} NameIntent — what of a name is looked for
 * @typedef {{ name: string, path: string, line: number, owner: 'own' | 'other', role: 'type' | 'any', text: string }} NamePlace — a name where
 *   it stands in a file; owner: other — it is a member of something else, after its dot; own — it stands by itself, or
 *   after this; role: type — it stands where a type does (code-name.js); text: the file's
 * @typedef {{ ok: true, root: string, definitions: readonly Match[], implementations: readonly Match[], uses: readonly Match[], more: boolean } | Extract<SearchFound, { ok: false }>} NameFound
 *   — uses: the lines with the name that do not define it; more: the search stopped at its limit
 */

/** Languages whose files use each other's names. */
/** @type {readonly ReadonlySet<CodeLanguage>[]} */
const together = [new Set(['javascript', 'jsx', 'typescript', 'tsx', 'html']), new Set(['java', 'kotlin', 'scala'])];

/**
 * @param {(query: SearchQuery) => Promise<SearchFound | undefined>} search — the project's
 * @param {NamePlace} place
 * @returns {Promise<NameFound | undefined>} — none when the viewer did not answer
 */
export async function lookUpName(search, place) {
  const found = await search({ text: place.name, mode: 'text', caseSensitive: true, wholeWord: true });
  if (found === undefined || !found.ok) return found;
  const defining = found.more && /^[\w$]+$/.test(place.name) ? await search({ text: definingPattern(place.name), mode: 'regex', caseSensitive: true, wholeWord: false }) : undefined;
  const matches = defining?.ok === true ? merged(found.matches, defining.matches) : found.matches;
  return { ok: true, root: found.root, more: found.more, ...toldApart(matches, place) };
}

/**
 * Lines likely to define the name, as grep's extended pattern: few beside those it is in.
 * @param {string} name — letters, digits, _ and $
 */
function definingPattern(name) {
  const word = name.replaceAll('$', '\\$');
  const keywords = 'class|interface|struct|record|enum|type|trait|namespace|module|object|def|fn|fun|func|function|const|let|var|val|protocol|union';
  const modifiers = 'export|public|private|protected|internal|static|abstract|virtual|override|async';
  return `(^|[^[:alnum:]_$])(${keywords})[[:space:]]+${word}([^[:alnum:]_$]|$)|^[[:space:]]*(${modifiers})[[:space:]][^=;()]*[[:space:]]${word}[[:space:]]*([(={;:<]|$)`;
}

/**
 * @param {readonly Match[]} first
 * @param {readonly Match[]} second
 * @returns {readonly Match[]} — each line once
 */
function merged(first, second) {
  const lineOf = (/** @type {Match} */ match) => `${match.path}:${match.line}`;
  const known = new Set(first.map(lineOf));
  return [...first, ...second.filter((match) => !known.has(lineOf(match)))];
}

/**
 * @param {readonly Match[]} matches — the lines with the name
 * @param {NamePlace} place
 * @returns {{ definitions: readonly Match[], implementations: readonly Match[], uses: readonly Match[] }}
 */
function toldApart(matches, place) {
  const { reachOf, isType, implements: isImplementation } = definitionsOf(place.name);
  const language = languageOfPath(place.path);
  const isOfType = place.role === 'type' && language !== undefined && typed.has(language);
  const own = matches.filter((match) => samePath(match.path, place.path));
  const local = place.owner === 'own' ? localTo(place, own, (match) => reachOf(match.text, languageOfPath(match.path))) : undefined;
  if (local !== undefined) return { ...local, implementations: [] };
  const everywhere = definedWith(matches, reachOf).filter((match) => !isOfType || isType(match.text));
  const ofLanguage = everywhere.filter((match) => usedTogether(languageOfPath(match.path), language));
  const known = ofLanguage.length === 0 ? everywhere : ofLanguage;
  const ownKnown = place.owner === 'own' ? known.filter((match) => own.includes(match)) : [];
  const definitions = ownKnown.length === 0 ? known : ownKnown;
  return {
    definitions,
    implementations: matches.filter((match) => isImplementation(match.text, languageOfPath(match.path))),
    uses: matches.filter((match) => !definitions.includes(match)),
  };
}

/**
 * The lines that define the name for the whole project — for want of any, those that may.
 * @param {readonly Match[]} matches
 * @param {import('./definitions.js').Definitions['reachOf']} reachOf
 */
function definedWith(matches, reachOf) {
  const reached = matches.map((match) => ({ match, reach: reachOf(match.text, languageOfPath(match.path)) }));
  const sure = reached.filter(({ reach }) => reach === 'project');
  return (sure.length > 0 ? sure : reached.filter(({ reach }) => reach === 'perhaps')).map(({ match }) => match);
}

/**
 * The variable or parameter a name is at its place, and where it is used: of those known there, the nearest above — or
 * below, when none is above.
 * @param {NamePlace} place
 * @param {readonly Match[]} own — the lines of its file with the name
 * @param {(match: Match) => import('./definitions.js').Reach | undefined} reachOf
 * @returns {{ definitions: readonly Match[], uses: readonly Match[] } | undefined} — none: it is no variable there
 */
function localTo(place, own, reachOf) {
  const lines = place.text.split('\n');
  const known = own.flatMap((match) => {
    const reach = reachOf(match);
    return reach !== undefined && reach !== 'project' && reach !== 'perhaps' && knownAt(lines, { line: match.line, reach }, place.line) ? [{ match, reach }] : [];
  });
  const nearest = known.findLast(({ match }) => match.line <= place.line) ?? known[0];
  if (nearest === undefined) return undefined;
  const { match, reach } = nearest;
  return { definitions: [match], uses: own.filter((use) => use !== match && knownAt(lines, { line: match.line, reach }, use.line)) };
}

/**
 * @param {CodeLanguage | undefined} one
 * @param {CodeLanguage | undefined} other
 */
function usedTogether(one, other) {
  if (one === undefined || other === undefined) return false;
  return one === other || together.some((languages) => languages.has(one) && languages.has(other));
}
