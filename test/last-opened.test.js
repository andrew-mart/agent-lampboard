import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshness, latestOf, openedLastIn, openedWords, parseLastOpened } from '../public/model/last-opened.js';

const now = new Date(2026, 11, 28, 15, 0).getTime();
const [minute, hour, day] = [60_000, 3_600_000, 86_400_000];

// Fast at first, slowly later: five minutes and an hour are told apart, a day and a week as well
test('A tab is the paler the longer ago it was opened, most of it in the first hours', () => {
  const ages = [0, 5 * minute, hour, 3 * hour, day, 3 * day, 7 * day, 60 * day];

  assert.deepEqual(ages.map((ago) => Math.round(freshness(now - ago, now) * 100)), [100, 100, 67, 53, 26, 11, 0, 0]);
});

test('A tab not known to have been opened is as pale as one opened long ago; one opened by a clock that is ahead is fresh', () => {
  assert.deepEqual([freshness(undefined, now), freshness(now + hour, now)], [0, 1]);
});

test('When a tab was opened is told in words: how long ago within a day, the date before that', () => {
  const words = [0, 40 * minute, 3 * hour, 8 * day].map((ago) => openedWords(now - ago, now));

  assert.deepEqual(words, ['Opened just now', 'Opened 40m ago', 'Opened 3h ago', 'Opened on Dec 20']);
});

test('A workspace was opened when the latest of its tabs was, one with none opened never', () => {
  const tabs = [{ id: 'w1:t1' }, { id: 'w1:t2' }, { id: 'w1:t3' }];
  const times = new Map([['w1:t1', 5], ['w1:t3', 9], ['w2:t1', 20]]);

  assert.deepEqual([openedLastIn({ tabs }, times), openedLastIn({ tabs: [{ id: 'w3:t1' }] }, times)], [9, undefined]);
});

test('Of two notes on a tab the later counts', () => {
  assert.deepEqual([...latestOf(new Map([['a', 5], ['b', 5]]), new Map([['a', 7], ['b', 3], ['c', 1]]))], [['a', 7], ['b', 5], ['c', 1]]);
});

test('What is no time in the reply of a viewer is left out, and a reply of another shape tells of no tab', () => {
  assert.deepEqual([[...parseLastOpened({ 'w1:t1': 5, 'w1:t2': 'soon' })], [...parseLastOpened('<h1>Sign in</h1>')]], [[['w1:t1', 5]], []]);
});
