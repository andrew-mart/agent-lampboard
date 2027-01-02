// @ts-check
// What the viewer keeps over its restarts, the same for every device, in its state folder, ~/.agent-lampboard. Most things have
// a file of their own there, and here is told for each what becomes of it when it turns out broken (state-file.js).
// The desks are not here: they are kept beside the work that they are for (desks.js).
import { homedir } from 'node:os';
import { join } from 'node:path';
import { compactAtOf } from '../public/model/agy-compact.js';
import { changeBookmarks, parseBookmarks } from '../public/model/bookmarks.js';
import { changeChecks, parseChecks } from '../public/model/checks.js';
import { parseOutcome } from '../public/model/composer.js';
import { changeLaterPrompts, parseLaterPrompts } from '../public/model/later.js';
import { count, isRecord } from '../public/model/narrow.js';
import { changePins, parsePins } from '../public/model/pins.js';
import { startChoiceOf } from '../public/model/start-choices.js';
import { createBranchParents, createViewedChanges } from './changes-kept.js';
import { createDiagnosticsLog } from './diagnostics.js';
import { hooksOffFile } from './harness-switches.js';
import { parseSavedHerdr } from './herdr.js';
import { meetingStore } from './meeting-store.js';
import { createPhrasesFile } from './phrases.js';
import { createHeldCuts } from './prompt-cuts.js';
import { createPromptFiles } from './prompt-files.js';
import { createRecentIconsFile } from './recent-icons.js';
import { createSessionHistory } from './session-history.js';
import { createSessionLists } from './session-lists.js';
import { keptNameOf, tabNameOf } from './session-names.js';
import { readSessionStatus } from './session-status.js';
import { createStateMap, createStateSet } from './state-collections.js';
import { createStateFile } from './state-file.js';
import { createToldOnce } from './told-once.js';
import { createUploads } from './uploads.js';
import { createWorkspaceGroups } from './workspace-groups.js';
import { createWorkspaceIcons } from './workspace-icons.js';

/** @typedef {ReturnType<typeof openViewerState>} ViewerState */

/** @param {readonly import('../public/model/pins.js').Pin[]} list @param {import('../public/model/pins.js').PinChange} change */
const pinsChanged = (list, change) => changePins(list, change, homedir());

