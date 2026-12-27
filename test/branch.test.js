import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countedEntries, createPageRewind, linkOf, rewoundEntries, stoppedPrompt, unansweredPrompt } from '../server/branch.js';
import { entriesOf } from '../test-support/transcripts.js';

/** @param {string} uuid @param {string | null} parentUuid @param {string} text */
const prompt = (uuid, parentUuid, text) => ({ type: 'user', uuid, parentUuid, message: { role: 'user', content: text } });
/** @param {string} uuid @param {string} parentUuid */
const answer = (uuid, parentUuid) => ({ type: 'assistant', uuid, parentUuid, message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } });
/** @param {string} uuid @param {string} parentUuid */
const toolResult = (uuid, parentUuid) => ({ type: 'user', uuid, parentUuid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'done' }] } });

/** @param {readonly unknown[]} records @param {string} [rewoundFrom] */
const hidden = (records, rewoundFrom) => [...rewoundEntries(records.map(linkOf), rewoundFrom)].sort();

test('rewoundEntries_Should_HideBranchAPromptWasRewoundFrom', () => {
  // p2 was sent, then the conversation was rewound to before it and p3 sent instead
  const records = [prompt('p1', null, 'Build it'), answer('a1', 'p1'), toolResult('r1', 'a1'), answer('a2', 'r1'), prompt('p2', 'a2', 'Now test it'), answer('a3', 'p2'), prompt('p3', 'a2', 'Now test it properly'), answer('a4', 'p3')];

  assert.deepEqual(hidden(records), ['a3', 'p2']);
});

test('rewoundEntries_Should_KeepOnlyLastOfSeveralPromptsSentFromSamePoint', () => {
  const records = [prompt('p1', null, 'Build it'), answer('a1', 'p1'), prompt('p2', 'a1', 'One'), answer('a2', 'p2'), prompt('p3', 'a1', 'Two'), answer('a3', 'p3'), prompt('p4', 'a1', 'Three')];

  assert.deepEqual(hidden(records), ['a2', 'a3', 'p2', 'p3']);
});

test('rewoundEntries_Should_NotTakeResultsOfParallelToolCallsForRewind', () => {
  const records = [prompt('p1', null, 'Read both'), answer('a1', 'p1'), toolResult('r1', 'a1'), toolResult('r2', 'a1'), answer('a2', 'r2')];

  assert.deepEqual(hidden(records), []);
});

test('rewoundEntries_Should_HideFromPointRewoundFromThePageBeforeNextPromptArrives', () => {
  const records = [prompt('p1', null, 'Build it'), answer('a1', 'p1'), prompt('p2', 'a1', 'Now test it'), answer('a2', 'p2'), toolResult('r1', 'a2')];

  assert.deepEqual(hidden(records, 'p2'), ['a2', 'p2', 'r1']);
});

/** @param {string} uuid @param {string} parentUuid A command run in Claude Code itself, as /rename. */
const command = (uuid, parentUuid) => ({ type: 'system', subtype: 'local_command', uuid, parentUuid, content: '<command-name>/rename</command-name>' });
/** @param {string} uuid @param {string} parentUuid What Claude Code tells the model after such a command. */
const note = (uuid, parentUuid) => ({ type: 'user', isMeta: true, uuid, parentUuid, message: { role: 'user', content: 'The user named this session "Shop".' } });
/**
 * The mark of a compaction, and the summary after it.
 * @param {string} stood The entry that the mark names as the one it follows.
 * @param {{ headUuid: string, anchorUuid: string, tailUuid: string }} [preservedSegment] The messages kept beside the summary.
 */
const compaction = (stood, preservedSegment) => [
  { type: 'system', subtype: 'compact_boundary', uuid: 'mark', parentUuid: null, logicalParentUuid: stood, compactMetadata: { trigger: 'manual', ...(preservedSegment === undefined ? {} : { preservedSegment }) } },
  { type: 'user', isCompactSummary: true, uuid: 'summary', parentUuid: 'mark', message: { role: 'user', content: 'This session is being continued.' } },
];
const twoTurns = [prompt('p1', null, 'Build it'), answer('a1', 'p1'), prompt('p2', 'a1', 'Now test it'), answer('a2', 'p2')];

