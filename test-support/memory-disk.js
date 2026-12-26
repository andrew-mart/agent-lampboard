// The disk of the computer a viewer in memory is on (memory-viewer.js): the files a test puts there and the folders, those
// of its files and those it is told of — where its sessions run, its tabs are, its desks lie.

/** @param {Readonly<Record<string, string>>} files — the text of each, by its path */
export function createMemoryDisk(files) {
  /** @type {Set<string>} */
  const folders = new Set();
  /** @param {string} path */
  const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);
  /** @param {string} path — of a folder: with the slash at its end or without it */
  const trimmed = (path) => path.replace(/\/+$/, '');
  /** What is right in a folder, of some paths: their names, in order. @param {Iterable<string>} paths @param {string} folder */
  const namesIn = (paths, folder) => [...paths].filter((path) => path.slice(0, path.lastIndexOf('/')) === folder).map(nameOf).sort();

  const disk = {
    /** A folder made, those it is in too. @param {string} folder */
    makeFolder(folder) {
      for (let path = trimmed(folder); path !== ''; path = path.slice(0, path.lastIndexOf('/'))) folders.add(path);
    },
    /** What is at a path, none where nothing is. @param {string} path @returns {'file' | 'folder' | undefined} */
    kindAt(path) {
      if (files[path] !== undefined) return 'file';
      return folders.has(trimmed(path)) ? 'folder' : undefined;
    },
    /** The text of a file, none where there is no file. @param {string} path */
    textOf: (path) => files[path],
    /** What is in a folder: its folders, then its files. @param {string} folder */
    entriesOf: (folder) => [
      ...namesIn(folders, trimmed(folder)).map((name) => ({ name, kind: 'folder' })),
      ...namesIn(Object.keys(files), trimmed(folder)).map((name) => ({ name, kind: 'file' })),
    ],
  };
  for (const path of Object.keys(files)) disk.makeFolder(path.slice(0, path.lastIndexOf('/')));
  return disk;
}
