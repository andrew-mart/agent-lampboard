// @ts-check
// What a branch changed in a file, on a leaf of the side panel: the file before and after, compared (diff-editor.js), with all its
// edits as one or one of them, the way through the differences, and on to the next file of the list (changes-view.js). A new file, or a
// deleted one, has one version alone to show. The comparison is loaded when the first change is shown.
import { blamedVersions, choicesOf } from '../model/change-parts.js';
import { changedLines, lineAfter } from '../model/line-diff.js';
import { whyPartIsMissing } from './ask-viewer.js';
import { whyNoBlame } from './blame-runs.js';
import { createChangeBlame } from './change-blame.js';
import { openNameMenu } from './code-names.js';
import { h, isField } from './dom.js';
import { icon } from './icons.js';
import { panelButton } from './panel-button.js';
import { recall, remember } from './remembered.js';

/**
 * @typedef {import('../model/branch-changes.js').BranchChangesFound} BranchChangesFound
 * @typedef {import('../model/branch-changes.js').BranchCommit} BranchCommit
 * @typedef {import('../model/branch-changes.js').ChangedFile} ChangedFile
 * @typedef {import('../model/branch-changes.js').FileVersions} FileVersions
 * @typedef {import('../model/change-parts.js').ChangeChoice} ChangeChoice
 * @typedef {import('../model/code-name.js').CodeName} CodeName
 * @typedef {import('./changes-view.js').ChangesView} ChangesView
 * @typedef {import('./diff-editor.js').DiffShown} DiffShown
 * @typedef {import('./diff-editor.js').Side} Side
 * @typedef {import('./panel-trail.js').ReadingPlace} ReadingPlace
 */

/**
 * A file's change, as the panel goes to it.
 * @typedef {object} ChangeTarget
 * @property {ChangesView} of — the list that it is of
 * @property {string} path — from the repository's top folder
 * @property {number | undefined} line — of the file as it is now: come to by a name
 */

/** The files of a list have the two side by side from this width on. */
const minColumnsWidth = 760;
/** How the two are shown, each kept under its key; what stands there turns the default around. */
const keys = { columns: 'viewer.changeColumns', folded: 'viewer.changeFolded', wrapped: 'viewer.changeWrapped', blanks: 'viewer.changeBlanks', blame: 'viewer.changeBlame' };

/** @type {Readonly<Record<Extract<FileVersions, { ok: false }>['error'], string>>} */
const refusals = {
  binary: 'A binary file: there are no lines to compare.',
  'too-large': 'The file is too large to be compared here.',
  gone: 'The file was changed since the list was read. ↻ reads it again.',
  'not-a-repository': "The session's folder is not in a git repository any more.",
  'no-git': "git is not installed on the viewer's computer.",
  'no-branch': 'There is no such branch any more.',
  'no-commit': 'There is no such commit any more.',
  refused: 'git could not tell what the file was.',
};
const alike = 'No line differs: the file was renamed, or the ends of its lines or its mode were changed.';

