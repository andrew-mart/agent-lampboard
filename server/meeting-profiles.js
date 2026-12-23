// @ts-check
import { tags } from '../public/model/meeting-layout.js';

const presentation = {
  general: 'Choose the smallest layout that clarifies the answer.',
  grooming:
    'Use compare or a table for changed requirements. Label proposals and decisions in words. Use checklist for acceptance cases.',
  algorithm: 'Show a trace with steps or a table, then code or a compact complexity comparison.',
  design: 'Draw the service path with flow. Use compare for trade-offs and risk for failure points.',
};

const writerFormat = [
  'First line: one short plain-text answer in the meeting language, useful on its own. It appears immediately. No title, Markdown, HTML or preamble on that line.',
  'Then start a NEW LINE with one compact HTML fragment adding evidence, a diagram or an actionable detail. Omit the fragment only for a trivial answer. No Markdown fences. Do not repeat the first line.',
  'Use these ready-made blocks as appropriate: <div class="compare"><div><small>A</small><strong>X</strong></div><div><small>B</small><strong>Y</strong></div></div>, <ol class="flow"><li>A</li><li>B</li></ol>, ol.steps, ul.checklist, p.risk, p.decision, p.question, table, pre with code. Replace placeholders with real content.',
  'Or compose your own nested HTML layout. Only tags: ' +
    tags.join(' ') +
    '. Only attribute: class with one of the block names. No styles, scripts, links or images. Close every element except br. Escape < and & in code. Keep it readable on a phone. Maximum 140 visible words.',
].join('\n');

const profiles = {
  general: {
    route: 'Group by question. Revisit unresolved details and distinguish new evidence from repetition.',
    writer: 'Give the direct answer or key takeaway. Add one useful caveat or clarifying question if needed.',
  },
  grooming: {
    route:
      'Group requirements, acceptance criteria, project behaviour and dependencies by feature. Route new exceptions, changed numbers and conflicting claims to the affected section. Keep a proposal separate from a decision.',
    writer:
      'Start with the practical implication. Separate agreed requirements, existing behaviour, proposals and unresolved contradictions. Add an acceptance example or a concrete question that could resolve the gap. Do not invent owners or deadlines.',
  },
  algorithm: {
    route:
      'Keep a problem, examples and changing constraints together. Treat an altered constraint or counterexample as a correction to the same problem. Open a new section for a distinct problem.',
    writer:
      'Lead with the algorithm and invariant, then justify correctness. State time and space complexity and one edge case. Re-evaluate the approach after a constraint changes. Ask for missing bounds rather than guessing them.',
  },
  design: {
    route:
      'Track capacity, contracts, reliability and storage by component. Connect changes in scale or failure assumptions to affected components. Separate a proposed architecture from the deployed one.',
    writer:
      'Show the key trade-off first. Explain the data path and failure modes. Label assumptions, estimate capacity only from stated numbers, include units and point out the next bottleneck. Use a short arrow diagram if helpful.',
  },
};

/** @typedef {keyof typeof profiles} Profile */
/** @param {unknown} name @returns {Profile | undefined} */
export function parseProfile(name) {
  if (name === undefined) return 'general';
  if (name === 'general' || name === 'grooming' || name === 'algorithm' || name === 'design') return name;
  return undefined;
}

/** @param {Profile} profile */
export function instructionsFor(profile) {
  const rules = profiles[profile];
  return {
    dispatcher: [
      'Route only. No answers, drafts or commands. Return 0–4 short assignments in the meeting language. Reuse an existing section id, or use section 0 with a short new title. Keep each task under 20 words.',
      'Check accepted text and running tasks. Skip covered points, filler and duplicate work unless required is true. Reopen for corrections or new evidence. A still-visible screen alone is not a new topic.',
      'Use only the current section index as authoritative. Keep the latest utterance distinct from earlier context.',
      rules.route,
    ].join(' '),
    writer: [
      'Write only the specified section as a complete replacement. Answer the question directly first. Explain what is known, what is a hypothesis and what is missing. Do not just restate the question.',
      'Use prior checks from this topic, but trust the supplied previous text and newest corrections over old drafts. Do not treat other agents’ unverified conclusions as facts.',
      rules.writer,
      writerFormat,
      presentation[profile],
    ].join('\n'),
    /** @param {boolean} required */
    hint(required) {
      return (
        (required
          ? 'Answer the current question.'
          : 'Reply with just ~ for filler or duplicates. Otherwise give a concise hint.') +
        ' ' +
        rules.writer
      );
    },
  };
}
