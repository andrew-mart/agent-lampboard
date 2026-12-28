// @ts-check
// When herdr's tabs were opened last (../model/last-opened.js), kept up with the viewer: it is told of the tab that the page
// shows, and tells of those opened on other devices. The later time of a tab counts, so one may be told again, and late.
import { latestOf, parseLastOpened } from '../model/last-opened.js';
import { tellViewer } from './ask-viewer.js';
import { revalidatedPoll } from './revalidated-polls.js';

const address = '/api/last-opened';

/** @typedef {import('../model/last-opened.js').LastOpened} LastOpened */

/** @param {(times: LastOpened) => void} onChange — told the times each time they are others */
export function createLastOpened(onChange) {
  const ask = revalidatedPoll(address, parseLastOpened);
  /** As the viewer told them last. @type {LastOpened} */
  let told = new Map();
  /** Those noted here that the viewer has not told of yet: it may not have heard of them. @type {LastOpened} */
  let untold = new Map();
  /** @type {string | undefined} */
  let shown;
  /** What the viewer is being told of. @type {Map<string, number>} */
  const onTheWay = new Map();
  /** @param {string} tab @param {number} at */
  const tell = async (tab, at) => {
    onTheWay.set(tab, at);
    // the page may be closed as a tab is left
    await tellViewer(address, { tab, at }, { keepalive: true });
    if (onTheWay.get(tab) === at) onTheWay.delete(tab);
  };
  /** The tab is open now. @param {string} tab */
  const note = (tab) => {
    const at = Date.now();
    untold = new Map([...untold, [tab, at]]);
    onChange(latestOf(told, untold));
    void tell(tab, at);
  };

  return {
    /**
     * The page shows this tab. It is noted as it is opened and as it is left: until then it was open, however long.
     * @param {string | undefined} tab — its id; none: the page shows no tab, or nobody sees it
     */
    shows(tab) {
      if (tab === shown) return;
      const left = shown;
      shown = tab;
      for (const one of [left, tab]) if (one !== undefined) note(one);
    },
    /** Asks the viewer for the times it has, and tells it again of those it lacks. @param {import('./ask-viewer.js').Patience} patience */
    async look(patience) {
      // what it is being told of now may be missing from what it answers
      const heard = new Map([...untold].filter(([tab]) => !onTheWay.has(tab)));
      const times = await ask(patience);
      if (times === undefined) return;
      const lacking = [...untold].filter(([tab, at]) => (times.get(tab) ?? 0) < at);
      for (const [tab, at] of lacking) if (heard.get(tab) === at) void tell(tab, at);
      if (times === told && lacking.length === untold.size) return;
      told = times;
      untold = new Map(lacking);
      onChange(latestOf(told, untold));
    },
  };
}
