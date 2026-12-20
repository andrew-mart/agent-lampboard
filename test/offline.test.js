import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepingDue, lastActivityOf, listUpdates, listWrite, restoredList, sessionsToSave } from '../public/model/offline.js';

const hour = 3600_000;
const now = Date.parse('2026-10-11T12:00:00Z');

test('a session update only writes changed rows and keeps the latest copy of each', () => {
  const quiet = { id: 'quiet', activeAt: 1 };
  const first = { id: 'first', activeAt: 2 };
  const next = { id: 'first', activeAt: 3 };
  const added = { id: 'added', activeAt: 4 };
  const base = listWrite({ sessions: [quiet], savedAt: 10, version: 1 }, undefined, undefined);
  const change = listWrite({ sessions: [first, quiet], savedAt: 20, version: 2 }, { since: 1, changed: [first] }, base?.updates);
  const last = listWrite({ sessions: [added, next, quiet], savedAt: 30, version: 3 }, { since: 2, changed: [added, next] }, change?.updates);
  assert.deepEqual(change, { full: undefined, updates: { base: 1, version: 2, savedAt: 20, sessions: [first] } });
  assert.deepEqual(last, { full: undefined, updates: { base: 1, version: 3, savedAt: 30, sessions: [added, next] } });
});

test('a late tab cannot overwrite a newer copy and a missed save starts a new base', () => {
  const first = { id: 'one', activeAt: 1 };
  const newer = { id: 'two', activeAt: 2 };
  const updates = { base: 1, version: 3, savedAt: 10, sessions: [newer] };
  assert.equal(listWrite({ sessions: [first], version: 2, savedAt: 20 }, undefined, updates), undefined);
  const current = { sessions: [newer, first], version: 6, savedAt: 30 };
  const gap = listWrite(current, { since: 5, changed: [newer] }, updates);
  assert.deepEqual(gap, { full: current, updates: { base: 6, version: 6, savedAt: 30, sessions: [] } });
});

test('two tabs seeing the same notice save the delta only once', () => {
  const row = { id: 'one', activeAt: 1 };
  const previous = { base: 1, version: 2, savedAt: 10, sessions: [row] };
  assert.equal(listWrite({ sessions: [row], version: 2, savedAt: 11 }, { since: 1, changed: [row] }, previous), undefined);
});

test('a large backlog of updates folds into a new full copy', () => {
  const rows = Array.from({ length: 1000 }, (_, activeAt) => ({ id: String(activeAt), activeAt }));
  const copy = { sessions: rows, version: 3, savedAt: 20 };
  const previous = { base: 1, version: 2, savedAt: 10, sessions: rows.slice(0, 100) };
  const saved = listWrite(copy, { since: 2, changed: rows.slice(100) }, previous);
  assert.equal(saved?.full === copy, true);
  assert.equal(saved?.updates.sessions.length, 0);
});

test('offline reload merges only changes belonging to the saved list and still reads legacy lists', () => {
  const old = { id: 'existing', activeAt: 1 };
  const recent = { id: 'existing', activeAt: 3 };
  const added = { id: 'added', activeAt: 2 };
  const base = { sessions: [old], version: 1, savedAt: 10 };
  const changes = listUpdates({ sessions: [added, recent], base: 1, version: 3, savedAt: 30 });
  assert.deepEqual(restoredList(base, changes), { sessions: [recent, added], version: 3, savedAt: 30 });
  const replaced = { sessions: [added], version: 4, savedAt: 40 };
  assert.deepEqual(restoredList(replaced, changes), replaced);
  assert.deepEqual(restoredList(base, undefined), base);
  assert.deepEqual(restoredList({ sessions: [old], savedAt: 10 }, changes), { sessions: [old], savedAt: 10, version: undefined });
});

test('sessionsToSave_Should_PickLatestWorkedOnSessionsWhoseSavedCopyIsBehind', () => {
  /** @type {{ id: string, kind: 'interactive' | 'sdk', activeAt: number }[]} */
  const sessions = [
    { id: 'fresh', kind: 'interactive', activeAt: now - 1 * hour },
    { id: 'behind', kind: 'interactive', activeAt: now - 2 * hour },
    { id: 'program', kind: 'sdk', activeAt: now - 2 * hour },
    { id: 'unsaved', kind: 'interactive', activeAt: now - 3 * hour },
    { id: 'beyond-limit', kind: 'interactive', activeAt: now - 4 * hour },
    { id: 'old', kind: 'interactive', activeAt: now - 100 * hour },
  ];
  const saved = new Map([
    ['fresh', { lastActivity: now - 1 * hour }],
    ['behind', { lastActivity: now - 5 * hour }],
  ]);

  assert.deepEqual(sessionsToSave(sessions, saved, { now, limit: 3, withinMs: 72 * hour }), ['behind', 'unsaved']);
});

// A copy tells how fresh it is by its last prompt or answer: other records — a system note — do not count
test('lastActivityOf_Should_TellTimeOfLastPromptOrAnswer', () => {
  const entries = [
    { type: 'user', timestamp: '2026-10-11T10:00:00Z' },
    { type: 'assistant', timestamp: '2026-10-11T10:01:00Z' },
    { type: 'user', timestamp: '2026-10-11T10:02:00Z' },
    { type: 'system', timestamp: '2026-10-11T11:00:00Z' },
  ];

  assert.deepEqual([lastActivityOf(entries), lastActivityOf([{ type: 'system', timestamp: '2026-10-11T11:00:00Z' }])], [Date.parse('2026-10-11T10:02:00Z'), undefined]);
});

// The copies are brought up to date only a while after the page started — at first the session opened has the link to
// itself, over a slow one most of all — then once in a while
test('keepingDue_Should_WaitAWhileAfterTheStart_ThenComeOnceInAWhile', () => {
  /** @param {number} at @param {number | undefined} keptAt */
  const due = (at, keptAt) => keepingDue(at, { startedAt: 1000, keptAt }, { everyMs: 60_000, afterStartMs: 30_000 });

  assert.deepEqual([due(1000, undefined), due(30_999, undefined), due(31_000, undefined), due(90_999, 31_000), due(91_000, 31_000)], [false, false, true, false, true]);
});
