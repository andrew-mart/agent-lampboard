// @ts-check
// A session's project in the side panel: its folders as a tree — a folder opens in place, shown at once from what was
// read ahead under the one opened before it, read again then and drawn anew if it changed — and its text searched, by text or pattern, case and whole word as asked; a match opens its file at its line, a file opens in
// the panel. The search shows in place of the tree while there is something to search for. A name looked up in a file's
// code shows its definitions first, then its uses (name-lookup.js). A file downloads as it is, a folder as a zip;
// files picked for a folder upload into it, the folder shown as it is then. Both stand over the tree — the panel puts
// them in its head — and go by what is chosen in it — a folder clicked, the file shown: the download gives it, the
// upload goes into the folder chosen or the one holding the file; with nothing chosen in the project, the project's own
// folder. The tree's rows carry no buttons of their own. One by a name
// already there is asked about: replace the file there — named as it was or as it came, when the names differ only in
// case — upload it under a name of its own, or skip it. An upload tells how far it got as it goes, under the search: of
// how many picked, and its share of the file's length. A download is the browser's own, into its downloads, its
// progress told there: the page does not hold the file meanwhile, which a tablet's page could not keep for a big one.
// The clock over the tree lists every folder in it by date modified, the latest first — the folders first still — or,
// pressed again, by name; the page keeps the choice.
import { formatBytes } from '../model/format.js';
import { builtFolders, pathFrom } from '../model/project.js';
import { h, isEnterMeant } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/project.js').SearchQuery} SearchQuery
 * @typedef {import('../model/project.js').FolderListing} FolderListing
 * @typedef {import('../model/project.js').FolderOrder} FolderOrder
 * @typedef {import('../model/project.js').SearchFound} SearchFound
 * @typedef {import('../model/project.js').Match} Match
 * @typedef {import('../model/name-lookup.js').NameFound} NameFound
 * @typedef {import('../model/name-lookup.js').NameAsked} NameAsked — a name looked up in the code, and what of it
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {import('../model/project.js').UploadOutcome} UploadOutcome
 * @typedef {{ address: (path: string, kind: 'file' | 'folder') => string, upload: (folder: string, file: File, name: string, existing: 'keep' | 'replace', progress: (sent: number) => void) => Promise<UploadOutcome> }} Transfer
 *   — address: where a file, or a folder as a zip, downloads from — the browser downloads it from there; upload: a
 *   file into a folder under a name, one by that name there kept — the upload refused — or replaced, its bytes sent so
 *   far told as they go
 * @typedef {{ path: string, kind: 'file' | 'folder', saved: string }} Downloaded — a file, or a folder as a zip, to
 *   download; saved: the name it is saved under
 * @typedef {{ kind: 'upload', name: string, existing: 'keep' | 'replace' } | { kind: 'skip' }} UploadAnswer — what to do
 *   with a file whose name is there already
 * @typedef {{ name: () => Promise<string | undefined>, open: () => void }} BranchThere — name: of the branch checked out in the folder now,
 *   none outside a repository; open: what it changed into the panel
 * @typedef {{ root: string, key?: string, ofBranch?: BranchThere | undefined, listFolder: (path: string, order: FolderOrder) => Promise<FolderListing | undefined>, search: (query: SearchQuery) => Promise<SearchFound | undefined>, lookUp: (asked: NameAsked) => Promise<NameFound | undefined>, openFile: (target: FileTarget) => void, iconOf: import('./file-icons.js').IconOf, transfer: Transfer, order: { value: () => FolderOrder, choose: (order: FolderOrder) => void } }} ProjectSource
 *   — root: the project's folder, the session's; key: how its files are listed, when otherwise than any folder's are —
 *   those of a folder opened by its path (browse.js); lookUp: a name in a file's code, in its project; openFile: a file into the panel, at a line or not; iconOf: a file's or
 *   folder's icon; transfer: its files downloaded and uploaded; order: how the tree is listed, as the page keeps it
 */

/** @type {Readonly<Record<string, string>>} */
const refusals = {
  'not-absolute': 'The folder is not an absolute path.',
  'not-found': 'The folder is not there: deleted, or renamed.',
  'not-a-folder': 'This is a file, not a folder.',
  outside: 'The folder is not in those the viewer opens by their path.',
  'no-access': 'The viewer may not read the folder.',
  'computer-away': 'The computer the folder is on does not answer.',
  'bad-pattern': 'The pattern is not one git can read.',
  'no-git': "git is not installed on the viewer's computer: there is no search.",
};

