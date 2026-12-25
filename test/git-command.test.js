import { test } from 'node:test';
import assert from 'node:assert/strict';
import { git } from '../server/git-command.js';
import { gitRepo } from '../test-support/git-repo.js';

// A search of a long history goes on for a minute: with nobody waiting for its answer any more, git is stopped at once
test('git_Should_Stop_OnceNobodyWaitsForItsAnswer', { timeout: 6_000 }, async () => {
  const repo = await gitRepo();
  const gone = new AbortController();
  // it waits to be told what to print, and would for good
  const reply = git(repo.dir, ['cat-file', '--batch'], { signal: gone.signal });

  gone.abort();

  assert.deepEqual(await reply, { ok: false, why: 'stopped' });
});
