// @ts-check
// A session's harness: what its agent works with besides the conversation, what each of that takes of the context, and when it came into
// use. What is set up the agent's own files tell, or its app server (claude-harness.js, codex-harness.js); what became of it in the
// session, its transcript (context-reading.js).
import { originOf } from './claude-harness.js';
import { contextReport } from './context-report.js';
import { firingsOf } from './harness-firings.js';
import { rulesSets } from './rules-files.js';

/**
 * @typedef {import('../public/model/harness.js').Harness} Harness
 * @typedef {import('../public/model/harness.js').Firing} Firing
 * @typedef {import('../public/model/harness.js').ServerTold} ServerTold
 * @typedef {import('./context-ledger.js').MeasuredPiece} MeasuredPiece
 * @typedef {NonNullable<Awaited<ReturnType<ReturnType<typeof import('./context-reading.js').createContextReading>['of']>>>} ReadContext
 *
 * otherSkills: those that the session tells whether it has them.
 * @typedef {{ skills: readonly import('../public/model/harness.js').SkillSet[], otherSkills?: readonly import('../public/model/harness.js').SkillSet[] }} SkillSets
 *
 * What is set up for an agent in a folder, and where it keeps its own.
 * @typedef {object} AgentHarness
 * @property {string} config Its folder: ~/.claude, ~/.codex.
 * @property {(cwd: string | undefined) => Promise<Pick<Harness, 'plugins'> & SkillSets & { hooks: readonly import('../public/model/harness.js').HookSet[], servers: readonly import('../public/model/harness.js').ServerSet[] } | undefined>} setUp
 *   None when nobody can tell now.
 * @property {(cwd: string | undefined) => Promise<boolean>} readsBoth It is set to read AGENTS.md beside CLAUDE.md.
 */

/** The latest firings of each kind are told one by one, so many of them; how often each came there is told of all. */
const firingsAtMost = 200;

/**
 * @param {object} deps
 * @param {Pick<import('./sessions.js').SessionIndex, 'info'>} deps.sessions
 * @param {Pick<ReturnType<typeof import('./context-reading.js').createContextReading>, 'of' | 'textAt'>} deps.reading
 * @param {Readonly<Record<'claude' | 'codex', AgentHarness>>} deps.agents
 * @param {(session: string) => Promise<import('./sessions.js').Agent>} deps.agentOf Whose a session is that has no transcript yet.
 */
export function createHarness({ sessions, reading, agents, agentOf }) {
  return {
    /** @param {string} session @returns {Promise<Harness | undefined>} None for a session of an agent whose harness is not known. */
    async of(session) {
      const info = await sessions.info(session);
      const agent = info?.agent ?? (await agentOf(session));
      if (agent !== 'claude' && agent !== 'codex') return undefined;
      const cwd = info?.startedIn ?? info?.cwd;
      const [read, setUp, readsBoth] = await Promise.all([reading.of(session), agents[agent].setUp(cwd), agents[agent].readsBoth(cwd)]);
      const firings = read === undefined ? [] : firingsOf(read);
      const held = heldBy(read?.pieces ?? []);
      const uses = groupedByKey(firings);
      const loaded = read === undefined ? [] : await loadedRules(session, read.pieces);
      const rules = await rulesSets({ agent, config: agents[agent].config, cwd, readsBoth, loaded, readBefore: [...new Set(firings.flatMap(({ of, name }) => (of === 'rules' ? [name] : [])))], touched: read === undefined ? [] : touchedIn(read) });
      return {
        agent,
        ...(cwd === undefined ? {} : { cwd }),
        isSetUpKnown: setUp !== undefined,
        context: read && contextReport(read),
        rules: rules.map((set) => ({ ...set, ...used(uses.get(set.key)), tokens: held.tokens(set.key), copies: held.count(set.key) })),
        skills: skillsTold(setUp ?? { skills: [] }, read, { held, uses }),
        servers: serversTold(setUp?.servers ?? [], read, { held, uses }),
        hooks: hooksTold(setUp?.hooks ?? [], read, { held, uses }),
        plugins: setUp?.plugins ?? [],
        firings: latestOf(firings),
      };
    },
    textAt: reading.textAt,
  };

  /** The rules in the context, each file once with its last copy. @param {string} session @param {readonly MeasuredPiece[]} pieces */
  async function loadedRules(session, pieces) {
    /** @type {Map<string, MeasuredPiece>} */
    const last = new Map();
    for (const piece of pieces) if (piece.kind === 'rules' && piece.path !== undefined) last.set(piece.path, piece);
    const texts = await Promise.all([...last].map(async ([path, { source }]) => ({ path, text: source === undefined ? undefined : await reading.textAt(session, source) })));
    return texts.flatMap(({ path, text }) => (text === undefined ? [] : [{ path, text }]));
  }
}

/**
 * @typedef {ReturnType<typeof heldBy>} Held
 * @typedef {ReadonlyMap<string, readonly Firing[]>} Uses — by whose they are
 */