/** Why a file was not uploaded. */
/** @type {Readonly<Record<'too-large' | 'bad-name' | 'failed' | 'no-answer', string>>} */
const uploadRefusals = {
  'too-large': 'too big',
  'bad-name': 'a name no folder can hold',
  failed: 'the viewer did not take it',
  'no-answer': 'the viewer did not answer, and it may be there all the same',
};
/** Why a file, or a folder's zip, was not downloaded. */
/** @type {Readonly<Record<'not-found' | 'too-large' | 'failed', string>>} */

/** A search waits this long after the last key, so a word typed is searched once. */
const typingMs = 350;
/** A folder read for longer than this says so in its place: one of very many files is long in dating. */
const slowReadMs = 400;
/** How many levels under a folder opened — the project's, as the tree opens — are read ahead, so they open at once. */
const aheadLevels = 2;
/** How many folders are read ahead at most each time: a folder of very many is not read through. */
const aheadFolders = 40;

/**
 * @param {ProjectSource} source
 * @param {() => void} onChosen what is chosen in the tree changed: a folder clicked, a file shown
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ element: HTMLElement, actions: HTMLElement, reload: () => Promise<void>, summary: () => string | undefined, showName: (asked: NameAsked, found: NameFound) => () => void, select: (path: string) => void, chosen: () => { path: string, kind: 'folder' | 'file' } }}
 *   — actions: what its branch changed, the download and the upload, to stand over the tree; reload: the tree read again, and the search done again; summary: the project's folder, for the panel's header;
 *   showName: a name looked up in a file's code, in place of a search's matches — where it is defined and used; what it
 *   returns puts back the search it took the place of; select: the file shown beside the tree, marked in it; chosen: what is chosen in the project — a folder
 *   clicked, the file shown — else the project's folder
 */
