import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { appendFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { agyHome, agyTranscript } from '../test-support/agy-home.js';
import { tempDir } from '../test-support/temp-dir.js';
import { transcriptsAt } from '../test-support/transcripts.js';
import { createAgyConversations } from '../server/agy-conversations.js';
import { createSessionIndex } from '../server/sessions.js';
import { placeAt } from '../server/tail.js';
import { createTranscripts } from '../server/transcripts.js';

const at = '2026-10-09T07:02:11.686Z';
const claudeId = '11111111-1111-4111-8111-111111111111';
const codexId = '22222222-2222-4222-8222-222222222222';
const agyId = '9342f993-b892-4839-845d-ce2d261b092e';
const otherId = '44444444-4444-4444-8444-444444444444';

/** @param {readonly unknown[]} records - as an agent writes them, a line each */
const lines = (records) => records.map((record) => `${JSON.stringify(record)}\n`).join('');
/** @param {string} uuid @param {string} text @param {string} [parentUuid] */
const prompt = (uuid, text, parentUuid) => ({ type: 'user', uuid, parentUuid, timestamp: at, cwd: '/srv/shop', message: { role: 'user', content: text } });
/** @param {string} uuid @param {string} text @param {string} [parentUuid] */
const answer = (uuid, text, parentUuid) => ({ type: 'assistant', uuid, parentUuid, timestamp: at, message: { role: 'assistant', model: 'm', content: [{ type: 'text', text }] } });

/**
 * A step as agy writes it down.
 * @param {number} index @param {string} type @param {Record<string, unknown>} fields
 * @param {number} [minute] When it was done, past six o'clock.
 */
const agyStep = (index, type, fields, minute = 35) => ({ step_index: index, type, status: 'DONE', created_at: `2026-11-10T06:${minute}:01Z`, ...fields });

/**
 * A computer that three agents work on. It is empty but for what the test writes there.
 * @typedef {object} ComputerOptions
 * @property {string} [agy] agy's home.
 * @property {number} [maxRead] How many transcripts stay in memory.
 * @property {readonly import('../server/sessions.js').StartedSession[]} [started] The sessions that are open.
 * @property {() => Promise<void>} [meanwhile] What goes on while the open sessions are looked up.
 * @property {Readonly<Record<string, string>>} [forks] The parents of the forks that run, by the forks' ids.
 * @property {import('../server/agy-live.js').AgyRewind} [agyRewind] What agy's logs tell of its conversation.
 */

/** @param {ComputerOptions} [options] */
async function computer({ agy = tempDir('ccw-agy-'), maxRead = 4, started = [], meanwhile = async () => undefined, forks = {}, agyRewind } = {}) {
  const [projects, codexRoot] = [tempDir('ccw-projects-'), tempDir('ccw-codex-')];
  const codexDay = join(codexRoot, '2026', '10', '09');
  await mkdir(codexDay, { recursive: true });
  for (const project of ['shop', 'shop-new']) await mkdir(join(projects, project));
  const listStarted = async () => {
    await meanwhile();
    return started;
  };
  const index = createSessionIndex(projects, { summaryBudgetMs: 1000, missRetryMs: 0, codexRoot, agy: createAgyConversations(agy), started: listStarted });
  return {
    transcripts: createTranscripts({ index, forkedFrom: async (id) => forks[id], agyRewound: async (id) => (id === agyId ? agyRewind : undefined), maxRead }),
    /** @param {string} id @param {string} [project] */
    claudeFile: (id, project = 'shop') => join(projects, project, `${id}.jsonl`),
    /** @param {string} id */
    codexFile: (id) => join(codexDay, `rollout-2026-10-09T07-02-11-${id}.jsonl`),
  };
}

/** @param {import('../server/transcripts.js').Conversation | undefined} conversation */
const uuidsOf = (conversation) => conversation?.entries.map((entry) => entry.link.uuid);

// A session is asked for by its id alone. It has no transcript before its first message. Its transcript moves to another
// project's folder with /cd, and goes on there
test('read_Should_LookTheTranscriptUpAnew_AsItComesAndMoves', async () => {
  const { transcripts, claudeFile } = await computer();
  const session = transcripts.of(claudeId);

  const before = await session.read();
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop')]));
  const written = uuidsOf(await session.read());
  await rename(claudeFile(claudeId), claudeFile(claudeId, 'shop-new'));
  await appendFile(claudeFile(claudeId, 'shop-new'), lines([answer('a1', 'It is fine.')]));

  assert.deepEqual([before, written, uuidsOf(await session.read())], [undefined, ['u1'], ['u1', 'a1']]);
});

// A subagent's transcript is read as a session's is. All its entries are of a side chain, and they are shown all the same
test('ofSubagent_Should_AnswerForTheSubagentsOwnTranscript', async () => {
  const { transcripts, claudeFile } = await computer();
  const folder = join(claudeFile(claudeId).replace(/[.]jsonl$/, ''), 'subagents');
  await mkdir(folder, { recursive: true });
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop')]));
  const asked = { ...prompt('s1', 'Look at the screenshot'), isSidechain: true };
  const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from('a picture').toString('base64') } };
  const seen = { type: 'user', uuid: 's2', isSidechain: true, timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [picture] }] } };
  await writeFile(join(folder, 'agent-a1.jsonl'), lines([asked, seen]));
  const subagent = transcripts.ofSubagent(claudeId, 'a1');
  const place = { at: Buffer.byteLength(lines([asked])), n: 0 };

  const conversation = await subagent.read();
  const image = await subagent.imageAt(place);

  assert.deepEqual(
    { shown: conversation?.entries.map(({ slim }) => slim?.uuid), whole: (await subagent.entryAt(place.at))?.uuid, inside: await subagent.entryAt(place.at + 1), image: image.ok && image.bytes.toString() },
    { shown: ['s1', 's2'], whole: 's2', inside: undefined, image: 'a picture' },
  );
  assert.deepEqual([await transcripts.ofSubagent(claudeId, 'a2').read(), await transcripts.ofSubagent(claudeId, 'x/../agent-a1').read()], [undefined, undefined]);
});