// What Claude Code does first after a rewind goes on from the entry it went back to: another prompt, a command, a compaction.
// After a rewind to the first message there is no such entry
for (const [what, records, expected] of /** @type {const} */ ([
  ['the first message is rewound', [...twoTurns, prompt('p3', null, 'Build another'), answer('a3', 'p3')], ['a1', 'a2', 'p1', 'p2']],
  ['a command comes before the next prompt', [...twoTurns, command('c1', 'a1'), note('n1', 'c1'), prompt('p3', 'n1', 'Test it all'), answer('a3', 'p3')], ['a2', 'p2']],
  ['the conversation is compacted before the next prompt', [...twoTurns, ...compaction('a1'), prompt('p3', 'summary', 'Test it all')], ['a2', 'p2']],
  ['it is compacted with messages kept', [...twoTurns, ...compaction('a1', { headUuid: 'p1', anchorUuid: 'summary', tailUuid: 'a1' }), prompt('p3', 'summary', 'Test it all')], ['a2', 'p2']],
  ['the conversation goes on in the branch left before', [...twoTurns, prompt('p3', 'a1', 'Test it all'), answer('a3', 'p3'), prompt('p4', 'a2', 'And publish it')], ['a3', 'p3']],
  ['an entry since then follows one not in the file', [...twoTurns, prompt('p3', 'a1', 'Test it all'), answer('a4', 'lost'), prompt('p4', 'a4', 'Go on')], ['a2', 'p2']],
])) {
  test(`rewoundEntries_Should_HideWhatIsNotOnThePathOfTheLatestPrompt (${what})`, () => {
    assert.deepEqual(hidden(records), expected);
  });
}

// None of these was rewound, though they look much alike. A summary "from here" or "up to here" hangs on the entry before the
// message it was asked at. An entry may name one that the file does not hold. A hook may be done after the next prompt. Ids
// may come again, as Codex did not give its records ids of their own at first
for (const [what, records] of /** @type {const} */ ([
  ['a summary from the second message', [...twoTurns, ...compaction('a1', { headUuid: 'p1', anchorUuid: 'mark', tailUuid: 'a1' }), prompt('p3', 'summary', 'Go on')]],
  ['a summary up to the second message', [...twoTurns, ...compaction('a1', { headUuid: 'p2', anchorUuid: 'summary', tailUuid: 'a2' }), prompt('p3', 'summary', 'Go on')]],
  ['a compaction', [...twoTurns, ...compaction('a2'), prompt('p3', 'summary', 'Go on')]],
  ['an entry that follows one not in the file', [...twoTurns, answer('a3', 'lost'), prompt('p3', 'a3', 'Go on')]],
  ['a prompt written twice', [...twoTurns.slice(0, 3), prompt('p2', 'a1', 'Now test it'), answer('a2', 'p2')]],
  ['records of Codex that have one id', [prompt('r', null, 'Build it'), answer('a1', 'r'), prompt('r', 'a1', 'Now test it'), answer('a2', 'r'), prompt('r', 'a2', 'Go on')]],
  ['an id of Codex given again later', [prompt('r8', null, 'Build it'), prompt('r12', 'r8', 'Now test it'), answer('r8', 'r12'), prompt('r11', 'r8', 'Go on'), answer('r14', 'r11')]],
  ['a hook done after the next prompt', [...twoTurns.slice(0, 3), { type: 'system', subtype: 'stop_hook_summary', uuid: 'h1', parentUuid: 'a1' }, answer('a2', 'p2'), prompt('p3', 'a2', 'Go on')]],
])) {
  test(`rewoundEntries_Should_HideNothing_When_NothingWasRewound (${what})`, () => {
    assert.deepEqual(hidden(records), []);
  });
}

