import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterLook } from '../public/model/after-look.js';

/**
 * @typedef {import('../public/model/after-look.js').Shown} Shown
 * @typedef {Partial<import('../public/model/herdr.js').HerdrPane>} Pane
 * @typedef {Readonly<Record<string, Pane>>} Panes — by their ids
 */

/**
 * What herdr shows: a tab for each of these panes, Claude Code at rest in it unless told; lamps: its tab's.
 * @param {Panes} panes
 * @returns {import('../public/model/herdr.js').HerdrLayout}
 */
const herdr = (panes) => {
  const tabs = Object.entries(panes).map(([id, { lamps, ...pane }], at) => ({
    id: `t${at + 1}`,
    number: at + 1,
    label: id,
    status: pane.status ?? 'idle',
    ...(lamps && { lamps }),
    panes: [{ id, agent: 'claude', status: /** @type {const} */ ('idle'), title: undefined, session: undefined, size: undefined, activity: 1, ...pane }],
  }));
  return { herdr: true, workspaces: [{ id: 'w1', number: 1, label: 'shop', status: 'idle', activeTab: undefined, tabs }] };
};
/** herdr does not answer the viewer, or has not been heard from yet. */
const noHerdr = { herdr: false, workspaces: [] };

/** @type {readonly { agent: string, before?: Pane, now: Pane, isOver: boolean }[]} */
const turns = [
  { agent: 'at work, and done', before: { status: 'working' }, now: { status: 'done' }, isOver: true },
  { agent: 'at work, and at rest, its pane in view in herdr', before: { status: 'working' }, now: { status: 'idle' }, isOver: true },
  { agent: 'waiting for its user, and done', before: { status: 'blocked' }, now: { status: 'done' }, isOver: true },
  { agent: 'done, and done again', before: { status: 'done', activity: 4 }, now: { status: 'done', activity: 6 }, isOver: true },
  { agent: "done, and done again with herdr's count as it was", before: { status: 'done', completedAt: 100 }, now: { status: 'done', completedAt: 200 }, isOver: true },
  { agent: 'done as it was', before: { status: 'done' }, now: { status: 'done' }, isOver: false },
  { agent: 'at work as it was', before: { status: 'working' }, now: { status: 'working' }, isOver: false },
  { agent: 'done, and at work', before: { status: 'done' }, now: { status: 'working' }, isOver: false },
  { agent: 'done, and at rest: its answer was seen in herdr', before: { status: 'done' }, now: { status: 'idle' }, isOver: false },
  { agent: 'done, not there before', now: { status: 'done' }, isOver: false },
  { agent: 'done in a tab with its lamps off', before: { status: 'working' }, now: { status: 'done', lamps: 'off' }, isOver: false },
  { agent: 'done in a tab with its lamps on again', before: { status: 'working', lamps: 'off' }, now: { status: 'done' }, isOver: true },
  { agent: 'that is none, a program in a shell, over', before: { agent: undefined, status: 'working' }, now: { agent: undefined, status: 'idle' }, isOver: false },
];
for (const { agent, before, now, isOver } of turns) {
  test(`An agent ${agent}: ${isOver ? 'its turn is over' : 'no turn is over'}`, () => {
    const layouts = { before: { layout: herdr(before === undefined ? {} : { p1: before }) }, now: { layout: herdr({ p1: now }), sessions: [], shown: undefined } };

    assert.equal(afterLook(layouts.before, layouts.now).hasFinished, isOver);
  });
}

/** @type {Shown} */
const session = { kind: 'session', id: 's1', agent: 'claude' };
/** @type {(ran?: string) => Shown} — ran: the session that ran in it as it was opened */
const terminal = (ran) => ({ kind: 'pane', id: 'p1', session: ran });
const shell = { agent: undefined, status: /** @type {const} */ ('unknown') };

