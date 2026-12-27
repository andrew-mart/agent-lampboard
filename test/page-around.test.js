import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, prompt, session, turnEnd } from '../test-support/memory-viewer.js';
import { checkout, icons, questions } from '../test-support/sessions.js';

test('A look chosen over a session holds, the page opened anew too', async (t) => {
  const page = await openPage(t, { sessions: [checkout] }, { at: `#/${checkout.id}` });
  /** Of the looks chosen, those the page has. */
  const looks = () => ['[data-theme="light"]', '[data-activity="detailed"]'].filter((look) => page.texts(`${look} h1`).length > 0);
  const before = looks();

  await page.press('Light theme');
  await page.press('Show in detail');
  const chosen = looks();
  await page.reload();

  const both = ['[data-theme="light"]', '[data-activity="detailed"]'];
  assert.deepEqual([before, chosen, looks()], [[], both, both]);
});

test('A look is chosen over a terminal as over a session', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server: {} } } }, { at: '#/pane/w1:p1' });

  await page.press('Show in detail');

  assert.equal(page.texts('[data-activity="detailed"] h1').length, 1);
});

test('Tables shown wide in one session are wide there alone, over a reload too', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] }, { at: `#/${checkout.id}` });
  /** The title of the session shown while its tables are wide. */
  const wide = () => page.texts('[data-session-tables="wide"] .session-head > .title');

  await page.press('Show session details');
  await page.press('Wide');
  const chosen = wide();
  await page.open(icons);
  const other = wide();
  await page.open(checkout);
  await page.reload();

  assert.deepEqual([chosen, other, wide()], [[checkout.title], [], [checkout.title]]);
});

test('The outline lists the prompts of a session and what is flagged in it', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] }, { at: `#/${checkout.id}` });
  const prompts = page.texts('.outline-item.prompt .outline-label');
  const flagged = () => page.texts('.outline-item.bookmark');
  const before = flagged();

  await page.press('Bookmark this message', { in: '.msg.user' });
  await page.open(icons);
  await page.open(checkout);
  const backAgain = flagged();
  await page.reload();
  const reloaded = flagged();
  await page.press('Remove bookmark', { in: '.outline' });

  assert.deepEqual(prompts, ['Why is it flaky?']);
  assert.deepEqual([before, backAgain, reloaded, flagged()], [[], ['Why is it flaky?'], ['Why is it flaky?'], []]);
});

test('A message flagged while the flags of its session are on their way stays flagged as they come', async (t) => {
  const page = await openPage(t, { sessions: [checkout] });
  const flagged = () => page.texts('.outline-item.bookmark');
  page.viewer.hold('GET /api/bookmarks');
  await page.open(checkout);

  await page.press('Bookmark this message', { in: '.msg.user' });
  const pressed = flagged();
  await page.viewer.release('GET /api/bookmarks');

  assert.deepEqual([pressed, flagged()], [['Why is it flaky?'], ['Why is it flaky?']]);
});

test('A part of an answer is copied as it was written by Ctrl+Shift+C, and by Ctrl+C once its reader has it so', async (t) => {
  const told = session({ title: 'Raise the limits', cwd: '/home/ann/shop', minutesAgo: 1, said: [answer('Use **sixty** a minute')] });
  const page = await openPage(t, { sessions: [told] }, { at: `#/${told.id}` });
  const copies = async () => [await page.copy('Use sixty a minute'), await page.copy('Use sixty a minute', { withShift: true })];
  const before = await copies();

  await page.press('Ctrl+C copies selections as markdown, as Ctrl+Shift+C does');

  assert.deepEqual([before, await copies()], [[undefined, 'Use **sixty** a minute'], ['Use **sixty** a minute', 'Use **sixty** a minute']]);
});

test('The outline marks the prompt being read', async (t) => {
  const page = await openPage(t, { sessions: [questions] }, { at: `#/${questions.id}` });

  await page.scrollTo('Question 3');

  assert.deepEqual(page.texts('.outline-item.current .outline-label'), ['Question 3']);
});

test('The work of a subagent opens under the feed, in its own words, and what its program says in the name of that', async (t) => {
  const inAgy = session({ title: 'Asked in agy', cwd: '/home/ann/shop', minutesAgo: 1, agent: 'agy' });
  const page = await openPage(t, { sessions: [inAgy], subagents: { looking: [{ ...prompt('A task has ended'), isMeta: true }, answer('The clock is a real one.')] } });
  const task = { id: 'toolu_1', kind: 'agent', title: 'Look for the clock', startedAt: '2026-11-10T11:59:00.000Z', state: 'running' };
  page.viewer.answers('GET /api/tasks', [task]);
  page.viewer.answers('GET /api/subagents', [{ toolUseId: 'toolu_1', agentId: 'looking' }]);
  await page.open(inAgy);

  await page.press('Look for the clock', { in: '.tasks-bar' });
  await page.press('Look for the clock', { in: '.tasks-list' });

  assert.deepEqual(page.texts('.subagent .card.meta summary, .subagent .md.answer'), ['Antigravity CLI service message', 'The clock is a real one.']);
});

