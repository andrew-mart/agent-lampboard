// @ts-check
// Whether a line of code defines a name or only uses it, told by the line's own words and its file's language —
// JavaScript and TypeScript, Python, C#, Java, Go, Rust, C, Kotlin. A search for the name finds its definitions, and what
// implements it, among the lines it is in: no language server, the text alone, close enough to go to.

/**
 * @typedef {import('./code-language.js').CodeLanguage} CodeLanguage
 * @typedef {'project' | 'perhaps' | import('./name-scope.js').LocalReach} Reach — where a name defined by a line is known:
 *   in the whole project, or — a variable, a parameter — in a part of its file; perhaps — in the project, if nothing else
 *   defines it: an enum's member, on a line like any value given
 * @typedef {{ reachOf: (line: string, language: CodeLanguage | undefined) => Reach | undefined, isType: (line: string) => boolean, implements: (line: string, language: CodeLanguage | undefined) => boolean }} Definitions
 *   — of one name; reachOf: none for a line that only uses it; isType: whether the line that defines it is a type's;
 *   implements: whether the line is a type's that has the name among its bases, or a method's of that name with a body
 *   to go to
 * @typedef {{ reach: Reach, pattern: RegExp, in?: ReadonlySet<CodeLanguage> }} Shape — of a definition; in: the
 *   languages it is one in, all by default
 */

/** @type {ReadonlySet<CodeLanguage>} */
const scripts = new Set(['javascript', 'jsx', 'typescript', 'tsx', 'html']);
/** @type {ReadonlySet<CodeLanguage>} */
const typescript = new Set(['typescript', 'tsx']);
/** The languages that write a type before a name. @type {ReadonlySet<CodeLanguage>} */
export const typed = new Set(['csharp', 'java', 'cpp']);
/** @type {ReadonlySet<CodeLanguage>} */
const csharp = new Set(['csharp']);
/** @type {ReadonlySet<CodeLanguage>} */
const python = new Set(['python']);
/** @type {ReadonlySet<CodeLanguage>} */
const go = new Set(['go']);
/** @type {ReadonlySet<CodeLanguage>} */
const rust = new Set(['rust']);

/** The words before a name a declaration may carry. */
const modifiers =
  '(?:export|default|declare|abstract|public|private|protected|internal|static|readonly|sealed|override|virtual|async|partial|final|pub(?:\\([^)]*\\))?|unsafe|extern|inline|const|get|set|required|volatile|event|delegate|synchronized|native|transient|open|suspend|data|lateinit|accessor)';
/** What may stand where a type does, before a name, in a line that defines nothing. */
const notTypes =
  '(?!(?:return|await|throw|new|else|do|yield|goto|using|import|package|case|in|is|as|not|and|or|when|default|delete|typeof|void(?=\\s*\\()|async|select|where|from|orderby|join|on|equals|into|group|by|class|interface|struct|record|enum|namespace|extends|implements)\\b)';
/** A type as written before a name: with what it is of, an array's or a pointer's signs; a tuple of several. */
const type = `${notTypes}(?:[A-Za-z_][\\w.]*(?:<.*>)?(?:\\[,*\\]|[?*&])*|\\([^()]*,[^()]*\\))`;
/** Between a type and the name of it: a pointer's sign may be the name's. */
const gap = '\\s+[*&]*';
/** What a call or a head holds in its parentheses, others one deep inside. */
const parentheses = '\\((?:[^()]|\\([^()]*\\))*\\)';
/** The types a generic name is given, where it is defined. */
const generics = '(?:<[^()]*>\\s*)?';