/** @type {readonly { what: string, shown: Shown | undefined, before: Panes | undefined, now: Panes | undefined, goTo?: string }[]} */
const goings = [
  { what: 'A session gives way to the one its tab goes on with', shown: session, before: { p1: { session: 's1' } }, now: { p1: { session: 's2' } }, goTo: 's2' },
  { what: 'A session stays while it runs in its tab', shown: session, before: { p1: { session: 's1' } }, now: { p1: { session: 's1' }, p2: { session: 's2' } } },
  { what: 'A session stays that goes on in another tab', shown: session, before: { p1: { session: 's1' } }, now: { p1: { session: 's2' }, p2: { session: 's1' } } },
  { what: 'A session stays whose tab is closed', shown: session, before: { p1: { session: 's1' }, p2: {} }, now: { p2: { session: 's2' } } },
  { what: 'A session stays whose agent has quit', shown: session, before: { p1: { session: 's1' } }, now: { p1: shell } },
  { what: 'A session stays that ran in no tab', shown: session, before: { p1: shell }, now: { p1: { session: 's2' } } },
  { what: 'A session stays as another one gives way in its tab', shown: session, before: { p1: { session: 's1' }, p2: { session: 's2' } }, now: { p1: { session: 's1' }, p2: { session: 's3' } } },
  { what: 'A terminal gives way to the session that starts in it', shown: terminal(), before: { p1: shell }, now: { p1: { session: 's1' } }, goTo: 's1' },
  { what: 'A terminal opened before herdr was heard from gives way to the session that runs in it', shown: terminal(), before: undefined, now: { p1: { session: 's1' } }, goTo: 's1' },
  { what: 'A terminal opened as a session ran in it stays', shown: terminal('s1'), before: { p1: { session: 's1' } }, now: { p1: { session: 's1', status: 'working' } } },
  { what: 'A terminal opened as a session ran in it stays, herdr back after it was gone', shown: terminal('s1'), before: undefined, now: { p1: { session: 's1' } } },
  { what: 'A terminal opened as a session ran in it gives way to the next one there', shown: terminal('s1'), before: { p1: { session: 's1' } }, now: { p1: { session: 's2' } }, goTo: 's2' },
  { what: 'A terminal gives way to the session that ran in it as it was opened, once that has quit and goes on', shown: terminal('s1'), before: { p1: shell }, now: { p1: { session: 's1' } }, goTo: 's1' },
  { what: 'A terminal stays as a session starts in another', shown: terminal(), before: { p1: shell, p2: shell }, now: { p1: shell, p2: { session: 's1' } } },
  { what: 'A terminal stays whose tab is closed', shown: terminal(), before: { p1: shell }, now: {} },
  { what: 'What stands on the page stays as herdr is gone', shown: terminal(), before: { p1: { session: 's1' } }, now: undefined },
  { what: 'With nothing on the page it goes nowhere', shown: undefined, before: { p1: shell }, now: { p1: { session: 's1' } } },
];
for (const { what, shown, before, now, goTo } of goings) {
  test(what, () => {
    const layouts = { before: before === undefined ? noHerdr : herdr(before), now: now === undefined ? noHerdr : herdr(now) };

    assert.equal(afterLook({ layout: layouts.before }, { layout: layouts.now, sessions: [], shown }).goTo, goTo);
  });
}

/** @type {(agent: import('../public/model/composer.js').Agent) => Shown} */
const openedAs = (agent) => ({ kind: 'session', id: 's1', agent });
/** @type {(agent: import('../public/model/composer.js').Agent) => Panes} */
const runsIn = (agent) => ({ p1: { agent, session: 's1' } });

/** @type {readonly { what: string, shown: Shown, listed?: import('../public/model/composer.js').Agent, now: Panes, isOfAnotherAgent: boolean }[]} */
const taken = [
  { what: "A session taken for Claude Code's that runs in Codex", shown: openedAs('claude'), now: runsIn('codex'), isOfAnotherAgent: true },
  { what: "A session taken for Claude Code's that runs in agy", shown: openedAs('claude'), now: runsIn('agy'), isOfAnotherAgent: true },
  { what: "A session taken for Claude Code's that the list tells is Codex's", shown: openedAs('claude'), listed: 'codex', now: {}, isOfAnotherAgent: true },
  { what: "A session of Claude Code's that runs in it", shown: openedAs('claude'), listed: 'claude', now: runsIn('claude'), isOfAnotherAgent: false },
  { what: "A session the list tells is Claude Code's, whatever herdr takes its pane for", shown: openedAs('claude'), listed: 'claude', now: runsIn('codex'), isOfAnotherAgent: false },
  { what: "A session of Codex's, not listed yet, whose tab is closed", shown: openedAs('codex'), now: {}, isOfAnotherAgent: false },
  { what: 'A session nobody has told of', shown: openedAs('claude'), now: { p1: shell }, isOfAnotherAgent: false },
  { what: 'A terminal with Codex in it', shown: terminal('s1'), listed: 'codex', now: runsIn('codex'), isOfAnotherAgent: false },
];
for (const { what, shown, listed, now, isOfAnotherAgent } of taken) {
  test(`${what} ${isOfAnotherAgent ? "is another's than it was opened as" : 'stands as it was opened'}`, () => {
    const sessions = listed === undefined ? [] : [{ id: 's0', agent: /** @type {const} */ ('agy') }, { id: 's1', agent: listed }];

    assert.equal(afterLook({ layout: noHerdr }, { layout: herdr(now), sessions, shown }).isOfAnotherAgent, isOfAnotherAgent);
  });
}
