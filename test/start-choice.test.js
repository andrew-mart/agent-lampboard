import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, Node: window.Node });
const { createStartChoice } = await import('../public/view/start-choice.js');

/** @typedef {import('../public/model/composer.js').Agent} Agent */

/** What the viewer tells of the models of Codex and of agy; Claude Code's are known without it. */
const catalogs = {
  codex: [
    { slug: 'gpt-test', levels: ['low', 'high'], defaultLevel: 'low' },
    { slug: 'gpt-other', levels: ['low'], defaultLevel: 'low' },
  ],
  agy: [
    { name: 'Gemini Test', defaultId: 'gemini-test-high', defaultEffort: 'high', efforts: ['low', 'high'].map((level) => ({ level, id: `gemini-test-${level}` })) },
    { name: 'Orchestrator', defaultId: 'orchestrator', efforts: [] },
  ],
};

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The choice opened from a session of an agent, with what the viewer keeps and which models it knows.
 * @param {import('node:test').TestContext} t
 * @param {Agent} own
 * @param {{ kept?: Readonly<Record<string, unknown>>, models?: Partial<typeof catalogs>, answer?: () => Response | Promise<Response> }} [viewer] - answer:
 *   to what is chosen; it is kept, unless told
 */
async function choiceFrom(t, own, { kept = {}, models = catalogs, answer = () => Response.json({ ok: true }) } = {}) {
  /** What the viewer was told. @type {unknown[]} */
  const told = [];
  const { fetch } = globalThis;
  globalThis.fetch = async (address, init) => {
    if (init?.method === 'POST') {
      told.push(JSON.parse(String(init.body)));
      return answer();
    }
    if (address === '/api/start-choices') return Response.json({ choices: kept });
    return Response.json({ models: (address === '/api/codex/models' ? models.codex : models.agy) ?? [] });
  };
  t.after(() => void (globalThis.fetch = fetch));
  const choice = createStartChoice(own);
  window.document.body.replaceChildren(choice.element);
  choice.show();
  await settled();
  /** @param {string} selector */
  const texts = (selector) => [...choice.element.querySelectorAll(selector)].map((one) => one.textContent);
  return {
    told,
    agents: () => texts('.start-agents .segment'),
    models: () => texts('.agy-model-name'),
    efforts: () => texts('.agy-effort-section:not([hidden]) .segment'),
    /** The agent shown, and what its new sessions start with. */
    chosen: () => [...texts('.start-agents .segment[aria-pressed="true"]'), ...texts('.agy-model-option[aria-pressed="true"] .agy-model-name'), ...texts('.agy-effort-section:not([hidden]) .segment[aria-pressed="true"]')],
    said: () => texts('.agy-picker-status').join(),
    /** @param {string} name — of an agent, a model or an effort */
    async press(name) {
      const named = [...choice.element.querySelectorAll('button')].find((button) => (button.querySelector('.agy-model-name') ?? button).textContent === name);
      assert.ok(named, `no ${name} to press`);
      named.click();
      await settled();
    },
  };
}

test('What the new sessions of each agent start with is shown, those of the session’s own agent first', async (t) => {
  const from = await choiceFrom(t, 'codex', { kept: { claude: { model: 'opus', effort: 'high' }, agy: { model: 'gemini-test-low' } } });

  const codex = from.chosen();
  await from.press('Claude Code');
  const claude = from.chosen();
  await from.press('Antigravity CLI');

  assert.deepEqual(from.agents(), ['Claude Code', 'Codex', 'Antigravity CLI']);
  assert.deepEqual([codex, claude, from.chosen()], [['Codex', 'As Codex is set'], ['Claude Code', 'Opus', 'high'], ['Antigravity CLI', 'Gemini Test', 'low']]);
});

