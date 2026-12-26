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

test('stoppedPrompt_Should_FindStoppedPromptOnlyIfNothingAnsweredIt', () => {
  const stoppedLate = entriesOf([prompt('p1', null, 'Build it'), answer('a1', 'p1'), prompt('p2', 'a1', 'Now test it')]);
  // the stopped prompt never reached the transcript; an earlier one with the same words has its answer
  const stoppedEarly = entriesOf([prompt('p1', null, 'Now test it'), answer('a1', 'p1')]);

  assert.equal(stoppedPrompt(stoppedLate, 'Now  test\nit'), 'p2');
  assert.equal(stoppedPrompt(stoppedLate, 'Build it'), undefined);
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

// A page's rewind is asked about at every poll of a transcript that grows all the while, so only the entries appended are
// looked at. A transcript rewritten, or another one, is a new list of entries and is looked through anew. The rewind stands
// in it only if the prompt it was made after is there
test('pageRewind_Should_StandTillAPromptComes_LookingOnlyAtEntriesAppended', () => {
  /** @param {string} uuid @param {boolean} turn */
  const entry = (uuid, turn) => ({ link: { uuid, turn, parent: undefined, time: 1000 } });
  let visits = 0;
  const { link } = entry('first', true);
  const entries = [{ get link() { visits++; return link; } }, entry('second', true)];
  const rewound = createPageRewind({ rewoundFrom: 'first', lastPrompt: 'second' }, 2);

  assert.equal(rewound(entries), 'first');
  visits = 0;
  entries.push(entry('answer', false));
  assert.equal(rewound(entries), 'first');
  entries.push(entry('third', true));
  assert.deepEqual([rewound(entries), rewound(entries), visits], [undefined, undefined, 0]);
  assert.deepEqual([rewound([entry('first', true), entry('second', true)]), rewound([entry('first', true)])], ['first', undefined]);
});