export function createProjectView({ root, ofBranch, listFolder, search, lookUp, openFile, iconOf, transfer, order }, onChosen, overlays) {
  const separator = root.includes('\\') ? '\\' : '/';
  const field = h('input', { className: 'project-query', attrs: { type: 'search', placeholder: 'Search the project', 'aria-label': 'Search the project', enterkeyhint: 'search', autocomplete: 'off', spellcheck: 'false' } });
  const caseToggle = toggle('Aa', 'Match case');
  const wordToggle = toggle('ab', 'Whole words');
  const patternToggle = toggle('.*', 'A pattern (extended regular expression)');
  const results = h('div', { className: 'project-results' });
  results.hidden = true;
  const tree = h('ul', { className: 'project-tree' });
  const rootName = root.replace(/[\\/]$/, '').split(/[\\/]/).pop() ?? root;
  const picker = h('input', { className: 'project-picker', attrs: { type: 'file', multiple: '', hidden: '', 'aria-hidden': 'true' } });
  const told = h('div', { className: 'project-transfer', attrs: { hidden: '' } });
  const chosenDownload = downloadLink({ path: root, kind: 'folder', saved: `${rootName}.zip` });
  const chosenUpload = uploadButton(`Upload files into ${rootName}`, () => chosenFolder());
  const element = h('div', { className: 'project' }, [h('div', { className: 'project-search' }, [field, caseToggle, wordToggle, patternToggle]), told, picker, results, tree]);
  // how the tree is listed: by name, or — pressed — by date modified
  const sorting = h('button', { className: 'icon-button project-order', attrs: { type: 'button' } }, [icon('clock-down')]);
  const showOrder = () => {
    const byDate = order.value() === 'modified';
    const label = byDate ? 'Listed by date modified, the latest first: list by name' : 'List by date modified, the latest first';
    sorting.title = label;
    sorting.setAttribute('aria-label', label);
    sorting.setAttribute('aria-pressed', String(byDate));
  };
  showOrder();
  // over the tree, apart from it: the panel puts them in its head
  const changes = h('button', { className: 'icon-button project-changes', title: 'What its branch changed', attrs: { type: 'button', 'aria-label': 'What its branch changed', hidden: '' } }, [icon('branch')]);
  changes.addEventListener('click', () => ofBranch?.open());
  const showBranch = async () => {
    const branch = await ofBranch?.name();
    changes.hidden = branch === undefined;
    if (branch !== undefined) changes.title = `What its branch changed: ${branch}`;
  };
  const actions = h('span', { className: 'project-over' }, [changes, sorting, chosenDownload, chosenUpload]);
  /** The folders open in the tree, by their paths. */
  /** @type {Set<string>} */
  const open = new Set();
  /** The latest search asked: an earlier one's answer coming later is dropped. */
  let searches = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let typing;
  /** The name shown in place of a search's matches, looked up in a file's code. A search typed is for text. */
  /** @type {NameAsked | undefined} */
  let named;
  /** What is chosen in the tree — a folder clicked, the file shown beside it — marked there. */
  /** @type {{ path: string, kind: 'folder' | 'file' } | undefined} */
  let selected;
  /** The folders read — open, or read ahead — by their paths: the tree is drawn from them. */
  /** @type {Map<string, FolderListing>} */
  const listings = new Map();
  /** The folders being read now: one asked for twice meanwhile is read once. */
  /** @type {Map<string, Promise<FolderListing | undefined>>} */
  const reading = new Map();

  const childOf = (/** @type {string} */ folder, /** @type {string} */ name) => `${folder.replace(/[\\/]$/, '')}${separator}${name}`;

  /**
   * A file, or a folder as a zip, downloaded by the browser under its own name, into its downloads. The download over
   * the tree is pointed again at what is chosen as that changes (pointDownload).
   * @param {Downloaded} target
   */
  function downloadLink({ path, kind, saved }) {
    const title = kind === 'file' ? `Download ${saved}` : `Download ${saved.replace(/\.zip$/, '')} as a zip`;
    return h('a', { className: 'icon-button project-download', title, attrs: { href: transfer.address(path, kind), download: saved, 'aria-label': title } }, [icon('download')]);
  }

  /**
   * The files picked go into a folder: the one it gives as it is pressed.
   * @param {string} title @param {() => string} folder
   */
  function uploadButton(title, folder) {
    const button = h('button', { className: 'icon-button project-upload', title, attrs: { type: 'button', 'aria-label': title } }, [icon('upload')]);
    button.addEventListener('click', () => {
      pickingFor = folder();
      picker.value = '';
      picker.click();
    });
    return button;
  }

  /** The folder files are picked for. */
  let pickingFor = root;
  /** @param {string} path — a folder or a file in the project, as the panel names it: from the project's name */
  const pathLabel = (path) => (path === root ? rootName : `${rootName}/${pathFrom(root, path).replaceAll('\\', '/')}`);
  /** Whether a path is the project's folder or under it, either kind of slashes. @param {string} path */
  const inProject = (path) => {
    const plain = (/** @type {string} */ one) => one.replaceAll('\\', '/').replace(/\/$/, '');
    return plain(path) === plain(root) || plain(path).startsWith(`${plain(root)}/`);
  };
  /**
   * What the buttons over the tree are for: the folder or file chosen in the project, else the project's folder.
   * @returns {{ path: string, kind: 'folder' | 'file' }}
   */
  const chosenItem = () => (selected !== undefined && inProject(selected.path) ? selected : { path: root, kind: 'folder' });
  /** The folder the upload over the tree goes into: the one chosen, or the one holding the file chosen. */
  const chosenFolder = () => {
    const item = chosenItem();
    return item.kind === 'folder' ? item.path : item.path.replace(/[\\/][^\\/]*$/, '');
  };
  /**
   * What the download over the tree gives: what is chosen — a folder as a zip, a file as it is — under its name.
   * @returns {Downloaded}
   */
  const chosenTarget = () => {
    const { path, kind } = chosenItem();
    const name = path === root ? rootName : (path.split(/[\\/]/).pop() ?? path);
    return { path, kind, saved: kind === 'file' ? name : `${name}.zip` };
  };
  /** The download over the tree pointed at what is chosen. */
  const pointDownload = () => {
    const { path, kind, saved } = chosenTarget();
    chosenDownload.setAttribute('href', transfer.address(path, kind));
    chosenDownload.setAttribute('download', saved);
    chosenDownload.title = kind === 'file' ? `Download ${pathLabel(path)}` : `Download ${pathLabel(path)} as a zip`;
    chosenDownload.setAttribute('aria-label', chosenDownload.title);
  };
  /** What is chosen marked in the tree, and the buttons over it pointed at it. */
  const markChosen = () => {
    for (const row of tree.querySelectorAll('.project-entry')) row.classList.toggle('selected', row.getAttribute('title') === selected?.path);
    pointDownload();
    chosenUpload.title = `Upload files into ${pathLabel(chosenFolder())}`;
    chosenUpload.setAttribute('aria-label', chosenUpload.title);
    onChosen();
  };
  /** @param {string} words */
  const tell = (words) => {
    told.hidden = false;
    told.replaceChildren(words);
  };
  /**
   * A question about a file in the line under the search, until one of its choices is pressed or Escape leaves it. The
   * first of what is to press or to fill in has the focus.
   * @param {readonly Node[]} question @param {() => void} onEscape
   */
  const ask = (question, onEscape) => {
    told.replaceChildren(...question);
    overlays.open(told, {
      closesOn: 'escape',
      onClose: (by) => {
        if (by === 'escape') onEscape();
      },
    });
    const first = told.querySelector('button, input');
    if (first instanceof window.HTMLElement) first.focus();
  };
  /**
   * A choice of what to do with a file whose name is there, the answer once one is pressed.
   * @param {string} words @param {string} title @param {string} className @param {() => void} answer
   */
  const choice = (words, title, className, answer) => {
    const button = h('button', { className: `project-transfer-choice ${className}`, text: words, title, attrs: { type: 'button' } });
    button.addEventListener('click', () => {
      overlays.close(told);
      answer();
    });
    return button;
  };
  /**
   * What to do with a file whose name is there already: replace the file there, or keep it and skip this one, as Escape
   * does too. A name told from the one there only by its case — on Windows, on a Mac — names the file replaced as chosen:
   * as it was there, or as it came.
   * @param {string} name — the file's @param {string} there — the name the folder holds it by @param {string} folder
   * @returns {Promise<UploadAnswer>}
   */
  const askAbout = (name, there, folder) =>
    new Promise((answer) => {
      /** @param {string} words @param {string} named */
      const replaceAs = (words, named) => choice(words, `Replace the ${there} there with this one, named ${named}`, 'project-transfer-replace', () => answer({ kind: 'upload', name: named, existing: 'replace' }));
      const replace = there === name ? [replaceAs('Replace', name)] : [replaceAs(there, there), replaceAs(name, name)];
      const skipIt = () => answer({ kind: 'skip' });
      const skip = choice('Skip', `Keep the ${there} there, and not upload this one`, 'project-transfer-skip', skipIt);
      const rename = choice('Rename', 'Upload this one under another name', 'project-transfer-rename', () => {
        void askName(name, folder, skip).then((named) => (named === undefined ? askWhat() : answer({ kind: 'upload', name: named, existing: 'keep' })));
      });
      const question = there === name ? `Replace ${name} in ${pathLabel(folder)}?` : `Replace ${there} in ${pathLabel(folder)}, named:`;
      const askWhat = () => ask([h('span', { className: 'project-transfer-question', text: question }), ...replace, rename, skip], skipIt);
      askWhat();
    });
  /**
   * The name to upload a file under instead, the one it came by offered to change: the name once Upload or Enter is
   * pressed.
   * @param {string} name @param {string} folder @param {HTMLElement} skip — the file skipped instead
   * @returns {Promise<string | undefined>} — none: Escape, back to what was asked before
   */
  const askName = (name, folder, skip) =>
    new Promise((answer) => {
      const field = h('input', { className: 'project-transfer-name', attrs: { type: 'text', value: name, 'aria-label': `A name to upload ${name} under`, autocomplete: 'off', spellcheck: 'false' } });
      field.addEventListener('keydown', (event) => {
        if (!isEnterMeant(event)) return;
        event.preventDefault();
        upload.click();
      });
      const upload = choice('Upload', 'Upload it under this name', 'project-transfer-upload', () => answer(field.value));
      ask([h('span', { className: 'project-transfer-question', text: `Upload ${name} into ${pathLabel(folder)} as` }), field, upload, skip], () => answer(undefined));
      // the name before its extension, to type over
      field.setSelectionRange(0, name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length);
    });
  /**
   * A file uploaded under a name, asked about while one by that name is there: the name it went in by and how that
   * went, none when it was skipped. How far it got is told as it goes, and which of the files picked it is.
   * @param {string} folder @param {File} file @param {string} name @param {'keep' | 'replace'} existing
   * @param {{ at: number, of: number }} place — the file's among those picked, from 1
   * @returns {Promise<{ name: string, outcome: UploadOutcome } | undefined>}
   */
  const uploadOne = async (folder, file, name, existing, place) => {
    const going = `Uploading ${name}${place.of > 1 ? `, ${place.at} of ${place.of}` : ''} — `;
    const label = h('span', { className: 'project-transfer-going' });
    const bar = h('progress', { className: 'project-transfer-bar' });
    const show = (/** @type {number} */ sent) => {
      label.textContent = `${going}${howFar(sent, file.size)}`;
      fill(bar, sent, file.size);
    };
    show(0);
    told.hidden = false;
    told.replaceChildren(label, bar);
    const outcome = await transfer.upload(folder, file, name, existing, show);
    if (outcome.ok || outcome.error !== 'exists') return { name, outcome };
    const answer = await askAbout(name, outcome.name, folder);
    return answer.kind === 'skip' ? undefined : uploadOne(folder, file, answer.name, answer.existing, place);
  };
  /**
   * The files picked uploaded into the folder one after another, then the folder — open — shown as it is now.
   * @param {string} folder @param {readonly File[]} files
   */
  const uploadAll = async (folder, files) => {
    /** @type {string[]} */
    const uploaded = [];
    /** @type {string[]} */
    const refused = [];
    for (const [at, file] of files.entries()) {
      const done = await uploadOne(folder, file, file.name, 'keep', { at: at + 1, of: files.length });
      if (done === undefined) continue;
      if (done.outcome.ok) uploaded.push(done.name);
      else if (done.outcome.error !== 'exists') refused.push(`${done.name}: ${uploadRefusals[done.outcome.error]}`);
    }
    tell([...(uploaded.length === 0 ? [] : [`Uploaded ${uploaded.join(', ')} into ${pathLabel(folder)}`]), ...(refused.length === 0 ? [] : [`Not uploaded — ${refused.join('; ')}`])].join('. ') || 'Nothing uploaded.');
    if (folder !== root) open.add(folder);
    await readAgain([folder]);
    drawTree();
  };
  picker.addEventListener('change', () => void uploadAll(pickingFor, [...(picker.files ?? [])]));

  /**
   * The folder read from the viewer now, kept; none when the viewer did not answer — what was kept stays.
   * @param {string} folder
   * @returns {Promise<FolderListing | undefined>}
   */
  const read = (folder) => {
    const already = reading.get(folder);
    if (already !== undefined) return already;
    // listed as the tree is listed now: an answer listed otherwise — the order changed meanwhile — is not kept
    const sortedAs = order.value();
    const asked = listFolder(folder, sortedAs).then((listing) => {
      if (reading.get(folder) === asked) reading.delete(folder);
      if (listing !== undefined && sortedAs === order.value()) listings.set(folder, listing);
      return listing;
    });
    reading.set(folder, asked);
    return asked;
  };
  /**
   * The folder as kept, read first if it was not.
   * @param {string} folder
   */
  const listingOf = async (folder) => listings.get(folder) ?? (await read(folder));
  /**
   * Reads ahead the folders under this one not read yet, so they open at once: so many levels down, so many folders at
   * most, none of what is installed or built — opened seldom, holding very many: read when opened.
   * @param {string} folder
   */
  const readAhead = async (folder) => {
    let level = [folder];
    let left = aheadFolders;
    for (let depth = 0; depth < aheadLevels && level.length > 0 && left > 0; depth++) {
      const read = await Promise.all(level.map(async (path) => ({ path, listing: await listingOf(path) })));
      // the folders take turns: one of very many does not take every place from the others
      level = takeTurns(
        read.map(({ path, listing }) => (listing?.ok === true ? listing.entries.filter((entry) => entry.kind === 'folder' && !builtFolders.has(entry.name)).map((entry) => childOf(path, entry.name)) : [])),
        left,
      );
      left -= level.length;
    }
    await Promise.all(level.map(listingOf));
  };

  /**
   * The folder's entries as rows of the tree, its open folders' entries under them — as kept.
   * @param {string} folder
   * @param {number} depth
   * @returns {HTMLElement[]}
   */
  const rowsOf = (folder, depth) => {
    const listing = listings.get(folder);
    if (listing === undefined || !listing.ok) return [h('li', { className: 'project-note', text: listing === undefined ? 'Could not get the folder from the viewer.' : refusals[listing.error] ?? '' })];
    const rows = listing.entries.map((entry) => {
        const path = childOf(folder, entry.name);
        const row = h('button', { className: 'project-entry', title: path, attrs: { type: 'button', 'data-depth': String(depth), 'data-kind': entry.kind } }, [iconOf(entry.name, entry.kind, open.has(path)), entry.name]);
        row.style.setProperty('--depth', String(depth));
        const item = h('li', { className: 'project-item' }, [row]);
        row.classList.toggle('selected', path === selected?.path);
        if (entry.kind === 'file') {
          row.addEventListener('click', () => openFile({ path, line: undefined, endLine: undefined }));
          return [item];
        }
        row.classList.toggle('open', open.has(path));
        row.setAttribute('aria-expanded', String(open.has(path)));
        row.addEventListener('click', () => {
          selected = { path, kind: 'folder' };
          markChosen();
          void flip(path);
        });
        return [item, ...(open.has(path) ? rowsOf(path, depth + 1) : [])];
    });
    return [...rows.flat(), ...(listing.more ? [h('li', { className: 'project-note', text: 'The folder holds more than is shown.' })] : [])];
  };
  const drawTree = () => {
    tree.replaceChildren(...rowsOf(root, 0));
  };
  /**
   * The folders read again from the viewer, all at once — the project's and those open — then the tree drawn anew if
   * any changed.
   * @param {readonly string[]} folders
   */
  const readAgain = async (folders) => {
    const before = folders.map((folder) => JSON.stringify(listings.get(folder)));
    const now = await Promise.all(folders.map(read));
    if (now.some((listing, at) => listing !== undefined && JSON.stringify(listing) !== before[at])) drawTree();
  };
  /** @param {string} path */
  const flip = async (path) => {
    if (open.has(path)) {
      open.delete(path);
      drawTree();
      return;
    }
    open.add(path);
    // read ahead it opens at once; what it holds now comes after
    if (listings.has(path)) drawTree();
    await readAgain([path]);
    await readAhead(path);
  };

  /**
   * @param {SearchQuery} query
   * @param {NameAsked | undefined} name — the name the query is for, when one was looked up
   */
  const setSearch = ({ text, mode, caseSensitive, wholeWord }, name) => {
    named = name;
    field.value = text;
    caseToggle.setAttribute('aria-pressed', String(caseSensitive));
    wordToggle.setAttribute('aria-pressed', String(wholeWord));
    patternToggle.setAttribute('aria-pressed', String(mode === 'regex'));
  };
  /** @returns {SearchQuery} */
  const query = () => ({ text: field.value, mode: pressed(patternToggle) ? 'regex' : 'text', caseSensitive: pressed(caseToggle), wholeWord: pressed(wordToggle) });
  /** What is searched for — a text, or the name shown — searched for again. */
  const runSearch = async () => {
    clearTimeout(typing);
    const asked = query();
    const turn = ++searches;
    tree.hidden = asked.text !== '';
    results.hidden = asked.text === '';
    if (asked.text === '') return;
    results.replaceChildren(noteRow('Searching…'));
    const name = named;
    const show = name === undefined ? drawMatches(await search(asked)) : drawName(name, await lookUp(name));
    if (turn === searches) results.replaceChildren(...show);
  };
  /** @param {SearchFound | undefined} found @returns {HTMLElement[]} */
  const drawMatches = (found) => (found?.ok === true ? [foundRow(found.matches, found.more), ...filesOf(found.root, found.matches, markerOf(query()))] : [refusalRow(found)]);
  /**
   * Where a name is defined, then where it is used — after what implements it, when that was asked.
   * @param {NameAsked} asked
   * @param {NameFound | undefined} found
   * @returns {HTMLElement[]}
   */
  const drawName = ({ intent }, found) => {
    if (found?.ok !== true) return [refusalRow(found)];
    const marker = markerOf(query());
    const first = intent === 'implementations' ? found.implementations : [];
    const isShown = (/** @type {Match} */ match) => first.some((one) => one.path === match.path && one.line === match.line);
    const definitions = found.definitions.filter((match) => !isShown(match));
    const uses = found.uses.filter((match) => !isShown(match));
    const why = found.by === 'words' ? byWordsNotes[found.why] : undefined;
    return [
      foundRow([...first, ...definitions, ...uses], found.more),
      ...(why === undefined ? [] : [h('div', { className: 'project-note project-by-words', text: why })]),
      ...(first.length === 0 ? [] : [section(first.length > 1 ? 'Implementations' : 'Implementation', filesOf(found.root, first, marker))]),
      ...(first.length > 0 && definitions.length === 0 ? [] : [section(definitions.length > 1 ? 'Definitions' : 'Definition', definitions.length === 0 ? [noteRow(noDefinition)] : filesOf(found.root, definitions, marker))]),
      section('Uses', uses.length === 0 ? [noteRow('None.')] : filesOf(found.root, uses, marker)),
    ];
  };

  /**
   * Matches by file, each file's name opening it, each match opening its file at its line.
   * @param {string} from — the folder searched: the files are told by their paths from it
   * @param {readonly Match[]} matches
   * @param {RegExp | undefined} marker
   * @returns {HTMLElement[]}
   */
  const filesOf = (from, matches, marker) => {
    /** @type {Map<string, Match[]>} */
    const byFile = new Map();
    for (const match of matches) byFile.set(match.path, [...(byFile.get(match.path) ?? []), match]);
    const files = [...byFile].map(([path, matches]) =>
      h('section', { className: 'project-file' }, [
        h('button', { className: 'project-file-name', title: path, attrs: { type: 'button' } }, [iconOf(path.split(/[\\/]/).pop() ?? path, 'file', false), pathFrom(from, path)]),
        ...matches.map((match) => {
          const line = h('button', { className: 'project-match', title: `${path}:${match.line}`, attrs: { type: 'button' } }, [h('span', { className: 'project-line', text: String(match.line) }), lineWithMatch(match.text, marker)]);
          line.addEventListener('click', () => openFile({ path, line: match.line, endLine: undefined }));
          return line;
        }),
      ]),
    );
    for (const fileName of files.map((file) => file.querySelector('.project-file-name'))) {
      fileName?.addEventListener('click', () => openFile({ path: fileName.getAttribute('title') ?? '', line: undefined, endLine: undefined }));
    }
    return files;
  };

  field.addEventListener('input', () => {
    named = undefined;
    clearTimeout(typing);
    typing = setTimeout(() => void runSearch(), typingMs);
  });
  field.addEventListener('keydown', (event) => {
    if (isEnterMeant(event)) void runSearch();
  });
  for (const button of [caseToggle, wordToggle, patternToggle]) {
    button.addEventListener('click', () => {
      named = undefined;
      button.setAttribute('aria-pressed', String(!pressed(button)));
      void runSearch();
    });
  }

  sorting.addEventListener('click', () => {
    order.choose(order.value() === 'modified' ? 'name' : 'modified');
    showOrder();
    // what was read is listed the other way: read again, as the tree shows it now, then ahead
    listings.clear();
    reading.clear();
    void readAgain([root, ...open]).then(() => readAhead(root));
  });

  return {
    element,
    actions,
    reload: async () => {
      void showBranch();
      // a search asked while the tree is read is not done twice
      const searching = field.value !== '';
      if (listings.has(root)) drawTree();
      const slow = setTimeout(() => {
        if (!listings.has(root)) tree.replaceChildren(h('li', { className: 'project-note', text: 'Reading the folder…' }));
      }, slowReadMs);
      await readAgain([root, ...open]);
      clearTimeout(slow);
      drawTree();
      if (searching) await runSearch();
      await readAhead(root);
    },
    summary: () => root,
    chosen: chosenItem,
    select: (path) => {
      selected = { path, kind: 'file' };
      markChosen();
    },
    showName: (asked, found) => {
      const before = { query: query(), named };
      clearTimeout(typing);
      searches++;
      setSearch({ text: asked.place.name, mode: 'text', caseSensitive: true, wholeWord: true }, asked);
      tree.hidden = true;
      results.hidden = false;
      results.replaceChildren(...drawName(asked, found));
      return () => {
        setSearch(before.query, before.named);
        void runSearch();
      };
    },
  };
}

