// @ts-check
// The rules, skills, MCP servers, hooks and plugins of a session, and when they came into use: each in a row with what it takes of the
// context, its file a press away, and its switch where the agent has one.
import { formatAgo, formatDuration, formatMoment, formatTokens } from '../model/format.js';
import { firingWords, hookName, namesByKey, serverWords, shortPath, skillStateWords, timesWords, unseenRules } from '../model/harness-words.js';
import { openContextMenu } from './context-menu.js';
import { rowsOf, section, size } from './context-view.js';
import { h } from './dom.js';
import { fileLink } from './file-links.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/harness.js').Harness} Harness
 * @typedef {import('../model/harness.js').Firing} Firing
 * @typedef {import('./harness-view.js').HarnessActs} HarnessActs
 * @typedef {ReadonlyMap<string, string>} Names — of servers and hooks, by their keys
 */

/** @type {Readonly<Record<Firing['of'], { icon: string, name: string }>>} */
const firingKinds = { rules: { icon: 'read', name: 'Rules' }, skill: { icon: 'skill', name: 'Skills' }, server: { icon: 'mcp', name: 'MCP' }, hook: { icon: 'links', name: 'Hooks' } };
/** So many firings of one are told under it: the latest. */
const firingsShown = 12;
/** And so many of those that came one after another, where all that happened is told. */
const firingsInRow = 60;
/** So many files of rules are told at first that the session does not see for one reason. */
const unseenAtFirst = 5;

const rulesQuestion = 'Which of the rules given to you in CLAUDE.md, AGENTS.md and the memory have you gone by in this conversation so far, which did not apply, and which did you break? Name each rule in a few words, with the place where it showed.';

/**
 * When each came into use, the latest first. What came again and again with nothing else between is one row.
 * @param {Harness} harness
 * @param {HarnessActs} acts
 * @returns {readonly HTMLElement[]}
 */
export function eventParts(harness, acts) {
  const { firings } = harness;
  if (firings.length === 0) return [message('Nothing of it came into use yet.')];
  const names = namesByKey(harness);
  const kinds = /** @type {const} */ (['rules', 'skill', 'server', 'hook']).filter((kind) => firings.some(({ of }) => of === kind));
  const picked = kinds.filter((kind) => acts.isOpen(`only:${kind}`));
  const shown = picked.length === 0 ? firings : firings.filter(({ of }) => picked.includes(of));
  return [...(kinds.length === 1 ? [] : [h('div', { className: 'harness-kinds', attrs: { role: 'group', 'aria-label': 'What of it is told' } }, kinds.map((kind) => kindButton(kind, acts)))]), ...inRows(shown).toReversed().map((row) => eventRow(row, names, acts))];
}

/** Pressed, only what came into use of that kind is told, and of the others that are pressed. @param {Firing['of']} kind @param {HarnessActs} acts */
function kindButton(kind, acts) {
  const button = h('button', { className: 'harness-kind', attrs: { type: 'button', 'aria-pressed': String(acts.isOpen(`only:${kind}`)) } }, [icon(firingKinds[kind].icon), h('span', { text: firingKinds[kind].name })]);
  button.addEventListener('click', () => acts.turn(`only:${kind}`));
  return button;
}

/** @param {readonly [Firing, ...Firing[]]} row @param {Names} names @param {HarnessActs} acts */
function eventRow(row, names, acts) {
  const [first] = row;
  if (row.length === 1) return firingRow(first, { names, withIcon: true }, acts);
  const failed = row.filter(({ isFailed }) => isFailed === true).length;
  const head = [
    icon(firingKinds[first.of].icon),
    // calls of a server may be of one tool and another
    plainName(first.of === 'server' ? (names.get(first.key) ?? first.key) : firingWords(first, names).name),
    dim(timesWords(row.length)),
    ...(failed === 0 ? [] : [h('span', { className: 'harness-failed', text: `${failed} failed` })]),
    momentOf(row.at(-1) ?? first),
    size(row.reduce((sum, { tokens = 0 }) => sum + tokens, 0)),
  ];
  // by its first, which stays as more of them come
  return acts.fold(`events:${first.key}:${first.at}`, head, () => firingsOf(row, { names, times: row.length, atMost: firingsInRow }, acts));
}

/** Those that came one after another of the same. @param {readonly Firing[]} firings */
function inRows(firings) {
  /** @type {[Firing, ...Firing[]][]} */
  const rows = [];
  for (const firing of firings) {
    const row = rows.at(-1);
    if (row?.[0].key === firing.key) row.push(firing);
    else rows.push([firing]);
  }
  return rows;
}