/** What the context has of each rule, skill, server and hook. @param {readonly MeasuredPiece[]} pieces */
function heldBy(pieces) {
  /** @type {Map<string, MeasuredPiece[]>} */
  const byOwner = new Map();
  for (const piece of pieces) {
    if (piece.owner === undefined || piece.kind === 'calls' || piece.kind === 'output') continue;
    byOwner.set(piece.owner, [...(byOwner.get(piece.owner) ?? []), piece]);
  }
  const of = (/** @type {string} */ key) => byOwner.get(key) ?? [];
  const sum = (/** @type {readonly MeasuredPiece[]} */ some) => some.reduce((total, { tokens }) => total + tokens, 0);
  return {
    tokens: (/** @type {string} */ key) => sum(of(key)),
    count: (/** @type {string} */ key) => of(key).length,
    /** A skill's line in the list, and its text once it is opened. @param {string} key */
    listed: (key) => sum(of(key).filter((piece) => piece.isOpened !== true)),
    opened: (/** @type {string} */ key) => sum(of(key).filter((piece) => piece.isOpened === true)),
    /** Where its line in the list is to be read. @param {string} key */
    line: (key) => of(key).findLast((piece) => piece.isOpened !== true)?.source,
  };
}

/** @template {{ key: string }} One @param {readonly One[]} all @returns {ReadonlyMap<string, readonly One[]>} */
function groupedByKey(all) {
  /** @type {Map<string, One[]>} */
  const byKey = new Map();
  for (const one of all) {
    const own = byKey.get(one.key);
    if (own === undefined) byKey.set(one.key, [one]);
    else own.push(one);
  }
  return byKey;
}

/** The latest of each kind: a hook that runs for every call of a tool is not to push out the skill that was opened once. @param {readonly Firing[]} firings */
function latestOf(firings) {
  const left = { rules: firingsAtMost, skill: firingsAtMost, server: firingsAtMost, hook: firingsAtMost };
  return firings.toReversed().filter(({ of }) => left[of]-- > 0).toReversed();
}

/** How often one came into use, and when last. @param {readonly Firing[]} [firings] */
function used(firings = []) {
  const last = firings.at(-1);
  return { times: firings.length, ...(last === undefined ? {} : { lastAt: last.at }) };
}

/** The files and folders that the tools of a session named. @param {ReadContext} read */
function touchedIn({ events }) {
  return [...new Set(events.flatMap((event) => (event.type === 'touched' ? event.paths : [])))];
}

/**
 * The skills set up, and of the others those that the session has, or that are kept from it.
 * @param {SkillSets} sets
 * @param {ReadContext | undefined} read
 * @param {{ held: Held, uses: Uses }} known
 * @returns {Harness['skills']}
 */
function skillsTold({ skills, otherSkills = [] }, read, { held, uses }) {
  const own = new Set(skills.map(({ key }) => key));
  const known = new Map(otherSkills.map((skill) => [skill.key, skill]));
  /** @type {Map<string, import('../public/model/harness.js').SkillSet>} */
  const others = new Map();
  for (const { kind, name, owner, path } of read === undefined ? [] : [...read.pieces, ...read.coming]) {
    if (kind !== 'skills' || owner === undefined || own.has(owner) || others.has(owner)) continue;
    others.set(owner, known.get(owner) ?? { key: owner, name, about: '', ...originOf(name), ...(path === undefined ? {} : { path }), state: 'on' });
  }
  for (const skill of otherSkills) if (skill.state !== 'on' && !others.has(skill.key)) others.set(skill.key, skill);
  return [...skills, ...others.values()].map((set) => {
    const line = held.line(set.key);
    return { ...set, ...used(uses.get(set.key)?.filter(({ why }) => why !== 'compaction')), listed: held.listed(set.key), opened: held.opened(set.key), ...(line === undefined ? {} : { line }) };
  });
}

/** @param {readonly import('../public/model/harness.js').ServerSet[]} sets @param {ReadContext | undefined} read @param {{ held: Held, uses: Uses }} known @returns {Harness['servers']} */
function serversTold(sets, read, { held, uses }) {
  const seen = read === undefined ? new Map() : serversSeen(read);
  const known = new Set(sets.map(({ key }) => key));
  const others = [...seen].flatMap(([key, { name }]) => (known.has(key) ? [] : [{ key, name, scope: /** @type {const} */ ('session'), how: '', isOff: false }]));
  return [...sets, ...others].map((set) => {
    const session = seen.get(set.key);
    const calls = uses.get(set.key) ?? [];
    return {
      ...set,
      ...used(calls),
      status: session?.status ?? (set.isOff ? 'off' : 'absent'),
      ...(session?.error === undefined ? {} : { error: session.error }),
      tools: session?.tools.size ?? 0,
      tokens: held.tokens(set.key),
      gave: calls.reduce((sum, { tokens = 0 }) => sum + tokens, 0),
      failures: calls.filter(({ isFailed }) => isFailed === true).length,
      ms: calls.reduce((sum, { ms = 0 }) => sum + ms, 0),
    };
  });
}

/**
 * The servers that the session had to do with: how each stood last, with its tools then.
 * @param {ReadContext} read
 * @returns {Map<string, { name: string, status: ServerTold['status'], error?: string, tools: Set<string> }>}
 */