/** Said over a name's places found by the words, when a language server might tell more. */
/** @type {Readonly<Partial<Record<import('../model/name-lookup.js').WhyWords, string>>>} */
const byWordsNotes = {
  loading: 'Found by the words alone, names alike together: the language server is still reading the project. ↻ looks again.',
  slow: 'Found by the words alone, names alike together: the language server did not answer in time. ↻ asks it again.',
  failed: "Found by the words alone, names alike together: the language server is not running — the viewer's log tells why.",
  'not-trusted': 'Found by the words alone, names alike together: the language server would run the build files of this project, where no session has worked.',
};

/** Said where a name's definition would be. */
const noDefinition = 'None in the project: the name may come from a library, or be defined in a way not recognised.';

/** @param {string} text @returns {HTMLElement} */
function noteRow(text) {
  return h('div', { className: 'project-note', text });
}

/** Why there are no matches to show. @param {Extract<SearchFound, { ok: false }> | undefined} found @returns {HTMLElement} */
function refusalRow(found) {
  return noteRow(found === undefined ? 'Could not search: the viewer did not answer.' : (refusals[found.error] ?? ''));
}

/**
 * How many matches, in how many files — and whether the search stopped short of them all.
 * @param {readonly Match[]} matches
 * @param {boolean} more
 * @returns {HTMLElement}
 */
