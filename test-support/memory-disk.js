// The disk of the computer a viewer in memory is on (memory-viewer.js): the files a test puts there and the folders, those
// of its files and those it is told of — where its sessions run, its tabs are, its desks lie.

/** The home folder of who works at the computer. */
export const home = '/home/ann';
/** A path from the home folder (~/…) made whole, as the server makes it (server/files.js). @param {string} path */
export const wholePath = (path) => path.replace(/^~(?=\/)/, home);
/** The folder something is in. @param {string} path */
export const folderOf = (path) => path.slice(0, path.lastIndexOf('/'));
/** @param {string} path */
const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);
/** @param {string} path — of a folder: with the slash at its end or without it */
const trimmed = (path) => path.replace(/\/+$/, '');

/** @param {Readonly<Record<string, string>>} files — the text of each, by its path */
export function createMemoryDisk(files) {
  /** @type {Map<string, string>} */
  const texts = new Map();
  /** @type {Set<string>} */
  const folders = new Set();
  /** What is right in a folder, of some paths: their names, in order. @param {Iterable<string>} paths @param {string} folder */
  const namesIn = (paths, folder) => [...paths].filter((path) => folderOf(path) === folder).map(nameOf).sort();

  const disk = {
    /** A folder made, those it is in too. @param {string} folder */
    makeFolder(folder) {
      for (let path = trimmed(folder); path !== ''; path = folderOf(path)) folders.add(path);
    },
    /** A file written, its folder made. @param {string} path @param {string} text */
    write(path, text) {
      disk.makeFolder(folderOf(path));
      texts.set(path, text);
    },
    /** What is at a path, none where nothing is. @param {string} path @returns {'file' | 'folder' | undefined} */
    kindAt(path) {
      const whole = wholePath(path);
      if (texts.has(whole)) return 'file';
      return folders.has(trimmed(whole)) ? 'folder' : undefined;
    },
    /** The text of a file, none where there is no file. @param {string} path */
    textOf: (path) => texts.get(wholePath(path)),
    /** What is in a folder: its folders, then its files. @param {string} folder */
    entriesOf: (folder) => [
      ...namesIn(folders, trimmed(folder)).map((name) => ({ name, kind: 'folder' })),
      ...namesIn(texts.keys(), trimmed(folder)).map((name) => ({ name, kind: 'file' })),
    ],
    /**
     * The lines of the files in a folder that have what is looked for.
     * @param {string} folder @param {import('../public/model/project.js').SearchQuery} query
     * @returns {import('../public/model/project.js').Match[]}
     */
    linesWith(folder, { text, mode, caseSensitive, wholeWord }) {
      const words = mode === 'regex' ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(wholeWord ? `\\b(?:${words})\\b` : words, caseSensitive ? '' : 'i');
      return [...texts].flatMap(([path, content]) => {
        if (!path.startsWith(`${trimmed(folder)}/`)) return [];
        const lines = content.split('\n').map((line, at) => ({ path, line: at + 1, column: line.search(pattern) + 1, text: line }));
        return lines.filter(({ column }) => column > 0);
      });
    },
  };
  for (const [path, text] of Object.entries(files)) disk.write(path, text);
  return disk;
}
