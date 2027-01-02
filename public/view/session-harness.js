// @ts-check
// A session's harness as the page has it from the viewer, for the side panel (harness-view.js): asked for as the panel shows it, and again
// as the session's context grows.
import { parseHarness } from '../model/harness.js';
import { isRecord, text } from '../model/narrow.js';
import { contextGauge } from '../model/session-facts.js';
import { askViewer, refusalIn, tellViewer } from './ask-viewer.js';
import { revalidatedPoll } from './revalidated-polls.js';

/** An agent at work answers every few seconds: the panel is drawn anew this often at most. */
const growsMs = 3000;

/**
 * @param {string} id
 * @param {object} session
 * @param {Pick<import('./session-view.js').MountedSession, 'goToPlace'>} session.feed
 * @param {Pick<ReturnType<ReturnType<typeof import('./prompt-box.js').createPromptBoxes>['of']>, 'typeCommand' | 'ask'>} session.box
 * @param {() => void} session.makeWay On a narrow screen the panel covers the feed.
 * @param {() => void} session.changed Its context is not what it was: whoever shows it asks anew.
 */
export function harnessOf(id, { feed, box, makeWay, changed }) {
  /** @type {import('./session-view.js').SessionMeta} */
  let meta = {};
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let growing;
  /** @type {import('./harness-view.js').HarnessSource} */
  const source = {
    load: revalidatedPoll(`/api/harness?session=${id}`, parseHarness),
    async text({ line, part }) {
      const answer = await askViewer('/api/harness/text', { session: id, line, part });
      return isRecord(answer) ? text(answer.text) : undefined;
    },
    async switchTo(asked) {
      const answer = await tellViewer('/api/harness/switch', { session: id, ...asked });
      const refusal = refusalIn(answer);
      return refusal === undefined ? { command: isRecord(answer) ? text(answer.command) : undefined } : { error: refusal };
    },
    typeCommand: box.typeCommand,
    askAside(question) {
      makeWay();
      box.ask(question);
    },
    goTo(place) {
      makeWay();
      void feed.goToPlace(place);
    },
    windowSize: () => (meta.model === undefined || meta.contextTokens === undefined ? undefined : contextGauge({ model: meta.model, tokens: meta.contextTokens, extended: meta.extendedContext === true, window: meta.contextWindow }).window),
    now: () => Date.now(),
  };
  return {
    source,
    /** @param {import('./session-view.js').SessionMeta} next */
    onMeta(next) {
      const hasGrown = next.contextTokens !== meta.contextTokens;
      meta = next;
      if (!hasGrown) return;
      growing ??= setTimeout(() => {
        growing = undefined;
        changed();
      }, growsMs);
    },
    dispose: () => clearTimeout(growing),
  };
}
