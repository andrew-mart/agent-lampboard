import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gitRepo } from '../test-support/git-repo.js';
import { tempDir } from '../test-support/temp-dir.js';
import { csharpProjectOf } from '../server/csharp-project.js';

/** A solution as Visual Studio writes it, of these projects. @param {readonly string[]} projects — their paths from it */
const solution = (projects) => ['Microsoft Visual Studio Solution File, Format Version 12.00', ...projects.map((path, index) => `Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "P${index}", "${path}", "{00000000-0000-0000-0000-00000000000${index}}"\r\nEndProject`)].join('\r\n');
/** The same in the newer form. @param {readonly string[]} projects */
const xmlSolution = (projects) => `<Solution>\n${projects.map((path) => `  <Folder Name="/src/"><Project Path="${path}" /></Folder>`).join('\n')}\n</Solution>\n`;

/** @param {string} root @param {Readonly<Record<string, string>>} files */
async function written(root, files) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

// Of the repository's solutions the one that has the file's project is read — of several, the fullest: what uses the code
// is in it. A project in none is read by itself, and a file in no project has none
test('csharpProjectOf_Should_ChooseFullestSolutionWithFilesProject_ElseProjectAlone', async () => {
  const { dir } = await gitRepo();
  await written(dir, {
    'Shop.sln': solution(['src\\Api\\Api.csproj', 'src\\Data\\Data.csproj', 'web\\site.vcxproj']),
    'All.slnx': xmlSolution(['src/Api/Api.csproj', 'src/Data/Data.csproj', 'tests/Api.Tests/Api.Tests.csproj']),
    'tools/Tools.sln': solution(['Loader\\Loader.csproj']),
    'src/Api/Api.csproj': '<Project />',
    'src/Api/Orders/Order.cs': '',
    'src/Data/Data.csproj': '<Project />',
    'tests/Api.Tests/Api.Tests.csproj': '<Project />',
    'tools/Loader/Loader.csproj': '<Project />',
    'tools/Loader/Program.cs': '',
    'samples/One/One.csproj': '<Project />',
    'samples/One/Program.cs': '',
    'loose/Script.cs': '',
  });
  const found = async (/** @type {string} */ path) => {
    const project = await csharpProjectOf(join(dir, path), dir);
    return project === undefined ? undefined : [project.kind, project.path.slice(dir.length + 1).replaceAll('\\', '/'), project.projects];
  };

  assert.deepEqual([await found('src/Api/Orders/Order.cs'), await found('tools/Loader/Program.cs'), await found('samples/One/Program.cs'), await found('loose/Script.cs')], [['solution', 'All.slnx', 3], ['solution', 'tools/Tools.sln', 1], ['project', 'samples/One/One.csproj', 1], undefined]);
});

// Outside a repository, or one git is told to ignore — a game engine writes its own — a solution is looked for in the
// folders above the file
test('csharpProjectOf_Should_FindSolutionAboveFile_ThatGitDoesNotKnow', async () => {
  const root = tempDir('ccw-plain-');
  await written(root, { 'Game.sln': solution(['Game.csproj']), 'Game.csproj': '<Project />', 'Assets/Player.cs': '' });

  assert.deepEqual(await csharpProjectOf(join(root, 'Assets', 'Player.cs'), undefined), { kind: 'solution', path: join(root, 'Game.sln'), projects: 1 });
});
