// The browser a page under test is opened in: what a browser has and jsdom lacks, as much of it as the page asks for, and
// what it keeps from one page to the next — its storage, its databases, its caches.
import { createBrowserLocks } from './browser-locks.js';
import { layOutFeeds } from './feed-layout.js';
import { giveVoice } from './voice-line.js';

const nothing = () => undefined;
/** What a media query's answer is asked besides whether it holds: a page under test keeps its screen. */
const steady = { addEventListener: nothing, removeEventListener: nothing, addListener: nothing, removeListener: nothing };

/** Watches nothing: jsdom lays nothing out, nothing in it is resized or comes into sight. */
class NoObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/**
 * @typedef {'computer' | 'phone' | 'home-screen app'} Device — home-screen app: the page added to an iPhone's home screen,
 *   opened from there
 */

/** What a phone's screen is to a page: narrow, and touched with a finger. */
const phoneScreen = ['(max-width: 820px)', '(pointer: coarse)', '(any-pointer: coarse)'];
/** The page's media queries that hold on each device. @type {Readonly<Record<Device, readonly string[]>>} */
const holding = { computer: [], phone: phoneScreen, 'home-screen app': [...phoneScreen, '(display-mode: standalone)'] };

/**
 * @typedef {{
 *   localStorage?: Readonly<Record<string, string>>,
 *   sessionStorage?: Readonly<Record<string, string>>,
 *   databases?: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, unknown>>>>>>,
 *   fields?: Readonly<Record<string, string>>,
 * }} Kept — what pages before left in a browser; databases: by its name, the values in each of its stores by their keys;
 *   fields: what was typed in the fields the page comes with, by their ids, as Firefox gives it back over a reload
 */

/** @param {Device} device @param {Kept} [kept] */
export function createBrowser(device, kept = {}) {
  /** What the pages stored, by the storage's name on their windows. @type {Map<'localStorage' | 'sessionStorage', Readonly<Record<string, string>>>} */
  const stored = new Map([['localStorage', kept.localStorage ?? {}], ['sessionStorage', kept.sessionStorage ?? {}]]);
  /** @type {Databases} */
  const databases = new Map();
  for (const [name, stores] of Object.entries(kept.databases ?? {})) {
    databases.set(name, new Map(Object.entries(stores).map(([store, values]) => [store, new Map(Object.entries(values))])));
  }
  /** What the pages left in its caches, by the cache's name: the addresses held. @type {Map<string, Set<string>>} */
  const caches = new Map();
  /** @param {string} name */
  const cacheNamed = (name) => {
    const held = caches.get(name) ?? new Set();
    caches.set(name, held);
    return held;
  };
  /** The addresses the pages opened in tabs of their own. @type {string[]} */
  const tabs = [];
  let sounds = 0;
  /** What of its audio a chime takes: asleep until a press wakes it, each sound begun counted. */
  class Audio {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    async resume() {
      this.state = 'running';
    }
    createGain() {
      return { connect: passOn, gain: { setValueAtTime: nothing, linearRampToValueAtTime: nothing, exponentialRampToValueAtTime: nothing } };
    }
    createOscillator() {
      return { connect: passOn, frequency: { value: 0 }, start: () => void (sounds += 1), stop: nothing };
    }
  }
  return {
    /** How many sounds the pages have made. */
    sounds: () => sounds,
    tabs: () => tabs,
    /** What it holds to open the page with out of reach of its viewer, as the service worker finds it (public/sw.js). */
    cached: () => ({ page: cacheNamed('viewer-page').has('/'), files: [...cacheNamed('viewer-files')] }),
    /**
     * A page's window given what jsdom lacks, and what the pages before it left.
     * @param {import('jsdom').DOMWindow} window
     * @param {{ files: readonly string[], now: () => number }} page — files: those it was loaded with; now: its clock
     */
    open(window, { files, now }) {
      for (const [name, items] of stored) for (const [key, value] of Object.entries(items)) window[name].setItem(key, value);
      Object.assign(window, {
        matchMedia: (/** @type {string} */ query) => ({ ...steady, matches: query.split(', ').some((one) => holding[device].includes(one)) }),
        // jsdom's asks the global one, which the page's own is while it is open
        queueMicrotask,
        IntersectionObserver: NoObserver,
        ResizeObserver: NoObserver,
        // a picture is read at once, or for as long as the reader who picked it said (reader.js: attach)
        createImageBitmap: (/** @type {Blob} */ picture) =>
          new Promise((resolve) => window.setTimeout(() => resolve({ width: 8, height: 8, close: nothing }), Reflect.get(picture, 'readFor') ?? 0)),
        indexedDB: indexedDbOf(databases),
        AudioContext: Audio,
        open: (/** @type {string} */ address) => void tabs.push(address),
        caches: {
          open: async (/** @type {string} */ name) => ({
            put: async (/** @type {string} */ address) => void cacheNamed(name).add(address),
            addAll: async (/** @type {readonly string[]} */ addresses) => addresses.forEach((address) => cacheNamed(name).add(address)),
          }),
        },
      });
      Object.assign(window.URL, { createObjectURL: () => 'blob:picture', revokeObjectURL: nothing });
      Object.defineProperty(window.navigator, 'serviceWorker', { value: { register: async () => undefined, ready: Promise.resolve() } });
      // none is held as a page opens: the one before it, gone, has let go of its own
      Object.defineProperty(window.navigator, 'locks', { value: createBrowserLocks() });
      const loaded = files.map((path) => ({ name: new URL(path, window.location.href).href }));
      const openedAt = now();
      const measured = { now: () => now() - openedAt, getEntriesByType: (/** @type {string} */ type) => (type === 'resource' ? loaded : []) };
      Object.defineProperty(window, 'performance', { value: { ...measured, setResourceTimingBufferSize: nothing, clearResourceTimings: nothing } });
      if (device === 'home-screen app') Object.defineProperty(window.navigator, 'standalone', { value: true });
      layOutFeeds(window);
      giveVoice(window);
      Object.assign(window.Element.prototype, { scrollIntoView: nothing, setPointerCapture: nothing });
      Object.assign(window.Range.prototype, { getClientRects: () => [], getBoundingClientRect: () => new window.DOMRect() });
      // a dialog takes the cursor as it opens and gives it back as it closes; the page behind it is not held back
      /** What had the cursor before each dialog open. @type {WeakMap<HTMLDialogElement, Element | null>} */
      const before = new WeakMap();
      Object.assign(window.HTMLDialogElement.prototype, {
        /** @this {HTMLDialogElement} */
        showModal() {
          before.set(this, window.document.activeElement);
          this.open = true;
          const first = this.querySelector('[autofocus]') ?? this.querySelector('button, input, select, textarea');
          if (first instanceof window.HTMLElement) first.focus();
        },
        /** @this {HTMLDialogElement} */
        close() {
          if (!this.open) return;
          this.open = false;
          const cursor = before.get(this);
          before.delete(this);
          if (cursor instanceof window.HTMLElement) cursor.focus();
          window.setTimeout(() => this.dispatchEvent(new window.Event('close')));
        },
        /** One open in the page's text is no modal one. @this {HTMLDialogElement} @param {string} selector */
        matches(selector) {
          return selector === ':modal' ? before.has(this) : window.Element.prototype.matches.call(this, selector);
        },
      });
      // a canvas that draws nothing: a terminal measures its letters some other way
      window.HTMLCanvasElement.prototype.getContext = () => null;
      for (const [id, typed] of Object.entries(kept.fields ?? {})) {
        const field = window.document.getElementById(id);
        if (field instanceof window.HTMLInputElement) field.value = typed;
      }
    },
    /** What a page stored kept for the next one. @param {import('jsdom').DOMWindow} window */
    keep(window) {
      for (const name of /** @type {const} */ (['localStorage', 'sessionStorage'])) stored.set(name, { ...window[name] });
    },
  };
}

