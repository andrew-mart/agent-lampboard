// @ts-check
// Which model and effort the new sessions of each agent start with, chosen in the place where those of a session are. The viewer
// keeps it, the same for every device, and types it behind the agent's command as a session is started from a page. A session that is
// there already goes on with its own.
import { askerNames, noAnswer } from '../model/composer.js';
import { isRecord, recordOf } from '../model/narrow.js';
import { startChoiceOf } from '../model/start-choices.js';
import { leavesEffort, startingAt, startModelOf, startModels } from '../model/start-models.js';
import { answerMs, askViewer, refusalIn, tellViewer } from './ask-viewer.js';
import { h } from './dom.js';
import { effortHint, modelOption, segment, showModels } from './model-options.js';

/**
 * @typedef {import('../model/composer.js').Agent} Agent
 * @typedef {import('../model/start-choices.js').StartChoice} StartChoice
 * @typedef {import('../model/start-models.js').StartModel} StartModel
 */

/** @typedef {'session' | 'new'} ModelScope — whose model is chosen: that of the session, or that of the new ones */

const address = '/api/start-choices';
/** @type {readonly Agent[]} */
const agents = ['claude', 'codex', 'agy'];

/**
 * The two to go between, over what is chosen.
 * @param {ModelScope} scope
 * @param {(scope: ModelScope) => void} onPick
 */
export function scopeChoice(scope, onPick) {
  return h('span', { className: 'segments scope-choice', attrs: { role: 'group', 'aria-label': 'Which sessions to choose the model of' } }, [
    segment({ text: 'This session', isChosen: scope === 'session' }, () => onPick('session')),
    segment({ text: 'New sessions', title: 'What sessions started from this page begin with', isChosen: scope === 'new' }, () => onPick('new')),
  ]);
}

/** @param {Agent} own — the agent whose new sessions are shown first */
export function createStartChoice(own) {
  let agent = own;
  /** What the viewer keeps; none until it has told. @type {Readonly<Record<string, StartChoice>> | undefined} */
  let kept;
  /** What was chosen here last for an agent, until the viewer has answered. @type {Map<Agent, { choice: StartChoice | undefined }>} */
  const asked = new Map();
  /** The models of each agent; none until they are known. @type {Map<Agent, readonly StartModel[]>} */
  const models = new Map();
  /** What was chosen is told one after another, for the last one to stand. */
  let telling = Promise.resolve();

  const agentButtons = h('span', { className: 'segments start-agents', attrs: { role: 'group', 'aria-label': 'Agent' } });
  const effortButtons = h('span', { className: 'segments', attrs: { role: 'group', 'aria-label': 'Effort of new sessions' } });
  const effortSection = h('div', { className: 'agy-effort-section', attrs: { hidden: '' } }, [h('span', { className: 'agy-picker-label', text: 'Effort' }), effortButtons]);
  const modelList = h('div', { className: 'agy-model-list', attrs: { role: 'group', 'aria-label': 'Models of new sessions' } });
  const loading = h('div', { className: 'agy-picker-empty', text: 'Loading models…' });
  const status = h('div', { className: 'agy-picker-status', attrs: { role: 'status' } });
  const element = h('div', { className: 'agy-picker-part start-choice' }, [
    agentButtons,
    effortSection,
    h('div', { className: 'agy-models-section' }, [h('span', { className: 'agy-picker-label', text: 'Model' }), modelList, loading]),
    h('div', { className: 'start-choice-about', text: 'Sessions you start from this page begin with this.' }),
    status,
  ]);

  const chosen = () => {
    const last = asked.get(agent);
    return last === undefined ? kept?.[agent] : last.choice;
  };

  const draw = () => {
    agentButtons.replaceChildren(...agents.filter((one) => one === own || (models.get(one) ?? []).length > 0).map((one) => segment({ text: askerNames[one], isChosen: one === agent }, () => {
      agent = one;
      status.textContent = '';
      draw();
    })));
    const known = models.get(agent);
    const now = startModelOf(known ?? [], chosen());
    loading.hidden = known !== undefined;
    drawEfforts(now);
    showModels(modelList, kept === undefined ? [] : modelRows(known, now));
  };

  /** @param {readonly StartModel[] | undefined} known @param {ReturnType<typeof startModelOf>} now */
  const modelRows = (known, now) => {
    const choice = chosen();
    const own = modelOption({ name: `As ${askerNames[agent]} is set`, hint: '', isChosen: choice === undefined }, () => choose(undefined));
    // one the agent does not list, or not any more: it is typed all the same
    const other = choice === undefined || known === undefined || now !== undefined ? [] : [modelOption({ name: choice.effort === undefined ? choice.model : `${choice.model} · ${choice.effort}`, hint: 'not listed', isChosen: true }, () => undefined)];
    return [own, ...other, ...(known ?? []).map((model) => modelOption({ name: model.name, hint: effortHint(model), isChosen: model === now?.model }, () => choose(startingAt(model, now?.level))))];
  };

  /** @param {ReturnType<typeof startModelOf>} now */
  const drawEfforts = (now) => {
    effortSection.hidden = now === undefined || now.model.efforts.length === 0;
    if (now === undefined) return;
    const { model, level } = now;
    const own = segment({ text: 'default', title: `The effort that ${askerNames[agent]} is set to`, isChosen: level === undefined }, () => choose(model.plain));
    effortButtons.replaceChildren(...(leavesEffort(model) ? [own] : []), ...model.efforts.map((one) => segment({ text: one.level, isChosen: one.level === level }, () => choose(one.choice))));
  };

  /** It shows at once, and as it was before if the viewer does not keep it. @param {StartChoice | undefined} choice — none: the agent's own settings */
  const choose = (choice) => {
    const told = { agent, choice };
    asked.set(told.agent, told);
    status.textContent = '';
    draw();
    telling = telling.then(() => tell(told));
  };

  /** @param {import('../model/start-choices.js').StartChange} told */
  const tell = async (told) => {
    const refusal = refusalIn(await tellViewer(address, { agent: told.agent, choice: told.choice ?? null }));
    if (refusal === undefined) kept = keptWith(kept, told);
    if (asked.get(told.agent) !== told) return;
    asked.delete(told.agent);
    if (refusal !== undefined) status.textContent = `Not kept for ${askerNames[told.agent]}: ${refusal === 'no-answer' ? noAnswer : refusal}`;
    draw();
  };

  const readKept = async () => {
    const reply = await askViewer(address, {}, { withinMs: answerMs });
    kept = isRecord(reply) ? recordOf(reply.choices, startChoiceOf) : undefined;
    if (kept === undefined) status.textContent = 'The viewer did not tell what new sessions start with.';
    draw();
  };

  /** @param {Agent} one */
  const readModels = async (one) => {
    const { address: from, read } = startModels[one];
    models.set(one, read(from === undefined ? undefined : await askViewer(from)));
    draw();
  };

  return {
    element,
    /** It is opened: what was chosen on another device since shows too. */
    show() {
      agent = own;
      status.textContent = '';
      draw();
      // behind what was chosen a moment ago: it is not to show as it was before that
      telling = telling.then(readKept);
      for (const one of agents) void readModels(one);
    },
  };
}

/**
 * What the viewer keeps after a change.
 * @param {Readonly<Record<string, StartChoice>> | undefined} kept
 * @param {import('../model/start-choices.js').StartChange} change
 */
function keptWith(kept, { agent, choice }) {
  const { [agent]: _before, ...others } = kept ?? {};
  return choice === undefined ? others : { ...others, [agent]: choice };
}
