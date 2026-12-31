// What the viewer keeps by keys (server/state-collections.js), in memory: for a test that is not about files.

/**
 * @template Value
 * @returns {{ all: () => Promise<Readonly<Record<string, Value>>>, get: (key: string) => Promise<Value | undefined>, set: (key: string, value: Value | undefined) => Promise<void>, clear: () => Promise<void> }}
 */
export function stateMapInMemory() {
  /** @type {Map<string, Value>} */
  const values = new Map();
  return {
    all: async () => Object.fromEntries(values),
    get: async (key) => values.get(key),
    async set(key, value) {
      if (value === undefined) values.delete(key);
      else values.set(key, value);
    },
    async clear() {
      values.clear();
    },
  };
}