function foundRow(matches, more) {
  const files = new Set(matches.map((match) => match.path)).size;
  const counted = `${matches.length} ${matches.length === 1 ? 'match' : 'matches'} in ${files} ${files === 1 ? 'file' : 'files'}`;
  return h('div', { className: 'project-found', text: matches.length === 0 ? 'Nothing found' : more ? `${counted} — the first ones; there are more` : counted });
}

/**
 * @param {string} title
 * @param {readonly HTMLElement[]} content
 * @returns {HTMLElement}
 */
function section(title, content) {
  return h('section', { className: 'project-section' }, [h('div', { className: 'project-section-title', text: title }), ...content]);
}

/**
 * Where the asked text is in a line: the page's own reading of it, close to git's; a pattern JavaScript cannot read
 * marks nothing.
 * @param {SearchQuery} asked
 * @returns {RegExp | undefined}
 */
function markerOf(asked) {
  const body = asked.mode === 'regex' ? asked.text : asked.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    return new RegExp(asked.wholeWord ? `(?<!\\w)(?:${body})(?!\\w)` : body, asked.caseSensitive ? 'g' : 'gi');
  } catch {
    return undefined;
  }
}

/**
 * @param {string} text
 * @param {RegExp | undefined} marker
 * @returns {HTMLElement}
 */
