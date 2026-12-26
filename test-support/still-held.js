// Whether something stays in memory that nobody shows any more, for the tests of what lets go of it.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

/**
 * How many of the objects something still holds. Whoever made them is to have returned: what a function has at hand it holds.
 * @param {readonly WeakRef<object>[]} objects
 */
export async function stillHeld(objects) {
  // what a turn of the event loop has looked at is held until its end
  await new Promise((resolve) => setImmediate(resolve));
  setFlagsFromString('--expose-gc');
  runInNewContext('gc')();
  return objects.filter((object) => object.deref() !== undefined).length;
}
