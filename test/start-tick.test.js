import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, Node: window.Node, CustomEvent: window.CustomEvent });
const { createStartTick } = await import('../public/view/start-tick.js');
const { unsavedEvent } = await import('../public/view/viewer-store.js');

/** @typedef {import('../public/model/start-choices.js').StartChoice} StartChoice */

const opus = { model: 'opus', effort: 'max' };
const sonnet = { model: 'sonnet', effort: 'high' };

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The box in a panel of Claude Code's models, opened with a model chosen there.
 * @param {import('node:test').TestContext} t
 * @param {StartChoice | undefined} chosen
 * @param {{ kept?: StartChoice, tells?: () => Response | undefined, refuses?: () => Response | undefined | Promise<undefined> }} [viewer] -
 *   kept: what new sessions start with, by the viewer; tells: what comes in place of that; refuses: what it answers to a change that it
 *   does not make. It tells what it keeps, and makes each change, unless told
 */
async function tickBeside(t, chosen, { kept, tells = () => undefined, refuses = () => undefined } = {}) {
  /** @type {unknown} */
  let keptNow = kept;
  /** What the viewer was told. @type {unknown[]} */
  const told = [];
  /** All that came to it, in its order. @type {string[]} */
  const came = [];
  const { fetch } = globalThis;
  globalThis.fetch = async (_address, init) => {
    came.push(init?.method === 'POST' ? 'a change' : 'a question');
    if (init?.method !== 'POST') return tells() ?? Response.json({ choices: { claude: keptNow } });
    const change = JSON.parse(String(init.body));
    told.push(change);
    const refusal = await refuses();
    if (refusal !== undefined) return refusal;
    keptNow = change.choice;
    return Response.json({ ok: true });
  };
  t.after(() => void (globalThis.fetch = fetch));
  const tick = createStartTick('claude');
  window.document.body.replaceChildren(tick.element);
  tick.open();
  tick.show(chosen);
  await settled();
  const box = tick.element.querySelector('input');
  assert.ok(box instanceof window.HTMLInputElement);
  return {
    tick,
    told,
    came,
    /** Whether it is ticked, and the words beside it; nothing where it is not there. */
    shown: () => (tick.element.hidden ? '' : `${box.checked ? '☑' : '☐'} ${tick.element.textContent}`),
    canPress: () => !box.disabled,
    async press() {
      box.click();
      await settled();
    },
  };
}

test('The box is ticked while new sessions start with what is chosen, and tells what they start with otherwise', async (t) => {
  const { tick, shown } = await tickBeside(t, opus, { kept: opus });
  const withTheSame = shown();
  tick.show(sonnet);
  const withAnother = shown();
  const { shown: withNone } = await tickBeside(t, opus);

  assert.deepEqual([withTheSame, withAnother, withNone()], [
    '☑ Use by default',
    '☐ Use by default now Opus · max',
    '☐ Use by default',
  ]);
});

// Who ticks it to see what it does, and takes the tick off again, has changed nothing
test('Ticked, new sessions start with what is chosen; unticked, as before the panel was opened, or as the agent is set', async (t) => {
  const over = async (/** @type {StartChoice | undefined} */ kept) => {
    const { press, shown, told } = await tickBeside(t, sonnet, kept && { kept });
    const states = [shown()];
    for (let presses = 0; presses < 2; presses++) {
      await press();
      states.push(shown());
    }
    return { states, told };
  };

  const [off, on, instead] = ['☐ Use by default', '☑ Use by default', '☐ Use by default now Opus · max'];
  const [toSonnet, toOpus, toNone] = [sonnet, opus, null].map((choice) => ({ agent: 'claude', choice }));
  assert.deepEqual([await over(undefined), await over(opus), await over(sonnet)], [
    { states: [off, on, off], told: [toSonnet, toNone] },
    { states: [instead, on, instead], told: [toSonnet, toOpus] },
    { states: [on, off, on], told: [toNone, toSonnet] },
  ]);
});