/** @param {Harness} harness @param {HarnessActs} acts @returns {readonly HTMLElement[]} */
export function rulesParts(harness, acts) {
  const names = namesByKey(harness);
  const ask = h('button', { className: 'harness-ask', text: 'Ask the session which of them it went by', title: 'A side question (/btw): the conversation stays as it is', attrs: { type: 'button' } });
  ask.addEventListener('click', () => acts.askAside(rulesQuestion));
  /** @param {import('../model/harness.js').RulesTold} rule */
  const rowOf = ({ key, path, scope, state, why, tokens, copies, times }) => {
    const words = state === 'changed' ? 'changed on the disk since' : state === 'deleted' ? 'the file is gone' : '';
    const mark = state === 'read' ? 'on' : state === 'changed' || why === 'by-command' ? 'warn' : 'off';
    const whose = { user: 'yours', project: 'project', local: 'local', memory: 'memory', folder: '' }[scope];
    const head = [stateMark(mark), fileName(path), ...(whose === '' ? [] : [ofWhom(whose)]), ...(copies > 1 ? [tag(`${copies} copies`)] : []), size(tokens)];
    return acts.fold(`rules:${path}`, head, () => [about(path), ...firingsOf(ownOf(harness, key), { names, times }, acts)], words);
  };
  const here = harness.rules.filter(({ state }) => state === 'read' || state === 'changed' || state === 'deleted');
  const unseen = unseenRules(harness.rules);
  return [
    ...(here.length === 0 ? [message('No file of rules is in the context.')] : [section('The session goes by', here.map(rowOf)), ask]),
    ...(unseen.length === 0 ? [] : [section('It does not see', unseen.flatMap(({ why, rules }) => [about(why), ...rowsOf(`rules:${why}`, rules, { atFirst: unseenAtFirst, rowOf }, acts)]))]),
  ];
}

/** @param {Harness} harness @param {HarnessActs} acts @returns {readonly HTMLElement[]} */
export function skillsParts(harness, acts) {
  const { agent, skills } = harness;
  if (skills.length === 0) return [message('No skill is set up.')];
  const names = namesByKey(harness);
  /** @param {import('../model/harness.js').SkillTold} skill */
  const rowOf = (skill) => {
    const { key, name, source, path, state, listed, opened, line, times, uses, lastUsedAt } = skill;
    const head = [stateMark(state === 'on' ? 'on' : state === 'off' ? 'off' : 'half'), path === undefined ? plainName(name) : fileName(path, name), skillTag(source), ...(times === 0 ? [] : [dim(`opened ${timesWords(times)}`)]), size(listed + opened)];
    const takes = listed + opened === 0 ? 'The session has nothing of it.' : `Its line in the list takes ${formatTokens(listed)} tokens of every request${opened === 0 ? '' : `, its text ${formatTokens(opened)}`}.`;
    return acts.fold(`skills:${key}`, head, () => [line === undefined ? about(skill.about) : acts.textOf(line), about(`${usedWords({ uses, lastUsedAt }, acts)}${takes}`), ...firingsOf(ownOf(harness, key), { names, times }, acts)], '', stateButton(skill, agent, acts));
  };
  const bySize = skills.toSorted((one, other) => other.listed + other.opened - (one.listed + one.opened));
  const used = bySize.filter(({ times, opened }) => times > 0 || opened > 0);
  const inList = skills.filter(({ listed }) => listed > 0);
  return [
    about(`The list of ${inList.length} ${inList.length === 1 ? 'skill' : 'skills'} takes ${formatTokens(inList.reduce((sum, { listed }) => sum + listed, 0))} tokens of every request.`),
    ...(used.length === 0 ? [] : [section('Opened in this session', used.map(rowOf))]),
    section(used.length === 0 ? 'All of them' : 'The others', bySize.filter((skill) => !used.includes(skill)).map(rowOf)),
  ];
}

/** @param {string} source */
function skillTag(source) {
  return ofWhom(source, source === 'no file' ? 'The session has it, and there is no file of it: it was taken away since, or comes with the agent' : source);
}

