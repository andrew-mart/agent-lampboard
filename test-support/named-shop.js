// What the naming of sessions works with (server/naming.js), made up: herdr's workspace "shop" with its tabs, or no herdr; the
// sessions with what was written in them; the model, which answers as the test says; and what is kept, in memory.
import { stateMapInMemory } from './state-in-memory.js';
import { createNaming } from '../server/naming.js';

/** When the viewer of the test starts, ms. */
export const startsAt = Date.parse('2026-12-31T09:00:00.000Z');
const minute = 60_000;

/**
 * @typedef {{ label: string, runs?: Readonly<Record<string, string>>, id?: string }} ShopTab — runs: the sessions in its panes, by the panes' ids
 * @typedef {{ title?: string, prompts?: readonly string[], minutesAgo?: number, answeredAgo?: number, kind?: 'interactive' | 'sdk', side?: string, cwd?: string, agent?: 'claude' | 'codex' | 'agy' }} ShopSession —
 *   minutesAgo: before the viewer started, when its last prompt was written; below nothing, after; answeredAgo: when its agent wrote last,
 *   as the prompt came unless told
 */

/**
 * @param {{ tabs?: ShopTab[], sessions: Record<string, ShopSession>, answer?: (question: string) => string | Promise<string>, isListReadLater?: boolean }} made — tabs: none,
 *   herdr is not there; isListReadLater: the list takes each for a session that somebody works in, until it is asked about alone
 */
export function namedShop({ tabs, sessions, answer = () => 'checkout', isListReadLater = false }) {
  let time = startsAt;
  /** What the model was asked. @type {string[]} */
  const asked = [];
  /** @type {import('../server/viewer-state.js').ViewerState['sessionNames']} */
  const names = stateMapInMemory();
  /** @type {import('../server/viewer-state.js').ViewerState['tabNames']} */
  const tabNames = stateMapInMemory();
  /** @param {string} id @param {ShopSession} session @returns {import('../server/sessions.js').SessionInfo} */
  const infoOf = (id, { kind = 'interactive', side, cwd = '/home/ann/shop', agent = 'claude', minutesAgo = -1, answeredAgo = minutesAgo, prompts = [] }) => {
    const at = startsAt - answeredAgo * minute;
    return { id, project: 'shop', agent, title: undefined, cwd, startedIn: cwd, branch: undefined, kind, modifiedAt: at, size: prompts.length, activeAt: at, ...(side === undefined ? {} : { side }) };
  };
  let tabsMade = 0;
  /** @returns {import('../public/model/herdr.js').HerdrLayout} */
  const layout = () => ({
    herdr: tabs !== undefined,
    workspaces: tabs === undefined ? [] : [{
      id: 'w1', number: 1, label: 'the shop', status: 'idle', activeTab: undefined,
      tabs: tabs.map((tab, at) => {
        tab.id ??= `w1:t${++tabsMade}`;
        const { id, label, runs = {} } = tab;
        return { id, number: at + 1, label, status: 'idle', panes: Object.entries(runs).map(([pane, session]) => ({ id: pane, agent: 'claude', status: 'idle', title: undefined, session, size: undefined, activity: undefined })) };
      }),
    }],
  });
  const naming = createNaming({
    ask: async (question) => {
      asked.push(question);
      return answer(question);
    },
    sessions: {
      list: async () => Object.entries(sessions).map(([id, session]) => infoOf(id, isListReadLater ? { ...session, kind: 'interactive' } : session)),
      info: async (id) => (sessions[id] === undefined ? undefined : infoOf(id, sessions[id])),
    },
    storyOf: async (id) => {
      const { title, prompts = [], minutesAgo = -1 } = sessions[id] ?? {};
      return { title, prompts: prompts.map((text, at) => ({ id: `${id}-${at}`, text, at: startsAt - minutesAgo * minute })) };
    },
    herdrView: {
      layout: async () => layout(),
      async renameTabFrom({ tab, from, to }) {
        const one = tabs?.find(({ id }) => id === tab);
        if (one?.label !== from) return false;
        one.label = to;
        return true;
      },
    },
    names,
    tabNames,
    now: () => time,
  });
  return {
    naming,
    asked,
    names,
    tabNames,
    /** @param {number} minutes */
    wait(minutes) {
      time += minutes * minute;
    },
    /** The names kept of the sessions. @returns {Promise<Record<string, string>>} */
    named: async () => Object.fromEntries(Object.entries(await names.all()).flatMap(([id, kept]) => ('name' in kept ? [[id, kept.name]] : []))),
    labels: () => (tabs ?? []).map(({ label }) => label),
  };
}
