import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { createWorkspaceGroups } from '../server/workspace-groups.js';

const fileIn = () => join(tempDir('ccw-groups-'), 'kept', 'workspace-groups.json');
/** @param {ReturnType<typeof createWorkspaceGroups>} groups */
const told = async (groups) => (await groups.all()).map(({ name, workspaces }) => `${name}: ${workspaces.join(' ')}`);

// A workspace is in one group at most: put in another it leaves its own; a group is made by the first put in it, last
// among the groups, and goes with its last one; all this is there after a restart of the viewer
test('A workspace put in a group leaves the one it was in, a group with none left goes', async () => {
  const file = fileIn();
  const groups = createWorkspaceGroups(file);
  await Promise.all([groups.put('w1', 'Work'), groups.put('w2', 'Home'), groups.put('w3', 'Work')]);
  assert.deepEqual(await told(groups), ['Work: w1 w3', 'Home: w2']);

  await groups.put('w2', 'Work');
  await groups.put('w1', undefined);
  await groups.put('w9', undefined);

  assert.deepEqual(await told(groups), ['Work: w3 w2']);
  assert.deepEqual(await told(createWorkspaceGroups(file)), ['Work: w3 w2']);
});

test('A group renamed keeps its place; given the name of another, it joins that one', async () => {
  const groups = createWorkspaceGroups(fileIn());
  for (const [workspace, name] of [['w1', 'Work'], ['w2', 'Home'], ['w3', 'Trips']]) await groups.put(String(workspace), name);

  await groups.rename('Work', 'Office');
  await groups.rename('Trips', 'Home');
  await groups.rename('Gone', 'Home');

  assert.deepEqual(await told(groups), ['Office: w1', 'Home: w2 w3']);
});

test('A group moves before another one, or after them all', async () => {
  const groups = createWorkspaceGroups(fileIn());
  for (const [workspace, name] of [['w1', 'Work'], ['w2', 'Home'], ['w3', 'Trips']]) await groups.put(String(workspace), name);

  await groups.move('Trips', 'Work');
  const first = await told(groups);
  await groups.move('Trips', undefined);
  await groups.move('Home', 'Home');

  assert.deepEqual([first, await told(groups)], [['Trips: w3', 'Work: w1', 'Home: w2'], ['Work: w1', 'Home: w2', 'Trips: w3']]);
});

test('A file of another shape holds no groups', async () => {
  const file = join(tempDir('ccw-groups-'), 'workspace-groups.json');
  for (const [text, groups] of [['{', []], ['{"name":"Work"}', []], ['[{"name":"Work","workspaces":["w1",7]},{"name":7,"workspaces":[]},{"name":"Empty","workspaces":[]}]', ['Work: w1']]]) {
    await writeFile(file, String(text));
    assert.deepEqual(await told(createWorkspaceGroups(file)), groups, String(text));
  }
});