/** How the agent sees a skill, and the choice of that. @param {import('../model/harness.js').SkillTold} skill @param {Harness['agent']} agent @param {HarnessActs} acts */
function stateButton({ key, state, plugin, decidedIn }, agent, acts) {
  const isFixed = (agent === 'claude' && plugin !== undefined) || decidedIn === 'skill';
  const why = decidedIn === 'skill' ? 'Its own text says so' : 'A plugin brings it: turn the plugin off';
  const button = h('button', { className: 'harness-state', text: skillStateWords[state], title: isFixed ? why : 'How the agent sees it', attrs: { type: 'button' } });
  button.disabled = isFixed;
  /** @param {'user' | 'project'} scope @param {string} where */
  const choices = (scope, where) =>
    (agent === 'codex' ? /** @type {const} */ (['on', 'off']) : /** @type {const} */ (['on', 'name-only', 'user-invocable-only', 'off'])).map((to) => ({
      name: `${skillStateWords[to]}${where}`,
      glyph: to === state ? 'check' : to === 'off' ? 'hide' : 'eye',
      key: undefined,
      run: () => void acts.switchTo({ of: 'skill', key, state: to, scope }, to === 'on' ? 'The session hears of it with its next message.' : "Calls of it go by that at once. Its line stays in this session's context until it is compacted or restarted."),
    }));
  button.addEventListener('click', () => {
    const { left, bottom } = button.getBoundingClientRect();
    openContextMenu({ at: { x: left, y: bottom }, label: 'How the agent sees the skill', groups: agent === 'codex' ? [choices('user', '')] : [choices('user', ' in all projects'), choices('project', ' in this project')], onClose: () => undefined }, acts.overlays);
  });
  return button;
}

/** @param {Harness} harness @param {HarnessActs} acts @returns {readonly HTMLElement[]} */
export function serversParts(harness, acts) {
  const { agent, servers } = harness;
  if (servers.length === 0) return [message('No MCP server is set up.')];
  const names = namesByKey(harness);
  return servers.map(({ key, name, scope, plugin, how, isOff, status, error, tools, times, tokens, gave, failures, ms, from }) => {
    const words = { connected: '', starting: 'connecting', failed: error === undefined || error === '' ? 'not connected' : error, off: 'turned off', absent: 'not in this session' }[status];
    const mark = status === 'connected' ? 'on' : status === 'failed' ? 'bad' : status === 'starting' ? 'half' : 'off';
    const head = [stateMark(mark), plainName(serverWords(name), name), plugin === undefined ? serverTag(scope, name) : ofWhom(pluginWords(plugin)), dim(joined([tools === 0 ? '' : `${tools} ${tools === 1 ? 'tool' : 'tools'}`, times === 0 ? '' : `called ${timesWords(times)}`])), size(tokens)];
    const takes = tokens === 0 ? 'The session has nothing of it.' : `Its names and instructions take ${formatTokens(tokens)} tokens of every request.`;
    const work = times === 0 ? (tokens === 0 ? '' : ' Nobody called it in this session.') : ` Called ${timesWords(times)}${failures === 0 ? '' : `, ${failures} failed`}: ${formatTokens(gave)} tokens came back in ${formatDuration(ms)}.`;
    const isOn = !(isOff || status === 'off');
    return acts.fold(
      `mcp:${key}`,
      head,
      () => [...(how === '' ? [] : [command(how)]), about(`${takes}${work}`), ...(from === undefined ? [] : [fileName(from)]), ...firingsOf(ownOf(harness, key), { names, times }, acts)],
      words,
      scope === 'session' && agent === 'codex' ? undefined : toggle(isOn, `The server ${name}`, () => acts.switchTo({ of: 'server', key, isOn: !isOn }, agent === 'codex' ? 'Codex takes it with the next turn.' : 'For this project, from now on.')),
    );
  });
}

/** Whose a server is that no plugin brings. @param {import('../model/harness.js').ServerTold['scope']} scope @param {string} name */
function serverTag(scope, name) {
  if (scope !== 'session') return ofWhom({ user: 'yours', project: 'project', local: 'local', plugin: 'plugin' }[scope]);
  return name.startsWith('claude.ai ') ? ofWhom('account') : ofWhom('session', 'Only the session tells of it: it comes with the agent, or is set up no more');
}

/** @param {Harness} harness @param {HarnessActs} acts @returns {readonly HTMLElement[]} */
export function hooksParts(harness, acts) {
  const { agent, hooks } = harness;
  if (hooks.length === 0) return [message('No hook is set up.')];
  const events = [...new Set(hooks.map(({ event }) => event))];
  return [
    ...events.map((event) => section(event, hooks.filter((hook) => hook.event === event).map((hook) => hookRow(hook, harness, acts)), { isName: true })),
    about(`Of the runs of a hook ${agent === 'codex' ? 'Codex' : 'Claude Code'} writes down only those that printed something: how often it did, and what that put into the context, is told here.`),
  ];
}