/** A comment's line: it speaks of names, but for JSDoc's types. */
const comment = /^\s*(?:\/\/|\*\s|\/\*|#(?!\s*define\b)|--)/;

/**
 * The shapes of a name's definition.
 * @param {string} name — as a pattern
 * @returns {readonly Shape[]}
 */
function shapesOf(name) {
  /** @param {string} source */
  const pattern = (source) => new RegExp(source.replaceAll('NAME', () => name));
  return [
    // function, class, type and the like: the keyword, then the name
    { reach: 'project', pattern: pattern('\\b(?:function\\*?|class|interface|enum|struct|trait|record|namespace|module|def|fn|fun|union|protocol)\\s+NAME\\b') },
    // a type among the names imported is defined elsewhere
    { reach: 'project', pattern: pattern('\\btype\\s+NAME\\b(?!\\s*[,}])') },
    { reach: 'project', pattern: pattern('\\bobject\\s+NAME\\b'), in: new Set(['kotlin', 'scala']) },
    // a variable or a constant: in a body it is the body's own, but where a class's members are written so
    { reach: 'project', pattern: pattern('^\\s+(?:.*\\s)?va[lr]\\s+NAME\\b'), in: new Set(['kotlin', 'scala']) },
    { reach: 'head', pattern: pattern('\\bfor\\s*\\(\\s*(?:const|let|var)\\s+(?:[{[].*)?(?<![\\w$])NAME\\b'), in: scripts },
    { reach: 'body', pattern: pattern('^\\s.*\\b(?:const|let|var|val)\\s+(?:mut\\s+)?NAME(?![\\w$])\\s*(?::[^=]*)?(?:=|;|$)') },
    { reach: 'project', pattern: pattern('^(?:\\S.*\\b)?(?:const|let|var|val)\\s+NAME(?![\\w$])') },
    // several taken apart from one value: not a module's, whose names are defined there
    { reach: 'body', pattern: pattern('\\b(?:const|let|var)\\s*[{[].*(?<![\\w$])NAME\\s*(?:=[^,}]*)?[,}\\]].*=(?!.*\\b(?:import|require)\\s*\\()'), in: scripts },
    { reach: 'project', pattern: pattern('^NAME\\s*(?::[^=]+)?=(?!=)'), in: python },
    { reach: 'headLine', pattern: pattern('^\\s+\\*{0,2}NAME\\s*(?::[^=]+)?(?:=(?!=).*)?,\\s*$'), in: python },
    { reach: 'body', pattern: pattern('^\\s+NAME\\s*(?::[^=]+)?=(?!=)'), in: python },
    { reach: 'head', pattern: pattern('\\bdef\\s.*[(,]\\s*\\*{0,2}NAME\\s*[,:=)]'), in: python },
    { reach: 'body', pattern: pattern('\\bfor\\s+(?:\\w+\\s*,\\s*)*NAME\\b.*\\bin\\b|\\bas\\s+NAME\\b'), in: python },
    { reach: 'body', pattern: pattern('(?<![\\w.])NAME(?:\\s*,\\s*\\w+)*\\s*:='), in: go },
    { reach: 'head', pattern: pattern('\\bfunc\\b.*[(,]\\s*NAME\\s+[\\w*.[\\]]+'), in: go },
    { reach: 'head', pattern: pattern('\\bfn\\b.*[(,]\\s*(?:mut\\s+)?NAME\\s*:'), in: rust },
    // Go: a function, a method on its receiver
    { reach: 'project', pattern: pattern('\\bfunc\\s+(?:\\([^)]*\\)\\s*)?NAME\\s*[(\\[]') },
    // a name given a function: an arrow, a function expression
    { reach: 'project', pattern: pattern(`(?:^|[\\s.{,])NAME\\s*[:=]\\s*(?:async\\s*)?(?:function\\b|${parentheses}\\s*=>|[A-Za-z_$][\\w$]*\\s*=>)`) },
    // a method in a class or an object: its body opening, or — in TypeScript — its type alone
    { reach: 'project', pattern: pattern(`^\\s*(?:${modifiers}\\s+)*\\*?NAME\\s*${generics}${parentheses}\\s*(?::\\s*.+)?\\{\\s*$`), in: scripts },
    { reach: 'project', pattern: pattern(`^\\s*(?:${modifiers}\\s+)*NAME\\??\\s*${generics}${parentheses}\\s*:`), in: scripts },
    // its head going on over the next lines: told from a call by the words before it
    { reach: 'project', pattern: pattern(`^\\s*(?:${modifiers}\\s+)+\\*?NAME\\s*${generics}\\([^()]*$`), in: scripts },
    { reach: 'project', pattern: pattern('^\\s*NAME\\??\\s*:[^=]+;\\s*$'), in: typescript },
    // a class's member with words before it
    { reach: 'project', pattern: pattern(`^\\s*(?:(?!export|default|const)${modifiers}\\s+)+NAME[?!]?\\s*(?::[^=]*)?(?:=(?![=>])|;)`), in: scripts },
    // a typed declaration — C#, Java, C: words, a type, the name — a method's head, a property, a field given a value
    { reach: 'project', pattern: pattern(`^\\s*(?:${modifiers}\\s+)+(?:${type}\\s+){1,2}[*&]*(?:\\w+(?:::|\\.))*NAME\\s*${generics}(?:\\(|=(?!=)|;|\\{|$)`) },
    // the same with no words before the type: an interface's member, a method whose class says who sees it
    { reach: 'project', pattern: pattern(`^\\s*${type}${gap}(?:\\w+(?:::|\\.))*NAME\\s*${generics}(?:\\(|\\{|=>)`), in: typed },
    // a record's parameter is its property: C# has it with a capital, a method's without one
    ...(/^\p{Lu}/u.test(name) ? [{ reach: /** @type {const} */ ('project'), pattern: pattern(`(?:^\\s+|[(,]\\s*)${type}${gap}NAME\\s*(?:=[^=]*)?[,)]`), in: csharp }] : []),
    // a variable with its type, a parameter, a loop's and a pattern's
    { reach: 'headLine', pattern: pattern(`^\\s+(?:(?:this|ref|out|in|params|final|const)\\s+)*${type}${gap}NAME\\s*(?:=[^=;]*)?[,)]\\s*(?:\\{\\s*)?$`), in: typed },
    { reach: 'body', pattern: pattern(`^\\s+${type}${gap}NAME\\s*(?:=(?![=>])|;)`), in: typed },
    { reach: 'head', pattern: pattern(`\\bfor(?:each)?\\s*\\(\\s*${type}${gap}NAME\\b`), in: typed },
    { reach: 'body', pattern: pattern(`\\b(?:is|case|out)\\s*(?:not\\s+)?${type}${gap}NAME\\b`), in: typed },
    { reach: 'head', pattern: pattern(`[(,]\\s*(?:(?:this|ref|out|in|params|final|const)\\s+)*${type}${gap}NAME\\s*[,)=]`), in: typed },
    // a function's parameters: in its head, before its body or its arrow — a condition's parentheses are none
    {
      reach: 'head',
      pattern: pattern(`(?<!\\b(?:if|for|while|switch|with)\\s*)\\((?:[^()]|${parentheses})*?(?<=[({[,]\\s*|\\.\\.\\.|\\b(?:public|private|protected|readonly)\\s+)NAME\\s*(?=[?,:=)}\\]])(?:[^()]|${parentheses})*\\)\\s*(?::[^=]*)?(?:=>|\\{\\s*$)`),
      in: scripts,
    },
    { reach: 'head', pattern: pattern('(?:^|[(,=\\s])NAME\\s*=>'), in: new Set([...scripts, ...typed]) },
    { reach: 'headLine', pattern: pattern(`^\\s+(?:\\.\\.\\.|(?:${modifiers}\\s+)*)NAME\\??\\s*(?::[^=;]+)?(?:=(?![=>])[^;]*)?,\\s*$`), in: scripts },
    { reach: 'perhaps', pattern: pattern('^\\s+NAME\\s*(?:=\\s*(?:-?\\d\\w*|[\\w.]+)(?:\\s*(?:<<|\\|)\\s*[\\w.]+)*|=\\s*(?:\'[^\']*\'|"[^"]*"))?\\s*,?\\s*(?://.*)?$'), in: new Set([...typed, ...typescript]) },
    // C's macro
    { reach: 'project', pattern: pattern('^\\s*#\\s*define\\s+NAME\\b') },
  ];
}

/**
 * A line without what it holds in angle brackets and in parentheses: the types a type is of, a head's parameters.
 * @param {string} line
 * @returns {string}
 */
function bare(line) {
  const next = line.replace(/<[^<>]*>|\([^()]*\)/g, '');
  return next === line ? line : bare(next);
}

/**
 * What a type's line names as its bases — a class it extends, interfaces it implements.
 * @param {string} line
 * @param {CodeLanguage | undefined} language
 * @returns {string | undefined} — none: not a type's line, or it has no bases
 */
function basesOf(line, language) {
  if (language === 'python') return /^\s*class\s+\w+\s*\((.*)\)/.exec(line)?.[1];
  const said = bare(line);
  if (language === 'rust') return /\bimpl\s+(.*)\sfor\s/.exec(said)?.[1];
  return /\b(?:class|struct|record|interface|enum|object)\b[^:{]*?(?::|\bextends\b|\bimplements\b)([^{]*?)(?:\{|\bwhere\b|$)/.exec(said)?.[1];
}

/**
 * Whether a line that defines a member has its body, or is a class's: an interface's or an abstract one has neither.
 * @param {string} line
 * @param {CodeLanguage | undefined} language
 */
function hasBody(line, language) {
  if (/\babstract\b/.test(line)) return false;
  const said = bare(line).trimEnd();
  // a type's member, its arrow a type too: `save: (order) => void;`
  if (language !== undefined && scripts.has(language) && /^[^=]*:\s*=>.*;$/.test(said)) return false;
  if (/=>|\{(?!\s*(?:get|set|init)\b)/.test(said)) return true;
  if (said.endsWith(';')) return false;
  return language === undefined || !typed.has(language) || new RegExp(`^\\s*${modifiers}\\s`).test(line);
}

/**
 * @param {string} name — a word of code: letters, digits, _ and $ — or whatever is selected, looked for as written
 * @returns {Definitions}
 */
export function definitionsOf(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const shapes = shapesOf(escaped);
  // JSDoc's type, its line cut short before it when long; one imported from another file is defined there
  const documentedType = new RegExp(`@(?:typedef|callback)\\s+(?:\\{(?!\\s*import\\().*\\}\\s+)?${escaped}(?![\\w$])|^….*\\}\\s+${escaped}(?:\\s+—|$)`);
  const documentedParameter = new RegExp(`@param\\s+\\{.*\\}\\s+\\[?${escaped}(?![\\w$])`);
  const word = new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`);
  const typeHead = new RegExp(`\\b(?:class|interface|type|enum|struct|trait|record|namespace|module|union|protocol|object|delegate\\s+.*)\\s+${escaped}(?![\\w$])`);
  // a method, a function kept under the name, a property with its accessors
  const member = new RegExp(`(?<![\\w$])${escaped}\\s*(?:${generics}\\(|[:=]|\\{)`);
  /** @type {Definitions['reachOf']} */
  const reachOf = (line, language) => {
    if (documentedType.test(line)) return 'project';
    if (comment.test(line)) return documentedParameter.test(line) ? 'head' : undefined;
    return shapes.find((shape) => (shape.in === undefined || (language !== undefined && shape.in.has(language))) && shape.pattern.test(line))?.reach;
  };
  return {
    reachOf,
    isType: (line) => typeHead.test(line),
    implements(line, language) {
      if (comment.test(line)) return false;
      const bases = basesOf(line, language);
      if (bases !== undefined) return word.test(bases);
      return !typeHead.test(line) && member.test(line) && reachOf(line, language) === 'project' && hasBody(line, language);
    },
  };
}
