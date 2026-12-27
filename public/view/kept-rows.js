// @ts-check
// The rows of a list that is drawn anew every few seconds while agents work: one in which nothing is another keeps its
// element, and the list is touched only where a row comes, goes or is made anew. So the focus in a row, the words selected
// there and a press that a drawing falls into are not lost.

/**
 * @template Facts
 * @param {(facts: Facts, id: string) => HTMLElement} make — of these facts alone: whatever else shows in a row stands still
 * @returns {(id: string, facts: Facts) => HTMLElement} — the row by that id, made anew only for other facts
 */
export function keepRows(make) {
  /** @type {Map<string, { look: string, element: HTMLElement }>} */
  const rows = new Map();
  return (id, facts) => {
    const look = JSON.stringify(facts);
    const known = rows.get(id);
    if (known?.look === look) return known.element;
    const element = make(facts, id);
    rows.set(id, { look, element });
    return element;
  };
}

/**
 * Has these rows in the list, in this order.
 * @param {Element} list
 * @param {readonly Element[]} rows
 */
export function putRows(list, rows) {
  const wanted = new Set(rows);
  for (const row of [...list.children]) if (!wanted.has(row)) row.remove();
  let there = list.firstElementChild;
  for (const row of rows) {
    if (row === there) there = there.nextElementSibling;
    else list.insertBefore(row, there);
  }
}
