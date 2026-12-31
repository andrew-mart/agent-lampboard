// @ts-check
// Names the sessions: a new one gets a name of a word or two, made up by a cheap model from what its user wrote in it. The viewer
// does it by itself, whether a page is open or not and whether herdr is there or not, by the transcripts alone.
//
// Where herdr is there, a tab that nobody named gets the name of the session in it, and another one as the next conversation is begun
// in the same pane. A name that its user gave a tab stays, and is the session's too. The model takes seconds, and the tab may be
// named by hand meanwhile: what becomes of it is found by how herdr has it then, and herdr is told to name it only if it is named so
// still (renameTabFrom).
import { onOneLine, placeOf } from '../public/model/herdr.js';
import { createAttempts } from './attempts.js';
import { askForName, toldForAnother, toldOfNew } from './name-question.js';
import { namesIn } from './session-names.js';
import { aheadOf, isNumbered, ownerOf } from './tab-names.js';
import { createTurns } from './turns.js';

/**
 * @typedef {import('./sessions.js').SessionInfo} SessionInfo
 * @typedef {import('./session-story.js').Story} Story
 * @typedef {import('./tab-names.js').Running} Running
 * @typedef {import('../public/model/herdr.js').HerdrTab} HerdrTab
 *
 * @typedef {object} NamingParts
 * @property {(question: string, signal: AbortSignal) => Promise<string>} ask The model. It is told by the signal to give up.
 * @property {Pick<import('./sessions.js').SessionIndex, 'list' | 'info'>} sessions
 * @property {(session: string) => Promise<Story | undefined>} storyOf Nothing for a session with no transcript yet.
 * @property {Pick<import('./herdr-view.js').HerdrView, 'layout' | 'renameTabFrom'>} herdrView
 * @property {import('./viewer-state.js').ViewerState['sessionNames']} names
 * @property {import('./viewer-state.js').ViewerState['tabNames']} tabNames
 * @property {() => number} now ms
 *
 * @typedef {ReturnType<typeof createNaming>} Naming
 * @typedef {{ ok: true, name: string } | { ok: false, why: string }} Renamed — why: in words for whoever asked for another name
 */

/** What was written so long before the viewer started counts as new still: it was being started anew. */
const restartMs = 10 * 60_000;
/** The names of the sessions worked on in a folder so lately are told to the model: a new one is to differ. */
const besideMs = 24 * 60 * 60_000;
const mostBeside = 20;
/** A model that failed is asked again after a minute, after two, after four, and so on up to an hour. */
const minuteMs = 60_000;
const longestPauseMs = 60 * minuteMs;
/** So much of what the model says of its failure is told to whoever asked for a name. */
const mostWhyChars = 200;