function lineWithMatch(text, marker) {
  const line = h('span', { className: 'project-text' });
  let from = 0;
  for (const found of marker === undefined ? [] : text.matchAll(marker)) {
    if (found[0] === '') break;
    line.append(text.slice(from, found.index), h('mark', { text: found[0] }));
    from = found.index + found[0].length;
  }
  line.append(text.slice(from));
  return line;
}

/**
 * The lists' items taking turns — the first of each, then the second of each — up to so many.
 * @template T
 * @param {readonly (readonly T[])[]} lists
 * @param {number} limit
 * @returns {T[]}
 */
function takeTurns(lists, limit) {
  /** @type {T[]} */
  const taken = [];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let turn = 0; turn < longest && taken.length < limit; turn++) {
    for (const list of lists) {
      const item = list[turn];
      if (item !== undefined && taken.length < limit) taken.push(item);
    }
  }
  return taken;
}

/**
 * How far a transfer got: its share of the file's length, when there is a length to share, else the bytes so far — a
 * zip being made has no length yet.
 * @param {number} done — bytes
 * @param {number | undefined} total
 */
function howFar(done, total) {
  return total !== undefined && total > 0 ? `${Math.floor((done / total) * 100)}% of ${formatBytes(total)}` : `${formatBytes(done)} so far`;
}

/**
 * A transfer's bar filled as far as it got; with no length to fill, one going on without an end.
 * @param {HTMLProgressElement} bar
 * @param {number} done — bytes
 * @param {number | undefined} total
 */
function fill(bar, done, total) {
  if (total === undefined || total === 0) {
    bar.removeAttribute('value');
    bar.removeAttribute('max');
    return;
  }
  bar.max = total;
  bar.value = done;
}

/**
 * @param {string} label
 * @param {string} title
 * @returns {HTMLButtonElement}
 */
function toggle(label, title) {
  return h('button', { className: 'project-toggle', text: label, title, attrs: { type: 'button', 'aria-pressed': 'false', 'aria-label': title } });
}

/** @param {HTMLElement} button */
function pressed(button) {
  return button.getAttribute('aria-pressed') === 'true';
}
