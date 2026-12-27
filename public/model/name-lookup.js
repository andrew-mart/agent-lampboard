// @ts-check
// A name in a file's code looked up in its project: where it is defined, what implements it, and where it is used. A
// language server knows, where the viewer has one for the file, and it has read the project. Else it is told by the
// words: the lines with the name are a text search's, told apart by their own words (definitions.js); of several
// definitions, the one meant is guessed by where the name stands — its own file's variable, a file of its language.
import { isRecord, text } from './narrow.js';
import { languageOfPath } from './code-language.js';
import { definitionsOf, typed } from './definitions.js';
import { knownAt } from './name-scope.js';
import { samePath } from './paths.js';
import { parseMatches } from './project.js';

/**
 * @typedef {import('./code-language.js').CodeLanguage} CodeLanguage
 * @typedef {import('./project.js').Match} Match
 * @typedef {import('./project.js').SearchFound} SearchFound
 * @typedef {import('./project.js').SearchQuery} SearchQuery
 * @typedef {'definition' | 'implementations' | 'uses'} NameIntent — what of a name is looked for
 * @typedef {{ name: string, path: string, line: number, column: number, owner: 'own' | 'other', role: 'type' | 'any', text: string }} NamePlace
 *   — a name where it stands in a file; line, column: from 1; owner: other — it is a member of something else, after its
 *   dot; own — it stands by itself, or after this; role: type — it stands where a type does (code-name.js); text: the
 *   file's
 * @typedef {{ place: NamePlace, intent: NameIntent }} NameAsked
 * @typedef {{ root: string, definitions: readonly Match[], implementations: readonly Match[], uses: readonly Match[], more: boolean }} NamePlaces
 *   — root: the folder searched; uses: the lines with the name that do not define it; more: there are more of them
 * @typedef {'no-server' | 'no-project' | 'not-trusted' | 'loading' | 'failed' | 'slow' | 'moved'} ServerRefusal — why a
 *   language server did not answer: the viewer has none for the language; the file is in no project it could read; no
 *   session has worked there, and reading the project would run its code; it is reading the project still; it ended, or
 *   did not start; it took too long; the name is not there on the disk — the text is changed here and not saved
 * @typedef {ServerRefusal | 'nothing' | 'unanswered'} WhyWords — why a name was looked up by the words: the server, or
 *   nothing: it knows nothing of the name — a word in a comment; unanswered: the viewer did not tell
 * @typedef {({ ok: true, by: 'server' } & NamePlaces) | ({ ok: true, by: 'words', why: WhyWords } & NamePlaces) | Extract<SearchFound, { ok: false }>} NameFound
 */

/** @type {ReadonlySet<unknown>} */
const refusals = new Set(['no-server', 'no-project', 'not-trusted', 'loading', 'failed', 'slow', 'moved']);

/** Languages whose files use each other's names. */
/** @type {readonly ReadonlySet<CodeLanguage>[]} */
const together = [new Set(['javascript', 'jsx', 'typescript', 'tsx', 'html']), new Set(['java', 'kotlin', 'scala'])];

/**
 * @param {{ askServer: (asked: NameAsked) => Promise<unknown>, search: (query: SearchQuery) => Promise<SearchFound | undefined> }} project
 *   — askServer: the /api/names reply; search: the project's text
 * @param {NameAsked} asked
 * @returns {Promise<NameFound | undefined>} — none when the viewer did not answer
 */
export async function lookUpName({ askServer, search }, asked) {
  const known = parseServerAnswer(await askServer(asked));
  if (known.ok && known.definitions.length + known.implementations.length + known.uses.length > 0) return { by: 'server', ...known };
  const found = await byWords(search, asked.place);
  return found?.ok === true ? { ...found, ok: true, by: 'words', why: known.ok ? 'nothing' : known.error } : found;
}

/**
 * The /api/names reply; one of another shape is no answer.
 * @param {unknown} json
 * @returns {({ ok: true } & NamePlaces) | { ok: false, error: ServerRefusal | 'unanswered' }}
 */
function parseServerAnswer(json) {
  const root = isRecord(json) ? text(json.root) : undefined;
  if (isRecord(json) && json.ok === true && root !== undefined) {
    return { ok: true, root, definitions: parseMatches(json.definitions), implementations: parseMatches(json.implementations), uses: parseMatches(json.uses), more: json.more === true };
  }
  return { ok: false, error: isRecord(json) && isServerRefusal(json.error) ? json.error : 'unanswered' };
}

/** @param {unknown} value @returns {value is ServerRefusal} */
function isServerRefusal(value) {
  return refusals.has(value);
}

/**
 * What there is to go to at once, when there is one of it.
 * @param {NameIntent} intent
 * @param {Pick<NamePlaces, 'definitions' | 'implementations'>} found
 * @returns {readonly Match[] | undefined} — none: all of it is to be listed
 */
export function goalsOf(intent, found) {
  switch (intent) {
    case 'definition':
      return found.definitions;
    case 'implementations':
      return found.implementations;
    case 'uses':
      return undefined;
    default: {
      /** @type {never} */
      const unknown = intent;
      throw new Error(`unknown intent ${String(unknown)}`);
    }
  }
}

/**
 * The one place a look-up goes to; from a definition itself there is nowhere to go, and all is listed.
 * @param {NameIntent} intent
 * @param {Pick<NamePlaces, 'definitions' | 'implementations'>} found
 * @param {{ path: string, line: number }} from
 * @returns {Match | undefined}
 */
export function onlyGoal(intent, found, from) {
  const goals = goalsOf(intent, found) ?? [];
  const [only] = goals;
  return goals.length !== 1 || only === undefined || (samePath(only.path, from.path) && only.line === from.line) ? undefined : only;
}

/**
 * @param {(query: SearchQuery) => Promise<SearchFound | undefined>} search
 * @param {NamePlace} place
 * @returns {Promise<({ ok: true } & NamePlaces) | Extract<SearchFound, { ok: false }> | undefined>}
 */
async function byWords(search, place) {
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