// A page may ask for one line of agy's alone. It gets the record that the line gave when it was read in turn: a tool's output
// answers the call that was made in a line before it
test('entryAt_Should_ReadAgysLineAsItWasReadInTurn', async () => {
  const home = await agyHome({ conversations: [{ id: agyId, request: 'List the tests' }], typedIn: [] });
  const steps = [
    agyStep(1, 'PLANNER_RESPONSE', { tool_calls: [{ name: 'read_file', args: { Path: 'D:/shop/a.js' } }, { name: 'run_command', args: { CommandLine: 'npm test' } }] }),
    agyStep(2, 'GENERIC', { content: 'const a = 1;' }),
    agyStep(3, 'GENERIC', { content: '12 tests — ✓' }),
  ];
  const request = (await fs.stat(agyTranscript(home, agyId))).size;
  await appendFile(agyTranscript(home, agyId), lines(steps));
  const { transcripts } = await computer({ agy: home });
  const contentAt = async (/** @type {number} */ place) => {
    const entry = await transcripts.of(agyId).entryAt(place);
    return entry === undefined ? undefined : Reflect.get(Object(entry.message), 'content');
  };
  const last = request + Buffer.byteLength(lines(steps.slice(0, 2)));

  assert.deepEqual([await contentAt(last), await contentAt(0), await contentAt(last + 1)], [[{ type: 'tool_result', tool_use_id: 'agy-1-1', content: '12 tests — ✓' }], 'List the tests', undefined]);
});

