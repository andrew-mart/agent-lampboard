import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { barAboveSession, changingSidebar, clickOn, drawnFrom, failed, page, pressIn, settled, shownIn, web, window } from '../test-support/herdr-views.js';

beforeEach(() => window.document.body.replaceChildren());

/** The open tab asked about in either view, whether to close it, herdr answering when it is told to: its button that closes it. */
const tabClosings = {
  'over the session': (/** @type {import('../test-support/herdr-views.js').Told} */ told) => {
    const { bar, asked, click } = barAboveSession('s3', web, told);
    for (const button of ['.herdr-chip.selected', '.herdr-tab-close']) click(button);
    return { view: bar.element, yes: '.herdr-tab-confirm-close', refused: 'herdr did not close the tab.', asked };
  },
  'in the sidebar': (/** @type {import('../test-support/herdr-views.js').Told} */ told) => {
    const { element, sidebar, asked } = changingSidebar(told);
    sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's3' } }));
    clickOn(element, '.herdr-tab.selected');
    pressIn(element, '.herdr-row-close');
    return { view: element, yes: '.herdr-row-confirm-close', refused: 'herdr did not close it.', asked };
  },
};

/** Whether words are there in a view to be read. @param {HTMLElement} view @param {string} words */
const tells = (view, words) => [...view.querySelectorAll('*')].some((one) => one.childElementCount === 0 && one.textContent === words && one.closest('[hidden]') === null);

for (const [where, start] of Object.entries(tabClosings)) {
  test(`A tab closed ${where} is closed once at a time, and what herdr did not close can be asked for again`, async () => {
    /** @type {(outcome: import('../public/model/herdr-commands.js').Done) => void} */
    let answer = () => undefined;
    const { view, yes, refused, asked } = start({ replies: { closeTab: () => new Promise((resolve) => (answer = resolve)) } });
    const closes = () => asked.filter(([what]) => what === 'closeTab').length;
    const focus = window.document.activeElement === view.querySelector(yes);

    pressIn(view, yes);
    pressIn(view, yes);
    page.press(window.document.body);
    const onItsWay = { closes: closes(), asking: view.querySelector(yes) !== null };
    answer({ ok: false, error: 'failed' });
    await settled();
    const told = { refused: tells(view, refused), asking: view.querySelector(yes) !== null };
    pressIn(view, yes);
    const again = closes();
    answer({ ok: true });
    await settled();

    assert.deepEqual({ focus, onItsWay, told, again, asking: view.querySelector(yes) }, { focus: true, onItsWay: { closes: 1, asking: true }, told: { refused: true, asking: true }, again: 2, asking: null });
  });
}

test('The question whether to close a tab, left on its way to herdr, is not come back to when herdr does not close it', async () => {
  const { bar, asked, click } = barAboveSession('s3', web, { replies: { closeTab: failed } });
  click('.herdr-chip.selected');
  click('.herdr-tab-close');
  click('.herdr-tab-confirm-close');

  page.escape(window.document.body);
  await settled();

  assert.deepEqual({ asked, questions: window.document.querySelectorAll('.herdr-tab-closing').length, menu: shownIn(bar.element, '.herdr-tab-actions') }, { asked: [['closeTab', { tab: 'w2:t3' }]], questions: 0, menu: true });
});
