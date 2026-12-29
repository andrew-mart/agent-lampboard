import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { composerOver as createComposer } from '../test-support/agents.js';
import { claudeIs, codexes, pressIn, session, toldKey, typeIn } from '../test-support/driven-agents.js';
import { inPane } from '../test-support/session-place.js';
import { meanwhile, rightAfter, simulatedClaude, simulatedCodex, slowToDraw, withoutKey } from '../test-support/simulated-agents.js';

// A draft that somebody left in the terminal's box is not sent along with what the page sends, nor in its way: the agent puts it by
// meanwhile, and it is in the box again after that.

/**
 * @typedef {import('../test-support/driven-agents.js').Composer} Composer
 * @typedef {import('../test-support/simulated-agents.js').SimulatedAgent} SimulatedAgent
 */

const slowly = /** @type {const} */ (['late', 'in parts']);
const lines = (/** @type {number} */ count) => Array.from({ length: count }, (_, at) => `Water bed ${at + 1}`).join('\n');
/** @type {readonly [what: string, start: Parameters<typeof simulatedClaude>[0], whole: string][]} */
const draftsInClaude = [
  ['of one line', { box: 'half a thought' }, 'half a thought'],
  ['with the cursor in it', { box: 'half a ', behind: 'thought' }, 'half a thought'],
  ['of several lines', { box: lines(3) }, lines(3)],
  ['taller than the box', { box: lines(30) }, lines(30)],
  ['taller than the terminal', { box: lines(30), isOnOwnScreen: true }, lines(30)],
  ['with a line longer than the box', { box: `Water\n${'='.repeat(69)}` }, `Water\n${'='.repeat(69)}`],
  ['whose last line fills the box', { box: '='.repeat(48) }, '='.repeat(48)],
  ['in a low terminal', { box: lines(3), rowsOfBox: 2 }, lines(3)],
  ['that is a command for the shell', { box: '!npm test' }, '!npm test'],
  ['that is a command', { box: '/water the beds' }, '/water the beds'],
  ['that begins as the prompt does', { box: 'Rake' }, 'Rake'],
  ['that ends as the prompt does', { box: 'And then: Rake the paths' }, 'And then: Rake the paths'],
  ['in a session with a name', { box: 'half a thought', name: 'garden work' }, 'half a thought'],
];

for (const [what, start, whole] of draftsInClaude) {
  test(`Claude Code: a prompt goes without the draft ${what}, which is in the box again after it`, async () => {
    const [queued, now] = [simulatedClaude(start), simulatedClaude(start)];

    const told = [await claudeIs('busy')(queued).send(session, 'Rake the paths'), await claudeIs('busy')(now).sendNow(session, 'Rake the paths')];

    assert.deepEqual(told.map(({ ok }) => ok), [true, true]);
    assert.deepEqual([queued.queued(), queued.box(), now.box()], [['Rake the paths'], whole, whole]);
  });

  // A look right behind the keys shows the box as it was before them, or after some of them
  for (const drawing of slowly) {
    test(`Claude Code, its screen drawn ${drawing}: a prompt goes without the draft ${what}, which is in the box again after it`, async () => {
      const terminal = simulatedClaude(start);

      const { ok } = await claudeIs('busy')(slowToDraw(terminal, drawing)).send(session, 'Rake the paths');

      assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, ['Rake the paths'], whole]);
    });
  }
}

