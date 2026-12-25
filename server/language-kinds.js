// @ts-check
// The language servers the viewer knows how to run: TypeScript's own, which comes with the viewer and reads TypeScript
// and JavaScript, and Roslyn's for C#, installed by whoever wants it. Each tells which project a file is read in, and
// how the server is started for it.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { watchCsharpLoading } from './csharp-loading.js';
import { csharpProjectOf } from './csharp-project.js';

/**
 * @typedef {import('../public/model/code-language.js').CodeLanguage} CodeLanguage
 * @typedef {{ key: string, plan: import('./language-server.js').ServerPlan }} ServedProject — key: one server runs per each
 * @typedef {{ languageIds: Readonly<Partial<Record<CodeLanguage, string>>>, runsProjectCode: boolean, mostRunning: number, patienceMs: number, projectOf: (file: string, repository: string | undefined) => Promise<ServedProject | undefined> }} ServerKind
 *   — languageIds: the languages it reads, as it calls them; runsProjectCode: reading a project runs what its build
 *   files say; mostRunning: so many at once, each holding its project in memory; patienceMs: how long a look-up waits for a server still starting; projectOf: none — the file is in no
 *   project the server could read
 */

/** The C# server silent for that long has read what it could: between two projects it is silent for three seconds. */
const csharpQuietMs = 8000;

/** What the C# server is told of its settings: to read only, and to show libraries' sources. */
/** @type {readonly { setting: RegExp, value: unknown }[]} */
const csharpSettings = [
  // it would run "dotnet restore" in the user's project
  { setting: /enable_automatic_restore$/, value: false },
  // a lone file taken for a program would have a project made for it
  { setting: /enable_file_based_programs/, value: false },
  { setting: /_diagnostics_scope$/, value: 'none' },
  { setting: /navigate_to_/, value: true },
];

/**
 * The C# server's memory kept small: by itself it takes a server's collector, of many heaps. Over a hundred projects it
 * held 1.1 GB so, 2 GB else, and answered as fast.
 */
const csharpMemory = { DOTNET_gcServer: '0', DOTNET_gcConcurrent: '0', DOTNET_GCConserveMemory: '9' };

/**
 * TypeScript's language server, native since TypeScript 7: of the package for this system.
 * @returns {ServerKind | undefined} — none for a system it is not made for
 */
export function typescriptKind() {
  const program = typescriptProgram();
  if (program === undefined) return undefined;
  return {
    languageIds: { javascript: 'javascript', jsx: 'javascriptreact', typescript: 'typescript', tsx: 'typescriptreact' },
    runsProjectCode: false,
    mostRunning: 3,
    patienceMs: 5000,
    projectOf: async (file, repository) => {
      const folder = repository ?? dirname(file);
      return { key: `typescript ${folder}`, plan: { command: [program, '--lsp', '--stdio'], folder, env: {}, opens: undefined, configuration: () => null, loading: undefined } };
    },
  };
}

/** @returns {string | undefined} */
function typescriptProgram() {
  try {
    const about = createRequire(import.meta.url).resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`);
    return join(dirname(about), 'lib', process.platform === 'win32' ? 'tsc.exe' : 'tsc');
  } catch {
    return undefined; // an optional package: not there for this system
  }
}

/**
 * Roslyn's language server for C#, the one VS Code runs.
 * @param {string} program — roslyn-language-server, or the path to it
 * @returns {ServerKind}
 */
export function csharpKind(program) {
  return {
    languageIds: { csharp: 'csharp' },
    runsProjectCode: true,
    // a big solution takes it over a gigabyte; but one server for both a solution and a project left out of it would read
    // each anew at every step from one to the other
    mostRunning: 2,
    // a solution is read for long: the look-up goes on without it
    patienceMs: 0,
    projectOf: async (file, repository) => {
      const project = await csharpProjectOf(file, repository);
      if (project === undefined) return undefined;
      const uri = pathToFileURL(project.path).href;
      return {
        key: `csharp ${project.path}`,
        plan: {
          command: [program, '--stdio'],
          folder: dirname(project.path),
          env: csharpMemory,
          opens: project.kind === 'solution' ? { method: 'solution/open', params: { solution: uri } } : { method: 'project/open', params: { projects: [uri] } },
          configuration: (section) => csharpSettings.find(({ setting }) => setting.test(section))?.value ?? null,
          loading: (onLoaded) => watchCsharpLoading({ projects: project.projects, quietMs: csharpQuietMs, onLoaded }),
        },
      };
    },
  };
}
