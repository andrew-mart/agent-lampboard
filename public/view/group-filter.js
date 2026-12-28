// @ts-check
// The groups of workspaces left out of the lists (model/group-filter.js), told over them: the one shown alone, or those
// hidden — each a button that shows it again — with how much is left out and how many of it wait for their user, until ✕
// shows every group. The groups are chosen at their heads in the sidebar (herdr-sidebar.js).
import { everyGroup, withGroupShown } from '../model/group-filter.js';
import { h } from './dom.js';
import { createNarrowedBar, narrowedParts } from './narrowed-bar.js';

/** @param {import('../model/group-filter.js').GroupName} group */
const nameOf = (group) => group ?? 'No group';

/**
 * @param {{ choose: (shown: import('../model/group-filter.js').GroupsShown) => void }} parts — choose: other groups to be shown
 * @returns {{ now: HTMLElement, show: (shown: import('../model/group-filter.js').GroupsShown, left: { count: number, waiting: number }) => void }}
 *   — now: the bar, for over the lists; show: drawn for the groups shown now, with how many tabs are left out and how many
 *   of them wait for their user
 */
export function createGroupFilter({ choose }) {
  const now = createNarrowedBar();
  /** @param {Exclude<import('../model/group-filter.js').GroupsShown, { kind: 'all' }>} shown @returns {HTMLElement[]} */
  const namesOf = (shown) => {
    if (shown.kind === 'only') return [h('span', { className: 'lists-narrowed-name', text: nameOf(shown.group) })];
    const names = shown.groups.map((group) => {
      const button = h('button', { className: 'group-filter-hidden', text: nameOf(group), title: `Show ${nameOf(group)} in the lists again`, attrs: { type: 'button' } });
      button.addEventListener('click', () => choose(withGroupShown(shown, group)));
      return button;
    });
    return [h('span', { className: 'group-filter-names' }, names)];
  };
  return {
    now,
    show(shown, left) {
      now.hidden = shown.kind === 'all';
      if (shown.kind === 'all') return;
      now.replaceChildren(
        ...narrowedParts({
          iconName: shown.kind === 'only' ? 'layers' : 'hide',
          names: namesOf(shown),
          left,
          leftTitle: 'The tabs open in the hidden groups: they stay open',
          showAll: { title: 'Show every group again', press: () => choose(everyGroup) },
        }),
      );
    },
  };
}
