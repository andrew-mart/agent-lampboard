import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage, HTMLElement: window.HTMLElement });
const { createUsageRows } = await import('../public/view/usage-rows.js');

const hour = 3_600_000;
/** A window so far used, half of it gone by but for some seconds: time goes on as the test runs. @param {number} percent @param {number} hours */
const half = (percent, hours) => ({ percent, resetsAt: Date.now() + (hours * hour) / 2 + 30_000 });
const claude = () => ({ fiveHour: half(20, 5), sevenDay: half(80, 168), readAt: Date.now() });
const codex = () => ({ sevenDay: half(50, 168), readAt: Date.now() });

/** What the viewer answers, by the address asked: out of reach where there is nothing. @type {Record<string, unknown>} */
let told = {};
globalThis.fetch = async (/** @type {string | URL | Request} */ address) => {
  const answer = told[String(address)];
  if (answer === undefined) throw new TypeError('Failed to fetch');
  return Response.json(answer);
};
beforeEach(() => {
  told = {};
  window.localStorage.clear();
});

/** The rows of a page just opened. */
function rowsOfPage() {
  window.document.body.innerHTML = '<span id="usage-rows"><span id="usage" hidden></span><span id="usage-codex" hidden></span><span id="usage-agy" hidden></span></span>';
  const { refresh } = createUsageRows();
  const rows = window.document.getElementById('usage-rows');
  assert.ok(rows);
  /** @param {string} id */
  const rowOf = (id) => window.document.getElementById(id) ?? assert.fail(`no row ${id}`);
  return {
    refresh: () => refresh({}),
    rowOf,
    /** The windows drawn flat, and those folded, for the styles. */
    look: () => `flat: ${rows.dataset.flat}, folded: ${rows.dataset.folded}`,
    /** @param {string} row @param {string} name */
    meter: (row, name) => rowOf(row).querySelector(`.usage-meter[data-window="${name}"]`) ?? assert.fail(`no meter ${name}`),
  };
}

test('The rows show what was read of each agent: the names of the agents once there are two, on hover the windows counted', async () => {
  const { refresh, rowOf } = rowsOfPage();
  /** What each row says on hover, but for how long ago and how to fold it, and whether it has the mark of its agent. */
  const rows = () => ['usage', 'usage-codex', 'usage-agy'].map((id) => (rowOf(id).hidden ? 'none' : [rowOf(id).querySelector('.usage-agent') !== null, ...rowOf(id).title.split('\n').slice(0, -2)]));
  told = { '/api/usage': claude(), '/api/usage/codex': {}, '/api/usage/agy': {} };
  await refresh();
  const alone = rows();

  told = { ...told, '/api/usage/codex': codex() };
  await refresh();

  const [fiveHours, week] = ['5-hour window: 20% used, 50% of the 5 hours gone, resets in 2h 30m', 'Week: 80% used, 50% of the week gone, resets in 3d 12h'];
  assert.deepEqual(alone, [[false, fiveHours, week], 'none', 'none']);
  assert.deepEqual(rows(), [[true, 'Claude', fiveHours, week], [true, 'ChatGPT / Codex', 'Week: 50% used, 50% of the week gone, resets in 3d 12h'], 'none']);
});

test('What cannot be read now stays as it was read last; what is read as none goes', async () => {
  const { refresh, rowOf } = rowsOfPage();
  told = { '/api/usage': claude(), '/api/usage/codex': codex() };
  await refresh();

  told = { '/api/usage/codex': {} };
  await refresh();

  assert.deepEqual(['usage', 'usage-codex'].map((id) => rowOf(id).hidden), [false, true]);
});