/** @param {import('../model/harness.js').HookTold} hook @param {Harness} harness @param {HarnessActs} acts */
function hookRow(hook, harness, acts) {
  const { key, runs, script, scope, places, plugin, isOff, offBecause, matched = 0, times, gave, failures, ms } = hook;
  const [first, ...others] = [...new Set(places.map(({ runsFor }) => runsFor))].filter((one) => one !== '');
  const counts = joined([matched === 0 ? '' : `for ${matched.toLocaleString('en-US')} ${matched === 1 ? 'call' : 'calls'}`, times === 0 ? '' : `spoke ${timesWords(times)}`, ms < 1000 ? '' : formatDuration(ms), failures === 0 ? '' : `${failures} failed`]);
  const whose = plugin === undefined ? { user: 'yours', project: 'project', local: 'local', plugin: 'plugin', session: 'gone' }[scope] : pluginWords(plugin);
  const head = [
    stateMark(isOff === true || scope === 'session' ? 'off' : failures > 0 ? 'bad' : 'on'),
    script === undefined ? plainName(hookName(hook), runs) : fileName(script, hookName(hook)),
    ...(first === undefined ? [] : [tag(first)]),
    ...(others.length === 0 ? [] : [tag(`+${others.length}`, others.join('\n'))]),
    ofWhom(whose),
    dim(counts),
    size(gave),
  ];
  const mayTurn = harness.agent === 'claude' && (scope === 'user' || scope === 'project' || scope === 'local');
  return acts.fold(
    `hooks:${key}`,
    head,
    () => [command(runs), ...(places.length === 0 ? [about('It ran in this session, and is set up no more.')] : places.map(placeRow)), ...firingsOf(ownOf(harness, key), { names: namesByKey(harness), times }, acts)],
    offBecause ?? (isOff === true ? 'turned off here' : ''),
    mayTurn ? toggle(isOff !== true, 'The hook', () => acts.switchTo({ of: 'hook', key, isOn: isOff === true }, isOff === true ? 'Back in the settings: it runs from now on.' : 'Taken out of the settings and kept here: it runs no more, in any session that reads them.')) : undefined,
  );
}

/** Where a hook is set up, and for what. @param {import('../model/harness.js').HookPlace} place */
function placeRow({ path, line, runsFor }) {
  const link = fileLink({ path, line, endLine: undefined }, line === undefined ? shortPath(path) : `${shortPath(path)}:${line}`);
  link.title = `Set up in ${path}`;
  return h('div', { className: 'harness-about' }, [link, h('span', { text: runsFor === '' ? '' : ` for ${runsFor}` })]);
}

/** @param {Harness} harness @param {HarnessActs} acts @returns {readonly HTMLElement[]} */
export function pluginsParts(harness, acts) {
  const { agent, plugins } = harness;
  if (plugins.length === 0) return [message('No plugin is installed.')];
  /** @param {import('../model/harness.js').PluginSet} plugin */
  const rowOf = ({ id, name, marketplace, version, isOn, folder, brings, uses, lastUsedAt }) => {
    const has = Object.entries(brings).flatMap(([what, many]) => (many === 0 ? [] : [`${many} ${many === 1 ? what.slice(0, -1) : what}`])).join(', ');
    const head = [stateMark(isOn ? 'on' : 'off'), plainName(name), dim(has), size(isOn ? takenBy(id, harness) : 0)];
    return acts.fold(
      `plugins:${id}`,
      head,
      () => [about(joined([marketplace ?? '', version ?? '']) || id), ...(uses === undefined ? [] : [about(usedWords({ uses, lastUsedAt }, acts))]), ...(folder === undefined ? [] : [folderName(folder)])],
      '',
      toggle(isOn, `The plugin ${name}`, () => acts.switchTo({ of: 'plugin', key: id, isOn: !isOn }, agent === 'codex' ? 'New sessions of Codex take it.' : 'New sessions take it by themselves.')),
    );
  };
  const [on, off] = [plugins.filter(({ isOn }) => isOn), plugins.filter(({ isOn }) => !isOn)];
  return [...(on.length === 0 ? [] : [section('On', on.map(rowOf))]), ...(off.length === 0 ? [] : [section('Off', off.map(rowOf))])];
}

/** What all that a plugin brings takes of the context. @param {string} id @param {Harness} harness */
function takenBy(id, { skills, servers, hooks }) {
  const own = [...skills.map(({ plugin, listed, opened }) => ({ plugin, tokens: listed + opened })), ...servers, ...hooks].filter(({ plugin }) => plugin === id);
  return own.reduce((sum, { tokens }) => sum + tokens, 0);
}

