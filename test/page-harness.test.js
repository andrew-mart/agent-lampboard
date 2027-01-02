// A session's harness from the head of the session, in the side panel of the whole page: what it is asked for, and what leads on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, session } from '../test-support/memory-viewer.js';

const cart = session({ title: 'Fix the cart', cwd: '/home/ann/shop', minutesAgo: 20, said: [answer('The cart is fixed.')] });
const icons = session({ title: 'Draw the icons', cwd: '/home/ann/site', minutesAgo: 90, said: [answer('The icons are drawn.')] });
const files = { '/home/ann/shop/CLAUDE.md': 'Use tabs.' };
/** What the viewer tells of the cart's: its rules, and a hook that is to be turned off. */
const harness = {
  agent: 'claude',
  cwd: '/home/ann/shop',
  isSetUpKnown: true,
  rules: [{ key: 'rules:/home/ann/shop/CLAUDE.md', path: '/home/ann/shop/CLAUDE.md', scope: 'project', state: 'read', times: 1, tokens: 900, copies: 1 }],
  skills: [],
  servers: [],
  hooks: [{ key: 'hook:Stop:node done.cjs', event: 'Stop', type: 'command', runs: 'node done.cjs', scope: 'user', places: [], times: 0, tokens: 0, gave: 0, failures: 0, ms: 0 }],
  plugins: [],
  firings: [],
};

test('The context over a session leads to its harness in the side panel, which tells of the other session once that is opened', async (t) => {
  const page = await openPage(t, { sessions: [cart, icons], files }, { at: `#/${cart.id}` });
  page.viewer.answers('GET /api/harness', harness, { times: 1 });
  const before = page.viewer.asked('GET /api/harness').length;
  await page.press('Context', { in: '.head-facts' });
  await page.press('Rules', { in: '.harness-tabs' });
  const ofCart = page.texts('.harness-name');
  await page.open(icons);
  const ofIcons = page.texts('.harness-body');
  await page.key('Escape');
  await page.open(cart);

  assert.deepEqual([before, ofCart, ofIcons], [0, ['shop/CLAUDE.md'], ['No file of rules is in the context.']]);
  assert.equal(page.viewer.asked('GET /api/harness').length, 2, 'asked for while nobody looks at it');
});

test('A file of rules opens in the panel over the harness, which is a step back', async (t) => {
  const page = await openPage(t, { sessions: [cart], files }, { at: `#/${cart.id}` });
  page.viewer.answers('GET /api/harness', harness);
  await page.press('Context', { in: '.head-facts' });
  await page.press('Rules', { in: '.harness-tabs' });

  await page.press('shop/CLAUDE.md');
  const [opened, back] = [page.texts('.panel-name'), page.texts('.panel-back')];
  await page.press('Back to the harness');

  assert.deepEqual([opened, back, page.texts('.panel-name')], [['CLAUDE.md'], ['← Harness'], ['Harness']]);
  assert.deepEqual(page.texts('.harness-tab[aria-selected="true"]'), ['Rules 1'], 'at the tab that it was left at');
});

test('A hook turned off is told to the viewer, and the harness asked for anew; asked which rules it went by, the session has a side question', async (t) => {
  const page = await openPage(t, { sessions: [cart], herdr: { shop: { cart: { session: cart } } }, files }, { at: `#/${cart.id}` });
  page.viewer.answers('GET /api/harness', harness);
  page.viewer.answers('POST /api/harness/switch', { ok: true });
  await page.press('Context', { in: '.head-facts' });
  await page.press('Hooks', { in: '.harness-tabs' });
  const before = page.viewer.asked('GET /api/harness').length;
  await page.press('The hook');
  const after = page.viewer.asked('GET /api/harness').length;
  await page.press('Rules', { in: '.harness-tabs' });
  await page.press('Ask the session which of them it went by');

  assert.deepEqual(page.viewer.asked('POST /api/harness/switch').map(({ body }) => body), [{ session: cart.id, of: 'hook', key: 'hook:Stop:node done.cjs', isOn: false }]);
  assert.equal(after - before, 1);
  assert.match(String(page.viewer.asked('POST /api/btw')[0]?.body.question), /^Which of the rules given to you in CLAUDE\.md/);
});

test('Nothing tells what the model of agy is sent: the context over its session leads nowhere', async (t) => {
  const plan = session({ title: 'Plan the trip', cwd: '/home/ann/trip', minutesAgo: 5, said: [answer('A plan.')], agent: 'agy' });
  const page = await openPage(t, { sessions: [plan] }, { at: `#/${plan.id}` });

  assert.deepEqual([page.texts('.fact-context-pick'), page.texts('.head-harness')], [[], []]);
});

test('While the panel shows it, the harness is asked for anew as the context grows, once for answers that come close together', async (t) => {
  const page = await openPage(t, { sessions: [cart] }, { at: `#/${cart.id}` });
  /** @param {number} tokens */
  const grown = (tokens) => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-6', content: [], usage: { input_tokens: tokens } } });
  await page.press('Context', { in: '.head-facts' });
  const before = page.viewer.asked('GET /api/harness').length;
  const asked = () => page.viewer.asked('GET /api/harness').length - before;

  await page.viewer.writes(cart, grown(1000));
  await page.viewer.writes(cart, grown(2000));
  await page.passes(4000);
  const shown = asked();
  await page.key('Escape');
  await page.viewer.writes(cart, grown(3000));
  await page.passes(4000);

  assert.deepEqual([before, shown, asked()], [1, 1, 1]);
});