/** @type {readonly [what: string, start: Parameters<typeof simulatedCodex>[0], whole: string][]} */
const draftsInCodex = [
  ['of one line', { box: 'half a thought' }, 'half a thought'],
  ['with the cursor in it', { box: 'half a ', behind: 'thought' }, 'half a thought'],
  ['of several lines, the cursor in the first', { box: 'Water', behind: ` the beds\n\n${lines(3)}` }, `Water the beds\n\n${lines(3)}`],
  ['taller than the box', { box: lines(30) }, lines(30)],
  ['taller than the box, the cursor in it', { box: lines(3), behind: `\n${lines(30)}` }, `${lines(3)}\n${lines(30)}`],
  ['with an empty line behind it', { box: 'half a thought\n' }, 'half a thought\n'],
  ['with a line longer than the box', { box: `Water\n${'='.repeat(69)}` }, `Water\n${'='.repeat(69)}`],
  ['whose last line fills the box', { box: '='.repeat(37) }, '='.repeat(37)],
  ['that is a command for the shell', { box: '!npm test' }, '!npm test'],
  ['that is a command', { box: '/water the beds' }, '/water the beds'],
  ['with a paste in it', { box: 'see [Pasted Content 3456 chars] there' }, 'see [Pasted Content 3456 chars] there'],
  ['that begins as the prompt does', { box: 'Rake' }, 'Rake'],
  ['that ends as the prompt does', { box: 'And then: Rake the paths' }, 'And then: Rake the paths'],
  ['in vim\'s normal mode', { box: 'half a though', behind: 't', isInNormalMode: true }, 'half a thought'],
];

for (const [codex, codexIs] of codexes) for (const [what, start, whole] of draftsInCodex) {
  test(`${codex}: a prompt goes without the draft ${what}, which is in the box again after it`, async () => {
    const [sent, queued, now] = [simulatedCodex(start), simulatedCodex({ ...start, isAtWork: true }), simulatedCodex({ ...start, isAtWork: true })];

    const told = [await codexIs('idle')(sent).send(session, 'Rake the paths'), await codexIs('busy')(queued).send(session, 'Rake the paths'), await codexIs('busy')(now).sendNow(session, 'Rake the paths')];

    assert.deepEqual(told.map(({ ok }) => ok), [true, true, true]);
    assert.deepEqual([queued.queued(), sent.box(), queued.box(), now.box()], [['Rake the paths'], whole, whole, whole]);
  });

  for (const drawing of slowly) {
    test(`${codex}, its screen drawn ${drawing}: a prompt goes without the draft ${what}, which is in the box again after it`, async () => {
      const [queued, now] = [simulatedCodex({ ...start, isAtWork: true }), simulatedCodex({ ...start, isAtWork: true })];

      const told = [await codexIs('busy')(slowToDraw(queued, drawing)).send(session, 'Rake the paths'), await codexIs('busy')(slowToDraw(now, drawing)).sendNow(session, 'Rake the paths')];

      assert.deepEqual(told.map(({ ok }) => ok), [true, true]);
      assert.deepEqual([queued.queued(), queued.box(), now.queued(), now.box()], [['Rake the paths'], whole, [], whole]);
    });
  }
}

/** Commands that want the box for themselves, and leave nothing in it. @type {readonly [what: string, queue: readonly string[], command: (composer: Composer) => Promise<{ ok: boolean }>][]} */
const commands = [
  ['a side question', [], (composer) => composer.btw(session, 'which word?')],
  ['the queue taken back', ['Mind the mice'], (composer) => composer.takeBackQueue(session)],
  ['what waits in the queue sent now', ['Mind the mice'], (composer) => composer.sendNow(session, '')],
];
// puts: the key that puts a draft by; key: what brings it back, as the page is told, back: pressed there; sends: the key that sends a prompt, the
// last of so many things
const keysOfClaude = { puts: 'ctrl+s', key: 'Ctrl+S', back: ['ctrl+s'], sends: 'enter', things: 3 };
const keysOfCodex = { puts: 'ctrl+c', key: '↑', back: ['up', 'up'], sends: 'tab', things: 4 };
/** Each agent at work. */
const atWork = [
  { agent: 'Claude Code', starts: simulatedClaude, over: claudeIs('busy'), ...keysOfClaude },
  ...codexes.map(([agent, codexIs]) => ({ agent, starts: simulatedCodex, over: codexIs('busy'), ...keysOfCodex })),
];
for (const { agent, starts, over } of atWork) {
  for (const [what, queue, command] of commands) {
    for (const box of ['half a thought', '!npm test']) {
      for (const drawing of /** @type {const} */ (['at once', ...slowly])) {
        test(`${agent}, its screen drawn ${drawing}: ${what} leaves a draft in the box as it was: ${box}`, async () => {
          const terminal = starts({ box, queue });

          const { ok } = await command(over(drawing === 'at once' ? terminal : slowToDraw(terminal, drawing)));

          assert.deepEqual([ok, terminal.box(), terminal.queued()], [true, box, []]);
        });
      }
    }
  }
}