/**
 * @param {object} parts
 * @param {import('./file-editor.js').OnName} parts.onName — a name in either version gone from
 * @param {(path: string) => void} parts.onGo — another file of the list
 * @param {(file: { path: string, line: number | undefined }) => void} parts.onFile — the file itself, at a line
 * @param {(message: string) => void} parts.say — a word to the reader, over the two
 * @param {() => Promise<Pick<typeof import('./diff-editor.js'), 'createDiffEditor'>>} [parts.loadDiff]
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createShownChange({ onName, onGo, onFile, say, loadDiff = () => import('./diff-editor.js') }, overlays) {
  // through the files of the list
  const previous = panelButton('chevron', 'Previous file', 'change-previous');
  const place = h('span', { className: 'change-place' });
  const next = panelButton('chevron', 'Next file', 'change-next');
  const viewed = h('button', { className: 'change-viewed', title: 'Viewed', attrs: { type: 'button', 'aria-label': 'Viewed' } }, [icon('check'), 'Viewed']);
  const openFile = panelButton('read', 'Open the file', 'change-open-file');
  const tools = h('span', { className: 'change-tools', attrs: { hidden: '' } }, [previous, place, next, viewed, openFile]);

  // which edits, how the two are shown, and through the differences
  const choiceField = h('select', { className: 'change-choice', attrs: { 'aria-label': 'Edits to show' } });
  const onlyChoice = h('span', { className: 'change-only' });
  const folds = h('button', { className: 'change-folds', attrs: { type: 'button' } });
  const blanks = toggle('eraser', 'Leave blanks out of account');
  const oneColumn = toggle('columns', 'Show the two in one column');
  const wrapped = toggle('wrap', 'Wrap long lines', 'in one column');
  const blame = toggle('blame', 'Blame');
  const find = panelButton('search', 'Find in the file (Ctrl+F)', 'change-find');
  const back = panelButton('down', 'Previous difference (Shift+F7)', 'change-back');
  const at = h('span', { className: 'change-at' });
  const on = panelButton('down', 'Next difference (F7)', 'change-on');
  const ways = h('span', { className: 'change-bar-ways' }, [folds, blanks, oneColumn, wrapped, blame, find, back, at, on]);
  const bar = h('div', { className: 'change-bar' }, [choiceField, onlyChoice, ways]);
  const before = h('span', { className: 'change-side change-side-before' });
  const after = h('span', { className: 'change-side change-side-after' });
  const sides = h('div', { className: 'change-sides' }, [before, after]);
  const said = h('div', { className: 'panel-message change-said', attrs: { hidden: '' } });
  const host = h('div', { className: 'change-host' });
  /** Whose the lines are, beside both versions. */
  const blameBeside = createChangeBlame(overlays);
  const element = h('div', { className: 'change-shown' }, [bar, sides, said, host, blameBeside.card]);

  /** @type {ChangeTarget | undefined} */
  let target;
  /** What the list told of the file when it was drawn: with the same told again, what is drawn stays. */
  let drawnAs = '';
  /** Which of its choices the reader picked: the first, unless it is there. @type {string | undefined} */
  let chosen;
  /** The versions drawn. @type {Extract<FileVersions, { ok: true }> | undefined} */
  let versions;
  /** Those read last: shown otherwise, they are not asked for again. @type {{ key: string, versions: FileVersions | undefined } | undefined} */
  let known;
  /** The one version that the file has, as it was read last. @type {Side | undefined} */
  let only;
  /** @type {DiffShown | undefined} */
  let diff;
  /** The versions drawn, as git is asked whose their lines are. @type {import('./change-blame.js').BlamedChange | undefined} */
  let blamed;
  /** The drawings asked for: one that comes once another was is for nobody. */
  let turns = 0;
  /** @type {() => void} */
  let unwatch = () => undefined;

  const isWide = () => element.clientWidth === 0 || element.clientWidth >= minColumnsWidth;
  /** Wrapped, long lines are in one column: side by side a line takes one row, and by that the two stand line against line. */
  const layout = () => (recall(keys.wrapped) === 'on' ? 'wrapped' : only === undefined && isWide() && recall(keys.columns) !== 'one' ? 'columns' : 'column');
  /** @returns {import('./diff-editor.js').DiffLook} — of one version nothing is alike, to be folded or left out */
  const look = () => ({ layout: layout(), isFolded: only === undefined && recall(keys.folded) === 'on', ignoresBlanks: only === undefined && recall(keys.blanks) === 'ignored' });
  const drawLook = () => {
    const { layout: now, ignoresBlanks } = look();
    for (const [button, isOn] of /** @type {const} */ ([[wrapped, now === 'wrapped'], [blanks, ignoresBlanks], [oneColumn, now !== 'columns']])) button.setAttribute('aria-pressed', String(isOn));
    for (const forTwo of [folds, blanks, oneColumn, back, at, on]) forTwo.hidden = only !== undefined;
    if (!isWide()) oneColumn.hidden = true;
  };
  /** Whether a press folds what is alike: as long as some of it is shown, though the rest is folded. */
  const isToFold = () => (diff === undefined ? !look().isFolded : diff.alike() !== 'folded');
  const drawFolds = () => {
    const press = isToFold()
      ? { icon: 'fold', says: 'Fold', does: 'Show only what differs, and a few lines around it' }
      : { icon: 'unfold', says: 'Unfold', does: 'Show the whole file again' };
    folds.replaceChildren(icon(press.icon), h('span', {}, [press.says, h('span', { className: 'change-folds-what', text: ' unchanged' })]));
    folds.title = press.does;
    folds.disabled = diff?.alike() === 'none';
  };
  drawFolds();

  /** The file as the list has it now. */
  const file = () => target?.of.file(target.path);
  /** All that is drawn of it. */
  const toldNow = () => {
    const [now, changes] = [file(), target?.of.changes()];
    return JSON.stringify([now?.mark, now?.edits, changes?.mode, changes?.base.sha, changes?.isCheckedOut]);
  };
  const drawTools = () => {
    const now = file();
    const changes = target?.of.changes();
    tools.hidden = target === undefined;
    if (target === undefined) return;
    const { path, of } = target;
    const { at: inList, of: all } = of.placeOf(path);
    previous.toggleAttribute('disabled', of.neighbour(path, -1) === undefined);
    next.toggleAttribute('disabled', of.neighbour(path, 1) === undefined);
    place.textContent = inList === undefined ? '' : `${inList} of ${all}`;
    viewed.setAttribute('aria-pressed', String(now !== undefined && of.review.isViewed(now)));
    viewed.disabled = now === undefined;
    openFile.hidden = now === undefined || now.status === 'deleted' || changes?.isCheckedOut !== true;
  };
  const drawAt = () => {
    const all = diff?.differences ?? 0;
    const come = diff?.at() ?? 0;
    at.textContent = all === 0 ? '' : come === 0 ? `${all} ${all === 1 ? 'difference' : 'differences'}` : `${come} of ${all}`;
    back.toggleAttribute('disabled', come <= 1);
    on.toggleAttribute('disabled', all === 0 || come === all);
  };
  /** @param {1 | -1} way */
  const step = (way) => {
    diff?.step(way);
    drawAt();
  };

  /** @param {boolean} isOn */
  const pressBlame = (isOn) => {
    blame.setAttribute('aria-pressed', String(isOn));
    blame.title = isOn ? 'Hide who last changed each line' : 'Blame: who last changed each line';
  };
  pressBlame(false);
  /** @returns {Promise<import('./change-blame.js').ChangeBlameOutcome>} */
  const showBlame = async () => {
    if (diff === undefined || blamed === undefined) return { kind: 'left' };
    pressBlame(true);
    const outcome = await blameBeside.show(diff, blamed);
    if (outcome.kind === 'none') pressBlame(false);
    return outcome;
  };
  const hideBlame = () => {
    blameBeside.leave();
    diff?.showBlame(undefined);
    pressBlame(false);
  };

  const letGo = () => {
    blameBeside.leave();
    blamed = undefined;
    diff?.dispose();
    diff = undefined;
    versions = undefined;
    host.replaceChildren();
    drawAt();
  };
  /** @param {string} message — in place of the comparison */
  const sayInstead = (message) => {
    letGo();
    said.textContent = message;
    said.hidden = false;
    sides.hidden = true;
    ways.hidden = true;
  };
  /**
   * @param {ChangesView} of
   * @param {ChangeChoice} choice
   * @param {string} key — tells them from any other
   * @returns {Promise<FileVersions | undefined>}
   */
  const versionsOf = async (of, { change }, key) => {
    if (known?.key === key) return known.versions;
    const read = await of.review.versions(change);
    known = read?.ok === true ? { key, versions: read } : undefined;
    return read;
  };

  /**
   * @param {{ line?: number | undefined, from?: number | undefined }} [where] - line: come to; from: the one at the top; neither: the
   *   first difference
   */
  const draw = async ({ line, from } = {}) => {
    const turn = ++turns;
    const [shownFile, changes] = [file(), target?.of.changes()];
    drawnAs = toldNow();
    drawTools();
    drawLook();
    if (target === undefined) return;
    const choices = shownFile === undefined || changes === undefined ? [] : choicesOf(shownFile.edits, changes.mode);
    const choice = choices.find((one) => keyOf(one) === chosen) ?? choices[0];
    drawChoices(choices, choice, shownFile, changes);
    if (shownFile === undefined || changes === undefined || choice === undefined) return sayInstead('The branch does not change this file any more.');
    if (choice.isSubmodule) return sayInstead(`A repository of its own in this one: ${whereModuleWent(choice.change)}.`);
    const key = JSON.stringify([target.of.key, target.of.review.asked(), choice.change]);
    const read = await versionsOf(target.of, choice, key);
    if (turn !== turns) return;
    if (read === undefined) return sayInstead('Could not get the file from the viewer.');
    if (!read.ok) return sayInstead(refusals[read.error]);
    if (read.before === read.after) return sayInstead(alike);
    const loaded = await loadDiff().catch(() => undefined);
    if (turn !== turns) return;
    if (loaded === undefined) return sayInstead(`The two cannot be compared: ${whyPartIsMissing}.`);
    letGo();
    only = onlyOneOf(read);
    drawLook();
    said.hidden = true;
    sides.hidden = false;
    ways.hidden = false;
    [before.textContent, after.textContent] = sidesNamed(choice, shownFile, changes, read.isNow);
    sides.classList.toggle('in-one', look().layout !== 'columns');
    const view = h('div', { className: 'change-view' });
    host.replaceChildren(view);
    const made = await loaded.createDiffEditor(view, { before: read.before, after: read.after, path: shownFile.path, only, look: look(), onName: goFrom, onMenu: offerWays, onMoved: drawAt, onUnfolded: drawFolds });
    if (turn !== turns) return made.dispose();
    diff = made;
    versions = read;
    const asked = blamedVersions(choice, shownFile.edits, changes);
    /** @param {Side} side */
    const toBlame = (side) => (asked[side] === undefined ? [] : [{ side, text: read[side], version: asked[side] }]);
    blamed = { key: JSON.stringify([key, asked]), versions: (only === undefined ? /** @type {const} */ (['before', 'after']) : [only]).flatMap(toBlame), review: target.of.review };
    blame.hidden = blamed.versions.length === 0;
    drawFolds();
    // the column is there before the lines are come to
    if (recall(keys.blame) === 'on') void showBlame();
    else pressBlame(false);
    if (line !== undefined) made.goTo(line, 'after');
    else if (from !== undefined) made.showFrom(from);
    else made.step(1);
    drawAt();
  };
  const redraw = () => draw({ from: diff?.lineAtTop() });

  /** @param {readonly ChangeChoice[]} choices @param {ChangeChoice | undefined} now @param {ChangedFile | undefined} of @param {BranchChangesFound | undefined} changes */
  const drawChoices = (choices, now, of, changes) => {
    const names = of === undefined || changes === undefined ? [] : choices.map((choice) => choiceNamed(choice, of, changes));
    choiceField.replaceChildren(...choices.map((choice, index) => h('option', { text: names[index] ?? '', attrs: { value: keyOf(choice) } })));
    if (now !== undefined) choiceField.value = keyOf(now);
    choiceField.hidden = choices.length < 2;
    onlyChoice.textContent = choices.length === 1 ? (names[0] ?? '') : '';
    onlyChoice.title = onlyChoice.textContent;
  };

  /** The file's own whole path. */
  const wholePath = () => {
    const changes = target?.of.changes();
    return target === undefined || changes === undefined ? undefined : `${changes.root}/${target.path}`;
  };
  /**
   * A name gone from. In the version before it is looked for where its line is now, if it is there still: the project is looked up
   * as it is on the disk.
   * @param {import('../model/name-lookup.js').NameIntent} intent @param {Side} side @param {CodeName} name @param {string} text
   */
  const goFrom = (intent, side, { name, line, column, owner, role }, text) => {
    const path = wholePath();
    if (path === undefined) return;
    const now = side === 'before' && versions?.isNow === true ? lineAfter(changedLines(versions.before.split('\n'), versions.after.split('\n')), line) : undefined;
    onName(intent, { name, path, line: now ?? line, column, owner, role, text: now === undefined ? text : (versions?.after ?? text) });
  };
  /** @param {{ x: number, y: number }} point @param {Side} side @param {CodeName} name @param {string} text */
  const offerWays = (point, side, name, text) => {
    openNameMenu({ at: point, name, onWay: (intent) => goFrom(intent, side, name, text), onClose: () => undefined }, overlays);
  };
  /** The line of the file itself that is at the top of the view, as it is asked for. */
  const lineNow = () => (versions?.isNow === true ? diff?.lineAtTop() : undefined);

  /** @param {1 | -1} way */
  const goOn = (way) => {
    const path = target === undefined ? undefined : target.of.neighbour(target.path, way);
    if (path !== undefined) onGo(path);
  };
  previous.addEventListener('click', () => goOn(-1));
  next.addEventListener('click', () => goOn(1));
  viewed.addEventListener('click', () => {
    const now = file();
    if (target === undefined || now === undefined) return;
    const { of, path } = target;
    const isViewed = !of.review.isViewed(now);
    void of.setViewed([now], isViewed).then(drawTools);
    // it is out of the list that has only what is left: on to the next there
    if (isViewed && of.placeOf(path).at === undefined) goOn(of.neighbour(path, 1) === undefined ? -1 : 1);
  });
  openFile.addEventListener('click', () => {
    const path = wholePath();
    if (path !== undefined) onFile({ path, line: lineNow() });
  });
  choiceField.addEventListener('change', () => {
    chosen = choiceField.value;
    void draw();
  });
  find.addEventListener('click', () => diff?.find());
  back.addEventListener('click', () => step(-1));
  on.addEventListener('click', () => step(1));
  folds.addEventListener('click', () => {
    remember(keys.folded, isToFold() ? 'on' : '');
    void redraw();
  });
  for (const [button, key, turned] of /** @type {const} */ ([[blanks, keys.blanks, 'ignored'], [wrapped, keys.wrapped, 'on']])) {
    button.addEventListener('click', () => {
      remember(key, recall(key) === turned ? '' : turned);
      void redraw();
    });
  }
  blame.addEventListener('click', async () => {
    if (blame.getAttribute('aria-pressed') === 'true') {
      remember(keys.blame, '');
      return hideBlame();
    }
    const outcome = await showBlame();
    // the files gone to after show it too, once it has shown
    if (outcome.kind === 'shown') remember(keys.blame, 'on');
    const why = outcome.kind === 'shown' ? outcome.but : outcome.kind === 'none' ? outcome.why : undefined;
    if (why !== undefined) say(why === 'changed' ? refusals.gone : whyNoBlame[why]);
  });
  oneColumn.addEventListener('click', () => {
    remember(keys.columns, layout() === 'columns' ? 'one' : '');
    remember(keys.wrapped, '');
    void redraw();
  });
  document.addEventListener('keydown', (event) => {
    if (diff === undefined || event.defaultPrevented || event.altKey) return;
    if (event.target instanceof window.Element && isField(event.target)) return;
    const isWithCtrl = event.ctrlKey || event.metaKey;
    if (event.key === 'F7' && !isWithCtrl) step(event.shiftKey ? -1 : 1);
    // the browser would look through the lines that are drawn alone; what is beside the panel is looked through by it
    else if (event.code === 'KeyF' && isWithCtrl && !event.shiftKey && element.closest('.file-panel')?.contains(document.activeElement)) diff.find();
    else return;
    event.preventDefault();
  });
  let wasWide = true;
  new ResizeObserver(() => {
    if (target === undefined || isWide() === wasWide) return;
    wasWide = isWide();
    void redraw();
  }).observe(element);

  return {
    /** The buttons for the panel's head. */
    tools,
    element,
    /** @param {ChangeTarget} now @param {ReadingPlace | undefined} [left] - where it was left */
    show(now, left) {
      unwatch();
      target = now;
      chosen = undefined;
      wasWide = isWide();
      unwatch = now.of.review.watch(() => {
        // read again: what is drawn goes on as it is, unless this very file is another, or is counted otherwise
        if (toldNow() === drawnAs) drawTools();
        else void redraw();
      });
      // come back to, it is read on from where it was left, though it was come to by a line once
      void draw(left === undefined ? { line: now.line } : { from: left.scrollTop });
    },
    /** @returns {Promise<void>} */
    async reload() {
      known = undefined;
      blameBeside.forget();
      await target?.of.reload();
      if (target !== undefined) await redraw();
    },
    leave() {
      turns++;
      unwatch();
      unwatch = () => undefined;
      target = undefined;
      drawnAs = '';
      letGo();
      said.hidden = true;
      drawTools();
    },
    /** @returns {import('./panel-trail.js').Reading} */
    reader: () => ({ place: diff === undefined ? undefined : { view: 'document', scrollTop: diff.lineAtTop() }, isEdited: false, runsScripts: false }),
    /** The file's own whole path. */
    path: wholePath,
    /**
     * The file itself, for what opens it outside the page: at the line that is at the top as it is opened. None of a file that is not
     * there.
     * @returns {import('./file-links.js').FileTarget | undefined}
     */
    fileNow() {
      const path = wholePath();
      if (path === undefined || openFile.hidden) return undefined;
      return {
        path,
        get line() {
          return lineNow();
        },
        endLine: undefined,
      };
    },
  };
}

