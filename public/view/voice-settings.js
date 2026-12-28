// @ts-check
// What a call with Codex, or a meeting that it listens to, is begun with: chosen in a dialog, from which a call on another
// device is followed, too, and the meetings saved are read.
import { analysisSettings } from './meeting-analysis.js';
import { h } from './dom.js';

/** @typedef {import('./voice-input.js').Capture & import('./meeting-analysis.js').Analysis & {mode:'document'|'meeting'|'spoken'|'silent', trigger:'manual'|'auto'|'all', instructions:string, persist:boolean,journal:boolean}} Choices */

/** @param {string} title @param {string} label */
export function action(title, label = title) {
  return h('button', { text: title, attrs: { type: 'button', 'aria-label': label } });
}

/** @param {string} name @param {readonly [string,string][]} options */
function select(name, options) {
  return h(
    'select',
    { className: 'meeting-' + name },
    options.map(([value, text]) => h('option', { text, attrs: { value } })),
  );
}

/** @param {string} text @param {HTMLElement} input */
function label(text, input) {
  return h('label', {}, [h('span', { text }), input]);
}

/**
 * @param {string} session
 * @param {{ start: (choices: Choices) => void, follow: () => void, archive: () => void }} actions — follow: the call of the
 *   session that goes on elsewhere; archive: its meetings saved
 * @param {import('./overlays.js').Overlays} overlays
 */
export function settings(session, { start, follow, archive }, overlays) {
  const analysis = analysisSettings(session);
  const title = h('h2', { text: 'Voice & meetings' });
  const done = action('Close', 'Close voice settings');
  const mode = select('mode', [
    ['document', 'Meeting · live document'],
    ['meeting', 'Meeting · quick hints'],
    ['spoken', 'Codex chat · spoken'],
    ['silent', 'Codex chat · text only'],
  ]);
  const source = select('source', [
    ['mic', 'Microphone'],
    ['both', 'Microphone + computer sound'],
    ['system', 'Computer sound only'],
  ]);
  const screen = select('screen', [
    ['off', 'No screenshots'],
    ['manual', 'On request'],
    ['auto', 'With automatic hints'],
  ]);
  const trigger = select('trigger', [
    ['auto', 'When helpful'],
    ['all', 'After each utterance'],
    ['manual', 'Only when I ask'],
  ]);
  const instructions = h('textarea', {
    attrs: { rows: '4', maxlength: '8000', placeholder: 'Goals, project notes, language, when to help…' },
  });
  const store = h('input', { attrs: { type: 'checkbox', checked: '' } });
  const keep = label('Save completed sections on this server', store);
  keep.className = 'meeting-store';
  const journal = h('input', { className: 'meeting-journal-choice', attrs: { type: 'checkbox', checked: '' } });
  const log = label('Save journal on this server (transcript, tasks and answers)', journal);
  log.className = 'meeting-store';
  const quick = h('input', { attrs: { type: 'checkbox' } });
  const quickLog = label('Save journal on this server (transcript and hints)', quick);
  quickLog.className = 'meeting-store';
  const saved = action('Saved meetings');
  const read = action('Follow this call', 'Follow this call');
  const go = action('Start on this device', 'Start with these settings');
  go.className = 'meeting-primary';
  const hints = h('div', { className: 'meeting-fields' }, [
    label('Suggest', trigger),
    analysis.element,
    label('Instructions & context', instructions),
  ]);
  const note = h('p', { className: 'meeting-note' });
  const modal = h('dialog', { className: 'meeting-dialog', attrs: { 'aria-label': 'Voice and meeting options' } }, [
    h('div', { className: 'meeting-bar' }, [title, done]),
    h('div', { className: 'meeting-body' }, [
      h('div', { className: 'meeting-follow' }, [h('span', { text: 'Reading on another device? No microphone needed.' }), read]),
      label('Mode', mode),
      label('Audio input', source),
      label('Screen', screen),
      hints,
      keep,
      log,
      quickLog,
      note,
    ]),
    h('div', { className: 'meeting-bar' }, [go, saved]),
  ]);
  function refresh() {
    const meeting = mode.value === 'meeting' || mode.value === 'document';
    hints.hidden = !meeting;
    analysis.showDocument(mode.value === 'document');
    keep.hidden = mode.value !== 'document';
    log.hidden = keep.hidden;
    quickLog.hidden = mode.value !== 'meeting';
    journal.disabled = !store.checked;
    const auto = screen.options.item(2);
    if (auto) auto.disabled = !meeting;
    if (!meeting && screen.value === 'auto') screen.value = 'manual';
    note.textContent =
      (meeting
        ? 'Live text for this session. Separate agents use instructions, speech and optional frames, without terminal tools. '
        : 'Uses the active Codex thread. Spoken requests can trigger agent actions. ') +
      (source.value === 'mic' ? '' : 'Choose a tab or full screen and enable Share audio. ') +
      'Only share audio and images with permission. They go to Codex.';
  }
  store.onchange = mode.onchange = source.onchange = refresh;
  const dismiss = () => overlays.close(modal);
  done.onclick = dismiss;
  saved.onclick = () => {
    dismiss();
    archive();
  };
  read.onclick = () => {
    dismiss();
    follow();
  };
  go.onclick = () => {
    /** @type {Choices} */
    const choices = {
      mode:
        mode.value === 'document'
          ? 'document'
          : mode.value === 'spoken'
            ? 'spoken'
            : mode.value === 'silent'
              ? 'silent'
              : 'meeting',
      source: source.value === 'system' ? 'system' : source.value === 'both' ? 'both' : 'mic',
      screen: screen.value === 'auto' ? 'auto' : screen.value === 'manual' ? 'manual' : 'off',
      trigger: trigger.value === 'manual' ? 'manual' : trigger.value === 'all' ? 'all' : 'auto',
      ...analysis.value(mode.value === 'document'),
      instructions: instructions.value,
      persist: store.checked,
      journal: mode.value === 'document' ? store.checked && journal.checked : mode.value === 'meeting' && quick.checked,
    };
    dismiss();
    start(choices);
  };
  return {
    open() {
      analysis.reset();
      refresh();
      overlays.open(modal, { of: session, closesOn: 'shade' });
    },
    dismiss,
  };
}