// The models of Claude Code are gone once one is picked: whoever wants it for the new sessions too ticks the box first. But a session
// that runs on what they all start with is given another model for itself
test('What is chosen after the box was ticked goes along with it, but not under a box that stood ticked as the panel was opened', async (t) => {
  /** @param {{ kept?: StartChoice, isPressed: boolean, isOpenedAgain?: boolean }} how */
  const choosing = async ({ kept, isPressed, isOpenedAgain = false }) => {
    const { tick, press, shown, told } = await tickBeside(t, sonnet, kept && { kept });
    if (isPressed) await press();
    if (isOpenedAgain) tick.open();
    await settled();
    tick.show(opus);
    const untilTaken = shown();
    tick.goAlong();
    await settled();
    return { untilTaken, shown: shown(), told: told.flatMap((one) => (/** @type {{ choice: StartChoice }} */ (one)).choice.model) };
  };

  const [on, instead] = ['☑ Use by default', '☐ Use by default now Sonnet · high'];
  assert.deepEqual([await choosing({ isPressed: true }), await choosing({ kept: sonnet, isPressed: false }), await choosing({ isPressed: true, isOpenedAgain: true })], [
    { untilTaken: on, shown: on, told: ['sonnet', 'opus'] },
    { untilTaken: instead, shown: instead, told: [] },
    { untilTaken: instead, shown: instead, told: ['sonnet'] },
  ]);
});

// The box was ticked for the model of then, and the panel closed; the model was changed in the terminal since
test('A tick made before the panel was opened again says nothing of another model', async (t) => {
  const { tick, press, shown } = await tickBeside(t, sonnet);
  await press();
  tick.show(opus);

  tick.open();

  assert.equal(shown(), '☐ Use by default now Sonnet · high');
});

// By then the panel may be gone, and what its box shows with it: the page says so
test('A tick that the viewer does not keep is off again, and the page tells why', async (t) => {
  /** @type {unknown[]} */
  const said = [];
  const hear = (/** @type {Event} */ event) => event instanceof window.CustomEvent && said.push(event.detail);
  window.addEventListener(unsavedEvent, hear);
  t.after(() => window.removeEventListener(unsavedEvent, hear));
  const refusals = [() => Response.json({ ok: false, error: 'viewer-failed' }, { status: 500 }), () => new Response('<p>Sign in</p>')];

  const shown = [];
  for (const refuses of refusals) {
    const over = await tickBeside(t, sonnet, { kept: opus, refuses });
    await over.press();
    shown.push(over.shown());
  }

  assert.deepEqual(shown, refusals.map(() => '☐ Use by default now Opus · max'));
  assert.deepEqual(said, ['the viewer could not write it, its log says why', 'the viewer did not answer'].map((why) => ({ of: 'start choices', state: 'refused', why: `what new sessions of Claude Code start with — ${why}` })));
});

test('The box is not there while nothing is chosen that a new session could start with', async (t) => {
  const { tick, shown } = await tickBeside(t, undefined, { kept: opus });
  const without = shown();
  tick.show(sonnet);

  assert.deepEqual([without, shown()], ['', '☐ Use by default now Opus · max']);
});

test('What new sessions start with is not made up while the viewer has not told: the box cannot be pressed', async (t) => {
  let isSignedIn = false;
  const { tick, shown, canPress } = await tickBeside(t, sonnet, { kept: opus, tells: () => (isSignedIn ? undefined : new Response('<p>Sign in</p>')) });
  const untold = [shown(), canPress()];
  isSignedIn = true;
  tick.open();
  await settled();

  assert.deepEqual([untold, [shown(), canPress()]], [['☐ Use by default', false], ['☐ Use by default now Opus · max', true]]);
});

// Sent together, they could come to the viewer in another order
test('Each change is told once the one before it was answered, and the last one stands', async (t) => {
  /** @type {(() => void)[]} */
  const answers = [];
  const { tick, press, shown, told, came } = await tickBeside(t, sonnet, { refuses: () => new Promise((resolve) => void answers.push(() => resolve(undefined))) });
  await press();
  await press();
  tick.open();
  await settled();
  const beforeAnswer = [...came];
  for (let answered = 0; answered < 2; answered++) {
    answers.shift()?.();
    await settled();
  }

  assert.deepEqual([beforeAnswer, came], [['a question', 'a change'], ['a question', 'a change', 'a change', 'a question']]);
  assert.deepEqual([told.at(-1), shown()], [{ agent: 'claude', choice: null }, '☐ Use by default']);
});