// Each prompt that is written down after a mark is told once, as the agent took it. A prompt whose line is still being written
// is told at the next look. Codex's prompts are not looked at
test('promptsSince_Should_TellEachPromptOnce_ALineStillBeingWrittenNextTime', async () => {
  const { transcripts, claudeFile, codexFile } = await computer();
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop')]));
  await writeFile(codexFile(codexId), lines([{ timestamp: at, type: 'session_meta', payload: { id: codexId, cwd: '/srv/shop' } }]));
  const session = transcripts.of(claudeId);
  const pictured = { ...prompt('u3', ''), message: { role: 'user', content: [{ type: 'text', text: 'And this?' }, { type: 'image', source: {} }] } };
  const output = { ...prompt('r1', ''), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }] } };
  // an answer that repeats the prompt is no prompt
  const written = lines([output, prompt('u2', 'Fix the tax'), answer('a2', 'Fix the'), pictured]);

  const mark = await session.end();
  assert.ok(mark);
  const nothingYet = await session.promptsSince(mark);
  await appendFile(claudeFile(claudeId), written.slice(0, -10));
  const first = await session.promptsSince(nothingYet.mark);
  await appendFile(claudeFile(claudeId), written.slice(-10));
  const next = await session.promptsSince(first.mark);
  const after = await session.promptsSince(next.mark);

  assert.deepEqual([nothingYet, first, next, after].map(({ prompts }) => prompts), [[], ['Fix the tax'], ['And this?'], []]);
  assert.equal(await transcripts.of(codexId).end(), undefined);
});

// A transcript may be moved away after it was found and before it is opened. A prompt on its way to the agent is not held up
// by that: it goes out, and is not watched. A page that follows the session finds nothing until it looks again
test('transcript_Should_TellNothing_When_ItIsGoneAsItIsOpened', async () => {
  const session = transcriptsAt(async () => join(tempDir('ccw-gone-'), 'gone.jsonl')).of(claudeId);
  const mark = { place: placeAt(0), since: undefined };

  assert.deepEqual({ end: await session.end(), followed: await session.follow().read(), since: await session.promptsSince(mark) }, { end: undefined, followed: undefined, since: { prompts: [], mark } });
});