/** @param {string} iconName @param {string} name @param {string} [how] - in its tip alone */
function toggle(iconName, name, how) {
  const button = panelButton(iconName, how === undefined ? name : `${name}, ${how}`, 'change-toggle');
  button.setAttribute('aria-label', name);
  button.setAttribute('aria-pressed', 'false');
  return button;
}

/** The version that there is something to see of, if the other is empty, or there is none. @param {{ before: string, after: string }} versions @returns {Side | undefined} */
function onlyOneOf({ before, after }) {
  if (before === '') return 'after';
  return after === '' ? 'before' : undefined;
}

/** What tells one of a file's choices from the others, whatever else the branch has done since. @param {ChangeChoice} choice */
function keyOf({ kind, change }) {
  return JSON.stringify([kind, change.commit, change.from, change.to]);
}

/** @param {string | undefined} commit @param {readonly BranchCommit[]} commits */
function commitNamed(commit, commits) {
  if (commit === undefined) return 'Not committed yet';
  const known = commits.find(({ sha }) => sha === commit);
  return known === undefined ? commit.slice(0, 9) : `${commit.slice(0, 9)} ${known.day} ${known.subject}`;
}

/**
 * One of the choices among a file's edits, as the field has it.
 * @param {ChangeChoice} choice @param {ChangedFile} file @param {BranchChangesFound} changes
 */
