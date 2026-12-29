// @ts-check
// The changed files of a branch as a tree of their folders. Folders that hold nothing but one another are one: src/api/orders in
// a row of its own, not three.

/**
 * @template {{ path: string }} File
 * @typedef {{ kind: 'file', name: string, path: string, file: File }} FileNode
 */
/**
 * @template {{ path: string }} File
 * @typedef {{ kind: 'folder', name: string, path: string, files: readonly File[], children: readonly ChangeNode<File>[] }} FolderNode — files:
 *   all in it, at any depth
 */
/**
 * @template {{ path: string }} File
 * @typedef {FileNode<File> | FolderNode<File>} ChangeNode
 */

/**
 * @template {{ path: string }} File
 * @param {readonly File[]} files
 * @returns {readonly ChangeNode<File>[]} — the folders first, both by name
 */
export function treeOf(files) {
  return childrenOf(files, '');
}

/**
 * The files in the order in which the tree has them, from its top.
 * @template {{ path: string }} File
 * @param {readonly ChangeNode<File>[]} nodes
 * @returns {readonly File[]}
 */
export function filesInOrder(nodes) {
  return nodes.flatMap((node) => (node.kind === 'file' ? [node.file] : filesInOrder(node.children)));
}

/**
 * @template {{ path: string }} File
 * @param {readonly File[]} files — all under the folder
 * @param {string} folder — its path with a slash at its end; "" for the top one
 * @returns {readonly ChangeNode<File>[]}
 */
function childrenOf(files, folder) {
  /** @type {FileNode<File>[]} */
  const own = [];
  /** @type {Map<string, File[]>} */
  const folders = new Map();
  for (const file of files) {
    const slash = file.path.indexOf('/', folder.length);
    if (slash === -1) {
      own.push({ kind: 'file', name: file.path.slice(folder.length), path: file.path, file });
      continue;
    }
    const path = file.path.slice(0, slash);
    const inside = folders.get(path);
    if (inside === undefined) folders.set(path, [file]);
    else inside.push(file);
  }
  const nodes = [...folders].map(([path, inside]) => folderNode(path, path.slice(folder.length), inside));
  return [...nodes.toSorted(byName), ...own.toSorted(byName)];
}

/**
 * @template {{ path: string }} File
 * @param {string} path
 * @param {string} name
 * @param {readonly File[]} files
 * @returns {FolderNode<File>}
 */
function folderNode(path, name, files) {
  const children = childrenOf(files, `${path}/`);
  const [only] = children;
  if (children.length === 1 && only?.kind === 'folder') return { ...only, name: `${name}/${only.name}` };
  return { kind: 'folder', name, path, files, children };
}

/** @param {{ name: string }} one @param {{ name: string }} other */
function byName(one, other) {
  return one.name.localeCompare(other.name, 'en', { sensitivity: 'base', numeric: true }) || (one.name < other.name ? -1 : 1);
}