/** @param {Harness} harness @param {string} key */
function ownOf({ firings }, key) {
  return firings.filter((firing) => firing.key === key);
}

/** The latest of them, the last first. @param {readonly Firing[]} firings @param {{ names: Names, times: number, atMost?: number }} how - times: how many there were in all @param {HarnessActs} acts */
function firingsOf(firings, { names, times, atMost = firingsShown }, acts) {
  const shown = firings.toReversed().slice(0, atMost);
  return [...shown.map((firing) => firingRow(firing, { names, withIcon: false }, acts)), ...(times > shown.length && shown.length > 0 ? [about(`The latest ${shown.length} of ${times.toLocaleString('en-US')}.`)] : [])];
}

/** One came into use: a press goes to its place in the feed. @param {Firing} firing @param {{ names: Names, withIcon: boolean }} how @param {HarnessActs} acts */
function firingRow(firing, { names, withIcon }, acts) {
  const { name, why: brought } = firingWords(firing, names);
  // under a server each call is told by its tool
  const why = withIcon || firing.of !== 'server' ? brought : joined([firing.name, brought]);
  const row = h('button', { className: `harness-firing${withIcon ? ' of-event' : ''}`, title: 'Show it in the feed', attrs: { type: 'button' } }, [
    ...(withIcon ? [icon(firingKinds[firing.of].icon), plainName(name)] : []),
    h('span', { className: 'harness-why', text: why, title: why }),
    ...(firing.isFailed === true ? [h('span', { className: 'harness-failed', text: 'failed' })] : []),
    momentOf(firing),
    size(firing.tokens ?? 0),
  ]);
  row.addEventListener('click', () => acts.goTo({ place: firing.place, at: firing.at }));
  return row;
}

/** How often something was used ever, by the agent's own count. @param {{ uses: number | undefined, lastUsedAt: number | undefined }} used @param {HarnessActs} acts */
function usedWords({ uses, lastUsedAt }, acts) {
  return uses === undefined ? '' : `Used ${timesWords(uses)} ever${lastUsedAt === undefined ? '' : `, last ${formatAgo(lastUsedAt, acts.now())}`}. `;
}

/** @param {readonly string[]} parts — the empty ones are left out */
function joined(parts) {
  return parts.filter((part) => part !== '').join(' · ');
}

/** @param {Firing} firing */
function momentOf({ at }) {
  return dim(formatMoment(new Date(at)));
}

/** @param {'on' | 'half' | 'warn' | 'bad' | 'off'} state */
function stateMark(state) {
  return h('span', { className: 'harness-mark', attrs: { 'data-state': state, 'aria-hidden': 'true' } });
}

/** @param {string} words @param {string} [title] */
function tag(words, title = words) {
  return h('span', { className: 'harness-tag', text: words, title });
}

/** Whose something is: where there is little room its name goes before that. @param {string} words @param {string} [title] */
function ofWhom(words, title) {
  const mark = tag(words, title);
  mark.classList.add('of-whom');
  return mark;
}

/** @param {string} text */
function dim(text) {
  return h('span', { className: 'harness-dim', text });
}

/** @param {string} text */
function about(text) {
  return h('div', { className: 'harness-about', text });
}

/** @param {string} text */
function command(text) {
  return h('code', { className: 'harness-command', text });
}

/** A plugin without its marketplace. @param {string} id */
function pluginWords(id) {
  return id.replace(/@.*$/, '');
}

/** @param {string} name @param {string} [title] */
function plainName(name, title = name) {
  return h('span', { className: 'harness-name', text: name, title });
}

/** A file by its name: a press opens it in the panel, to be read and edited. @param {string} path @param {string} [name] */
function fileName(path, name = shortPath(path)) {
  const link = fileLink({ path, line: undefined, endLine: undefined }, name);
  link.classList.add('harness-name');
  link.title = `Open ${path}`;
  return link;
}

/** @param {string} folder */
function folderName(folder) {
  const link = fileLink({ path: `${folder}/`, line: undefined, endLine: undefined }, 'Its files');
  link.title = folder;
  return link;
}

/** @param {boolean} isOn @param {string} what @param {() => void} turn */
function toggle(isOn, what, turn) {
  const button = h('button', { className: 'harness-toggle', title: isOn ? 'Turn it off' : 'Turn it on', attrs: { type: 'button', role: 'switch', 'aria-checked': String(isOn), 'aria-label': what } }, [h('span', { className: 'harness-track' })]);
  button.addEventListener('click', turn);
  return button;
}

/** @param {string} text */
function message(text) {
  return h('div', { className: 'panel-message', text });
}