test('What a command at work puts out shows in its row, read on from where it was read to', async (t) => {
  const page = await openPage(t, { sessions: [checkout] });
  const task = { id: 'toolu_2', kind: 'shell', title: 'Start the shop', detail: 'npm start', startedAt: '2026-11-10T11:59:00.000Z', state: 'running', taskId: 'b2', hasOutput: true };
  page.viewer.answers('GET /api/tasks', [task]);
  page.viewer.answers('GET /api/tasks/output', { text: 'Listening', from: 0, size: 9 });
  await page.open(checkout);

  await page.press('Start the shop', { in: '.tasks-bar' });
  await page.press('Start the shop', { in: '.tasks-list' });
  page.viewer.answers('GET /api/tasks/output', { text: ' on 3000', from: 9, size: 17 }, { times: 1 });
  await page.passes(1500);

  assert.deepEqual(page.texts('.task-output'), ['Listening on 3000']);
  const asked = page.viewer.asked('GET /api/tasks/output').map(({ query }) => query);
  assert.deepEqual(asked.slice(0, 2), [{ session: checkout.id, task: 'toolu_2' }, { session: checkout.id, task: 'toolu_2', from: '9' }]);
});

test('What is kept of a session is asked for once as it opens', async (t) => {
  const page = await openPage(t, { sessions: [checkout] });

  await page.open(checkout);

  const kept = ['GET /api/desk', 'GET /api/notes', 'GET /api/pins', 'GET /api/bookmarks', 'GET /api/later'];
  const asked = () => kept.map((request) => page.viewer.asked(request).length);
  const opened = asked();
  // shown from the list the browser saved, then found in the one the viewer has now
  await page.reload();

  assert.deepEqual([opened, asked()], [[1, 1, 1, 1, 1], [2, 2, 2, 2, 2]]);
});

// While its agent runs in herdr the model can be chosen there
for (const [where, herdr] of /** @type {const} */ ([['run in herdr', { shop: { tests: { session: checkout } } }], ['run elsewhere', undefined]])) {
  test(`The model of an answer stands over a session ${where}, and how much of its context is taken`, async (t) => {
    const page = await openPage(t, { sessions: [checkout], ...(herdr && { herdr }) }, { at: `#/${checkout.id}` });
    const message = { role: 'assistant', model: 'claude-sonnet-4-5', content: [], usage: { input_tokens: 50_000 } };

    await page.viewer.writes(checkout, { type: 'assistant', message });

    assert.match(page.texts('.session-head .fact').join(), /Sonnet 4\.5,50k \/200k/);
  });
}

test('Over a session stands that its agent works, until it ends the turn: the branch, the tasks and what the box shows are asked for again then', async (t) => {
  const asked = session({ title: 'Move the clock out', cwd: '/home/ann/shop', minutesAgo: 1, said: [prompt('Move it out')] });
  const page = await openPage(t, { sessions: [asked] }, { at: `#/${asked.id}` });
  page.viewer.answers('GET /api/branch', { branch: 'fake-clock' });
  const over = () => [page.texts('.session-head [data-status="working"]').length, page.texts('.fact-branch')];
  const requests = ['GET /api/branch', 'GET /api/tasks', 'GET /api/live'].map((request) => () => page.viewer.asked(request));
  const [before, times] = [over(), requests.map((all) => all().length)];

  await page.viewer.writes(asked, answer('Done, on a branch.'), turnEnd());

  assert.deepEqual([before, over()], [[1, []], [0, ['fake-clock']]]);
  assert.deepEqual(requests.map((all, index) => all().slice(times[index]).map(({ query }) => query)), Array(3).fill([{ session: asked.id }]));
});

// Antigravity CLI stopped writes nothing of it, the others do
for (const { agent, status } of /** @type {const} */ ([{ agent: 'agy', status: 'idle' }, { agent: 'claude', status: 'working' }, { agent: 'codex', status: 'working' }])) {
  test(`A prompt of ${agent} nothing was written after, the agent at its prompt again, is taken for ${status === 'idle' ? 'stopped' : 'being worked on'}`, async (t) => {
    const asked = session({ title: 'Sort the photos', cwd: '/home/ann/photos', minutesAgo: 1, agent, said: [prompt('Sort them')] });
    const page = await openPage(t, { sessions: [asked], herdr: { photos: { sort: { session: asked } } } }, { at: `#/${asked.id}` });

    assert.equal(page.texts(`.session-head [data-status="${status}"]`).length, 1);
  });
}

test('A conversation of agy is restarted with where it compacts, as the viewer keeps it', async (t) => {
  const conversation = session({ title: 'Sort the photos', cwd: '/home/ann/photos', minutesAgo: 1, agent: 'agy' });
  const page = await openPage(t, { sessions: [conversation], herdr: { photos: { sort: { session: conversation } } } });
  page.viewer.answers('GET /api/agy-compact', { compactAt: '700000' });
  await page.open(conversation);
  await page.press('Show session details');

  await page.press('Restart the session');
  await page.press('Press again to restart');

  assert.deepEqual(page.viewer.asked('GET /api/agy-compact').map(({ query }) => query), [{ session: conversation.id }]);
  assert.deepEqual(page.viewer.asked('POST /api/herdr/restartSession').map(({ body }) => body.compactAt), ['700000']);
});
