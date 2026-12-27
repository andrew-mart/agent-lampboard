// The modules of a page under test, run in Node as a browser runs them: each page has all of them of its own, evaluated
// anew, and they find the names of its window as those of the global object.
import { registerHooks } from 'node:module';

/** The page's script: what public/index.html loads. */
const script = new URL('../public/app.js', import.meta.url).href;

/** Where a page's build stands in the address of a module of its own. */
const buildIn = /\?\/b\/(\w+)\//;
/** Whether the viewer is in a page's reach, by its build. @type {Map<string, () => boolean>} */
const reach = new Map();
/** The addresses a module did not come from: Chrome takes it for missing there from then on. @type {Set<string>} */
const missing = new Set();

/**
 * A page's modules are told from another page's by its build in their addresses, /b/<build>/, as the viewer serves them:
 * whatever a module of a page imports, a package too, is that page's own. With this hook in place a module imported later,
 * by import(), is there within a turn of the event loop: nothing of a page waits for the disk.
 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    const build = buildIn.exec(context.parentURL ?? '')?.[0];
    if (build === undefined) return nextResolve(specifier, context);
    // the file the page's import map names: the package's main one does not tell Node what it exports
    const { url, ...resolved } = nextResolve(specifier === '@xterm/xterm' ? '@xterm/xterm/lib/xterm.mjs' : specifier, context);
    return { ...resolved, url: `${url}${build}` };
  },
  // the browser has the modules of a page with it, but for xterm.js: that comes from the viewer with the first terminal
  load(url, context, nextLoad) {
    const build = buildIn.exec(url)?.[1];
    if (url.includes('/@xterm/xterm/') && build !== undefined && reach.get(build)?.() === false) missing.add(url);
    if (missing.has(url)) throw new TypeError(`Failed to fetch dynamically imported module: ${url}`);
    const loaded = nextLoad(url, context);
    return url.includes('/@xterm/xterm/') ? { ...loaded, source: asInBrowser(String(loaded.source)) } : loaded;
  },
});

/**
 * xterm.js takes itself for one in Node by the process there is, and asks no more what computer its browser is on: a Mac has
 * keys of its own.
 * @param {string} xterm — its source
 */
function asInBrowser(xterm) {
  const isInNode = '"title"in process';
  if (!xterm.includes(isInNode)) throw new Error('xterm.js tells in some other way now that it runs in Node');
  return xterm.replace(isInNode, 'false');
}

/** What a window has from what it is made of, and a browser's scripts call without naming it. */
const inheritedNames = /** @type {const} */ (['addEventListener', 'removeEventListener', 'dispatchEvent']);

/**
 * The names of a page's window lent to its modules, as a browser's scripts have them, in place of Node's own: an event of
 * Node's is none to jsdom.
 * @param {import('jsdom').DOMWindow} window
 * @returns {() => void} — gives them back
 */
export function lendNames(window) {
  /** @type {[string, PropertyDescriptor | undefined][]} */
  const before = [];
  /** @param {string} name @param {() => unknown} get */
  const lend = (name, get) => {
    before.push([name, Object.getOwnPropertyDescriptor(globalThis, name)]);
    Object.defineProperty(globalThis, name, { configurable: true, get });
  };
  for (const name of Object.getOwnPropertyNames(window)) {
    // the names of the language, Array or Promise, a window of jsdom has from here; its own ones begin with _
    const here = Object.getOwnPropertyDescriptor(globalThis, name);
    const isSame = here !== undefined && 'value' in here && Object.is(here.value, Reflect.get(window, name));
    if (!name.startsWith('_') && !isSame) lend(name, () => Reflect.get(window, name));
  }
  for (const name of inheritedNames) lend(name, () => window[name].bind(window));
  return () => {
    for (const [name, descriptor] of before) {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
      else Object.defineProperty(globalThis, name, descriptor);
    }
  };
}

/**
 * Runs the page's script, its own copy of every module with it.
 * @param {string} build — another for each page @param {() => boolean} isInReach — whether the viewer is, by then
 */
export async function runScript(build, isInReach) {
  reach.set(build, isInReach);
  await import(`${script}?/b/${build}/`);
}
