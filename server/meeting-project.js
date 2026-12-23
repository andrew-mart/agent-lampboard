// @ts-check
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { isRecord } from '../public/model/narrow.js';

const execute = promisify(execFile);
/** @param {string} folder @param {string[]} args */
async function git(folder, args) {
  const result = await execute('git', ['--no-pager', '--no-optional-locks', '-c', 'core.quotepath=off', ...args], {
    cwd: folder,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 8000,
    maxBuffer: 12 * 1024 * 1024,
  });
  return result.stdout;
}

/** @param {string|undefined} root */
export async function projectIdentity(root) {
  if (!root || !isAbsolute(root)) return;
  try {
    const folder = await realpath(root);
    const revision = (await git(folder, ['rev-parse', '--verify', 'HEAD'])).trim();
    if (/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(revision)) return { folder, revision };
  } catch {
    return;
  }
  return undefined;
}

/** @param {string} path */
function sourceFile(path) {
  if (
    /(?:^|\/)(?:\.|node_modules\/|vendor\/|dist\/|build\/|bin\/|obj\/)|(?:secrets?|private[-_]?key|password|credential|api[-_]?keys?|access[-_]?token|connectionstrings?|appsettings)/i.test(
      path,
    )
  )
    return false;
  return (
    !/[\0-\x1f\\:]/.test(path) &&
    /\.(?:cs|fs|vb|js|ts|jsx|tsx|md|txt|py|go|rs|java|kt|sql|proto|vue|rb|cpp|h|swift|php|gradle|csproj|sln|graphql)$/i.test(path)
  );
}

/** @param {string} folder @param {string} revision */
async function manifest(folder, revision) {
  const files = await git(folder, ['ls-tree', '-rlz', revision, '--', '.']);
  /** @type {Map<string,string>} */
  const map = new Map();
  for (const entry of files.split('\0')) {
    const parts = /^100(?:644|755) blob ([a-f0-9]{40}(?:[a-f0-9]{24})?)\s+(\d+)\t(.+)$/u.exec(entry);
    if (parts?.[1] && parts[3] && Number(parts[2]) <= 512 * 1024 && sourceFile(parts[3])) map.set(parts[3], parts[1]);
  }
  return map;
}

/** @param {string} root */
export async function meetingProject(root) {
  const identity = await projectIdentity(root);
  if (!identity) return;
  const { folder, revision } = identity;
  const files = await manifest(folder, revision);
  /** @param {string} term */
  async function search(term) {
    const hits = [];
    try {
      const data = await git(folder, [
        'grep',
        '--no-color',
        '--no-textconv',
        '-n',
        '-z',
        '-i',
        '-F',
        '-I',
        '-e',
        term,
        revision,
        '--',
        '.',
      ]);
      for (const row of data.split('\n')) {
        const [prefix, num, content] = row.split('\0');
        const path = prefix?.slice(revision.length + 1);
        if (!path || !files.has(path) || !num || !content) continue;
        hits.push(path + ':' + num + ' ' + content.slice(0, 240));
        if (hits.length === 15) break;
      }
    } catch (error) {
      if (!isRecord(error) || error.code !== 1) return 'Search limit reached. Try a more specific term.';
    }
    const names = [...files.keys()].filter((file) => file.toLowerCase().includes(term.toLowerCase())).slice(0, 12);
    return [...hits, ...names].join('\n') || 'No matching project files.';
  }

  return {
    folder,
    revision,
    /** @param {string} name @param {unknown} args */
    async call(name, args) {
      if (!isRecord(args)) return 'Invalid request.';
      if (
        name === 'project_search' &&
        typeof args.term === 'string' &&
        args.term.trim().length >= 2 &&
        args.term.length <= 100 &&
        !/[\0\n\r]/.test(args.term)
      )
        return search(args.term);
      if (
        name !== 'project_read' ||
        typeof args.path !== 'string' ||
        typeof args.line !== 'number' ||
        !Number.isSafeInteger(args.line) ||
        args.line < 1
      )
        return 'Invalid request.';
      const hash = files.get(args.path);
      if (!hash) return 'File not available in the meeting scope.';
      // An immutable blob selected from the manifest, never a path or a revision from the model.
      const content = await git(folder, ['cat-file', 'blob', hash]);
      if (content.includes('\0')) return 'Cannot read a binary file.';
      const start = Math.max(0, args.line - 10);
      return content
        .split(/\r?\n/)
        .slice(start, start + 40)
        .map((text, i) => args.path + ':' + (start + i + 1) + ' ' + text)
        .join('\n')
        .slice(0, 5000);
    },
  };
}
/** @typedef {NonNullable<Awaited<ReturnType<typeof meetingProject>>>} MeetingProject */

export const projectTools = [
  {
    type: 'function',
    name: 'project_search',
    description:
      'Find a literal identifier, keyword or filename in the approved Git snapshot. Returns relative paths with line numbers. Try short terms from the code.',
    inputSchema: { type: 'object', properties: { term: { type: 'string' } }, required: ['term'], additionalProperties: false },
  },
  {
    type: 'function',
    name: 'project_read',
    description: 'Read the lines around an exact path and 1-based line found by project_search in the same snapshot.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, line: { type: 'integer' } },
      required: ['path', 'line'],
      additionalProperties: false,
    },
  },
];