/** @param {string} folder */
export function openViewerState(folder) {
  /** @param {string} name */
  const at = (name) => join(folder, name);
  const meetings = meetingStore(at('meetings.sqlite'));
  return {
    // The user made these by hand. A broken file waits for them to fix or remove it, and is not changed until then.
    bookmarks: createSessionLists(at('bookmarks.json'), { what: 'bookmarks', parse: parseBookmarks, apply: changeBookmarks, startsOver: false }),
    /** The green checks on messages. */
    checks: createSessionLists(at('checks.json'), { what: 'checks', parse: parseChecks, apply: changeChecks, startsOver: false }),
    later: createSessionLists(at('later.json'), { what: 'prompts set aside for later', parse: parseLaterPrompts, apply: changeLaterPrompts, startsOver: false }),
    /** The files pinned beside one session. The file held those pinned to a folder too, before there were desks. */
    pins: createSessionLists(at('pins.json'), { what: 'pinned files', parse: parsePins, apply: pinsChanged, prefix: 'session:', startsOver: false }),
    workspaceGroups: createWorkspaceGroups(at('workspace-groups.json'), { startsOver: false }),
    /** Most workspaces got their icons at random, but some were picked by hand. */
    workspaceIcons: createWorkspaceIcons(at('workspace-icons.json'), { random: Math.random, startsOver: false }),
    /**
     * The thresholds at which agy sessions compact their conversations, by the sessions' ids. One is typed into a shell as agy
     * is started from the page, so nothing but a threshold is taken from the file (public/model/agy-compact.js).
     */
    agyCompact: createStateMap(at('agy-compact.json'), { what: 'agy compacting thresholds', valueOf: compactAtOf, startsOver: false }),
    /**
     * What the new sessions of each agent start with, by the agents' names. It is typed into a shell too, so nothing but a choice
     * is taken from the file (public/model/start-choices.js).
     */
    startChoices: createStateMap(at('start-choices.json'), { what: 'models that new sessions start with', valueOf: startChoiceOf, startsOver: false }),

    // These fill up again, or cost little to do again. A broken file is put aside, and a new one is begun.
    /**
     * Where sessions ran in herdr. The closed ones do not come back by themselves, but they can be got back from the file put
     * aside. If the viewer waited for that, it would lose the ones that run now.
     */
    history: createSessionHistory(at('workspaces.json'), { startsOver: true }),
    /**
     * The names of the sessions, by their ids (naming.js): made up by a model, or taken from the herdr tabs that their user named.
     * Those names stand on the tabs too.
     */
    sessionNames: createStateMap(at('session-names.json'), { what: 'names of the sessions', valueOf: keptNameOf, limit: 3000, startsOver: true }),
    /** The names that herdr's tabs were given by those of their sessions, by the tabs' ids: their user's own are told from them. */
    tabNames: createStateMap(at('tab-names.json'), { what: 'names given to tabs', valueOf: tabNameOf, limit: 1000, startsOver: true }),
    phrases: createPhrasesFile(at('phrases.json'), { startsOver: true }),
    recentIcons: createRecentIconsFile(at('recent-icons.json'), { startsOver: true }),
    /**
     * The answers seen on any device (public/model/lamps.js), by the ids of the agents' panes: how often herdr had seen the
     * agent change its state when a page opened its session or terminal.
     */
    seen: createStateMap(at('seen.json'), { what: 'answers seen', valueOf: count, limit: 500, startsOver: true }),
    /** The agents kept lit to come back to (public/model/lamps.js), by the ids of their panes, with the same count. */
    kept: createStateMap(at('kept.json'), { what: 'agents kept lit', valueOf: count, limit: 200, startsOver: true }),
    /**
     * The panes hidden from the page's list until their agents change state, by their ids, with the same count. It is null
     * where herdr tells none.
     */
    hiddenPanes: createStateMap(at('hidden-panes.json'), { what: 'hidden panes', valueOf: (value) => (value === null ? null : count(value)), limit: 200, startsOver: true }),
    /**
     * The workspaces hidden from the page's list, by their ids. herdr keeps a workspace's id over its restarts, and two
     * workspaces open in one folder have their own.
     */
    hiddenWorkspaces: createStateSet(at('hidden-workspaces.json'), { what: 'hidden workspaces', startsOver: true }),
    /**
     * The tabs whose lamps their user turned off (public/model/lamps.js), by their ids. herdr keeps a tab's id over its
     * restarts, and gives a closed tab's to no other.
     */
    unlitTabs: createStateSet(at('unlit-tabs.json'), { what: 'tabs with their lamps off', startsOver: true }),
    /** When each tab was opened last in a page, on any device, ms (public/model/last-opened.js), by the same ids. */
    lastOpened: createStateMap(at('last-opened.json'), { what: 'times the tabs were opened', valueOf: count, limit: 500, startsOver: true }),
    /** The changes of branches that were viewed, on any device, and the parents chosen for branches by hand. */
    viewedChanges: createViewedChanges(at('viewed-changes.json'), { limit: 20_000, startsOver: true }),
    branchParents: createBranchParents(at('branch-parents.json'), { limit: 500, startsOver: true }),
    /**
     * What pages told under ids of their own, for it not to be done again when it is told again (told-once.js): the prompts
     * sent into terminals, and the changes of a session's lists and of its desk. They are enough for a page that comes back
     * after days.
     */
    promptsSent: createToldOnce(at('prompts-sent.json'), { what: 'prompts sent', outcomeOf: parseOutcome, limit: 2000, startsOver: true }),
    changesMade: createToldOnce(at('changes-made.json'), {
      what: 'changes made',
      outcomeOf: (value) => (isRecord(value) && typeof value.ok === 'boolean' ? { ok: value.ok } : undefined),
      limit: 2000,
      startsOver: true,
    }),
    /** The prompts that came to their agents cut short. A page takes them as it opens the session, seldom long after. */
    cutPrompts: createHeldCuts(at('cut-prompts.json'), { startsOver: true }),
    /** The hooks that were turned off on the page, taken out of the agent's settings until they are put back. */
    hooksOff: hooksOffFile(at('hooks-off.json')),
    /** The herdr that the viewer was started in last (findHerdr in herdr.js). */
    savedHerdr: createStateFile(at('herdr.json'), { what: 'remembered herdr', empty: undefined, parse: parseSavedHerdr, startsOver: true }),

    // These are added to and never written anew as a whole.
    /** The pictures attached to prompts: an agent opens them by their paths, and the feed shows them. */
    uploads: createUploads(at('uploads')),
    /** The prompts that went to an agent through a file. */
    promptFiles: createPromptFiles(at('prompts')),
    /** What the pages told of how they fare. */
    diagnostics: createDiagnosticsLog(at('diagnostics.jsonl'), { maxBytes: 5_000_000 }),
    /** The notes and the journals of meetings, in a database, which is opened once it is asked. */
    meetings,

    /**
     * The model, the effort and the context of a session, as its status line dropped them here (the README tells how). The
     * viewer only reads them.
     * @param {string} session
     */
    statusTold: (session) => readSessionStatus(at('session-status'), session),
    /** Where something else of this name is in the folder, which is looked after elsewhere. */
    at,
    /** Lets go of what is open. */
    close: () => meetings.close(),
  };
}