function choiceNamed({ kind, first, last, of, change }, file, { mode, commits }) {
  if (mode === 'net' || mode === 'common') return 'The whole difference';
  if (kind === 'all') return `All ${of} edits`;
  if (kind === 'part') return `Edits ${first}–${last} of ${of}`;
  const name = commitNamed(change.commit, commits);
  return of === 1 ? name : `${last} of ${of} · ${name}`;
}

/** git's hash of nothing: there was no file, or there is none. @param {string} hash */
function isNone(hash) {
  return /^0+$/.test(hash);
}

/** @param {ChangeChoice['change']} change — of a repository in this one, by the commits it was at */
function whereModuleWent({ from, to }) {
  if (isNone(from)) return `it was put in at ${to.slice(0, 9)}`;
  return isNone(to) ? `it was taken out, and was at ${from.slice(0, 9)}` : `it went from ${from.slice(0, 9)} to ${to.slice(0, 9)}`;
}

/**
 * What stands on each side.
 * @param {ChangeChoice} choice
 * @param {ChangedFile} file
 * @param {BranchChangesFound} changes
 * @param {boolean} isNow — the version after is the file as it is
 * @returns {[before: string, after: string]}
 */
function sidesNamed({ first, change }, { edits }, { mode, base, branch, isCheckedOut }, isNow) {
  const isWhole = mode === 'net' || mode === 'common';
  const began = edits[first - 1]?.commit;
  const before = () => {
    if (isNone(change.from)) return 'No file before';
    if (isWhole) return `At ${base.sha.slice(0, 9)}`;
    if (mode === 'merges') return `As git merges it by itself in ${change.commit?.slice(0, 9) ?? ''}`;
    return began === undefined ? 'As it was committed last' : `Before ${began.slice(0, 9)}`;
  };
  const after = () => {
    if (isNone(change.to)) return 'Deleted';
    if (isWhole) return isCheckedOut ? 'The file now' : `At the end of ${branch ?? 'HEAD'}`;
    if (change.commit === undefined) return 'The file now, not committed yet';
    return `After ${change.commit.slice(0, 9)}${isNow ? ', as the file is now' : ''}`;
  };
  return [before(), after()];
}
