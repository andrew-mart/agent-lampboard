// @ts-check
// Paths compared, however each is written: those of the viewer's computer, and those of another one whose files open here. The
// shape of a path tells whether it is from Windows, where a folder may be written in any case. On Linux ~/App and ~/app are two.
// To a Mac they are one, as a rule, and its paths look like those of Linux: the viewer, which knows what it runs on, asks
// server/folders.js about the folders of its own computer.

/**
 * What a path is known by: with forward slashes, none at the end, and in one case if it is from Windows, that is from a drive or
 * from a share (\\server\…).
 * @param {string} path
 */
export function pathKey(path) {
  const slashed = path.replaceAll('\\', '/').replace(/\/+$/, '');
  return /^(?:[a-z]:(?:\/|$)|\/\/)/i.test(slashed) ? slashed.toLowerCase() : slashed;
}

/**
 * Whether two paths lead to one file, by how they are written.
 * @param {string} one
 * @param {string} other
 */
export function samePath(one, other) {
  return pathKey(one) === pathKey(other);
}

/**
 * Whether a path is in a folder, at any depth, or is the folder itself.
 * @param {string} folder
 * @param {string} path
 */
export function holdsPath(folder, path) {
  return `${pathKey(path)}/`.startsWith(`${pathKey(folder)}/`);
}
