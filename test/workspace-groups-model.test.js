import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupDroppedBefore, groupedItems, workspaceDropped } from '../public/model/workspace-groups.js';
import { parseHerdrLayout } from '../public/model/herdr.js';

/** @param {string} id @param {string} [group] @returns {import('../public/model/herdr.js').HerdrWorkspace} */
const workspace = (id, group) => ({ id, number: 1, label: id, status: 'idle', activeTab: undefined, ...(group === undefined ? {} : { group }), tabs: [] });
/** @param {readonly import('../public/model/workspace-groups.js').ListItem[]} items */
const drawn = (items) => items.map((item) => (item.kind === 'group' ? `[${item.name ?? 'rest'}]` : item.workspace.id));

// Each group under its name, in the groups' order, its workspaces in herdr's; the workspaces of no group after them all,
// under a head of their own; a group with none of its workspaces listed has no name in the list, and with no groups
// there are no heads
test('The workspaces are listed by their groups, each under its name', () => {
  const listed = [workspace('api', 'Work'), workspace('notes'), workspace('trips', 'Home'), workspace('web', 'Work'), workspace('misc')];
  assert.deepEqual(drawn(groupedItems(listed, ['Home', 'Hidden', 'Work'])), ['[Home]', 'trips', '[Work]', 'api', 'web', '[rest]', 'notes', 'misc']);
  assert.deepEqual(drawn(groupedItems([workspace('a'), workspace('b')], [])), ['a', 'b']);
  assert.deepEqual(drawn(groupedItems([workspace('a', 'Work')], ['Work'])), ['[Work]', 'a']);
  assert.deepEqual(drawn(groupedItems([workspace('a')], ['Hidden'])), ['a'], 'none of the groups listed: nothing to tell the rest from');
  assert.deepEqual(drawn(groupedItems([workspace('a')], ['Hidden'], 'always')), ['[rest]', 'a'], 'the groups hidden: the head has the button that shows them again');
});

// herdr's order: api, notes, hidden, trips, web, misc — drawn as [Home], trips, [Work], api, web, [rest], notes, misc
const items = groupedItems([workspace('api', 'Work'), workspace('notes'), workspace('trips', 'Home'), workspace('web', 'Work'), workspace('misc')], ['Home', 'Work']);
const all = ['api', 'notes', 'hidden', 'trips', 'web', 'misc'];

// A workspace let go between the rows goes into the group whose name is over that place, in herdr beside the neighbour it
// has there: before the one after it, else after the one before; over the first name it is first in that group
test('A workspace dropped joins the group it is let go in, beside its neighbour there', () => {
  assert.deepEqual(
    [0, 1, 2, 4, 5, 6, 8].map((place) => workspaceDropped(items, place, all)),
    [
      { group: 'Home', place: 3 },
      { group: 'Home', place: 3 },
      { group: 'Home', place: 4 },
      { group: 'Work', place: 4 },
      { group: 'Work', place: 5 },
      { group: undefined, place: 1 },
      { group: undefined, place: 6 },
    ],
  );
  assert.deepEqual(workspaceDropped(groupedItems([workspace('a'), workspace('b')], []), 0, ['a', 'b']), { group: undefined, place: 0 });
});

// A group's name dragged takes the group before the one whose name comes next — let go among another group's workspaces,
// it goes after that group; the groups with nothing listed keep their places
test('A group dropped goes before the next one, or after the last', () => {
  const three = groupedItems([workspace('a', 'A'), workspace('b', 'B'), workspace('c', 'C')], ['A', 'B', 'C']);
  const groups = ['A', 'B', 'Unlisted', 'C', 'Last unlisted'];
  assert.deepEqual(
    [groupDroppedBefore(three, 'C', 0, groups), groupDroppedBefore(three, 'C', 1, groups), groupDroppedBefore(three, 'A', 3, groups), groupDroppedBefore(three, 'A', 6, groups), groupDroppedBefore(three, 'C', 3, groups)],
    ['A', 'B', 'C', 'Last unlisted', 'Unlisted'],
  );
  assert.equal(groupDroppedBefore(three, 'A', 6, ['A', 'B', 'C']), undefined);
});

test('The groups come with what herdr shows', () => {
  const layout = parseHerdrLayout({ herdr: true, groups: ['Work', 7], workspaces: [{ ...workspace('w1', 'Work'), activeTab: 'w1:t1' }, { ...workspace('w2'), group: 7 }, workspace('w3', 'Not told')] });
  assert.deepEqual([layout.groups, layout.workspaces.map((one) => one.group)], [['Work'], ['Work', undefined, undefined]], 'a group not among them would hide its workspace');
});
