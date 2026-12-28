import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { barAboveSession, changingSidebar, drawnFrom, settled, web, window } from '../test-support/herdr-views.js';

/** @typedef {import('../test-support/herdr-views.js').Asked} Asked */
/** @typedef {Pick<import('../public/model/herdr.js').HerdrLayout, 'claudeGpt' | 'agy'>} Installed — besides Claude Code and Codex */

beforeEach(() => window.document.body.replaceChildren());

const everything = /** @type {const} */ ({ claudeGpt: true, agy: true });

/** Both forms, opened: what each asks herdr, the buttons that start something, and Cancel, the last. */
const forms = {
  'A new tab': (/** @type {Installed} */ installed) => {
    const { bar, asked, click } = barAboveSession();
    bar.show(drawnFrom({ herdr: true, ...installed, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
    click('.herdr-tab-new');
    return { view: bar.element, asked, buttons: buttonsIn(bar.element, '[class*="herdr-tab-new-"]:not(.herdr-tab-new-folder)') };
  },
  'A new workspace': (/** @type {Installed} */ installed) => {
    const { element, sidebar, asked } = changingSidebar();
    sidebar.show(drawnFrom({ herdr: true, ...installed, workspaces: [web] }));
    sidebar.newButton.click();
    return { view: element, asked, buttons: buttonsIn(element, '.herdr-new-actions button') };
  },
};

/** @param {HTMLElement} view @param {string} selector */
const buttonsIn = (view, selector) => [...view.querySelectorAll(selector)].filter((button) => button instanceof window.HTMLButtonElement);

/** What the new tabs and workspaces asked for start with. @param {Asked[]} asked */
const startedWith = (asked) => asked.filter(([what]) => what.startsWith('create')).map(([, parts]) => Reflect.get(Object(parts), 'start'));

for (const [what, opened] of Object.entries(forms)) {
  // Named on hover, for they fit on one line in a narrow sidebar: a terminal by its icon, the agents by their own marks
  test(`${what} starts with a terminal, or with any agent the computer has, each by an icon of its own`, () => {
    const { buttons } = opened(everything);

    const looks = buttons.map((button) => {
      const drawn = button.querySelector('svg');
      return [button.title, drawn === null ? 'nothing' : (drawn.getAttribute('data-agent') ?? 'icon'), button.textContent];
    });

    assert.deepEqual(looks, [
      ['Terminal', 'icon', ''],
      ['Claude Code (Enter)', 'claude', ''],
      ['Claude GPT', 'claude-gpt', ''],
      ['Codex', 'codex', ''],
      ['Antigravity CLI', 'agy', ''],
      ['Cancel (Esc)', 'icon', ''],
    ]);
  });

  test(`${what} is not offered an agent that the computer does not have`, () => {
    const { buttons } = opened({});

    assert.deepEqual(buttons.map(({ title }) => title), ['Terminal', 'Claude Code (Enter)', 'Codex', 'Cancel (Esc)']);
  });

  for (const [at, start] of ['shell', 'claude', 'claude-gpt', 'codex', 'agy'].entries()) {
    test(`${what} opens with ${start} by its button`, async () => {
      const { buttons, asked } = opened(everything);

      buttons[at]?.click();
      await settled();

      assert.deepEqual(startedWith(asked), [start]);
    });
  }

  test(`${what} is asked for once, though Enter is pressed again while it opens`, async () => {
    const { view, asked } = opened({});
    const name = view.querySelector('input[aria-label^="Name of the new"]');

    for (let press = 0; press < 2; press++) name?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settled();

    assert.deepEqual(startedWith(asked), ['claude']);
  });
}
