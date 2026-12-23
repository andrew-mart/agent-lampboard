// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempDir } from '../test-support/temp-dir.js';
import { meetingProject } from '../server/meeting-project.js';

async function fixture() {
  const root = tempDir('lampboard-project-');
  const scope = join(root, 'src');
  await mkdir(scope);
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', args, { cwd: root, windowsHide: true });
  git('init', '-q');
  await writeFile(join(scope, 'Import.cs'), '// Accounts\nreturn a.Batch == b.Batch;\n');
  await writeFile(join(scope, 'Rules.md'), 'Duplicate rule for Batch');
  await writeFile(join(scope, 'secrets.txt'), 'Batch private');
  await writeFile(join(root, 'outside.md'), 'Batch internal');
  git('add', '--', 'src', 'outside.md');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'Initial');
  return scope;
}
test('An author can find the implementation and check the exact lines at the commit chosen for the meeting', async () => {
  const root = await fixture();
  const project = await meetingProject(root);
  assert.ok(project);
  await writeFile(join(root, 'Import.cs'), 'unsaved change');
  const result = await project.call('project_search', { term: 'batch' });
  assert.match(result, /Import.cs:2/);
  assert.match(result, /Rules.md:1/);
  const answer = await project.call('project_read', { path: 'Import.cs', line: 2 });
  assert.match(answer, /2.*a.Batch == b.Batch/);
  assert.doesNotMatch(answer, /unsaved change/);
});

test('Search and reading share the same source-only boundary, including filenames', async () => {
  const project = await meetingProject(await fixture());
  assert.ok(project);
  const hits = await project.call('project_search', { term: 'Batch' });
  assert.doesNotMatch(hits, /private|internal|secret|outside/);
  assert.doesNotMatch(await project.call('project_search', { term: 'secret' }), /secrets\.txt/);
  for (const path of ['../outside.md', 'secrets.txt', 'C:/outside.md']) {
    assert.doesNotMatch(await project.call('project_read', { path, line: 1 }), /Batch/);
  }
  assert.doesNotMatch(await project.call('project_search', { term: 'a\nb' }), /Import.cs/);
});