function serversSeen({ events }) {
  /** @type {ReturnType<typeof serversSeen>} */
  const seen = new Map();
  /** @param {string} key @param {string} [name] */
  const serverOf = (key, name) => {
    const server = seen.get(key) ?? { name: name ?? nameIn(key), status: /** @type {const} */ ('connected'), tools: new Set() };
    if (name !== undefined) server.name = name;
    seen.set(key, server);
    return server;
  };
  for (const event of events) {
    if (event.type === 'servers') {
      for (const { key, name, error } of event.failed) Object.assign(serverOf(key, name), { status: 'failed', error });
      for (const { key, name } of event.pending) serverOf(key, name).status = 'starting';
      for (const { key, tool } of event.gone) {
        const server = serverOf(key);
        server.tools.delete(tool);
        if (server.tools.size === 0) server.status = 'off';
      }
    }
    if (event.type !== 'start' && event.type !== 'added') continue;
    for (const { kind, name, owner, tool } of event.pieces) {
      if (kind !== 'mcp' || owner === undefined) continue;
      const server = serverOf(owner, tool === undefined ? name : undefined);
      if (tool !== undefined) server.tools.add(tool);
      server.status = 'connected';
      delete server.error;
    }
  }
  return seen;
}

/** What a server is called that is told by the names of its tools alone: one of the account's has "claude.ai" before its name. @param {string} key */
function nameIn(key) {
  const name = key.replace(/^server:/, '');
  return name.startsWith('claude_ai_') ? `claude.ai ${name.slice('claude_ai_'.length).replaceAll('_', ' ')}` : name;
}

/** @param {readonly import('../public/model/harness.js').HookSet[]} sets @param {ReadContext | undefined} read @param {{ held: Held, uses: Uses }} known @returns {Harness['hooks']} */
function hooksTold(sets, read, { held, uses }) {
  const known = groupedByKey(sets);
  /** What ran in the session, and is set up no more. */
  const others = [...uses].flatMap(([key, [first]]) => {
    if (first?.of !== 'hook' || known.has(key)) return [];
    const [, event = '', runs = ''] = /^hook:([^:]*):([\s\S]*)$/.exec(key) ?? [];
    return [{ key, event, type: 'command', runs, scope: /** @type {const} */ ('session'), places: [] }];
  });
  const calls = read === undefined ? new Map() : callsIn(read);
  return [...[...known.values()].flatMap((of) => hookTold(of, calls)), ...others].map((set) => {
    const ran = uses.get(set.key) ?? [];
    return {
      ...set,
      ...used(ran),
      tokens: held.tokens(set.key),
      gave: ran.reduce((sum, { tokens = 0 }) => sum + tokens, 0),
      failures: ran.filter(({ isFailed }) => isFailed === true).length,
      ms: ran.reduce((sum, { ms = 0 }) => sum + ms, 0),
    };
  });
}

/** One hook with the places that set it up. One turned off in some of them is on by the others. @param {readonly import('../public/model/harness.js').HookSet[]} sets @param {ReadonlyMap<string, number>} calls */
function hookTold(sets, calls) {
  const on = sets.filter(({ isOff }) => isOff !== true);
  const now = on.length === 0 ? sets : on;
  const [first] = now;
  if (first === undefined) return [];
  const { matcher: _, when: __, from: ___, ...hook } = first;
  const matched = matchedBy(now, calls);
  return [{ ...hook, places: now.map(({ matcher, when, from }) => ({ runsFor: when ?? matcher, ...from })), ...(matched === undefined ? {} : { matched }) }];
}

/** How many calls each tool had. @param {ReadContext} read @returns {ReadonlyMap<string, number>} */
function callsIn({ requests, coming }) {
  /** @type {Map<string, number>} */
  const calls = new Map();
  for (const { kind, tool } of [...requests.flatMap(({ came }) => came), ...coming]) if (kind === 'calls' && tool !== undefined) calls.set(tool, (calls.get(tool) ?? 0) + 1);
  return calls;
}

/**
 * How many calls of tools a hook was to run for, by its matchers: what it has to say is written down, and not that it ran.
 * @param {readonly { event: string, matcher: string, when?: string }[]} places
 * @param {ReadonlyMap<string, number>} calls
 * @returns {number | undefined} None for a hook of another event, or where not its matcher alone decides.
 */
function matchedBy(places, calls) {
  if (places.some(({ event, when }) => (event !== 'PreToolUse' && event !== 'PostToolUse') || when !== undefined)) return undefined;
  return [...calls].reduce((sum, [tool, times]) => (places.some(({ matcher }) => isMatched(matcher, tool)) ? sum + times : sum), 0);
}

/** A matcher is a list of names, or else a regular expression. @param {string} matcher @param {string} tool */
function isMatched(matcher, tool) {
  if (matcher === '' || matcher === '*') return true;
  if (/^[\w\s|,-]+$/.test(matcher)) return matcher.split(/[|,]/).some((name) => name.trim() === tool);
  try {
    return new RegExp(matcher).test(tool);
  } catch {
    return false; // no regular expression: it matches nothing in the agent either
  }
}