test('stoppedPrompt_Should_FindStoppedPromptOnlyIfNothingAnsweredIt', () => {
  const stoppedLate = entriesOf([prompt('p1', null, 'Build it'), answer('a1', 'p1'), prompt('p2', 'a1', 'Now test it')]);
  // the stopped prompt never reached the transcript; an earlier one with the same words has its answer
  const stoppedEarly = entriesOf([prompt('p1', null, 'Now test it'), answer('a1', 'p1')]);

  assert.equal(stoppedPrompt(stoppedLate, 'Now  test\nit'), 'p2');
  assert.equal(stoppedPrompt(stoppedLate, 'Build it'), undefined);
  // of a \ in a tag that it speaks of nothing tells whose it is
  assert.equal(stoppedPrompt(entriesOf([prompt('p1', null, 'Why <\\pasted_content>?')]), 'Why <\\pasted_content>?'), 'p1');
  // what nobody sees in the page's own is not written down
  assert.equal(stoppedPrompt(entriesOf([prompt('p1', null, 'Water the caf\u00e9')]), 'Wa\u00adter\u200b the cafe\u0301'), 'p1');
  assert.equal(stoppedPrompt(stoppedEarly, 'Now test it'), undefined);
});

// A title and a prompt that waits in the queue are records without an id. They are no part of the conversation, and stay
// whatever is rewound
test('countedEntries_Should_LeaveOutTheRewoundBranchAlone', () => {
  const [title, queued] = [{ type: 'ai-title', aiTitle: 'The shop' }, { type: 'queue-operation', operation: 'enqueue', content: 'And deploy it' }];
  const entries = entriesOf([prompt('p1', null, 'Build it'), title, answer('a1', 'p1'), prompt('p2', 'a1', 'Now test it'), queued, answer('a2', 'p2')]);

  const counted = countedEntries({ entries, rewoundFrom: 'p2' });

  assert.deepEqual(counted.map(({ slim }) => slim?.uuid ?? slim?.type), ['p1', 'ai-title', 'a1', 'queue-operation']);
});

// agy, stopped, puts nothing back into its box: the prompt it had done nothing for yet — the latest, nothing of the
// model's after it — comes back from its conversation, with its words; one it had started on does not
test('unansweredPrompt_Should_FindTheLatestPromptNothingAnswered', () => {
  const stoppedAtOnce = [prompt('p1', null, 'Build it'), answer('a1', 'p1'), prompt('p2', 'a1', 'Now test it')];
  const stoppedLater = [...stoppedAtOnce, answer('a2', 'p2')];

  assert.deepEqual([stoppedAtOnce, stoppedLater, []].map((records) => unansweredPrompt(entriesOf(records))), [{ uuid: 'p2', text: 'Now test it' }, undefined, undefined]);
});

// What was pasted into Claude Code is written down within tags of its own, which its user never wrote
test('The words of a prompt that nothing answered come without the tags about what was pasted', () => {
  const pasted = 'Look at this:\n\n\n<pasted_content id="0cf2">\none\ntwo\n</pasted_content id="0cf2">\n';

  assert.deepEqual(unansweredPrompt(entriesOf([prompt('p1', null, pasted)])), { uuid: 'p1', text: 'Look at this:\none\ntwo' });
});

// A page's rewind is asked about at every poll of a transcript that grows all the while, so only the entries appended are
// looked at. A transcript rewritten, or another one, is a new list of entries and is looked through anew. The rewind stands
// in it only if the prompt it was made after is there
test('pageRewind_Should_StandTillAPromptComes_LookingOnlyAtEntriesAppended', () => {
  /** @param {string} uuid @param {boolean} turn */
  const entry = (uuid, turn) => ({ link: { uuid, turn, parent: undefined, time: 1000 } });
  let visits = 0;
  const { link } = entry('first', true);
  const entries = [{ get link() { visits++; return link; } }, entry('second', true)];
  const phaseIn = createPageRewind({ rewoundFrom: 'first', lastPrompt: 'second' }, 2);

  assert.equal(phaseIn(entries), 'standing');
  visits = 0;
  entries.push(entry('answer', false));
  assert.equal(phaseIn(entries), 'standing');
  entries.push(entry('third', true));
  assert.deepEqual([phaseIn(entries), phaseIn(entries), visits], ['over', 'over', 0]);
  assert.deepEqual([phaseIn([entry('first', true), entry('second', true)]), phaseIn([entry('first', true)])], ['standing', 'missing']);
});