// Its user has a draft in the stash already, where there is room for one, or no key for it: both go as one message, but for a command for
// the shell, behind which the prompt would run
const theirs = 'Mind the mice';
/** @type {readonly (readonly [what: string, agent: SimulatedAgent, over: (agent: SimulatedAgent) => Composer])[]} */
const withoutRoom = [
  ['Claude Code has another in its stash', simulatedClaude({ box: 'Water the beds, ', stash: theirs }), claudeIs('busy')],
  ['Claude Code has no key for its stash', simulatedClaude({ box: 'Water the beds, ' }), (agent) => createComposer({ herdr: agent.run, claudeStashKey: async () => undefined, find: inPane({ agent: 'claude', pane: 'w1:p1', status: 'busy' }) })],
  ['the key for Claude Code\'s stash does something else', withoutKey(simulatedClaude({ box: 'Water the beds, ' }), 'ctrl+s'), claudeIs('busy')],
  ...codexes.map(([codex, codexIs]) => /** @type {const} */ ([`the key that clears the box of ${codex} does something else`, withoutKey(simulatedCodex({ box: 'Water the beds, ' }), 'ctrl+c'), codexIs('busy')])),
];
for (const [what, terminal, over] of withoutRoom) {
  test(`A prompt goes behind the draft where that cannot be put by: ${what}`, async () => {
    const composer = over(terminal);

    const { ok } = await composer.send(session, 'rake the paths');

    // what was in the stash before is not written over
    const left = what.includes('another') ? theirs : '';
    assert.deepEqual([ok, terminal.queued(), terminal.box(), await toldKey(composer)], [true, ['Water the beds, rake the paths'], left, undefined]);
  });
}

const theirWords = 'the sunny bed is dry again and so is the shady one, look at them both and tell me what they want before it is too late for the beans, and for the peas.';
/** Somebody types that, a letter each 140 ms: for some twenty seconds. @param {SimulatedAgent} agent */
async function typeOn(agent) {
  for (const letter of theirWords) {
    await typeIn(agent, letter);
    await delay(140);
  }
}

/** An agent, and when the first key of the viewer's came to it. @param {SimulatedAgent} terminal */
function keyed(terminal) {
  /** @type {number | undefined} */
  let at;
  /** @type {SimulatedAgent['run']} */
  const run = (args) => {
    if (args[1] !== 'read') at ??= Date.now();
    return terminal.run(args);
  };
  return { agent: { ...terminal, run }, keyAt: () => at ?? 0 };
}

