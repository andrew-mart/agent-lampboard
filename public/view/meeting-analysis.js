// @ts-check
import { askViewer } from './ask-viewer.js';
import { h } from './dom.js';
import { isRecord } from '../model/narrow.js';

/** @typedef {{folder:string,revision:string}} Project */
/** @typedef {'general'|'grooming'|'algorithm'|'design'} Profile */
/** @typedef {{profile:Profile,fast:boolean,project?:Project,prior?:string}} Analysis */

/** @param {string} text */
function button(text) {
  return h('button', { text, attrs: { type: 'button', 'aria-label': text } });
}
/** @param {string} text @param {HTMLInputElement} box */
function toggle(text, box) {
  return h('label', { className: 'meeting-switch' }, [h('span', { text }), box]);
}

/** @param {string} session */
export function analysisSettings(session) {
  const profile = h('select', { className: 'meeting-profile' }, [
    h('option', { text: 'General meeting', attrs: { value: 'general' } }),
    h('option', { text: 'Backlog grooming', attrs: { value: 'grooming' } }),
    h('option', { text: 'Algorithms', attrs: { value: 'algorithm' } }),
    h('option', { text: 'System design', attrs: { value: 'design' } }),
  ]);
  const fast = h('input', { attrs: { type: 'checkbox', checked: '' } });
  const projectButton = button('Choose project');
  const priorButton = button('Load prior meetings');
  const enabled = h('input', { className: 'meeting-use-project', attrs: { type: 'checkbox', disabled: '' } });
  const explanation = h('p', { className: 'meeting-note', attrs: { role: 'status' } });
  const projectLabel = toggle('Allow read-only search of committed code. Matching lines go to Codex.', enabled);
  projectLabel.hidden = true;
  const prior = h('select', { className: 'meeting-prior', attrs: { 'aria-label': 'Continue from meeting', hidden: '' } });
  const priorNote = h('p', { className: 'meeting-note', attrs: { role: 'status' } });
  const controls = h('div', { className: 'meeting-analysis' }, [
    toggle('Fast routing for clear questions', fast),
    h('p', {
      className: 'meeting-note',
      text: 'Send clear single-topic questions straight to the writer. Ambiguous changes go through the dispatcher.',
    }),
    h('div', { className: 'meeting-choices' }, [projectButton, priorButton]),
    explanation,
    projectLabel,
    priorNote,
    prior,
  ]);
  const element = h('div', {}, [h('label', {}, ['Analysis profile', profile]), controls]);
  /** @type {Project|undefined} */
  let project;
  let generation = 0;
  /** @param {string} path @returns {Promise<unknown>} */
  async function get(path) {
    const answer = await askViewer(path, { session });
    if (answer === undefined) throw new Error('Meeting options unavailable');
    return answer;
  }
  projectButton.onclick = () => {
    const version = generation;
    project = undefined;
    enabled.checked = false;
    projectButton.disabled = true;
    projectLabel.hidden = true;
    explanation.textContent = 'Checking this session’s Git folder…';
    get('/api/meeting-project')
      .then((data) => {
        if (version !== generation) return;
        if (!isRecord(data) || typeof data.folder !== 'string' || typeof data.revision !== 'string') {
          explanation.textContent = 'No Git commit available for this session. Use the context field instead.';
          return;
        }
        project = { folder: data.folder, revision: data.revision };
        explanation.textContent = data.folder + ' · ' + data.revision.slice(0, 10) + ' · excludes uncommitted changes';
        projectLabel.hidden = false;
        enabled.disabled = false;
      })
      .catch(() => {
        if (version === generation) explanation.textContent = 'Could not read the project.';
      })
      .finally(() => {
        if (version === generation) projectButton.disabled = false;
      });
  };
  priorButton.onclick = () => {
    const version = generation;
    priorButton.disabled = true;
    priorNote.textContent = 'Loading…';
    prior.replaceChildren(h('option', { text: 'Start fresh', attrs: { value: '' } }));
    get('/api/meetings')
      .then((data) => {
        if (version !== generation) return;
        if (!Array.isArray(data)) throw new Error('Invalid meeting list');
        for (const row of data.filter(isRecord)) {
          if (
            typeof row.meeting === 'string' &&
            typeof row.count === 'number' &&
            row.count > 0 &&
            typeof row.started === 'number'
          )
            prior.append(
              h('option', {
                text: new Date(row.started).toLocaleString() + ' · ' + row.count + ' sections',
                attrs: { value: row.meeting },
              }),
            );
        }
        prior.hidden = prior.options.length === 1;
        priorNote.textContent = prior.hidden
          ? 'No saved sections for this session.'
          : 'Copy accepted sections into a new meeting. The old transcript stays private.';
      })
      .catch(() => {
        if (version === generation) priorNote.textContent = 'Could not read saved meetings.';
      })
      .finally(() => {
        if (version === generation) priorButton.disabled = false;
      });
  };
  return {
    element,
    /** @param {boolean} documentMode */
    showDocument(documentMode) {
      controls.hidden = !documentMode;
    },
    reset() {
      generation++;
      project = undefined;
      projectButton.disabled = priorButton.disabled = false;
      enabled.checked = false;
      enabled.disabled = true;
      projectLabel.hidden = true;
      prior.replaceChildren();
      prior.hidden = true;
      priorNote.textContent = explanation.textContent = '';
    },
    /** @param {boolean} documentMode @returns {Analysis} */
    value(documentMode) {
      const selected = profile.value;
      return {
        profile: selected === 'grooming' || selected === 'algorithm' || selected === 'design' ? selected : 'general',
        fast: documentMode && fast.checked,
        ...(documentMode && enabled.checked && project ? { project } : {}),
        ...(documentMode && prior.value ? { prior: prior.value } : {}),
      };
    },
  };
}