/**
 * How many listen to a document for an event: what is let go of does no more.
 * @param {Document} document
 * @param {string} event
 * @returns {() => number}
 */
export function listenersOf(document, event) {
  /** @type {Set<unknown>} */
  const listening = new Set();
  const { addEventListener, removeEventListener } = document;
  Object.assign(document, {
    addEventListener(/** @type {string} */ type, /** @type {EventListener} */ listener, /** @type {AddEventListenerOptions} */ how) {
      if (type === event) listening.add(listener);
      addEventListener.call(document, type, listener, how);
    },
    removeEventListener(/** @type {string} */ type, /** @type {EventListener} */ listener, /** @type {EventListenerOptions} */ how) {
      if (type === event) listening.delete(listener);
      removeEventListener.call(document, type, listener, how);
    },
  });
  return () => listening.size;
}

/** Audio's parts go one into another. @param {unknown} next */
const passOn = (next) => next;

/** @typedef {Map<string, Map<string, Map<unknown, unknown>>>} Databases — each by its name: its stores' values by their keys */

/**
 * IndexedDB over what the browser keeps: each request answered in a moment, a value a copy of its own.
 * @param {Databases} databases
 */
function indexedDbOf(databases) {
  /** @param {() => unknown} work */
  const request = (work) => {
    /** @type {{ result: unknown, onsuccess?: () => void, onupgradeneeded?: () => void }} */
    const made = { result: undefined };
    queueMicrotask(() => {
      made.result = work();
      made.onsuccess?.();
    });
    return made;
  };
  /** @param {Map<string, Map<unknown, unknown>>} stores */
  const databaseOf = (stores) => ({
    objectStoreNames: { contains: (/** @type {string} */ name) => stores.has(name) },
    createObjectStore: (/** @type {string} */ name) => void stores.set(name, new Map()),
    transaction: () => ({
      objectStore(/** @type {string} */ name) {
        const values = stores.get(name);
        if (values === undefined) throw new Error(`No store ${name} in the database`);
        return {
          get: (/** @type {unknown} */ key) => request(() => structuredClone(values.get(key))),
          put: (/** @type {unknown} */ value, /** @type {unknown} */ key) => request(() => void values.set(key, structuredClone(value))),
          delete: (/** @type {unknown} */ key) => request(() => void values.delete(key)),
          getAllKeys: () => request(() => [...values.keys()]),
          getAll: () => request(() => structuredClone([...values.values()])),
        };
      },
    }),
  });
  return {
    open(/** @type {string} */ name) {
      const isNew = !databases.has(name);
      const stores = databases.get(name) ?? new Map();
      databases.set(name, stores);
      const database = databaseOf(stores);
      const opening = request(() => {
        opening.result = database;
        if (isNew) opening.onupgradeneeded?.();
        return database;
      });
      return opening;
    },
  };
}
