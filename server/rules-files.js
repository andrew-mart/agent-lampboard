// @ts-check
// Which files of rules a session goes by — CLAUDE.md, AGENTS.md and the like — and which it does not see, though it works where they are.
// What is in its context its transcript tells. What is on the disk is looked for where the agent looks, and in the folders that its
// tools touched: Claude Code brings the rules of a folder only with a file read there by its own tool, and Codex reads all at its start.
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { isRecord } from '../public/model/narrow.js';
import { holdsPath, pathKey, samePath } from '../public/model/paths.js';

/**
 * @typedef {import('../public/model/harness.js').RulesSet} RulesSet
 * @typedef {{ path: string, text: string }} LoadedRules — text: the last copy of it in the context
 */

/** The files that Claude Code reads in a folder, and those of them that are for other agents too. */
const claudeFiles = ['CLAUDE.md', join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md'];
const agentsFiles = ['AGENTS.md', join('.claude', 'AGENTS.md')];
/** Those that Codex does: the first one there. */
const codexFiles = ['AGENTS.override.md', 'AGENTS.md'];
/** The memory of a project, by its path. */
const memoryFile = /[\\/]memory[\\/]MEMORY\.md$/;
/** From so many characters on an agent may have cut rules short: Codex takes 32 KiB of them. */
const mayBeCutFrom = 25_000;
/** No more folders are looked into: a session may have touched thousands. */
const foldersAtMost = 400;

/**
 * @param {object} known
 * @param {'claude' | 'codex'} known.agent
 * @param {string} known.config Its folder: ~/.claude, ~/.codex.
 * @param {string | undefined} known.cwd The folder that the session started in.
 * @param {boolean} known.readsBoth Claude Code is set to read AGENTS.md beside CLAUDE.md.
 * @param {readonly LoadedRules[]} known.loaded Those in the context now.
 * @param {readonly string[]} known.readBefore The files read before: some are gone with a compaction.
 * @param {readonly string[]} known.touched The files and folders that its tools named.
 * @returns {Promise<readonly RulesSet[]>} Those in the context first.
 */
export async function rulesSets({ agent, config, cwd, readsBoth, loaded, readBefore, touched }) {
  const scopeOf = (/** @type {string} */ path) => scopeIn(path, { config, cwd });
  const inContext = await Promise.all((agent === 'codex' && cwd !== undefined ? await asFiles(loaded, cwd) : loaded).map(async ({ path, text }) => ({ path, state: await standing(path, text) })));
  const isIn = (/** @type {string} */ path) => inContext.some((one) => samePath(one.path, path));
  // one that is there no more will not come again
  const gone = (await there([...new Set(readBefore)])).filter((path) => !isIn(path));
  const unread = (cwd === undefined ? [] : agent === 'codex' ? await unreadByCodex(cwd, touched) : await unreadByClaude({ config, cwd, readsBoth, touched })).filter(({ path }) => !isIn(path) && !gone.some((one) => samePath(one, path)));
  return [
    ...inContext.map(({ path, state }) => ({ key: `rules:${path}`, path, scope: scopeOf(path), state })),
    ...gone.map((path) => ({ key: `rules:${path}`, path, scope: scopeOf(path), state: /** @type {const} */ ('compacted') })),
    ...unread.map(({ path, why }) => ({ key: `rules:${path}`, path, scope: scopeOf(path), state: /** @type {const} */ ('unread'), why })),
  ];
}

/** How what the context has stands to the file. @param {string} path @param {string} text @returns {Promise<'read' | 'changed' | 'deleted'>} */
async function standing(path, text) {
  const written = await readFile(path, 'utf8').catch(() => undefined);
  if (written === undefined) return 'deleted';
  return isSameText(written, text, { mayBeCut: memoryFile.test(path) }) ? 'read' : 'changed';
}

/**
 * Whether the context has a file as it is. The agents leave out of it what is for people alone.
 * @param {string} written @param {string} loaded @param {{ mayBeCut?: boolean }} [how] - mayBeCut: Claude Code has the beginning of a
 *   long memory alone
 */
function isSameText(written, loaded, { mayBeCut = loaded.length >= mayBeCutFrom } = {}) {
  const [file, got] = [asSent(written), asSent(loaded.replace(/^Contents of .+:\n/, ''))];
  return got.includes(file) || (mayBeCut && got !== '' && file.startsWith(got));
}

/** @param {string} text */
function asSent(text) {
  return text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replaceAll(/<!--[\s\S]*?-->/g, '').replaceAll(/^> ?/gm, '').replaceAll(/\s+/g, ' ').trim();
}

/** @param {string} path @param {{ config: string, cwd: string | undefined }} place @returns {RulesSet['scope']} */
function scopeIn(path, { config, cwd }) {
  if (memoryFile.test(path)) return 'memory';
  if (holdsPath(config, path)) return 'user';
  if (/CLAUDE\.local\.md$/.test(path)) return 'local';
  const folder = dirname(path).replace(/[\\/]\.claude(?:[\\/]rules(?:[\\/].*)?)?$/, '');
  return cwd !== undefined && holdsPath(folder, cwd) ? 'project' : 'folder';
}

/** @param {{ config: string, cwd: string, readsBoth: boolean, touched: readonly string[] }} known @returns {Promise<readonly { path: string, why: NonNullable<RulesSet['why']> }[]>} */
async function unreadByClaude({ config, cwd, readsBoth, touched }) {
  const above = foldersUp(cwd);
  const ofAbove = await present(above, claudeFiles);
  const isAgentsLeftOut = !readsBoth && ofAbove.length > 0;
  const around = (await foldersOf(touched)).filter(({ folder }) => !above.some((one) => samePath(one, folder)));
  const ofTouched = await Promise.all(
    around.map(async ({ folder, names }) => {
      const own = await present([folder], claudeFiles.filter((file) => names.has(topOf(file))));
      const files = own.length === 0 || readsBoth ? [...own, ...(await present([folder], agentsFiles.filter((file) => names.has(topOf(file)))))] : own;
      return files.map((path) => ({ path, why: holdsPath(cwd, folder) ? /** @type {const} */ ('by-command') : /** @type {const} */ ('outside') }));
    }),
  );
  const rules = await Promise.all([join(config, 'rules'), join(cwd, '.claude', 'rules')].map(rulesIn));
  return [
    // those of the project first
    ...ofTouched.flat().toSorted((one, other) => Number(one.why === 'outside') - Number(other.why === 'outside')),
    ...ofAbove.map((path) => ({ path, why: /** @type {const} */ ('new') })),
    ...(await present(above, agentsFiles)).map((path) => ({ path, why: isAgentsLeftOut ? /** @type {const} */ ('beside-claude-md') : /** @type {const} */ ('new') })),
    ...rules.flat(),
  ];
}

/** The rules kept by subject: those for some files wait until one of these is read. @param {string} folder */
async function rulesIn(folder) {
  const names = (await readdir(folder, { recursive: true }).catch(() => [])).filter((name) => name.endsWith('.md'));
  return Promise.all(
    names.map(async (name) => {
      const path = join(folder, name);
      const waits = /^---\r?\n(?:(?!---)[\s\S])*?^paths:/m.test(await readFile(path, 'utf8').catch(() => ''));
      return { path, why: waits ? /** @type {const} */ ('waits-for-files') : /** @type {const} */ ('new') };
    }),
  );
}

/** @param {string} cwd @param {readonly string[]} touched @returns {Promise<readonly { path: string, why: NonNullable<RulesSet['why']> }[]>} */
async function unreadByCodex(cwd, touched) {
  const chain = await codexChain(cwd);
  const around = (await foldersOf(touched)).filter(({ folder }) => !foldersUp(cwd).some((one) => samePath(one, folder)));
  const ofTouched = await Promise.all(around.map(async ({ folder, names }) => (await present([folder], codexFiles.filter((file) => names.has(file)))).slice(0, 1).map((path) => ({ path, why: holdsPath(cwd, folder) ? /** @type {const} */ ('deeper') : /** @type {const} */ ('outside') }))));
  return [...ofTouched.flat(), ...chain.map((path) => ({ path, why: /** @type {const} */ ('new') }))];
}

/** The files that Codex makes one text of for a project: one of each folder, from the top of the repository down. @param {string} cwd */
async function codexChain(cwd) {
  const above = foldersUp(cwd);
  const tops = await Promise.all(above.map((folder) => isThere(join(folder, '.git'))));
  const top = tops.indexOf(true);
  const chain = (top === -1 ? [cwd] : above.slice(0, top + 1)).toReversed();
  return (await Promise.all(chain.map(async (folder) => (await present([folder], codexFiles)).slice(0, 1)))).flat();
}

/** The project's rules of Codex, file by file where the files are still what its text was made of. @param {readonly LoadedRules[]} loaded @param {string} cwd */
async function asFiles(loaded, cwd) {
  const chain = await codexChain(cwd);
  return (
    await Promise.all(
      loaded.map(async (rules) => {
        if (!samePath(dirname(rules.path), cwd)) return [rules];
        const parts = await Promise.all(chain.map(async (path) => ({ path, text: rules.text, isOf: isSameText(await readFile(path, 'utf8').catch(() => '\0'), rules.text) })));
        const own = parts.filter(({ isOf }) => isOf);
        return own.length === 0 ? [rules] : own.map(({ path, text }) => ({ path, text }));
      }),
    )
  ).flat();
}

/**
 * The folders that hold these paths, and those above them, as far as they are on the disk: looked into from the top down, for what a
 * command seemed to name and is not there, or is a file, to take no look of its own.
 * @param {readonly string[]} touched
 * @returns {Promise<readonly { folder: string, names: ReadonlySet<string> }[]>} names: of what is in it
 */
async function foldersOf(touched) {
  /** What was touched in each, by its key. @type {Map<string, Map<string, string>>} */
  const inside = new Map();
  /** @type {Map<string, string>} */
  const tops = new Map();
  for (const path of touched) {
    const way = foldersUp(path);
    tops.set(pathKey(way.at(-1) ?? path), way.at(-1) ?? path);
    for (const [at, one] of way.slice(0, -1).entries()) {
      const above = pathKey(way[at + 1] ?? one);
      const there = inside.get(above) ?? new Map();
      // that way was gone up before
      if (there.has(pathKey(one))) break;
      inside.set(above, there.set(pathKey(one), one));
    }
  }
  /** @type {{ folder: string, names: ReadonlySet<string> }[]} */
  const found = [];
  let level = [...tops.values()];
  while (level.length > 0 && found.length < foldersAtMost) {
    const looks = await Promise.all(level.slice(0, foldersAtMost - found.length).map(lookInto));
    found.push(...looks.filter((look) => look !== undefined));
    level = looks.flatMap((look) => (look === undefined ? [] : [...(inside.get(pathKey(look.folder)) ?? [])].filter(([key]) => look.folders === undefined || look.folders.has(key)).map(([, path]) => path)));
  }
  return found;
}

/**
 * What is in a folder; none for what is no folder, or is not there.
 * @param {string} folder
 * @returns {Promise<{ folder: string, names: ReadonlySet<string>, folders: ReadonlySet<string> | undefined } | undefined>} folders: by their keys,
 *   unknown in one that lets nobody list it, though what is in it may be read
 */
async function lookInto(folder) {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return { folder, names: new Set(entries.map(({ name }) => name)), folders: new Set(entries.filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map(({ name }) => pathKey(join(folder, name)))) };
  } catch (error) {
    return isRecord(error) && (error.code === 'EACCES' || error.code === 'EPERM') ? { folder, names: new Set(), folders: undefined } : undefined;
  }
}

/** The first part of a path inside a folder: what the folder itself has. @param {string} path */
function topOf(path) {
  return path.split(sep)[0] ?? path;
}

/** A folder and all above it, the nearest first. @param {string} path */
function foldersUp(path) {
  const folders = [];
  for (let folder = resolve(path); ; folder = dirname(folder)) {
    folders.push(folder);
    if (dirname(folder) === folder) return folders;
  }
}

/** Those of these files that are in the folders. @param {readonly string[]} folders @param {readonly string[]} names @returns {Promise<readonly string[]>} */
function present(folders, names) {
  return there(folders.flatMap((folder) => names.map((name) => join(folder, name))));
}

/** Those of these that are on the disk. @param {readonly string[]} paths @returns {Promise<readonly string[]>} */
async function there(paths) {
  const found = await Promise.all(paths.map(isThere));
  return paths.filter((_, at) => found[at]);
}

/** @param {string} path */
async function isThere(path) {
  return stat(path).then(() => true, () => false);
}
