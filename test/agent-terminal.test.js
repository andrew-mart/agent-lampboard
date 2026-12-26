import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleWhileChanging } from '../server/agent-terminal.js';

// The wait for a screen to be ready goes on while the part watched keeps changing, but not for ever: a box that changes
// at every look and never shows what is waited for is given up after so many looks in all; one standing still, after
// it has stood so many
test('settleWhileChanging_Should_GiveUp_AfterSoManyLooksInAll_OrStandingStill', async () => {
  const looksAt = async (/** @type {(look: number) => string} */ screenAt) => {
    let looks = 0;
    const terminal = { read: async () => screenAt(looks++), wait: async () => undefined };
    const ready = await settleWhileChanging(terminal, (screen) => screen === 'done', (screen) => screen, { still: 3, most: 50 });
    return { ready, looks };
  };

  assert.deepEqual([await looksAt((look) => `typing ${look}`), await looksAt(() => 'typing'), await looksAt((look) => (look < 30 ? `typing ${look}` : 'done'))], [
    { ready: undefined, looks: 50 },
    { ready: undefined, looks: 4 },
    { ready: 'done', looks: 31 },
  ]);
});
