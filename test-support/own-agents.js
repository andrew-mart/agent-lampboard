// @ts-check
// The agents of whoever runs the tests. Started by a test, one of them would work in that person's home, on that person's
// account.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { parse } from 'node:path';

const programs = new Set(['claude', 'codex', 'agy']);

/**
 * Starts none of them while a test runs, and fails the test where one was to be started: what a viewer does may hide that.
 * @param {import('node:test').TestContext} t
 */
export function keepOwnAgentsOut(t) {
  /** @type {string[]} */
  const kept = [];
  for (const call of /** @type {const} */ (['spawn', 'execFile'])) {
    const own = childProcess[call];
    t.mock.method(childProcess, call, (/** @type {string} */ program, /** @type {unknown[]} */ ...how) => {
      if (!programs.has(parse(program).name)) return Reflect.apply(own, childProcess, [program, ...how]);
      kept.push(program);
      throw new Error(`${program} is not a test's to start`);
    });
  }
  syncBuiltinESMExports();
  t.after(() => assert.deepEqual(kept, [], 'an agent of whoever runs the tests was to be started'));
}