test('Two rows shown say whose they are, whichever of them cannot be read now', async () => {
  const { refresh, rowOf } = rowsOfPage();
  /** Whether each of the two shows, and has the mark of its agent. */
  const rows = async (/** @type {Record<string, unknown>} */ answers) => {
    told = answers;
    await refresh();
    return ['usage', 'usage-codex'].map((id) => [!rowOf(id).hidden, rowOf(id).querySelector('.usage-agent') !== null]);
  };

  const claudeRead = await rows({ '/api/usage': claude() });
  const codexRead = await rows({ '/api/usage/codex': codex() });
  const claudeReadAgain = await rows({ '/api/usage': claude() });
  const codexHasNone = await rows({ '/api/usage/codex': {} });

  assert.deepEqual([claudeRead, codexRead, claudeReadAgain], [[[true, false], [false, false]], [[true, true], [true, true]], [[true, true], [true, true]]]);
  assert.deepEqual(codexHasNone[0], [true, false], 'the one row left needs no mark');
});

// The windows of the rows stand one above the other, so a row keeps the place of one that only another agent counts
test('The 5 hours have a place on both rows while the plan of one agent counts them, and on neither once no plan does', async () => {
  const { refresh, rowOf } = rowsOfPage();
  /** The windows that each of the two rows has a place for, one kept unseen in brackets. */
  const places = async (/** @type {Record<string, unknown>} */ answers) => {
    told = answers;
    await refresh();
    return ['usage', 'usage-codex'].map((id) => [...rowOf(id).querySelectorAll('.usage-meter')].map((meter) => {
      const name = meter.querySelector('.usage-name')?.textContent;
      return meter.classList.contains('usage-absent') ? `(${name})` : name;
    }));
  };
  const { sevenDay, readAt } = claude();

  const countedByClaude = await places({ '/api/usage': claude(), '/api/usage/codex': codex() });
  const countedByNone = await places({ '/api/usage': { sevenDay, readAt }, '/api/usage/codex': codex() });

  assert.deepEqual(countedByClaude, [['5h', '7d'], ['(5h)', '7d']]);
  assert.deepEqual(countedByNone, [['7d'], ['7d']]);
});

// The line runs blue to the nearer of how much is used and how much of the window has gone by, and from there to the farther
// in a colour that says whether the use lags behind the time or runs ahead of it (style.css)
test('The line of a meter tells how the use stands against the time', async () => {
  const { refresh, meter } = rowsOfPage();
  told = { '/api/usage': claude() };
  await refresh();

  const lines = ['5h', '7d'].map((name) => {
    const drawn = meter('usage', name);
    assert.ok(drawn instanceof window.HTMLElement);
    return [drawn.dataset.gap, ...['--fill', '--gap-to', '--pace'].map((property) => drawn.style.getPropertyValue(property))];
  });

  assert.deepEqual(lines, [['spare', '20', '50', '30'], ['over', '50', '80', '-30']]);
});

test("A window's lines turn flat on every row at a press on one of its meters, fold at a second, come back at a third; the page opened anew has them so", async () => {
  told = { '/api/usage': claude(), '/api/usage/codex': codex() };
  let page = rowsOfPage();
  await page.refresh();
  const looks = [page.look()];
  /** @param {Element} pressed @param {Event} [by] */
  const press = (pressed, by = new window.MouseEvent('click', { bubbles: true })) => {
    pressed.dispatchEvent(by);
    looks.push(page.look());
  };

  press(page.meter('usage', '5h').querySelector('.usage-line') ?? assert.fail('no line'));
  press(page.meter('usage-codex', '7d'));
  press(page.meter('usage', '5h'), new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  page = rowsOfPage();
  looks.push(page.look());
  await page.refresh();
  press(page.meter('usage', '5h'));

  assert.deepEqual(looks, ['flat: , folded: ', 'flat: 5h, folded: ', 'flat: 5h 7d, folded: ', 'flat: 7d, folded: 5h', 'flat: 7d, folded: 5h', 'flat: 7d, folded: ']);
});

test('The windows folded before there were flat ones are folded still; what is kept that says nothing changes nothing', () => {
  const looks = ['["5h"]', '{"5h": true}', 'folded'].map((kept) => {
    window.localStorage.setItem('viewer.usageFolds', kept);
    return rowsOfPage().look();
  });

  assert.deepEqual(looks, ['flat: , folded: 5h', 'flat: , folded: ', 'flat: , folded: ']);
});
