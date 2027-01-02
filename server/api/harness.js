// @ts-check
// A session's harness (harness.js): what its agent works with and what its context consists of, the text of one piece of that, and the
// switches of skills, hooks, servers and plugins (harness-switches.js).
import { skillStates } from '../../public/model/harness.js';
import { text } from '../../public/model/narrow.js';
import { fieldsOf, refuse, sendJson, sendRevalidated } from '../http.js';

/**
 * @typedef {object} HarnessDeps
 * @property {Pick<ReturnType<typeof import('../harness.js').createHarness>, 'of' | 'textAt'>} harness
 * @property {ReturnType<typeof import('../harness-switches.js').createHarnessSwitches>} harnessSwitches
 */

/** A name that goes into a file of settings, or into a command: in one line, and no longer than names are. @param {unknown} value */
function nameIn(value) {
  const name = text(value);
  return name !== undefined && name.length <= 300 && !/[\u0000-\u001f\u007f]/.test(name) && name.trim() !== '' ? name : undefined;
}

/**
 * @param {HarnessDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function harnessAddresses({ harness, harnessSwitches }) {
  return {
    ofSession: {
      get: {
        '/api/harness': async ({ session, response }) => sendRevalidated(response, (await harness.of(session)) ?? { ok: false, error: 'no-harness' }),
        // ?line=<the byte its record starts at>&part=<which of the record's pieces>
        '/api/harness/text': async ({ url, session, response }) => {
          const [line, part] = [Number(url.searchParams.get('line')), Number(url.searchParams.get('part'))];
          if (!Number.isSafeInteger(line) || !Number.isSafeInteger(part) || line < 0 || part < 0) return refuse(response, 400, 'Bad place of a text');
          const words = await harness.textAt(session, { line, part });
          return sendJson(response, words === undefined ? { ok: false, error: 'not-found' } : { ok: true, text: words });
        },
      },
      post: {
        // { session, of, … }: what is turned on or off, and how it is to be
        '/api/harness/switch': async ({ session, response, body }) => {
          const known = await harness.of(session);
          if (known === undefined) return sendJson(response, { ok: false, error: 'no-harness' });
          const outcome = await switched(known, fieldsOf(body));
          return outcome === undefined ? refuse(response, 400, 'Bad switch') : sendJson(response, outcome);
        },
      },
    },
  };

  /**
   * @param {import('../../public/model/harness.js').Harness} known
   * @param {Readonly<Record<string, unknown>>} asked
   * @returns {Promise<import('../harness-switches.js').Switched> | undefined} None for what is no switch, or is of nothing that the session has.
   */
  function switched({ agent, cwd, skills, servers, hooks, plugins }, { of, key, state, scope, isOn }) {
    const name = nameIn(key);
    if (name === undefined) return undefined;
    const where = { agent, cwd };
    if (of === 'skill') {
      const skill = skills.find((one) => one.key === name);
      const to = skillStates.find((one) => one === state);
      if (skill === undefined || to === undefined || (scope !== 'user' && scope !== 'project')) return undefined;
      return harnessSwitches.skill(where, { name: skill.name, ...(skill.path === undefined ? {} : { path: skill.path }), state: to, scope });
    }
    if (typeof isOn !== 'boolean') return undefined;
    if (of === 'hook') return hooks.some((one) => one.key === name) ? harnessSwitches.hook(where, { key: name, isOn }) : undefined;
    if (of === 'plugin') return plugins.some(({ id }) => id === name) ? harnessSwitches.plugin(where, { id: name, isOn }) : undefined;
    const server = of === 'server' ? servers.find((one) => one.key === name) : undefined;
    return server === undefined || nameIn(server.name) === undefined ? undefined : harnessSwitches.server(where, { name: server.name, isOn });
  }
}
