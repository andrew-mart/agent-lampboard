// @ts-check
// When a C# language server has read its projects. It says it has begun to be useful long before: asked then, it finds
// a part of the uses and says nothing of the rest. So its projects are counted as it tells of each one; and should some
// never be told of — broken, not there — it is taken to be done once it has been silent a while.

/**
 * @typedef {{ told: (method: string, params: unknown) => void, stop: () => void }} LoadingWatch — told: each thing the
 *   server tells; stop: nobody waits any more
 */
import { isRecord, text } from '../public/model/narrow.js';

/** What it logs as it is done with a batch of projects. */
const batchDone = /Completed \(re\)load of (\d+) project/;
/** And with each step on a project. */
const projectStep = /ProjectSystem\]/;

/**
 * @param {{ projects: number, quietMs: number, onLoaded: () => void }} options — projects: how many it is to read;
 *   quietMs: silent for that long, it is done
 * @returns {LoadingWatch}
 */
export function watchCsharpLoading({ projects, quietMs, onLoaded }) {
  /** @type {Set<unknown>} */
  const seen = new Set();
  let batched = 0;
  let isDone = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let quiet;
  const done = () => {
    clearTimeout(quiet);
    if (isDone) return;
    isDone = true;
    onLoaded();
  };
  return {
    told(method, params) {
      if (isDone) return;
      const said = isRecord(params) ? text(params.message) ?? '' : '';
      if (method === 'workspace/projectConfigurationTelemetry' && isRecord(params)) seen.add(params.ProjectId);
      else if (method === 'window/logMessage' && projectStep.test(said)) batched += Number(batchDone.exec(said)?.[1] ?? 0);
      else if (method !== 'workspace/projectInitializationComplete') return;
      if (Math.max(seen.size, batched) >= projects) {
        done();
        return;
      }
      clearTimeout(quiet);
      quiet = setTimeout(done, quietMs);
    },
    stop: () => {
      isDone = true;
      clearTimeout(quiet);
    },
  };
}