/** @param {NamingParts} parts */
export function createNaming({ ask: askModel, sessions, storyOf, herdrView, names, tabNames, now }) {
  const from = now() - restartMs;
  const attempt = createAttempts();
  /** The sessions looked into that are not to be named as they are, each with the state of its transcript. @type {Map<string, string>} */
  const passedOver = new Map();
  /** How often the model failed to name each. @type {Map<string, number>} */
  const failed = new Map();
  /** How often it failed since it answered last, and when it is asked again, ms. */
  let failures = 0;
  let askAgainAt = 0;
  const closing = new AbortController();
  /** @type {import('./name-question.js').Ask} */
  const ask = (question) => askModel(question, closing.signal);
  /** The names are given, and taken from the tabs, in one piece of work after another. */
  const inTurn = createTurns();
  /** The tabs that had a name at the last look, by their ids. @type {ReadonlySet<string>} */
  let named = new Set();

  /** Has herdr's tabs and the sessions in them go by the same names. */
  async function settleTabs() {
    const { herdr, workspaces } = await herdrView.layout();
    if (!herdr) return;
    const written = new Set((await sessions.list()).filter(({ size }) => size > 0).map(({ id }) => id));
    /** @type {Set<string>} */
    const namedNow = new Set();
    for (const { tabs } of workspaces) {
      for (const [place, tab] of tabs.entries()) {
        const running = tab.panes.flatMap(({ id: pane, session }) => (session !== undefined && written.has(session) ? [{ pane, session }] : []));
        if (await settleTab(tab, { place, running })) namedNow.add(tab.id);
      }
    }
    named = namedNow;
  }

  /**
   * @param {HerdrTab} tab
   * @param {{ place: number, running: readonly Running[] }} there
   * @returns {Promise<boolean>} — whether it had a name
   */
  async function settleTab(tab, { place, running }) {
    const given = await tabNames.get(tab.id);
    const owner = ownerOf({ label: tab.label, place, running }, { given, kept: await names.all() });
    switch (owner.kind) {
      case 'nobody':
        // its user took the name back: the session is to have one made up
        if (named.has(tab.id)) for (const { session } of running) await forget(session);
        else await nameByFirst(tab, running);
        break;
      case 'viewer':
        // a tab under another id than it was named under
        if (given?.name !== tab.label) await tabNames.set(tab.id, { name: tab.label, session: owner.session, pane: owner.pane });
        await goOnNaming(tab, running.find(({ pane }) => pane === owner.pane), owner.session);
        break;
      case 'user':
        for (const { session } of running) await takeOver(session, tab.label);
        break;
    }
    return owner.kind !== 'nobody';
  }

  /** @param {string} session @returns {Promise<string | undefined>} */
  const nameOf = async (session) => namesIn(await names.all())[session];

  /** Names a tab by the first of the sessions in it that has a name. @param {HerdrTab} tab @param {readonly Running[]} running */
  async function nameByFirst(tab, running) {
    for (const one of running) {
      const name = await nameOf(one.session);
      if (name !== undefined) return nameTab(tab, one, name);
    }
  }

  /**
   * Names a tab anew that the viewer named, where the session it was named by has another name since, or another session goes on in
   * that one's pane.
   * @param {HerdrTab} tab
   * @param {Running | undefined} here - what runs in that pane now
   * @param {string} namedBy
   */
  async function goOnNaming(tab, here, namedBy) {
    const name = here === undefined ? undefined : await nameOf(here.session);
    if (here === undefined || name === undefined) return;
    const label = here.session === namedBy ? aheadOf(tab.label) + name : name;
    if (label !== tab.label) await nameTab(tab, here, label);
  }

  /** @param {HerdrTab} tab @param {Running} by @param {string} label */
  async function nameTab(tab, by, label) {
    const isNamed = await herdrView.renameTabFrom({ tab: tab.id, from: tab.label, to: label });
    if (isNamed) await tabNames.set(tab.id, { name: label, ...by });
  }

  /** A session goes by the name that its user gave its tab. @param {string} session @param {string} label */
  async function takeOver(session, label) {
    const name = label.slice(aheadOf(label).length);
    const kept = await names.get(session);
    const isTaken = kept !== undefined && 'name' in kept && kept.by === 'user' && kept.name === name;
    if (!isTaken) await names.set(session, { name, by: 'user' });
  }

  /** @param {string} session */
  async function forget(session) {
    await names.set(session, undefined);
    passedOver.delete(session);
  }

  /** The sessions that may want a name, those the model failed at last. @returns {Promise<readonly SessionInfo[]>} */
  async function nameless() {
    const [listed, kept] = [await sessions.list(), await names.all()];
    const some = listed.filter((session) => isWorkedInByHand(session) && session.activeAt >= from && !('name' in (kept[session.id] ?? {})) && passedOver.get(session.id) !== stampOf(session));
    return some.toSorted((one, other) => (failed.get(one.id) ?? 0) - (failed.get(other.id) ?? 0));
  }

  /**
   * What a session is to be named by, if it is to be named now: its user wrote in it since the viewer started, and since the model was
   * asked about it last. One that is not is passed over until more is written in it.
   * @param {SessionInfo} listed
   * @returns {Promise<{ session: SessionInfo, story: Story, writtenAt: number } | undefined>}
   */
  async function wanting(listed) {
    const { id } = listed;
    // the list may not have read yet whose it is, and agy may tell that later than it writes
    const session = await sessions.info(id);
    if (session === undefined || !isWorkedInByHand(session)) return undefined;
    const [story, kept] = [await attempt(`Session ${id} is not named: its transcript cannot be read`, () => storyOf(id), undefined), await names.get(id)];
    const writtenAt = story?.prompts.at(-1)?.at;
    const askedUpTo = kept !== undefined && 'namelessUpTo' in kept ? kept.namelessUpTo : 0;
    if (story !== undefined && writtenAt !== undefined && writtenAt >= from && writtenAt > askedUpTo) return { session, story, writtenAt };
    passedOver.set(id, stampOf(listed));
    return undefined;
  }

  /** @param {SessionInfo} session @returns {Promise<import('./name-question.js').Surroundings>} */
  async function surroundingsOf({ id, cwd, project }) {
    const place = placeOf(await herdrView.layout(), { kind: 'session', id });
    if (place !== undefined) {
      const { workspace, tab } = place;
      return { workspace: workspace.label, others: workspace.tabs.filter((one, at) => one !== tab && !isNumbered(one.label, at)).map(({ label }) => label) };
    }
    const kept = namesIn(await names.all());
    const beside = (await sessions.list()).filter((one) => one.id !== id && one.cwd === cwd && one.activeAt >= now() - besideMs).flatMap((one) => kept[one.id] ?? []);
    return { workspace: lastPart(cwd ?? project), others: beside.slice(0, mostBeside) };
  }

  /** @param {{ session: SessionInfo, story: Story, writtenAt: number }} wanting */
  async function nameSession({ session, story, writtenAt }) {
    const name = await askForName(ask, await surroundingsOf(session), toldOfNew(story));
    await inTurn(async () => {
      // it was given one meanwhile, by hand
      if ((await nameOf(session.id)) !== undefined) return;
      await names.set(session.id, name === undefined ? { namelessUpTo: writtenAt } : { name, by: 'viewer' });
      await settleTabs();
    });
  }

  async function nameNew() {
    for (const listed of await nameless()) {
      if (now() < askAgainAt || closing.signal.aborted) return;
      const found = await wanting(listed);
      if (found === undefined) continue;
      const isDone = await attempt('A session could not be named', () => nameSession(found).then(() => true), false);
      failures = isDone ? 0 : failures + 1;
      if (isDone) continue;
      failed.set(listed.id, (failed.get(listed.id) ?? 0) + 1);
      askAgainAt = now() + Math.min(minuteMs * 2 ** (failures - 1), longestPauseMs);
    }
  }

  async function look() {
    await inTurn(settleTabs);
    await nameNew();
  }

  /** Where herdr shows a session, and the name it goes by there; its own where it is in no tab, or in one without a name. @param {string} session */
  async function shownIn(session) {
    const place = placeOf(await herdrView.layout(), { kind: 'session', id: session });
    const isNamed = place !== undefined && !isNumbered(place.tab.label, place.workspace.tabs.indexOf(place.tab));
    return { place, name: isNamed ? place.tab.label.slice(aheadOf(place.tab.label).length) : await nameOf(session) };
  }

  /**
   * Asks for another name than a session goes by, once more if the model tells the same one.
   * @param {SessionInfo} session
   * @param {Story} story
   * @param {string | undefined} shown
   */
  async function askForAnother(session, story, shown) {
    const [where, told] = [await surroundingsOf(session), toldForAnother(story, shown)];
    for (let tries = 0; tries < 2; tries++) {
      const name = await askForName(ask, where, told);
      if (name !== undefined && name !== shown?.toLowerCase()) return name;
    }
    return undefined;
  }

  /**
   * Gives a session another name, and its tab with it, as its user asked: in place of any, one given by hand too.
   * @param {string} asked
   * @returns {Promise<Renamed>}
   */
  async function another(asked) {
    const listed = await sessions.info(asked);
    // the tab is the thread's that a side conversation was asked in
    const session = listed?.side === undefined ? listed : await sessions.info(listed.side);
    const story = session === undefined ? undefined : await storyOf(session.id);
    if (session === undefined || story === undefined || (story.title === undefined && story.prompts.length === 0)) return { ok: false, why: 'Nothing is known yet of what goes on in this session' };
    const before = await shownIn(session.id);
    /** @type {string | undefined} */
    let name;
    try {
      name = await askForAnother(session, story, before.name);
    } catch (error) {
      console.error(`Session ${session.id} could not be given another name`, error);
      return { ok: false, why: onOneLine(error instanceof Error ? error.message : String(error)).slice(0, mostWhyChars) };
    }
    return name === undefined ? { ok: false, why: 'No other name came to mind' } : inTurn(() => putInPlace(session.id, name, before.place?.tab));
  }

  /**
   * @param {string} session
   * @param {string} name
   * @param {HerdrTab | undefined} before - the session's tab as it was when the name was asked for
   * @returns {Promise<Renamed>}
   */
  async function putInPlace(session, name, before) {
    const { place } = await shownIn(session);
    if (place !== undefined && place.tab.id === before?.id && place.tab.label !== before.label) return { ok: false, why: 'The tab was given another name meanwhile' };
    await names.set(session, { name, by: 'viewer' });
    // from here on the tab's name is the viewer's to change
    if (place !== undefined) await tabNames.set(place.tab.id, { name: place.tab.label, session, pane: place.pane.id });
    await settleTabs();
    return { ok: true, name };
  }

  return {
    /** Names what is to be named now. */
    look,
    another,
    /** Looks again and again, so long after each look. @param {number} everyMs */
    start(everyMs) {
      const goOn = async () => {
        await attempt('The names of the sessions cannot be looked after', look, undefined);
        if (!closing.signal.aborted) setTimeout(goOn, everyMs).unref();
      };
      void goOn(); // attempt has told of what failed
    },
    /** The model is asked no more, nor waited for. */
    close: () => closing.abort(),
  };
}

/** Whether somebody works in a session: no program, and not one of Codex's side conversations, which go by their thread's name. @param {SessionInfo} session */
const isWorkedInByHand = ({ kind, side }) => kind === 'interactive' && side === undefined;

/** The state of a session's transcript: another once it was written to. @param {SessionInfo} session */
const stampOf = ({ modifiedAt, size }) => `${modifiedAt}:${size}`;

/** The last part of a path. @param {string} path */
const lastPart = (path) => path.split(/[\\/]/).findLast((part) => part !== '') ?? path;
