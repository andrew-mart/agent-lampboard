// The modules of a page under test, run in Node as a browser runs them: each page has all of them of its own, evaluated
// anew, and they find the names of its window as those of the global object.
import { registerHooks } from 'node:module';

/** The page's script: what public/index.html loads. */
const script = new URL('../public/app.js', import.meta.url).href;

/**
 * A page's modules are told from another page's by its build in their addresses, /b/<build>/, as the viewer serves them:
 * whatever a module of a page imports, a package too, is that page's own. With this hook in place a module imported later,
 * by import(), is there within a turn of the event loop: nothing of a page waits for the disk.
 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    const build = /\?\/b\/\w+\/$/.exec(context.parentURL ?? '')?.[0];
    if (build === undefined) return nextResolve(specifier, context);
    // the file the page's import map names: the package's main one does not tell Node what it exports
    const { url, ...resolved } = nextResolve(specifier === '@xterm/xterm' ? '@xterm/xterm/lib/xterm.mjs' : specifier, context);
    return { ...resolved, url: `${url}${build}` };
  },
});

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

/** Runs the page's script, its own copy of every module with it. @param {string} build — another for each page */
export async function runScript(build) {
  await import(`${script}?/b/${build}/`);
}