// Whether to run a command, asked right after Enter: a key for the draft would answer that
for (const { agent, starts, over, key, back, puts, sends, things } of atWork) {
  test(`${agent}: a draft that cannot go back yet is told of, and goes back after a later command`, async () => {
    // Claude Code brings back others by itself
    const box = '!npm test';
    const terminal = starts({ box });
    const composer = over(meanwhile(terminal, things, () => terminal.asks('rm beds.txt')));

    const { ok } = await composer.send(session, 'Rake the paths');
    const asked = [terminal.answer(), terminal.box(), await toldKey(composer)];
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);
    const answered = await toldKey(composer);
    await composer.send(session, 'Mind the mice');

    assert.deepEqual({ ok, asked, answered }, { ok: true, asked: [undefined, '', key], answered: key });
    assert.deepEqual([terminal.queued(), terminal.box(), await toldKey(composer)], [['Rake the paths', 'Mind the mice'], box, undefined]);
  });

  test(`${agent}: a draft that somebody took back in the terminal is told of no more`, async () => {
    const terminal = starts({ box: '!npm test' });
    const composer = over(meanwhile(terminal, things, () => terminal.asks('rm beds.txt')));
    await composer.send(session, 'Rake the paths');
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);

    await pressIn(terminal, ...back);

    assert.equal(await toldKey(composer), undefined);
  });

  test(`${agent}: somebody typing at a draft is waited for until they rest for two seconds, and what they type stays in it`, async () => {
    const terminal = starts({ box: 'half' });
    const { agent: watched, keyAt } = keyed(terminal);
    // they rest for a moment between two words
    const typing = (async () => {
      for (const words of [' a', ' tho', 'ught']) {
        await delay(1500);
        await typeIn(terminal, words);
      }
      return Date.now();
    })();

    const { ok } = await over(watched).send(session, 'Rake the paths');
    const restedMs = keyAt() - (await typing);

    assert.deepEqual([ok, terminal.queued(), terminal.box(), restedMs >= 2000 && restedMs < 2500], [true, ['Rake the paths'], 'half a thought', true], `rested for ${restedMs} ms`);
  });

  // herdr takes a while for each look, too
  test(`${agent}: somebody who types on and on is waited for twelve seconds and no longer, and the page is told so meanwhile`, async () => {
    const terminal = starts({});
    const { agent: watched, keyAt } = keyed(terminal);
    const composer = over({ ...watched, run: async (args) => delay(60).then(() => watched.run(args)) });
    const isWaiting = async () => {
      const live = await composer.liveState(session);
      return live.state === 'live' && live.waitsForTyping === true;
    };
    const typing = typeOn(terminal);
    await delay(1000);
    const from = Date.now();

    const sending = composer.send(session, 'Rake the paths').then(() => Date.now() - from);
    await delay(3000);
    const told = await isWaiting();
    const tookMs = await sending;
    const toldAfter = await isWaiting();
    await typing;

    const waitedMs = keyAt() - from;
    assert.deepEqual([told, toldAfter, waitedMs >= 12_000 && waitedMs < 12_500, tookMs < 20_000], [true, false, true, true], `waited ${waitedMs} ms, took ${tookMs} ms`);
  });

  // They sent it, and nothing is left to wait for
  test(`${agent}: a draft that is sent in the terminal while the page waits for a rest is waited for no longer`, async () => {
    const terminal = starts({ box: 'half a thought' });
    const from = Date.now();
    const sending = delay(500).then(() => pressIn(terminal, sends));

    const { ok } = await over(terminal).send(session, 'Rake the paths');
    await sending;

    assert.deepEqual([ok, terminal.queued(), terminal.box(), Date.now() - from < 1500], [true, ['half a thought', 'Rake the paths'], '', true]);
  });

  // Nobody tells them from the prompt
  test(`${agent}: words typed into the box that a draft has just left go along with the prompt, and the draft is as it was`, async () => {
    const terminal = starts({ box: 'half a thought' });

    const { ok } = await over(rightAfter(terminal, puts, () => typeIn(terminal, 'and '))).send(session, 'Rake the paths');

    assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, ['and Rake the paths'], 'half a thought']);
  });

  // Its box has no room for the beginning of such a prompt, and shows where it ends
  test(`${agent}: a prompt taller than its box goes without the draft, too`, async () => {
    const terminal = starts({ box: 'half a thought' });

    const { ok } = await over(terminal).send(session, lines(30));

    assert.deepEqual([ok, terminal.queued(), terminal.box()], [true, [lines(30)], 'half a thought']);
  });

  test(`${agent}: a draft that stood in the box at the page's last look already is put by at once`, async () => {
    const terminal = starts({ box: 'half a thought' });
    const { agent: watched, keyAt } = keyed(terminal);
    const composer = over(watched);
    await composer.liveState(session);
    await delay(5000);
    const sentAt = Date.now();

    await composer.send(session, 'Rake the paths');

    assert.deepEqual([keyAt() - sentAt, terminal.queued(), terminal.box()], [0, ['Rake the paths'], 'half a thought']);
  });
}