// Claude Code and Codex have an effort of their own to go by; each effort of agy's models has an id, and one is always chosen
test('A model is chosen with the effort until then where it has it, an effort alone too, or neither, and the viewer is told', async (t) => {
  const codex = await choiceFrom(t, 'codex');
  for (const name of ['gpt-test', 'high', 'gpt-other', 'low', 'gpt-test', 'default', 'As Codex is set']) await codex.press(name);
  const agy = await choiceFrom(t, 'agy');
  for (const name of ['Gemini Test', 'low', 'Orchestrator']) await agy.press(name);

  assert.deepEqual(codex.told, [
    { agent: 'codex', choice: { model: 'gpt-test' } },
    { agent: 'codex', choice: { model: 'gpt-test', effort: 'high' } },
    { agent: 'codex', choice: { model: 'gpt-other' } },
    { agent: 'codex', choice: { model: 'gpt-other', effort: 'low' } },
    { agent: 'codex', choice: { model: 'gpt-test', effort: 'low' } },
    { agent: 'codex', choice: { model: 'gpt-test' } },
    { agent: 'codex', choice: null },
  ]);
  assert.deepEqual(agy.told, [{ agent: 'agy', choice: { model: 'gemini-test-high' } }, { agent: 'agy', choice: { model: 'gemini-test-low' } }, { agent: 'agy', choice: { model: 'orchestrator' } }]);
});

test('The efforts offered are those of the model chosen, with none for a model that has none', async (t) => {
  const codex = await choiceFrom(t, 'codex', { kept: { codex: { model: 'gpt-other' } } });
  const agy = await choiceFrom(t, 'agy', { kept: { agy: { model: 'gemini-test-high' } } });
  const ofGemini = agy.efforts();
  await agy.press('Orchestrator');

  assert.deepEqual([codex.efforts(), codex.chosen(), ofGemini, agy.efforts()], [['default', 'low'], ['Codex', 'gpt-other', 'default'], ['low', 'high'], []]);
});

test('A choice shows at once, and is taken back with a word of it if the viewer does not keep it', async (t) => {
  /** @type {(answer: Response) => void} */
  let answerWith = () => undefined;
  const from = await choiceFrom(t, 'claude', { kept: { claude: { model: 'opus' } }, answer: () => new Promise((resolve) => void (answerWith = resolve)) });

  await from.press('Haiku');
  const atOnce = from.chosen();
  answerWith(Response.json({ ok: false, error: 'viewer-failed' }, { status: 500 }));
  await settled();

  assert.deepEqual([atOnce, from.chosen()], [['Claude Code', 'Haiku', 'default'], ['Claude Code', 'Opus', 'default']]);
  assert.match(from.said(), /not kept/i);
});

// The list is longer than the menu: drawn anew, it would begin at its top again
test('The model chosen is brought into sight, as the choice opens and as another is chosen', async (t) => {
  /** @type {(string | undefined)[]} */
  const broughtIn = [];
  window.HTMLElement.prototype.scrollIntoView = function () {
    broughtIn.push(this.querySelector('.agy-model-name')?.textContent ?? undefined);
  };
  t.after(() => void Reflect.deleteProperty(window.HTMLElement.prototype, 'scrollIntoView'));

  const from = await choiceFrom(t, 'codex', { kept: { codex: { model: 'gpt-other' } } });
  const asOpened = broughtIn.at(-1);
  await from.press('gpt-test');

  assert.deepEqual([asOpened, broughtIn.at(-1)], ['gpt-other', 'gpt-test']);
});

test('An agent that has no models to tell is not offered beside the others', async (t) => {
  const from = await choiceFrom(t, 'claude', { models: { codex: catalogs.codex } });

  assert.deepEqual(from.agents(), ['Claude Code', 'Codex']);
});

// Codex and agy take models off their lists; Claude Code takes others than those named here
test('A model kept that is none of those listed is shown as it is', async (t) => {
  const from = await choiceFrom(t, 'codex', { kept: { codex: { model: 'gpt-gone', effort: 'low' } } });

  assert.deepEqual([from.chosen(), from.models()], [['Codex', 'gpt-gone · low'], ['As Codex is set', 'gpt-gone · low', 'gpt-test', 'gpt-other']]);
});

test('What the viewer keeps is not made up when it does not tell', async (t) => {
  const from = await choiceFrom(t, 'claude');
  const { fetch } = globalThis;
  globalThis.fetch = async () => Response.json({ login: 'needed' });
  const away = createStartChoice('claude');
  away.show();
  await settled();
  globalThis.fetch = fetch;

  assert.deepEqual([from.chosen(), [...away.element.querySelectorAll('.agy-model-option')].length], [['Claude Code', 'As Claude Code is set'], 0]);
  assert.match(away.element.querySelector('.agy-picker-status')?.textContent ?? '', /viewer/);
});