// Claude Code's transcript keeps what was rewound, and the next prompt tells of the rewind: the note stands between the two.
// Codex goes on in a file of its own, which is read in the place of what was rewound, so nothing is noted
test('noteRewind_Should_HoldTillTheNextPrompt_WhereTheTranscriptKeepsTheBranch', async () => {
  const { transcripts, claudeFile, codexFile } = await computer();
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop'), answer('a1', 'It is fine.', 'u1'), prompt('u2', 'Fix the tax', 'a1')]));
  await writeFile(codexFile(codexId), lines([
    { timestamp: at, ordinal: 0, type: 'session_meta', payload: { id: codexId, cwd: '/srv/shop' } },
    { timestamp: at, ordinal: 1, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Check the shop' }] } },
  ]));
  const [claude, codex] = [transcripts.of(claudeId), transcripts.of(codexId)];

  await claude.noteRewind({ rewoundFrom: 'u2', lastPrompt: 'u2' });
  await codex.noteRewind({ rewoundFrom: 'codex-1', lastPrompt: 'codex-1' });
  const rewound = [(await claude.read())?.rewoundFrom, (await codex.read())?.rewoundFrom];
  await appendFile(claudeFile(claudeId), lines([prompt('u3', 'Fix the total', 'a1')]));

  assert.deepEqual([rewound, (await claude.read())?.rewoundFrom], [['u2', undefined], undefined]);
});

// Claude Code holds a rewind in memory alone. When the session is closed, or opened anew, only the transcript is left, with
// the messages in it. The rewind still holds in a terminal that has the session open since then: a look may miss its record
// while that is being written, or find the session in a second terminal
test('noteRewind_Should_HoldWhileTheSessionIsOpenSinceTheSameTime', async () => {
  const open = { id: claudeId, cwd: '/srv/shop', startedAt: 1000, agent: /** @type {const} */ ('claude') };
  /** @type {import('../server/sessions.js').StartedSession[]} */
  const started = [];
  const { transcripts, claudeFile } = await computer({ started });
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop'), answer('a1', 'It is fine.', 'u1'), prompt('u2', 'Fix the tax', 'a1')]));
  const session = transcripts.of(claudeId);
  /** @param {readonly import('../server/sessions.js').StartedSession[]} now The sessions that are told as open. */
  const rewoundFrom = async (now) => {
    started.splice(0, started.length, ...now);
    return (await session.read())?.rewoundFrom;
  };

  started.push(open);
  await session.noteRewind({ rewoundFrom: 'u2', lastPrompt: 'u2' });

  assert.deepEqual(
    [await rewoundFrom([open]), await rewoundFrom([]), await rewoundFrom([open]), await rewoundFrom([{ ...open, startedAt: 2000 }]), await rewoundFrom([open])],
    ['u2', undefined, 'u2', undefined, 'u2'],
  );
});

// /resume with the id of the session that is open reads the transcript again, and the rewound messages are back. The registry
// tells nothing of it: the process and the session are the same. Claude Code writes down the entry that it goes on from, and
// this is one of those that the rewind took away. Such an entry named before the rewind tells nothing
test('noteRewind_Should_End_When_ClaudeCodeGoesOnFromWhatWasRewound', async () => {
  const { transcripts, claudeFile } = await computer();
  const goesOnFrom = (/** @type {string} */ leafUuid) => ({ type: 'last-prompt', lastPrompt: 'Check the shop', leafUuid, sessionId: claudeId });
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop'), answer('a1', 'It is fine.', 'u1'), prompt('u2', 'Fix the tax', 'a1'), answer('a2', 'Fixed.', 'u2'), goesOnFrom('a2')]));
  const session = transcripts.of(claudeId);
  const rewoundFrom = async () => (await session.read())?.rewoundFrom;

  await session.noteRewind({ rewoundFrom: 'u2', lastPrompt: 'u2' });
  const rewound = await rewoundFrom();
  await appendFile(claudeFile(claudeId), lines([goesOnFrom('a1')]));
  const still = await rewoundFrom();
  await appendFile(claudeFile(claudeId), lines([goesOnFrom('a2')]));

  assert.deepEqual([rewound, still, await rewoundFrom()], ['u2', 'u2', undefined]);
});

// A transcript may be short for a moment, as it is copied over with the messages it had. The prompt that the rewind was made after
// is not in it then, and that tells nothing of the rewind: Claude Code has the session open all the while
test('noteRewind_Should_Hold_WhileTheTranscriptIsCopiedOver', async () => {
  const { transcripts, claudeFile } = await computer();
  const kept = [prompt('u1', 'Check the shop'), answer('a1', 'It is fine.', 'u1')];
  const whole = lines([...kept, prompt('u2', 'Fix the tax', 'a1'), answer('a2', 'Fixed.', 'u2')]);
  await writeFile(claudeFile(claudeId), whole);
  const session = transcripts.of(claudeId);
  await session.noteRewind({ rewoundFrom: 'u2', lastPrompt: 'u2' });

  await writeFile(claudeFile(claudeId), lines(kept));
  const short = await session.read();
  await writeFile(claudeFile(claudeId), whole);

  assert.deepEqual(
    [uuidsOf(short), short?.rewoundFrom, (await session.read())?.rewoundFrom, await session.lastAnswer()],
    [['u1', 'a1'], undefined, 'u2', 'It is fine.'],
  );
});

// A session may be rewound again while a page's look finds out that the first rewind is over. The second one is another rewind,
// and it stands
test('noteRewind_Should_Hold_When_TheOneBeforeIsFoundOverMeanwhile', async () => {
  /** @type {() => Promise<void>} */
  let rewindAgain = async () => undefined;
  const { transcripts, claudeFile } = await computer({ meanwhile: () => rewindAgain() });
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop'), answer('a1', 'It is fine.', 'u1'), prompt('u2', 'Fix the tax', 'a1')]));
  const session = transcripts.of(claudeId);
  await session.noteRewind({ rewoundFrom: 'u2', lastPrompt: 'u2' });
  await appendFile(claudeFile(claudeId), lines([prompt('u3', 'Fix the total', 'a1')]));

  rewindAgain = async () => {
    rewindAgain = async () => undefined;
    return session.noteRewind({ rewoundFrom: 'u3', lastPrompt: 'u3' });
  };
  await session.read();

  assert.equal((await session.read())?.rewoundFrom, 'u3');
});

// Before its first message a fork shows its parent's transcript, but the last answer there is not the fork's
test('fork_Should_LeaveItsParentsTranscript_OnceItHasItsOwn', async () => {
  const { transcripts, claudeFile } = await computer({ forks: { [otherId]: claudeId } });
  const kept = [prompt('u1', 'Check the shop'), answer('a1', 'It is fine.', 'u1')];
  await writeFile(claudeFile(claudeId), lines([...kept, prompt('u2', 'Fix the tax', 'a1'), answer('a2', 'Fixed.', 'u2')]));
  const fork = transcripts.of(otherId);
  const told = async () => ({ rewoundFrom: (await fork.read())?.rewoundFrom, lastAnswer: await fork.lastAnswer() });

  await fork.noteRewind({ rewoundFrom: 'u2', lastPrompt: 'u2' });
  const inParents = await told();
  await writeFile(claudeFile(otherId), lines(kept));

  assert.deepEqual([inParents, await told()], [{ rewoundFrom: 'u2', lastAnswer: undefined }, { rewoundFrom: undefined, lastAnswer: 'It is fine.' }]);
});

// When a fork is rewound before its first message, Claude Code writes the fork's own transcript, which holds only what comes
// before the rewind. It may be found before the rewind is noted, or after. It has nothing to hide, so the note ends, and the
// last answer is read from the transcript's end again
for (const isFoundFirst of [true, false]) {
  test(`noteRewind_Should_End_InATranscriptWithoutThePromptItWasMadeAfter (found ${isFoundFirst ? 'before' : 'after'} it is noted)`, async () => {
    const { transcripts, claudeFile } = await computer({ forks: { [otherId]: claudeId }, maxRead: 1 });
    const kept = [prompt('u1', 'Check the shop'), answer('a1', 'It is fine.', 'u1')];
    await writeFile(claudeFile(claudeId), lines([...kept, prompt('u2', 'Fix the tax', 'a1')]));
    const fork = transcripts.of(otherId);

    if (isFoundFirst) await writeFile(claudeFile(otherId), lines(kept));
    await fork.noteRewind({ rewoundFrom: 'u2', lastPrompt: 'u2' });
    if (!isFoundFirst) await writeFile(claudeFile(otherId), lines(kept));
    const rewoundFrom = (await fork.read())?.rewoundFrom;
    const open = await transcripts.of(claudeId).read();
    const lastAnswer = await fork.lastAnswer();

    assert.deepEqual({ rewoundFrom, lastAnswer, open: (await transcripts.of(claudeId).read())?.generation }, { rewoundFrom: undefined, lastAnswer: 'It is fine.', open: open?.generation });
  });
}

// The last answer of a session is found near its transcript's end, whichever agent's it is and however long an output follows
// it. If the user has written since and got no answer yet, there is none
test('lastAnswer_Should_TellWhatTheAgentSaidLast_UnlessItsUserWroteSince', async () => {
  const { transcripts, claudeFile, codexFile } = await computer();
  const output = { type: 'user', uuid: 'out', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x'.repeat(200_000) }] } };
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop'), answer('a1', 'Looking.'), answer('a2', 'Shall I fix it?'), output]));
  await writeFile(codexFile(codexId), lines([
    { timestamp: at, type: 'session_meta', payload: { id: codexId, cwd: '/srv/shop', originator: 'codex_cli_rs' } },
    { timestamp: at, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Check the shop' }] } },
    { timestamp: at, type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The shop is fine.' }] } },
  ]));
  const lastAnswer = (/** @type {string} */ id) => transcripts.of(id).lastAnswer();

  const answers = [await lastAnswer(claudeId), await lastAnswer(codexId), await lastAnswer('33333333-3333-4333-8333-333333333333')];
  await appendFile(claudeFile(claudeId), lines([prompt('u2', 'Yes')]));

  assert.deepEqual([...answers, await lastAnswer(claudeId)], ['Shall I fix it?', 'The shop is fine.', undefined, undefined]);
});

// The tabs' summary asks for the last answer of every open session. It is at the end of the transcript, so the transcripts are
// not read whole for it, and those that pages have open stay in memory. The same goes for a conversation that agy rewound once
// and that has gone on since: what was written after the rewind goes on from where agy went back to
test('lastAnswer_Should_NotReadTheTranscriptWhole', async () => {
  const home = await agyHome({ conversations: [{ id: agyId, request: 'List the tests' }], typedIn: [] });
  const { transcripts, claudeFile } = await computer({ agy: home, maxRead: 1, agyRewind: { step: 1, at: Date.parse('2026-11-10T06:40:00Z') } });
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop')]));
  await writeFile(claudeFile(otherId), lines([prompt('o1', 'Another'), answer('o2', 'Done.')]));
  const ask = { content: '<USER_REQUEST>And run them</USER_REQUEST>' };
  await appendFile(agyTranscript(home, agyId), lines([agyStep(1, 'PLANNER_RESPONSE', { content: 'Twelve.' }, 36), agyStep(2, 'USER_INPUT', ask, 37), agyStep(3, 'PLANNER_RESPONSE', { content: 'They fail.' }, 38)]));

  const rewound = await transcripts.of(agyId).lastAnswer();
  await appendFile(agyTranscript(home, agyId), lines([agyStep(2, 'USER_INPUT', ask, 41), agyStep(3, 'PLANNER_RESPONSE', { content: 'They pass.' }, 42)]));
  const open = await transcripts.of(claudeId).read();
  const goneOn = [await transcripts.of(agyId).lastAnswer(), await transcripts.of(otherId).lastAnswer()];

  assert.deepEqual({ rewound, goneOn }, { rewound: 'Twelve.', goneOn: ['They pass.', 'Done.'] });
  assert.equal((await transcripts.of(claudeId).read())?.generation, open?.generation);
});

// A subagent's report may come after agy rewound the conversation, before any prompt. The words before it are still those that
// the rewind took away
test('lastAnswer_Should_LeaveOutWhatAgyRewound_When_OnlyAReportCameSince', async () => {
  const home = await agyHome({ conversations: [{ id: agyId, request: 'List the tests' }], typedIn: [] });
  const { transcripts } = await computer({ agy: home, agyRewind: { step: 1, at: Date.parse('2026-11-10T06:40:00Z') } });
  await appendFile(agyTranscript(home, agyId), lines([
    agyStep(1, 'PLANNER_RESPONSE', { content: 'Twelve.' }, 36),
    agyStep(2, 'USER_INPUT', { content: '<USER_REQUEST>And run them</USER_REQUEST>' }, 37),
    agyStep(3, 'PLANNER_RESPONSE', { content: 'They fail.' }, 38),
    agyStep(2, 'SYSTEM_MESSAGE', { content: '<SYSTEM_MESSAGE>\n[Message] sender=5f0c2b7e-1111-4222-8333-944455556666 priority=normal content=Read.\n</SYSTEM_MESSAGE>' }, 41),
  ]));

  assert.equal(await transcripts.of(agyId).lastAnswer(), 'Twelve.');
});

// A page follows a session whose transcript moves with /cd. The file it moved to stays in memory from then on, and the one it
// left does not
test('follow_Should_KeepTheFileTheTranscriptIsInNow', async () => {
  const folder = tempDir('ccw-follow-');
  const [first, moved, other] = ['first', 'moved', 'other'].map((name) => join(folder, `${name}.jsonl`));
  const paths = new Map([['session', first], ['first', first], ['other', other]]);
  for (const path of [first, moved, other]) await writeFile(String(path), lines([prompt('u1', 'Check the shop')]));
  const transcripts = transcriptsAt(async (id) => paths.get(id), { maxRead: 1 });
  const following = transcripts.of('session').follow();
  /** Whether what is read stays in memory while another transcript is read. @param {() => Promise<import('../server/transcripts.js').Conversation | undefined>} read */
  const stays = async (read) => {
    const before = await read();
    await transcripts.of('other').read();
    return (await read())?.generation === before?.generation;
  };

  await following.read();
  paths.set('session', moved);

  assert.deepEqual({ moved: await stays(following.read), left: await stays(() => transcripts.of('first').read()) }, { moved: true, left: false });
});

/** Collects garbage now, as Node does with --expose-gc. */
function collectGarbage() {
  setFlagsFromString('--expose-gc');
  runInNewContext('gc')();
}

// The tasks of every session that the lamps ever looked at are remembered. A task's note is cut out of the message that told
// its end, and that message holds the subagent's whole report: the note must not keep it in memory
test('tasks_Should_KeepNoReportInMemory', async () => {
  const { transcripts, claudeFile } = await computer({ maxRead: 1 });
  const report = 'The routes are in server/app.js. '.repeat(30_000);
  const records = Array.from({ length: 30 }, (_, n) => [
    { type: 'assistant', uuid: `c${n}`, timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${n}`, name: 'Agent', input: { description: 'Find the routes' } }] } },
    { type: 'user', uuid: `n${n}`, timestamp: at, message: { role: 'user', content: `<task-notification>\n<tool-use-id>t${n}</tool-use-id>\n<status>completed</status>\n<summary>Agent "Find the routes" completed</summary>\n<result>${report}</result>\n</task-notification>` } },
  ]);
  await writeFile(claudeFile(claudeId), lines(records.flat()));
  await writeFile(claudeFile(otherId), lines([prompt('o1', 'Another')]));
  collectGarbage();
  const before = process.memoryUsage().heapUsed;

  const tasks = await transcripts.of(claudeId).tasks();
  await transcripts.of(otherId).read();
  collectGarbage();
  const kept = process.memoryUsage().heapUsed - before;

  assert.deepEqual([tasks.length, tasks[0]?.note], [30, 'Agent "Find the routes" completed']);
  assert.ok(kept < 5_000_000, `the reports are 30 MB, and ${Math.round(kept / 1e6)} MB stayed`);
});

// The lamps ask for the tasks of every session at rest every few seconds, and there may be more sessions than stay in memory.
// A transcript that stands as it was is not opened for that again
test('tasks_Should_NotOpenATranscriptAgain_WhileItStandsAsItWas', async (t) => {
  const { transcripts, claudeFile } = await computer({ maxRead: 1 });
  const call = { type: 'assistant', uuid: 'a1', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'Find the routes' } }] } };
  await writeFile(claudeFile(claudeId), lines([prompt('u1', 'Check the shop'), call]));
  await writeFile(claudeFile(otherId), lines([prompt('o1', 'Another')]));
  const states = async () => (await transcripts.of(claudeId).tasks()).map(({ title, state }) => [title, state]);

  const first = await states();
  await transcripts.of(otherId).read();
  const opens = t.mock.method(fs, 'open');
  syncBuiltinESMExports();
  t.after(() => {
    opens.mock.restore();
    syncBuiltinESMExports();
  });
  const again = await states();
  const opened = opens.mock.callCount();
  await appendFile(claudeFile(claudeId), lines([{ type: 'user', uuid: 'r1', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Found' }] } }]));

  assert.deepEqual({ first, again, opened, grown: await states() }, { first: [['Find the routes', 'running']], again: [['Find the routes', 'running']], opened: 0, grown: [['Find the routes', 'completed']] });
});
